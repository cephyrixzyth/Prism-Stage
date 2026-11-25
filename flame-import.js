import {
  DEPTH_PLANES,
  CAMERA_FIELDS,
  radians,
  affinePoint,
  cameraMatrix,
  projectPoint,
  prepareBinding,
  validateBinding,
  bindPoint,
} from './flame-spatial.js';
import { prepareExpressionForm, validateExpression } from './flame-lab-expression.js';

// A bounded flame reader. Keep the transform dialect explicit so importing a
// file with an unfamiliar variation never silently changes its geometry.
const IDENTITY = [1, 0, 0, 1, 0, 0];
export const FLAME_VARIATIONS = Object.freeze([
  'linear',
  'linear3D',
  'sinusoidal',
  'spherical',
  'swirl',
  'horseshoe',
  'polar',
  'disc',
  'bubble',
  'hemisphere',
  'blur',
  'bent',
  'cylinder',
  'diamond',
  'ex',
  'exponential',
  'eyefish',
  'fisheye',
  'handkerchief',
  'heart',
  'hyperbolic',
  'julia',
  'spiral',
  'blob',
  'curl',
  'julian',
  'juliascope',
  'pdj',
  'rectangles',
  'waves2',
  'spherical3D',
  'zscale',
  'ztranslate',
  'zcone',
]);
export const FLAME_PARAMETERS = Object.freeze({
  blob: { low: 0.3, high: 1.2, waves: 6 },
  curl: { c1: 0.1, c2: 0 },
  julian: { power: 3, dist: 1 },
  juliascope: { power: 3, dist: 1 },
  pdj: { a: 1, b: 2, c: 3, d: 4 },
  rectangles: { x: 0.3, y: 0.2 },
  waves2: { scalex: 0.25, scaley: 0.5, freqx: Math.PI / 2, freqy: Math.PI / 4 },
});
const parameterKeys = new Map(
  Object.entries(FLAME_PARAMETERS).flatMap(([variation, fields]) =>
    Object.keys(fields).map((field) => [variation + '_' + field, variation]),
  ),
);
export function flameVariation(name, weight, parameters) {
  const spec = FLAME_PARAMETERS[name];
  if (!spec) {
    if (parameters !== undefined) throw Error('No parameters are defined for ' + name + '.');
    return [name, weight];
  }
  if (
    parameters !== undefined &&
    (!parameters ||
      typeof parameters !== 'object' ||
      Array.isArray(parameters) ||
      Object.keys(parameters).some((key) => !Object.hasOwn(spec, key)))
  )
    throw Error('Unknown parameters for ' + name + '.');
  const result = { ...spec, ...parameters };
  for (const [key, value] of Object.entries(result)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e6)
      throw Error('Invalid ' + name + ' ' + key + '.');
    if (key === 'power' && (!Number.isInteger(value) || value === 0 || Math.abs(value) > 1024))
      throw Error('Julia power must be a nonzero integer from −1024 to 1024.');
  }
  return [name, weight, result];
}
const VARIATIONS = new Set(FLAME_VARIATIONS);
const TRANSFORM_FIELDS = new Set([
  'name',
  'weight',
  'color',
  'symmetry',
  'color_speed',
  'coefs',
  'post',
  ...DEPTH_PLANES,
  'prism_binding',
  'prism_expression',
  'chaos',
  'opacity',
  'color_type',
  'material',
  'material_speed',
  'animate',
  'draw_mode',
]);
const TAU = Math.PI * 2;

function number(value, name, min = -1e6, max = 1e6) {
  const result = Number(value);
  if (
    value === null ||
    String(value).trim() === '' ||
    !Number.isFinite(result) ||
    result < min ||
    result > max
  ) {
    throw new Error('Invalid ' + name + ' in flame.');
  }
  return result;
}

function value(node, key, fallback, min, max) {
  return node.hasAttribute(key) ? number(node.getAttribute(key), key, min, max) : fallback;
}

