import {
  buildForm,
  clamp,
  colorAt,
  copy,
  dragSurface,
  targets,
  validStops,
  validateOptions,
  withMotion,
} from './lab-form.js';
import { fieldGpu } from './field-shader.js';
import { fieldCpu } from './field-cpu.js';
import { compileFormula } from './field-formula.js';
import { fieldNames, operationNames, objectEditor, validateObjects } from './field-objects.js';
import { mountStill } from './field-still.js';

const RAD = Math.PI / 180;
const base = {
  objects: [],
  formula: 'len(x,y,z) - 0.82',
  formulaStep: 0.65,
  shape: 'bulb',
  power: 8,
  fold: 1,
  boxScale: 2.12,
  iterations: 7,
  trap: 'plane',
  trapStrength: 0.82,
  azimuth: 31,
  elevation: 18,
  distance: 3.65,
  orbitSpeed: 4,
  roughness: 0.39,
  reflection: 0.14,
  metallic: 0.47,
  lightYaw: -38,
  lightElevation: 48,
  shadow: 0.65,
  occlusion: 0.63,
  exposure: 1.06,
  quality: 'live',
  palette: [
    { at: 0, color: '#344949' },
    { at: 0.32, color: '#268c8b' },
    { at: 0.71, color: '#e4a562' },
    { at: 1, color: '#ffe9bd' },
  ],
};
const limits = {
  formulaStep: [0.08, 1, 0.01],
  power: [2, 15, 0.1],
  fold: [0.45, 1.55, 0.01],
  boxScale: [1.35, 3.4, 0.01],
  iterations: [2, 12, 1],
  trapStrength: [0, 1, 0.01],
  azimuth: [-180, 180, 0.1],
  elevation: [-85, 85, 0.1],
  distance: [1.9, 7, 0.01],
  orbitSpeed: [-30, 30, 0.1],
  roughness: [0.02, 1, 0.01],
  reflection: [0, 1, 0.01],
  metallic: [0, 1, 0.01],
  lightYaw: [-180, 180, 0.1],
  lightElevation: [-60, 85, 0.1],
  shadow: [0, 1, 0.01],
  occlusion: [0, 1, 0.01],
  exposure: [0.35, 2.5, 0.01],
};
const choices = {
  shape: Object.keys(fieldNames),
  trap: ['plane', 'sphere', 'axes'],
  quality: ['live', 'fine'],
};
function validate(raw) {
  const s = validateOptions(raw, base, limits, choices);
  s.palette = validStops(raw.palette ?? base.palette);
  s.objects = validateObjects(raw.objects ?? base.objects);
  s.formula = raw.formula ?? base.formula;
  compileFormula(s.formula);
  return s;
}
const motion = targets(
  {
    power: 'Bulb power',
    fold: 'Fold boundary',
    boxScale: 'Mandelbox scale',
    trapStrength: 'Trap color',
    azimuth: 'Camera azimuth',
    elevation: 'Camera elevation',
    distance: 'Camera distance',
    orbitSpeed: 'Orbit speed',
    lightYaw: 'Light azimuth',
    lightElevation: 'Light elevation',
    roughness: 'Roughness',
    metallic: 'Metallic',
    reflection: 'Reflection',
    shadow: 'Shadow',
    occlusion: 'Occlusion',
    exposure: 'Exposure',
  },
  limits,
  base,
);
const starters = {
  'Copper petal': base,
  'Carved shell': {
    ...base,
    shape: 'bulb',
    objects: [
      { shape: 'sphere', operation: 'subtract', x: 0.53, y: 0.1, z: 0.68, scale: 1.08 },
      { shape: 'torus', operation: 'union', x: 0, y: 0, z: 0, scale: 1.4 },
    ],
  },
  'Ripple vessel': {
    ...base,
    shape: 'custom',
    formula: 'max(len(x,y,z)-0.95,abs(sin(7*x)+sin(7*y)+sin(7*z))-0.52)',
    formulaStep: 0.16,
    azimuth: 12,
  },
  'Glacier vault': {
    ...base,
    shape: 'mandelbox',
    iterations: 9,
    fold: 0.93,
    boxScale: 2.38,
    roughness: 0.21,
    reflection: 0.38,
    trap: 'axes',
    azimuth: 39,
    elevation: 26,
    palette: [
      { at: 0, color: '#113e59' },
      { at: 0.36, color: '#377aaf' },
      { at: 0.7, color: '#77d4e5' },
      { at: 1, color: '#ffe4c7' },
    ],
  },
  'Violet lattice': {
    ...base,
    shape: 'menger',
    iterations: 4,
    fold: 1.07,
    roughness: 0.49,
    reflection: 0.08,
    azimuth: 37,
    elevation: 29,
    orbitSpeed: 2.1,
    palette: [
      { at: 0, color: '#281f56' },
      { at: 0.4, color: '#7e4295' },
      { at: 0.73, color: '#ce6f97' },
      { at: 1, color: '#ffc692' },
    ],
  },
};

