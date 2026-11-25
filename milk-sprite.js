import { parseScalar } from './scalar-expression.js';
import { embedImage, prepareImage } from './media-assets.js';
import { validateMedia } from './media-model.js';

const defaults = {
  SpriteColorKey: '0x000000',
  SpriteLayer: 0,
  SpriteBlend: 4,
  SpriteAlpha: 1,
  SpriteBurn: 1,
  SpriteX: 0,
  SpriteY: 0,
  SpriteSX: -0.5,
  SpriteSY: -0.5,
  SpriteRot: 0,
  SpriteSpeed: 0,
  SpriteRepeatX: 1,
  SpriteRepeatY: 1,
};
export const spriteBlendNames = [
  'Blend',
  'Decal',
  'Additive',
  'Source color',
  'Color key',
  'Multiply',
  'Subtract',
  'Invert',
  'Cut-off',
  'Darken',
  'Vivid',
];
export function starterSprite(reference = 'sprites\\prism-sprite.png') {
  return [
    '[SPRITE1_BEGIN]',
    'SpriteName=' + reference,
    ...Object.entries({ ...defaults, SpriteBurn: 0 }).map(([k, v]) => k + '=' + v),
    '[SPRITE1_END]',
  ].join('\n');
}
export function spriteField(source, key, value) {
  const lines = source.split('\n');
  const matches = lines.flatMap((line, i) => (line.startsWith(key + '=') ? [i] : []));
  const at = key === 'SpriteName' ? matches.at(-1) : matches[0];
  if (at !== undefined) lines[at] = key + '=' + value;
  else
    lines.splice(
      lines.findIndex((l) => /^\[SPRITE1_END\]$/i.test(l)),
      0,
      key + '=' + value,
    );
  return lines.join('\n');
}