function numbers(text, count, field, min, max) {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== count) throw new Error(field + ' requires ' + count + ' values.');
  return parts.map((x) => number(x, field, min, max));
}

function vector(node, field, fallback, min, max) {
  return node.hasAttribute(field)
    ? numbers(node.getAttribute(field), fallback.length, field, min, max)
    : [...fallback];
}

function transform(node, count) {
  if (node.children.length) throw new Error('Nested transform data is unsupported.');
  let expression;
  if (node.hasAttribute('prism_expression')) {
    try {
      expression = validateExpression(JSON.parse(node.getAttribute('prism_expression')));
    } catch (error) {
      throw Error('Invalid variation expression metadata. ' + error.message);
    }
  }
  const variations = [];
  for (const { name, value: raw } of node.attributes) {
    if (VARIATIONS.has(name)) {
      const amount = number(raw, name, -1000, 1000);
      if (amount !== 0 || expression) {
        const specs = FLAME_PARAMETERS[name];
        const params = specs
          ? Object.fromEntries(
              Object.entries(specs).map(([key, base]) => [key, value(node, name + '_' + key, base)]),
            )
          : undefined;
        variations.push(flameVariation(name, amount, params));
      }
    } else if (parameterKeys.has(name) && node.hasAttribute(parameterKeys.get(name))) {
      continue;
    } else if (!TRANSFORM_FIELDS.has(name)) {
      throw new Error('Unsupported flame transform field or variation: ' + name);
    }
  }
  if (!expression?.weight && !variations.some(([, w]) => w !== 0))
    throw new Error('Each transform needs at least one supported nonzero variation.');
  if (
    node.hasAttribute('color_type') &&
    !['DIFFUSION', 'UNSET'].includes(node.getAttribute('color_type').toUpperCase())
  ) {
    throw new Error('Only diffusion coloring is supported.');
  }
  if (node.hasAttribute('draw_mode') && node.getAttribute('draw_mode').toUpperCase() !== 'NORMAL') {
    throw new Error('Only normal transform drawing is supported.');
  }
  if (node.hasAttribute('opacity') && value(node, 'opacity', 1) !== 1)
    throw new Error('Only fully visible transforms are supported.');
  let binding;
  if (node.hasAttribute('prism_binding')) {
    try {
      binding = validateBinding(JSON.parse(node.getAttribute('prism_binding')));
    } catch (error) {
      throw Error('Invalid orbit guide metadata. ' + error.message);
    }
  }
  const speed = value(node, 'color_speed', (1 - value(node, 'symmetry', 0, -1, 1)) / 2, 0, 1);
  return {
    weight: value(node, 'weight', 1, 0, 1e6),
    color: value(node, 'color', 0, 0, 1),
    speed,
    variations,
    ...(expression ? { expression } : {}),
    coefs: vector(node, 'coefs', IDENTITY),
    post: vector(node, 'post', IDENTITY),
    ...Object.fromEntries(
      DEPTH_PLANES.filter((k) => node.hasAttribute(k)).map((k) => [k, vector(node, k, IDENTITY)]),
    ),
    ...(binding ? { binding } : {}),
    chaos: node.hasAttribute('chaos')
      ? numbers(node.getAttribute('chaos'), count, 'chaos', 0, 1e6)
      : null,
  };
}

