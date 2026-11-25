import { CAMERA_FIELDS } from './flame-spatial.js';
import { createFlameTexture } from './flame-import.js';
import { flamePoseAt, paletteFromGradient, validateFlameLab } from './flame-lab-model.js';

export const motionTargets = [
  ...CAMERA_FIELDS.map(([key, label]) => ({
    id: key,
    label,
    min: ['yaw', 'pitch', 'bank'].includes(key) ? -180 : -4,
    max: ['yaw', 'pitch', 'bank'].includes(key) ? 180 : 4,
    step: ['yaw', 'pitch', 'bank'].includes(key) ? 1 : 0.01,
    value: (s) => s.camera[key] ?? 0,
    default: 0,
  })),
  {
    id: 'morph',
    label: 'Morph position',
    min: 0,
    max: 1,
    step: 0.01,
    value: (s) => s.morph?.amount ?? 0,
    default: 0,
  },
  { id: 'viewX', label: 'Camera X', min: -5, max: 5, step: 0.01, value: (s) => s.camera.x, default: 0 },
  { id: 'viewY', label: 'Camera Y', min: -5, max: 5, step: 0.01, value: (s) => s.camera.y, default: 0 },
  {
    id: 'zoom',
    label: 'Camera zoom',
    min: 0.1,
    max: 5,
    step: 0.01,
    value: (s) => s.camera.zoom,
    default: 1.05,
  },
  {
    id: 'rotation',
    label: 'Camera rotation',
    min: -180,
    max: 180,
    step: 1,
    value: (s) => s.camera.rotation,
    default: 0,
  },
  {
    id: 'exposure',
    label: 'Flame brightness',
    min: 0,
    max: 12,
    step: 0.05,
    value: (s) => s.tone.brightness,
    default: 4,
  },
];
const deg = Math.PI / 180;

function layerScene(layer, settings, size, center, scale, rotate, camera3D = settings.camera) {
  return {
    size,
    camera3D: CAMERA_FIELDS.some(([k]) => camera3D[k]) ? camera3D : null,
    preserveZ: settings.preserveZ,
    center,
    scale,
    zoom: 1,
    rotate,
    gamma: settings.tone.gamma,
    brightness: 4,
    background: [0, 0, 0],
    transforms: layer.transforms,
    final: layer.final,
    colors: paletteFromGradient(layer.gradient),
  };
}

// Sample extra world space around the view. Modest camera movement and zoom
// can then transform a cached histogram. Rebuild when the new view leaves it.
function createPosePlayer(canvas, s) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error('The flame renderer requires Canvas 2D.');
  const visible = s.layers
    .map((l, index) => ({ layer: l, index }))
    .filter(({ layer }) => layer.visible && layer.opacity > 0);
  let cache = null,
    cursor = 0;
  return {
    render(time = 0, controls = {}, audio = {}, animated = {}) {
      const x = animated.viewX ?? s.camera.x,
        y = animated.viewY ?? s.camera.y;
      const spatial = Object.fromEntries(
        CAMERA_FIELDS.map(([k]) => [k, animated[k] ?? s.camera[k] ?? 0]),
      );
      const rotation = animated.rotation ?? s.camera.rotation;
      const depthView = CAMERA_FIELDS.some(([key]) => spatial[key]);
      spatial.roll = depthView ? rotation : 0;
      const scale =
        0.35 *
        canvas.height *
        (animated.zoom ?? s.camera.zoom) *
        (0.65 + 0.7 * (controls.scale ?? 0.5)) *
        (1 + 0.05 * (audio.bass ?? 0));
      const angle =
        (depthView ? 0 : rotation) * deg + 0.1 * (controls.motion ?? 0) * Math.sin(0.18 * time);
      const exposure =
        Math.sqrt(Math.max(0, animated.exposure ?? s.tone.brightness) / 4) *
        (0.55 + 0.9 * (controls.intensity ?? 0.5));
      const w = canvas.width,
        h = canvas.height;
      const cw = Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h;
      const ch = Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * h;
      const halfX = cw / (2 * scale),
        halfY = ch / (2 * scale);
      if (
        visible.length &&
        (!cache ||
          w !== cache.w ||
          h !== cache.h ||
          spatial.roll !== cache.spatial.roll ||
          CAMERA_FIELDS.some(([k]) => cache.spatial[k] !== spatial[k]) ||
          Math.abs(x - cache.x) + halfX > cache.halfX ||
          Math.abs(y - cache.y) + halfY > cache.halfY ||
          scale / cache.bakeScale > 2.5)
      ) {
        const overscan = 1.42,
          worldWidth = 2 * halfX * overscan,
          worldHeight = 2 * halfY * overscan;
        const idealW = Math.ceil(cw * overscan),
          idealH = Math.ceil(ch * overscan);
        const sampleScale = Math.min(1, Math.sqrt(840000 / (idealW * idealH * visible.length)));
        const tw = Math.max(10, Math.round(idealW * sampleScale)),
          th = Math.max(10, Math.round(idealH * sampleScale));
        const texScale = tw / worldWidth;
        const slices = visible.map(({ layer, index }) => ({
          layer,
          texture: createFlameTexture(
            layerScene(layer, s, [tw, th], [x, y], texScale, 0, spatial),
            Math.max(tw, th),
            {
              seed: (s.seed + index * 941) >>> 0,
              batch: Math.max(7500, Math.min(62000, Math.round(62000 / visible.length))),
              target: Math.min(1600000, Math.max(48000, tw * th * 3)),
            },
          ),
        }));
        cache = {
          slices,
          spatial,
          w,
          h,
          x,
          y,
          bakeScale: scale,
          halfX: worldWidth / 2,
          halfY: worldHeight / 2,
          texScale,
        };
        cursor = 0;
        for (const { texture } of slices) texture.refine();
      } else if (cache) {
        for (let n = 0; n < cache.slices.length; n++) {
          const j = cursor++ % cache.slices.length;
          if (cache.slices[j].texture.progress < 1) {
            cache.slices[j].texture.refine();
            break;
          }
        }
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      ctx.fillStyle = s.tone.background;
      ctx.fillRect(0, 0, w, h);
      if (cache) {
        ctx.translate(w / 2, h / 2);
        ctx.rotate(angle);
        ctx.translate((cache.x - x) * scale, (cache.y - y) * scale);
        ctx.scale(scale / cache.texScale, scale / cache.texScale);
        ctx.globalCompositeOperation = 'lighter';
        ctx.filter = 'brightness(' + exposure + ') hue-rotate(' + (controls.hue ?? 0) * 360 + 'deg)';
        for (const {
          layer,
          texture: { surface },
        } of cache.slices) {
          ctx.globalAlpha = layer.opacity;
          ctx.drawImage(surface, -surface.width / 2, -surface.height / 2);
        }
      }
      ctx.restore();
    },
    dispose() {
      cache = null;
    },
  };
}

