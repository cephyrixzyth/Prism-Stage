// All five renderers generate their imagery locally. The input canvas is also the
// master frame consumed by the installation mapper.
export const PRESETS = [
  {
    id: 'tidal-knot',
    name: 'Tidal Knot',
    family: 'Filament',
    description: 'Copper and cyan light trace the folds of a slowly turning knot.',
    colors: ['#32e4dd', '#79f4bb', '#ff9d50'],
  },
  {
    id: 'violet-echo',
    name: 'Violet Echo',
    family: 'Feedback',
    description: 'A violet rosette recirculates through a rotating feedback field.',
    colors: ['#873dff', '#ff598e', '#ffd1ff'],
  },
  {
    id: 'solar-fern',
    name: 'Solar Fern',
    family: 'Fractal flame',
    description: 'Iterated spiral branches scatter gold and vermilion embers.',
    colors: ['#9e2e41', '#ff8b39', '#ffe6a1'],
  },
  {
    id: 'phase-garden',
    name: 'Phase Garden',
    family: 'Interference',
    description: 'Drifting circular zone plates interfere in rose, indigo and pearl.',
    colors: ['#5c65d9', '#f096c0', '#fadfc8'],
  },
  {
    id: 'living-reef',
    name: 'Living Reef',
    family: 'Reaction diffusion',
    description: 'Two reacting fields form luminous coral ridges and deep green pools.',
    colors: ['#146b7e', '#36d4a0', '#fff4ac'],
  },
  {
    id: 'satin-orbit',
    name: 'Satin Orbit',
    family: 'Filament',
    description: 'A folded rose-colored ribbon twists inside its own orbit.',
    colors: ['#874dff', '#ff70a8', '#ffd2a0'],
  },
  {
    id: 'magnetic-north',
    name: 'Magnetic North',
    family: 'Feedback',
    description: 'Currents of mint and electric blue curl into the previous frame.',
    colors: ['#176cf3', '#35e5bd', '#dffff9'],
  },
  {
    id: 'ultraviolet',
    name: 'Ultraviolet',
    family: 'Fractal flame',
    description: 'A luminous branching Julia flame condenses into a spiral.',
    colors: ['#7444e2', '#77a4fe', '#fbd5ff'],
  },
  {
    id: 'eclipse-array',
    name: 'Eclipse Array',
    family: 'Interference',
    description: 'Nested amber and scarlet rings sweep past eclipsing centers.',
    colors: ['#a81c53', '#ff6741', '#ffe39a'],
  },
  {
    id: 'orbital-loom',
    name: 'Orbital Loom',
    family: 'Polygon trails',
    description: 'Rotating hexagons accumulate into concentric woven rings.',
    colors: ['#08a9bd', '#c778ed', '#ffc175'],
  },
  {
    id: 'blue-culture',
    name: 'Blue Culture',
    family: 'Reaction diffusion',
    description: 'A blue reaction front divides into pearlescent cells.',
    colors: ['#374493', '#4cb9ee', '#ffd9fc'],
  },
];

const TAU = 2 * Math.PI;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const defaults = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 };
const black = [3, 8, 13];
const byId = new Map(PRESETS.map((p) => [p.id, p]));

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function rotateColor(hex, hue) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const high = Math.max(...rgb),
    low = Math.min(...rgb),
    range = high - low;
  if (!range) return rgb.map((c) => c * 255);
  const [r, g, b] = rgb;
  let angle = high === r ? (g - b) / range : high === g ? (b - r) / range + 2 : (r - g) / range + 4;
  angle = (((angle + hue * 6) % 6) + 6) % 6;
  const x = range * (1 - Math.abs((angle % 2) - 1));
  const spectrum = [
    [range, x, 0],
    [x, range, 0],
    [0, range, x],
    [0, x, range],
    [x, 0, range],
    [range, 0, x],
  ];
  return spectrum[Math.floor(angle)].map((c) => Math.round(255 * (c + low)));
}

function blend(a, b, t) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
const rgba = (rgb, alpha) => `rgba(${rgb.join(',')},${clamp(alpha)})`;

