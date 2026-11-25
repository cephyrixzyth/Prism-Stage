import { herbarium, julia } from './preset-native-flames.js';
import { monuments, porcelain } from './preset-native-fields.js';
import {
  TAU,
  between,
  direction,
  integer,
  motionTrack,
  positiveSeed,
  round,
  stops,
} from './preset-native-tools.js';

function weights(pairs) {
  const w = Array(10).fill(0);
  for (const [n, v] of pairs) w[n - 1] = v;
  return w;
}
function iris(c) {
  const l = c.layer(
      'rings',
      ['Diaphragm leaves', 'Triangular escapement', 'Octagonal aperture', 'Prismatic fan'][c.form],
    ),
    s = l.settings;
  Object.assign(s, {
    seed: positiveSeed(c),
    rings: integer(c, 78, 128),
    rate: [10, 17, 21, 27][c.motion],
    shapeHold: integer(c, 11, 28),
    mode: c.form === 3 ? 'filled' : 'outline',
    direction: c.form === 2 ? 'inward' : 'outward',
    rotation: ['sine', 'stepped', 'constant', 'sine'][c.form],
    centerMotion: c.form === 3 ? 'wander' : 'orbit',
    centerX: between(c, 0.46, 0.54),
    centerY: between(c, 0.46, 0.54),
    drift: between(c, 0.06, 0.3),
    damping: between(c, 0.62, 0.88),
    spin: between(c, 25, 63) * direction(c),
    spacing: between(c, 0.67, 1.58),
    aspect: between(c, 0.86, 1.37),
    erase: c.form !== 0,
    trail: between(c, 0.27, 0.49),
    cycle: 'mirror',
    cycleSpeed: [0.021, 0.054, 0.073, 0.105][c.motion],
    lineWidth: between(c, 1.2, 2.25),
    weights: weights(
      [
        [
          [5, 60],
          [6, 25],
          [9, 15],
        ],
        [
          [3, 85],
          [4, 15],
        ],
        [
          [8, 80],
          [4, 20],
        ],
        [
          [3, 44],
          [5, 43],
          [7, 13],
        ],
      ][c.form],
    ),
    palette: stops(c, [2, 4, 1, 3, 2, 4]),
  });
  l.tracks.push(
    motionTrack(c, 'engine.spacing', Math.max(0.32, s.spacing - 0.24), s.spacing + 0.31, 'bass', 0.016),
    motionTrack(c, 'engine.aspect', s.aspect - 0.1, s.aspect + 0.11),
  );
  return [l];
}
function sidereal(c) {
  const base = c.layer('rings', 'Star rows'),
    threads = c.layer('rings', 'Orbital tracer');
  const a = base.settings,
    b = threads.settings;
  const sides = [9, 6, 3, 8][c.form],
    offset = between(c, 0.024, 0.083) * direction(c);
  Object.assign(a, {
    seed: positiveSeed(c),
    mode: 'vertices',
    direction: 'outward',
    rotation: ['constant', 'sine', 'stepped', 'constant'][c.form],
    centerMotion: ['orbit', 'wander', 'jump', 'orbit'][c.form],
    shapeHold: integer(c, 14, 42),
    weights: weights([
      [sides, 80],
      [sides === 9 ? 7 : sides + 1, 20],
    ]),
    centerX: 0.5 + offset,
    centerY: between(c, 0.45, 0.55),
    damping: between(c, 0.32, 0.72),
    drift: between(c, 0.16, 0.44),
    rings: integer(c, 128, 182),
    spin: between(c, 30, 74) * direction(c),
    rate: [11, 17, 20, 29][c.motion],
    aspect: [1.25, 0.86, 1.12, 1][c.form] * between(c, 0.89, 1.19),
    spacing: between(c, 0.57, 1.53),
    lineWidth: between(c, 2.1, 3.4),
    erase: false,
    trail: between(c, 0.18, 0.4),
    cycle: 'loop',
    cycleSpeed: [0.018, 0.048, 0.071, 0.1][c.motion],
    palette: stops(c, [1, 4, 2, 3, 1, 4]),
  });
  Object.assign(b, {
    seed: 1 + (((c.seed ^ 0x4aab1e2c) >>> 0) % 2147483646),
    mode: c.form === 1 ? 'vertices' : 'outline',
    direction: 'inward',
    rotation: 'sine',
    centerMotion: 'orbit',
    weights: weights([[c.form === 2 ? 2 : sides, 100]]),
    centerX: 0.5 - offset,
    centerY: 1 - a.centerY,
    drift: between(c, 0.08, 0.25),
    rings: integer(c, 24, 47),
    rate: [9, 14, 20, 25][c.motion],
    shapeHold: 30,
    spin: -a.spin * 0.47,
    spacing: between(c, 0.83, 1.55),
    aspect: a.aspect * 0.89,
    lineWidth: c.form === 1 ? 3.6 : 1.1,
    erase: true,
    cycle: 'mirror',
    cycleSpeed: -a.cycleSpeed * 0.58,
    palette: stops(c, [3, 1, 2, 4, 2]),
  });
  threads.opacity = c.form === 1 ? 0.75 : 0.44;
  threads.blend = 'screen';
  base.tracks.push(
    motionTrack(c, 'engine.centerY', Math.max(0.12, a.centerY - 0.075), a.centerY + 0.07),
  );
  threads.tracks.push(motionTrack(c, 'engine.spacing', 0.68, 1.53, 'treble', 0.024));
  return [base, threads];
}

