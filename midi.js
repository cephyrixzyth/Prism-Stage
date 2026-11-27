// MIDI input is local to this operator. No port is requested while this module
// loads or while the panel mounts. Device IDs scope each set of mappings.
import { createQuarterFrameDecoder } from './show-clock.js';
import { claimedElsewhere, claimMidi, midiSource, registerMidiOwner } from './midi-claims.js';
const STORE_KEY = 'prism-stage.midi.v1';
const TARGETS = Object.freeze({
  intensity: 'Intensity',
  scale: 'Scale',
  motion: 'Motion',
  hue: 'Hue',
  nextCue: 'Next cue',
  previousCue: 'Previous cue',
  toggleBlackout: 'Blackout',
  togglePlay: 'Play / pause',
});
const MACROS = new Set(['intensity', 'scale', 'motion', 'hue']);
const has = (obj, key) => Object.hasOwn(obj, key);
const stamp = (b) => [b.kind, b.channel, b.address].join('/');
const bindingName = (b) =>
  b ? (b.kind === 'cc' ? 'CC ' : 'Note ') + b.address + ' · Ch ' + b.channel : 'Unassigned';
function cleanMap(source) {
  const map = {};
  const occupied = new Set();
  for (const target of Object.keys(TARGETS)) {
    const b = source?.[target];
    if (
      !b ||
      !['cc', 'note'].includes(b.kind) ||
      (MACROS.has(target) && b.kind !== 'cc') ||
      !Number.isInteger(b.channel) ||
      b.channel < 1 ||
      b.channel > 16 ||
      !Number.isInteger(b.address) ||
      b.address < 0 ||
      b.address > (b.kind === 'cc' ? 119 : 127) ||
      occupied.has(stamp(b))
    )
      continue;
    map[target] = { kind: b.kind, channel: b.channel, address: b.address };
    occupied.add(stamp(b));
  }
  return map;
}
export function readMidiSettings(storage) {
  const fallback = { version: 1, selected: '', devices: [] };
  try {
    const raw = storage?.getItem(STORE_KEY);
    if (!raw || raw.length > 262144) return fallback;
    const s = JSON.parse(raw);
    if (s?.version !== 1 || !Array.isArray(s.devices)) return fallback;
    const ids = new Set();
    const devices = s.devices.slice(-64).flatMap((d) => {
      if (!d || typeof d.id !== 'string' || !d.id.length || d.id.length > 512 || ids.has(d.id))
        return [];
      ids.add(d.id);
      return [
        {
          id: d.id,
          name: typeof d.name === 'string' ? d.name.slice(0, 160) : d.id,
          mappings: cleanMap(d.mappings),
        },
      ];
    });
    return { version: 1, selected: ids.has(s.selected) ? s.selected : '', devices };
  } catch {
    return fallback;
  }
}

export function decodeMidi(bytes) {
  if (!bytes || bytes.length !== 3) return null;
  const [status, address, value] = bytes;
  if (
    ![status, address, value].every(Number.isInteger) ||
    status < 128 ||
    status > 255 ||
    address < 0 ||
    address > 127 ||
    value < 0 ||
    value > 127
  )
    return null;
  const type = status & 240,
    channel = (status & 15) + 1;
  if (type === 176) {
    if (address >= 120)
      return [120, 121, 123].includes(address) ? { kind: 'reset', channel, address } : null;
    return { kind: 'cc', channel, address, value, pressed: value >= 64 };
  }
  if (type !== 128 && type !== 144) return null;
  return { kind: 'note', channel, address, value, pressed: type === 144 && value > 0 };
}

