import { studioId } from './studio-id.js';
import { defaultGuide, validateGuide, drawGuide } from './guide-path.js';
// Only load an authoring engine when the composition uses it. A classic show
// can still open without initializing the shader compilers or the workshops.
export const ENGINES = {
  rings: { title: 'Zone rings', load: () => import('./ring-lab.js').then((m) => m.ringLab) },
  flame: { title: 'Flame fractals', load: () => import('./flame-lab.js').then((m) => m.flameLab) },
  milk: { title: 'MilkDrop mixer', load: () => import('./milk-lab.js').then((m) => m.milkLab) },
  field: { title: '3D fractals', load: () => import('./field-lab.js').then((m) => m.fieldLab) },
  reaction: {
    title: 'Reaction diffusion',
    load: () => import('./reaction-lab.js').then((m) => m.reactionLab),
  },
  kinetics: { title: 'Kinetic systems', load: () => import('./kinetic-lab.js').then((m) => m.kineticLab) },
  shader: { title: 'ISF shader', load: () => import('./shader-lab.js').then((m) => m.shaderLab) },
  media: { title: 'Media & sprites', load: () => import('./media-lab.js').then((m) => m.mediaLab) },
  library: { title: 'Scene library', load: () => import('./library-lab.js').then((m) => m.libraryLab) },
};
export const BLENDS = [
  'normal',
  'screen',
  'add',
  'multiply',
  'overlay',
  'difference',
  'lighten',
  'darken',
];
const MODES = ['linear', 'smooth', 'hold', 'bezier'];
const BANDS = ['none', 'bass', 'mid', 'treble', 'level'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function numeric(v, lo, hi, label) {
  if (!Number.isFinite(v) || v < lo || v > hi) throw new Error('Invalid ' + label + '.');
  return v;
}
function label(v, max = 96) {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new Error('Use a layer name between 1 and ' + max + ' characters.');
  return v;
}
export const SURFACE_TARGETS = [
  { id: 'opacity', label: 'Layer opacity', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'x', label: 'Horizontal position', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'y', label: 'Vertical position', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'scale', label: 'Layer scale', min: 0.05, max: 4, step: 0.01, default: 1 },
  { id: 'rotation', label: 'Layer rotation', min: -360, max: 360, step: 1, default: 0 },
];
const GUIDE_TARGETS = [
  { id: 'guide.travel', label: 'Guide travel', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'guide.size', label: 'Guide stamp size', min: 0.01, max: 1.5, step: 0.01, default: 0.16 },
];
export function targets(engine, settings) {
  const extra =
    typeof engine.motionTargets === 'function' ? engine.motionTargets(settings) : engine.motionTargets;
  return [
    ...SURFACE_TARGETS,
    ...GUIDE_TARGETS,
    ...(extra || []).map((t) => ({ ...t, id: 'engine.' + t.id })),
  ];
}
export function baseValue(layer, target) {
  if (target.id.startsWith('guide.')) return (layer.guide || defaultGuide())[target.id.slice(6)];
  if (!target.id.startsWith('engine.')) return layer[target.id];
  return target.value?.(layer.settings) ?? target.default ?? target.min;
}
export async function newLayer(id) {
  if (!Object.hasOwn(ENGINES, id)) throw new Error('Unknown visual engine.');
  const engine = await ENGINES[id].load();
  return {
    id: 'layer-' + studioId(),
    name: ENGINES[id].title,
    engine: id,
    enabled: true,
    blend: 'normal',
    ...Object.fromEntries(SURFACE_TARGETS.map((t) => [t.id, t.default])),
    settings: engine.defaults(),
    tracks: [],
  };
}
export async function sceneToArtwork(scene) {
  if (scene.kind === 'artwork') return structuredClone(scene.descriptor.model);
  const engineKey =
    { milk: 'milk', milk2: 'milk', flame: 'flame', shader: 'shader' }[scene.kind] || 'library';
  const layer = await newLayer(engineKey);
  if (scene.kind === 'milk2')
    layer.settings = (await import('./milk-lab-format.js')).splitDouble(scene.source).settings;
  else if (scene.kind === 'milk') {
    layer.settings.decks[0] = { name: scene.name.slice(0, 100), source: scene.source };
    Object.assign(layer.settings, { mix: 0, mode: 'crossfade', beat: 'off' });
  } else if (scene.kind === 'flame')
    layer.settings = (await import('./flame-lab-model.js')).importFlameXml(scene.source);
  else if (scene.kind === 'shader') layer.settings = { source: scene.source, values: {} };
  else layer.settings.preset = scene.id;
  layer.name = scene.name.slice(0, 96);
  const model = newArt();
  model.layers = [layer];
  return model;
}
export const ASPECTS = {
  output: 0,
  '16:9': 16 / 9,
  '32:9': 32 / 9,
  '9:16': 9 / 16,
  '4:3': 4 / 3,
  '1:1': 1,
};
export function frameSize(longEdge, ratio) {
  return ratio >= 1
    ? [longEdge, Math.max(1, Math.round(longEdge / ratio))]
    : [Math.max(1, Math.round(longEdge * ratio)), longEdge];
}
export const newArt = () => ({
  version: 1,
  aspect: 'output',
  duration: 12,
  loop: true,
  background: '#060b0b',
  layers: [],
});
export const DEFAULT_HANDLES = [0.42, 0, 0.58, 1];
function bezierEase(p, handles) {
  const [x1, y1, x2, y2] = handles || DEFAULT_HANDLES;
  const cubic = (t, a, b) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 20; i++) {
    const q = (lo + hi) / 2;
    if (cubic(q, x1, x2) < p) lo = q;
    else hi = q;
  }
  return cubic((lo + hi) / 2, y1, y2);
}
export function valueAt(track, time, fallback) {
  const keys = track.keys;
  if (!keys.length) return fallback;
  if (time <= keys[0].t) return keys[0].v;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i];
    if (time === b.t) return b.v;
    if (time > b.t) continue;
    if (a.curve === 'hold') return a.v;
    let p = (time - a.t) / (b.t - a.t);
    if (a.curve === 'smooth') p = p * p * (3 - 2 * p);
    if (a.curve === 'bezier') p = bezierEase(p, a.handles);
    return a.v + (b.v - a.v) * p;
  }
  return keys.at(-1).v;
}
function cleanTrack(track, map, duration) {
  const target = map.get(track?.target);
  if (!target || !Array.isArray(track.keys) || track.keys.length > 120 || !BANDS.includes(track.band))
    throw new Error('Invalid animation track.');
  const amount = numeric(track.amount, -1, 1, 'audio modulation depth');
  let last = -1;
  const keys = track.keys.map((k) => {
    if (!k || !MODES.includes(k.curve) || k.t <= last)
      throw new Error('Keyframes must have unique, increasing times and a valid curve.');
    last = numeric(k.t, 0, duration, 'keyframe time');
    const key = { t: last, v: numeric(k.v, target.min, target.max, 'keyframe value'), curve: k.curve };
    if (k.curve === 'bezier') {
      const h = k.handles ?? DEFAULT_HANDLES;
      if (!Array.isArray(h) || h.length !== 4)
        throw new Error('Bezier keys need four control coordinates.');
      key.handles = h.map((v) => numeric(v, 0, 1, 'Bezier control coordinate'));
    }
    return key;
  });
  return { target: track.target, band: track.band, amount, keys };
}
export function validateArtworkDocument(doc) {
  if (
    doc?.format !== 'prism-artwork' ||
    doc.version !== 1 ||
    typeof doc.name !== 'string' ||
    !doc.name.trim() ||
    doc.name.length > 96
  )
    throw new Error('Choose a Prism Stage artwork.');
  return doc;
}
export async function prepareArtwork(model, cache = new Map(), { prepareResources = true } = {}) {
  if (
    model?.version !== 1 ||
    typeof model.loop !== 'boolean' ||
    !/^#[0-9a-f]{6}$/i.test(model.background) ||
    !Array.isArray(model.layers) ||
    !model.layers.length ||
    model.layers.length > 12
  )
    throw new Error('A composition needs one to twelve layers and a valid canvas.');
  const aspect = model.aspect ?? 'output';
  if (!Object.hasOwn(ASPECTS, aspect)) throw new Error('Unknown composition aspect ratio.');
  const duration = numeric(model.duration, 1, 600, 'composition duration');
  const ids = new Set(),
    layers = [],
    runtimes = [];
  for (const source of model.layers) {
    if (
      !source ||
      typeof source.id !== 'string' ||
      !/^layer-[\w-]{1,80}$/.test(source.id) ||
      ids.has(source.id) ||
      !Object.hasOwn(ENGINES, source.engine) ||
      typeof source.enabled !== 'boolean' ||
      !BLENDS.includes(source.blend) ||
      !Array.isArray(source.tracks)
    )
      throw new Error('Invalid composition layer.');
    ids.add(source.id);
    const engine = await ENGINES[source.engine].load();
    const settings = engine.validate(structuredClone(source.settings));
    const slot = {
      id: source.id,
      engine: source.engine,
      name: label(source.name),
      enabled: source.enabled,
      blend: source.blend,
      settings,
    };
    if (source.guide != null) slot.guide = validateGuide(source.guide);
    for (const t of SURFACE_TARGETS) slot[t.id] = numeric(source[t.id], t.min, t.max, t.label);
    const supported = new Map(targets(engine, settings).map((t) => [t.id, t]));
    if (source.tracks.length > supported.size) throw new Error('Too many animation tracks.');
    slot.tracks = source.tracks.map((t) => cleanTrack(t, supported, duration));
    if (new Set(slot.tracks.map((t) => t.target)).size !== slot.tracks.length)
      throw new Error('Only one track per target is supported.');
    const signature = source.engine + ' ' + JSON.stringify(settings);
    let prepared = cache.get(signature);
    if (prepareResources && engine.prepare && !prepared) {
      prepared = await engine.prepare(settings);
      cache.set(signature, prepared);
      if (cache.size > 16) cache.delete(cache.keys().next().value);
    }
    layers.push(slot);
    runtimes.push({ engine, prepared, signature, supported });
  }
  return {
    model: { version: 1, aspect, duration, loop: model.loop, background: model.background, layers },
    runtimes,
  };
}
export function sceneTime(time, model) {
  return model.loop
    ? ((Math.max(0, time) % model.duration) + model.duration) % model.duration
    : clamp(time, 0, model.duration);
}
export function valuesFor(layer, supported, time, audio) {
  const surface = Object.fromEntries(SURFACE_TARGETS.map((t) => [t.id, layer[t.id]])),
    animated = {};
  for (const track of layer.tracks) {
    const def = supported.get(track.target);
    let v = valueAt(track, time, baseValue(layer, def));
    if (track.band !== 'none') v += (audio?.[track.band] || 0) * track.amount * (def.max - def.min);
    v = clamp(v, def.min, def.max);
    if (track.target.startsWith('engine.')) animated[track.target.slice(7)] = v;
    else surface[track.target] = v;
  }
  return { surface, animated };
}
// Keep stateful simulations alive while only layer placement or animation curves change.
export function createArtworkPlayer(canvas, descriptor, options = {}) {
  const outer = canvas.getContext('2d', { alpha: false });
  let content = canvas,
    ctx = outer;
  const slots = new Map();
  let current,
    preparingFrame = false;
  function update(next) {
    const incomingRatio = ASPECTS[next.model.aspect],
      w = canvas.width,
      h = canvas.height;
    const width = incomingRatio ? Math.min(w, Math.round(h * incomingRatio)) : w;
    const height = incomingRatio ? Math.min(h, Math.round(w / incomingRatio)) : h;
    const letterbox = width !== w || height !== h;
    const previousContent = content;
    content = letterbox ? (content === canvas ? document.createElement('canvas') : content) : canvas;
    if (content.width !== width) content.width = width;
    if (content.height !== height) content.height = height;
    ctx = content.getContext('2d', { alpha: false });
    const staged = new Map(),
      edits = [];
    try {
      next.model.layers.forEach((layer, i) => {
        if (!layer.enabled) return;
        const rt = next.runtimes[i],
          old = slots.get(layer.id),
          existing = old?.surface.width === width && old.surface.height === height ? old : null;
        if (existing?.signature === rt.signature) {
          staged.set(layer.id, existing);
          return;
        }
        if (
          existing?.engine === rt.engine &&
          existing.player.setSettings &&
          (existing.player.canSetSettings?.(layer.settings) ?? true)
        ) {
          edits.push({ existing, layer, rt });
          staged.set(layer.id, existing);
          return;
        }
        const surface = document.createElement('canvas');
        surface.width = width;
        surface.height = height;
        const player = rt.engine.createPlayer(
          surface,
          structuredClone(layer.settings),
          rt.prepared,
          options,
        );
        staged.set(layer.id, { surface, player, engine: rt.engine, signature: rt.signature });
      });
      for (const { existing, layer, rt } of edits) {
        existing.player.setSettings(structuredClone(layer.settings), rt.prepared);
        existing.signature = rt.signature;
      }
    } catch (error) {
      for (const [id, slot] of staged) if (slots.get(id) !== slot) slot.player.dispose?.();
      content = previousContent;
      ctx = content.getContext('2d', { alpha: false });
      throw error;
    }
    for (const [id, slot] of slots) if (staged.get(id) !== slot) slot.player.dispose?.();
    slots.clear();
    for (const [id, slot] of staged) slots.set(id, slot);
    current = next;
  }
  function renderAt(t, controls, audio, offlineFrames) {
    const { model, runtimes } = current;
    ctx.fillStyle = model.background;
    ctx.fillRect(0, 0, content.width, content.height);
    for (let i = 0; i < model.layers.length; i++) {
      const layer = model.layers[i],
        slot = slots.get(layer.id);
      if (!slot) continue;
      const { surface: s, animated } = valuesFor(layer, runtimes[i].supported, t, audio);
      if (s.opacity <= 0) continue;
      slot.player.render(t, controls, audio, animated, {
        inputCanvas: content,
        offlineFrame: offlineFrames?.get(layer.id),
      });
      ctx.save();
      ctx.globalAlpha = s.opacity;
      ctx.globalCompositeOperation =
        layer.blend === 'normal' ? 'source-over' : layer.blend === 'add' ? 'lighter' : layer.blend;
      ctx.translate(content.width * (0.5 + s.x), content.height * (0.5 + s.y));
      ctx.rotate((s.rotation * Math.PI) / 180);
      ctx.scale(s.scale, s.scale);
      if (layer.guide?.enabled) {
        const g = layer.guide;
        drawGuide(
          ctx,
          slot.surface,
          { ...g, travel: s['guide.travel'] ?? g.travel, size: s['guide.size'] ?? g.size },
          content.width,
          content.height,
        );
      } else ctx.drawImage(slot.surface, -content.width / 2, -content.height / 2);
      ctx.restore();
    }
    if (content !== canvas) {
      outer.fillStyle = 'black';
      outer.fillRect(0, 0, canvas.width, canvas.height);
      outer.drawImage(
        content,
        Math.floor((canvas.width - content.width) / 2),
        Math.floor((canvas.height - content.height) / 2),
      );
    }
  }
  update(descriptor);
  async function renderOfflineAt(t, c, a, frameOptions) {
    if (preparingFrame) throw new Error('This composition is already preparing an offline frame.');
    const descriptor = current,
      { model, runtimes } = descriptor,
      frames = new Map();
    preparingFrame = true;
    try {
      for (const [i, layer] of model.layers.entries()) {
        frameOptions?.signal?.throwIfAborted();
        const player = slots.get(layer.id)?.player;
        if (player?.seekOffline) {
          const { animated } = valuesFor(layer, runtimes[i].supported, t, a);
          frames.set(layer.id, await player.seekOffline(t, animated, frameOptions));
        }
        if (current !== descriptor) throw new Error('The composition changed during offline rendering.');
      }
      frameOptions?.signal?.throwIfAborted();
      renderAt(t, c, a, frames);
    } finally {
      preparingFrame = false;
    }
  }
  return {
    update,
    renderAt,
    renderOfflineAt,
    render(t, c, a) {
      renderAt(sceneTime(t, current.model), c, a);
    },
    clearHistory(id) {
      return slots.get(id)?.player.clearHistory?.() ?? false;
    },
    telemetry(id) {
      return slots.get(id)?.player.getTelemetry?.();
    },
    dispose() {
      for (const slot of slots.values()) slot.player.dispose?.();
      slots.clear();
      current = null;
    },
  };
}