function mark(list, x, y, r) {
  if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) list.push([round(x), round(y), round(r)]);
}
function chemical(c, l, estuary = false) {
  const s = l.settings,
    params = (
      estuary
        ? [
            [0.026, 0.051],
            [0.0367, 0.0649],
            [0.0545, 0.062],
            [0.046, 0.062],
          ]
        : [
            [0.0367, 0.0649],
            [0.0545, 0.062],
            [0.078, 0.061],
            [0.029, 0.055],
          ]
    )[c.form];
  Object.assign(s, {
    feed: params[0] + between(c, -0.0006, 0.0006),
    kill: params[1] + between(c, -0.0004, 0.0004),
    du: between(c, 0.152, 0.173),
    dv: between(c, 0.072, 0.085),
    rate: [0.47, 0.82, 1.22, 1.65][c.motion],
    contrast: between(c, 1.22, 1.72),
    seed: 1 + (c.seed % 999998),
    population: 0,
    grid: 150,
    boundary: c.form % 2 ? 'sealed' : 'wrap',
    view: estuary ? 'contours' : ['density', 'relief', 'contours', 'relief'][c.form],
    ink: c.palette.colors[0],
    mid: c.palette.colors[2],
    light: c.palette.colors[4],
    marks: [],
  });
  l.tracks.push(motionTrack(c, 'engine.contrast', s.contrast * 0.82, s.contrast * 1.16, 'mid', 0.023));
  return s;
}
function petri(c) {
  const l = c.layer(
      'reaction',
      ['Spore spiral', 'Anemone beds', 'Honeycomb culture', 'Seed pearls'][c.form],
    ),
    s = chemical(c, l);
  const phase = between(c, 0, TAU),
    n = integer(c, 44, 67);
  if (c.form === 0) {
    const spread = between(c, 0.34, 0.46),
      golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const r = spread * Math.sqrt(i / n),
        a = phase + golden * i;
      mark(s.marks, 0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a), between(c, 0.012, 0.034));
    }
  } else if (c.form === 1) {
    const patches = integer(c, 4, 7);
    for (let j = 0; j < patches; j++) {
      const a = phase + (j * TAU) / patches,
        cx = 0.5 + 0.26 * Math.cos(a),
        cy = 0.5 + 0.28 * Math.sin(a),
        petals = integer(c, 5, 9);
      mark(s.marks, cx, cy, 0.046);
      for (let i = 0; i < petals; i++) {
        const t = a + (TAU * i) / petals;
        mark(s.marks, cx + 0.092 * Math.cos(t), cy + 0.11 * Math.sin(t), between(c, 0.016, 0.033));
      }
    }
  } else if (c.form === 2) {
    const rows = integer(c, 5, 8),
      cols = integer(c, 7, 11);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const px = (0.6 + x + 0.42 * (y % 2)) / cols,
          py = (0.5 + y) / rows;
        mark(
          s.marks,
          px + 0.022 * Math.sin(phase + 5 * py),
          py + 0.022 * Math.cos(phase + 4 * px),
          between(c, 0.018, 0.046),
        );
      }
  } else {
    const patches = integer(c, 7, 11);
    for (let j = 0; j < patches; j++) {
      const cx = between(c, 0.09, 0.91),
        cy = between(c, 0.14, 0.86),
        count = integer(c, 3, 7),
        r = between(c, 0.045, 0.1);
      mark(s.marks, cx, cy, 0.028);
      for (let i = 0; i < count; i++) {
        const a = phase + (TAU * i) / count;
        mark(s.marks, cx + r * Math.cos(a), cy + r * Math.sin(a), between(c, 0.013, 0.035));
      }
    }
  }
  return [l];
}
function estuary(c) {
  const layer = c.layer('reaction', 'Intertidal contours'),
    sediment = c.layer('reaction', 'Sediment relief');
  const s = chemical(c, layer, true),
    p = chemical(c, sediment, true);
  const phase = between(c, 0, TAU),
    ripple = between(c, 2.6, 4.7),
    lanes = integer(c, 3, 5);
  for (let line = 0; line < lanes; line++) {
    const u = (line + 0.5) / lanes,
      count = integer(c, 17, 27);
    for (let i = 0; i < count; i++) {
      const v = (i + 0.35) / count;
      let x, y;
      if (c.form === 0) {
        x = v;
        y = 0.17 + 0.64 * u + 0.1 * Math.sin(phase + v * ripple + u);
      } else if (c.form === 1) {
        x = 0.5 + (u - 0.5) * (0.12 + v * 0.9) + 0.065 * Math.sin(phase + v * 5);
        y = 0.05 + v * 0.91;
      } else if (c.form === 2) {
        const t = v * TAU,
          r = 0.09 + 0.34 * u + 0.028 * Math.cos(3 * t + phase);
        x = 0.5 + r * Math.cos(t);
        y = 0.5 + r * Math.sin(t);
      } else {
        x = v;
        y =
          0.5 +
          (u - 0.5) * 0.67 +
          0.11 * Math.sin(phase + v * 8 + u * 3) +
          0.033 * Math.cos(v * 14 - u);
      }
      mark(s.marks, x, y, between(c, 0.012, 0.029));
      if (i % 2 === 0)
        mark(
          p.marks,
          x + between(c, -0.021, 0.021),
          y + between(c, -0.04, 0.04),
          between(c, 0.018, 0.039),
        );
    }
  }
  Object.assign(p, {
    grid: 96,
    seed: 1 + (((c.seed ^ 0x43e913) >>> 0) % 999998),
    view: 'relief',
    ink: '#000000',
    mid: c.palette.colors[1],
    light: c.palette.colors[3],
    feed: 0.0545,
    kill: 0.062,
    rate: s.rate * 0.8,
    contrast: 1.55,
  });
  sediment.blend = 'screen';
  sediment.opacity = between(c, 0.43, 0.62);
  return [layer, sediment];
}