const inputs = ['time', 'progress', 'bass', 'mid', 'treb', 'bass_att', 'mid_att', 'treb_att'];
const outputs = ['x', 'y', 'sx', 'sy', 'a', 'rot', 'flipx', 'flipy'];
const math = {
  sin: Math.sin,
  cos: Math.cos,
  abs: Math.abs,
  sqrt: (n) => Math.sqrt(Math.max(0, n)),
  min: Math.min,
  max: Math.max,
};
const signatures = { sin: 1, cos: 1, abs: 1, sqrt: 1, min: 2, max: 2 };
const operations = {
  neg: (a) => -a,
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (Math.abs(b) < 1e-10 ? 0 : a / b),
  ...math,
};
function evaluator([op, ...args]) {
  if (op === 'number') return () => args[0];
  if (!args.length) return (env) => env[op];
  const fn = operations[op],
    first = evaluator(args[0]),
    second = args.length === 2 ? evaluator(args[1]) : null;
  return second ? (env) => fn(first(env), second(env)) : (env) => fn(first(env));
}
function compileAssignments(lines) {
  const names = new Map(inputs.map((key, i) => [key, 'v' + i]));
  const actions = [];
  for (const statement of lines
    .join(';')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (actions.length >= 48) throw Error('More than 48 sprite assignments.');
    const m = /^([a-z][a-z0-9_]{0,31})\s*=\s*(.+)$/i.exec(statement);
    if (!m) throw Error('Unsupported sprite statement.');
    const key = m[1].toLowerCase();
    if (
      inputs.includes(key) ||
      ['r', 'g', 'b', 'done', 'burn', 'repeatx', 'repeaty', 'blendmode'].includes(key) ||
      Object.hasOwn(signatures, key)
    )
      throw Error('Unsupported sprite assignment to ' + key + '.');
    // Alias identifiers so underscore names in EEL can use the shared bounded grammar.
    const expr = m[2].toLowerCase().replace(/[a-z][a-z_0-9]*/g, (word) => names.get(word) ?? word);
    const evaluate = evaluator(parseScalar(expr, [...names.values()], signatures));
    const slot = names.get(key) ?? 'v' + names.size;
    if (!names.has(key) && names.size >= 32) throw Error('Too many sprite variables.');
    names.set(key, slot);
    actions.push({ slot, evaluate });
  }
  return (context, out) => {
    const env = Object.create(null);
    for (const name of inputs) env[names.get(name)] = context[name] ?? 0;
    for (const { slot, evaluate } of actions) {
      const v = evaluate(env);
      env[slot] = Number.isFinite(v) ? v : 0;
    }
    for (const name of outputs) if (names.has(name)) out[name] = env[names.get(name)];
  };
}
export function parseSprite(source) {
  if (!source) return null;
  const config = { ...defaults, SpriteName: '' },
    seen = new Set(),
    code = [];
  for (const line of source.split('\n')) {
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim(),
      val = line.slice(eq + 1).trim();
    if (key === 'SpriteName') config.SpriteName = val;
    else if (/^code_\d+$/i.test(key)) code.push([Number(key.slice(5)), val.split('//')[0]]);
    else if (Object.hasOwn(defaults, key) && !seen.has(key)) {
      seen.add(key);
      if (key === 'SpriteColorKey') {
        if (/^(?:0x)?[a-f\d]{1,8}$/i.test(val))
          config[key] =
            '0x' + (parseInt(val.replace(/^0x/i, ''), 16) & 0xffffff).toString(16).padStart(6, '0');
      } else if (val !== '' && Number.isFinite(Number(val))) config[key] = Number(val);
    }
  }
  const diagnostics = [];
  let evalCode = null;
  try {
    evalCode = compileAssignments(code.sort((a, b) => a[0] - b[0]).map((c) => c[1]));
  } catch (e) {
    diagnostics.push('Using static sprite placement. ' + e.message);
  }
  if (!Number.isInteger(config.SpriteLayer) || config.SpriteLayer < 0 || config.SpriteLayer > 4)
    diagnostics.push('SpriteLayer is outside 0–4, so the sprite is hidden.');
  return { config, evalCode, diagnostics, statements: code.length };
}
export const validateSpriteImage = (image) => validateMedia({ source: 'image', image }).image;
export async function embedSprite(file) {
  // Keep small PNGs lossless so exact color-key values survive relinking.
  if (file && file.size <= 256 * 1024) {
    const buf = await file.arrayBuffer(),
      bytes = new Uint8Array(buf);
    if (bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) {
      const dims = new DataView(buf),
        width = dims.getUint32(16),
        height = dims.getUint32(20);
      if (width > 0 && height > 0 && Math.max(width, height) <= 1600) {
        const data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(Error('Could not read sprite image.'));
          r.readAsDataURL(new Blob([buf], { type: 'image/png' }));
        });
        const image = validateSpriteImage({ name: file.name.slice(0, 128), data, width, height });
        await prepareImage(image);
        return image;
      }
    }
  }
  return embedImage(file);
}
export function spritePose(parsed, time, progress, audio) {
  const c = parsed.config,
    state = { x: 0.5, y: 0.5, sx: 1, sy: 1, rot: 0, flipx: 0, flipy: 0, a: 1 };
  const vars = { time, progress };
  for (const key of inputs.slice(2)) vars[key] = audio?.[key] ?? 0;
  parsed.evalCode?.(vars, state);
  const bound = (v) => Math.max(-1000, Math.min(1000, v));
  const mode = c.SpriteRot,
    phase = (mode === 1 ? 1 : mode === 2 ? -1 : 0) * c.SpriteSpeed * time;
  return {
    x: bound(2 * state.x - 1) + c.SpriteX,
    y: bound(2 * state.y - 1) + c.SpriteY,
    sx: (bound(state.sx) + c.SpriteSX) * (state.flipx ? -1 : 1),
    sy: (bound(state.sy) + c.SpriteSY) * (state.flipy ? -1 : 1),
    angle: state.rot + phase,
    alpha: (Math.trunc(255 * Math.min(1, Math.max(0, state.a)) * c.SpriteAlpha) & 255) / 255,
  };
}
function surface(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
export async function prepareSprite(settings) {
  if (!settings.spriteSource || !settings.spriteImage) return null;
  const image = await prepareImage(settings.spriteImage);
  const model = parseSprite(settings.spriteSource),
    key = parseInt(model.config.SpriteColorKey.slice(2), 16);
  const canvas = surface(image.naturalWidth, image.naturalHeight),
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height),
    pixels = rgba.data;
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i + 3] === 255 && ((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]) === key)
      pixels.fill(0, i, i + 4);
  ctx.putImageData(rgba, 0, 0);
  return { model, canvas };
}

