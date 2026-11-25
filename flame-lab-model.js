import { CAMERA_FIELDS, DEPTH_PLANES, radians, validateBinding } from './flame-spatial.js';
import { FLAME_VARIATIONS, FLAME_PARAMETERS, flameVariation, parseFlame } from './flame-import.js';

import { validateExpression, interpolateExpressions } from './flame-lab-expression.js';

export const IDENTITY = [1, 0, 0, 1, 0, 0];
const clone = (value) => structuredClone(value);
const variations = new Set(FLAME_VARIATIONS);
const copper = ['#180e35', '#653662', '#e56959', '#ffa977', '#f4eabf'];
const reef = ['#04152e', '#245e98', '#00b6a9', '#d1efae', '#ffe1a1'];
const orchid = ['#120b3a', '#522d8a', '#e56ebf', '#ffaa87', '#f4ddff'];
export const PALETTES = { Copper: copper, Seaglass: reef, Orchid: orchid };

export function gradient(colors) {
  return colors.map((color, i) => ({
    position: colors.length === 1 ? 0 : i / (colors.length - 1),
    color,
  }));
}

export function newTransform(index = 0) {
  return {
    name: 'Transform ' + (index + 1),
    weight: 1,
    color: (0.15 + index * 0.31) % 1,
    speed: 0.5,
    coefs: [0.58, 0, 0, 0.58, 0.25, -0.12],
    post: [...IDENTITY],
    variations: [['linear', 1]],
    chaos: null,
  };
}

function recipeForm(index, coefs, weight, color, mix) {
  return { ...newTransform(index), coefs, weight, color, variations: mix };
}
const silk = [
  recipeForm(0, [0.58, 0.33, -0.33, 0.58, -0.52, 0.13], 0.48, 0.1, [['linear', 1]]),
  recipeForm(1, [0.55, -0.44, 0.44, 0.55, 0.52, 0.1], 0.45, 0.78, [['linear', 1]]),
  recipeForm(2, [0.71, -0.27, 0.27, 0.71, -0.1, -0.6], 0.25, 0.96, [
    ['swirl', 0.46],
    ['linear', 0.52],
  ]),
];
const helix = [
  recipeForm(0, [0.64, 0.24, -0.24, 0.64, -0.54, -0.09], 0.69, 0.12, [
    ['linear', 0.94],
    ['cylinder', 0.15],
  ]),
  recipeForm(1, [0.49, -0.53, 0.53, 0.49, 0.57, 0.16], 0.56, 0.92, [
    ['linear', 0.87],
    ['sinusoidal', 0.16],
  ]),
  recipeForm(2, [0.83, 0.19, -0.19, 0.83, 0.03, -0.28], 0.25, 0.56, [
    ['julia', 0.67],
    ['swirl', 0.28],
  ]),
];
const orchidForms = [
  recipeForm(0, [0.82, 0.31, -0.31, 0.82, -0.28, 0.14], 0.55, 0.18, [['julia', 0.94]]),
  recipeForm(1, [0.43, -0.15, 0.15, 0.43, 0.6, -0.46], 0.53, 0.73, [
    ['linear', 1.04],
    ['bubble', 0.11],
  ]),
  recipeForm(2, [0.78, -0.55, 0.55, 0.78, -0.58, 0.44], 0.22, 0.98, [
    ['handkerchief', 0.62],
    ['swirl', 0.25],
  ]),
];
const lantern = [
  recipeForm(0, [0.51, 0.19, -0.12, 0.56, -0.48, 0.13], 1, 0.09, [['linear3D', 1]]),
  recipeForm(1, [0.52, -0.28, 0.3, 0.47, 0.54, 0.16], 1, 0.86, [['linear3D', 1]]),
  recipeForm(2, [0.57, 0.11, -0.04, 0.62, 0.05, -0.51], 0.79, 0.45, [
    ['linear3D', 0.82],
    ['zcone', 0.24],
  ]),
];
lantern[0].yzCoefs = [0.96, 0.23, -0.22, 0.61, 0, -0.47];
lantern[1].yzCoefs = [0.91, -0.34, 0.22, 0.64, 0.02, 0.52];
lantern[2].zxCoefs = [0.92, 0.26, -0.19, 0.64, 0.04, 0.13];
export const RECIPE_NAMES = ['Ember silk', 'Seaglass helix', 'Orchid spiral', 'Folded lantern'];
export function starter(index = 0) {
  const source = [silk, helix, orchidForms, lantern][index] ?? silk;
  return {
    morph: { amount: 0, endLayers: null },
    name: RECIPE_NAMES[index] ?? RECIPE_NAMES[0],
    size: [960, 540],
    seed: 6773241,
    camera: {
      x: 0,
      y: 0,
      zoom: index === 3 ? 1.35 : 1.05,
      rotation: 0,
      ...(index === 3 ? { pitch: 28, bank: 22, yaw: -12, perspective: 0.16 } : {}),
    },
    tone: { gamma: 2.2, brightness: 4, background: '#060912' },
    layers: [
      {
        name: 'Layer 1',
        visible: true,
        opacity: 1,
        transforms: clone(source),
        final: null,
        gradient: gradient([copper, reef, orchid, reef][index] ?? copper),
      },
    ],
  };
}