function surface(owner, w, h, read = false) {
  const canvas = owner.ownerDocument
    ? owner.ownerDocument.createElement('canvas')
    : new OffscreenCanvas(w, h);
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d', { alpha: false, willReadFrequently: read }) };
}

function starMap(seed) {
  const random = randomSource(seed);
  return Array.from({ length: 580 }, () => [random(), random(), random(), random()]);
}

function atmosphere(ctx, w, h, pal, stars, t, brightness) {
  ctx.fillStyle = '#03090e';
  ctx.fillRect(0, 0, w, h);
  const bg = ctx.createRadialGradient(w * 0.48, h * 0.5, 0, w * 0.49, h * 0.52, w * 0.59);
  bg.addColorStop(0, rgba(pal[0], 0.085 * brightness));
  bg.addColorStop(0.65, rgba(pal[0], 0.017 * brightness));
  bg.addColorStop(1, 'transparent');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const unit = Math.max(0.45, Math.min(w, h * 2) / 970);
  const total = w < 280 ? 130 : stars.length;
  for (let k = 0; k < total; k++) {
    const [x, y, strength, phase] = stars[k];
    const size = (0.32 + strength ** 5 * 1.55) * unit;
    ctx.fillStyle = rgba(pal[k % 3], (0.07 + strength ** 4 * 0.44) * brightness);
    ctx.fillRect(((x + 0.002 * Math.sin(t * 0.2 + phase * TAU)) % 1) * w, y * h, size, size);
  }
}

// Rasterize anti-aliased luminous threads into a reusable image. Repeated additive
// gradient strokes can otherwise stall software GPU drivers during presentation.
function filamentSegment(pixels, w, h, x0, y0, x1, y1, colors, key, strength) {
  const dx = x1 - x0,
    dy = y1 - y0;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  let a = horizontal ? x0 : y0,
    b = horizontal ? x1 : y1;
  let cross = horizontal ? y0 : x0;
  const other = horizontal ? y1 : x1;
  const length = b - a;
  if (Math.abs(length) < 0.0001) return;
  const slope = (other - cross) / length;
  if (length < 0) {
    const tmp = a;
    a = b;
    b = tmp;
    cross = other;
  }
  const end = Math.min(Math.ceil(b), horizontal ? w : h);
  let at = Math.max(0, Math.ceil(a));
  cross += (at - a) * slope;
  const across = horizontal ? h : w,
    stride = horizontal ? 4 * w : 4;
  const gain = strength * Math.sqrt(1 + slope * slope);
  const r = colors[key] * gain,
    g = colors[key + 1] * gain,
    blue = colors[key + 2] * gain;
  for (; at < end; at++, cross += slope) {
    const row = Math.floor(cross);
    if (row < 0 || row + 1 >= across) continue;
    const fraction = cross - row;
    let pixel = (horizontal ? row * w + at : at * w + row) * 4;
    pixels[pixel] += r * (1 - fraction);
    pixels[pixel + 1] += g * (1 - fraction);
    pixels[pixel + 2] += blue * (1 - fraction);
    pixel += stride;
    pixels[pixel] += r * fraction;
    pixels[pixel + 1] += g * fraction;
    pixels[pixel + 2] += blue * fraction;
  }
}