function paletteTable(stops, hue) {
  const out = new Uint8Array(256 * 3),
    angle = hue * 2 * Math.PI,
    cs = Math.cos(angle),
    sn = Math.sin(angle) / Math.sqrt(3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = colorAt(stops, i / 255),
      mean = (r + g + b) / 3;
    out[i * 3] = clamp(r * cs + (b - g) * sn + mean * (1 - cs), 0, 255);
    out[i * 3 + 1] = clamp(g * cs + (r - b) * sn + mean * (1 - cs), 0, 255);
    out[i * 3 + 2] = clamp(b * cs + (g - r) * sn + mean * (1 - cs), 0, 255);
  }
  return out;
}
function direction(yaw, pitch) {
  return [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
}
function compositionFor(s) {
  const operands = s.objects.map((o) => ({
    ...o,
    kind: Object.keys(fieldNames).indexOf(o.shape),
    op: Object.keys(operationNames).indexOf(o.operation),
  }));
  const transforms = new Float32Array(operands.flatMap((o) => [o.x, o.y, o.z, o.scale]));
  const kinds = new Float32Array(operands.flatMap((o) => [o.kind, o.op]));
  let bound = s.shape === 'custom' ? 2.6 : 1.85;
  for (const o of operands)
    if (o.op === 0)
      bound = Math.max(
        bound,
        Math.hypot(o.x, o.y, o.z) + (o.shape === 'custom' ? 2.6 : 1.85) * o.scale,
      );
  return { operands, transforms, kinds, bound };
}
function renderParams(s, time, controls, audio, table, { operands, transforms, kinds, bound }) {
  const yaw = (s.azimuth + time * s.orbitSpeed * (0.2 + 1.9 * (controls.motion ?? 0.4))) * RAD;
  const eye = direction(yaw, s.elevation * RAD).map((v) => v * s.distance);
  return {
    shape: choices.shape.indexOf(s.shape),
    trap: choices.trap.indexOf(s.trap),
    fine: s.quality === 'fine',
    eye,
    sun: direction(s.lightYaw * RAD, s.lightElevation * RAD),
    iterations: s.iterations,
    power: s.power,
    fold: s.fold,
    boxScale: s.boxScale,
    trapStrength: s.trapStrength,
    table,
    focal: (0.94 + 0.58 * (controls.scale ?? 0.5)) * (1 + 0.04 * (audio.bass ?? 0)),
    exposure: s.exposure * (0.39 + 0.94 * (controls.intensity ?? 0.65) + 0.13 * (audio.level ?? 0)),
    roughness: s.roughness,
    reflection: s.reflection,
    metallic: s.metallic,
    shadow: s.shadow,
    occlusion: s.occlusion,
    operands,
    transforms,
    kinds,
    bound,
    custom: compileFormula(s.formula),
    formulaStep: s.formulaStep,
  };
}
export function stillParams(raw, time = 0, controls = {}, audio = {}) {
  const s = validate(raw);
  return renderParams(
    s,
    time,
    controls,
    audio,
    paletteTable(s.palette, clamp(controls.hue ?? 0, 0, 1)),
    compositionFor(s),
  );
}
function createPlayer(canvas, settings) {
  let state = validate(settings),
    lastHue = -1,
    table,
    backend,
    lastCpuCall = -Infinity,
    previousTime = -Infinity,
    lastKey = '';
  const ctx = canvas.getContext('2d', { alpha: false });
  let surface,
    gpu,
    glSurface,
    composition = compositionFor(state),
    outWidth = 0,
    outHeight = 0;
  function software() {
    gpu = null;
    surface = document.createElement('canvas');
    backend = fieldCpu(surface);
    lastKey = '';
  }
  const lost = (e) => {
    e.preventDefault();
    software();
  };
  function initialize() {
    surface = document.createElement('canvas');
    glSurface = surface;
    try {
      gpu = fieldGpu(surface, compileFormula(state.formula));
    } catch {
      gpu = null;
    }
    if (gpu) {
      backend = gpu;
      surface.addEventListener('webglcontextlost', lost, { once: true });
    } else software();
  }
  function release() {
    glSurface.removeEventListener('webglcontextlost', lost);
    backend?.dispose?.();
  }
  initialize();
  return {
    get backend() {
      return gpu ? 'webgl' : 'cpu';
    },
    setSettings(next) {
      const updated = validate(next),
        changed = updated.formula !== state.formula;
      state = updated;
      composition = compositionFor(state);
      if (changed) {
        release();
        initialize();
      }
      lastHue = -1;
      lastKey = '';
    },
    render(time = 0, controls = {}, audio = {}, animated) {
      if (!canvas.width || !canvas.height) return;
      if (canvas.width !== outWidth || canvas.height !== outHeight) {
        outWidth = canvas.width;
        outHeight = canvas.height;
        lastKey = '';
      }
      const s = withMotion(state, motion, animated),
        fine = s.quality === 'fine',
        hue = clamp(controls.hue ?? 0, 0, 1);
      if (hue !== lastHue) {
        table = paletteTable(s.palette, hue);
        lastHue = hue;
      }
      const budget = gpu ? (fine ? 1100000 : 230400) : fine ? 17424 : 6400;
      const ratio = Math.min(1, Math.sqrt(budget / (canvas.width * canvas.height)));
      const w = Math.max(1, Math.round(canvas.width * ratio)),
        h = Math.max(1, Math.round(canvas.height * ratio));
      if (surface.width !== w || surface.height !== h) {
        surface.width = w;
        surface.height = h;
        lastKey = '';
      }
      const p = renderParams(s, time, controls, audio, table, composition);
      const key = [
        ...p.eye,
        ...p.sun,
        p.shape,
        p.trap,
        p.fine,
        p.iterations,
        p.power,
        p.fold,
        p.boxScale,
        p.trapStrength,
        p.focal,
        p.exposure,
        p.roughness,
        p.reflection,
        p.metallic,
        p.shadow,
        p.occlusion,
        hue,
      ].join('/');
      if (key !== lastKey && (gpu || !lastKey || time <= previousTime || time - lastCpuCall >= 0.1)) {
        backend.render(p);
        lastKey = key;
        lastCpuCall = time;
        ctx.drawImage(surface, 0, 0, canvas.width, canvas.height);
      }
      previousTime = time;
    },
    dispose() {
      release();
      surface.width = 1;
      surface.height = 1;
    },
  };
}
function mountEditor(host, settings, onEdit, { previewCanvas } = {}) {
  const form = buildForm(host, settings, validate, onEdit),
    geometry = form.group('Field geometry');
  form.starters(geometry, starters);
  form.select(geometry, 'shape', 'Distance field', fieldNames);
  const power = form.range(geometry, 'power', 'Bulb power', limits.power),
    fold = form.range(geometry, 'fold', 'Fold boundary', limits.fold);
  const scale = form.range(geometry, 'boxScale', 'Mandelbox scale', limits.boxScale);
  form.bindings.push((s) => {
    const used = new Set([s.shape, ...s.objects.map((o) => o.shape)]);
    power.closest('label').hidden = !used.has('bulb');
    fold.closest('label').hidden = !used.has('menger') && !used.has('mandelbox');
    scale.closest('label').hidden = !used.has('mandelbox');
  });
  form.range(geometry, 'iterations', 'Formula iterations', limits.iterations);
  form.select(geometry, 'quality', 'Sampling', { live: 'Live', fine: 'Fine' });
  const construction = form.group('Constructive geometry');
  objectEditor(form, construction);
  const formula = form.group('Custom distance formula'),
    input = document.createElement('textarea');
  input.rows = 3;
  input.spellcheck = false;
  form.row(formula, 'Distance expression', input);
  const help = document.createElement('small');
  help.textContent =
    'Use x, y, z; +, −, *, /; abs, sqrt, sin, cos, min, max and len(x,y,z). Negative values are inside.';
  formula.append(help);
  input.onchange = () => form.change({ formula: input.value });
  form.bindings.push((s) => {
    if (document.activeElement !== input) input.value = s.formula;
  });
  form.range(formula, 'formulaStep', 'March step factor', limits.formulaStep);
  const camera = form.group('Camera');
  dragSurface(
    form,
    camera,
    'Orbit camera · drag or use arrow keys. Scroll to dolly.',
    previewCanvas,
    (s) => [(s.azimuth + 180) / 360, (85 - s.elevation) / 170],
    (x, y) =>
      form.change({
        azimuth: (x - Math.floor(x)) * 360 - 180,
        elevation: clamp(85 - y * 170, -85, 85),
      }),
    (delta) =>
      form.change({ distance: clamp(form.get().distance * (delta > 0 ? 1.08 : 0.925), 1.9, 7) }),
  );
  form.range(camera, 'azimuth', 'Camera azimuth', limits.azimuth, '°');
  form.range(camera, 'elevation', 'Camera elevation', limits.elevation, '°');
  form.range(camera, 'distance', 'Dolly distance', limits.distance);
  form.range(camera, 'orbitSpeed', 'Auto orbit', limits.orbitSpeed, '°/s');
  const material = form.group('Material');
  form.select(material, 'trap', 'Orbit trap', { plane: 'Plane', sphere: 'Sphere', axes: 'Axes' });
  for (const [key, title] of [
    ['trapStrength', 'Trap color'],
    ['roughness', 'Roughness'],
    ['metallic', 'Metallic'],
    ['reflection', 'Reflection'],
  ])
    form.range(material, key, title, limits[key]);
  form.palette(material);
  const light = form.group('Lighting');
  for (const [key, title] of [
    ['lightYaw', 'Light azimuth'],
    ['lightElevation', 'Light elevation'],
    ['shadow', 'Cast shadows'],
    ['occlusion', 'Ambient occlusion'],
    ['exposure', 'Exposure'],
  ])
    form.range(light, key, title, limits[key], key.startsWith('light') ? '°' : '');
  mountStill(form, form.group('Path-traced still'));
  form.sync();
  return () => form.dispose();
}
export const fieldLab = {
  id: 'field',
  title: '3D fractal field',
  defaults: () => copy(base),
  validate,
  motionTargets: motion,
  mountEditor,
  createPlayer,
};
