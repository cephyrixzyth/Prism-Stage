import { validateShaderTextures } from './milk-textures.js';
import { validateSpriteImage, parseSprite } from './milk-sprite.js';
import { nativePatterns, defaultRandoms } from './milk-blend-patterns.js';

const patternAliases = { wipe: 'side', circle: 'cercle', checker: 'checkerboard' };
export const patternForMode = (mode) => patternAliases[mode] || mode;
export const modeForPattern = (name) =>
  ({ side: 'wipe', cercle: 'circle', checkerboard: 'checker' })[name] || name;
export function nativeBlendSettings() {
  return { randoms: [...defaultRandoms], direction: 1 };
}

const classicLimit = 1024 * 1024;
export function hasClassicBody(source) {
  return (
    /^\[preset00\]\s*$/im.test(source) ||
    (/^MILKDROP_PRESET_VERSION=\d+\s*$/im.test(source) &&
      /^(?:fDecay|nWaveMode|per_frame_\d+|warp_\d+|comp_\d+)=/im.test(source))
  );
}
const mixModes = [
  'crossfade',
  'add',
  'screen',
  'difference',
  'wipe',
  'circle',
  'wave',
  'checker',
  'square',
  'snail',
];
const beatModes = ['off', 'pulse', 'switch'];

const starters = [
  ['Copper Helix', '#f78e4e', '#ffffbd', 0, 3, 0.34, 0.009],
  ['Glacier Loop', '#36e5e4', '#78a9ff', 5, 5, 0.64, -0.014],
  ['Rose Window', '#f180a7', '#a87cf9', 2, 8, 0.5, 0.023],
];
export const starterNames = starters.map((s) => s[0]);
export const MODE_NAMES = {
  crossfade: 'Crossfade',
  add: 'Additive',
  screen: 'Screen',
  difference: 'Difference',
  wipe: 'Linear wipe',
  circle: 'Iris',
  wave: 'Wave curtain',
  square: 'Square iris',
  snail: 'Spiral reveal',
  checker: 'Checker dissolve',
};
export const BEAT_NAMES = { off: 'Manual', pulse: 'Pulse toward B', switch: 'Alternate A / B' };