function object(input, field) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Invalid ' + field + '.');
  return input;
}
function num(v, key, lo, hi) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi)
    throw Error(key + ' must be between ' + lo + ' and ' + hi + '.');
  return v;
}
function label(v, key) {
  if (typeof v !== 'string' || !v.trim() || v.length > 120)
    throw Error(key + ' needs a name of 1–120 characters.');
  return v.trim();
}
function hex(v) {
  if (typeof v !== 'string' || !/^#[a-f\d]{6}$/i.test(v)) throw Error('Use a six-digit RGB color.');
  return v.toLowerCase();
}
function list(v, key, low, high) {
  if (!Array.isArray(v) || v.length < low || v.length > high)
    throw Error(key + ' needs ' + low + '–' + high + ' entries.');
  return v;
}

function validateTransform(raw, count, last = false) {
  object(raw, 'transform');
  const matrix = (key) => list(raw[key], key, 6, 6).map((v) => num(v, key, -1e6, 1e6));
  const seen = new Set();
  const expression = raw.expression === undefined ? null : validateExpression(raw.expression);
  const mix = list(raw.variations, 'Variation mix', expression ? 0 : 1, FLAME_VARIATIONS.length).map(
    (pair) => {
      list(pair, 'Variation assignment', 2, 3);
      const [key, weight] = pair;
      if (!variations.has(key) || seen.has(key))
        throw Error('Unsupported or repeated variation: ' + key);
      seen.add(key);
      return flameVariation(key, num(weight, key, -1000, 1000), pair[2]);
    },
  );
  if (!expression?.weight && !mix.some((pair) => pair[1] !== 0))
    throw Error('A transform needs a nonzero variation.');
  return {
    name: label(raw.name, 'Transform'),
    weight: num(raw.weight, 'Transform weight', 0, 1e6),
    color: num(raw.color, 'Color index', 0, 1),
    speed: num(raw.speed, 'Color speed', 0, 1),
    coefs: matrix('coefs'),
    post: matrix('post'),
    ...Object.fromEntries(DEPTH_PLANES.filter((k) => raw[k] !== undefined).map((k) => [k, matrix(k)])),
    ...(raw.binding !== undefined ? { binding: validateBinding(raw.binding) } : {}),
    variations: mix,
    ...(expression ? { expression } : {}),
    chaos:
      last || raw.chaos === null
        ? null
        : list(raw.chaos, 'Chaos row', count, count).map((v) => num(v, 'Chaos', 0, 1e6)),
  };
}

function validatedLayers(input) {
  return list(input, 'Layer stack', 1, 8).map((layer) => {
    object(layer, 'layer');
    if (typeof layer.visible !== 'boolean') throw Error('Layer visibility must be on or off.');
    const forms = list(layer.transforms, 'Transform stack', 1, 64);
    const transforms = forms.map((x) => validateTransform(x, forms.length));
    if (!transforms.some((f) => f.weight > 0))
      throw Error('Each layer needs at least one transform with positive weight.');
    for (const f of transforms)
      if (f.chaos && transforms.every((next, k) => next.weight * f.chaos[k] === 0))
        throw Error('Each chaos row needs at least one reachable transform.');
    const stops = list(layer.gradient, 'Gradient', 1, 256)
      .map((s) => ({ position: num(s.position, 'Stop position', 0, 1), color: hex(s.color) }))
      .sort((a, b) => a.position - b.position);
    if (stops.some((s, i) => i && s.position === stops[i - 1].position))
      throw Error('Two gradient stops share a position.');
    return {
      name: label(layer.name, 'Layer'),
      visible: layer.visible,
      opacity: num(layer.opacity, 'Layer opacity', 0, 1),
      transforms,
      final: layer.final === null ? null : validateTransform(layer.final, forms.length, true),
      gradient: stops,
    };
  });
}

export function validateFlameLab(raw) {
  object(raw, 'flame scene');
  if (raw.preserveZ !== undefined && typeof raw.preserveZ !== 'boolean')
    throw Error('Preserve Z must be on or off.');
  object(raw.camera, 'camera');
  object(raw.tone, 'tone');
  const { camera: c, tone: t } = raw;
  if (raw.preserveZ !== undefined && typeof raw.preserveZ !== 'boolean')
    throw Error('Invalid preserve Z flag.');
  const size = list(raw.size, 'Camera size', 2, 2).map((v) => num(v, 'Camera size', 1, 262144));
  const seed = num(raw.seed, 'Random seed', 0, 4294967295);
  if (!Number.isInteger(seed) || !size.every(Number.isInteger))
    throw Error('Size and seed must be whole numbers.');
  const layers = validatedLayers(raw.layers);
  const morph = raw.morph ?? { amount: 0, endLayers: null };
  object(morph, 'morph');
  const endLayers = morph.endLayers === null ? null : validatedLayers(morph.endLayers);
  if (
    endLayers &&
    (layers.length !== endLayers.length ||
      layers.some((l, i) => l.transforms.length !== endLayers[i].transforms.length))
  )
    throw Error(
      'A captured end pose uses matching layers and transform counts. Clear the end pose before adding or removing them.',
    );
  return {
    morph: { amount: num(morph.amount, 'Morph position', 0, 1), endLayers },
    name: label(raw.name, 'Flame'),
    seed,
    size,
    ...(raw.preserveZ === true ? { preserveZ: true } : {}),
    camera: {
      ...Object.fromEntries(
        CAMERA_FIELDS.filter(([k]) => c[k] !== undefined && c[k] !== 0).map(([k]) => [
          k,
          Number(num(c[k], k, -1e6, 1e6).toPrecision(14)),
        ]),
      ),
      x: num(c.x, 'Camera X', -1e6, 1e6),
      y: num(c.y, 'Camera Y', -1e6, 1e6),
      zoom: num(c.zoom, 'Zoom', 0.00001, 1e5),
      rotation: num(c.rotation, 'Rotation', -1e6, 1e6),
    },
    tone: {
      gamma: num(t.gamma, 'Gamma', 0.01, 25),
      brightness: num(t.brightness, 'Brightness', 0, 10000),
      background: hex(t.background),
    },
    layers,
  };
}

export function rgb(color) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}
function toHex(rgb) {
  return '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
}
export function paletteFromGradient(stops) {
  let hi = 0;
  return Array.from({ length: 256 }, (_, i) => {
    const x = i / 255;
    while (hi < stops.length - 1 && stops[hi].position < x) hi++;
    const a = stops[Math.max(0, hi - 1)],
      b = stops[hi];
    const f =
      hi === 0 || a === b ? 0 : Math.max(0, Math.min(1, (x - a.position) / (b.position - a.position)));
    return rgb(a.color).map((c, k) => Math.round(c + (rgb(b.color)[k] - c) * f));
  });
}

