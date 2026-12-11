// Pure logic for macros, LFOs, the A/B crossfader, strobe timing, the flash
// limiter and Learn bindings. No DOM here so it can be unit tested in Node.
export const PERFORMANCE_KEY = 'prism-stage.performance.v1';

// [id, label, min, max]. control.* are the live scene controls, perf.* live in
// the performance store, everything else is a Settings key.
export const TARGETS = [
  ['control.intensity', 'Intensity', 0, 1],
  ['control.scale', 'Scale', 0, 1],
  ['control.motion', 'Motion', 0, 1],
  ['control.hue', 'Hue shift', 0, 1],
  ['playback.speed', 'Speed', 0.1, 4],
  ['look.dimmer', 'Master dimmer', 0, 1],
  ['look.brightness', 'Brightness', 0, 2],
  ['look.contrast', 'Contrast', 0, 2],
  ['look.saturation', 'Saturation', 0, 3],
  ['look.hue', 'Hue rotate', -180, 180],
  ['look.blur', 'Soften', 0, 12],
  ['audio.gain', 'Audio sensitivity', 0, 4],
  ['perf.crossfader', 'A/B crossfader', 0, 1],
  ['strobe.rate', 'Strobe rate', 0.5, 20],
  ['strobe.duty', 'Strobe length', 0.05, 0.9],
];
export const TARGET = new Map(TARGETS.map(([id, label, min, max]) => [id, { id, label, min, max }]));
export const SHAPES = [
  ['sine', 'Sine'],
  ['triangle', 'Triangle'],
  ['saw', 'Ramp up'],
  ['ramp', 'Ramp down'],
  ['square', 'Square'],
  ['random', 'Random steps'],
  ['smooth', 'Smooth random'],
  ['audio-level', 'Follow audio level'],
  ['audio-bass', 'Follow bass'],
  ['audio-mid', 'Follow mids'],
  ['audio-treble', 'Follow treble'],
  ['audio-hit', 'Follow beat hits'],
];
// Audio shapes push the target up from its set value as the band gets louder,
// and leave it alone in silence. Rate and tempo sync do not apply to them.
export const isAudioShape = (shape) => typeof shape === 'string' && shape.startsWith('audio-');
const band = (audio, shape) => {
  const v = audio ? audio[shape.slice(6)] : 0;
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : 0;
};
// Beat-synced LFO cycle lengths in beats; '0' means free-running in hertz.
export const SYNCS = [
  ['0', 'Free (Hz)'],
  ['16', '4 bars'],
  ['8', '2 bars'],
  ['4', '1 bar'],
  ['2', '1/2 bar'],
  ['1', '1 beat'],
  ['0.5', '1/8 note'],
  ['0.25', '1/16 note'],
];
export const MACRO_COUNT = 8;
export const LFO_COUNT = 4;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const num = (x, a, b, d) => (typeof x === 'number' && Number.isFinite(x) ? clamp(x, a, b) : d);
const pick = (x, list, d) => (list.some(([v]) => v === x) ? x : d);
const text = (x, max, d) => (typeof x === 'string' ? x.slice(0, max) : d);

export function defaultPerformance() {
  return {
    macros: Array.from({ length: MACRO_COUNT }, (_, i) => ({
      name: 'Macro ' + (i + 1),
      value: 0,
      targets: [],
    })),
    lfos: Array.from({ length: LFO_COUNT }, () => ({
      on: false,
      target: 'control.hue',
      shape: 'sine',
      sync: '0',
      rate: 0.25,
      depth: 0.25,
    })),
    crossfader: 0,
    sceneB: '',
    previewB: false,
    controlsB: { ...DECK_DEFAULTS },
    snapshots: Array.from({ length: SNAPSHOT_COUNT }, () => null),
    bindings: [],
    presets: { lfo: [], macro: [] },
  };
}

