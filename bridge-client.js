// Studio side of the control bridge in launch.py. It listens for commands from
// OSC, the REST API and the phone remote, reports the show state back, and
// forwards the bridge settings. Without the launcher (another web server, a
// file URL) it reports itself unavailable and does nothing else.

const HEADERS = { 'Content-Type': 'application/json', 'X-Prism-Bridge': '1' };
const CONFIG_KEYS = /^(bridge|dmx|video)\.|^tempo\.(source|djPlayer)$/;
// Actions that need a click in this window (popups, fullscreen) or only make
// sense at the keyboard are not offered to remote controllers.
export const REMOTE_BLOCKED = new Set(['present', 'openOutput', 'pip', 'learn', 'settings', 'help', 'miniMonitor', 'hud']);

export function bridgeConfig(v) {
  return {
    osc: {
      enabled: v['bridge.oscEnabled'],
      port: v['bridge.oscPort'],
      outHost: v['bridge.oscOutHost'],
      outPort: v['bridge.oscOutPort'],
    },
    remote: { enabled: v['bridge.remoteEnabled'], port: v['bridge.remotePort'] },
    pin: v['bridge.pin'],
    dmx: { protocol: v['dmx.protocol'], host: v['dmx.host'], adapter: v['dmx.adapter'] || '' },
    sync: {
      mode: v['tempo.source'] === 'link' || v['tempo.source'] === 'djlink' ? v['tempo.source'] : 'off',
      player: Number(v['tempo.djPlayer']) || 0,
    },
    video: { ndi: !!v['video.ndi'], spout: !!v['video.spout'], syphon: !!v['video.syphon'], name: v['video.name'] || 'Prism Stage' },
  };
}

// Turns a remote command into one studio call. Returns a short error or ''.
export function routeCommand(cmd, api) {
  if (!cmd || typeof cmd !== 'object') return 'Unknown command.';
  switch (cmd.type) {
    case 'action':
      if (!api.actions.includes(cmd.id) || REMOTE_BLOCKED.has(cmd.id)) return 'Unknown action ' + cmd.id + '.';
      api.run(cmd.id);
      return '';
    case 'cue':
      return api.takeCue(cmd.index) ? '' : 'There is no cue ' + (cmd.index + 1) + '.';
    case 'scene':
      return api.takeScene(cmd.id) ? '' : 'That scene is not in this show.';
    case 'macro':
      return api.setMacro(cmd.index, cmd.value) ? '' : 'There is no macro ' + (cmd.index + 1) + '.';
    case 'set': {
      const t = api.targets.get(cmd.target);
      if (!t) return 'Unknown control ' + cmd.target + '.';
      const value = cmd.normalized === false ? cmd.value : t.min + (t.max - t.min) * Math.min(1, Math.max(0, cmd.value));
      api.applyTarget(cmd.target, value);
      return '';
    }
    case 'text':
      api.showText(cmd.text);
      return '';
    case 'tempo':
      if (!api.setTempo || !(cmd.bpm >= 20 && cmd.bpm <= 300)) return 'Tempo must be 20 to 300 BPM.';
      api.setTempo(cmd.bpm);
      return '';
    case 'beat':
      if (!api.beat) return 'Unknown command.';
      api.beat(Number.isInteger(cmd.beat) ? cmd.beat : null);
      return '';
    default:
      return 'Unknown command.';
  }
}

