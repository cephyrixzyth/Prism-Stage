import assert from 'node:assert/strict';
import test from 'node:test';
import { createLtcDecoder, encodeLtc, ltcBits, parseLtcFrame } from '../ltc.js';

test('LTC bits round-trip an address', () => {
  const t = { hours: 13, minutes: 42, seconds: 7, frames: 23, drop: false };
  assert.deepEqual(parseLtcFrame(ltcBits(t)), t);
});

for (const fps of [24, 25, 30]) {
  test('decodes synthesised LTC at ' + fps + ' fps', () => {
    const sr = 48000;
    const audio = encodeLtc({ hours: 1, minutes: 2, seconds: 3, frames: 0 }, 12, fps, sr);
    const d = createLtcDecoder(sr);
    const frames = [];
    // Feed in uneven blocks like an audio callback would.
    for (let i = 0; i < audio.length; i += 1000) frames.push(...d.push(audio.subarray(i, i + 1000)));
    assert.ok(frames.length >= 9, 'decoded ' + frames.length);
    const last = frames.at(-1);
    assert.equal(last.hours, 1);
    assert.equal(last.minutes, 2);
    assert.equal(last.seconds, 3);
    // The final bit of the last frame completes only on the next transition.
    assert.equal(last.frames, 10);
    assert.ok(Math.abs(last.fps - fps) < 0.5, 'fps ' + last.fps);
  });
}
