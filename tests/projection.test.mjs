import assert from 'node:assert/strict'
import test from 'node:test'
import { cornerMatrix, layoutConfig, validateProjection } from '../projection.js'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' ≠ ' + expected)

test('tile overlaps match the opposing feather and the outside edges stay unblended', () => {
  for (const layout of ['solo', 'pair', 'triptych', 'wall', 'six', 'eight', 'sixteen']) {
    for (const overlap of [0, .05, .12, .4]) {
      const config = layoutConfig(layout, overlap)
      assert.deepEqual(validateProjection(config), config)
      const first = config.outputs[0], last = config.outputs.at(-1)
      near(first.feather.left, 0); near(first.feather.top, 0)
      near(last.feather.right, 0); near(last.feather.bottom, 0)
      near(last.crop[0] + last.crop[2], 1); near(last.crop[1] + last.crop[3], 1)
      const adjacent = config.outputs[1]
      if (adjacent) {
        near(first.crop[2] - adjacent.crop[0], first.crop[2] * overlap)
        near(first.feather.right, overlap); near(adjacent.feather.left, overlap)
      }
      const below = config.outputs.find(output => output.crop[1] > 0 && output.crop[0] === 0)
      if (below) {
        near(first.crop[3] - below.crop[1], first.crop[3] * overlap)
        near(first.feather.bottom, overlap); near(below.feather.top, overlap)
      }
    }
  }
})

test('perspective division lands each corner at its calibrated destination', () => {
  const quad = [[.19, .06], [.90, .15], [.83, .82], [.10, .94]]
  for (const [w, h] of [[1280, 720], [720, 1280]]) {
    const matrix = cornerMatrix(quad, w, h)
    function transform(x, y) {
      const divisor = matrix[3] * x + matrix[7] * y + 1
      return [(matrix[0] * x + matrix[4] * y + matrix[12]) / divisor / w,
        (matrix[1] * x + matrix[5] * y + matrix[13]) / divisor / h]
    }
    for (const [i, [x, y]] of [[0, 0], [w, 0], [w, h], [0, h]].entries()) {
      const result = transform(x, y)
      near(result[0], quad[i][0]); near(result[1], quad[i][1])
    }
    // Both diagonals of the physical quadrilateral must pass through the projected image center.
    const [x,y] = transform(w / 2, h / 2)
    for (const [a,b] of [[quad[0], quad[2]], [quad[1], quad[3]]]) {
      near((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]), 0)
    }
  }
})

test('malformed and folded calibration data is rejected before restore', () => {
  for (const corrupt of [
    c => { c.outputs[1].corners = [[0,0],[1,1],[1,0],[0,1]] },
    c => { c.outputs[1].corners[0] = [NaN,0] },
    c => { c.outputs[1].crop = [.8,.1,.5,.5] },
    c => { c.outputs[1].feather.left = 1.2 },
    c => { c.outputs.pop() },
    c => { c.selected = 2.5 },
    c => { c.version = 2 },
  ]) {
    const config = layoutConfig('wall')
    corrupt(config)
    assert.throws(() => validateProjection(config))
  }
})
