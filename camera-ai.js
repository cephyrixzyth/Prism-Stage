// Person detection for camera effects and body control. Runs MediaPipe on this
// computer (vendor/mediapipe) in a worker, with no network access and no
// uploads. The runtime (about 10 MB) loads only when a person effect or body
// control is used, and the model never runs on the thread that draws the show.

const WORKER = new URL('./camera-ai-worker.js', import.meta.url);
// A key for "this exact picture": the time of a video frame, or the image
// itself for a still (which never changes, so the model runs on it once).
// Canvases (animated clips) may change at any time, so they get -1: run at the rate limit.
const frameOf = (source) =>
  source.videoWidth
    ? source.currentTime
    : typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement
      ? 'img:' + (source.currentSrc || source.src)
      : -1;

// A small copy of a video frame: the models work at 256 × 256, so this keeps
// the copy, the transfer and the mask cheap.
function shrinker(max = 320) {
  let canvas = null;
  return (source) => {
    const sw = source.videoWidth || source.width,
      sh = source.videoHeight || source.height;
    if (!sw || !sh) return null;
    const scale = Math.min(1, max / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale)),
      h = Math.max(1, Math.round(sh * scale));
    canvas ||= document.createElement('canvas');
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.getContext('2d').drawImage(source, 0, 0, w, h);
    return canvas;
  };
}

// One worker running one model. send() skips frames while the last one is busy.
export function createModelRunner(kind, onResult, { workerUrl = WORKER } = {}) {
  let worker = null,
    state = 'idle',
    error = '',
    busy = false,
    id = 0,
    ms = 0;
  const shrink = shrinker(kind === 'pose' ? 256 : 320);
  function start() {
    if (worker || error) return;
    try {
      worker = new Worker(workerUrl, { type: 'module' });
    } catch (e) {
      error = 'Person detection needs a newer browser (' + e.message + ').';
      return;
    }
    state = 'loading';
    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'ready') state = 'ready';
      else if (msg.type === 'error') {
        busy = false;
        if (state !== 'ready') error = (kind === 'pose' ? 'Body tracking' : 'Person detection') + ' could not start: ' + msg.message;
      } else {
        busy = false;
        ms = msg.ms;
        onResult(msg);
      }
    };
    worker.onerror = (e) => {
      error = (kind === 'pose' ? 'Body tracking' : 'Person detection') + ' stopped: ' + (e.message || 'worker error');
      e.preventDefault?.();
    };
    worker.postMessage({ type: 'load', kind });
  }
  return {
    send(source, now) {
      start();
      if (state !== 'ready' || busy) return false;
      const small = shrink(source);
      if (!small) return false;
      busy = true;
      createImageBitmap(small)
        .then((bitmap) => {
          if (!worker) return bitmap.close();
          worker.postMessage({ type: 'frame', id: ++id, stamp: now, bitmap }, [bitmap]);
        })
        .catch(() => (busy = false));
      return true;
    },
    get status() {
      return error || (state === 'ready' ? 'ready' : 'loading');
    },
    get error() {
      return error;
    },
    get ms() {
      return ms;
    },
    dispose() {
      worker?.terminate();
      worker = null;
      state = 'idle';
      busy = false;
    },
  };
}

function maskCanvas() {
  let canvas = null,
    ctx = null,
    image = null,
    smooth = null;
  function write({ width: w, height: h, data }, ease) {
    if (!data || !w || !h) return;
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    let k = ease;
    if (canvas.width !== w || canvas.height !== h || !image) {
      canvas.width = w;
      canvas.height = h;
      image = ctx.createImageData(w, h);
      smooth = new Float32Array(w * h);
      image.data.fill(255);
      k = 0;
    }
    const px = image.data;
    for (let i = 0; i < data.length; i++) {
      const v = smooth[i] * k + data[i] * (1 - k);
      smooth[i] = v;
      px[i * 4 + 3] = v * 255;
    }
    ctx.putImageData(image, 0, 0);
  }
  return {
    write,
    get canvas() {
      return canvas;
    },
    dispose() {
      if (canvas) canvas.width = canvas.height = 1;
      canvas = ctx = image = smooth = null;
    },
  };
}

// Person mask for one camera or clip layer. Live drawing can reuse the most
// recent mask while the worker is still computing a newer one.
export function createPersonMask({ maxRate = 30 } = {}) {
  const mask = maskCanvas();
  let ease = 0.35,
    lastFrame = NaN,
    lastRun = -1e9;
  const runner = createModelRunner('segment', (msg) => {
    mask.write(msg, ease);
    // Draw again now the mask for this frame has arrived (also while paused).
    globalThis.dispatchEvent?.(new Event('prism-person-mask'));
  });
  return {
    // Returns the mask canvas, or null while the model loads or before the first mask.
    update(source, now = performance.now(), smoothing = 0.35) {
      ease = smoothing;
      if (!source) return mask.canvas;
      const frame = frameOf(source);
      const still = typeof frame === 'string';
      // A still image needs one mask (again once the model is ready); a video a new one per frame.
      const done = frame === lastFrame && (still ? Boolean(mask.canvas) : frame >= 0);
      if (!(done || now - lastRun < 1000 / maxRate - 1)) {
        if (runner.send(source, now)) {
          lastFrame = frame;
          lastRun = now;
        }
      }
      return mask.canvas;
    },
    get ready() {
      return runner.status === 'ready' && Boolean(mask.canvas);
    },
    get status() {
      const s = runner.status;
      return s === 'ready' && !mask.canvas ? 'loading' : s;
    },
    get error() {
      return runner.error;
    },
    dispose() {
      runner.dispose();
      mask.dispose();
    },
  };
}

