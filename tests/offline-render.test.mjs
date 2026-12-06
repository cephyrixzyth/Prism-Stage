import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineAnalyser, fft, mixDown } from '../offline-audio.js';
import { element, opusHead, vint } from '../webm-mux.js';
import { cueStarts, formatTime, peaks } from '../cue-timeline.js';
import { animatedImageToClip, fitSize, naturalSort, SEQUENCE_LIMIT } from '../image-sequence.js';
import { renderMusicVideo } from '../music-video.js';

test('fft finds a pure tone in its bin', () => {
  const n = 64,
    re = new Float32Array(n),
    im = new Float32Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
  fft(re, im);
  const mags = [...re].map((r, i) => Math.hypot(r, im[i]));
  assert.equal(mags.slice(0, n / 2).indexOf(Math.max(...mags.slice(0, n / 2))), 5);
});

test('offline analysis sees bass in a low tone and silence as silence', () => {
  const rate = 48000;
  const tone = new Float32Array(rate).map((_, i) => 0.8 * Math.sin((2 * Math.PI * 80 * i) / rate));
  const sample = createOfflineAnalyser(tone, rate, { fftSize: 1024, smoothing: 0 });
  const s = sample(0.5);
  assert.ok(s.bass > 0.5, 'bass ' + s.bass);
  assert.ok(s.treble < 0.2, 'treble ' + s.treble);
  assert.ok(s.level > 0.5);
  assert.equal(s.waveform.length, 1024);
  const quiet = createOfflineAnalyser(new Float32Array(rate), rate)(0.5);
  assert.equal(quiet.bass, 0);
  assert.equal(quiet.level, 0);
});

test('mixdown averages channels', () => {
  const buf = { numberOfChannels: 2, getChannelData: (c) => Float32Array.from([c ? 1 : 0, 0.5]) };
  assert.deepEqual([...mixDown(buf)], [0.5, 0.5]);
});

test('EBML sizes and elements are encoded minimally', () => {
  assert.deepEqual(vint(0), [0x80]);
  assert.deepEqual(vint(126), [0xfe]);
  assert.deepEqual(vint(127), [0x40, 0x7f]);
  assert.deepEqual([...element(0xe7, Uint8Array.from([5]))], [0xe7, 0x81, 5]);
  assert.deepEqual([...element(0x1a45dfa3, new Uint8Array(0))], [0x1a, 0x45, 0xdf, 0xa3, 0x80]);
  const head = opusHead(2, 48000);
  assert.equal(new TextDecoder().decode(head.slice(0, 8)), 'OpusHead');
  assert.equal(head[9], 2);
});

test('timeline positions, peaks and labels', () => {
  assert.deepEqual(cueStarts([{ seconds: 10 }, { seconds: 5 }, { seconds: 2 }]), { starts: [0, 10, 15], total: 17 });
  assert.deepEqual([...peaks(Float32Array.from([0, -0.5, 0.25, 1]), 2)], [0.5, 1]);
  assert.equal(formatTime(125.7), '2:05');
});

test('image sequences sort by number and fit the encoder', () => {
  assert.deepEqual(naturalSort(['f10.png', 'f2.png', 'f1.png']), ['f1.png', 'f2.png', 'f10.png']);
  assert.deepEqual(fitSize(3841, 2161), [1920, 1080]);
  assert.deepEqual(fitSize(161, 121), [160, 120]);
});

test('oversized animated images are rejected before decoding frames', async () => {
  const previous = globalThis.ImageDecoder;
  let closed = false;
  globalThis.ImageDecoder = class {
    static async isTypeSupported() { return true; }
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: SEQUENCE_LIMIT + 1 } };
    decode() { throw new Error('Unexpected frame decode'); }
    close() { closed = true; }
  };
  try {
    await assert.rejects(animatedImageToClip(new Blob([], { type: 'image/gif' })), /up to 3000 frames/);
    assert.equal(closed, true);
  } finally {
    globalThis.ImageDecoder = previous;
  }
});

async function musicRender(t, { loop, duration = 1, from, to }) {
  const drawn = [], video = [], audio = [];
  const sampleRate = 48000;
  const samples = Float32Array.from({ length: 3 * sampleRate }, (_, i) => i / (3 * sampleRate));
  const replace = (name, value) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  };
  replace('document', { createElement: () => ({}) });
  replace('VideoEncoder', class {
    static async isConfigSupported() { return { supported: true }; }
    configure() {}
    encode(frame) { video.push(frame); }
    flush() {}
    close() {}
  });
  replace('AudioEncoder', class {
    configure() {}
    encode({ data, timestamp }) { audio.push([timestamp, data[0]]); }
    flush() {}
    close() {}
  });
  replace('VideoFrame', class {
    constructor(canvas, { timestamp }) {
      this.pixel = canvas.pixel;
      this.timestamp = timestamp;
    }
    close() {}
  });
  replace('AudioData', class {
    constructor({ data, timestamp }) { Object.assign(this, { data, timestamp }); }
    close() {}
  });
  await renderMusicVideo({
    prepare: async (model) => ({ model }),
    makePlayer: (canvas) => ({
      renderOfflineAt(time, controls, signal) {
        drawn.push([time, signal.level]);
        // A stateful engine changes the output on every draw, even when time is unchanged.
        canvas.pixel = drawn.length;
      },
      dispose() {},
    }),
    model: { loop, duration },
    width: 320,
    fps: 2,
    song: { duration: 3, numberOfChannels: 1, sampleRate, getChannelData: () => samples },
    from,
    to,
  });
  return { drawn, video, audio };
}

test('music renders wrap visual time while evaluating audio at the advancing song position', async (t) => {
  const { drawn, video } = await musicRender(t, { loop: true, from: 0.75, to: 2.25 });
  assert.deepEqual(drawn.map(([time]) => time), [0, 0.5, 0.75, 0.25, 0.75]);
  assert.ok(drawn[4][1] > drawn[2][1] + 0.5);
  assert.deepEqual(video.map((frame) => frame.timestamp), [750000, 1250000, 1750000]);
});

test('music renders Hold at a fractional composition end once while trimmed audio continues', async (t) => {
  const { drawn, video, audio } = await musicRender(t, { loop: false, duration: 1.1, from: 1.7, to: 2.7 });
  assert.deepEqual(drawn.map(([time]) => time), [0, 0.5, 1, 1.1]);
  assert.ok(drawn[3][1] > 0.7 && drawn[3][1] < 0.74, 'terminal draw uses audio at 1.1 s');
  assert.deepEqual(video.map((frame) => frame.pixel), [4, 4]);
  assert.deepEqual(video.map((frame) => frame.timestamp), [1700000, 2200000]);
  assert.equal(audio[0][0], 0);
  assert.ok(audio[0][1] > 0.56 && audio.at(-1)[1] > 0.89);
  assert.equal(audio.at(-1)[0], 980000);
});