function filaments(ctx, frame, state, alternate) {
  const { w: outputW, h: outputH, pal, t, energy, zoom, bass, mid, treble, stars } = frame;
  const ratio = Math.min(1, 1080 / outputW, 640 / outputH);
  const w = Math.max(1, Math.round(outputW * ratio)),
    h = Math.max(1, Math.round(outputH * ratio));
  if (!state.threads) {
    const target = surface(ctx.canvas, w, h, true);
    state.threads = {
      target,
      image: target.ctx.createImageData(w, h),
      ramp: new Float32Array(256 * 3),
    };
  }
  const cached = state.threads;
  if (cached.palette !== pal) {
    atmosphere(cached.target.ctx, w, h, pal, stars, 0, 1);
    cached.background = cached.target.ctx.getImageData(0, 0, w, h);
    cached.palette = pal;
  }
  const pixels = cached.image.data,
    colors = cached.ramp;
  pixels.set(cached.background.data);
  const stops = [0, 0.3, 0.48, 0.59 + 0.04 * Math.sin(t * 0.2), 0.85, 1];
  const hues = [
    pal[0],
    blend(pal[0], pal[1], 0.2),
    pal[1],
    pal[2],
    pal[2],
    blend(pal[1], pal[2], 0.49),
  ];
  const levels = [0.78, 0.97, 0.84, 1, 0.8, 0.7];
  for (let k = 0, stop = 0; k < 256; k++) {
    const p = k / 255;
    while (stop < 4 && p > stops[stop + 1]) stop++;
    const f = (p - stops[stop]) / (stops[stop + 1] - stops[stop]);
    for (let c = 0; c < 3; c++) {
      colors[k * 3 + c] =
        hues[stop][c] * levels[stop] * (1 - f) + hues[stop + 1][c] * levels[stop + 1] * f;
    }
  }
  const unit = Math.min(w / 2.25, h / 1.75) * zoom;
  const scale = unit * 1.12,
    turn = Math.sin(t * 0.14) * 0.32 + 0.17;
  const ct = Math.cos(turn),
    st = Math.sin(turn);
  const count = w < 300 ? 76 : 135,
    steps = w < 300 ? 130 : 212;
  const bands = [];
  for (let i = 0; i <= steps; i++) {
    const a = (TAU * i) / steps,
      p = alternate ? a : 2 * a;
    const lobe = 3 * a + t * 0.12 + 0.4;
    const radius = alternate ? 0.63 + 0.15 * Math.cos(lobe) : 0.67 + 0.22 * Math.cos(lobe);
    const x = radius * Math.cos(p),
      y = radius * Math.sin(p) * (alternate ? 0.7 : 0.48);
    const z = Math.sin(lobe) * (alternate ? 0.27 : 0.32);
    const twist = (alternate ? 2 : 3) * a + 1.22 * Math.sin(a + t * 0.16) + t * 0.16;
    const spread = (alternate ? 0.32 : 0.235) + 0.08 * Math.cos(lobe - 0.8);
    const depth = 1 + 0.14 * z;
    bands.push({
      x: (x * ct + z * st) * depth,
      y: (y + z * (alternate ? 0.81 : 0.74) - x * 0.15) * depth,
      dx: spread * Math.cos(twist),
      dy: spread * Math.sin(twist),
      bendX: 0.048 * Math.sin(lobe + twist),
      bendY: 0.073 * Math.cos(lobe - 0.5),
      angle: a,
      twist,
    });
  }
  for (let j = 0; j < count; j++) {
    const f = j / (count - 1),
      u = f * 2 - 1;
    const ridge = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(f * 47 + 0.8 * Math.sin(f * 103))) ** 2;
    const flare = j % 19 === 0 || j === count - 1 ? 1.48 : 0.75;
    const lineWidth = Math.max(0.48, (0.62 + ridge * 0.48) * (unit / 280)) * 1.12;
    const strength = energy * ridge * flare * (0.52 + 0.48 * Math.abs(u)) * lineWidth;
    let previousX, previousY;
    for (let i = 0; i <= steps; i++) {
      const b = bands[i];
      const curl = Math.sin(u * 5.4 + b.angle * 2 + t * 0.19) * (0.15 + 0.25 * bass);
      const ripple = Math.sin(b.angle * 8 - u * 7 + t * 0.45) * (0.009 + 0.012 * mid);
      const aperture = u * (0.96 + 0.24 * Math.sin(b.twist + u * 3.2)) + curl + ripple;
      const x = b.x + aperture * b.dx + u * u * b.bendX,
        y = b.y + aperture * b.dy + u * u * b.bendY;
      const sx = w * 0.5 + x * scale,
        sy = h * 0.5 + y * scale;
      if (i) {
        const key =
          Math.round(255 * clamp(((x + 0.93) * 1.85 - (y - 0.2) * 0.34) / (1.85 ** 2 + 0.34 ** 2))) * 3;
        filamentSegment(pixels, w, h, previousX, previousY, sx, sy, colors, key, strength);
      }
      if (w >= 280 && (i * 131 + j * 83) % 263 === 0 && sx >= 0 && sx < w && sy >= 0 && sy < h) {
        const offset = (Math.floor(sy) * w + Math.floor(sx)) * 4,
          col = pal[(i + j) % 3];
        for (let c = 0; c < 3; c++) pixels[offset + c] += col[c] * (0.45 + 0.38 * treble) * energy;
      }
      previousX = sx;
      previousY = sy;
    }
  }
  cached.target.ctx.putImageData(cached.image, 0, 0);
  ctx.drawImage(cached.target.canvas, 0, 0, outputW, outputH);
}