// Offline renders have their own worker and smoothing history. Every decoded
// frame gets a matching result before drawing, including the first frame.
export function createOfflinePersonMask() {
  const mask = maskCanvas(),
    shrink = shrinker();
  let worker = null,
    pending = null,
    id = 0;
  const failed = (reason) => new Error('Person detection for the saved clip failed: ' + reason);
  function dispose(reason = new Error('The offline person mask was closed.')) {
    worker?.terminate();
    worker = null;
    pending?.finish(reason);
    mask.dispose();
  }
  function start() {
    const active = new Worker(WORKER, { type: 'module' });
    active.onmessage = ({ data }) => {
      if (worker !== active || !pending || data?.id !== pending.id) return;
      if (data.type === 'error') pending.finish(failed(data.message));
      else if (data.type === pending.type) pending.finish(null, data);
    };
    active.onerror = (event) => {
      event.preventDefault();
      if (worker === active) dispose(failed(event.message || 'worker error'));
    };
    active.onmessageerror = () => {
      if (worker === active) dispose(failed('the worker response could not be read'));
    };
    worker = active;
  }
  function request(message, type, signal, transfer = []) {
    return new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason);
      const finish = (error, result) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        pending = null;
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(() => finish(failed('the worker timed out')), 30000);
      pending = { id: message.id, type, finish };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        signal?.throwIfAborted();
        worker.postMessage(message, transfer);
      } catch (error) {
        finish(signal?.aborted ? signal.reason : failed(error.message));
      }
    });
  }
  return {
    async update(video, elapsed, smoothing, signal) {
      try {
        signal?.throwIfAborted();
        if (!worker) {
          try {
            start();
          } catch (error) {
            throw failed(error.message);
          }
          await request({ type: 'load', kind: 'segment' }, 'ready', signal);
        }
        signal?.throwIfAborted();
        const active = worker;
        const small = shrink(video);
        if (!small) throw failed('the decoded frame is unavailable');
        let bitmap;
        try {
          bitmap = await createImageBitmap(small);
        } catch (error) {
          throw failed(error.message);
        }
        try {
          signal?.throwIfAborted();
          if (!active || worker !== active) throw new Error('The offline person mask was closed.');
          const result = await request(
            { type: 'frame', id: ++id, stamp: elapsed * 1000, bitmap },
            'mask',
            signal,
            [bitmap],
          );
          signal?.throwIfAborted();
          if (!result.width || !result.height || result.data?.length !== result.width * result.height)
            throw failed('the worker returned no person mask');
          mask.write(result, smoothing);
          return mask.canvas;
        } finally {
          bitmap.close();
        }
      } catch (error) {
        dispose();
        throw error;
      }
    },
    dispose,
  };
}

// ── Person effects ─────────────────────────────────────────────────────────
export const EFFECTS = [
  ['none', 'None'],
  ['cutout', 'Cut out the person (hide the background)'],
  ['silhouette', 'Solid silhouette in the fill colour'],
  ['glow', 'Person with a glow in the outline colour'],
  ['outline', 'Outline only, in the outline colour'],
  ['trails', 'Person leaves fading trails'],
];

