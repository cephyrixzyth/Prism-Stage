import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressClashes,
  buildUniverses,
  channelCount,
  defaultFixture,
  encodeUniverses,
  sampleFixtures,
  sampleRegion,
  sanitizeFixtures,
  smoothColours,
} from '../dmx.js';

const frame = (w, h, fn) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([...fn(x, y), 255], (y * w + x) * 4);
  return px;
};

test('fixtures are cleaned and kept inside 512 channels', () => {
  const [f] = sanitizeFixtures([{ type: 'strip', count: 500, address: 500, universe: -3, x: 2 }]);
  assert.equal(f.count, 170);
  assert.equal(channelCount(f), 510);
  assert.equal(f.address, 3);
  assert.equal(f.universe, 0);
  assert.equal(f.x, 1);
  assert.deepEqual(sanitizeFixtures([{ type: 'laser' }, null]), []);
});

test('new fixtures follow the previous one and roll to the next universe', () => {
  const a = { ...defaultFixture(0), address: 510 };
  const b = defaultFixture(1, a);
  assert.equal(b.universe, 1);
  assert.equal(b.address, 1);
  const c = defaultFixture(2, defaultFixture(1));
  assert.equal(c.address, 4);
});

test('lights sample the mean colour of their region', () => {
  const px = frame(10, 10, (x) => (x < 5 ? [255, 0, 0] : [0, 0, 255]));
  assert.deepEqual(sampleRegion(px, 10, 10, 0.2, 0.5, 0.1), [255, 0, 0]);
  const [mid] = sampleRegion(px, 10, 10, 0.5, 0.5, 0.2);
  assert.ok(mid > 0 && mid < 255);
  const [strip] = sampleFixtures([{ type: 'strip', x: 0.05, y: 0.5, x2: 0.95, y2: 0.5, count: 2, size: 0.05 }], px, 10, 10);
  assert.deepEqual(strip, [
    [255, 0, 0],
    [0, 0, 255],
  ]);
});

test('universes carry colour order, white extraction, dimmer and master', () => {
  const fixtures = sanitizeFixtures([
    { type: 'rgb', address: 1, order: 'grb' },
    { type: 'rgbw', address: 4 },
    { type: 'drgb', address: 8 },
    { type: 'dimmer', address: 12, universe: 2 },
  ]);
  const colours = [[[200, 100, 50]], [[200, 100, 50]], [[10, 20, 30]], [[0, 128, 64]]];
  const u = buildUniverses(fixtures, colours, 0.5);
  assert.deepEqual([...u.get(0).slice(0, 11)], [50, 100, 25, 75, 25, 0, 25, 128, 10, 20, 30]);
  assert.equal(u.get(2)[11], 64);
  const ident = buildUniverses(fixtures, colours, 0, 0);
  assert.deepEqual([...ident.get(0).slice(0, 3)], [255, 255, 255]);
});

test('wire format lists each universe with its length', () => {
  const bytes = encodeUniverses(new Map([[7, new Uint8Array(512).fill(9)], [1, new Uint8Array(512)]]));
  assert.equal(bytes.length, 2 * 516);
  const v = new DataView(bytes.buffer);
  assert.equal(v.getUint16(0), 1);
  assert.equal(v.getUint16(516), 7);
  assert.equal(bytes[520], 9);
});

test('smoothing eases colours and overlaps are reported', () => {
  const eased = smoothColours([[[0, 0, 0]]], [[[100, 100, 100]]], 0.5);
  assert.deepEqual(eased, [[[50, 50, 50]]]);
  const clashes = addressClashes(sanitizeFixtures([{ type: 'rgb', address: 1, name: 'A' }, { type: 'rgb', address: 3, name: 'B' }]));
  assert.deepEqual(clashes, [['A', 'B']]);
});