function palette(layer) {
  const palettes = [...layer.children].filter((node) => node.tagName === 'palette');
  const colors = [...layer.children].filter((node) => node.tagName === 'color');
  if (palettes.length + Number(colors.length > 0) > 1)
    throw new Error('Only one flame palette is supported.');
  if (palettes.length) {
    const node = palettes[0];
    const hex = node.textContent.replace(/\s/g, '');
    const count = value(node, 'count', hex.length / 6, 1, 256);
    if (
      (node.getAttribute('format') || 'RGB').toUpperCase() !== 'RGB' ||
      count !== Math.floor(count) ||
      !/^[\da-f]+$/i.test(hex) ||
      hex.length !== count * 6
    ) {
      throw new Error('Expected a packed RGB flame palette with up to 256 colors.');
    }
    return hex.match(/.{6}/g).map((color) => [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16)));
  }
  if (colors.length) {
    if (colors.length > 256) throw new Error('Flame palette has too many color stops.');
    const stops = new Map();
    for (const node of colors) {
      const index = value(node, 'index', -1, 0, 255);
      if (!Number.isInteger(index) || index < 0 || !node.hasAttribute('rgb') || stops.has(index))
        throw new Error('Invalid indexed flame color.');
      stops.set(index, numbers(node.getAttribute('rgb'), 3, 'RGB color', 0, 255));
    }
    const indexes = [...stops.keys()].sort((a, b) => a - b);
    return Array.from({ length: 256 }, (_, i) => {
      const high = indexes.find((index) => index >= i) ?? indexes[indexes.length - 1];
      const low = indexes.findLast((index) => index <= i) ?? indexes[0];
      const u = high === low ? 0 : (i - low) / (high - low);
      return stops
        .get(low)
        .map((channel, c) => Math.round(channel + (stops.get(high)[c] - channel) * u));
    });
  }
  return [
    [35, 65, 90],
    [40, 176, 171],
    [199, 218, 160],
    [255, 184, 110],
  ];
}

export function parseFlame(xmlString) {
  if (typeof xmlString !== 'string' || xmlString.length > 1024 * 1024)
    throw new Error('Flame files must be 1 MiB or smaller.');
  if (/<!DOCTYPE|<!ENTITY/i.test(xmlString))
    throw new Error('Flame XML must contain only local scene data.');
  const doc = new DOMParser().parseFromString(xmlString, 'application/xml');
  let root = doc.documentElement;
  if (!root || doc.querySelector('parsererror')) throw new Error('Invalid flame XML.');
  if (root.tagName === 'flames') {
    if (root.children.length !== 1) throw new Error('Export one flame per file.');
    root = root.firstElementChild;
  }
  if (!['flame', 'jwf-flame'].includes(root.tagName))
    throw new Error('Expected a flame or jwf-flame element.');
  if (root.hasAttribute('prism_morph'))
    throw Error('Open this Prism morph XML in the Workshop flame editor to restore its two poses.');
  let layer = root;
  if (root.tagName === 'jwf-flame') {
    if (root.children.length !== 1 || root.firstElementChild.tagName !== 'layer')
      throw new Error('Only single-layer JWildfire flames are supported.');
    layer = root.firstElementChild;
    if (
      value(layer, 'visible', 1) !== 1 ||
      value(layer, 'weight', 1) !== 1 ||
      value(layer, 'density', 1) !== 1 ||
      layer.getAttribute('gradient_map')
    ) {
      throw new Error('Weighted, hidden or texture-mapped layers are unsupported.');
    }
  }
  for (const key of ['cam_dof', 'cam_bank', 'solid_rendering_enabled', 'cam_zdimish']) {
    if (value(root, key, 0) !== 0)
      throw new Error('Unsupported flame camera/render setting: ' + key + '.');
  }
  if (root.hasAttribute('stereo3d_mode') && root.getAttribute('stereo3d_mode').toUpperCase() !== 'NONE')
    throw Error('Unsupported flame camera/render setting: stereo3d_mode.');
  const preserveZ = value(root, 'preserve_z', 0, 0, 1);
  if (!Number.isInteger(preserveZ)) throw Error('Invalid preserve_z flag in flame.');
  const camera3D = {};
  for (const [id, , field] of CAMERA_FIELDS) {
    const raw =
      id === 'perspective' && root.hasAttribute('cam_perspective')
        ? value(root, 'cam_perspective', 0)
        : value(root, field, 0);
    if (raw) camera3D[id] = id === 'yaw' || id === 'pitch' || id === 'bank' ? raw / radians : raw;
  }
  for (const node of layer.children) {
    if (!['xform', 'finalxform', 'palette', 'color'].includes(node.tagName))
      throw new Error('Unsupported flame element: ' + node.tagName);
  }
  const regular = [...layer.children].filter((node) => node.tagName === 'xform');
  const finals = [...layer.children].filter((node) => node.tagName === 'finalxform');
  if (!regular.length || regular.length > 64 || finals.length > 1)
    throw new Error('Use 1–64 transforms and at most one final transform.');
  const transforms = regular.map((node) => transform(node, regular.length));
  if (!transforms.some((item) => item.weight > 0))
    throw new Error('At least one transform needs positive weight.');
  for (const item of transforms) {
    if (item.chaos && transforms.every((candidate, j) => candidate.weight * item.chaos[j] === 0)) {
      throw new Error('Chaos weights leave a transform with no possible successor.');
    }
  }
  const size = vector(root, 'size', [640, 480], 1, 262144);
  const rawBackground = vector(root, 'background', [0, 0, 0], 0, 255);
  const multiplier = rawBackground.every((c) => c <= 1) ? 255 : 1;
  const warnings = [];
  if (!layer.querySelector('palette, color')) warnings.push('Using the studio fallback palette.');
  if (
    root.hasAttribute('filter') ||
    root.hasAttribute('estimator_radius') ||
    root.hasAttribute('quality')
  ) {
    warnings.push('Sampling and filtering use the studio live renderer.');
  }
  return {
    type: 'flame',
    ...(Object.keys(camera3D).length ? { camera3D } : {}),
    ...(preserveZ ? { preserveZ: true } : {}),
    name: (root.getAttribute('name') || 'Imported flame').trim().slice(0, 120) || 'Imported flame',
    size,
    center: vector(root, 'center', [0, 0]),
    scale: value(root, 'scale', 50, 0.00001, 1e6),
    zoom: value(root, 'cam_zoom', 1, 0.00001, 1e5),
    rotate: value(root, 'rotate', 0),
    gamma: value(root, 'gamma', 2.2, 0.01, 25),
    brightness: value(root, 'brightness', 4, 0, 10000),
    background: rawBackground.map((c) => Math.round(c * multiplier)),
    transforms,
    final: finals.length ? transform(finals[0], regular.length) : null,
    colors: palette(layer),
    warnings,
  };
}

