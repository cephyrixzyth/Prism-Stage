import test from 'node:test';
import assert from 'node:assert/strict';
import {
  affinePoint,
  cameraMatrix,
  projectPoint,
  validateBinding,
  prepareBinding,
  bindPoint,
  defaultBinding,
} from '../flame-spatial.js';
import { starter, validateFlameLab, flamePoseAt } from '../flame-lab-model.js';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' vs ' + b);
test('JWildfire pre-affine applies XY, YZ and XZ linear maps before translating', () => {
  const p = { x: 1, y: 2, z: 3 };
  affinePoint(p, [2, 0, 0, 1, 7, 8], [0, 1, 1, 0, 4, 5], [0, 1, 1, 0, 10, 11]);
  assert.deepEqual(p, { x: 19, y: 15, z: 18 });
});
test('yaw, pitch, bank, camera translation and perspective clipping use three coordinates', () => {
  const p = { x: 1, y: 2, z: 3 },
    out = {};
  for (const [c, x, y] of [
    [{ yaw: 90 }, 2, -1],
    [{ bank: 90 }, 3, 2],
    [{ roll: 90, bank: 90, posX: 1 }, -1, 3],
    [{ pitch: 90 }, 1, -3],
    [{ perspective: 0.2, posX: 0.2, posY: -0.2 }, 3, 4.5],
  ]) {
    assert.equal(projectPoint(p, c, cameraMatrix(c), out), true);
    near(out.x, x);
    near(out.y, y);
  }
  assert.equal(projectPoint(p, { perspective: 1 }, cameraMatrix({}), out), false);
});
test('coordinate binding uses true 3D polyline length, alpha-independent axes and open/closed phase', () => {
  const b = {
    ...defaultBinding(),
    driver: 'color',
    target: 'xyz',
    strength: 1,
    points: [
      [0, 0, 0],
      [0, 0, 3],
      [4, 0, 3],
    ],
  };
  const a = { x: 0, y: 0, z: 0, color: 0.5 };
  bindPoint(a, prepareBinding(validateBinding(b)));
  near(a.x, 0.5);
  near(a.z, 3);
  const p = { x: 1, y: 8, z: 0, color: 0 };
  bindPoint(p, prepareBinding({ ...b, driver: 'x', target: 'z' }));
  assert.deepEqual(p, { x: 1, y: 8, z: 3, color: 0 });
  const closed = prepareBinding({ ...b, closed: true, phase: 1 });
  const start = { x: 0, y: 0, z: 0, color: 0 };
  bindPoint(start, closed);
  near(start.z, 0);
  assert.throws(
    () =>
      validateBinding({
        ...b,
        points: [
          [0, 0, 0],
          [0, 0, 0],
        ],
      }),
    /distinct/,
  );
});
test('morph carries depth matrices, guide points and displacements at the halfway position', () => {
  const s = starter(3);
  s.layers[0].transforms[0].binding = defaultBinding();
  s.morph.endLayers = structuredClone(s.layers);
  s.morph.endLayers[0].transforms[0].binding.points[0][2] = 1;
  s.morph.endLayers[0].transforms[0].yzCoefs[5] = 0.8;
  const out = flamePoseAt(validateFlameLab(s), 0.5).layers[0].transforms[0];
  near(out.binding.points[0][2], 0.225);
  near(out.yzCoefs[5], 0.165);
});