export const SNAPSHOT_COUNT = 8;
// Deck B's own scene controls (the same four as the live stage).
export const DECK_DEFAULTS = Object.freeze({ intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 });
function deckControls(raw) {
  const out = { ...DECK_DEFAULTS };
  if (raw && typeof raw === 'object') for (const k of Object.keys(out)) out[k] = num(raw[k], 0, 1, out[k]);
  return out;
}
// A snapshot recalls the performance surface: macro positions, LFO switches and
// depths, the crossfader and deck B. Mappings and macro assignments are not part of it.
export function takeSnapshot(store, name) {
  return {
    name: text(name, 24, 'Snapshot'),
    macros: store.macros.map((m) => m.value),
    lfos: store.lfos.map((l) => ({ on: l.on, rate: l.rate, depth: l.depth })),
    crossfader: store.crossfader,
    sceneB: store.sceneB,
    controlsB: { ...store.controlsB },
  };
}
function sanitizeSnapshot(raw, i) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    name: text(raw.name, 24, 'Snapshot ' + (i + 1)).trim() || 'Snapshot ' + (i + 1),
    macros: Array.from({ length: MACRO_COUNT }, (_, k) => num(raw.macros?.[k], 0, 1, 0)),
    lfos: Array.from({ length: LFO_COUNT }, (_, k) => {
      const l = raw.lfos?.[k] || {};
      return { on: l.on === true, rate: num(l.rate, 0.01, 10, 0.25), depth: num(l.depth, 0, 1, 0.25) };
    }),
    crossfader: num(raw.crossfader, 0, 1, 0),
    sceneB: text(raw.sceneB, 200, ''),
    controlsB: deckControls(raw.controlsB),
  };
}

// Ready-made LFO and macro settings, in the spirit of the parameter animation
// presets in flagship VJ tools. Applying one overwrites the slot's settings;
// "Save as preset" keeps the operator's own (store.presets, up to PRESET_LIMIT).
export const LFO_PRESETS = [
  ['hue-drift', 'Slow colour drift', { target: 'look.hue', shape: 'saw', sync: '16', rate: 0.25, depth: 1 }],
  ['breathe', 'Breathing intensity', { target: 'control.intensity', shape: 'sine', sync: '4', rate: 0.25, depth: 0.35 }],
  ['bass-pump', 'Bass pump', { target: 'control.scale', shape: 'audio-bass', sync: '0', rate: 0.25, depth: 0.4 }],
  ['hit-flash', 'Flash on beat hits', { target: 'look.brightness', shape: 'audio-hit', sync: '0', rate: 0.25, depth: 0.25 }],
  ['treble-shimmer', 'Treble shimmer', { target: 'look.saturation', shape: 'audio-treble', sync: '0', rate: 0.25, depth: 0.3 }],
  ['wander', 'Wandering motion', { target: 'control.motion', shape: 'smooth', sync: '0', rate: 0.15, depth: 0.5 }],
  ['beat-zoom', 'Zoom on every beat', { target: 'control.scale', shape: 'ramp', sync: '1', rate: 0.25, depth: 0.3 }],
  ['bar-steps', 'Hue steps each bar', { target: 'look.hue', shape: 'random', sync: '4', rate: 0.25, depth: 0.5 }],
  ['soft-pulse', 'Soft focus each bar', { target: 'look.blur', shape: 'triangle', sync: '4', rate: 0.25, depth: 0.15 }],
  ['speed-gate', 'Half-bar speed gate', { target: 'playback.speed', shape: 'square', sync: '2', rate: 0.25, depth: 0.2 }],
];
export const MACRO_PRESETS = [
  ['energy', 'Energy', { name: 'Energy', targets: [{ target: 'control.intensity', lo: 0.3, hi: 1 }, { target: 'control.motion', lo: 0.2, hi: 0.9 }] }],
  ['wash-out', 'Wash out', { name: 'Wash out', targets: [{ target: 'look.saturation', lo: 0.33, hi: 0 }, { target: 'look.brightness', lo: 0.5, hi: 0.8 }] }],
  ['fade-black', 'Fade to black', { name: 'Fade', targets: [{ target: 'look.dimmer', lo: 1, hi: 0 }] }],
  ['colour-wheel', 'Colour wheel', { name: 'Colour', targets: [{ target: 'control.hue', lo: 0, hi: 1 }] }],
  ['dream', 'Dreamy blur', { name: 'Dream', targets: [{ target: 'look.blur', lo: 0, hi: 0.5 }, { target: 'look.contrast', lo: 0.5, hi: 0.4 }] }],
  ['tempo-push', 'Tempo push', { name: 'Push', targets: [{ target: 'playback.speed', lo: 0.23, hi: 0.49 }, { target: 'control.scale', lo: 0.5, hi: 0.8 }] }],
  ['punch', 'Punchy contrast', { name: 'Punch', targets: [{ target: 'look.contrast', lo: 0.5, hi: 0.85 }, { target: 'look.saturation', lo: 0.33, hi: 0.6 }] }],
  ['deck-blend', 'Blend to deck B', { name: 'Deck B', targets: [{ target: 'perf.crossfader', lo: 0, hi: 1 }] }],
];
export const PRESET_LIMIT = 24;

