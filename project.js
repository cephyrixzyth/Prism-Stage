import { readCueOptions } from './cue-timing.js';
import { readClockOrigin } from './show-clock.js';
import { prepareArtwork } from './artwork.js';
import { validateNetworkSettings } from './network-stream.js';
import { PRESETS } from './synth.js';
import { DISTANCE_PRESET } from './distance-field.js';
export const BUILTINS = [...PRESETS, DISTANCE_PRESET];
import { validateProjection } from './projection.js';
import { parseFlame } from './flame-import.js';
import { parseMilk } from './milk.js';

export const DEFAULTS = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 };
export const FORMATS = {
  hd: [1280, 720],
  full: [1920, 1080],
  uhd: [3840, 2160],
  dual: [3840, 1080],
  portrait: [1080, 1920],
};
export const FADES = [0, 0.5, 1.5, 3, 5];
export const MAX_FILE = 1048576;
export const MAX_SHOW = 8 * MAX_FILE;
export function controlsOf(v) {
  if (!v || !Object.keys(DEFAULTS).every((k) => Number.isFinite(v[k]) && v[k] >= 0 && v[k] <= 1))
    throw new Error('Invalid scene control values.');
  return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, v[k]]));
}
export async function imported(asset) {
  if (
    !asset ||
    !/^user-[\w-]{1,72}$/.test(asset.id) ||
    typeof asset.source !== 'string' ||
    asset.source.length > (asset.kind === 'artwork' ? MAX_SHOW : MAX_FILE) ||
    typeof asset.name !== 'string' ||
    !asset.name.trim() ||
    asset.name.length > 128
  )
    throw new Error('Invalid imported scene.');
  const { kind, id, name, source } = asset;
  if (kind === 'artwork') {
    const descriptor = await prepareArtwork(JSON.parse(source));
    return {
      kind,
      id,
      name,
      source,
      descriptor,
      family: 'Composition',
      description: 'Layered studio composition',
      colors: ['#509382', '#b6bd91', '#e2b07c'],
    };
  }
  if (kind !== 'milk' && kind !== 'flame') throw new Error('Unknown preset format.');
  const descriptor = kind === 'milk' ? await parseMilk(source) : parseFlame(source);
  return {
    id,
    name,
    kind,
    source,
    descriptor,
    family: kind === 'milk' ? 'MilkDrop' : 'Imported flame',
    description: kind === 'milk' ? 'Classic MilkDrop preset' : 'Imported flame XML',
    colors: ['#648e82', '#bac593', '#e7b98b'],
  };
}
export function packAsset({ kind, id, name, source }) {
  return { kind, id, name, source };
}
export async function readShow(text) {
  if (text.length > MAX_SHOW) throw new Error('Maximum show file size is 8 MiB.');
  const data = JSON.parse(text);
  if (data?.format !== 'prism-stage' || data.version !== 1)
    throw new Error('Choose a Prism Stage version 1 show file.');
  if (
    typeof data.name !== 'string' ||
    !data.name.trim() ||
    data.name.length > 72 ||
    !Object.hasOwn(FORMATS, data.resolution) ||
    !FADES.includes(data.fade) ||
    (data.cueOrder !== undefined && !['ordered', 'shuffle'].includes(data.cueOrder)) ||
    !Array.isArray(data.assets) ||
    data.assets.length > 64 ||
    !Array.isArray(data.cues) ||
    data.cues.length > 256
  )
    throw new Error('This show contains invalid settings.');
  const ids = new Set(BUILTINS.map((p) => p.id));
  for (const asset of data.assets) {
    if (!asset || ids.has(asset.id)) throw new Error('Duplicate or missing scene ID.');
    ids.add(asset.id);
  }
  const factoryIds = new Set();
  function known(id) {
    if (ids.has(id)) return true;
    if (typeof id === 'string' && id.startsWith('factory-v1-') && id.length < 110) {
      factoryIds.add(id);
      return true;
    }
    return false;
  }
  if (!known(data.scene)) throw new Error('The active scene is missing.');
  const controls = controlsOf(data.controls);
  const clockOrigin = readClockOrigin(data.clockOrigin);
  const projection = validateProjection(data.projection);
  const network = validateNetworkSettings(data.network);
  const cues = data.cues.map((c) => {
    if (!c || !known(c.scene) || !Number.isInteger(c.seconds) || c.seconds < 1 || c.seconds > 3600)
      throw new Error('Invalid cue or duration.');
    if (c.label !== undefined && (typeof c.label !== 'string' || c.label.length > 72))
      throw new Error('Invalid cue look name.');
    const cue = { scene: c.scene, controls: controlsOf(c.controls), seconds: c.seconds };
    if (c.label?.trim()) cue.label = c.label.trim();
    return Object.assign(cue, readCueOptions(c));
  });
  const factoryScenes = new Map();
  if (factoryIds.size) {
    const { findPreset, loadPresetScene } = await import('./preset-catalog.js');
    for (const id of factoryIds)
      if (!findPreset(id)) throw new Error('This show references an unknown factory preset.');
    // Prepare only the takes required by this show, before touching its live output.
    for (const id of factoryIds) factoryScenes.set(id, await loadPresetScene(id));
  }
  const assets = [];
  for (const asset of data.assets) assets.push(await imported(asset));
  return {
    name: data.name.trim(),
    resolution: data.resolution,
    fade: data.fade,
    cueOrder: data.cueOrder ?? 'ordered',
    scene: data.scene,
    controls,
    cues,
    factoryScenes,
    projection,
    network,
    clockOrigin,
    assets,
  };
}
