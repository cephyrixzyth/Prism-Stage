// Video sharing: sends the program picture to launch.py, which hands it to NDI,
// Spout or Syphon (video_out.py). One frame is in flight at a time, so a slow
// computer drops frames instead of building a queue.

export const SHARE_KEYS = ['video.ndi', 'video.spout', 'video.syphon'];

export function shareSize(width, height, wanted) {
  const w = Math.max(16, Math.min(Number(wanted) || 1280, 3840)) & ~1;
  const ratio = width > 0 && height > 0 ? height / width : 9 / 16;
  const h = Math.max(16, Math.min(2160, Math.round((w * ratio) / 2) * 2));
  return { width: w, height: h };
}

export function createVideoShare({ settings, bridge, program, fetchImpl = globalThis.fetch }) {
  let canvas = null,
    ctx = null,
    busy = false,
    last = 0,
    sent = 0,
    failed = 0,
    lastError = '';
  const enabled = () => bridge.available && bridge.lead !== false && SHARE_KEYS.some((k) => settings.get(k));

  function frame(now = performance.now()) {
    if (busy || !program?.width || !enabled()) return false;
    const fps = Number(settings.get('video.fps')) || 30;
    if (now - last < 1000 / fps - 2) return false;
    last = now;
    const { width, height } = shareSize(program.width, program.height, settings.get('video.size'));
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.drawImage(program, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    busy = true;
    fetchImpl('/api/frame', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Prism-Bridge': '1',
        'X-Frame-Width': String(width),
        'X-Frame-Height': String(height),
        'X-Frame-Rate': String(fps),
      },
      body: pixels,
    })
      .then((r) => {
        if (r.ok) sent++;
        else {
          failed++;
          lastError = 'The launcher refused a frame (' + r.status + ').';
        }
      })
      .catch((e) => {
        failed++;
        lastError = e.message;
      })
      .finally(() => {
        busy = false;
      });
    return true;
  }

  return {
    frame,
    stats: () => ({ sent, failed, lastError, active: enabled() }),
    dispose() {
      if (canvas) canvas.width = canvas.height = 1;
    },
  };
}