function sanitizeLfoSettings(r, d = defaultPerformance().lfos[0]) {
  return {
    target: TARGET.has(r?.target) ? r.target : d.target,
    shape: pick(r?.shape, SHAPES, d.shape),
    sync: pick(r?.sync, SYNCS, d.sync),
    rate: num(r?.rate, 0.01, 10, d.rate),
    depth: num(r?.depth, 0, 1, d.depth),
  };
}
function sanitizeMacroTargets(list) {
  return (Array.isArray(list) ? list : [])
    .filter((t) => t && TARGET.has(t.target))
    .slice(0, 4)
    .map((t) => ({ target: t.target, lo: num(t.lo, 0, 1, 0), hi: num(t.hi, 0, 1, 1) }));
}
function sanitizePresetList(raw, settings) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : [])
    .filter((p) => p && typeof p.name === 'string' && p.name.trim() && p.settings && typeof p.settings === 'object')
    .map((p) => ({ name: p.name.trim().slice(0, 40), settings: settings(p.settings) }))
    .filter((p) => !seen.has(p.name) && seen.add(p.name))
    .slice(0, PRESET_LIMIT);
}
const sanitizeMacroPreset = (r) => ({
  name: text(r?.name, 24, 'Macro').trim() || 'Macro',
  targets: sanitizeMacroTargets(r?.targets),
});

// The LFO settings a preset sets (the switch turns on), or null for an unknown id.
export function lfoPreset(id, presets = null) {
  const own = typeof id === 'string' && id.startsWith('saved:') && presets?.lfo?.find((p) => p.name === id.slice(6));
  const factory = LFO_PRESETS.find(([pid]) => pid === id);
  const settings = own ? own.settings : factory?.[2];
  return settings ? { on: true, ...sanitizeLfoSettings(settings) } : null;
}
export function macroPreset(id, presets = null) {
  const own = typeof id === 'string' && id.startsWith('saved:') && presets?.macro?.find((p) => p.name === id.slice(6));
  const factory = MACRO_PRESETS.find(([pid]) => pid === id);
  const settings = own ? own.settings : factory?.[2];
  return settings ? sanitizeMacroPreset(structuredClone(settings)) : null;
}
// A readable name for saving the slot's settings, unique among saved presets.
export function presetName(kind, settings, presets) {
  let base;
  if (kind === 'lfo') {
    const label = (list, v) => list.find(([id]) => id === v)?.[1] || v;
    const timing = isAudioShape(settings.shape) ? '' : ' · ' + (settings.sync === '0' ? settings.rate.toFixed(2) + ' Hz' : label(SYNCS, settings.sync));
    base = TARGET.get(settings.target)?.label + ' · ' + label(SHAPES, settings.shape) + timing;
  } else base = settings.name;
  const taken = new Set((presets?.[kind] || []).map((p) => p.name));
  let name = base.slice(0, 40),
    n = 2;
  while (taken.has(name)) {
    const suffix = ' ' + n++;
    name = base.slice(0, 40 - suffix.length) + suffix;
  }
  return name;
}
// Adds a saved preset (newest first) and returns the new preset lists.
export function savePreset(presets, kind, settings) {
  const clean = kind === 'lfo' ? sanitizeLfoSettings(settings) : sanitizeMacroPreset(settings);
  const name = presetName(kind, clean, presets);
  const next = { lfo: [...(presets?.lfo || [])], macro: [...(presets?.macro || [])] };
  next[kind] = [{ name, settings: clean }, ...next[kind]].slice(0, PRESET_LIMIT);
  return { presets: next, name };
}

