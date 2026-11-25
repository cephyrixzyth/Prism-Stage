import assert from 'node:assert/strict';
import test from 'node:test';
import {
  newArt,
  newLayer,
  prepareArtwork,
  valuesFor,
  valueAt,
  sceneTime,
  frameSize,
} from '../artwork.js';
import { defaults, encodeDouble, splitDouble } from '../milk-lab-format.js';

test('interpolation respects key edges, holds and editable cubic handles', () => {
  const tr = {
    keys: [
      { t: 1, v: 0, curve: 'hold' },
      { t: 3, v: 0.4, curve: 'smooth' },
      { t: 5, v: 1, curve: 'linear' },
    ],
  };
  assert.equal(valueAt(tr, 0.3, 0.9), 0);
  assert.equal(valueAt(tr, 2, 0.9), 0);
  assert.equal(valueAt(tr, 3, 0.9), 0.4);
  assert.equal(valueAt(tr, 4, 0.9), 0.7);
  const custom = {
    keys: [
      { t: 0, v: 0, curve: 'bezier', handles: [0, 1, 0, 1] },
      { t: 1, v: 1, curve: 'linear' },
    ],
  };
  assert.ok(valueAt(custom, 0.5, 0) > 0.94);
  assert.equal(valueAt(custom, 1, 0), 1);
});
test('legacy framing, crop-independent sizing and bounded additive audio modulation', async () => {
  const model = newArt(),
    layer = await newLayer('rings');
  delete model.aspect;
  model.layers.push(layer);
  layer.tracks = [
    { target: 'opacity', band: 'bass', amount: -0.8, keys: [{ t: 0, v: 0.5, curve: 'linear' }] },
  ];
  const descriptor = await prepareArtwork(model);
  assert.equal(descriptor.model.aspect, 'output');
  assert.equal(
    valuesFor(descriptor.model.layers[0], descriptor.runtimes[0].supported, 0, { bass: 1 }).surface
      .opacity,
    0,
  );
  assert.deepEqual(frameSize(1920, 9 / 16), [1080, 1920]);
  assert.deepEqual(frameSize(1920, 32 / 9), [1920, 540]);
  assert.equal(sceneTime(13, model), 1);
  assert.equal(sceneTime(13, { ...model, loop: false }), 12);
  await assert.rejects(prepareArtwork({ ...model, aspect: '2:0' }), /aspect/);
  layer.tracks[0].keys[0] = { t: 0, v: 0.5, curve: 'bezier', handles: [0, 1, -1, 0] };
  await assert.rejects(prepareArtwork(model), /coordinate/);
});
test('double-preset export round-trips both decks and each supported spatial mask', () => {
  for (const mode of ['wipe', 'circle', 'square', 'snail', 'wave', 'checker']) {
    const s = { ...defaults(), mode, reverse: true, mix: 0.76 };
    const read = splitDouble(encodeDouble(s)).settings;
    assert.deepEqual(read.decks, s.decks);
    assert.equal(read.mode, s.mode);
    assert.equal(read.mix, 0.76);
    assert.equal(read.reverse, true);
  }
  assert.throws(() => encodeDouble({ ...defaults(), mode: 'difference' }), /spatial mask/);
});
