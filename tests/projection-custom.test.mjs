import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutConfig, validateProjection } from '../projection.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' differs from ' + b);
test('every legal custom row-major arrangement maps all occupied neighbours, including partial final rows', () => {
  const seen = new Set();
  for (let columns = 1; columns <= 16; columns++)
    for (let rows = 1; rows <= 16; rows++) {
      for (let count = (rows - 1) * columns + 1; count <= Math.min(16, rows * columns); count++) {
        const custom = { columns, rows, count },
          overlap = 0.18;
        const config = layoutConfig('custom', overlap, custom);
        assert.deepEqual(validateProjection(JSON.parse(JSON.stringify(config))), config);
        assert.equal(config.outputs.length, count);
        seen.add(count);
        for (let i = 0; i < count; i++) {
          const col = i % columns,
            row = Math.floor(i / columns),
            out = config.outputs[i];
          const [x, y, w, h] = out.crop;
          near(x, col * w * (1 - overlap));
          near(y, row * h * (1 - overlap));
          assert.deepEqual(out.feather, {
            left: col ? overlap : 0,
            right: col + 1 < columns && i + 1 < count ? overlap : 0,
            top: row ? overlap : 0,
            bottom: i + columns < count ? overlap : 0,
          });
          if (out.feather.right) near(x + w - config.outputs[i + 1].crop[0], w * overlap);
          if (out.feather.bottom) near(y + h - config.outputs[i + columns].crop[1], h * overlap);
        }
      }
    }
  assert.deepEqual(
    [...seen].sort((a, b) => a - b),
    Array.from({ length: 16 }, (_, i) => i + 1),
  );
});
test('custom dimensions and counts must agree with occupied rows and serialized routes', () => {
  const base = layoutConfig('custom', 0, { columns: 3, rows: 2, count: 5 });
  for (const bad of [
    undefined,
    null,
    { columns: 0, rows: 2, count: 1 },
    { columns: 1, rows: 17, count: 16 },
    { columns: 3, rows: 2, count: 3 },
    { columns: 3, rows: 2, count: 7 },
    { columns: 3, rows: 2, count: 5.5 },
    { columns: '3', rows: 2, count: 5 },
    { columns: 4, rows: 5, count: 17 },
    { columns: 2, rows: 3, count: 6 },
  ]) {
    assert.throws(() => validateProjection({ ...base, custom: bad }));
  }
  assert.deepEqual(
    layoutConfig('custom', 0, { columns: 1, rows: 5, count: 5 }).outputs[4].crop,
    [0, 0.8, 1, 0.2],
  );
});
test('named layouts retain their original schema, crops and feather weights', () => {
  for (const [id, columns, rows] of [
    ['solo', 1, 1],
    ['pair', 2, 1],
    ['triptych', 3, 1],
    ['wall', 2, 2],
    ['six', 3, 2],
    ['eight', 4, 2],
    ['sixteen', 4, 4],
  ]) {
    const named = layoutConfig(id, 0.12);
    assert.ok(!Object.hasOwn(named, 'custom'));
    const custom = layoutConfig('custom', 0.12, { columns, rows, count: columns * rows });
    assert.deepEqual(custom.outputs, named.outputs);
    assert.deepEqual(validateProjection(named), named);
  }
  const saved = layoutConfig('custom', 0, { columns: 4, rows: 2, count: 5 });
  saved.outputs[1].crop = [0.32, 0.23, 0.17, 0.66];
  saved.outputs[1].feather.right = 0.23;
  assert.deepEqual(validateProjection(saved), saved);
});
