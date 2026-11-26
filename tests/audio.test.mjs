import assert from 'node:assert/strict';
import test from 'node:test';
import { createInput } from '../audio.js';

function harness() {
  const node = () => ({ connect() {}, disconnect() {} });
  const previous = { window: globalThis.window, URL: globalThis.URL };
  globalThis.window = {
    AudioContext: class {
      sampleRate = 48000;
      destination = {};
      createAnalyser = () => ({ ...node(), fftSize: 0 });
      createMediaElementSource = node;
      resume = async () => {};
    },
  };
  globalThis.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
  let pending = [];
  const player = {
    pause() {
      // A real media element rejects an outstanding play() when it is paused.
      for (const p of pending) p.reject(Object.assign(new Error('interrupted'), { name: 'AbortError' }));
      pending = [];
    },
    removeAttribute() {},
    play() {
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  };
  return {
    player,
    finishPlay: () => pending.splice(0).forEach((p) => p.resolve()),
    restore() {
      for (const [key, val] of Object.entries(previous)) {
        if (val === undefined) delete globalThis[key];
        else globalThis[key] = val;
      }
    },
  };
}

test('a track reports success only while it is still the selected source', async () => {
  const h = harness();
  try {
    const input = createInput(h.player, () => {});
    const first = input.useTrack({});
    await new Promise((r) => setImmediate(r));
    h.finishPlay();
    assert.equal(await first, true);
    assert.equal(input.mode, 'track');

    // Switching audio off while play() is pending supersedes the track without an error.
    const second = input.useTrack({});
    await new Promise((r) => setImmediate(r));
    input.set('off');
    assert.equal(await second, false);
    assert.equal(input.mode, 'off');

    // A newer track request supersedes an older one that resolves later.
    const older = input.useTrack({});
    const newer = input.useTrack({});
    await new Promise((r) => setImmediate(r));
    h.finishPlay();
    assert.equal(await older, false);
    assert.equal(await newer, true);
  } finally {
    h.restore();
  }
});

test('a microphone granted after the user switched away is released, not announced', async () => {
  const h = harness();
  let grant;
  const stopped = [];
  const previous = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((r) => {
            grant = () =>
              r({
                getTracks: () => [{ stop: () => stopped.push('mic') }],
                getAudioTracks: () => [],
              });
          }),
      },
    },
  });
  try {
    const input = createInput(h.player, () => {});
    input.sample(0);
    const mic = input.useMic();
    await new Promise((r) => setImmediate(r));
    input.set('pulse');
    grant();
    assert.equal(await mic, false);
    assert.deepEqual(stopped, ['mic']);
    assert.equal(input.mode, 'pulse');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: previous });
    h.restore();
  }
});