const SOURCE = /^(cc|note):(1[0-6]|[1-9]):(12[0-7]|1[01][0-9]|[1-9]?[0-9])$|^key:(Shift\+)?[A-Za-z][A-Za-z0-9]{0,24}$/;
const TARGET_ID = /^[A-Za-z][\w-]{0,79}$/;

export function sanitizePerformance(raw) {
  const base = defaultPerformance();
  if (!raw || typeof raw !== 'object') return base;
  if (Array.isArray(raw.macros))
    base.macros = base.macros.map((m, i) => {
      const r = raw.macros[i];
      if (!r || typeof r !== 'object') return m;
      return {
        name: text(r.name, 24, m.name).trim() || m.name,
        value: num(r.value, 0, 1, 0),
        targets: sanitizeMacroTargets(r.targets),
      };
    });
  if (Array.isArray(raw.lfos))
    base.lfos = base.lfos.map((l, i) => {
      const r = raw.lfos[i];
      if (!r || typeof r !== 'object') return l;
      return { on: r.on === true, ...sanitizeLfoSettings(r, l) };
    });
  base.crossfader = num(raw.crossfader, 0, 1, 0);
  base.sceneB = text(raw.sceneB, 200, '');
  base.previewB = raw.previewB === true;
  base.controlsB = deckControls(raw.controlsB);
  if (Array.isArray(raw.snapshots))
    base.snapshots = base.snapshots.map((_, i) => sanitizeSnapshot(raw.snapshots[i], i));
  if (raw.presets && typeof raw.presets === 'object')
    base.presets = {
      lfo: sanitizePresetList(raw.presets.lfo, (r) => sanitizeLfoSettings(r)),
      macro: sanitizePresetList(raw.presets.macro, sanitizeMacroPreset),
    };
  if (Array.isArray(raw.bindings)) {
    const seen = new Set();
    base.bindings = raw.bindings
      .filter((b) => b && SOURCE.test(b.source) && TARGET_ID.test(b.target))
      .filter((b) => !seen.has(b.source) && seen.add(b.source))
      .slice(0, 512)
      .map((b) => ({ source: b.source, target: b.target }));
  }
  return base;
}

// Deterministic pseudo-random value in [-1, 1] for an integer step.
function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

// LFO output in [-1, 1] at a cycle position (cycles, may exceed 1).
export function lfoValue(shape, cycles) {
  const p = cycles - Math.floor(cycles);
  switch (shape) {
    case 'triangle':
      return 1 - 4 * Math.abs(p - 0.5);
    case 'saw':
      return 2 * p - 1;
    case 'ramp':
      return 1 - 2 * p;
    case 'square':
      return p < 0.5 ? 1 : -1;
    case 'random':
      return hash(Math.floor(cycles));
    case 'smooth': {
      const n = Math.floor(cycles),
        f = p * p * (3 - 2 * p);
      return hash(n) + (hash(n + 1) - hash(n)) * f;
    }
    default:
      return Math.sin(p * 2 * Math.PI);
  }
}

export function lfoHz(lfo, bpm) {
  const beats = Number(lfo.sync);
  return beats > 0 ? bpm / 60 / beats : lfo.rate;
}

