import { clamp, withMotion } from './lab-form.js';
import { mediaTargets, validateMedia, videoTime } from './media-model.js';
import { prepareImage, prepareClip, onClipStored, openClip, seekVideo } from './media-assets.js';
import { keepCamera } from './media-camera.js';
import { requestFrame } from './frame-request.js';
import { createOfflinePersonMask, createPersonMask, personEffect } from './camera-ai.js';

export async function prepareMedia(raw) {
  const s = validateMedia(raw);
  if (s.source === 'image' && s.image) return { image: await prepareImage(s.image) };
  if (s.source === 'video' && s.clip) {
    try {
      return { clip: await prepareClip(s.clip) };
    } catch (error) {
      return { clip: null, error: error.message };
    }
  }
  return {};
}
function keyAlpha(ctx, w, h, s) {
  const image = ctx.getImageData(0, 0, w, h),
    pixels = image.data;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(s.keyColor.slice(i, i + 2), 16));
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * b,
    cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  const cut = s.keyTolerance * 255,
    soft = s.keySoftness * 255,
    outer = cut + soft;
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    const a = -0.168736 * r - 0.331264 * g + 0.5 * b - cb,
      d = 0.5 * r - 0.418688 * g - 0.081312 * b - cr,
      d2 = a * a + d * d;
    if (d2 <= cut * cut) pixels[i + 3] = 0;
    else if (soft > 0 && d2 < outer * outer) {
      const edge = (Math.sqrt(d2) - cut) / soft;
      pixels[i + 3] *= edge * edge * (3 - 2 * edge);
    }
  }
  ctx.putImageData(image, 0, 0);
}
function paint(ctx, w, h, s, source, t) {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = s.opacity;
  ctx.translate(w / 2, h / 2);
  ctx.rotate(((s.turn + t * s.spin) * Math.PI) / 180);
  ctx.scale(s.mirror ? -s.zoom : s.zoom, s.zoom);
  if (s.source === 'sprite') {
    const unit = Math.min(w, h);
    ctx.scale(unit, unit);
    ctx.beginPath();
    for (let i = 0; i < s.points.length; i++) {
      const [x, y] = s.points[i];
      if (i) ctx.lineTo(x - 0.5, y - 0.5);
      else ctx.moveTo(x - 0.5, y - 0.5);
    }
    ctx.closePath();
    ctx.fillStyle = s.fill;
    ctx.fill();
    if (s.strokeWidth) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.strokeWidth;
      ctx.stroke();
    }
  } else if (s.source === 'text') {
    const lines = s.text.split('\n'),
      size = Math.min(h * 0.45, (h * 0.9) / lines.length);
    ctx.font = s.fontWeight + ' ' + size + 'px ' + s.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const widest = Math.max(1, ...lines.map((line) => ctx.measureText(line).width)),
      factor = Math.min(1, (w * 0.94) / widest);
    ctx.scale(factor, factor);
    ctx.fillStyle = s.fill;
    ctx.strokeStyle = s.stroke;
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * s.strokeWidth;
    lines.forEach((line, i) => {
      const y = (i - (lines.length - 1) / 2) * size * 1.06;
      if (s.strokeWidth) ctx.strokeText(line, 0, y);
      ctx.fillText(line, 0, y);
    });
  } else if (source) {
    const sw = source.videoWidth || source.naturalWidth || source.width,
      sh = source.videoHeight || source.naturalHeight || source.height;
    if (sw && sh) {
      const ratio = s.fit === 'cover' ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
      const dw = s.fit === 'stretch' ? w : sw * ratio,
        dh = s.fit === 'stretch' ? h : sh * ratio;
      ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    }
  }
  ctx.restore();
}
export function createMediaPlayer(canvas, raw, initial, { offline = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const scratch = document.createElement('canvas'),
    keyCtx = scratch.getContext('2d', { alpha: true, willReadFrequently: true });
  let s = validateMedia(raw),
    disposed = false,
    generation = 0,
    prepared = {},
    clip = null,
    live = null,
    releaseCamera = null,
    error = '',
    liveSeeking = false,
    settledTarget = NaN;
  let loading = Promise.resolve(),
    lastTime = 0,
    person = null,
    offlinePerson = null,
    preparingFrame = false;
  const personOut = document.createElement('canvas'),
    personState = {},
    offlinePersonState = {};
  const id = (o) =>
    o.source === 'image' ? o.image?.data : o.source === 'video' ? o.clip?.hash : o.source;
  function detach() {
    offlinePerson?.dispose();
    offlinePerson = null;
    offlinePersonState.trail = null;
    clip?.dispose();
    clip = null;
    liveSeeking = false;
    settledTarget = NaN;
    if (live) {
      live.pause();
      live.srcObject = null;
      live = null;
    }
    releaseCamera?.();
    releaseCamera = null;
    prepared = {};
  }
  async function attach(given) {
    const rev = ++generation;
    detach();
    error = '';
    if (s.source === 'camera') {
      if (offline) return;
      live = document.createElement('video');
      live.muted = true;
      live.playsInline = true;
      const camera = live;
      camera.addEventListener('loadeddata', () => {
        if (!disposed && live === camera) requestFrame();
      });
      releaseCamera = keepCamera((stream) => {
        if (!live) return;
        live.srcObject = stream;
        if (stream) live.play().catch(() => {});
      });
      return;
    }
    try {
      const result = given || (await prepareMedia(s));
      if (disposed || rev !== generation) return;
      prepared = result;
      if (result.clip) {
        clip = openClip(result.clip.blob);
        await clip.ready;
      }
      if (s.source === 'video' && s.clip && !result.clip)
        error = result.error || 'Relink ' + s.clip.name + ' in the media editor on this computer.';
    } catch (e) {
      if (!disposed && rev === generation) {
        error = e.message;
      }
    }
    // The loaded image, poster or decoded clip replaces whatever the last paused frame drew.
    if (!offline && !disposed && rev === generation) requestFrame();
  }
  loading = attach(initial);
  const maskArrived = () => {
    if (person && !disposed) requestFrame();
  };
  if (!offline) globalThis.addEventListener?.('prism-person-mask', maskArrived);
  const unsubscribe = offline ? null : onClipStored((e) => {
    if (s.source === 'video' && s.clip?.hash === e.detail) loading = attach();
  });
  function liveSource(p, time) {
    let source = null;
    if (p.source === 'image') source = prepared.image;
    if (p.source === 'video') {
      source = clip?.video.readyState >= 2 ? clip.video : prepared.clip?.poster;
      if (clip?.video.readyState >= 2 && !liveSeeking && !clip.video.seeking) {
        const target = videoTime(p, time),
          video = clip.video;
        // A browser may land a seek a few milliseconds off, or fail it; settledTarget stops
        // the redraw that follows from seeking the same target again in a loop.
        if (
          Math.abs(video.currentTime - target) > 0.018 &&
          !(Math.abs(settledTarget - target) < 0.001)
        ) {
          const rev = generation;
          liveSeeking = true;
          seekVideo(video, target)
            .catch((e) => {
              if (rev === generation) error = e.message;
            })
            .finally(() => {
              if (rev !== generation || disposed) return;
              liveSeeking = false;
              settledTarget = target;
              // The frame drawn while seeking was stale; draw again now the target frame is decoded.
              requestFrame();
            });
        }
      }
    }
    if (p.source === 'camera' && live?.srcObject && live.readyState >= 2) source = live;
    if (p.effect !== 'none' && (p.source === 'camera' || p.source === 'video')) {
      // Person effects: nothing is drawn until the person mask is ready, so the
      // background never flashes up while the model loads.
      person ||= createPersonMask();
      const video = source instanceof HTMLVideoElement ? source : null;
      const mask = video ? person.update(video, performance.now(), 0.2 + p.effectSoftness * 0.5) : null;
      source = mask ? personEffect(personOut, video, mask, p, personState) : null;
      // Keep drawing while the model loads, then on every new camera frame.
      if (!mask && !person.error) requestFrame();
    } else if (person) {
      person.dispose();
      person = null;
    }
    return source;
  }
  function draw(time, animated, preparedFrame) {
    if (preparedFrame && (preparedFrame.generation !== generation || preparedFrame.settings !== s))
      throw new Error('The media layer changed during offline rendering.');
    const p = preparedFrame?.motion ?? withMotion(s, mediaTargets, animated);
    let source = preparedFrame ? preparedFrame.source : liveSource(p, time);
    if (preparedFrame?.mask)
      source = personEffect(personOut, source, preparedFrame.mask, p, offlinePersonState);
    const w = canvas.width,
      h = canvas.height;
    if (!p.chroma) {
      paint(ctx, w, h, p, source, time);
      return;
    }
    const q = Math.min(1, Math.sqrt(460800 / (w * h))),
      sw = Math.max(1, Math.round(w * q)),
      sh = Math.max(1, Math.round(h * q));
    if (scratch.width !== sw || scratch.height !== sh) {
      scratch.width = sw;
      scratch.height = sh;
    }
    paint(keyCtx, sw, sh, p, source, time);
    keyAlpha(keyCtx, sw, sh, p);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(scratch, 0, 0, w, h);
  }
  async function seekOffline(time, animated, { elapsed = time, signal } = {}) {
    if (preparingFrame) throw new Error('This media layer is already preparing an offline frame.');
    const rev = generation, settings = s;
    const checkCurrent = () => {
      signal?.throwIfAborted();
      if (disposed) throw new Error('The media player was closed.');
      if (rev !== generation || settings !== s)
        throw new Error('The media layer changed during offline rendering.');
    };
    preparingFrame = true;
    try {
      checkCurrent();
      await loading;
      checkCurrent();
      const motion = withMotion(settings, mediaTargets, animated);
      let source = null, mask = null;
      if (motion.source === 'camera')
        throw new Error(
          'Live cameras need a live output. Disable this layer or choose a saved clip for offline rendering.',
        );
      if (motion.source === 'video') {
        if (!clip || clip.video.readyState < 2)
          throw new Error(error || 'Choose or relink the video clip before exporting offline frames.');
        source = clip.video;
        await seekVideo(source, videoTime(motion, time), signal);
        checkCurrent();
        if (motion.effect !== 'none') {
          offlinePerson ||= createOfflinePersonMask();
          mask = await offlinePerson.update(source, elapsed, 0.2 + motion.effectSoftness * 0.5, signal);
          checkCurrent();
        }
      }
      if (motion.source === 'image') {
        source = prepared.image;
        if (!source) throw new Error(error || 'Choose a local image before exporting offline frames.');
      }
      return { generation: rev, settings, motion, source, mask };
    } finally {
      preparingFrame = false;
    }
  }
  return {
    setSettings(next, given) {
      const prev = s;
      s = validateMedia(next);
      if (prev.source !== s.source || id(prev) !== id(s) || prev.mediaRevision !== s.mediaRevision)
        loading = attach(given);
    },
    render(time = 0, controls = {}, audio = {}, animated, { offlineFrame } = {}) {
      lastTime = time;
      if (!disposed) draw(time, animated, offlineFrame);
    },
    seekOffline,
    async renderOffline(time, controls, audio, animated, frameOptions) {
      const frame = await seekOffline(time, animated, frameOptions);
      frameOptions?.signal?.throwIfAborted();
      draw(time, animated, frame);
    },
    getTelemetry() {
      return {
        source: s.source,
        error: error || person?.error || '',
        person: person ? person.status : null,
        clipTime: s.source === 'video' ? videoTime(s, lastTime) : null,
      };
    },
    dispose() {
      disposed = true;
      generation++;
      unsubscribe?.();
      detach();
      globalThis.removeEventListener?.('prism-person-mask', maskArrived);
      person?.dispose();
      person = null;
      personOut.width = personOut.height = 1;
      scratch.width = 1;
      scratch.height = 1;
    },
  };
}
