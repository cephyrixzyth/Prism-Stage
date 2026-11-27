// Minimal WebM (Matroska) muxer for encoded VP8/VP9 video and Opus audio from
// WebCodecs. Everything is held in memory and written once, with cues so the
// file seeks properly in players and editors.

const enc = new TextEncoder();

function idBytes(id) {
  const out = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 255);
  return out;
}
// Element data size as an EBML variable-length integer.
export function vint(size) {
  for (let len = 1; len <= 8; len++) {
    if (size < 2 ** (7 * len) - 1) {
      const out = new Array(len);
      let v = size;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v % 256;
        v = Math.floor(v / 256);
      }
      out[0] |= 1 << (8 - len);
      return out;
    }
  }
  throw new Error('Element too large.');
}
function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}
const bytes = (x) => (x instanceof Uint8Array ? x : Uint8Array.from(x));
export function element(id, body) {
  const data = Array.isArray(body) ? concat(body.map(bytes)) : bytes(body);
  return concat([Uint8Array.from(idBytes(id)), Uint8Array.from(vint(data.length)), data]);
}
function uint(id, value) {
  const out = [];
  let v = value;
  do {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  } while (v > 0);
  return element(id, Uint8Array.from(out));
}
function float(id, value) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, value);
  return element(id, b);
}
const str = (id, s) => element(id, enc.encode(s));

export function opusHead(channels, sampleRate, preSkip = 312) {
  const b = new Uint8Array(19);
  b.set(enc.encode('OpusHead'));
  const v = new DataView(b.buffer);
  v.setUint8(8, 1);
  v.setUint8(9, channels);
  v.setUint16(10, preSkip, true);
  v.setUint32(12, sampleRate, true);
  v.setInt16(16, 0, true);
  v.setUint8(18, 0);
  return b;
}

// video: { codec: 'V_VP9' | 'V_VP8', width, height }
// audio (optional): { channels, sampleRate, codecPrivate }
export function createWebmMuxer({ video, audio = null }) {
  const blocks = [];
  return {
    // timestamp in microseconds; key for video keyframes.
    addVideo(data, timestamp, key) {
      blocks.push({ track: 1, data: bytes(data), time: timestamp / 1000, key });
    },
    addAudio(data, timestamp) {
      if (audio) blocks.push({ track: 2, data: bytes(data), time: timestamp / 1000, key: true });
    },
    finish(durationMs) {
      blocks.sort((a, b) => a.time - b.time || a.track - b.track);
      const header = element(0x1a45dfa3, [
        uint(0x4286, 1),
        uint(0x42f7, 1),
        uint(0x42f2, 4),
        uint(0x42f3, 8),
        str(0x4282, 'webm'),
        uint(0x4287, 4),
        uint(0x4285, 2),
      ]);
      const info = element(0x1549a966, [
        uint(0x2ad7b1, 1000000),
        str(0x4d80, 'Prism Stage'),
        str(0x5741, 'Prism Stage'),
        float(0x4489, durationMs),
      ]);
      const tracks = [
        element(0xae, [
          uint(0xd7, 1),
          uint(0x73c5, 1),
          uint(0x83, 1),
          str(0x86, video.codec),
          element(0xe0, [uint(0xb0, video.width), uint(0xba, video.height)]),
        ]),
      ];
      if (audio)
        tracks.push(
          element(0xae, [
            uint(0xd7, 2),
            uint(0x73c5, 2),
            uint(0x83, 2),
            str(0x86, 'A_OPUS'),
            element(0x63a2, audio.codecPrivate || opusHead(audio.channels, audio.sampleRate)),
            uint(0x56bb, 80000000),
            element(0xe1, [float(0xb5, audio.sampleRate), uint(0x9f, audio.channels)]),
          ]),
        );
      const trackEl = element(0x1654ae6b, tracks);
      // Clusters start at each video keyframe, or every 30 s so the 16-bit
      // relative block times never overflow.
      const clusters = [];
      let current = null;
      for (const b of blocks) {
        const t = Math.round(b.time);
        if (!current || (b.track === 1 && b.key && t !== current.start) || t - current.start > 30000) {
          current = { start: t, parts: [uint(0xe7, t)], key: b.track === 1 && b.key };
          clusters.push(current);
        }
        const rel = t - current.start;
        const head = new Uint8Array(4);
        head[0] = 0x80 | b.track;
        new DataView(head.buffer).setInt16(1, rel);
        head[3] = b.key ? 0x80 : 0;
        current.parts.push(element(0xa3, [head, b.data]));
      }
      const clusterEls = clusters.map((c) => element(0x1f43b675, c.parts));
      // Cue positions are relative to the start of the Segment's data.
      let offset = info.length + trackEl.length;
      const points = [];
      clusters.forEach((c, i) => {
        if (c.key)
          points.push(
            element(0xbb, [uint(0xb3, c.start), element(0xb7, [uint(0xf7, 1), uint(0xf1, offset)])]),
          );
        offset += clusterEls[i].length;
      });
      const cues = points.length ? [element(0x1c53bb6b, points)] : [];
      const segment = element(0x18538067, [info, trackEl, ...clusterEls, ...cues]);
      return new Blob([header, segment], { type: 'video/webm' });
    },
  };
}