// Re-index transition columns and rows together when the transform stack changes.
// null creates a fresh transform with unrestricted transitions.
export function changeTransformOrder(layer, order) {
  const forms = layer.transforms;
  const copy = order.map((original, i) => {
    if (original === null) return newTransform(i);
    const form = clone(forms[original]);
    if (form.chaos) form.chaos = order.map((k) => (k === null ? 1 : form.chaos[k]));
    return form;
  });
  layer.transforms = copy;
}

export function importFlameXml(xml) {
  if (typeof xml !== 'string' || xml.length > 1048576 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw Error('Expected local flame XML of at most 1 MiB.');
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  if (d.querySelector('parsererror')) throw Error('Invalid flame XML.');
  let root = d.documentElement;
  if (root.tagName === 'flames' && root.children.length === 1) root = root.firstElementChild;
  const isLayered = root.tagName === 'jwf-flame';
  if (!isLayered && root.tagName !== 'flame') throw Error('Select a single flame or jwf-flame.');
  const layers = isLayered ? [...root.children] : [root];
  if (!layers.length || layers.length > 8 || (isLayered && layers.some((l) => l.tagName !== 'layer')))
    throw Error('Expected 1–8 flame layers.');
  let camera, tone, size, preserveZ, morph;
  if (root.hasAttribute('prism_morph')) {
    try {
      morph = JSON.parse(root.getAttribute('prism_morph'));
    } catch {
      throw Error('Invalid Prism morph metadata.');
    }
    if (!morph || typeof morph !== 'object' || !Array.isArray(morph.endLayers))
      throw Error('Invalid Prism morph endpoint.');
  }
  const data = layers.map((layer, i) => {
    const basic = d.createElement('flame');
    for (const attr of root.attributes)
      if (attr.name !== 'prism_morph') basic.setAttribute(attr.name, attr.value);
    for (const element of layer.children) basic.appendChild(element.cloneNode(true));
    if (
      isLayered &&
      (layer.getAttribute('gradient_map') ||
        (layer.hasAttribute('density') && Number(layer.getAttribute('density')) !== 1))
    )
      throw Error('Gradient maps and custom layer density are unsupported.');
    const parsed = parseFlame(new XMLSerializer().serializeToString(basic));
    if (!i) {
      size = parsed.size;
      preserveZ = Boolean(parsed.preserveZ);
      camera = {
        x: parsed.center[0],
        y: parsed.center[1],
        zoom: (parsed.scale * parsed.zoom) / (size[1] * 0.35),
        rotation: parsed.rotate,
        ...parsed.camera3D,
      };
      tone = {
        gamma: parsed.gamma,
        brightness: parsed.brightness,
        background: toHex(parsed.background),
      };
    }
    const xf = [...layer.children].filter((x) => x.tagName === 'xform');
    const transforms = parsed.transforms.map((f, j) => ({
      ...f,
      name: xf[j].getAttribute('name') || 'Transform ' + (j + 1),
    }));
    const visibility = isLayered ? layer.getAttribute('visible') : null;
    if (visibility !== null && !['0', '1'].includes(visibility))
      throw Error('Invalid layer visibility.');
    const weight = isLayered && layer.hasAttribute('weight') ? Number(layer.getAttribute('weight')) : 1;
    let stops = gradient(parsed.colors.map(toHex));
    // Prism metadata retains sparse, editable stops. Check against the 256
    // rendered colors so stale metadata can never replace the actual palette.
    if (layer.hasAttribute('prism_stops')) {
      let metadata;
      try {
        metadata = JSON.parse(layer.getAttribute('prism_stops'));
      } catch {
        metadata = null;
      }
      if (
        Array.isArray(metadata) &&
        metadata.length > 0 &&
        metadata.length <= 256 &&
        metadata.every(
          (s, j) =>
            s &&
            Number.isFinite(s.position) &&
            s.position >= 0 &&
            s.position <= 1 &&
            /^#[a-f\d]{6}$/i.test(s.color) &&
            (!j || s.position > metadata[j - 1].position),
        ) &&
        paletteFromGradient(metadata).every(
          (color, j) => toHex(color) === toHex(parsed.colors[j] ?? []),
        )
      )
        stops = metadata;
    }
    return {
      name:
        (isLayered ? layer.getAttribute('name') : root.getAttribute('layer_name')) ||
        'Layer ' + (i + 1),
      visible: visibility !== '0',
      opacity: weight,
      transforms,
      final: parsed.final
        ? {
            ...parsed.final,
            name: layer.querySelector('finalxform')?.getAttribute('name') || 'Final transform',
          }
        : null,
      gradient: stops,
    };
  });
  return validateFlameLab({
    name: root.getAttribute('name') || 'Imported flame',
    size,
    preserveZ,
    seed: root.hasAttribute('prism_seed') ? Number(root.getAttribute('prism_seed')) : 6773241,
    camera,
    tone,
    layers: data,
    morph,
  });
}

const escapeAttr = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
const attr = (name, v) => ' ' + name + '="' + escapeAttr(v) + '"';
export function hasFlameExpressions(s) {
  return [s.layers, s.morph?.endLayers].some((layers) =>
    layers?.some((layer) => layer.transforms.some((f) => f.expression) || layer.final?.expression),
  );
}
export function exportFlameXml(settings, { prismExpressions = false } = {}) {
  const saved = validateFlameLab(settings);
  if (!prismExpressions && hasFlameExpressions(saved))
    throw Error(
      'Custom variations require Prism XML or native .prismart artwork. Remove expressions from both poses to export standard flame XML.',
    );
  const s = prismExpressions ? saved : flamePoseAt(saved),
    { camera: c, tone: t } = s;
  const layered = s.layers.length > 1 || s.layers[0].opacity !== 1 || !s.layers[0].visible;
  const tag = layered ? 'jwf-flame' : 'flame';
  const stopsAttr = (l) => attr('prism_stops', JSON.stringify(l.gradient));
  let xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<' +
    tag +
    attr('name', s.name) +
    attr('size', s.size.join(' ')) +
    attr('center', [c.x, c.y].join(' ')) +
    attr('scale', 0.35 * s.size[1]) +
    attr('cam_zoom', c.zoom) +
    attr('rotate', c.rotation) +
    CAMERA_FIELDS.filter(([k]) => c[k])
      .map(([k, , field]) =>
        attr(field, k === 'pitch' || k === 'yaw' || k === 'bank' ? c[k] * radians : c[k]),
      )
      .join('') +
    (s.preserveZ ? attr('preserve_z', 1) : '') +
    attr('gamma', t.gamma) +
    attr('brightness', t.brightness) +
    attr(
      'background',
      rgb(t.background)
        .map((v) => v / 255)
        .join(' '),
    ) +
    attr('prism_seed', s.seed) +
    (prismExpressions && s.morph.endLayers ? attr('prism_morph', JSON.stringify(s.morph)) : '') +
    (layered ? '' : attr('layer_name', s.layers[0].name) + stopsAttr(s.layers[0])) +
    '>\n';
  function form(tag, f) {
    return (
      '    <' +
      tag +
      attr('name', f.name) +
      attr('weight', f.weight) +
      attr('color', f.color) +
      attr('symmetry', 1 - 2 * f.speed) +
      attr('coefs', f.coefs.join(' ')) +
      attr('post', f.post.join(' ')) +
      DEPTH_PLANES.filter((k) => f[k])
        .map((k) => attr(k, f[k].join(' ')))
        .join('') +
      (f.binding ? attr('prism_binding', JSON.stringify(f.binding)) : '') +
      (prismExpressions && f.expression ? attr('prism_expression', JSON.stringify(f.expression)) : '') +
      (f.chaos ? attr('chaos', f.chaos.join(' ')) : '') +
      f.variations
        .map(
          ([name, value, params]) =>
            attr(name, value) +
            Object.entries(params ?? {})
              .map(([key, v]) => attr(name + '_' + key, v))
              .join(''),
        )
        .join('') +
      '/>\n'
    );
  }
  for (const l of s.layers) {
    if (layered)
      xml +=
        '  <layer' +
        attr('name', l.name) +
        attr('visible', Number(l.visible)) +
        attr('weight', l.opacity) +
        stopsAttr(l) +
        '>\n';
    xml += l.transforms.map((f) => form('xform', f)).join('');
    if (l.final) xml += form('finalxform', l.final);
    const colors = paletteFromGradient(l.gradient)
      .map((c) => toHex(c).slice(1).toUpperCase())
      .join('');
    xml +=
      '    <palette count="256" format="RGB">\n' +
      colors.match(/.{1,72}/g).join('\n') +
      '\n    </palette>\n';
    if (layered) xml += '  </layer>\n';
  }
  xml += '</' + tag + '>\n';
  if (prismExpressions && new TextEncoder().encode(xml).length > 1048576)
    throw Error('This Prism XML exceeds 1 MiB. Save the Workshop artwork as .prismart.json.');
  return xml;
}

const mix = (a, b, t) => a + (b - a) * t;
const vectorMix = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
function interpolateBinding(a, b, t) {
  if (!a && !b) return {};
  const current = t < 0.5 ? (a ?? b) : (b ?? a);
  const shared = a && b && a.points.length === b.points.length;
  return {
    binding: {
      ...current,
      strength: mix(a?.strength ?? 0, b?.strength ?? 0, t),
      phase: mix(a?.phase ?? current.phase, b?.phase ?? current.phase, t),
      points: shared ? a.points.map((p, i) => vectorMix(p, b.points[i], t)) : current.points,
    },
  };
}
function mixedForm(a, b, t, count) {
  const weightsA = new Map(a.variations),
    weightsB = new Map(b.variations);
  const keys = new Set([...weightsA.keys(), ...weightsB.keys()]);
  let variations = [...keys]
    .map((k) => {
      const weight = mix(weightsA.get(k) ?? 0, weightsB.get(k) ?? 0, t);
      if (!FLAME_PARAMETERS[k]) return [k, weight];
      const pa = a.variations.find(([name]) => name === k)?.[2],
        pb = b.variations.find(([name]) => name === k)?.[2];
      const aa = pa ?? pb ?? FLAME_PARAMETERS[k],
        bb = pb ?? pa ?? FLAME_PARAMETERS[k];
      const params = Object.fromEntries(
        Object.keys(aa).map((key) => {
          const v = mix(aa[key], bb[key], t);
          return [key, key === 'power' ? Math.round(v) || (v < 0 ? -1 : 1) : v];
        }),
      );
      return [k, weight, params];
    })
    .filter(([, n]) => n !== 0);
  // A cancellation can collapse the point to the origin. A linear map with
  // zero coefficients expresses the same limit in the nonempty XML dialect.
  const programs = interpolateExpressions(a.expression, b.expression, t);
  const activeExpression =
    programs.expression?.weight || programs.expressionMix?.some((p) => p.weight !== 0);
  const collapse = variations.length === 0 && !activeExpression;
  if (collapse) variations = [['linear', 1]];
  const ones = () => Array(count).fill(1);
  return {
    name: a.name,
    weight: mix(a.weight, b.weight, t),
    color: mix(a.color, b.color, t),
    speed: mix(a.speed, b.speed, t),
    coefs: collapse ? [0, 0, 0, 0, 0, 0] : vectorMix(a.coefs, b.coefs, t),
    post: vectorMix(a.post, b.post, t),
    ...Object.fromEntries(
      DEPTH_PLANES.filter((k) => a[k] || b[k]).map((k) => [
        k,
        vectorMix(a[k] ?? IDENTITY, b[k] ?? IDENTITY, t),
      ]),
    ),
    ...interpolateBinding(a.binding, b.binding, t),
    variations,
    ...programs,
    chaos: a.chaos || b.chaos ? vectorMix(a.chaos ?? ones(), b.chaos ?? ones(), t) : null,
  };
}
const noFinal = () => ({ ...newTransform(), name: 'Final transform', coefs: [...IDENTITY], speed: 0 });
export function flamePoseAt(s, amount = s.morph?.amount ?? 0) {
  const t = Math.max(0, Math.min(1, amount)),
    end = s.morph?.endLayers;
  const pure = { ...s, morph: { amount: 0, endLayers: null } };
  if (!end || t === 0) return pure;
  if (t === 1) return { ...pure, layers: end };
  return {
    ...pure,
    layers: s.layers.map((a, i) => {
      const b = end[i],
        n = a.transforms.length,
        pa = paletteFromGradient(a.gradient),
        pb = paletteFromGradient(b.gradient);
      return {
        name: a.name,
        visible: a.visible || b.visible,
        opacity: mix(a.visible ? a.opacity : 0, b.visible ? b.opacity : 0, t),
        transforms: a.transforms.map((f, j) => mixedForm(f, b.transforms[j], t, n)),
        final: a.final || b.final ? mixedForm(a.final ?? noFinal(), b.final ?? noFinal(), t, n) : null,
        gradient: gradient(pa.map((color, k) => toHex(vectorMix(color, pb[k], t)))),
      };
    }),
  };
}

export function mutateFlame(s, seed, strength = 0.36) {
  const candidate = clone(s);
  candidate.morph = { amount: 0, endLayers: null };
  let bits = seed >>> 0;
  const random = () => (bits = (Math.imul(bits, 1664525) + 1013904223) >>> 0) / 4294967296;
  const signed = () => 2 * random() - 1;
  for (const layer of candidate.layers) {
    for (const f of layer.transforms) {
      const angle = signed() * strength * 1.15,
        cos = Math.cos(angle),
        sin = Math.sin(angle),
        factor = 1 + signed() * strength * 0.23;
      const [a, b, c, d, e, g] = f.coefs;
      f.coefs = [
        factor * (a * cos - b * sin),
        factor * (a * sin + b * cos),
        factor * (c * cos - d * sin),
        factor * (c * sin + d * cos),
        e + signed() * 0.56 * strength,
        g + signed() * 0.56 * strength,
      ].map((n) => Math.min(1e6, Math.max(-1e6, n)));
      f.color = Math.max(0, Math.min(1, f.color + signed() * 0.55 * strength));
      f.variations = f.variations.map(([name, v, ...params]) => [
        name,
        Math.min(1000, Math.max(-1000, v * (1 + signed() * 0.5 * strength))),
        ...params,
      ]);
    }
    const shift = [signed(), signed(), signed()];
    layer.gradient = layer.gradient.map((stop) => ({
      ...stop,
      color: toHex(
        rgb(stop.color).map((v, i) =>
          Math.max(0, Math.min(255, Math.round(v + shift[i] * 95 * strength))),
        ),
      ),
    }));
  }
  return validateFlameLab(candidate);
}