export function createMidiRouter(actions, onBinding = () => {}) {
  let map = {},
    learning = null;
  const down = new Map();
  const clearState = () => {
    learning = null;
    down.clear();
  };
  return {
    get learning() {
      return learning;
    },
    get mappings() {
      return structuredClone(map);
    },
    use(source) {
      map = cleanMap(source);
      clearState();
    },
    reset: clearState,
    learn(target) {
      if (target !== null && !has(TARGETS, target)) throw Error('Unknown MIDI target.');
      learning = target;
    },
    /** The target mapped to a Learn-style source ('cc:1:7'), or ''. */
    targetFor(source) {
      return Object.keys(map).find((t) => midiSource(map[t]) === source) || '';
    },
    clear(target) {
      if (!has(TARGETS, target)) return;
      delete map[target];
      learning = null;
      onBinding(structuredClone(map));
    },
    receive(bytes) {
      const m = decodeMidi(bytes);
      if (!m) return;
      if (m.kind === 'reset') {
        for (const [key, held] of down)
          if (
            held.channel === m.channel &&
            (m.address === 121 ? held.kind === 'cc' : held.kind === 'note')
          )
            down.delete(key);
        return;
      }
      const key = stamp(m),
        wasDown = down.has(key);
      if (m.pressed) down.set(key, m);
      else down.delete(key);
      if (learning) {
        if (MACROS.has(learning) ? m.kind !== 'cc' : !m.pressed || wasDown) return;
        const target = learning;
        learning = null;
        const previous = Object.keys(map).find((t) => stamp(map[t]) === key);
        if (previous) delete map[previous];
        map[target] = { kind: m.kind, channel: m.channel, address: m.address };
        const elsewhere = claimMidi(midiSource(m), 'panel');
        onBinding(structuredClone(map), target, previous === target ? null : previous, elsewhere);
        return;
      }
      // A Learn mapping on the Performance panel takes precedence over this panel.
      if (claimedElsewhere(midiSource(m), 'panel')) return;
      for (const target of Object.keys(map))
        if (stamp(map[target]) === key) {
          if (MACROS.has(target)) actions.setControl?.(target, m.value / 127);
          else if (m.pressed && !wasDown) actions[target]?.();
          break;
        }
    },
  };
}

// The port and attachment token are assigned before open(). A statechange
// generated by open(), or a late completion for a previous input, cannot
// attach a second handler.
export function createMidiConnection({
  requestAccess,
  initialId = '',
  onState = () => {},
  onPort = () => {},
  onMessage = () => {},
}) {
  let access = null,
    port = null,
    attachment = 0,
    session = 0,
    disposed = false,
    pending = false,
    id = initialId,
    attached = false,
    error = '';
  const inputList = () =>
    access
      ? [...access.inputs.values()].filter((p) => p.type === 'input' && p.state !== 'disconnected')
      : [];
  const snapshot = () => ({
    authorized: !!access,
    pending,
    id,
    attached,
    error,
    inputs: inputList().map((p) => ({ id: p.id, name: p.name || p.manufacturer || p.id })),
  });
  const update = () => {
    if (!disposed) onState(snapshot());
  };
  const receive = (e) => {
    if (attached && e.currentTarget === port) onMessage(e.data);
  };
  function release() {
    attachment++;
    attached = false;
    const old = port;
    port = null;
    if (old) {
      old.removeEventListener('midimessage', receive);
      try {
        Promise.resolve(old.close()).catch(() => {});
      } catch {}
    }
    onPort(null);
  }
  async function sync() {
    if (disposed || !access) return;
    const next = inputList().find((p) => p.id === id) ?? null;
    if (next === port) {
      update();
      return;
    }
    release();
    if (!next) {
      update();
      return;
    }
    const token = ++attachment;
    port = next;
    error = '';
    onPort(next);
    update();
    try {
      await next.open();
      if (disposed || attachment !== token || port !== next) {
        if (port !== next)
          try {
            await next.close();
          } catch {}
        return;
      }
      if (next.state === 'disconnected') {
        release();
        update();
        return;
      }
      next.addEventListener('midimessage', receive);
      attached = true;
      update();
    } catch (e) {
      if (attachment !== token || disposed) return;
      attached = false;
      error = 'Could not open MIDI input. ' + (e?.message || 'Select the input again to retry.');
      update();
    }
  }
  let refreshQueued = false;
  const statechange = (e) => {
    if ((e.port && e.port.type !== 'input') || refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      void sync();
    });
  };
  function disconnect() {
    session++;
    pending = false;
    error = '';
    if (access) access.removeEventListener('statechange', statechange);
    access = null;
    release();
    update();
  }
  return {
    snapshot,
    async connect() {
      if (disposed || pending || access) return;
      const mine = ++session;
      pending = true;
      error = '';
      update();
      try {
        const granted = await requestAccess({ sysex: false });
        if (disposed || mine !== session) return;
        access = granted;
        pending = false;
        access.addEventListener('statechange', statechange);
        await sync();
      } catch (e) {
        if (disposed || mine !== session) return;
        pending = false;
        error =
          e?.name === 'NotAllowedError'
            ? 'MIDI access was denied. Allow MIDI in this site’s browser permissions and reconnect.'
            : 'Could not connect to MIDI. ' + (e?.message || 'Check browser MIDI support.');
        update();
      }
    },
    async select(next) {
      if (disposed) return;
      const newId = typeof next === 'string' ? next : '';
      if (id === newId && error) release();
      id = newId;
      error = '';
      await sync();
    },
    disconnect,
    dispose() {
      disposed = true;
      disconnect();
    },
  };
}

