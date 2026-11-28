// Runs MediaPipe person segmentation or pose tracking off the main thread, so
// a 10 to 40 ms model never delays a program frame. Started by camera-ai.js.

// The MediaPipe loader is a classic script that it fetches with importScripts,
// which module workers lack. A synchronous fetch and a global eval do the same.
self.importScripts = (...urls) => {
  for (const url of urls) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send();
    if (xhr.status !== 200) throw new Error('Could not load ' + url);
    (0, eval)(xhr.responseText);
  }
};

const BASE = new URL('./vendor/mediapipe/', import.meta.url).href;
const FILESET = {
  wasmLoaderPath: BASE + 'vision_wasm_internal.js',
  wasmBinaryPath: BASE + 'vision_wasm_internal.wasm',
};
let task = null,
  kind = '',
  lastStamp = 0;

async function load(which) {
  const vision = await import('./vendor/mediapipe/vision_bundle.mjs');
  kind = which;
  if (which === 'segment')
    task = await vision.ImageSegmenter.createFromOptions(FILESET, {
      baseOptions: { modelAssetPath: BASE + 'selfie_segmenter.tflite', delegate: 'CPU' },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  else
    task = await vision.PoseLandmarker.createFromOptions(FILESET, {
      baseOptions: { modelAssetPath: BASE + 'pose_landmarker_lite.task', delegate: 'CPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'load') {
    try {
      await load(msg.kind);
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err?.message || err) });
    }
    return;
  }
  if (msg.type !== 'frame' || !task) {
    msg.bitmap?.close?.();
    return;
  }
  const stamp = Math.max(Math.round(msg.stamp), lastStamp + 1);
  lastStamp = stamp;
  const started = performance.now();
  try {
    if (kind === 'segment') {
      let out = null;
      task.segmentForVideo(msg.bitmap, stamp, (result) => {
        const masks = result.confidenceMasks || [];
        // selfie_segmenter has one mask (the person); two-class models put the person second.
        const person = masks[masks.length > 1 ? 1 : 0];
        if (person) out = { width: person.width, height: person.height, data: person.getAsFloat32Array().slice() };
        masks.forEach((m) => m.close?.());
      });
      const ms = performance.now() - started;
      if (out) self.postMessage({ type: 'mask', id: msg.id, ms, ...out }, [out.data.buffer]);
      else self.postMessage({ type: 'mask', id: msg.id, ms, width: 0, height: 0, data: null });
    } else {
      const result = task.detectForVideo(msg.bitmap, stamp);
      const landmarks = result.landmarks?.[0]?.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility })) || null;
      self.postMessage({ type: 'pose', id: msg.id, ms: performance.now() - started, landmarks });
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err), id: msg.id });
  } finally {
    msg.bitmap.close?.();
  }
};
