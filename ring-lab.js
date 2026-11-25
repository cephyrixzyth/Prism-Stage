import {
  buildForm,
  clamp,
  colorAt,
  copy,
  dragSurface,
  element,
  targets,
  validStops,
  validateOptions,
  withMotion,
} from './lab-form.js';

const TAU = Math.PI * 2;
const base = {
  mode: 'outline',
  direction: 'outward',
  rotation: 'sine',
  centerMotion: 'orbit',
  cycle: 'loop',
  weights: [0, 0, 15, 2, 4, 54, 0, 12, 0, 3],
  seed: 4189,
  rings: 92,
  rate: 18,
  shapeHold: 18,
  centerX: 0.5,
  centerY: 0.5,
  drift: 0.24,
  damping: 0.68,
  spin: 40,
  spacing: 1.15,
  aspect: 1,
  trail: 0.5,
  erase: true,
  cycleSpeed: 0.08,
  lineWidth: 1.25,
  palette: [
    { at: 0, color: '#12bba8' },
    { at: 0.34, color: '#07394c' },
    { at: 0.66, color: '#f9b262' },
    { at: 1, color: '#fcda99' },
  ],
};
const limits = {
  seed: [1, 2147483647, 1],
  rings: [8, 240, 1],
  rate: [1, 60, 0.1],
  shapeHold: [1, 120, 1],
  centerX: [0.05, 0.95, 0.001],
  centerY: [0.05, 0.95, 0.001],
  drift: [0, 0.7, 0.01],
  damping: [0, 1, 0.01],
  spin: [-180, 180, 0.1],
  spacing: [0.3, 3, 0.01],
  aspect: [0.4, 2, 0.01],
  trail: [0, 1, 0.01],
  cycleSpeed: [-0.6, 0.6, 0.005],
  lineWidth: [0.25, 5, 0.05],
};
const choices = {
  mode: ['vertices', 'outline', 'filled'],
  direction: ['outward', 'inward'],
  rotation: ['constant', 'sine', 'stepped', 'still'],
  centerMotion: ['fixed', 'orbit', 'wander', 'jump'],
  cycle: ['loop', 'mirror', 'fixed'],
};
function validate(value) {
  const s = validateOptions(value, base, limits, choices, ['erase']);
  const weights = value.weights ?? base.weights;
  if (
    !Array.isArray(weights) ||
    weights.length !== 10 ||
    weights.some((x) => !Number.isInteger(x) || x < 0 || x > 100) ||
    !weights.some((x) => x > 0)
  )
    throw new Error('Set ten vertex weights from 0 to 100, including at least one positive weight.');
  s.weights = [...weights];
  s.palette = validStops(value.palette ?? base.palette);
  return s;
}
const rangeTargets = targets(
  {
    spin: 'Ring spin',
    rate: 'Propagation rate',
    spacing: 'Ring spacing',
    centerX: 'Emitter X',
    centerY: 'Emitter Y',
    drift: 'Center drift',
    damping: 'Center damping',
    cycleSpeed: 'Palette speed',
    aspect: 'Ring aspect',
    lineWidth: 'Stroke width',
  },
  limits,
  base,
);
function hash(seed, index) {
  let n = Math.imul(index | 0, 0x9e3779b1) ^ seed;
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const fract = (x) => x - Math.floor(x);
function sampleShape(weights, total, seed, group) {
  let ticket = hash(seed, group) * total;
  for (let i = 0; i < weights.length; i++) {
    ticket -= weights[i];
    if (ticket < 0) return i + 1;
  }
  return 10;
}
function centerAt(s, t, axis) {
  const offset = axis === 0 ? s.centerX : s.centerY;
  if (s.centerMotion === 'fixed') return offset;
  const seed = s.seed + 811 * axis;
  const phase = TAU * hash(seed, 467),
    speed = axis === 0 ? 0.48 : 0.39;
  let v;
  if (s.centerMotion === 'orbit') {
    const damp = 1 / (1 + 1.9 * s.damping);
    v = Math.sin(t * speed + phase - Math.atan(s.damping)) * Math.cos(t * 0.19 + phase * 0.7) * damp;
  } else {
    const position = t * speed + phase,
      n = Math.floor(position),
      f = fract(position);
    const current = hash(seed, n) * 2 - 1,
      previous = hash(seed, n - 1) * 2 - 1;
    const blend =
      s.centerMotion === 'jump'
        ? Math.min(1, f / (0.004 + 0.84 * s.damping))
        : (f * f * (3 - 2 * f)) / (1 + 0.8 * s.damping * (1 - f));
    v = previous + (current - previous) * blend;
  }
  return offset + 0.42 * s.drift * v;
}
function paletteIndex(s, age, birth, time, hue) {
  const phase = age * 0.78 + birth * 0.012 + hue + (s.cycle === 'fixed' ? 0 : time * s.cycleSpeed);
  if (s.cycle === 'mirror') return 1 - Math.abs(2 * fract(phase * 0.5) - 1);
  return fract(phase);
}
function drawHistory(ctx, s, time, c, a, table, strength) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const rate = s.rate * (0.38 + 1.55 * (c.motion ?? 0.4)),
    tick = time * rate;
  const whole = Math.floor(tick),
    phase = fract(tick),
    size = Math.min(w, h) * (0.38 + 0.39 * (c.scale ?? 0.5));
  const total = s.weights.reduce((x, y) => x + y, 0),
    intensity = 0.19 + 1.15 * (c.intensity ?? 0.65) + 0.18 * (a.level ?? 0);
  ctx.lineWidth = Math.max(0.5, (s.lineWidth * Math.min(w, h)) / 490);
  ctx.lineJoin = 'round';
  // Each depth slot reads the seed state emitted that many ticks earlier.
  // This indexed history also reproduces arbitrary seeks without replaying all preceding frames.
  for (let order = s.rings - 1; order >= 0; order--) {
    const i = s.direction === 'outward' ? order : s.rings - 1 - order;
    const birthTick = whole - i,
      birth = birthTick / rate,
      depth = (i + phase) / s.rings;
    const radiusFraction = s.direction === 'outward' ? depth : 1 - depth;
    const radius = (0.012 + 0.988 * radiusFraction ** s.spacing) * size * (1 + 0.075 * (a.bass ?? 0));
    const sides = sampleShape(s.weights, total, s.seed, Math.floor(birthTick / s.shapeHold));
    const cx = centerAt(s, birth, 0) * w,
      cy = centerAt(s, birth, 1) * h;
    const spin = (s.spin * Math.PI) / 180,
      seedAngle = TAU * hash(s.seed, 71);
    let angle = seedAngle;
    if (s.rotation === 'constant') angle += spin * (birth + 0.053 * i);
    if (s.rotation === 'sine')
      angle +=
        spin * (0.48 * birth + 0.82 * Math.sin(birth * 0.72) + 0.05 * i * Math.cos(birth * 0.47));
    if (s.rotation === 'stepped')
      angle += TAU * hash(s.seed ^ 53, Math.floor(birthTick / s.shapeHold)) + 0.044 * i * spin;
    const color = table[Math.round(paletteIndex(s, depth, birth, time, c.hue ?? 0) * 255)];
    const opacity = clamp(
      strength * intensity * (s.mode === 'filled' ? 0.22 : 0.8) * (0.78 + 0.22 * depth),
      0,
      1,
    );
    ctx.fillStyle = ctx.strokeStyle = 'rgba(' + color + ',' + opacity + ')';
    const dot = Math.max(1.1, ctx.lineWidth * (1.4 + (a.treble ?? 0)));
    ctx.beginPath();
    for (let vertex = 0; vertex < sides; vertex++) {
      const phi = angle + (TAU * vertex) / sides;
      const px = cx + radius * Math.cos(phi) * s.aspect,
        py = cy + (radius * Math.sin(phi)) / Math.sqrt(s.aspect);
      if (s.mode === 'vertices' || sides === 1) ctx.rect(px - dot * 0.5, py - dot * 0.5, dot, dot);
      else if (vertex === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    if (s.mode === 'vertices' || sides === 1) {
      ctx.fill();
      continue;
    }
    if (sides > 2) ctx.closePath();
    if (s.mode === 'filled' && sides > 2) ctx.fill();
    ctx.stroke();
  }
}
function player(canvas, settings) {
  let s, table;
  const ctx = canvas.getContext('2d', { alpha: false });
  function setSettings(next) {
    s = validate(next);
    table = Array.from({ length: 256 }, (_, i) => colorAt(s.palette, i / 255).join(','));
  }
  setSettings(settings);
  return {
    setSettings,
    render(time = 0, controls = {}, audio = {}, animated) {
      const params = withMotion(s, rangeTargets, animated);
      ctx.fillStyle = '#03080e';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Erase redraws the current propagation wave; persistence reconstructs a bounded
      // series of preceding waves, so rewinding or resuming gives the same traces.
      if (!params.erase && params.trail > 0) {
        const snapshots = Math.ceil(params.trail * 8);
        for (let i = snapshots; i > 0; i--)
          drawHistory(
            ctx,
            params,
            time - i * 0.067,
            controls,
            audio,
            table,
            0.22 * (1 - i / (snapshots + 1)),
          );
      }
      drawHistory(ctx, params, time, controls, audio, table, 1);
    },
  };
}
const starters = {
  'Copper coil': base,
  'Vertex cloud': {
    ...base,
    mode: 'vertices',
    rings: 190,
    lineWidth: 3,
    centerMotion: 'wander',
    drift: 0.66,
    erase: false,
    trail: 0.85,
    weights: [3, 5, 8, 12, 20, 35, 54, 65, 88, 100],
  },
  'Paper iris': {
    ...base,
    mode: 'filled',
    rotation: 'constant',
    direction: 'inward',
    centerMotion: 'fixed',
    spin: -52,
    rings: 45,
    shapeHold: 65,
    weights: [0, 0, 50, 12, 0, 22, 0, 3, 0, 0],
    palette: [
      { at: 0, color: '#e1b8d5' },
      { at: 0.52, color: '#52329e' },
      { at: 1, color: '#ff9458' },
    ],
  },
};
function seededRecipe(seed) {
  let i = 0;
  const next = () => hash(seed, ++i);
  const h = () =>
    Math.floor(0x303030 + next() * 0xc7c7c7)
      .toString(16)
      .padStart(6, '0');
  return {
    ...copy(base),
    seed,
    spin: Math.round(next() * 260 - 130),
    rings: Math.round(45 + next() * 110),
    shapeHold: Math.round(6 + next() * 42),
    direction: next() > 0.35 ? 'outward' : 'inward',
    rotation: next() > 0.45 ? 'constant' : 'sine',
    spacing: 0.65 + next() * 1.4,
    drift: 0.08 + next() * 0.54,
    weights: Array.from({ length: 10 }, (_, j) => (j === 5 ? 20 : Math.floor(next() ** 3 * 100))),
    palette: [
      { at: 0, color: '#' + h() },
      { at: 0.47, color: '#' + h() },
      { at: 1, color: '#' + h() },
    ],
  };
}
function mountEditor(host, settings, onEdit, { previewCanvas } = {}) {
  const form = buildForm(host, settings, validate, onEdit);
  const scene = form.group('Ring design');
  form.starters(scene, starters);
  const seed = element('input');
  seed.type = 'number';
  Object.assign(seed, { min: 1, max: 2147483647, step: 1 });
  form.row(scene, 'Seed', seed);
  seed.onchange = () => form.change({ seed: seed.valueAsNumber });
  form.bindings.push((s) => {
    seed.value = s.seed;
  });
  const replay = element('button', 'Build from seed'),
    next = element('button', 'Next seed');
  for (const b of [replay, next]) {
    b.type = 'button';
    scene.append(b);
  }
  replay.onclick = () => form.change(seededRecipe(form.get().seed));
  next.onclick = () => form.change(seededRecipe((form.get().seed % 2147483647) + 1));
  const geometry = form.group('Geometry');
  form.select(geometry, 'mode', 'Draw mode', {
    outline: 'Outline',
    vertices: 'Vertices',
    filled: 'Filled',
  });
  form.range(geometry, 'rings', 'Ring count', limits.rings);
  form.range(geometry, 'shapeHold', 'Shape hold', limits.shapeHold, ' ticks');
  const group = element('div');
  group.className = 'rf-weights';
  geometry.append(element('small', 'Relative draw weight by number of vertices'), group);
  for (let i = 0; i < 10; i++) {
    const input = element('input');
    input.type = 'number';
    Object.assign(input, { min: 0, max: 100, step: 1 });
    input.dataset.vertices = i + 1;
    const label = element('label', i + 1 + '');
    input.setAttribute('aria-label', 'Weight for ' + (i + 1) + ' vertices');
    label.append(input);
    group.append(label);
    input.onchange = () => {
      const weights = [...form.get().weights];
      weights[i] = input.valueAsNumber;
      form.change({ weights });
    };
    form.bindings.push((s) => {
      input.value = s.weights[i];
    });
  }
  form.range(geometry, 'aspect', 'Aspect', limits.aspect);
  form.range(geometry, 'lineWidth', 'Stroke width', limits.lineWidth);
  const wave = form.group('Propagation');
  form.select(wave, 'direction', 'Direction', { outward: 'Outward', inward: 'Inward' });
  form.range(wave, 'rate', 'Emission rate', limits.rate, ' /s');
  form.range(wave, 'spacing', 'Radial spacing', limits.spacing);
  form.select(wave, 'rotation', 'Rotation', {
    constant: 'Constant',
    sine: 'Oscillating',
    stepped: 'Stepped',
    still: 'Still',
  });
  form.range(wave, 'spin', 'Angular speed', limits.spin, '°/s');
  form.check(wave, 'erase', 'Erase previous wave');
  form.range(wave, 'trail', 'Trail persistence', limits.trail);
  const emitter = form.group('Emitter');
  form.select(emitter, 'centerMotion', 'Center motion', {
    fixed: 'Fixed',
    orbit: 'Orbit',
    wander: 'Wander',
    jump: 'Jump',
  });
  dragSurface(
    form,
    emitter,
    'Move ring center',
    previewCanvas,
    (s) => [s.centerX, s.centerY],
    (x, y) => form.change({ centerX: clamp(x, 0.05, 0.95), centerY: clamp(y, 0.05, 0.95) }),
  );
  for (const [key, name] of [
    ['centerX', 'Emitter X'],
    ['centerY', 'Emitter Y'],
    ['drift', 'Drift radius'],
    ['damping', 'Damping'],
  ])
    form.range(emitter, key, name, limits[key]);
  const colors = form.group('Palette');
  form.palette(colors);
  form.select(colors, 'cycle', 'Cycle', { loop: 'Loop', mirror: 'Mirror', fixed: 'Fixed phase' });
  form.range(colors, 'cycleSpeed', 'Cycle speed', limits.cycleSpeed, ' /s');
  form.sync();
  return () => form.dispose();
}
export const ringLab = {
  id: 'rings',
  title: 'Zone rings',
  defaults: () => copy(base),
  validate,
  motionTargets: rangeTargets,
  mountEditor,
  createPlayer: player,
};
