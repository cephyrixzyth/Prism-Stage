// Automatic tempo: follows the audio input's low-end and level energy, finds
// onsets, and estimates the beat period by autocorrelation over the last few
// seconds. Pure logic: feed it samples, read back { bpm, confidence, beatAt }.
const STEP = 0.01; // seconds per bucket
const HISTORY = 8; // seconds analysed

export function createTempoDetector({ min = 70, max = 180 } = {}) {
  const size = Math.round(HISTORY / STEP);
  const onset = new Float32Array(size);
  let head = 0, // index of the bucket for time `last`
    last = null,
    prevEnergy = 0,
    filled = 0,
    result = { bpm: null, confidence: 0, beatAt: null };
  const at = (k) => onset[(head - k + size * 2) % size]; // k buckets ago
  function push(seconds, sample) {
    const energy = 0.7 * (sample.bass || 0) + 0.3 * (sample.level || 0);
    const flux = Math.max(0, energy - prevEnergy);
    prevEnergy = energy;
    if (last === null) {
      last = seconds;
      return;
    }
    let steps = Math.round((seconds - last) / STEP);
    if (steps <= 0) {
      onset[head] = Math.max(onset[head], flux);
      return;
    }
    if (steps > size) steps = size;
    for (let i = 0; i < steps; i++) {
      head = (head + 1) % size;
      onset[head] = i === steps - 1 ? flux : 0;
    }
    filled = Math.min(size, filled + steps);
    last += steps * STEP;
  }
  function estimate() {
    if (filled < size * 0.5) return (result = { bpm: null, confidence: 0, beatAt: null });
    const n = filled;
    let mean = 0;
    for (let k = 0; k < n; k++) mean += at(k);
    mean /= n;
    let energy = 0;
    for (let k = 0; k < n; k++) energy += (at(k) - mean) ** 2;
    if (energy <= 1e-9) return (result = { bpm: null, confidence: 0, beatAt: null });
    const lo = Math.floor(60 / max / STEP),
      hi = Math.ceil(60 / min / STEP);
    const scores = [];
    let best = -1,
      bestScore = -Infinity;
    for (let lag = lo; lag <= hi; lag++) {
      let sum = 0;
      for (let k = 0; k + lag < n; k++) sum += (at(k) - mean) * (at(k + lag) - mean);
      // Favour tempi near 120 BPM so half/double-time guesses lose ties.
      const bpm = 60 / (lag * STEP);
      const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
      const score = (sum / energy) * prior;
      scores.push(score);
      if (score > bestScore) {
        bestScore = score;
        best = lag;
      }
    }
    // Parabolic interpolation around the peak for sub-bucket precision.
    const i = best - lo;
    let lag = best;
    if (i > 0 && i < scores.length - 1) {
      const a = scores[i - 1],
        b = scores[i],
        c = scores[i + 1];
      const d = a - 2 * b + c;
      if (d < 0) lag = best + (0.5 * (a - c)) / d;
    }
    // Refine on later multiples of the period, where one bucket is a smaller
    // share of the lag, and average the estimates.
    const corr = (L) => {
      let sum = 0;
      for (let k = 0; k + L < n; k++) sum += (at(k) - mean) * (at(k + L) - mean);
      return sum;
    };
    let periods = [lag];
    for (const m of [2, 3, 4]) {
      const centre = Math.round(lag * m);
      if (centre + 2 >= n * 0.6) break;
      let peak = centre,
        peakScore = -Infinity;
      for (let L = centre - 2; L <= centre + 2; L++) {
        const v = corr(L);
        if (v > peakScore) {
          peakScore = v;
          peak = L;
        }
      }
      const a = corr(peak - 1),
        c = corr(peak + 1),
        d = a - 2 * peakScore + c;
      const refined = d < 0 ? peak + (0.5 * (a - c)) / d : peak;
      periods.push(refined / m);
    }
    lag = periods.reduce((x, y) => x + y, 0) / periods.length;
    const bpm = 60 / (lag * STEP);
    // Phase: the offset within one period where onsets line up best.
    const period = Math.round(lag);
    let phase = 0,
      phaseScore = -Infinity;
    for (let p = 0; p < period; p++) {
      let sum = 0;
      for (let k = p; k < n; k += period) sum += at(k);
      if (sum > phaseScore) {
        phaseScore = sum;
        phase = p;
      }
    }
    const confidence = Math.max(0, Math.min(1, bestScore * 2));
    return (result = { bpm: Math.round(bpm * 10) / 10, confidence, beatAt: last - phase * STEP });
  }
  return {
    push,
    estimate,
    get result() {
      return result;
    },
    reset() {
      onset.fill(0);
      head = filled = 0;
      last = null;
      prevEnergy = 0;
      result = { bpm: null, confidence: 0, beatAt: null };
    },
  };
}