function feedback(ctx, frame, state, alternate) {
  const { w, h, t, dt, energy, zoom, bass, treble, mid, pal, stars } = frame;
  if (!state.history) {
    state.history = surface(ctx.canvas, w, h);
    atmosphere(state.history.ctx, w, h, pal, stars, t, energy);
  }
  ctx.fillStyle = '#030811';
  ctx.fillRect(0, 0, w, h);
  const delta = state.started ? clamp(dt * 60, 0, 4) : 1;
  if (!delta) {
    ctx.drawImage(state.history.canvas, 0, 0);
    return;
  }
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((alternate ? -0.008 : 0.006) * delta * (1 + mid * 1.5));
  const stretch = (alternate ? 1.017 : 1.012) ** delta;
  ctx.scale(stretch, stretch);
  ctx.globalAlpha = 0.962 ** delta;
  ctx.drawImage(state.history.canvas, -w / 2, -h / 2);
  ctx.restore();
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const scale = Math.min(w / 1.9, h / 1.08) * zoom;
  ctx.scale(scale, scale);
  ctx.globalCompositeOperation = 'lighter';
  const bands = state.started ? 15 : 49;
  for (let band = 0; band < bands; band++) {
    const f = band / (bands - 1);
    const base = 0.21 + 0.22 * f;
    ctx.beginPath();
    const petal = alternate ? 3 : 5;
    for (let i = 0; i <= 192; i++) {
      const a = (TAU * i) / 192;
      const lobe = Math.sin(petal * a + t * 0.51 + f * (alternate ? 3.8 : 1.8));
      const r = base * (1 + (0.24 + 0.11 * bass) * lobe + 0.075 * Math.sin(2 * a - t * 0.49 + f * 9));
      const direction = a + (alternate ? 0.37 : 0.18) * Math.sin(petal * a - t * 0.33 + f * 1.7);
      const x = r * Math.cos(direction) * (alternate ? 1.54 : 1.21);
      const y = r * Math.sin(direction) * (alternate ? 0.84 : 0.96);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    const color = blend(pal[0], f < 0.8 ? pal[1] : pal[2], f < 0.8 ? f * 1.2 : (f - 0.8) * 4.5);
    ctx.strokeStyle = rgba(
      color,
      energy * (state.started ? 0.08 * delta : 0.47) * (0.8 + 0.65 * treble),
    );
    ctx.lineWidth = Math.max(0.65 / scale, 0.0017);
    ctx.stroke();
  }
  ctx.restore();
  state.history.ctx.drawImage(ctx.canvas, 0, 0);
  state.started = true;
}

function raster(state, owner, ratio, maxWidth, maxHeight) {
  if (!state.raster) {
    const w = Math.min(maxWidth, Math.max(48, Math.round(maxHeight * ratio)));
    const h = Math.max(24, Math.min(maxHeight, Math.round(w / ratio)));
    state.raster = surface(owner, w, h, true);
    state.image = state.raster.ctx.createImageData(w, h);
  }
  return state.raster;
}

function ramp(pal, colors = 256) {
  const stops = [
    black,
    blend(black, pal[0], 0.35),
    pal[0],
    pal[1],
    pal[2],
    blend(pal[2], [255, 255, 255], 0.72),
  ];
  return Array.from({ length: colors }, (_, i) => {
    const p = (i / (colors - 1)) * (stops.length - 1);
    const a = Math.min(stops.length - 2, Math.floor(p));
    return blend(stops[a], stops[a + 1], p - a);
  });
}

function paintRaster(ctx, state, w, h) {
  state.raster.ctx.putImageData(state.image, 0, 0);
  ctx.drawImage(state.raster.canvas, 0, 0, w, h);
}

// Two quadratic radial phase fields produce both the fine rings and their beat contours.
function interference(ctx, frame, state, alternate) {
  const { w, h, t, energy, zoom, bass, mid, treble } = frame;
  const ratio = w / h;
  const { canvas } = raster(state, ctx.canvas, ratio, Math.min(w, 580), Math.min(h, 350));
  const rw = canvas.width,
    rh = canvas.height,
    data = state.image.data;
  const ax = -0.37 + Math.sin(t * 0.22) * 0.13,
    ay = 0.19 + Math.cos(t * 0.27) * 0.1;
  const bx = 0.3 + Math.cos(t * 0.17) * 0.17,
    by = -0.18 + Math.sin(t * 0.21) * 0.13;
  const wave = (alternate ? 32 : 24) + 7 * bass;
  const lut = state.lut;
  for (let j = 0, pix = 0; j < rh; j++) {
    const y = ((j / rh - 0.5) * 1.6) / zoom;
    for (let i = 0; i < rw; i++, pix += 4) {
      const x = ((i / rw - 0.5) * 1.6 * ratio) / zoom;
      const da = (x - ax) ** 2 + (y - ay) ** 2;
      const db = (x - bx) ** 2 + (y - by) ** 2;
      const a = Math.cos(wave * da - t * 0.48 + 2.7 * Math.sin(y * 2 + t * 0.2));
      const b = Math.cos(
        (wave - (alternate ? 2 : 9)) * db + t * 0.61 + (alternate ? 0 : Math.sin(x * 3)),
      );
      const interference = Math.abs(0.52 * a + 0.48 * b);
      const falloff = 1 / (1 + 0.55 * (x * x + y * y));
      const brightness =
        (0.043 +
          (alternate ? interference ** 2 : interference ** 3) * (0.87 + mid * 0.14) +
          0.12 * (0.5 + 0.5 * a * b)) *
        falloff *
        energy *
        (1 + 0.14 * treble);
      const color = lut[Math.round(clamp(brightness) * 255)];
      data[pix] = color[0];
      data[pix + 1] = color[1];
      data[pix + 2] = color[2];
      data[pix + 3] = 255;
    }
  }
  paintRaster(ctx, state, w, h);
}

// A fixed random stream produces the same preview in a new renderer. The
// histogram lives in an independent plane so camera movement cannot smear it.
function flame(ctx, frame, state, alternate) {
  const { w, h, t, energy, zoom, bass, mid, treble } = frame;
  const ratio = w / h;
  const { canvas } = raster(state, ctx.canvas, ratio, Math.min(880, w), Math.min(540, h));
  const rw = canvas.width,
    rh = canvas.height,
    length = rw * rh;
  if (!state.density) {
    state.density = new Float32Array(length);
    state.flameColor = new Float32Array(length);
    state.random = randomSource(731413);
    state.orbit = [0.11, 0.19, 0.2];
    state.samples = 0;
  }
  let [x, y, color] = state.orbit;
  const first = state.samples === 0;
  const count = first
    ? Math.min(270000, length * 7)
    : Math.min(33000, length, Math.max(0, length * 14 - state.samples));
  const size = Math.min(rw / (alternate ? 3.6 : 2.5), rh / (alternate ? 2.65 : 1.55));
  for (let step = 0; step < count; step++) {
    const choice = state.random();
    let px, py;
    if (alternate) {
      if (choice < 0.91) {
        // The two branches of a complex square root are nonlinear IFS maps.
        const dx = x + 0.68,
          dy = y - 0.29;
        const radius = Math.sqrt(Math.hypot(dx, dy));
        const a = Math.atan2(dy, dx) * 0.5 + (choice < 0.455 ? 0 : Math.PI);
        x = radius * Math.cos(a);
        y = radius * Math.sin(a);
        color = 0.53 * color + (choice < 0.455 ? 0.42 : 0.06);
      } else {
        [x, y] = [0.45 * x - 0.32 * y, 0.32 * x + 0.45 * y + 0.2];
        color = 0.54 * color + 0.45;
      }
      px = x * 0.9 - 0.4 * y;
      py = x * 0.22 + y * 0.83;
    } else {
      // Affine branching plus a bounded swirl after the dominant map.
      if (choice < 0.027) {
        x *= 0.1;
        y *= 0.21;
        color *= 0.62;
      } else if (choice < 0.77) {
        const ox = x;
        x = 0.807 * x + 0.16 * y;
        y = -0.124 * ox + 0.81 * y + 1.3;
        x += 0.062 * Math.sin(y + x);
        color = 0.83 * color + 0.025;
      } else if (choice < 0.9) {
        [x, y] = [0.18 * x - 0.34 * y + 0.02, 0.29 * x + 0.3 * y + 1.36];
        color = color * 0.48 + 0.5;
      } else {
        [x, y] = [-0.2 * x + 0.34 * y - 0.11, 0.28 * x + 0.29 * y + 0.57];
        color = color * 0.5 + 0.28;
      }
      const fx = (x - 0.68) * 0.29,
        fy = (y - 2.78) * 0.35;
      px = fy * 0.93 + fx * 0.49;
      py = fx * 0.98 - fy * 0.36 + 0.14 * Math.sin(fy * 2);
    }
    if (first && step < 38) continue;
    const sx = Math.floor(rw / 2 + px * size),
      sy = Math.floor(rh / 2 - py * size);
    if (sx >= 0 && sy >= 0 && sx < rw && sy < rh) {
      const index = sy * rw + sx;
      state.density[index]++;
      state.flameColor[index] += color;
    }
  }
  state.orbit = [x, y, color];
  state.samples += count;
  if (count || state.paintedHue !== frame.hue) {
    const data = state.image.data,
      lut = state.lut;
    const exposure = 1 / Math.log1p(Math.max(8, (state.samples / length) * 24));
    for (let i = 0, pixel = 0; i < length; i++, pixel += 4) {
      const n = state.density[i];
      const luminosity = Math.log1p(n) * exposure;
      const index = n
        ? (clamp(0.18 + 0.76 * luminosity + (0.23 * state.flameColor[i]) / n) * 255) | 0
        : 0;
      const rgb = lut[index];
      data[pixel] = rgb[0];
      data[pixel + 1] = rgb[1];
      data[pixel + 2] = rgb[2];
      data[pixel + 3] = 255;
    }
    state.raster.ctx.putImageData(state.image, 0, 0);
    state.paintedHue = frame.hue;
  }
  atmosphere(ctx, w, h, frame.pal, frame.stars, t, energy);
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(0.09 * Math.sin(t * 0.23) + 0.015 * mid);
  const s = zoom * (1 + 0.08 * bass);
  ctx.scale(s, s);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = Math.min(1, energy * (0.88 + 0.12 * treble));
  ctx.drawImage(canvas, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function seedReaction(state, rw, rh, alternate) {
  const n = rw * rh;
  state.U = new Float32Array(n).fill(1);
  state.V = new Float32Array(n);
  state.nextU = new Float32Array(n);
  state.nextV = new Float32Array(n);
  const random = randomSource(alternate ? 629 : 1819);
  const centers = Array.from({ length: alternate ? 54 : 23 }, () => [
    random() * rw,
    random() * rh,
    0.7 + 1.8 * random(),
  ]);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const sx = x / rh,
        sy = y / rh;
      const warp = 1.65 * Math.sin(sx * 9 + sy * 3.6) + 2.1 * Math.cos(sy * 5 - sx * 7);
      const ridges = Math.cos(sx * 32 + warp * 3.1 + 1.4 * Math.sin(sy * 23 + warp));
      const active = alternate
        ? centers.some(([cx, cy, rad]) => (x - cx) ** 2 + (y - cy) ** 2 < (rad * rad * rh) / 4)
        : ridges > 0.19 && Math.cos(sx * 9 + sy * 8) + Math.sin(sy * 12) > -1;
      if (active) {
        const i = y * rw + x;
        state.U[i] = 0.4 + 0.08 * random();
        state.V[i] = 0.36 + 0.18 * random();
      }
    }
  }
}

function stepReaction(state, rw, rh, feed, kill) {
  const { U, V, nextU, nextV } = state;
  for (let y = 0; y < rh; y++) {
    const up = ((y + rh - 1) % rh) * rw,
      down = ((y + 1) % rh) * rw,
      row = y * rw;
    for (let x = 0; x < rw; x++) {
      const i = row + x,
        left = row + (x ? x - 1 : rw - 1),
        right = row + (x + 1 === rw ? 0 : x + 1);
      const u = U[i],
        v = V[i],
        uvv = u * v * v;
      const lapU = U[up + x] + U[down + x] + U[left] + U[right] - 4 * u;
      const lapV = V[up + x] + V[down + x] + V[left] + V[right] - 4 * v;
      nextU[i] = clamp(u + 0.19 * lapU - uvv + feed * (1 - u));
      nextV[i] = clamp(v + 0.095 * lapV + uvv - (feed + kill) * v);
    }
  }
  state.U = nextU;
  state.nextU = U;
  state.V = nextV;
  state.nextV = V;
}

function reaction(ctx, frame, state, alternate) {
  const { w, h, dt, energy, zoom, bass, mid, motion } = frame;
  const ratio = w / h;
  const { canvas } = raster(state, ctx.canvas, ratio, Math.min(310, w), Math.min(176, h));
  const rw = canvas.width,
    rh = canvas.height;
  const first = !state.U;
  if (first) {
    seedReaction(state, rw, rh, alternate);
    state.stepsOwed = 0;
  }
  const feed = (alternate ? 0.035 : 0.031) + 0.0025 * bass;
  const kill = (alternate ? 0.063 : 0.059) + 0.0009 * mid;
  state.stepsOwed += dt * (7 + 50 * motion);
  const steps = first ? 18 : Math.min(8, Math.floor(state.stepsOwed));
  if (!first) state.stepsOwed -= steps;
  for (let step = 0; step < steps; step++) stepReaction(state, rw, rh, feed, kill);
  const data = state.image.data,
    lut = state.lut;
  for (let y = 0, pixel = 0; y < rh; y++) {
    const sy = ((Math.floor((y - rh / 2) / zoom + rh / 2) % rh) + rh) % rh;
    for (let x = 0; x < rw; x++, pixel += 4) {
      const sx = ((Math.floor((x - rw / 2) / zoom + rw / 2) % rw) + rw) % rw;
      const i = sy * rw + sx;
      const value = state.V[i];
      const edge = value - state.V[((sy + rh - 1) % rh) * rw + ((sx + rw - 1) % rw)];
      const light = Math.max(
        0,
        value * (alternate ? 1.2 : 0.97) + Math.pow(Math.abs(edge), 0.66) * 2.05 + edge,
      );
      const col = lut[Math.round(clamp(light * energy) * 255)];
      data[pixel] = col[0];
      data[pixel + 1] = col[1];
      data[pixel + 2] = col[2];
      data[pixel + 3] = 255;
    }
  }
  paintRaster(ctx, state, w, h);
}

function polygons(ctx, frame, state) {
  const { w, h, t, dt, energy, zoom, bass, mid, treble, pal, stars } = frame;
  if (!state.layers) state.layers = [];
  if (!state.layers.length || (dt > 0 && t - state.layers[state.layers.length - 1].phase >= 0.032)) {
    const n = state.layers.length ? 1 : 110;
    for (let i = 0; i < n; i++) {
      const phase = t - (n - i - 1) * 0.047;
      state.layers.push({ phase, bass, mid });
    }
    if (state.layers.length > 152) state.layers.shift();
  }
  atmosphere(ctx, w, h, pal, stars, t, energy);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const scale = Math.min(w / 2, h * 0.71) * zoom;
  ctx.scale(scale, scale);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < state.layers.length; i++) {
    const q = i / (state.layers.length - 1 || 1);
    const { phase, bass: b, mid: m } = state.layers[i];
    const angle = phase * 0.75 + 0.48 * Math.sin(phase * 0.55);
    const sides = 6,
      r = (0.16 + 0.57 * q) * (1 + b * 0.12);
    const cx = 0.14 * Math.sin(phase * 0.67 + q * 1.75);
    const cy = 0.105 * Math.cos(phase * 0.45 + q * 0.66);
    ctx.beginPath();
    for (let j = 0; j < sides; j++) {
      const a = angle + (TAU * j) / sides;
      const x = cx + (1.05 + m * 0.09) * r * Math.cos(a);
      const y = cy + 0.83 * r * Math.sin(a);
      if (j) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    const color = q < 0.65 ? blend(pal[0], pal[1], q / 0.65) : blend(pal[1], pal[2], (q - 0.65) / 0.35);
    ctx.strokeStyle = rgba(color, energy * (0.16 + 0.53 * q ** 2) * (0.8 + 0.2 * treble));
    ctx.lineWidth = Math.max(0.65 / scale, 0.0023);
    ctx.stroke();
  }
  ctx.restore();
}

export function createSynth(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('This visual engine needs a 2D canvas.');
  const stars = starMap(18802);
  let state = {},
    previous = null,
    oldW = 0,
    oldH = 0,
    previousTime,
    phase = 0;
  return {
    render(presetId, timeSeconds = 0, controls = {}, audio = {}) {
      const p = byId.get(presetId) ?? PRESETS[0];
      const w = canvas.width,
        h = canvas.height;
      if (!w || !h) return;
      const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
      const motion = clamp(controls.motion ?? defaults.motion);
      const dt = previousTime === undefined ? 0 : clamp(t - previousTime, 0, 0.15);
      if (p !== previous || w !== oldW || h !== oldH || t < previousTime) {
        state = {};
        phase = t * (0.12 + motion * 1.7);
      } else phase += dt * (0.12 + motion * 1.7);
      previous = p;
      previousTime = t;
      oldW = w;
      oldH = h;
      const hue = clamp(controls.hue ?? defaults.hue);
      if (hue !== state.hue) {
        state.hue = hue;
        state.pal = p.colors.map((col) => rotateColor(col, hue));
        state.lut = ramp(state.pal);
      }
      const frame = {
        w,
        h,
        dt,
        t: phase,
        hue,
        motion,
        pal: state.pal,
        stars,
        energy:
          0.19 +
          1.19 * clamp(controls.intensity ?? defaults.intensity) +
          0.17 * clamp(audio.level ?? 0),
        zoom: 0.68 + 0.64 * clamp(controls.scale ?? defaults.scale),
        bass: clamp(audio.bass ?? 0),
        mid: clamp(audio.mid ?? 0),
        treble: clamp(audio.treble ?? 0),
      };
      switch (p.family) {
        case 'Filament':
          filaments(ctx, frame, state, p.id === 'satin-orbit');
          break;
        case 'Feedback':
          feedback(ctx, frame, state, p.id === 'magnetic-north');
          break;
        case 'Interference':
          interference(ctx, frame, state, p.id === 'eclipse-array');
          break;
        case 'Fractal flame':
          flame(ctx, frame, state, p.id === 'ultraviolet');
          break;
        case 'Reaction diffusion':
          reaction(ctx, frame, state, p.id === 'blue-culture');
          break;
        case 'Polygon trails':
          polygons(ctx, frame, state);
          break;
      }
    },
    dispose() {
      state = {};
      previous = null;
      previousTime = undefined;
    },
  };
}