export const collections = [
  {
    slug: 'iris-machines',
    title: 'Iris Machines',
    description:
      'Rotating shutters, escapements and prismatic fans assembled from propagating polygon outlines.',
    tags: ['geometric', 'polygons', 'kinetic'],
    engines: ['rings'],
    forms: ['Diaphragm leaves', 'Triangular escapement', 'Octagonal aperture', 'Prismatic fan'],
    build: iris,
  },
  {
    slug: 'sidereal-loom',
    title: 'Sidereal Loom',
    description:
      'Independent point rows and orbital tracers weave eclipses, nets and moving constellations.',
    tags: ['particles', 'orbits', 'layered'],
    engines: ['rings'],
    forms: ['Meridian net', 'Double constellation', 'Meteor skein', 'Orbital spindle'],
    build: sidereal,
  },
  {
    slug: 'fern-archives',
    title: 'Fern Archives',
    description:
      'Contracting affine branches grow pressed fern fronds, coral crowns, seed wings and radial bracts.',
    tags: ['botanical', 'fractal', 'flame'],
    engines: ['flame'],
    forms: ['Pressed pinnae', 'Coral branches', 'Radial bracts', 'Curled seed wing'],
    build: herbarium,
  },
  {
    slug: 'julia-jewels',
    title: 'Julia Jewels',
    description:
      'Stochastic Julia roots and weighted affine facets cut luminous planar flame attractors.',
    tags: ['fractal', 'julia', 'flame'],
    engines: ['flame'],
    forms: ['Triskelion fire', 'Twin cabochons', 'Star sapphire', 'Braided geode'],
    build: julia,
  },
  {
    slug: 'folded-monuments',
    title: 'Folded Monuments',
    description:
      'Carved Mandelboxes, perforated Menger keeps and orbital structures catch moving directional light.',
    tags: ['3D', 'architecture', 'fractal'],
    engines: ['field'],
    forms: ['Perforated keep', 'Portal courtyard', 'Broken astrolabe', 'Clipped observatory'],
    build: monuments,
  },
  {
    slug: 'porcelain-currents',
    title: 'Porcelain Currents',
    description:
      'Formula-built fired clay, twisted spindles, perforated gyroid lanterns and hollow carved shells.',
    tags: ['3D', 'sculpture', 'formula'],
    engines: ['field'],
    forms: ['Fluted amphora', 'Braided spindle', 'Perforated lantern', 'Undulant shell'],
    build: porcelain,
  },
  {
    slug: 'petri-gardens',
    title: 'Petri Gardens',
    description:
      'Gray–Scott chemistry evolves phyllotactic seeds, rosettes, hexagonal colonies and pearl clusters.',
    tags: ['organic', 'chemistry', 'growth'],
    engines: ['reaction'],
    forms: ['Spore spiral', 'Anemone beds', 'Honeycomb culture', 'Seed pearls'],
    build: petri,
  },
  {
    slug: 'estuary-charts',
    title: 'Estuary Charts',
    description:
      'Two layered chemical fields trace evolving tidal fans, island contours and braided river channels.',
    tags: ['topography', 'chemistry', 'layered'],
    engines: ['reaction'],
    forms: ['Tidal terraces', 'Delta fan', 'Island soundings', 'Braided channels'],
    build: estuary,
  },
];
