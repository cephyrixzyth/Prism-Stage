import test from 'node:test';
import assert from 'node:assert/strict';
import { createTempoDetector } from '../tempo-detect.js';

function feed(detector, bpm, seconds = 8, fps = 60, jitter = 0) {
  const period = 60 / bpm;
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  for (let f = 0; f < seconds * fps; f++) {
    const t = f / fps + rand() * jitter;
    const phase = (t % period) / period;
    const kick = Math.pow(1 - phase, 6);
    detector.push(f / fps, { bass: 0.1 + 0.8 * kick, level: 0.2 + 0.4 * kick });
  }
}

for (const bpm of [96, 120, 128, 140, 174]) {
  test('finds ' + bpm + ' BPM from a kick pattern', () => {
    const d = createTempoDetector();
    feed(d, bpm, 8, 60, 0.002);
    const r = d.estimate();
    assert.ok(Math.abs(r.bpm - bpm) < 2, 'estimated ' + r.bpm);
    assert.ok(r.confidence > 0.3, 'confidence ' + r.confidence);
  });
}

test('silence gives no estimate', () => {
  const d = createTempoDetector();
  for (let f = 0; f < 600; f++) d.push(f / 60, { bass: 0, level: 0 });
  assert.equal(d.estimate().bpm, null);
});