export function createBridge({ settings, getState, onCommand, onTempo = () => {}, program, notify = () => {}, fetchImpl = globalThis.fetch }) {
  let available = false,
    info = null,
    events = null,
    remoteClients = 0,
    infoRead = null,
    infoVersion = 0,
    // The launcher elects the oldest open studio tab.
    lead = null,
    studios = 0,
    session = null,
    disposed = false;
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn(status()));
  const status = () => ({ available, info, remoteClients, lead, studios });
  const canSend = () => available && session?.configured && !disposed;
  const post = (path, body, type = 'application/json', headers = {}, signal) =>
    fetchImpl(path, { method: 'POST', headers: { ...HEADERS, 'Content-Type': type, ...headers }, body, keepalive: false, signal });

  function applyInfo(next) {
    info = next;
    available = info?.bridge === 1;
    remoteClients = available ? Number(info.remoteClients) || 0 : 0;
  }
  function refreshInfo() {
    if (disposed) return Promise.resolve(false);
    if (!infoRead) infoRead = readInfo().finally(() => { infoRead = null; });
    return infoRead;
  }
  async function readInfo() {
    const version = infoVersion;
    let next = null;
    try {
      const r = await fetchImpl('/api/info', { cache: 'no-store' });
      if (r.ok) next = await r.json();
    } catch {}
    if (!disposed && version === infoVersion) {
      applyInfo(next);
      if (available) {
        connect();
        pushConfig();
      }
      emit();
    }
    return available;
  }
  async function pushConfig() {
    const current = session;
    if (!available || disposed || !current?.configPending || current.configBusy) return;
    current.configBusy = true;
    current.configPending = false;
    let next = null;
    try {
      const r = await post('/api/config', JSON.stringify(bridgeConfig(settings.values())), 'application/json',
        { 'X-Prism-Studio': current.token, 'X-Prism-Config-Revision': String(++current.revision) }, current.abort.signal);
      if (r.ok) next = await r.json();
    } catch {}
    current.configBusy = false;
    if (session !== current || disposed) return;
    if (!next) {
      current.configPending = true;
      return; // Retry on the next successful info check.
    }
    current.configured = true;
    infoVersion++;
    applyInfo(next);
    emit();
    // Several edits while a post was in flight need only the newest settings.
    if (current.configPending) pushConfig();
  }
  function clearRole() {
    session?.abort.abort();
    session = null;
    lead = null;
    studios = 0;
  }
  function connect() {
    if (disposed || events || typeof EventSource === 'undefined') return;
    const stream = (events = new EventSource('/api/events'));
    stream.onerror = () => {
      if (events !== stream || disposed) return;
      // Reconnecting gets a new role even when this was the leader before.
      clearRole();
      if (stream.readyState === 2) events = null;
      emit();
    };
    stream.onmessage = (e) => {
      if (events !== stream || disposed) return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg?.kind === 'role') {
        const was = lead;
        lead = !!msg.lead;
        studios = Number(msg.studios) || 0;
        if (lead && msg.token && session?.token !== msg.token) {
          session?.abort.abort();
          session = {
            token: msg.token, abort: new AbortController(), revision: 0,
            configured: false, configPending: true, configBusy: false,
            lastState: '', stateBusy: false, previewAt: 0, previewBusy: false,
          };
          pushConfig();
        } else if (!lead) {
          session?.abort.abort();
          session = null;
          if (was !== false) notify('Another studio tab is using the control bridge. Remote commands, lights and video sharing follow that tab.');
        }
        emit();
        return;
      }
      if (msg?.kind === 'tempo') return onTempo(msg);
      if (msg?.kind !== 'command' || !lead) return;
      const error = onCommand(msg);
      if (error) notify('Remote: ' + error);
    };
  }
  async function sendState() {
    if (!canSend()) return;
    const current = session;
    sendPreview(current);
    if (current.stateBusy) return;
    let text;
    try {
      text = JSON.stringify(getState());
    } catch {
      return;
    }
    if (text === current.lastState) return;
    current.stateBusy = true;
    try {
      const r = await post('/api/state', text, 'application/json', {}, current.abort.signal);
      if (r.ok) current.lastState = text;
    } catch {}
    current.stateBusy = false;
  }
  function sendPreview(current) {
    const fps = Number(settings.get('bridge.previewFps'));
    const now = performance.now();
    if (!remoteClients || !fps || current.previewBusy || now - current.previewAt < 1000 / fps || !program?.width) return;
    current.previewAt = now;
    current.previewBusy = true;
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = Math.max(1, Math.round((320 * program.height) / program.width));
    c.getContext('2d').drawImage(program, 0, 0, c.width, c.height);
    c.toBlob(
      async (blob) => {
        try {
          if (blob && session === current && canSend()) await post('/api/preview', blob, 'image/jpeg', {}, current.abort.signal);
        } catch {}
        current.previewBusy = false;
      },
      'image/jpeg',
      0.6,
    );
  }

  const unsubscribe = settings.subscribe((keys) => {
    if (!session || !keys.some((k) => CONFIG_KEYS.test(k))) return;
    session.configPending = true;
    pushConfig();
  });
  // Keeps checking even when the launcher is not there yet, so a launcher
  // started (or restarted) after this page loads is picked up.
  refreshInfo();
  const stateTimer = setInterval(sendState, 200);
  const infoTimer = setInterval(refreshInfo, 2500);

  return {
    status,
    subscribe(fn) {
      listeners.add(fn);
      fn(status());
      return () => listeners.delete(fn);
    },
    // Raw access for the lights, projector and video panels.
    post,
    // Tells the Link session about a tempo set here (tap or typed).
    sendTempo(bpm) {
      if (canSend()) post('/api/tempo', JSON.stringify({ bpm }), 'application/json', {}, session.abort.signal).catch(() => {});
    },
    get available() {
      return available;
    },
    // True when this tab is in charge of lights, video and remote state.
    get lead() {
      return Boolean(canSend());
    },
    refresh: refreshInfo,
    dispose() {
      disposed = true;
      clearRole();
      unsubscribe();
      clearInterval(stateTimer);
      clearInterval(infoTimer);
      events?.close();
    },
  };
}
