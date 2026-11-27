import assert from 'node:assert/strict';
import test from 'node:test';
import { RECORD_TYPES, recordSize } from '../recording.js';
import { adaptScale, scaledSize } from '../perf-hud.js';
import { wrapLines } from '../master-fx.js';

test('recording size keeps the program aspect', () => {
  assert.deepEqual(recordSize({ width: 1280, height: 720 }, 'program'), [1280, 720]);
  assert.deepEqual(recordSize({ width: 1280, height: 720 }, '1080'), [1920, 1080]);
  assert.deepEqual(recordSize({ width: 1080, height: 1920 }, '720'), [406, 720]);
  assert.deepEqual(recordSize({ width: 1920, height: 1080 }, 'half'), [960, 540]);
  assert.ok(RECORD_TYPES.h264.every((t) => t.startsWith('video/')));
});

test('render scale and adaptive steps', () => {
  assert.deepEqual(scaledSize([1280, 720], 0.5), [640, 360]);
  assert.deepEqual(scaledSize([1920, 1080], 1), [1920, 1080]);
  assert.equal(adaptScale(1, 1, 30, 16.7), 0.9);
  assert.equal(adaptScale(0.5, 1, 30, 16.7), 0.5);
  assert.equal(adaptScale(0.8, 1, 5, 16.7), 0.9);
  assert.equal(adaptScale(1, 1, 5, 16.7), 1);
});

test('text wraps to width', () => {
  const ctx = { measureText: (s) => ({ width: s.length * 10 }) };
  assert.deepEqual(wrapLines(ctx, 'one two three four', 90), ['one two', 'three', 'four']);
  assert.deepEqual(wrapLines(ctx, 'a\nb', 90), ['a', 'b']);
});
