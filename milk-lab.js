import { prepareShaderTextures } from './milk-textures.js';
import { prepareSprite, overlaySprite } from './milk-sprite.js';
import { parseMilk, createMilkPlayer, loadMilkLibrary } from './milk.js';
import { createBlendMesh, createBlendRaster } from './milk-blend-patterns.js';
import { defaults, validate, patternForMode } from './milk-lab-format.js';
import { mountMilkEditor } from './milk-lab-editor.js';

const cache = new Map();
const factoryDecks = new Map();
let factoryReady;
export function prepareFactoryDecks() {
  if (!factoryReady) {
    factoryReady = Promise.all([
      loadMilkLibrary(),
      fetch(new URL('./factory-milk-decks.json', import.meta.url)).then((response) => {
        if (!response.ok) throw new Error('Factory deck cache is unavailable.');
        return response.json();
      }),
    ])
      .then(([, records]) => {
        for (const { source, preset } of records) factoryDecks.set(source, preset);
      })
      .catch(() => {
        // A standalone artwork or an incomplete local copy can still compile from its original EEL.
        factoryReady = null;
      });
  }
  return factoryReady;
}
const neutral = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 };
const bound = (n) => Math.max(0, Math.min(1, n));
function compile(source) {
  if (factoryDecks.has(source)) return Promise.resolve(factoryDecks.get(source));
  let work = cache.get(source);
  if (!work) {
    work = parseMilk(source).catch((error) => {
      cache.delete(source);
      throw error;
    });
    cache.set(source, work);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  return work;
}
export async function prepareMilkMix(settings) {
  const config = validate(settings);
  const textures = await prepareShaderTextures(config);
  const presets = await Promise.all(
    config.decks.map(async (d, i) => {
      try {
        return await compile(d.source);
      } catch (error) {
        throw new Error('Deck ' + (i ? 'B' : 'A') + ' · ' + d.name + ' · ' + error.message);
      }
    }),
  );
  return {
    sources: config.decks.map((d) => d.source),
    presets,
    textures,
    sprite: await prepareSprite(config),
  };
}
export function beatTracker() {
  let average = 0.12,
    last = 0,
    lastHit = -1,
    count = 0,
    previous = 0;
  return (t, audio, sensitivity) => {
    if (t < last) {
      average = 0.12;
      lastHit = t - 1;
      count = 0;
      previous = 0;
    }
    const dt = Math.min(0.3, Math.max(0, t - last));
    last = t;
    const low = bound(audio.bass || 0),
      energy = bound(0.78 * low + 0.12 * (audio.mid || 0) + 0.1 * (audio.level || 0));
    const threshold = 0.035 + 0.16 * (1 - sensitivity);
    if (
      t - lastHit >= 0.19 &&
      energy > 0.055 &&
      energy > average + threshold &&
      energy - previous > 0.016
    ) {
      lastHit = t;
      count++;
    }
    average += (energy - average) * (1 - Math.exp(-dt * (energy > average ? 4.3 : 2.3)));
    previous = energy;
    return {
      count,
      pulse: count ? Math.exp(-Math.max(0, t - lastHit) * 7) : 0,
      level: bound(audio.level || 0),
      bass: low,
      mid: bound(audio.mid || 0),
      treble: bound(audio.treble || 0),
    };
  };
}
function canvasFor(owner, w, h) {
  const c = owner.ownerDocument.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function createMask(owner) {
  const c = canvasFor(owner, 256, 144),
    ctx = c.getContext('2d', { willReadFrequently: true });
  const image = ctx.createImageData(c.width, c.height),
    field = new Float32Array(c.width * c.height);
  let previousKey = '',
    previousMix = -1,
    previousSoft = -1;
  return {
    canvas: c,
    update(mode, angle, reverse, softness, mix) {
      const key = mode + '|' + angle + '|' + reverse;
      if (key === previousKey && softness === previousSoft && mix === previousMix) return;
      if (key !== previousKey) {
        const rad = (angle * Math.PI) / 180,
          co = Math.cos(rad),
          si = Math.sin(rad);
        for (let y = 0, i = 0; y < c.height; y++)
          for (let x = 0; x < c.width; x++, i++) {
            const u = (x + 0.5) / c.width - 0.5,
              v = (y + 0.5) / c.height - 0.5;
            const a = u * co - v * si,
              b = u * si + v * co;
            let value;
            if (mode === 'circle') value = Math.hypot(u, v) * Math.SQRT2;
            else if (mode === 'square')
              value = (2 * Math.max(Math.abs(a), Math.abs(b))) / (Math.abs(co) + Math.abs(si));
            else if (mode === 'snail') {
              const turns = 2.2 * Math.hypot(a, b) + Math.atan2(b, a) / (2 * Math.PI);
              value = turns - Math.floor(turns);
            } else if (mode === 'wave')
              value =
                0.5 +
                (a + 0.12 * Math.sin(b * 17 + 3 * Math.sin(b * 5))) /
                  (Math.abs(co) + Math.abs(si) + 0.24);
            else if (mode === 'checker') {
              const col = Math.floor((a + 0.8) * 10),
                row = Math.floor((b + 0.8) * 7);
              const localX = (a + 0.8) * 10 - col - 0.5,
                localY = (b + 0.8) * 7 - row - 0.5;
              value =
                ((row + col) % 2 === 0 ? 0 : 0.46) +
                Math.max(Math.abs(localX), Math.abs(localY)) * 0.98;
            } else value = 0.5 + a / (Math.abs(co) + Math.abs(si));
            field[i] = reverse ? 1 - bound(value) : bound(value);
          }
        previousKey = key;
      }
      previousMix = mix;
      previousSoft = softness;
      const feather = Math.max(0.003, softness * 0.55);
      const center = mix * (1 + feather) - feather / 2;
      for (let i = 0, j = 3; i < field.length; i++, j += 4)
        image.data[j] = 255 * bound(0.5 + (center - field[i]) / feather);
      ctx.putImageData(image, 0, 0);
    },
  };
}
export function createMilkMix(canvas, settings, prepared) {
  const conf = validate(settings);
  if (
    !prepared ||
    conf.decks.some((d, i) => prepared.sources?.[i] !== d.source) ||
    prepared.presets?.length !== 2 ||
    [...(prepared.textures ?? [])].some(
      ([key, { asset }]) =>
        !(conf.shaderTextures || []).some(
          (slot) => slot.name.toLowerCase() === key && slot.image.data === asset.data,
        ),
    )
  )
    throw new Error('Render a preview to compile both MilkDrop decks before playback.');
  const w = canvas.width,
    h = canvas.height;
  const limit = Math.min(1, 1024 / w, 640 / h),
    rw = Math.max(1, Math.round(w * limit)),
    rh = Math.max(1, Math.round(h * limit));
  const decks = [],
    ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('MilkDrop mixer needs a 2D composition canvas.');
  try {
    for (let i = 0; i < 2; i++) {
      const surface = canvasFor(canvas, rw, rh);
      try {
        decks.push({
          surface,
          player: createMilkPlayer(
            surface,
            prepared.presets[i],
            i === 1 ? prepared.sprite : null,
            prepared.textures,
          ),
        });
      } catch (error) {
        throw new Error('Deck ' + (i ? 'B' : 'A') + ' · ' + conf.decks[i].name + ' · ' + error.message);
      }
    }
  } catch (error) {
    for (const d of decks) d.player.dispose();
    throw error;
  }
  const masked = canvasFor(canvas, rw, rh),
    brush = masked.getContext('2d');
  const useNative = conf.milk3 && !['crossfade', 'add', 'screen', 'difference'].includes(conf.mode);
  const mask = useNative ? null : createMask(canvas);
  let nativeMask;
  if (useNative) {
    const pattern = patternForMode(conf.mode);
    const scale = Math.min(1, 384 / Math.max(w, h));
    const surface = canvasFor(
      canvas,
      Math.max(1, Math.round(w * scale)),
      Math.max(1, Math.round(h * scale)),
    );
    const brush = surface.getContext('2d');
    const image = brush.createImageData(surface.width, surface.height);
    const mesh = createBlendMesh(pattern, conf.milk3.direction, conf.milk3.randoms, w, h);
    const paint = createBlendRaster(w, h, surface.width, surface.height);
    let previous = -1;
    nativeMask = {
      canvas: surface,
      update(progress) {
        if (progress === previous) return;
        paint(mesh, progress, image.data);
        brush.putImageData(image, 0, 0);
        previous = progress;
      },
    };
  }
  const overlay =
    prepared.sprite?.model.config.SpriteLayer === 0 ? overlaySprite(prepared.sprite, ctx) : null;
  const detect = beatTracker();
  let telemetry = {},
    lastMeter = -1;
  const draw = (index) => ctx.drawImage(decks[index].surface, 0, 0, w, h);
  return {
    render(t, controls = neutral, audio = {}, animated = {}) {
      const rhythm = detect(t, audio, conf.sensitivity);
      const manual = bound(animated.mix ?? conf.mix),
        depth = bound(animated.beatDepth ?? conf.beatDepth);
      let mix = manual;
      if (conf.beat === 'pulse') mix += rhythm.pulse * depth * (1 - mix);
      if (conf.beat === 'switch')
        mix = manual * (1 - depth) + (Math.floor(rhythm.count / conf.switchEvery) % 2) * depth;
      for (const d of decks) d.player.render(t, controls, audio, mix);
      const softness = bound(animated.softness ?? conf.softness),
        angle = animated.angle ?? conf.angle;
      ctx.save();
      if (!useNative && mix <= 0) draw(0);
      else if (!useNative && mix >= 1) draw(1);
      else if (conf.mode === 'crossfade') {
        draw(0);
        ctx.globalAlpha = mix;
        draw(1);
      } else if (['add', 'screen', 'difference'].includes(conf.mode)) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1 - mix;
        draw(0);
        ctx.globalAlpha = mix;
        ctx.globalCompositeOperation = {
          add: 'lighter',
          screen: 'screen',
          difference: 'difference',
        }[conf.mode];
        draw(1);
      } else {
        if (useNative) nativeMask.update(mix);
        else mask.update(conf.mode, angle, conf.reverse, softness, mix);
        brush.globalCompositeOperation = 'copy';
        brush.drawImage(decks[1].surface, 0, 0);
        brush.globalCompositeOperation = 'destination-in';
        brush.drawImage((nativeMask || mask).canvas, 0, 0, rw, rh);
        brush.globalCompositeOperation = 'source-over';
        draw(0);
        ctx.drawImage(masked, 0, 0, w, h);
      }
      ctx.restore();
      if (overlay) overlay(decks[1].player.spritePose());
      telemetry = { ...rhythm, mix };
      if (t < lastMeter || t - lastMeter >= 0.1) {
        canvas.dispatchEvent(new CustomEvent('prism-milk-meter', { detail: telemetry }));
        lastMeter = t;
      }
    },
    getTelemetry() {
      return { ...telemetry };
    },
    dispose() {
      for (const d of decks) {
        d.player.dispose();
        d.surface.width = 1;
      }
      masked.width = 1;
      (nativeMask || mask).canvas.width = 1;
    },
  };
}
export const milkLab = {
  id: 'milk',
  title: 'MilkDrop mixer',
  defaults,
  validate,
  mountEditor: mountMilkEditor,
  prepare: prepareMilkMix,
  createPlayer: createMilkMix,
  motionTargets: [
    {
      id: 'mix',
      label: 'Deck crossfader',
      min: 0,
      max: 1,
      step: 0.01,
      default: 0.5,
      value: (s) => s.mix,
    },
    {
      id: 'softness',
      label: 'Mask feather',
      min: 0,
      max: 1,
      step: 0.01,
      default: 0.17,
      value: (s) => s.softness,
    },
    {
      id: 'angle',
      label: 'Mask rotation',
      min: -180,
      max: 180,
      step: 1,
      default: 0,
      value: (s) => s.angle,
    },
    {
      id: 'beatDepth',
      label: 'Beat modulation',
      min: 0,
      max: 1,
      step: 0.01,
      default: 0.45,
      value: (s) => s.beatDepth,
    },
  ],
};
