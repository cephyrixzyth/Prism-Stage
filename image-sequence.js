// Turns an animated GIF / WebP / PNG, or a numbered run of still images, into
// a WebM clip so it plays through the same clip path as video: stored on this
// computer, trimmed, looped, speed-controlled and frame-accurate offline.
import { createWebmMuxer } from './webm-mux.js';

export const SEQUENCE_LIMIT = 3000;
const MAX_EDGE = 1920;

// "frame2.png" sorts before "frame10.png".
export function naturalSort(names) {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return [...names].sort(collator.compare);
}

export function fitSize(w, h, maxEdge = MAX_EDGE) {
  const k = Math.min(1, maxEdge / Math.max(w, h));
  const even = (n) => Math.max(2, Math.round(n * k) & ~1);
  return [even(w), even(h)];
}

export function imageSequenceSupported() {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

async function encoderFor(width, height, fps) {
  for (const [codec, id] of [
    ['vp09.00.40.08', 'V_VP9'],
    ['vp8', 'V_VP8'],
  ]) {
    const config = { codec, width, height, framerate: fps, bitrate: Math.max(1e6, width * height * fps * 0.15) };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, id };
    } catch {}
  }
  throw new Error('This browser cannot encode video. Use Chrome or Edge.');
}

// frames: async iterator of { image (CanvasImageSource), duration (µs), close() }.
async function encode(frames, width, height, fps, progress) {
  const { config, id } = await encoderFor(width, height, fps);
  const muxer = createWebmMuxer({ video: { codec: id, width, height } });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      muxer.addVideo(b, chunk.timestamp, chunk.type === 'key');
    },
    error: (e) => (failure = e),
  });
  encoder.configure(config);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  let time = 0,
    index = 0,
    nextKey = 0;
  try {
    for await (const f of frames) {
      if (failure) throw failure;
      // Transparent pixels become black, which Screen and Add blends treat as empty.
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(f.image, 0, 0, width, height);
      f.close?.();
      const duration = Math.max(1000, Math.round(f.duration));
      const frame = new VideoFrame(canvas, { timestamp: time, duration });
      encoder.encode(frame, { keyFrame: time >= nextKey });
      if (time >= nextKey) nextKey = time + 2e6;
      frame.close();
      time += duration;
      index++;
      while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 2));
      if (index % 10 === 0) {
        progress?.(index);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (!index) throw new Error('No frames could be read.');
  return { blob: muxer.finish(time / 1000), frames: index, seconds: time / 1e6 };
}

// One animated image file (GIF, animated WebP, APNG) through ImageDecoder.
export async function animatedImageToClip(file, progress) {
  if (typeof ImageDecoder === 'undefined') throw new Error('This browser cannot read animated images. Use Chrome or Edge.');
  const type = file.type || 'image/gif';
  if (!(await ImageDecoder.isTypeSupported(type))) throw new Error('This browser cannot decode ' + type + '.');
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const count = track.frameCount;
    if (count > SEQUENCE_LIMIT) throw new Error('An animated image can have up to ' + SEQUENCE_LIMIT + ' frames.');
    if (count < 2) throw new Error('That image has a single frame. Use Choose image for stills.');
    const first = (await decoder.decode({ frameIndex: 0 })).image;
    const [w, h] = fitSize(first.displayWidth, first.displayHeight);
    first.close();
    async function* frames() {
      for (let i = 0; i < count; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        // GIFs with no delay play at about 10 fps in browsers.
        yield { image, duration: image.duration || 100000, close: () => image.close() };
      }
    }
    const out = await encode(frames(), w, h, 30, progress);
    return { ...out, file: new File([out.blob], file.name.replace(/\.[^.]+$/, '') + '.webm', { type: 'video/webm' }) };
  } finally {
    decoder.close();
  }
}

// Several still images in name order at a fixed frame rate.
export async function stillsToClip(files, fps, progress) {
  if (files.length < 2) throw new Error('Choose at least two images for a sequence.');
  if (files.length > SEQUENCE_LIMIT) throw new Error('A sequence can have up to ' + SEQUENCE_LIMIT + ' images.');
  const byName = new Map(files.map((f) => [f.name, f]));
  const ordered = naturalSort([...byName.keys()]).map((n) => byName.get(n));
  const first = await createImageBitmap(ordered[0]);
  const [w, h] = fitSize(first.width, first.height);
  first.close();
  async function* frames() {
    for (const f of ordered) {
      let image;
      try {
        image = await createImageBitmap(f);
      } catch {
        throw new Error(f.name + ' could not be read as an image.');
      }
      yield { image, duration: 1e6 / fps, close: () => image.close() };
    }
  }
  const out = await encode(frames(), w, h, fps, progress);
  const base = ordered[0].name.replace(/[_\-. ]?\d+\.[^.]+$/, '').replace(/\.[^.]+$/, '') || 'Sequence';
  return { ...out, file: new File([out.blob], base + ' sequence.webm', { type: 'video/webm' }) };
}

export async function filesToClip(files, fps, progress) {
  if (files.length === 1) return animatedImageToClip(files[0], progress);
  return stillsToClip(files, fps, progress);
}
