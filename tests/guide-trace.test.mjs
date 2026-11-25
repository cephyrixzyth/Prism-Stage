import test from 'node:test';
import assert from 'node:assert/strict';
import { traceImageGuide, validateGuide, defaultGuide } from '../guide-path.js';

function pixels(width, height, get) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const val = get(x, y);
      data.set(Array.isArray(val) ? val : [val, val, val, 255], (y * width + x) * 4);
    }
  return { width, height, data };
}
const nearly = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' should equal ' + b);
const sample = (v) => pixels(64, 32, (x, y) => (Math.floor(x / 4) + 5 === y ? v : 255 - v));

test('sloping ridge, equal inverse polarity and bounded normal guide points', () => {
  const bright = traceImageGuide(sample(255), { samples: 16, aspect: 2 });
  const dark = traceImageGuide(sample(0), { polarity: 'dark', samples: 16, aspect: 2 });
  bright.forEach((p, i) => {
    nearly(p.x, dark[i].x);
    nearly(p.y, dark[i].y);
  });
  assert.equal(bright.length, 16);
  for (let i = 0; i < bright.length; i++) {
    nearly(bright[i].x, (4 * i + 2) / 64 - 0.5);
    nearly(bright[i].y, (i + 5.5) / 32 - 0.5);
  }
  assert.equal(validateGuide({ ...defaultGuide(), points: bright }).points.length, 16);
  assert.throws(() => traceImageGuide(sample(255), { samples: 33 }), /settings/);
});
test('asymmetric signal weights its centroid and ignores unsupported columns', () => {
  const image = pixels(80, 20, (x, y) => {
    if (x >= 30 && x < 50) return 0;
    if (x % 10 >= 7 && y === 4) return 255;
    if (x % 10 >= 7 && y === 13) return 175;
    return 0;
  });
  const points = traceImageGuide(image, { samples: 8, aspect: 4 });
  assert.equal(points.length, 6);
  nearly(points[0].x, 8.5 / 80 - 0.5);
  const threshold = 255 * 0.55;
  const bright = (255 - threshold) ** 2,
    dim = (175 - threshold) ** 2;
  nearly(points[0].y, (4.5 * bright + 13.5 * dim) / (bright + dim) / 20 - 0.5);
  assert.ok(
    points[3].x - points[2].x > 0.36,
    'skipped strips keep their original horizontal positions',
  );
});
test('image aspect is contained and centered on landscape and portrait stages', () => {
  const portrait = traceImageGuide(sample(255), { samples: 16, aspect: 0.5 });
  const wide = traceImageGuide(sample(255), { samples: 16, aspect: 4 });
  nearly(portrait[0].x, -0.46875);
  nearly(portrait[0].y, (5.5 / 32 - 0.5) * 0.25);
  nearly(wide[0].x, -0.46875 * 0.5);
  nearly(wide[0].y, 5.5 / 32 - 0.5);
});
test('transparent pixels have no weight and low contrast or isolated hotspots are rejected', () => {
  const alpha = pixels(64, 32, (x, y) => (y === 7 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const points = traceImageGuide(alpha, { polarity: 'dark', aspect: 2 });
  nearly(points[0].y, 7.5 / 32 - 0.5);
  for (const img of [
    pixels(32, 32, () => 120),
    pixels(32, 32, (_, y) => (y === 12 ? 132 : 114)),
    pixels(32, 32, () => [255, 255, 255, 0]),
  ])
    assert.throws(() => traceImageGuide(img), /contrast/);
  assert.throws(
    () => traceImageGuide(pixels(32, 32, (x, y) => (x === 4 && y === 5 ? 255 : 0))),
    /three strips/,
  );
  assert.throws(() => traceImageGuide(pixels(32, 32, (x) => (x < 12 ? 255 : 0))), /three strips/);
});
