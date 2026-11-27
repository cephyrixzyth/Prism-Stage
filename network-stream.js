export const RESOLUTIONS = Object.freeze({
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '2160p': [3840, 2160],
});
export const FRAME_RATES = [24, 30, 60];
export const DELAYS = [0, 120, 250, 400];
export const PROFILES = [
  ['Studio HD', '1080p', 30, 0],
  ['Rehearsal', '720p', 24, 3],
  ['HD motion', '1080p', 60, 12],
  ['UHD 4K', '2160p', 30, 25],
  ['UHD 4K motion', '2160p', 60, 45],
];
export const defaultNetworkSettings = () => ({ resolution: '1080p', fps: 30, bitrate: 0, delay: 0 });
export function validateNetworkSettings(value = defaultNetworkSettings()) {
  if (
    !value ||
    typeof value.resolution !== 'string' ||
    !Object.hasOwn(RESOLUTIONS, value.resolution) ||
    !FRAME_RATES.includes(value.fps) ||
    !Number.isFinite(value.bitrate) ||
    value.bitrate < 0 ||
    value.bitrate > 100 ||
    (value.bitrate > 0 && value.bitrate < 0.25) ||
    !DELAYS.includes(value.delay)
  )
    throw new Error('Choose a supported picture size, frame rate, bitrate and presentation delay.');
  const { resolution, fps, bitrate, delay } = value;
  return { resolution, fps, bitrate, delay };
}
export function captureSize(width, height, resolution) {
  const [maxW, maxH] = RESOLUTIONS[resolution];
  if (width < 2 || height < 2) throw new Error('The master must be at least two pixels on each axis.');
  const scale = Math.min(1, maxW / width, maxH / height);
  return [
    Math.max(2, 2 * Math.floor((width * scale) / 2)),
    Math.max(2, 2 * Math.floor((height * scale) / 2)),
  ];
}
export function describeSettings(s) {
  return (
    (s.resolution === '2160p' ? 'UHD 4K' : s.resolution) +
    ' / ' +
    s.fps +
    ' fps / ' +
    (s.bitrate ? s.bitrate + ' Mbps' : 'auto bitrate') +
    ' / ' +
    (s.delay ? s.delay + ' ms target' : 'immediate')
  );
}
export async function configureSender(sender, settings) {
  const params = sender.getParameters();
  if (!params.encodings?.length)
    throw new Error('This browser has not negotiated a video encoding yet.');
  for (const encoding of params.encodings) {
    if (settings.bitrate) encoding.maxBitrate = Math.round(settings.bitrate * 1000000);
    else delete encoding.maxBitrate;
    encoding.maxFramerate = settings.fps;
  }
  await sender.setParameters(params);
}
// Each source is retained until the last sender using that size and cadence releases it.
export function sourcePool(getFrame) {
  const sources = new Map();
  function paint(source) {
    const frame = getFrame();
    if (!frame?.width || !frame.height) return;
    const [w, h] = captureSize(frame.width, frame.height, source.resolution);
    if (source.canvas.width !== w || source.canvas.height !== h) {
      source.canvas.width = w;
      source.canvas.height = h;
    }
    source.ctx.drawImage(frame, 0, 0, w, h);
  }
  return {
    acquire(settings) {
      const key = settings.resolution + '/' + settings.fps;
      let source = sources.get(key);
      if (!source) {
        const canvas = document.createElement('canvas');
        source = {
          key,
          canvas,
          ctx: canvas.getContext('2d', { alpha: false }),
          resolution: settings.resolution,
          fps: settings.fps,
          refs: 0,
          next: 0,
        };
        if (!getFrame()?.width) throw new Error('Wait for a master frame before pairing.');
        paint(source);
        source.stream = canvas.captureStream(settings.fps);
        source.track = source.stream.getVideoTracks()[0];
        // Visuals are moving pictures: under bandwidth pressure keep the frame rate.
        source.track.contentHint = 'motion';
        sources.set(key, source);
      }
      source.refs++;
      return source;
    },
    tick(now) {
      for (const source of sources.values()) {
        if (now < source.next - 0.5) continue;
        const step = 1000 / source.fps;
        source.next = source.next && now - source.next < step ? source.next + step : now + step;
        paint(source);
      }
    },
    release(source) {
      if (!source || --source.refs) return;
      sources.delete(source.key);
      source.stream.getTracks().forEach((t) => t.stop());
      source.canvas.width = 1;
    },
  };
}
export function createClock() {
  let samples = [];
  return {
    observe(t0, t1, t2, t3) {
      if (![t0, t1, t2, t3].every(Number.isFinite) || t3 < t0 || t2 < t1) return false;
      const rtt = t3 - t0 - (t2 - t1);
      if (rtt < -0.01 || rtt > 750) return false;
      samples.push({ time: t3, rtt: Math.max(0, rtt), offset: (t1 - t0 + (t2 - t3)) / 2 });
      samples = samples.slice(-12);
      return true;
    },
    best(now) {
      return samples
        .filter((s) => now >= s.time && now - s.time < 10000)
        .reduce((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
    },
  };
}
// Advance receivers on the same stage-clock cadence. The browser estimate of
// source capture time is local to each receiver; offset maps it to stage time.
export function presentationSlot(localCapture, offset, fps, delay) {
  const period = 1000 / fps;
  return Math.ceil((localCapture + offset + delay) / period - 1e-9) * period;
}
export function decodedRate(previous, report) {
  if (
    !previous ||
    !report ||
    report.timestamp <= previous.timestamp ||
    report.framesDecoded < previous.framesDecoded
  )
    return null;
  return (
    ((report.framesDecoded - previous.framesDecoded) * 1000) / (report.timestamp - previous.timestamp)
  );
}
export function receiverReport(data) {
  const between = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (
    !data ||
    !Number.isInteger(data.width) ||
    !Number.isInteger(data.height) ||
    !between(data.width, 0, 16384) ||
    !between(data.height, 0, 16384) ||
    !(data.fps === null || between(data.fps, 0, 240)) ||
    !(data.presentedFps == null || between(data.presentedFps, 0, 240)) ||
    !(data.rtt === null || between(data.rtt, 0, 1000)) ||
    !['immediate', 'locking', 'capture', 'arrival', 'unsupported'].includes(data.mode) ||
    !(data.late === null || between(data.late, 0, 5000))
  )
    return null;
  const { width, height, fps, rtt, mode, late } = data;
  return {
    width,
    height,
    fps,
    rtt,
    mode,
    late,
    ...(data.presentedFps == null ? {} : { presentedFps: data.presentedFps }),
  };
}
export function describeReport(d) {
  const raster =
    d.width && d.height ? d.width + ' × ' + d.height + ' decoded' : 'Waiting for decoded video';
  const rate = d.fps === null ? 'measuring rate' : d.fps.toFixed(1) + ' decoded fps';
  const modes = {
    immediate: 'immediate',
    locking: 'acquiring stage clock',
    capture: 'capture-timed playout',
    arrival: 'arrival-timed playout',
    unsupported: 'immediate · timed playout unavailable',
  };
  return [
    raster,
    rate,
    d.presentedFps == null ? '' : d.presentedFps.toFixed(1) + ' presented fps',
    modes[d.mode],
    d.rtt === null ? '' : Math.round(d.rtt) + ' ms clock RTT',
    d.late === null ? '' : Math.round(d.late) + ' ms past target',
  ]
    .filter(Boolean)
    .join(' · ');
}