export function createLabPlayer(canvas, raw) {
  const s = validateFlameLab(raw);
  if (!s.morph.endLayers) return createPosePlayer(canvas, s);
  const ctx = canvas.getContext('2d', { alpha: false });
  let buffers = new Map();
  return {
    render(time, controls, audio, animated = {}) {
      const position = Math.max(0, Math.min(1, animated.morph ?? s.morph.amount));
      // An authored still uses the exact parameter position. In motion, draw
      // neighboring parameter samples and crossfade between those local poses.
      const steps = 32,
        phase = position * steps;
      const left = animated.morph === undefined ? position : Math.floor(phase) / steps;
      const right = animated.morph === undefined ? position : Math.ceil(phase) / steps;
      for (const [key, p] of buffers)
        if (
          (key !== left && key !== right) ||
          p.surface.width !== canvas.width ||
          p.surface.height !== canvas.height
        ) {
          p.player.dispose();
          buffers.delete(key);
        }
      const acquire = (key) => {
        if (!buffers.has(key)) {
          const surface = document.createElement('canvas');
          surface.width = canvas.width;
          surface.height = canvas.height;
          buffers.set(key, { surface, player: createPosePlayer(surface, flamePoseAt(s, key)) });
        }
        const buf = buffers.get(key);
        buf.player.render(time, controls, audio, animated);
        return buf.surface;
      };
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.drawImage(acquire(left), 0, 0);
      if (left !== right) {
        ctx.globalAlpha = (position - left) / (right - left);
        ctx.drawImage(acquire(right), 0, 0);
      }
      ctx.restore();
    },
    dispose() {
      for (const { player } of buffers.values()) player.dispose();
      buffers.clear();
    },
  };
}

export async function renderFlameStill(
  raw,
  width,
  height,
  onProgress = () => {},
  cancelled = () => false,
  samplesPerPixel = 24,
) {
  const s = flamePoseAt(validateFlameLab(raw));
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 16 ||
    Math.max(width, height) > 4096 ||
    width * height > 5500000
  ) {
    throw Error('Choose a still within 5.5 megapixels and 4096 pixels per edge.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = s.tone.background;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.filter = 'brightness(' + Math.sqrt(s.tone.brightness / 4) + ')';
  const layers = s.layers
    .map((layer, index) => ({ layer, index }))
    .filter(({ layer }) => layer.visible && layer.opacity > 0);
  for (let i = 0; i < layers.length; i++) {
    const { layer, index } = layers[i];
    const scene = layerScene(
      layer,
      s,
      [width, height],
      [s.camera.x, s.camera.y],
      height * 0.35 * s.camera.zoom,
      s.camera.rotation,
    );
    const density = Math.min(128, Math.max(1, Number.isFinite(samplesPerPixel) ? samplesPerPixel : 24));
    const target = Math.min(160000000, Math.max(140000, Math.round(width * height * density)));
    const texture = createFlameTexture(scene, Math.max(width, height), {
      seed: (s.seed + index * 941) >>> 0,
      target,
      batch: 240000,
      deferToneMapping: true,
    });
    while (texture.progress < 1) {
      if (cancelled()) throw Error('Still render canceled.');
      texture.refine();
      onProgress((i + texture.progress) / layers.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(texture.surface, 0, 0);
  }
  onProgress(1);
  return canvas;
}