// The final overlay uses fixed-function blend identities, so destination color
// modes can be drawn on the master's existing Canvas2D image without readback.
export function overlaySprite(prepared, ctx) {
  const { canvas, model } = prepared,
    c = model.config;
  const mode =
    Number.isInteger(c.SpriteBlend) && c.SpriteBlend >= 0 && c.SpriteBlend < 11 ? c.SpriteBlend : 0;
  function texture(color, keepAlpha) {
    const out = surface(canvas.width, canvas.height),
      brush = out.getContext('2d');
    brush.drawImage(canvas, 0, 0);
    const image = brush.getImageData(0, 0, out.width, out.height),
      p = image.data;
    for (let i = 0; i < p.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) p[i + ch] = color(p[i + ch]);
      if (!keepAlpha) p[i + 3] = 255;
    }
    brush.putImageData(image, 0, 0);
    return out;
  }
  const identity = (v) => v;
  const image =
    mode === 4
      ? canvas
      : mode === 7
        ? texture((v) => 255 - v, true)
        : mode === 8
          ? texture(() => 0, true)
          : mode === 6
            ? texture((v) => 255 - v, false)
            : mode === 9
              ? texture((v) => Math.min(255, v + 127.5), false)
              : mode === 10
                ? texture((v) => Math.min(255, 2 * v), false)
                : texture(identity, false);
  const surfaces =
    mode === 3 ? [texture((v) => 255 - v, false), texture((v) => (v * v) / 255, false)] : [image];
  const patterns = surfaces.map((s) => ctx.createPattern(s, 'repeat'));
  const repeatX = Math.max(0.01, Math.min(100, c.SpriteRepeatX)),
    repeatY = Math.max(0.01, Math.min(100, c.SpriteRepeatY));
  const tr = new DOMMatrix()
    .translate(-1 / repeatX, -1 / repeatY)
    .scale(2 / (repeatX * canvas.width), 2 / (repeatY * canvas.height));
  patterns.forEach((p) => p.setTransform(tr));
  return (pose) => {
    if (!pose.sx || !pose.sy) return;
    const w = ctx.canvas.width,
      h = ctx.canvas.height,
      long = Math.max(w, h),
      imageLong = Math.max(canvas.width, canvas.height);
    ctx.save();
    ctx.translate((w + pose.x * long) / 2, (h + pose.y * long) / 2);
    ctx.rotate(pose.angle);
    ctx.scale(
      (long * pose.sx * canvas.width) / imageLong / 2,
      (long * pose.sy * canvas.height) / imageLong / 2,
    );
    if (mode === 1) {
      ctx.fillStyle = '#000';
      ctx.fillRect(-1, -1, 2, 2);
    }
    ctx.globalCompositeOperation =
      mode === 2 || mode === 10
        ? 'lighter'
        : [3, 5, 6, 9].includes(mode)
          ? 'multiply'
          : 'source-over';
    ctx.globalAlpha = [0, 1, 2, 4, 7, 8].includes(mode) ? pose.alpha : 1;
    ctx.fillStyle = patterns[0];
    ctx.fillRect(-1, -1, 2, 2);
    if (mode === 3) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = patterns[1];
      ctx.fillRect(-1, -1, 2, 2);
    }
    ctx.restore();
  };
}