function style(doc) {
  if (doc.getElementById('prism-midi-style')) return;
  const css = doc.createElement('style');
  css.id = 'prism-midi-style';
  css.textContent = `.prism-midi{color:inherit;border-top:1px solid #374036;padding:10px 0;font:inherit}.prism-midi summary{cursor:pointer;font-weight:600}.prism-midi .midi-status{font-size:.76rem;color:#bdc7b4;margin:6px 0;line-height:1.4}.prism-midi .midi-bar,.prism-midi .midi-device{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:7px 0}.prism-midi label{font-size:.75rem}.prism-midi button,.prism-midi select{font:inherit;font-size:.75rem;color:inherit;border:1px solid #444d40;background:#242923;border-radius:4px;padding:4px 7px;min-height:29px}.prism-midi button{cursor:pointer}.prism-midi button:disabled{opacity:.45;cursor:default}.prism-midi button[aria-pressed=true]{border-color:#e1bb7c;color:#f3d39f}.prism-midi .midi-mapping{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:5px;align-items:center;padding:4px 0}.prism-midi .midi-mapping span{font-size:.78rem}.prism-midi .midi-mapping small{display:block;font-size:.68rem;color:#a9b29f}.prism-midi select{max-width:100%}`;
  doc.head.append(css);
}

export function mountMidi(host, actions = {}) {
  const doc = host.ownerDocument;
  style(doc);
  const nav = doc.defaultView?.navigator;
  let storage;
  try {
    storage = doc.defaultView?.localStorage;
  } catch {}
  const settings = readMidiSettings(storage);
  let disposed = false,
    lastState = null,
    tip = '',
    storageFailed = false;
  const create = (tag, text) => {
    const n = doc.createElement(tag);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const details = create('details'),
    summary = create('summary', 'MIDI controller'),
    status = create('p'),
    bar = create('div'),
    deviceRow = create('label'),
    rows = create('div');
  details.className = 'prism-midi';
  status.className = 'midi-status';
  status.setAttribute('role', 'status');
  bar.className = 'midi-bar';
  deviceRow.className = 'midi-device';
  const connect = create('button'),
    retry = create('button', 'Retry input'),
    device = create('select');
  retry.type = 'button';
  connect.type = 'button';
  device.setAttribute('aria-label', 'MIDI input');
  deviceRow.append(create('span', 'MIDI input'), device);
  bar.append(connect, retry);
  details.append(summary, status, bar, deviceRow, rows);
  host.append(details);
  const known = () => settings.devices.find((d) => d.id === settings.selected);
  const save = () => {
    try {
      storage.setItem(STORE_KEY, JSON.stringify(settings));
      storageFailed = false;
    } catch {
      storageFailed = true;
    }
  };
  function deviceSettings(id, name) {
    let entry = settings.devices.find((d) => d.id === id);
    if (!entry) {
      entry = { id, name: name || id, mappings: {} };
      settings.devices.push(entry);
      if (settings.devices.length > 64) settings.devices.shift();
    }
    if (name) entry.name = String(name).slice(0, 160);
    return entry;
  }
  const router = createMidiRouter(actions, (map, target, oldTarget, elsewhere = []) => {
    const current = known();
    if (!current) return;
    current.mappings = map;
    save();
    if (target) {
      tip =
        TARGETS[target] +
        ' learned ' +
        bindingName(map[target]) +
        '.' +
        (oldTarget ? ' Removed from ' + TARGETS[oldTarget] + '.' : '') +
        (elsewhere.length ? ' Removed its Learn mapping to ' + elsewhere.join(', ') + '.' : '');
      actions.notify?.(tip);
    }
    paint();
  });
  router.use(known()?.mappings);
  const releaseOwner = registerMidiOwner('panel', {
    has: (source) => !!router.targetFor(source),
    forget(source) {
      const target = router.targetFor(source);
      if (!target) return '';
      router.clear(target);
      return TARGETS[target] + ' (MIDI panel)';
    },
  });
  const timecode = createQuarterFrameDecoder();
  const connection = createMidiConnection({
    initialId: settings.selected,
    requestAccess: (opts) => nav.requestMIDIAccess(opts),
    onState: (s) => {
      lastState = s;
      paint();
    },
    onPort: (p) => {
      timecode.reset();
      actions.onClockPortChange?.();
      tip = '';
      router.use(p ? deviceSettings(p.id, p.name).mappings : known()?.mappings);
    },
    onMessage: (bytes) => {
      if (bytes[0] === 0xf1) {
        const clock = timecode.read(bytes);
        if (clock) actions.onTimecode?.(clock);
      } else if (bytes[0] >= 0xf8) actions.onRealtime?.(bytes[0], performance.now());
      else router.receive(bytes);
    },
  });
  const supports = typeof nav?.requestMIDIAccess === 'function';
  const entries = new Map();
  for (const [target, title] of Object.entries(TARGETS)) {
    const line = create('div'),
      caption = create('span', title),
      binding = create('small'),
      learn = create('button'),
      clear = create('button', 'Clear');
    line.className = 'midi-mapping';
    learn.type = clear.type = 'button';
    caption.append(binding);
    learn.onclick = () => {
      if (router.learning === target) {
        router.learn(null);
        tip = 'Learning canceled.';
      } else {
        router.learn(target);
        tip = MACROS.has(target)
          ? 'Move a knob or fader for ' + title + '.'
          : 'Press a pad or switch for ' + title + '.';
      }
      paint();
    };
    clear.setAttribute('aria-label', 'Clear ' + title + ' MIDI mapping');
    clear.onclick = () => {
      tip = title + ' mapping cleared.';
      router.clear(target);
    };
    line.append(caption, learn, clear);
    rows.append(line);
    entries.set(target, { binding, learn, clear });
  }
  function paint() {
    if (disposed || !lastState) return;
    const s = lastState,
      mapped = known()?.mappings ?? {};
    connect.textContent = s.authorized ? 'Disconnect MIDI' : s.pending ? 'Connecting…' : 'Connect MIDI';
    connect.disabled = !supports || s.pending;
    retry.hidden = !(s.authorized && s.error && s.id);
    deviceRow.hidden = !s.authorized;
    deviceRow.style.display = s.authorized ? '' : 'none';
    rows.hidden = !s.authorized || !settings.selected;
    device.replaceChildren();
    const option = (value, title) => {
      const o = create('option', title);
      o.value = value;
      device.append(o);
    };
    option('', 'Choose an input…');
    for (const p of s.inputs) {
      const duplicate = s.inputs.some((other) => other.id !== p.id && other.name === p.name);
      option(p.id, duplicate ? p.name + ' · ' + p.id.slice(-8) : p.name);
    }
    if (s.id && !s.inputs.some((p) => p.id === s.id))
      option(s.id, (known()?.name || s.id) + ' (disconnected)');
    device.value = s.id;
    for (const [target, { binding, learn, clear }] of entries) {
      binding.textContent = bindingName(mapped[target]);
      learn.textContent = router.learning === target ? 'Cancel' : 'Learn';
      learn.setAttribute(
        'aria-label',
        (router.learning === target ? 'Cancel learning ' : 'Learn ') +
          TARGETS[target] +
          ' MIDI mapping',
      );
      learn.setAttribute('aria-pressed', String(router.learning === target));
      learn.disabled = !s.attached;
      clear.disabled = !mapped[target];
    }
    let message;
    if (!supports)
      message = 'Web MIDI is unavailable. Open the local studio in a browser with Web MIDI support.';
    else if (s.error) message = s.error;
    else if (s.pending) message = 'Waiting for browser MIDI permission…';
    else if (!s.authorized) message = 'Connect to use a MIDI controller.';
    else if (!s.attached && s.id)
      message = s.inputs.some((p) => p.id === s.id)
        ? 'Opening MIDI input…'
        : 'Waiting for ' + (known()?.name || 'the selected input') + ' to reconnect.';
    else if (!s.attached)
      message = s.inputs.length
        ? 'Select an input, then learn a control.'
        : 'Waiting for a MIDI input.';
    else message = tip || 'Listening to ' + (known()?.name || s.id) + '.';
    status.textContent =
      message +
      (storageFailed ? ' Browser storage is unavailable. Mappings apply to this session.' : '');
  }
  connect.onclick = () => {
    tip = '';
    if (lastState.authorized) connection.disconnect();
    else void connection.connect();
  };
  retry.onclick = () => {
    tip = '';
    void connection.select(settings.selected);
  };
  device.onchange = () => {
    const id = device.value,
      port = lastState.inputs.find((p) => p.id === id);
    settings.selected = id;
    if (id) deviceSettings(id, port?.name);
    save();
    tip = '';
    void connection.select(id);
  };
  lastState = connection.snapshot();
  paint();
  return {
    dispose() {
      disposed = true;
      releaseOwner();
      connection.dispose();
      details.remove();
    },
  };
}
