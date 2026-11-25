import { collections as native } from './preset-native.js';
import { collections as spatial } from './preset-spatial.js';
import { collections as audio } from './preset-audio.js';
import { kineticCollection } from './preset-kinetic.js';
import { prepareArtwork } from './artwork.js';
import { bankSize, buildPresetModel, presetId, presetDetails } from './preset-recipe.js';

export const SECTIONS = [
  { id: 'simulation', name: 'Fractals & simulation', banks: native },
  { id: 'projection', name: 'Projection art', banks: spatial },
  { id: 'sound', name: 'Audiovisual', banks: audio },
  { id: 'studies', name: 'Kinetic studies', banks: [kineticCollection] },
];
export const BANKS = SECTIONS.flatMap((group) => group.banks.map((b) => ({ ...b, section: group.id })));
const byId = new Map(),
  byBank = new Map(BANKS.map((b) => [b.slug, b]));
// Interleave the opening selection across collections. Every subsequent record
// retains its own stable bank/index identity regardless of browser sorting.
const displayBanks = [];
const bankRows = Math.max(...SECTIONS.map((s) => s.banks.length));
for (let i = 0; i < bankRows; i++) {
  for (const section of SECTIONS) {
    const bank = section.banks[i];
    if (bank) displayBanks.push(byBank.get(bank.slug));
  }
}
export const PRESETS = [];
for (let row = 0; row < Math.max(...displayBanks.map(bankSize)); row++) {
  for (let b = 0; b < displayBanks.length; b++) {
    const bank = displayBanks[b];
    if (row >= bankSize(bank)) continue;
    const index = bank.works ? row : (row + b * 17) % bankSize(bank);
    const { palette, motion, name, description, duration, engines } = presetDetails(bank, index);
    const p = {
      id: presetId(bank, index),
      name,
      index,
      bank: bank.slug,
      section: bank.section,
      palette: palette.id,
      motion,
      duration,
      engines,
      family: bank.title,
      description,
      colors: palette.colors,
      search: [name, bank.title, description, engines.join(' '), bank.tags.join(' '), bank.section]
        .join(' ')
        .toLowerCase(),
    };
    if (byId.has(p.id)) throw new Error('Duplicate factory preset ' + p.id);
    PRESETS.push(p);
    byId.set(p.id, p);
  }
}
export const findPreset = (id) => byId.get(id);
const sceneCache = new Map(),
  engineCache = new Map();
export async function loadPresetScene(id) {
  const p = byId.get(id);
  if (!p) throw new Error('This release does not contain that factory preset.');
  if (sceneCache.has(id)) return sceneCache.get(id);
  const work = (async () => {
    const bank = byBank.get(p.bank);
    if (bank.engines.includes('milk')) await (await import('./milk-lab.js')).prepareFactoryDecks();
    const model = await buildPresetModel(bank, p.index);
    const descriptor = await prepareArtwork(model, engineCache);
    return {
      ...p,
      kind: 'artwork',
      factory: true,
      source: JSON.stringify(descriptor.model),
      descriptor,
    };
  })();
  sceneCache.set(id, work);
  if (sceneCache.size > 8) sceneCache.delete(sceneCache.keys().next().value);
  try {
    return await work;
  } catch (e) {
    if (sceneCache.get(id) === work) sceneCache.delete(id);
    throw e;
  }
}
