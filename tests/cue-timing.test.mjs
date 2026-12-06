import assert from 'node:assert/strict';
import test from 'node:test';
import { createTakeScheduler, cueFade, curveAt, quantizeDelay, readCueOptions, shouldAdvance } from '../cue-timing.js';

test('cue options validate and drop defaults', () => {
  assert.deepEqual(readCueOptions({ fade: 2.5, curve: 'linear', transition: 'iris', advance: 'follow', preWait: 0, notes: '  ' }), {
    fade: 2.5,
    transition: 'iris',
    advance: 'follow',
  });
  assert.throws(() => readCueOptions({ fade: 99 }));
  assert.throws(() => readCueOptions({ transition: 'spin' }));
  assert.deepEqual(readCueOptions({}), {});
});

test('cue fade: cut stays a cut, own fade replaces the show fade', () => {
  assert.equal(cueFade({ fade: 4 }, 0, 1.5), 0);
  assert.equal(cueFade({ fade: 4 }, 1.5, 1.5), 4);
  assert.equal(cueFade({}, 1.5, 1.5), 1.5);
  assert.equal(cueFade({ fade: 4 }, 0.5, 1.5), 0.5);
});

test('advance modes', () => {
  assert.equal(shouldAdvance({ seconds: 10 }, 10, 1), true);
  assert.equal(shouldAdvance({ seconds: 10, advance: 'manual' }, 99, 1), false);
  assert.equal(shouldAdvance({ seconds: 10, advance: 'follow' }, 1.2, 1), true);
  assert.equal(shouldAdvance({ seconds: 10, advance: 'follow' }, 0.5, 1), false);
});

test('quantize waits for the next beat or bar', () => {
  const info = { bpm: 120, beatPhase: 0.5, barPhase: 0.5 };
  assert.equal(quantizeDelay(info, 'off'), 0);
  assert.equal(quantizeDelay(info, 'beat'), 250);
  assert.equal(quantizeDelay(info, 'bar', 4), 1000);
});

test('curves and scheduler', () => {
  assert.equal(curveAt('smooth', 0.5), 0.5);
  assert.equal(curveAt('in', 0.5), 0.25);
  const s = createTakeScheduler();
  let ran = 0;
  s.schedule(() => ran++, 100, 'Cue 2', 0);
  assert.equal(s.tick(50), false);
  assert.match(s.status(50), /Cue 2 in 0\.1 s/);
  assert.equal(s.tick(100), true);
  assert.equal(ran, 1);
  assert.equal(s.pending, false);
});

test('Go waits through pre-wait before quantizing against the current beat', () => {
  const scheduler = createTakeScheduler();
  const samples = [], takes = [];
  scheduler.scheduleCue(() => takes.push('take'), {
    preWaitMs: 250, quantize: 'beat', getBeat: (now) => {
      samples.push(now);
      return { bpm: 120, beatPhase: 0.5 };
    },
  }, 'Cue 2', 1000);
  assert.equal(scheduler.tick(1249), false);
  assert.deepEqual(samples, []);
  scheduler.tick(1250);
  assert.deepEqual(samples, [1250]);
  assert.deepEqual(takes, []);
  assert.equal(scheduler.tick(1499), false);
  scheduler.tick(1500);
  assert.deepEqual(takes, ['take']);
});

test('Go takes at pre-wait end if it lands on a beat, and a new Go cancels the old take', () => {
  const scheduler = createTakeScheduler();
  const taken = [];
  scheduler.scheduleCue(() => taken.push('replaced'), { preWaitMs: 400 }, 'Cue 2', 1000);
  scheduler.scheduleCue(() => taken.push('aligned'), {
    preWaitMs: 250, quantize: 'beat', getBeat: () => ({ bpm: 120, beatPhase: 0 }),
  }, 'Cue 3', 1000);
  scheduler.tick(1250);
  scheduler.tick(1500);
  assert.deepEqual(taken, ['aligned']);
});
