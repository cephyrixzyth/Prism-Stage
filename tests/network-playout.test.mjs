import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlayout } from '../network-playout.js';

test('capture-timed queue paints on shared stage slots, releases superseded frames and handles snapshot errors', () => {
  const previous = { document: globalThis.document, VideoFrame: globalThis.VideoFrame };
  const draws = [],
    closed = [];
  let fail = false;
  const canvas = {
    width: 320,
    height: 180,
    getContext: () => ({ drawImage: (frame) => draws.push(frame.id) }),
  };
  const video = { videoWidth: 320, videoHeight: 180, requestVideoFrameCallback() {} };
  try {
    globalThis.document = { createElement: () => canvas };
    globalThis.VideoFrame = class {
      constructor(v, { timestamp }) {
        if (fail) throw Error('no image');
        this.id = timestamp;
        this.displayWidth = v.videoWidth;
        this.displayHeight = v.videoHeight;
      }
      close() {
        closed.push(this.id);
      }
    };
    const play = createPlayout(video),
      settings = { delay: 250, fps: 30 },
      clock = { offset: 800 };
    play.sample(515, { captureTime: 500 }, clock, settings);
    play.sample(550, { captureTime: 535 }, clock, settings);
    assert.equal(play.mode, 'capture');
    assert.equal(play.present(1560), null);
    assert.equal(play.present(1567), canvas);
    assert.deepEqual(draws, [500000]);
    assert.equal(play.present(1602), canvas);
    assert.deepEqual(draws, [500000, 535000]);
    assert.equal(play.shown, 2);
    assert.deepEqual(closed, draws);
    play.sample(620, {}, clock, settings);
    assert.equal(play.mode, 'arrival');
    play.clear();
    assert.equal(play.present(2600), null);
    assert.ok(closed.includes(620000));
    fail = true;
    for (const t of [700, 740, 780]) play.sample(t, {}, clock, settings);
    assert.equal(play.supported, false);
  } finally {
    for (const [key, val] of Object.entries(previous)) {
      if (val === undefined) delete globalThis[key];
      else globalThis[key] = val;
    }
  }
});
