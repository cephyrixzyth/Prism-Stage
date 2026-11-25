import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createBlendMesh,
  createBlendRaster,
  nativePatterns,
  reversiblePatterns,
  defaultRandoms,
} from '../milk-blend-patterns.js';
import {
  defaults,
  validate,
  encodeDouble,
  splitDouble,
  modeForPattern,
} from '../milk-lab-format.js';

// Mean old-deck intensity measured by the Lactea authors using MD3 3.37 at
// 800 × 450 (6 × 4 spatial cells, percent). See docs/milk-lab.md for the pinned source.
const measured = {
  checkerboard: [
    38, 0, 0, 45, 16, 0, 55, 0, 0, 62, 27, 0, 0, 25, 17, 0, 0, 32, 0, 56, 41, 0, 3, 68,
  ],
  bubbles: [28, 0, 2, 62, 15, 0, 1, 38, 16, 0, 8, 47, 2, 63, 28, 0, 14, 77, 13, 1, 1, 32, 8, 1],
  stars2: [
    38, 18, 31, 39, 35, 13, 28, 40, 35, 36, 41, 51, 44, 38, 36, 29, 35, 19, 21, 33, 41, 31, 23, 47,
  ],
  clock: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 12, 63, 58, 10, 0, 37, 84, 100, 100, 81, 36],
  nuclear: [
    0, 0, 53, 45, 0, 0, 0, 0, 22, 14, 0, 0, 45, 64, 47, 53, 63, 44, 100, 82, 8, 10, 87, 100,
  ],
  cisor: [0, 0, 0, 0, 47, 95, 5, 0, 0, 0, 15, 92, 89, 56, 20, 3, 0, 73, 100, 100, 99, 80, 48, 48],
  wave: [17, 97, 37, 0, 0, 0, 63, 78, 1, 0, 8, 44, 72, 41, 0, 2, 78, 96, 82, 26, 0, 22, 96, 21],
  lineshorizontal: [
    70, 70, 70, 70, 70, 70, 0, 0, 0, 0, 0, 0, 68, 68, 68, 68, 68, 68, 7, 7, 7, 7, 7, 7,
  ],
  cross: [
    67, 81, 100, 100, 77, 67, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 70, 84,
    100, 100, 80, 70,
  ],
  cross2: [
    100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
    100, 100, 100, 100, 100,
  ],
  cross2p: [
    99, 94, 30, 41, 99, 99, 30, 29, 37, 34, 30, 30, 35, 35, 42, 39, 35, 35, 95, 90, 30, 40, 95, 95,
  ],
};

function image(pattern, direction, randoms, progress, w = 384, h = 216) {
  const mesh = createBlendMesh(pattern, direction, randoms, 800, 450);
  const rgba = new Uint8ClampedArray(4 * w * h);
  createBlendRaster(800, 450, w, h)(mesh, progress, rgba);
  return rgba;
}

test('all thirty pattern headers and five random values survive both interchange formats', () => {
  assert.equal(Object.keys(nativePatterns).length, 30);
  const randoms = [0.000001, 0.988732, 0.442175, 0.131154, 0.83007];
  for (const pattern of Object.keys(nativePatterns))
    for (const direction of [1, -1, 0]) {
      const s = {
        ...defaults(),
        mode: modeForPattern(pattern),
        milk3: { direction, randoms },
        reverse: direction === -1,
        mix: 0.413,
      };
      const file = encodeDouble(s);
      const restored = splitDouble(file).settings;
      assert.deepEqual(restored, s);
      assert.deepEqual(validate(JSON.parse(JSON.stringify(restored))), s);
      assert.ok(file.includes('blending_pattern=' + pattern));
    }
  const malformed = encodeDouble({ ...defaults(), mode: 'circle' }).replace(
    'random_2=0.5',
    'random_2=bogus',
  );
  assert.throws(() => splitDouble(malformed), /random value/);
});

test('documented contours from the native runtime match the new compositor at projector aspect', () => {
  let worst = 0;
  for (const [label, cells] of Object.entries(measured)) {
    const pattern = label === 'cross2p' ? 'cross2' : label;
    const w = 384,
      h = 216,
      pixels = image(pattern, 1, defaultRandoms, label === 'cross2p' ? 0.85 : 0.5, w, h);
    for (let cell = 0; cell < 24; cell++) {
      const col = cell % 6,
        row = Math.floor(cell / 6);
      let sum = 0;
      for (let y = (row * h) / 4; y < ((row + 1) * h) / 4; y++)
        for (let x = (col * w) / 6; x < ((col + 1) * w) / 6; x++)
          sum += 255 - pixels[(y * w + x) * 4 + 3];
      const pct = Math.round(sum / ((w * h) / 24) / 2.55);
      worst = Math.max(worst, Math.abs(pct - cells[cell]));
      assert.ok(
        Math.abs(pct - cells[cell]) <= 12,
        label + ' cell ' + cell + ' got ' + pct + ' expected ' + cells[cell],
      );
    }
  }
  console.log('Largest observed cell difference, percentage points:', worst);
});

test('mask replay is deterministic, direction is pattern-specific and cutout holes persist', () => {
  const hash = (buf) => createHash('sha256').update(buf).digest('hex');
  const signatures = new Set();
  for (const pattern of Object.keys(nativePatterns)) {
    const signature = (dir) => hash(image(pattern, dir, defaultRandoms, 0.44, 96, 54));
    const forward = signature(1);
    assert.equal(forward, signature(1));
    if (reversiblePatterns.includes(pattern)) assert.notEqual(forward, signature(-1), pattern);
    else assert.equal(forward, signature(-1), pattern);
    signatures.add(forward);
  }
  assert.equal(signatures.size, 30);
  const seeds = [...defaultRandoms];
  seeds[4] = 0.94;
  assert.notEqual(
    hash(image('plasma', 1, defaultRandoms, 0.5)),
    hash(image('plasma', 1, seeds, 0.5)),
  );
  const last = image('cross2', 1, defaultRandoms, 1, 96, 54);
  const alphas = last.filter((_, i) => i % 4 === 3);
  assert.ok(alphas.includes(0) && alphas.includes(255));
});

test('a declared sprite block survives the pair format and native artwork unchanged', () => {
  const s = {
    ...defaults(),
    mode: 'square',
    milk3: { randoms: [...defaultRandoms], direction: 1 },
    spriteSource: '[SPRITE1_BEGIN]\nname=sample.png\n[SPRITE1_END]',
  };
  assert.deepEqual(splitDouble(encodeDouble(s)).settings, s);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(s))), s);
});