// Sum of active LFO offsets per target, in target units. audio is the current
// analysis frame ({ level, bass, mid, treble, hit } in 0..1) for the audio shapes.
export function modulation(lfos, seconds, bpm, audio = null) {
  const out = new Map();
  for (const lfo of lfos) {
    if (!lfo.on || !lfo.depth) continue;
    const t = TARGET.get(lfo.target);
    if (!t) continue;
    const offset = isAudioShape(lfo.shape)
      ? band(audio, lfo.shape) * lfo.depth * (t.max - t.min)
      : (lfoValue(lfo.shape, seconds * lfoHz(lfo, bpm)) * lfo.depth * (t.max - t.min)) / 2;
    out.set(t.id, (out.get(t.id) || 0) + offset);
  }
  return out;
}

export function applyOffset(id, base, offset) {
  const t = TARGET.get(id);
  return t ? clamp(base + offset, t.min, t.max) : base;
}

// Value a macro position sends to one of its targets.
export function macroValue(target, position) {
  const t = TARGET.get(target.target);
  const fraction = target.lo + (target.hi - target.lo) * clamp(position, 0, 1);
  return t.min + (t.max - t.min) * fraction;
}

// Strobe: returns true while the flash is lit. With the limiter on, the rate is
// capped so the strobe alone never exceeds the allowed flashes per second.
export function strobeRate(values, bpm) {
  const beats = Number(values['strobe.sync']);
  const hz = beats > 0 ? bpm / 60 / beats : values['strobe.rate'];
  return values['safety.limiter'] ? Math.min(hz, values['safety.maxFlashes']) : hz;
}
export function strobeLit(seconds, hz, duty) {
  const p = seconds * hz;
  return p - Math.floor(p) < duty;
}

// Photosensitive flash guard. A flash is a pair of opposing luminance swings
// larger than the threshold; guidance allows at most three per second. When a
// new swing would exceed the budget, the guard returns a mix factor below 1 so
// the caller blends toward the previous frame and the swing stays small.
export function createFlashGuard() {
  let shown = null,
    swings = [],
    lastDir = 0;
  return {
    reset() {
      shown = null;
      swings = [];
      lastDir = 0;
    },
    // Going dark (blackout) is always allowed and is not counted as a flash.
    dark() {
      shown = 0;
      lastDir = -1;
    },
    // True when one or two more swings within a second could engage the limiter,
    // so the caller should keep a copy of the last frame ready.
    armed(now, maxFlashes = 3) {
      return swings.filter((t) => now - t < 1000).length >= maxFlashes * 2 - 2;
    },
    // luminance in [0, 1]; returns k in (0, 1]: 1 shows the frame unchanged.
    check(luminance, now, { maxFlashes = 3, threshold = 0.1 } = {}) {
      if (shown === null) {
        shown = luminance;
        return 1;
      }
      swings = swings.filter((t) => now - t < 1000);
      const delta = luminance - shown;
      if (Math.abs(delta) <= threshold) {
        shown = luminance;
        return 1;
      }
      const dir = Math.sign(delta);
      const opposing = dir !== lastDir;
      if (opposing && swings.length + 1 > maxFlashes * 2) {
        const k = (threshold * 0.9) / Math.abs(delta);
        shown += delta * k;
        return k;
      }
      if (opposing) swings.push(now);
      lastDir = dir;
      shown = luminance;
      return 1;
    },
  };
}

export function describeSource(source) {
  const [kind, a, b] = source.split(':');
  if (kind === 'key') {
    const code = source.slice(4);
    const shift = code.startsWith('Shift+') ? 'Shift ' : '';
    const base = code.replace('Shift+', '');
    return 'Key ' + shift + (base.startsWith('Key') ? base.slice(3) : base.startsWith('Digit') ? base.slice(5) : base);
  }
  return (kind === 'cc' ? 'CC ' : 'Note ') + b + ' · ch ' + a;
}
