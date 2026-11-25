import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createQuarterFrameDecoder,
  clockLabel,
  elapsedFromClock,
  locateCue,
  readClockOrigin,
} from '../show-clock.js';
function address(h, m, s, f, r, reverse = false) {
  const n = [f & 15, f >> 4, s & 15, s >> 4, m & 15, m >> 4, h & 15, (h >> 4) | (r << 1)];
  const messages = n.map((value, i) => [0xf1, (i << 4) | value]);
  return reverse ? messages.reverse() : messages;
}
const receive = (dec, msgs) => msgs.map((m) => dec.read(m)).filter(Boolean);
test('MTC completes ordered sets at four rates, compensates two frames and wraps midnight', () => {
  for (const [i, nominal] of [24, 25, 30, 30].entries()) {
    const d = createQuarterFrameDecoder();
    const [clock] = receive(d, address(12, 20, 51, nominal - 2, i));
    assert.equal(clockLabel(clock), '12:20:52' + (i === 2 ? ';' : ':') + '00');
    assert.equal(
      clockLabel(receive(d, address(0, 0, 0, 0, i, true))[0]),
      '23:59:59' + (i === 2 ? ';' : ':') + String(nominal - 2),
    );
    assert.equal(
      clockLabel(receive(d, address(23, 59, 59, nominal - 2, i))[0]),
      '00:00:00' + (i === 2 ? ';' : ':') + '00',
    );
  }
});
test('drop-frame minute and ten-minute labels remain continuous; invalid origins report rates', () => {
  const d = createQuarterFrameDecoder();
  for (const [h, m, s, f, label] of [
    [0, 0, 59, 28, '00:01:00;02'],
    [0, 9, 59, 28, '00:10:00;00'],
    [0, 59, 59, 28, '01:00:00;00'],
  ]) {
    const [clock] = receive(d, address(h, m, s, f, 2));
    assert.equal(clockLabel(clock), label);
    assert.equal(elapsedFromClock(clock, label), 0);
  }
  assert.equal(receive(d, address(0, 1, 0, 0, 2)).length, 0);
  assert.throws(
    () => elapsedFromClock(receive(d, address(1, 0, 0, 0, 0))[0], '01:00:00:24'),
    /frame rate/,
  );
  const [next] = receive(d, address(0, 0, 0, 0, 3));
  assert.equal(elapsedFromClock(next, '23:59:59:29'), 3 / 30);
  for (const bad of ['12:99:20:00', '24:00:00:00', '00:00:00:30'])
    assert.throws(() => readClockOrigin(bad));
});
test('dropped, malformed and interleaved MIDI cannot assemble a spurious cue jump', () => {
  const d = createQuarterFrameDecoder(),
    seq = address(0, 0, 13, 0, 0);
  assert.equal(receive(d, [...seq.slice(0, 3), ...seq.slice(4)]).length, 0);
  d.reset();
  const result = receive(
    d,
    seq.flatMap((m) => [[0x90, 1, 127], m]),
  );
  assert.equal(result.length, 1);
  assert.equal(clockLabel(result[0]), '00:00:13:02');
  assert.equal(receive(d, address(31, 0, 0, 0, 1)).length, 0);
});
test('cue lookup handles exact cuts and out-of-show addresses', () => {
  const cues = [{ seconds: 2 }, { seconds: 1 }, { seconds: 9 }];
  assert.deepEqual(locateCue(cues, 0), { index: 0, elapsed: 0 });
  assert.deepEqual(locateCue(cues, 2), { index: 1, elapsed: 0 });
  assert.deepEqual(locateCue(cues, 3.75), { index: 2, elapsed: 0.75 });
  for (const t of [-1, 12, NaN]) assert.equal(locateCue(cues, t), null);
});
