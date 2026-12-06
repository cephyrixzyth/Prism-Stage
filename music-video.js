// Offline "music video" render: the composition is drawn frame by frame at a
// fixed rate while a song is analysed at exactly the same instants, then the
// frames and the song are encoded with WebCodecs into one WebM file. Nothing
// depends on real-time playback, so a slow computer gives the same result.
import { createOfflineAnalyser, mixDown } from './offline-audio.js';
import { createWebmMuxer } from './webm-mux.js';
import { frameSize, sceneTime } from './artwork.js';

export const MUSIC_VIDEO_LIMIT_SECONDS = 15 * 60;
const SAMPLE_RATE = 48000;

export function musicVideoSupported() {
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

async function pickVideoCodec(width, height, fps, bitrate) {
  for (const [codec, id] of [
    ['vp09.00.40.08', 'V_VP9'],
    ['vp09.00.10.08', 'V_VP9'],
    ['vp8', 'V_VP8'],
  ]) {
    const config = { codec, width, height, framerate: fps, bitrate, latencyMode: 'quality' };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, id };
    } catch {}
  }
  throw new Error('This browser cannot encode VP8 or VP9 video. Use Chrome or Edge.');
}

export async function decodeSong(file) {
  if (!file) throw new Error('Choose a song first.');
  const data = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  try {
    return await ctx.decodeAudioData(data);
  } catch {
    throw new Error('The browser could not decode that audio file.');
  }
}

export async function renderMusicVideo({
  prepare,
  makePlayer,
  model,
  ratio = 16 / 9,
  width,
  fps,
  song,
  from = 0,
  to = song.duration,
  analysis = {},
  bitrate,
  controls = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 },
  progress = () => {},
  cancelled = () => false,
  signal,
}) {
  const checkCancelled = () => {
    signal?.throwIfAborted();
    if (cancelled()) throw new Error('Cancelled');
  };
  if (!musicVideoSupported()) throw new Error('This browser cannot encode video offline. Use Chrome or Edge.');
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('Choose a frame rate between 1 and 60.');
  to = Math.min(to, song.duration);
  if (!(to > from) || from < 0) throw new Error('Choose a range inside the song.');
  if (to - from > MUSIC_VIDEO_LIMIT_SECONDS) throw new Error('A music video render can be up to 15 minutes long.');
  const [w, h] = frameSize(width, ratio).map((n) => n - (n % 2));
  bitrate ||= Math.round(w * h * fps * 0.12);
  const { config, id } = await pickVideoCodec(w, h, fps, bitrate);
  const descriptor = await prepare(model);
  checkCancelled();
  const channels = Math.min(2, song.numberOfChannels);
  const muxer = createWebmMuxer({ video: { codec: id, width: w, height: h }, audio: { channels, sampleRate: SAMPLE_RATE } });
  let failure = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      muxer.addVideo(b, chunk.timestamp - from * 1e6, chunk.type === 'key');
    },
    error: (e) => (failure = e),
  });
  videoEncoder.configure(config);
  const audioEncoder = new AudioEncoder({
    output: (chunk) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      muxer.addAudio(b, chunk.timestamp);
    },
    error: (e) => (failure = e),
  });
  audioEncoder.configure({ codec: 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: channels, bitrate: 192000 });

  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [w, h];
  let player;
  try {
    player = makePlayer(canvas, descriptor, { offline: true });
    const sample = createOfflineAnalyser(mixDown(song), song.sampleRate, analysis);
    const composition = descriptor.model;
    const count = Math.max(1, Math.round((to - from) * fps));
    let held = false;
    async function drawAtSongTime(time) {
      if (held) return;
      const visualTime = sceneTime(time, composition);
      held = !composition.loop && time >= composition.duration;
      // Freeze the drawing at the composition end, including its audio-driven
      // pixels and simulation history. The encoded song continues independently.
      const elapsed = held ? composition.duration : time;
      await player.renderOfflineAt(visualTime, controls, sample(elapsed), { elapsed, signal });
    }
    // Simulations and feedback carry history: evolve them from the song's start.
    for (let i = 0; !held && i / fps < from - 1e-8; i++) {
      checkCancelled();
      await drawAtSongTime(i / fps);
      if (i % 10 === 0) {
        progress(0, count, 'Preparing');
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    for (let i = 0; i < count; i++) {
      checkCancelled();
      if (failure) throw failure;
      const t = from + i / fps;
      await drawAtSongTime(t);
      checkCancelled();
      const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) });
      try {
        videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      } finally {
        frame.close();
      }
      // Keep the encoder queue short so memory stays bounded.
      while (videoEncoder.encodeQueueSize > 4) {
        checkCancelled();
        if (failure) throw failure;
        await new Promise((r) => setTimeout(r, 2));
      }
      progress(i + 1, count, 'Rendering');
      if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await videoEncoder.flush();
    // Audio for the same interval, in 20 ms chunks.
    const start = Math.round(from * SAMPLE_RATE),
      end = Math.round(to * SAMPLE_RATE),
      step = 960;
    const data = Array.from({ length: channels }, (_, c) => song.getChannelData(c));
    for (let s = start; s < end; s += step) {
      checkCancelled();
      const n = Math.min(step, end - s);
      const planar = new Float32Array(n * channels);
      for (let c = 0; c < channels; c++) planar.set(data[c].subarray(s, s + n), c * n);
      const audio = new AudioData({
        format: 'f32-planar',
        sampleRate: SAMPLE_RATE,
        numberOfFrames: n,
        numberOfChannels: channels,
        timestamp: Math.round(((s - start) / SAMPLE_RATE) * 1e6),
        data: planar,
      });
      audioEncoder.encode(audio);
      audio.close();
      if ((s - start) % (step * 200) === 0) {
        progress(count, count, 'Encoding sound');
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await audioEncoder.flush();
    checkCancelled();
    if (failure) throw failure;
    return muxer.finish((to - from) * 1000);
  } finally {
    player?.dispose();
    canvas.width = 1;
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder.state !== 'closed') audioEncoder.close();
  }
}
