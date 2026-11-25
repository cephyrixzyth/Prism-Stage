import {
  buildForm,
  clamp,
  colorAt,
  element,
  targets,
  validStops,
  validateOptions,
} from './lab-form.js';
import { cyclicLattice, waveTank } from './kinetic-grid.js';
import { flock, pendulums } from './kinetic-particles.js';

export const SYSTEMS = {
  waves: {
    name: 'Wave tank',
    create: waveTank,
    layouts: {
      crossing: 'Crossing sources',
      slits: 'Double slit',
      islands: 'Reflecting islands',
      rain: 'Rain bursts',
    },
  },
  flock: {
    name: 'Flock',
    create: flock,
    layouts: {
      gyre: 'Vortex',
      binary: 'Counterrotating pair',
      river: 'Meandering current',
      confluence: 'Opposing flocks',
    },
  },
  pendulum: {
    name: 'Double pendulums',
    create: pendulums,
    layouts: {
      fan: 'Shared pivot',
      arcade: 'Hanging arcade',
      mirrors: 'Mirrored pivots',
      cascade: 'Staggered cascade',
    },
  },
  cells: {
    name: 'Cyclic lattice',
    create: cyclicLattice,
    layouts: {
      fronts: 'Competing fronts',
      hex: 'Hexagonal spiral',
      diamond: 'Diamond neighborhood',
      seams: 'Opposing seams',
    },
  },
};
const factoryColors = ['#081727', '#1c4e64', '#29a59b', '#dfbc68', '#fff3c7'];
// Each physical parameter has its display label, range, step and starting value.
const physics = {
  waves: [
    ['waveTravel', 'Propagation coefficient', 0.05, 0.46, 0.01, 0.33],
    ['waveDamping', 'Damping multiplier', 0.1, 4, 0.05, 1],
    ['driveFrequency', 'Drive frequency multiplier', 0.25, 3, 0.05, 1],
  ],
  flock: [
    ['neighborRadius', 'Neighbor radius', 0.05, 0.35, 0.01, 0.18],
    ['separation', 'Separation force', 0, 3, 0.05, 1],
  ],
  pendulum: [
    ['gravity', 'Gravity multiplier', 0.2, 2.5, 0.05, 1],
    ['lowerRod', 'Lower rod length multiplier', 0.45, 1.5, 0.05, 1],
  ],
  cells: [
    ['seedNoise', 'Initial phase disorder', 0, 0.65, 0.01, 0.16],
    ['threshold', 'Neighbors to advance (0 = automatic)', 0, 4, 1, 0],
  ],
};
const parameters = Object.values(physics).flat();
const physicsDefaults = Object.fromEntries(parameters.map(([key, , , , , initial]) => [key, initial]));
const limits = {
  ...Object.fromEntries(parameters.map(([key, label, min, max, step]) => [key, [min, max, step]])),
  seed: [1, 65535, 1],
  rate: [0, 3, 0.01],
  detail: [0, 1, 0.01],
  coupling: [0, 1, 0.01],
  response: [0, 2, 0.01],
};
export function kineticDefaults() {
  return {
    ...physicsDefaults,
    solver: 'waves',
    layout: 'crossing',
    seed: 173,
    rate: 1,
    detail: 0.6,
    coupling: 0.57,
    response: 0.42,
    palette: factoryColors.map((color, i) => ({ color, at: i / (factoryColors.length - 1) })),
  };
}
export function validateKinetics(value) {
  const s = validateOptions(value, kineticDefaults(), limits, { solver: Object.keys(SYSTEMS) });
  const layout = value.layout ?? Object.keys(SYSTEMS[s.solver].layouts)[0];
  if (!Object.hasOwn(SYSTEMS[s.solver].layouts, layout))
    throw Error('Choose a layout for the selected kinetic system.');
  return { ...s, layout, palette: validStops(value.palette ?? s.palette) };
}
function seeded(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const motion = targets(
  { rate: 'Simulation speed', response: 'Audio force' },
  limits,
  kineticDefaults(),
);
function editor(host, initial, edit) {
  const form = buildForm(host, initial, validateKinetics, edit);
  const box = form.group('Dynamics');
  const solver = form.select(
    box,
    'solver',
    'System',
    Object.fromEntries(Object.entries(SYSTEMS).map(([k, v]) => [k, v.name])),
  );
  const layout = element('select');
  layout.dataset.param = 'layout';
  form.row(box, 'Arrangement', layout);
  let lastSolver;
  form.bindings.push((s) => {
    if (lastSolver !== s.solver) {
      layout.replaceChildren(
        ...Object.entries(SYSTEMS[s.solver].layouts).map(([k, v]) => new Option(v, k)),
      );
      lastSolver = s.solver;
    }
    layout.value = s.layout;
  });
  solver.onchange = () =>
    form.change({ solver: solver.value, layout: Object.keys(SYSTEMS[solver.value].layouts)[0] });
  layout.onchange = () => form.change({ layout: layout.value });
  for (const [key, label] of Object.entries({
    rate: 'Simulation speed',
    detail: 'Population / grid detail',
    coupling: 'Coupling',
    response: 'Audio force',
  }))
    form.range(box, key, label, limits[key]);
  const seed = element('input');
  seed.type = 'number';
  seed.dataset.param = 'seed';
  seed.min = 1;
  seed.max = 65535;
  seed.step = 1;
  form.row(box, 'Initial seed', seed);
  seed.onchange = () => form.change({ seed: seed.valueAsNumber });
  form.bindings.push((s) => {
    seed.value = s.seed;
  });
  for (const [id, fields] of Object.entries(physics)) {
    const advanced = form.group(SYSTEMS[id].name + ' parameters');
    for (const [key, label] of fields) form.range(advanced, key, label, limits[key]);
    form.bindings.push((s) => {
      advanced.hidden = s.solver !== id;
    });
  }
  form.palette(form.group('Color gradient'));
  form.sync();
  return () => form.dispose();
}
function player(canvas, initial, prepared, options = {}) {
  let settings = initial,
    system,
    table,
    css,
    last = null,
    remainder = 0;
  const work = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
  work.width = Math.max(1, Math.round(canvas.width * scale));
  work.height = Math.max(1, Math.round(canvas.height * scale));
  const pen = work.getContext('2d', { alpha: false }),
    out = canvas.getContext('2d', { alpha: false });
  function colors() {
    table = new Uint8Array(256 * 3);
    css = [];
    for (let i = 0; i < 256; i++) {
      const rgb = colorAt(settings.palette, i / 255);
      table.set(rgb, i * 3);
      css.push('rgb(' + rgb.join(',') + ')');
    }
  }
  function reset() {
    system = SYSTEMS[settings.solver].create(work, settings, seeded(settings.seed));
    for (let i = 0; i < system.warmup; i++) system.step(0);
    remainder = 0;
    last = null;
  }
  colors();
  reset();
  return {
    setSettings(next) {
      const restart = ['solver', 'layout', 'detail', 'coupling', 'seed'].some(
        (key) => settings[key] !== next[key],
      );
      const physicsChanged = physics[next.solver].some(([key]) => settings[key] !== next[key]);
      const recolor = JSON.stringify(next.palette) !== JSON.stringify(settings.palette);
      settings = next;
      if (recolor) colors();
      if (restart || physicsChanged) reset();
    },
    render(t, controls, audio, animated = {}) {
      if (last !== null && t < last) reset();
      // Offline frame sequences advance the full interval, including low frame rates.
      const elapsed = Math.max(0, t - (last ?? 0));
      const dt = options.offline ? elapsed : Math.min(elapsed, 0.25);
      last = t;
      const force = clamp((audio?.bass ?? 0) * (animated.response ?? settings.response), 0, 2);
      remainder += dt * 36 * (animated.rate ?? settings.rate) * (0.45 + 1.375 * controls.motion);
      // Frame subdivisions can leave a whole simulation tick just below an integer.
      const steps = Math.floor(remainder + 1e-9);
      for (let i = 0; i < steps; i++) system.step(force);
      remainder = Math.max(0, remainder - steps);
      system.draw(pen, table, css);
      out.fillStyle = css[0];
      out.fillRect(0, 0, canvas.width, canvas.height);
      const zoom = 0.65 + 0.7 * controls.scale,
        w = canvas.width * zoom,
        h = canvas.height * zoom;
      const brightness = 0.61 + 0.6 * controls.intensity;
      out.filter =
        controls.hue || Math.abs(brightness - 1) > 0.004
          ? 'hue-rotate(' + controls.hue * 360 + 'deg) brightness(' + brightness + ')'
          : 'none';
      out.drawImage(work, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      out.filter = 'none';
    },
    dispose() {
      work.width = work.height = 1;
    },
  };
}
export const kineticLab = {
  id: 'kinetics',
  title: 'Kinetic systems',
  defaults: kineticDefaults,
  validate: validateKinetics,
  motionTargets: motion,
  mountEditor: editor,
  createPlayer: player,
};