// Draws `source` with `mask` applied into `out` (a 2D canvas at most `limit` wide).
export function personEffect(out, source, mask, s, state = {}) {
  const sw = source.videoWidth || source.naturalWidth || source.width,
    sh = source.videoHeight || source.naturalHeight || source.height;
  if (!sw || !sh || !mask) return null;
  const scale = Math.min(1, 640 / sw);
  const w = Math.max(1, Math.round(sw * scale)),
    h = Math.max(1, Math.round(sh * scale));
  if (out.width !== w || out.height !== h) {
    out.width = w;
    out.height = h;
    state.trail = null;
  }
  const ctx = out.getContext('2d');
  const soft = (s.effectSoftness ?? 0.3) * Math.max(w, h) * 0.02;
  // Person only.
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.filter = 'none';
  ctx.drawImage(source, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.filter = soft > 0.25 ? 'blur(' + soft.toFixed(1) + 'px)' : 'none';
  ctx.drawImage(mask, 0, 0, w, h);
  ctx.restore();
  const effect = s.effect;
  if (effect === 'silhouette' || effect === 'outline') {
    ctx.save();
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = effect === 'silhouette' ? s.fill : s.stroke;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  if (effect === 'outline' || effect === 'glow') {
    const ring = state.ring || (state.ring = document.createElement('canvas'));
    ring.width = w;
    ring.height = h;
    const r = ring.getContext('2d');
    const width = Math.max(1.5, (s.strokeWidth || 0.018) * Math.max(w, h) * 0.6);
    // Grow the person shape by stamping it around a circle, colour it, then cut the person out.
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      r.drawImage(out, Math.cos(a) * width, Math.sin(a) * width);
    }
    r.globalCompositeOperation = 'source-in';
    r.fillStyle = s.stroke;
    r.fillRect(0, 0, w, h);
    r.globalCompositeOperation = 'destination-out';
    r.drawImage(out, 0, 0);
    if (effect === 'outline') {
      ctx.save();
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(ring, 0, 0);
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.filter = 'blur(' + (width * 1.5).toFixed(1) + 'px)';
      ctx.drawImage(ring, 0, 0);
      ctx.drawImage(ring, 0, 0);
      ctx.restore();
    }
  }
  if (effect === 'trails') {
    const trail = state.trail || (state.trail = document.createElement('canvas'));
    if (trail.width !== w || trail.height !== h) {
      trail.width = w;
      trail.height = h;
    }
    const t = trail.getContext('2d');
    t.save();
    t.globalCompositeOperation = 'destination-out';
    t.fillStyle = 'rgba(0,0,0,' + (0.04 + (1 - (s.effectSoftness ?? 0.3)) * 0.2).toFixed(3) + ')';
    t.fillRect(0, 0, w, h);
    t.globalCompositeOperation = 'source-over';
    t.globalAlpha = 0.5;
    t.drawImage(out, 0, 0);
    t.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(trail, 0, 0);
    ctx.restore();
  }
  return out;
}

// ── Body tracking ──────────────────────────────────────────────────────────
// Landmark indexes in the MediaPipe pose model.
const NOSE = 0,
  L_SHOULDER = 11,
  R_SHOULDER = 12,
  L_WRIST = 15,
  R_WRIST = 16,
  L_HIP = 23,
  R_HIP = 24;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Turns pose landmarks (normalized, y down) into 0–1 body measures. `mirror`
// (the camera faces the performer) makes stepping to your own right raise "position".
export function bodyMeasures(landmarks, previous = null, mirror = true) {
  if (!landmarks || landmarks.length < 25) return null;
  const p = (i) => landmarks[i];
  const seen = (i) => (p(i).visibility ?? 1) > 0.4;
  if (!seen(L_SHOULDER) || !seen(R_SHOULDER)) return null;
  const shoulderY = (p(L_SHOULDER).y + p(R_SHOULDER).y) / 2;
  const width = Math.max(0.05, Math.abs(p(L_SHOULDER).x - p(R_SHOULDER).x));
  // A raised hand reaches about 1.2 shoulder widths above the shoulders; a dropped one sits about 1.6 below.
  const height = (i) => (seen(i) ? clamp01((shoulderY - p(i).y) / (width * 2.8) + 0.57) : null);
  // The model's "left" is the person's own left hand, whichever way the camera faces.
  const left = height(L_WRIST),
    right = height(R_WRIST);
  const spread =
    seen(L_WRIST) && seen(R_WRIST) ? clamp01((Math.abs(p(L_WRIST).x - p(R_WRIST).x) / width - 0.5) / 3) : null;
  const hips = seen(L_HIP) && seen(R_HIP) ? (p(L_HIP).x + p(R_HIP).x) / 2 : (p(L_SHOULDER).x + p(R_SHOULDER).x) / 2;
  const position = mirror ? 1 - clamp01(hips) : clamp01(hips);
  let energy = 0;
  if (previous?.points) {
    let sum = 0;
    for (const i of [NOSE, L_WRIST, R_WRIST, L_SHOULDER, R_SHOULDER]) {
      const a = previous.points[i],
        b = p(i);
      if (a && b) sum += Math.hypot(a.x - b.x, a.y - b.y);
    }
    energy = clamp01((sum / width) * 1.5);
  }
  const handsUp = seen(L_WRIST) && seen(R_WRIST) && p(L_WRIST).y < p(NOSE).y && p(R_WRIST).y < p(NOSE).y;
  return { left, right, spread, position, energy, handsUp, points: landmarks.map((l) => ({ x: l.x, y: l.y })) };
}

export function createBodyTracker({ rate = 15 } = {}) {
  let last = -1e9,
    lastFrame = NaN,
    latest = null,
    fresh = null,
    mirror = true;
  const runner = createModelRunner('pose', (msg) => {
    const m = bodyMeasures(msg.landmarks, latest, mirror);
    latest = m;
    fresh = m || { lost: true };
  });
  return {
    // Starts a pose run on a new frame and returns the newest result once, else null.
    update(video, now = performance.now(), mirrored = true) {
      mirror = mirrored;
      if (video?.videoWidth && now - last >= 1000 / rate) {
        const frame = frameOf(video);
        if (frame !== lastFrame && runner.send(video, now)) {
          last = now;
          lastFrame = frame;
        }
      }
      const out = fresh;
      fresh = null;
      return out;
    },
    get status() {
      return runner.status;
    },
    get ms() {
      return runner.ms;
    },
    dispose() {
      runner.dispose();
    },
  };
}
