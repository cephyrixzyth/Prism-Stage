import assert from 'node:assert/strict';
import test from 'node:test';
import { bandRanges, crossovers, createOnsetDetector, envelope } from '../audio-analysis.js';

test('crossovers stay ascending and inside the nyquist range', () => {
  assert.deepEqual(crossovers(250, 2500, 12000, 24000), [250, 2500, 12000]);
  const [a, b, c] = crossovers(900, 600, 500, 24000);
  assert.ok(a < b && b < c);
  assert.ok(c <= 24000);
});

test('default bands match the original analysis', () => {
  const r = bandRanges([250, 2500, 12000], 1024, 48000);
  assert.deepEqual(r.bass, [1, 5]);
  assert.deepEqual(r.mid, [5, 53]);
  assert.deepEqual(r.treble, [53, 256]);
});

test('envelope rises with attack and falls with release', () => {
  assert.equal(envelope(0, 1, 0, 0.9), 1);
  assert.ok(Math.abs(envelope(1, 0, 0, 0.9) - 0.9) < 1e-9);
});

test('onset detector fires on a jump and decays afterwards', () => {
  const d = createOnsetDetector();
  let t = 0;
  for (let i = 0; i < 120; i++) d(0.1, (t += 1 / 60));
  const hit = d(0.5, (t += 1 / 60));
  assert.equal(hit.fired, true);
  assert.equal(hit.hit, 1);
  const after = d(0.1, (t += 1 / 60));
  assert.equal(after.fired, false);
  assert.ok(after.hit < 1);
  // Refractory period: a second jump right away does not fire.
  assert.equal(d(0.6, (t += 1 / 60)).fired, false);
});