// The orbit feeds the next ordinary transform. A final transform affects the
// plotted point only, so it never changes which attractor is being sampled.
function applyTransform(form, point, random, preserveZ) {
  affinePoint(point, form.coefs, form.yzCoefs, form.zxCoefs);
  const { x, y, z } = point;
  const r2 = x * x + y * y;
  let ox = 0,
    oy = 0,
    oz = 0;
  for (const [name, weight, params] of form.variations) {
    let vx = x,
      vy = y,
      vz = preserveZ ? z : 0;
    switch (name) {
      case 'linear3D':
        vz = z;
        break;
      case 'spherical3D': {
        const r = 1 / Math.max(1e-12, r2 + z * z);
        vx = x * r;
        vy = y * r;
        vz = z * r;
        break;
      }
      case 'zscale':
        vx = vy = 0;
        vz = z;
        break;
      case 'ztranslate':
        vx = vy = 0;
        vz = 1;
        break;
      case 'zcone':
        vx = vy = 0;
        vz = Math.sqrt(r2);
        break;
      case 'sinusoidal':
        vx = Math.sin(x);
        vy = Math.sin(y);
        break;
      case 'spherical':
        vx /= Math.max(1e-12, r2);
        vy /= Math.max(1e-12, r2);
        break;
      case 'swirl': {
        const s = Math.sin(r2),
          c = Math.cos(r2);
        vx = x * s - y * c;
        vy = x * c + y * s;
        break;
      }
      case 'horseshoe': {
        const r = Math.max(1e-12, Math.sqrt(r2));
        vx = (x * x - y * y) / r;
        vy = (2 * x * y) / r;
        break;
      }
      case 'polar':
        vx = Math.atan2(x, y) / Math.PI;
        vy = Math.sqrt(r2) - 1;
        break;
      case 'disc': {
        const theta = Math.atan2(x, y) / Math.PI,
          phase = Math.PI * Math.sqrt(r2);
        vx = theta * Math.sin(phase);
        vy = theta * Math.cos(phase);
        break;
      }
      case 'bubble':
        vz = 2 / (1 + r2 / 4) - 1;
        vx /= 1 + r2 / 4;
        vy /= 1 + r2 / 4;
        break;
      case 'hemisphere':
        vz = 1 / Math.sqrt(1 + r2);
        vx /= Math.sqrt(1 + r2);
        vy /= Math.sqrt(1 + r2);
        break;
      case 'blob': {
        const factor =
          params.low +
          (params.high - params.low) * (0.5 + 0.5 * Math.sin(params.waves * Math.atan2(x, y)));
        vx = x * factor;
        vy = y * factor;
        break;
      }
      case 'curl': {
        const real = 1 + params.c1 * x + params.c2 * (x * x - y * y),
          imag = params.c1 * y + 2 * params.c2 * x * y;
        const divisor = Math.max(1e-12, real * real + imag * imag);
        vx = (x * real + y * imag) / divisor;
        vy = (y * real - x * imag) / divisor;
        break;
      }
      case 'julian':
      case 'juliascope': {
        const branch = Math.floor(random() * Math.abs(params.power));
        const arg = (name === 'juliascope' && branch % 2 ? -1 : 1) * Math.atan2(y, x);
        const angle = (arg + TAU * branch) / params.power,
          radius = Math.max(r2, 1e-16) ** (params.dist / (2 * params.power));
        vx = radius * Math.cos(angle);
        vy = radius * Math.sin(angle);
        break;
      }
      case 'pdj':
        vx = Math.sin(params.a * y) - Math.cos(params.b * x);
        vy = Math.sin(params.c * x) - Math.cos(params.d * y);
        break;
      case 'rectangles': {
        vx = Math.abs(params.x) < 1e-9 ? x : (2 * Math.floor(x / params.x) + 1) * params.x - x;
        vy = Math.abs(params.y) < 1e-9 ? y : (2 * Math.floor(y / params.y) + 1) * params.y - y;
        break;
      }
      case 'waves2':
        vx = x + params.scalex * Math.sin(y * params.freqx);
        vy = y + params.scaley * Math.sin(x * params.freqy);
        break;
      case 'bent':
        vx = x < 0 ? x * 2 : x;
        vy = y < 0 ? y * 0.5 : y;
        break;
      case 'cylinder':
        vx = Math.sin(x);
        break;
      case 'diamond': {
        const r = Math.max(1e-12, Math.sqrt(r2));
        vx = (x / r) * Math.cos(r);
        vy = (y / r) * Math.sin(r);
        break;
      }
      case 'ex': {
        const r = Math.sqrt(r2),
          angle = Math.atan2(x, y);
        const a = Math.sin(angle + r) ** 3,
          b = Math.cos(angle - r) ** 3;
        vx = r * (a + b);
        vy = r * (a - b);
        break;
      }
      case 'exponential': {
        const scale = Math.exp(x - 1),
          angle = Math.PI * y;
        vx = scale * Math.cos(angle);
        vy = scale * Math.sin(angle);
        break;
      }
      case 'fisheye':
      case 'eyefish': {
        const factor = 2 / (Math.sqrt(r2) + 1);
        vx = factor * (name === 'fisheye' ? y : x);
        vy = factor * (name === 'fisheye' ? x : y);
        break;
      }
      case 'handkerchief': {
        const r = Math.sqrt(r2),
          angle = Math.atan2(x, y);
        vx = r * Math.sin(angle + r);
        vy = r * Math.cos(angle - r);
        break;
      }
      case 'heart': {
        const r = Math.sqrt(r2),
          angle = r * Math.atan2(x, y);
        vx = r * Math.sin(angle);
        vy = -r * Math.cos(angle);
        break;
      }
      case 'hyperbolic':
        vx = x / Math.max(r2, 1e-12);
        vy = y;
        break;
      case 'julia': {
        const theta = 0.5 * Math.atan2(x, y) + (random() < 0.5 ? 0 : Math.PI);
        const radius = Math.sqrt(Math.sqrt(r2));
        vx = radius * Math.cos(theta);
        vy = radius * Math.sin(theta);
        break;
      }
      case 'spiral': {
        const r = Math.max(1e-12, Math.sqrt(r2));
        vx = (y / r + Math.sin(r)) / r;
        vy = (x / r - Math.cos(r)) / r;
        break;
      }
      case 'blur': {
        const theta = random() * TAU,
          radius = random();
        vx = radius * Math.cos(theta);
        vy = radius * Math.sin(theta);
        break;
      }
    }
    ox += weight * vx;
    oy += weight * vy;
    oz += weight * vz;
  }
  if (form.compiledExpressions) {
    for (const program of form.compiledExpressions) {
      const p = program.scope;
      p.x = x;
      p.y = y;
      p.z = z;
      p.r2 = r2;
      ox += program.weight * program.x(p);
      oy += program.weight * program.y(p);
      if (program.z) oz += program.weight * program.z(p);
    }
  }
  point.x = ox;
  point.y = oy;
  point.z = oz;
  affinePoint(point, form.post, form.yzPost, form.zxPost);
  point.color += (form.color - point.color) * form.speed;
  if (form.guide) bindPoint(point, form.guide);
}