export function param(source, key) {
  const match = source.match(new RegExp('^' + key + '=(.*)$', 'mi'));
  return match ? match[1].trim() : undefined;
}
export function putParam(source, key, value) {
  const pattern = new RegExp('^' + key + '=.*$', 'mi');
  const line = key + '=' + value;
  return pattern.test(source)
    ? source.replace(pattern, () => line)
    : source.trimEnd() + '\n' + line + '\n';
}
export function codeBlock(source, prefix) {
  const matches = [...source.matchAll(new RegExp('^' + prefix + '(\\d+)=(.*)$', 'gmi'))];
  return matches
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map((m) => m[2].replace(/^`/, '').trimEnd())
    .join('\n');
}
export function putCode(source, prefix, text) {
  const expression = new RegExp('^' + prefix + '\\d+=.*(?:\\r?\\n|$)', 'gmi');
  const isShader = prefix === 'comp_' || prefix === 'warp_';
  let result = source.replace(expression, '').trimEnd() + '\n';
  if (text.trim())
    result +=
      text
        .trim()
        .split(/\r?\n/)
        .map((line, i) => prefix + (i + 1) + '=' + (isShader ? '`' : '') + line)
        .join('\n') + '\n';
  if (isShader) {
    result = putParam(
      result,
      prefix === 'comp_' ? 'PSVERSION_COMP' : 'PSVERSION_WARP',
      text.trim() ? 2 : 0,
    );
    const version = Math.max(
      Number(param(result, 'PSVERSION_COMP') || 0),
      Number(param(result, 'PSVERSION_WARP') || 0),
    );
    result = putParam(result, 'PSVERSION', version);
  }
  return result;
}
export function putColor(source, keys, hex) {
  for (let i = 0; i < 3; i++)
    source = putParam(
      source,
      keys[i],
      (parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255).toFixed(5),
    );
  return source;
}
export function readColor(source, keys, fallback = '#ffffff') {
  return (
    '#' +
    keys
      .map((key, i) => {
        const val = param(source, key),
          channel =
            val === undefined
              ? parseInt(fallback.slice(1 + 2 * i, 3 + 2 * i), 16)
              : Math.max(0, Math.min(255, Math.round(Number(val) * 255)));
        return channel.toString(16).padStart(2, '0');
      })
      .join('')
  );
}
export function starter(index) {
  const [name, color, tip, mode, sides, x, rotation] = starters[index];
  let source =
    'MILKDROP_PRESET_VERSION=201\nPSVERSION=0\nPSVERSION_WARP=0\nPSVERSION_COMP=0\n[preset00]\n';
  const params = {
    fRating: 4,
    fGammaAdj: 1.4,
    fDecay: 0.966,
    fVideoEchoZoom: 1.028,
    fVideoEchoAlpha: 0.13,
    nVideoEchoOrientation: 0,
    nWaveMode: mode,
    bAdditiveWaves: 1,
    bWaveDots: 0,
    bWaveThick: 1,
    fWaveAlpha: 0.9,
    fWaveScale: 1.35,
    fWaveSmoothing: 0.55,
    fWaveParam: 0,
    zoom: 1.016,
    rot: rotation,
    warp: 0.34,
    cx: 0.5,
    cy: 0.5,
    sx: 1,
    sy: 1,
    wave_x: x,
    wave_y: 0.5,
    shapecode_0_enabled: 1,
    shapecode_0_sides: sides,
    shapecode_0_additive: 1,
    shapecode_0_num_inst: 1,
    shapecode_0_x: x,
    shapecode_0_y: 0.5,
    shapecode_0_rad: 0.16,
    shapecode_0_ang: 0,
    shapecode_0_a: 0.75,
    shapecode_0_a2: 0.09,
    shapecode_0_border_a: 0.72,
    wavecode_0_enabled: 1,
    wavecode_0_samples: 256,
    wavecode_0_bSpectrum: 0,
    wavecode_0_bAdditive: 1,
    wavecode_0_bDrawThick: 1,
    wavecode_0_bUseDots: 0,
    wavecode_0_scaling: 1,
    wavecode_0_smoothing: 0.4,
    wavecode_0_a: 0.8,
  };
  for (const [key, val] of Object.entries(params)) source = putParam(source, key, val);
  for (const pref of ['wave_', 'wavecode_0_', 'shapecode_0_', 'shapecode_0_border_'])
    source = putColor(
      source,
      ['r', 'g', 'b'].map((c) => pref + c),
      color,
    );
  source = putColor(
    source,
    ['r2', 'g2', 'b2'].map((c) => 'shapecode_0_' + c),
    tip,
  );
  source = putCode(source, 'per_frame_', 'q1=bass_att;\nq2=mid_att;');
  source = putCode(
    source,
    'per_pixel_',
    index === 1 ? 'rot=rot+0.003*sin(ang*3+time*0.22);' : 'zoom=zoom+0.004*sin(rad*10-time*0.5);',
  );
  source = putCode(
    source,
    'shape_0_per_frame',
    'ang=ang+time*' + (index === 1 ? '-0.35' : '0.29') + ';\nrad=rad*(0.85+0.18*bass_att);',
  );
  source = putCode(
    source,
    'wave_0_per_point',
    index === 1
      ? 't1=sample*6.283+time*0.13;\nt2=0.16+0.025*sin(t1*7)+value1*0.07;\nx=0.63+t2*cos(t1);\ny=0.52+t2*sin(t1);'
      : 't1=sample*6.283-time*0.11;\nt2=0.16+0.035*cos(t1*5)+value1*0.08;\nx=0.36+t2*cos(t1);\ny=0.48+t2*sin(t1);',
  );
  return { name, source };
}
export function defaults() {
  return {
    version: 1,
    decks: [starter(0), starter(1)],
    mix: 0.5,
    mode: 'wave',
    softness: 0.17,
    angle: 0,
    beat: 'off',
    sensitivity: 0.58,
    beatDepth: 0.45,
    switchEvery: 4,
    reverse: false,
  };
}
function number(x, lo, hi, label) {
  if (!Number.isFinite(x) || x < lo || x > hi)
    throw new Error('Invalid ' + label + ' in MilkDrop mixer settings.');
  return x;
}
export function validate(settings) {
  if (
    settings?.version !== 1 ||
    !Array.isArray(settings.decks) ||
    settings.decks.length !== 2 ||
    (!mixModes.includes(settings.mode) &&
      !Object.hasOwn(nativePatterns, patternForMode(settings.mode))) ||
    !beatModes.includes(settings.beat) ||
    typeof settings.reverse !== 'boolean'
  )
    throw new Error('Invalid MilkDrop mixer settings.');
  const decks = settings.decks.map((d, i) => {
    if (
      typeof d?.source !== 'string' ||
      d.source.length > classicLimit ||
      !hasClassicBody(d.source) ||
      typeof d.name !== 'string' ||
      !d.name.trim() ||
      d.name.length > 100
    )
      throw new Error(
        'Deck ' + (i ? 'B' : 'A') + ' needs one named classic MilkDrop preset up to 1 MiB.',
      );
    if (/^\s*\[preset0[1-9]\]/im.test(d.source)) throw new Error('Use one preset per deck.');
    return { name: d.name.trim(), source: d.source.replace(/\r/g, '') };
  });
  const result = {
    version: 1,
    decks,
    mode: settings.mode,
    beat: settings.beat,
    reverse: settings.reverse,
  };
  const textures = validateShaderTextures(settings.shaderTextures);
  if (textures.length) result.shaderTextures = textures;
  if (settings.milk3 !== undefined || !mixModes.includes(settings.mode)) {
    const metadata = settings.milk3 ?? nativeBlendSettings();
    if (
      !Array.isArray(metadata?.randoms) ||
      metadata.randoms.length !== 5 ||
      !Number.isInteger(metadata.direction) ||
      Math.abs(metadata.direction) > 2147483647
    )
      throw new Error('MilkDrop 3 needs five random values and an integer direction.');
    result.milk3 = {
      randoms: metadata.randoms.map((v) => number(v, 0, 1, 'pattern random value')),
      direction: settings.reverse ? -1 : metadata.direction === -1 ? 1 : metadata.direction,
    };
  }
  if (settings.spriteSource !== undefined) {
    if (
      typeof settings.spriteSource !== 'string' ||
      settings.spriteSource.length > 30000 ||
      !/^\[SPRITE1_BEGIN\][\s\S]*\[SPRITE1_END\]$/i.test(settings.spriteSource)
    )
      throw new Error('Invalid retained .milk2 sprite block.');
    result.spriteSource = settings.spriteSource;
    if (settings.spriteImage != null) result.spriteImage = validateSpriteImage(settings.spriteImage);
  }
  for (const key of ['mix', 'softness', 'sensitivity', 'beatDepth'])
    result[key] = number(settings[key], 0, 1, key);
  result.angle = number(settings.angle, -180, 180, 'mask angle');
  result.switchEvery = number(settings.switchEvery, 1, 32, 'beats per switch');
  if (!Number.isInteger(result.switchEvery))
    throw new Error('Beats per switch must be a whole number.');
  return result;
}
export function splitDouble(text) {
  if (typeof text !== 'string' || text.length > 2 * classicLimit + 32000)
    throw new Error('Double preset exceeds the two-deck source limit.');
  const raw = text.replace(/\r/g, ''),
    first = raw.search(/^\[PRESET1_BEGIN\]\s*$/im);
  const extract = (i) => {
    const re = new RegExp(
      '^\\[PRESET' + i + '_BEGIN\\]\\s*\\n([\\s\\S]*?)^\\[PRESET' + i + '_END\\]\\s*$',
      'gmi',
    );
    const records = [...raw.matchAll(re)];
    if (records.length !== 1)
      throw new Error('Missing or repeated PRESET' + i + ' block in .milk2 file.');
    const body = records[0][1].trim(),
      header = body.match(/^NAME=(.*)$/im);
    const source = body.replace(/^NAME=.*\n?/im, '').trim() + '\n';
    return { name: (header?.[1]?.trim() || 'Deck ' + (i === 1 ? 'A' : 'B')).slice(0, 100), source };
  };
  const meta = raw.slice(0, first),
    pattern = (param(meta, 'blending_pattern') || '').toLowerCase();
  const name = pattern === 'circle' ? 'cercle' : pattern;
  const known = Object.hasOwn(nativePatterns, name);
  const settings = defaults();
  settings.decks = [extract(1), extract(2)];
  settings.mode = known ? modeForPattern(name) : 'crossfade';
  const direction = Number(param(meta, 'blending_direction') ?? 1);
  settings.milk3 = {
    direction,
    randoms: Array.from({ length: 5 }, (_, i) => Number(param(meta, 'random_' + (i + 1)) ?? 0)),
  };
  settings.reverse = direction === -1;
  const afterDecks = raw
    .slice(raw.toUpperCase().lastIndexOf('[PRESET2_END]') + '[PRESET2_END]'.length)
    .trim();
  if (param(meta, 'sprite') === '1') {
    if (!afterDecks)
      throw new Error('Double preset declares a sprite but has no trailing sprite block.');
    settings.spriteSource = afterDecks;
  }
  const progress = Number(param(meta, 'blending_progress') ?? 0.5);
  if (!Number.isFinite(progress) || progress < 0 || progress > 1)
    throw new Error('Double preset blend progress must be between 0 and 1.');
  settings.mix = progress;
  return {
    settings: validate(settings),
    message:
      (known
        ? 'Loaded both decks and the MilkDrop 3 ' + name + ' pattern.'
        : 'Two classic decks loaded. The ' +
          (pattern || 'unspecified') +
          ' pattern uses the studio crossfade.') +
      (settings.spriteSource
        ? ' Relink the local sprite image: ' +
          (parseSprite(settings.spriteSource).config.SpriteName || 'unnamed sprite') +
          '.'
        : ''),
  };
}

export function encodeDouble(raw) {
  const s = validate(raw),
    pattern = patternForMode(s.mode);
  if (!Object.hasOwn(nativePatterns, pattern))
    throw new Error(
      'Choose a MilkDrop spatial mask or the MilkDrop uniform zoom blend to export .milk2. Native artwork preserves every studio blend.',
    );
  const randoms = s.milk3?.randoms ?? Array(5).fill(0.5);

  const lines = [
    'Created with Prism Stage',
    '',
    'blending_pattern=' + pattern,
    'blending_progress=' + s.mix,
    'blending_direction=' + (s.milk3?.direction ?? (s.reverse ? -1 : 1)),
  ];
  randoms.forEach((v, i) => lines.push('random_' + (i + 1) + '=' + v));
  if (s.spriteSource) lines.push('sprite=1');
  for (const [i, d] of s.decks.entries()) {
    if (/^\[PRESET[12]_(?:BEGIN|END)\]$/im.test(d.source))
      throw new Error('Classic deck contains a reserved double-preset marker.');
    lines.push(
      '',
      '[PRESET' + (i + 1) + '_BEGIN]',
      'NAME=' + d.name.replace(/[\r\n]/g, ' '),
      d.source.trimEnd(),
      '[PRESET' + (i + 1) + '_END]',
    );
  }
  if (s.spriteSource) lines.push('', s.spriteSource);
  return lines.join('\n') + '\n';
}
