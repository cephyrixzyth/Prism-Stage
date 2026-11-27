// Frame-accurate audio analysis of a decoded file, for offline renders. It
// mirrors what the live AnalyserNode path in audio.js reports (byte spectrum,
// byte waveform, bass/mid/treble/level, hit and presence) so a scene reacts to
// a song the same way whether it plays live or renders frame by frame.
import { bandRanges, crossovers, createOnsetDetector } from './audio-analysis.js';

const MIN_DB = -100,
  MAX_DB = -30;

// In-place iterative radix-2 FFT on separate real and imaginary arrays.
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len,
      wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci,
          ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

// Mono mix of an AudioBuffer-like object ({ numberOfChannels, getChannelData }).
export function mixDown(buffer) {
  const n = buffer.numberOfChannels,
    first = buffer.getChannelData(0);
  if (n === 1) return first;
  const out = new Float32Array(first.length);
  for (let c = 0; c < n; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i] / n;
  }
  return out;
}

export function createOfflineAnalyser(samples, sampleRate, options = {}) {
  const fftSize = options.fftSize || 1024,
    smoothing = options.smoothing ?? 0.68,
    edges = options.edges || [250, 2500, 12000],
    sensitivity = options.hitSensitivity || 1.5;
  const half = fftSize / 2;
  const window = new Float32Array(fftSize);
  // Blackman window, as the Web Audio AnalyserNode uses.
  for (let i = 0; i < fftSize; i++) {
    const x = i / fftSize;
    window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
  }
  const re = new Float32Array(fftSize),
    im = new Float32Array(fftSize),
    smoothed = new Float32Array(half);
  const spectrum = new Uint8Array(half),
    waveform = new Uint8Array(fftSize);
  const ranges = bandRanges(crossovers(...edges, sampleRate / 2), fftSize, sampleRate);
  const onset = createOnsetDetector();
  const signal = { bass: 0, mid: 0, treble: 0, level: 0, hit: 0, presence: 0, spectrum, waveform, sampleRate };
  const avg = ([start, end]) => {
    let sum = 0;
    for (let i = start; i < end; i++) sum += spectrum[i];
    return sum / ((end - start) * 255);
  };
  // Call once per rendered frame with increasing times, as the live path does.
  return function sample(t) {
    const end = Math.round(t * sampleRate),
      start = end - fftSize;
    for (let i = 0; i < fftSize; i++) {
      const k = start + i;
      const x = k >= 0 && k < samples.length ? samples[k] : 0;
      waveform[i] = Math.max(0, Math.min(255, Math.round(128 + x * 128)));
      re[i] = x * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let i = 0; i < half; i++) {
      const mag = Math.hypot(re[i], im[i]) / fftSize;
      smoothed[i] = smoothing * smoothed[i] + (1 - smoothing) * mag;
      const db = smoothed[i] > 0 ? 20 * Math.log10(smoothed[i]) : -Infinity;
      spectrum[i] = Math.max(0, Math.min(255, Math.floor((255 / (MAX_DB - MIN_DB)) * (db - MIN_DB))));
    }
    signal.bass = avg(ranges.bass);
    signal.mid = avg(ranges.mid);
    signal.treble = avg(ranges.treble);
    let squares = 0;
    for (const x of waveform) squares += ((x - 128) / 128) ** 2;
    signal.level = Math.min(1, 2 * Math.sqrt(squares / waveform.length));
    const o = onset(Math.max(signal.bass, signal.level), t, { sensitivity });
    signal.hit = o.hit;
    signal.presence = o.presence;
    return signal;
  };
}
