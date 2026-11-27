// SMPTE linear timecode (LTC) decoder for audio samples. LTC is biphase-mark
// coded: every bit starts with a transition, and a 1 has an extra one mid-bit.
// 80 bits per frame end with the sync word 0011 1111 1111 1101.

const SYNC = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];

function field(bits, start, count) {
  let v = 0;
  for (let i = 0; i < count; i++) v |= bits[start + i] << i;
  return v;
}

// Reads the timecode address from 80 bits (bit 0 first).
export function parseLtcFrame(bits) {
  const frames = field(bits, 0, 4) + 10 * field(bits, 8, 2);
  const seconds = field(bits, 16, 4) + 10 * field(bits, 24, 3);
  const minutes = field(bits, 32, 4) + 10 * field(bits, 40, 3);
  const hours = field(bits, 48, 4) + 10 * field(bits, 56, 2);
  if (frames > 29 || seconds > 59 || minutes > 59 || hours > 23) return null;
  return { hours, minutes, seconds, frames, drop: bits[10] === 1 };
}

// Builds the 80 bits for an address (used by tests and as documentation).
export function ltcBits({ hours, minutes, seconds, frames, drop = false }) {
  const bits = new Array(80).fill(0);
  const put = (start, count, v) => {
    for (let i = 0; i < count; i++) bits[start + i] = (v >> i) & 1;
  };
  put(0, 4, frames % 10);
  put(8, 2, Math.floor(frames / 10));
  bits[10] = drop ? 1 : 0;
  put(16, 4, seconds % 10);
  put(24, 3, Math.floor(seconds / 10));
  put(32, 4, minutes % 10);
  put(40, 3, Math.floor(minutes / 10));
  put(48, 4, hours % 10);
  put(56, 2, Math.floor(hours / 10));
  SYNC.forEach((b, i) => (bits[64 + i] = b));
  // Biphase polarity correction bit (27) keeps the frame's zero count even.
  const zeros = bits.filter((b) => b === 0).length;
  if (zeros % 2) bits[27] = 1;
  return bits;
}

export function createLtcDecoder(sampleRate) {
  let level = 1,
    since = 0,
    halfPending = false,
    firstHalf = 0,
    period = 0,
    bits = [],
    noise = 0.02,
    lastFrameAt = -1,
    sampleCount = 0;
  const frameTimes = [];
  function pushBit(b, out) {
    bits.push(b);
    if (bits.length > 160) bits.splice(0, bits.length - 160);
    const n = bits.length;
    if (n < 80) return;
    for (let i = 0; i < 16; i++) if (bits[n - 16 + i] !== SYNC[i]) return;
    const frame = parseLtcFrame(bits.slice(n - 80));
    bits = [];
    if (!frame) return;
    // Frame rate from the bit period: 80 bits per frame.
    const fps = sampleRate / (period * 80);
    frameTimes.push(sampleCount);
    if (frameTimes.length > 8) frameTimes.shift();
    lastFrameAt = sampleCount;
    out.push({ ...frame, fps, at: sampleCount / sampleRate });
  }
  function transition(out) {
    const interval = since;
    since = 0;
    if (!period) {
      // Learn the bit period from the first long-looking interval.
      period = interval;
      return;
    }
    const half = interval < period * 0.75;
    if (half) {
      if (halfPending) {
        halfPending = false;
        period = period * 0.9 + (firstHalf + interval) * 0.1;
        pushBit(1, out);
      } else {
        halfPending = true;
        firstHalf = interval;
      }
    } else {
      if (halfPending) {
        // Lost alignment: a lone half interval before a full one.
        halfPending = false;
      }
      if (interval > period * 1.6) {
        // Much longer than a bit: re-learn (signal gap or rate change).
        period = interval;
        bits = [];
        return;
      }
      period = period * 0.9 + interval * 0.1;
      pushBit(0, out);
    }
  }
  return {
    // Feeds mono samples; returns any frames completed in them.
    push(samples) {
      const out = [];
      let peak = 0;
      for (let i = 0; i < samples.length; i++) {
        const x = samples[i];
        if (Math.abs(x) > peak) peak = Math.abs(x);
        since++;
        sampleCount++;
        // Hysteresis around zero rejects noise between transitions.
        if (level > 0 ? x < -noise : x > noise) {
          level = -level;
          transition(out);
        }
      }
      noise = Math.max(0.005, Math.min(0.2, noise * 0.9 + peak * 0.25 * 0.1));
      return out;
    },
    get locked() {
      return lastFrameAt >= 0 && sampleCount - lastFrameAt < sampleRate * 0.25;
    },
  };
}

// Synthesises LTC audio for consecutive frames (tests and self-check).
export function encodeLtc(start, count, fps, sampleRate) {
  const samples = [];
  let level = 0.5,
    acc = 0;
  const bitLen = sampleRate / (fps * 80);
  let { hours, minutes, seconds, frames } = start;
  for (let f = 0; f < count; f++) {
    for (const b of ltcBits({ hours, minutes, seconds, frames, drop: start.drop })) {
      level = -level;
      const end = acc + bitLen;
      const mid = acc + bitLen / 2;
      while (samples.length < mid) samples.push(level);
      if (b) level = -level;
      while (samples.length < end) samples.push(level);
      acc = end;
    }
    frames++;
    if (frames >= Math.round(fps)) {
      frames = 0;
      seconds++;
      if (seconds > 59) {
        seconds = 0;
        minutes++;
      }
    }
  }
  return Float32Array.from(samples);
}