export function createFlameTexture(scene, maxEdge, options = {}) {
  const ratio = Math.min(maxEdge / Math.max(...scene.size), 1e5);
  const w = Math.max(1, Math.round(scene.size[0] * ratio)),
    h = Math.max(1, Math.round(scene.size[1] * ratio));
  const surface = document.createElement('canvas');
  surface.width = w;
  surface.height = h;
  const ctx = surface.getContext('2d', { alpha: false });
  const buffer = ctx.createImageData(w, h);
  const bins = new Float32Array(w * h * 4);
  const prepare = (form) =>
    form ? { ...prepareExpressionForm(form), guide: prepareBinding(form.binding) } : null;
  const forms = scene.transforms.map(prepare);
  const final = prepare(scene.final),
    camera = scene.camera3D;
  const matrix = camera && cameraMatrix({ ...camera, roll: camera.roll ?? scene.rotate }),
    projected = { x: 0, y: 0 };
  const rows = [null, ...forms.map((f) => f.chaos)].map((row) => {
    let total = 0;
    const sums = forms.map((f, j) => (total += f.weight * (row ? row[j] : 1)));
    return sums.map((s) => s / total);
  });
  const angle = camera ? 0 : (scene.rotate * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  const magnification = scene.scale * scene.zoom * ratio;
  let seed = options.seed ?? 6773241,
    row = 0,
    samples = 0;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const point = { x: 0.12, y: -0.09, z: 0, color: 0.5 },
    plot = { ...point };
  const reset = () => {
    point.x = random() - 0.5;
    point.y = random() - 0.5;
    point.z = 0;
    point.color = 0.5;
    row = 0;
  };
  return {
    surface,
    get progress() {
      return Math.min(1, samples / (options.target ?? Math.min(1000000, Math.max(18000, w * h * 4))));
    },
    refine() {
      const target = options.target ?? Math.min(1000000, Math.max(18000, w * h * 4));
      if (samples >= target) return;
      const n = Math.min(target - samples, options.batch ?? Math.max(18000, Math.min(100000, w * h)));
      let warmup = samples ? 0 : 30;
      for (let i = 0; i < n; i++) {
        const thresholds = rows[row],
          dice = random();
        let j = 0;
        while (j < thresholds.length - 1 && dice >= thresholds[j]) j++;
        applyTransform(forms[j], point, random, scene.preserveZ);
        row = j + 1;
        if (
          !Number.isFinite(point.x + point.y + point.z) ||
          Math.abs(point.x) + Math.abs(point.y) + Math.abs(point.z) > 1e9
        ) {
          reset();
          warmup = 20;
          continue;
        }
        if (warmup > 0) {
          warmup--;
          continue;
        }
        let view = point;
        if (final) {
          Object.assign(plot, point);
          applyTransform(final, plot, random, scene.preserveZ);
          view = plot;
        }
        if (matrix && !projectPoint(view, camera, matrix, projected)) continue;
        const x = (matrix ? projected.x : view.x) - scene.center[0],
          y = (matrix ? projected.y : view.y) - scene.center[1];
        const sx = Math.floor(w / 2 + (cos * x - sin * y) * magnification),
          sy = Math.floor(h / 2 + (sin * x + cos * y) * magnification);
        if (!(sx >= 0 && sy >= 0 && sx < w && sy < h)) continue;
        const idx = (sy * w + sx) * 4;
        const rgb =
          scene.colors[
            Math.min(
              scene.colors.length - 1,
              Math.max(0, Math.round(view.color * (scene.colors.length - 1))),
            )
          ];
        bins[idx]++;
        bins[idx + 1] += rgb[0];
        bins[idx + 2] += rgb[1];
        bins[idx + 3] += rgb[2];
      }
      samples += n;
      if (options.deferToneMapping && samples < target) return;
      const norm = Math.log1p((30 * samples) / (w * h));
      for (let i = 0; i < bins.length; i += 4) {
        const hits = bins[i],
          density = hits
            ? Math.min(
                1,
                Math.pow(Math.log1p(hits) / norm, 1 / scene.gamma) * Math.sqrt(scene.brightness / 4),
              )
            : 0;
        for (let k = 0; k < 3; k++) {
          const background = scene.background[k];
          buffer.data[i + k] = hits
            ? background * (1 - density) + (bins[i + k + 1] / hits) * density
            : background;
        }
        buffer.data[i + 3] = 255;
      }
      ctx.putImageData(buffer, 0, 0);
    },
  };
}

export function createFlamePlayer(canvas, scene) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Imported flames require a 2D canvas.');
  let texture = null,
    edge = 0;
  return {
    render(timeSeconds, controls = {}, audio = {}) {
      const nextEdge = Math.min(900, Math.max(64, Math.max(canvas.width, canvas.height)));
      if (nextEdge !== edge) {
        edge = nextEdge;
        texture = createFlameTexture(scene, edge);
      }
      texture.refine();
      const { width: w, height: h } = canvas,
        { surface } = texture;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.fillStyle = 'rgb(' + scene.background.join(',') + ')';
      ctx.fillRect(0, 0, w, h);
      const fit = Math.min(w / surface.width, h / surface.height);
      const scale = fit * (0.65 + 0.7 * (controls.scale ?? 0.5)) * (1 + 0.05 * (audio.bass ?? 0));
      ctx.translate(w / 2, h / 2);
      ctx.rotate(0.1 * (controls.motion ?? 0.5) * Math.sin(timeSeconds * 0.18));
      ctx.filter =
        'hue-rotate(' +
        (controls.hue ?? 0) * 360 +
        'deg) brightness(' +
        (0.55 + 0.9 * (controls.intensity ?? 0.5)) +
        ')';
      ctx.drawImage(
        surface,
        (-surface.width * scale) / 2,
        (-surface.height * scale) / 2,
        surface.width * scale,
        surface.height * scale,
      );
      ctx.restore();
    },
  };
}
