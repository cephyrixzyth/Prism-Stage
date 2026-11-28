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
    lastState = '',
    remoteClients = 0,
    stateTimer = 0,
    infoTimer = 0,
    previewAt = 0,
    previewBusy = false,
    // Whether the launcher put this tab in charge (the oldest open studio tab).
    // Only that tab sends state, lights, video and tempo; null until it says.
    lead = null,
    studios = 0,
    disposed = false;
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn(status()));
  const status = () => ({ available, info, remoteClients, lead, studios });
  const post = (path, body, type = 'application/json') =>
    fetchImpl(path, { method: 'POST', headers: { ...HEADERS, 'Content-Type': type }, body, keepalive: false });

  async function refreshInfo() {
    const was = available;
    try {
      const r = await fetchImpl('/api/info', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      info = await r.json();
      available = info?.bridge === 1;
    } catch {
      available = false;
      info = null;
    }
    // The launcher started (late) or restarted: it forgot the settings and the
    // last state, so send both again.
    if (available && !was && !disposed) {
      lastState = '';
      pushConfig();
      connect();
    }
    emit();
    return available;
  }
  async function pushConfig() {
    if (!available) return;
    try {
      const r = await post('/api/config', JSON.stringify(bridgeConfig(settings.values())));
      if (r.ok) info = await r.json();
    } catch {}
    emit();
  }
  function connect() {
    if (disposed || events || typeof EventSource === 'undefined') return;
    events = new EventSource('/api/events');
    events.onerror = () => {
      // A closed stream (the launcher answered with an error) does not retry
      // by itself; drop it so the next info check opens a new one.
      if (events?.readyState === 2) {
        events = null;
        lead = null;
        available = false;
      }
    };
    events.onmessage = (e) => {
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
        if (lead) {
          // A new launcher, or the tab in charge closed: catch up.
          lastState = '';
          pushConfig();
        } else if (was !== false)
          notify('Another studio tab is using the control bridge. Remote commands, lights and video sharing follow that tab.');
        emit();
        return;
      }
      if (msg?.kind === 'tempo') return onTempo(msg);
      if (msg?.kind !== 'command') return;
      const error = onCommand(msg);
      if (error) notify('Remote: ' + error);
    };
  }
  async function sendState() {
    if (!available || disposed || lead !== true) return;
    let state;
    try {
      state = getState();
    } catch {
      return;
    }
    const text = JSON.stringify(state);
    if (text !== lastState) {
      lastState = text;
      try {
        const r = await post('/api/state', text);
        if (r.ok) remoteClients = (await r.json()).remoteClients || 0;
      } catch {}
    }
    sendPreview();
  }
  function sendPreview() {
    const fps = Number(settings.get('bridge.previewFps'));
    const now = performance.now();
    if (!remoteClients || !fps || previewBusy || now - previewAt < 1000 / fps || !program?.width) return;
    previewAt = now;
    previewBusy = true;
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = Math.max(1, Math.round((320 * program.height) / program.width));
    c.getContext('2d').drawImage(program, 0, 0, c.width, c.height);
    c.toBlob(
      async (blob) => {
        try {
          if (blob) await post('/api/preview', blob, 'image/jpeg');
        } catch {}
        previewBusy = false;
      },
      'image/jpeg',
      0.6,
    );
  }

  const unsubscribe = settings.subscribe((keys) => {
    if (keys.some((k) => CONFIG_KEYS.test(k))) pushConfig();
  });
  // Keeps checking even when the launcher is not there yet, so a launcher
  // started (or restarted) after this page loads is picked up.
  refreshInfo();
  stateTimer = setInterval(sendState, 200);
  infoTimer = setInterval(refreshInfo, 2500);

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
      if (available && lead === true) post('/api/tempo', JSON.stringify({ bpm })).catch(() => {});
    },
    get available() {
      return available;
    },
    // True when this tab is in charge of lights, video and remote state.
    get lead() {
      return available && lead === true;
    },
    refresh: refreshInfo,
    dispose() {
      disposed = true;
      unsubscribe();
      clearInterval(stateTimer);
      clearInterval(infoTimer);
      events?.close();
    },
  };
}
