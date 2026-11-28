import { clamp, copy, targets, validateOptions } from './lab-form.js';
function regular(n, inner = 1) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n - Math.PI / 2,
      r = i % 2 ? inner : 1;
    return [0.5 + 0.46 * Math.cos(a) * r, 0.5 + 0.46 * Math.sin(a) * r];
  });
}
export const spriteShapes = {
  Star: regular(12, 0.42),
  Hexagon: regular(6),
  Triangle: regular(3),
  Diamond: regular(4),
  Pennant: [
    [0.1, 0.08],
    [0.91, 0.24],
    [0.65, 0.49],
    [0.91, 0.73],
    [0.1, 0.92],
  ],
};
export const mediaDefaults = {
  source: 'sprite',
  points: spriteShapes.Star,
  text: 'PRISM',
  font: 'sans-serif',
  fill: '#efba79',
  stroke: '#d1fbea',
  strokeWidth: 0.018,
  fontWeight: 700,
  fit: 'contain',
  zoom: 1,
  turn: 0,
  spin: 0,
  opacity: 1,
  mirror: false,
  chroma: false,
  keyColor: '#00ff00',
  keyTolerance: 0.13,
  keySoftness: 0.09,
  effect: 'none',
  effectSoftness: 0.3,
  loop: true,
  speed: 1,
  trimIn: 0,
  trimOut: 0,
  image: null,
  clip: null,
  mediaRevision: 0,
};
export const mediaLimits = {
  strokeWidth: [0, 0.12, 0.001],
  fontWeight: [100, 900, 1],
  zoom: [0.05, 2.5, 0.01],
  turn: [-180, 180, 0.1],
  spin: [-90, 90, 0.1],
  opacity: [0, 1, 0.01],
  keyTolerance: [0, 0.75, 0.005],
  keySoftness: [0, 0.5, 0.005],
  effectSoftness: [0, 1, 0.01],
  speed: [0.05, 4, 0.01],
  trimIn: [0, 86400, 0.001],
  trimOut: [0, 86400, 0.001],
  mediaRevision: [0, 2147483647, 1],
};
const choices = {
  source: ['sprite', 'text', 'image', 'video', 'camera'],
  font: ['sans-serif', 'serif', 'monospace'],
  fit: ['contain', 'cover', 'stretch'],
  // Person effects for camera and video layers (camera-ai.js).
  effect: ['none', 'cutout', 'silhouette', 'glow', 'outline', 'trails'],
};
export const mediaTargets = targets(
  {
    zoom: 'Media size',
    turn: 'Media angle',
    spin: 'Media rotation rate',
    opacity: 'Media opacity',
    keyTolerance: 'Key tolerance',
    keySoftness: 'Key softness',
  },
  mediaLimits,
  mediaDefaults,
);
const rgb = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
function assetName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 128)
    throw new Error('Invalid local media name.');
  return name;
}
export function validateMedia(raw) {
  const s = validateOptions(raw, mediaDefaults, mediaLimits, choices, ['mirror', 'chroma', 'loop']);
  s.points = copy(raw.points ?? mediaDefaults.points);
  if (
    !Array.isArray(s.points) ||
    s.points.length < 3 ||
    s.points.length > 32 ||
    s.points.some(
      (point) =>
        !Array.isArray(point) ||
        point.length !== 2 ||
        point.some((n) => !Number.isFinite(n) || n < 0 || n > 1),
    )
  )
    throw new Error('A sprite needs three to 32 normalized vertices.');
  s.text = raw.text ?? mediaDefaults.text;
  if (typeof s.text !== 'string' || s.text.length > 256)
    throw new Error('Use up to 256 characters for a text sprite.');
  for (const key of ['fill', 'stroke', 'keyColor']) {
    s[key] = raw[key] ?? mediaDefaults[key];
    if (!rgb(s[key])) throw new Error('Invalid ' + key + ' color.');
  }
  s.image = null;
  s.clip = null;
  if (raw.image != null) {
    const { name, data, width, height } = raw.image;
    if (
      typeof data !== 'string' ||
      data.length > 351000 ||
      !/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*$/.test(data) ||
      ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 1600)
    )
      throw new Error('Invalid embedded image payload.');
    const [type, payload] = data.split(','),
      header = atob(payload.slice(0, 24));
    if (
      type.includes('webp')
        ? !header.startsWith('RIFF') || header.slice(8, 12) !== 'WEBP'
        : !header.startsWith('\x89PNG\r\n\x1a\n')
    )
      throw new Error('The embedded image signature does not match its format.');
    s.image = { name: assetName(name), data, width, height };
  }
  if (raw.clip != null) {
    const { name, hash, width, height, duration, bytes } = raw.clip;
    if (
      typeof hash !== 'string' ||
      !/^([a-f0-9]{64})$/.test(hash) ||
      ![width, height, bytes].every((n) => Number.isSafeInteger(n) && n > 0) ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > 86400
    )
      throw new Error('Invalid local clip reference.');
    s.clip = { name: assetName(name), hash, width, height, duration, bytes };
    if (s.trimIn >= duration || s.trimOut > duration + 0.001)
      throw new Error('Clip trim lies outside the media duration.');
  }
  if (s.trimOut && s.trimOut <= s.trimIn)
    throw new Error('Clip out must follow clip in. Use zero for the file end.');
  return s;
}
export function videoTime(s, time) {
  if (!s.clip) return 0;
  const start = s.trimIn,
    end = Math.min(s.clip.duration, s.trimOut || s.clip.duration),
    duration = end - start;
  const position = Math.max(0, time) * s.speed,
    offset = s.loop ? position % duration : Math.min(position, duration);
  return clamp(start + offset, start, Math.max(start, end - 0.001));
}
