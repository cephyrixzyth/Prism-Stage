import { presentationSlot } from './network-stream.js';

// Hold a bounded set of decoded frames. Sampling the input when needed keeps
// the requested delay available at UHD without retaining a full-rate second of video.
export function createPlayout(video) {
  const queue = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  let lastCapture = -Infinity,
    lastMode = '',
    lastSlot = null,
    late = null,
    ready = false;
  let shown = 0,
    snapshotFailures = 0;
  let supported =
    typeof video.requestVideoFrameCallback === 'function' && typeof VideoFrame === 'function';
  function clear(keepDisplayed = false) {
    while (queue.length) queue.shift().frame.close();
    lastCapture = -Infinity;
    lastSlot = null;
    late = null;
    ready = keepDisplayed && ready;
    lastMode = '';
  }
  function sample(now, metadata, clock, settings) {
    if (!supported || !settings?.delay || !clock || !video.videoWidth) return;
    const estimated = metadata.captureTime;
    const native = Number.isFinite(estimated) && estimated >= now - 3000 && estimated <= now + 30;
    const capture = native
      ? estimated
      : Number.isFinite(metadata.receiveTime) &&
          metadata.receiveTime >= now - 3000 &&
          metadata.receiveTime <= now
        ? metadata.receiveTime
        : now;
    const mode = native ? 'capture' : 'arrival';
    if (capture < lastCapture - 50) clear(true);
    lastMode = mode;
    const limit = Math.max(
      3,
      Math.min(42, Math.floor((192 * 1024 * 1024) / (video.videoWidth * video.videoHeight * 4))),
    );
    const interval = Math.max(1000 / settings.fps, (settings.delay + 80) / (limit - 2));
    if (capture - lastCapture < interval - 1) return;
    const slot = presentationSlot(capture, clock.offset, settings.fps, settings.delay);
    if (lastSlot !== null && slot <= lastSlot) return;
    let frame;
    try {
      frame = new VideoFrame(video, { timestamp: Math.round(capture * 1000) });
      snapshotFailures = 0;
    } catch {
      if (++snapshotFailures >= 3) {
        supported = false;
        clear();
      }
      return;
    }
    if (queue.length >= limit) queue.shift().frame.close();
    queue.push({ slot, frame });
    lastCapture = capture;
  }
  function present(stageNow) {
    let selected;
    while (queue.length && queue[0].slot <= stageNow) {
      selected?.frame.close();
      selected = queue.shift();
    }
    if (selected) {
      const { frame, slot } = selected;
      try {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
          canvas.width = frame.displayWidth;
          canvas.height = frame.displayHeight;
        }
        ctx.drawImage(frame, 0, 0);
        ready = true;
        shown++;
        lastSlot = slot;
        late = Math.max(0, stageNow - slot);
      } finally {
        frame.close();
      }
    }
    return ready ? canvas : null;
  }
  return {
    sample,
    present,
    clear,
    get supported() {
      return supported;
    },
    get shown() {
      return shown;
    },
    get mode() {
      return lastMode || 'locking';
    },
    get late() {
      return late;
    },
  };
}
