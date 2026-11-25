import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { BANKS, PRESETS, SECTIONS, findPreset } from '../preset-catalog.js';
import { bankSize, buildPresetModel, MOTIONS, presetId, variantOf } from '../preset-recipe.js';
import { layoutConfig } from '../projection.js';
import { DEFAULTS, readShow } from '../project.js';

test('legacy collections and individually authored studies retain their published identities', () => {
  assert.equal(PRESETS.length, 3096);
  assert.equal(BANKS.length, 25);
  assert.equal(new Set(PRESETS.map((p) => p.name)).size, 3096);
  assert.equal(new Set(PRESETS.map((p) => p.id)).size, 3096);
  for (const section of SECTIONS)
    assert.equal(
      PRESETS.filter((p) => p.section === section.id).length,
      section.id === 'studies' ? 24 : 1024,
    );
  for (const bank of BANKS) {
    if (bank.works) {
      assert.equal(bankSize(bank), 24);
      assert.equal(new Set(bank.works.map((work) => work.description)).size, 24);
      for (const [i, work] of bank.works.entries()) {
        const preset = findPreset(presetId(bank, i));
        assert.equal(preset.name, work.name);
        assert.deepEqual(preset.engines, work.engines);
      }
      continue;
    }
    assert.equal(bankSize(bank), 128);
    const combinations = new Set();
    for (let i = 0; i < bankSize(bank); i++) {
      const p = findPreset(presetId(bank, i)),
        v = variantOf(i);
      assert.equal(p.index, i);
      assert.equal(p.bank, bank.slug);
      assert.equal(p.motion, MOTIONS[v.motion].name);
      combinations.add([v.form, p.palette, p.motion].join('/'));
    }
    assert.equal(combinations.size, 128);
  }
  assert.equal(findPreset('factory-v1-iris-machines-001').name.startsWith('Copper '), true);
  assert.throws(() => variantOf(128));
});

test('each native artwork rebuilds with stable, distinct settings', async () => {
  const digests = new Set();
  for (const bank of BANKS)
    for (let i = 0; i < bankSize(bank); i++) {
      const model = await buildPresetModel(bank, i);
      assert.deepEqual(await buildPresetModel(bank, i), model);
      assert.ok(model.layers.length > 0 && model.layers.length <= 12);
      const content = model.layers.map(({ engine, settings, tracks }) => ({
        engine,
        settings,
        tracks,
      }));
      const digest = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      assert.ok(!digests.has(digest), presetId(bank, i));
      digests.add(digest);
    }
});

test('factory cue references restore alongside older shows and reject absent IDs', async () => {
  const id = 'factory-v1-iris-machines-001';
  const base = {
    format: 'prism-stage',
    version: 1,
    name: 'Recall',
    projection: layoutConfig(),
    resolution: 'hd',
    fade: 0,
    scene: 'orbital-loom',
    controls: DEFAULTS,
    assets: [],
    cues: [],
  };
  assert.equal((await readShow(JSON.stringify(base))).factoryScenes.size, 0);
  const cue = { scene: id, seconds: 16, controls: DEFAULTS };
  const show = await readShow(JSON.stringify({ ...base, scene: id, cues: [cue, cue] }));
  assert.deepEqual([...show.factoryScenes.keys()], [id]);
  assert.equal(show.assets.length, 0);
  await assert.rejects(
    readShow(JSON.stringify({ ...base, cues: [{ ...cue, scene: 'factory-v1-retired-000' }] })),
    /unknown factory preset/,
  );
});
