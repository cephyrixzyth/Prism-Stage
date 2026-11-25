import { pressDecks, orbitalDecks } from './preset-audio-milk.js';
import { arcade, oscilloscope, tessera, polar, loom, strata, grade } from './preset-audio-shaders.js';

function colorInputs(palette) {
  const labels = ['ground', 'shade', 'bodyInk', 'signalInk', 'highlight'];
  return Object.fromEntries(
    palette.colors.map((value, i) => [
      labels[i],
      [...[1, 3, 5].map((k) => parseInt(value.slice(k, k + 2), 16) / 255), 1],
    ]),
  );
}

function keyed(target, duration, points, band, amount) {
  return {
    target: 'engine.' + target,
    band,
    amount,
    keys: points.map(([fraction, v, curve = 'smooth']) => ({ t: fraction * duration, v, curve })),
  };
}

// Drift breathes slowly, Orbit rolls the coordinate frame, Pulse opens and closes
// the silhouette, and Surge builds density. Every track also has an editable audio route.
function shaderBank({ slug, title, description, tags, forms, source, counts, tiltRange, band }) {
  return {
    slug,
    title,
    description,
    tags,
    forms,
    engines: ['shader'],
    build({ form, palette, motion, duration, rand, layer }) {
      const plate = layer('shader', forms[form]);
      const repeats = Math.min(22, counts[form] + Math.floor(rand() * 5)),
        bend = 0.24 + 0.34 * rand(),
        weight = 0.55 + 0.75 * rand(),
        tilt = (rand() - 0.5) * tiltRange;
      plate.settings = {
        source,
        values: {
          form,
          repeats,
          bend,
          weight,
          tilt,
          origin: 6.27 * rand(),
          travel: [0.22, 0.62, 1.03, 1.72][motion] * (0.84 + 0.32 * rand()),
          ...colorInputs(palette),
        },
      };
      if (motion === 0) {
        plate.tracks = [
          keyed(
            'weight',
            duration,
            [
              [0, weight],
              [0.52, weight + 0.47],
              [1, weight],
            ],
            band,
            0.06,
          ),
        ];
      } else if (motion === 1) {
        const turn = Math.min(0.42, tiltRange * 0.47);
        plate.tracks = [
          keyed(
            'tilt',
            duration,
            [
              [0, tilt],
              [0.25, tilt + turn],
              [0.75, tilt - turn],
              [1, tilt],
            ],
            band,
            0.024,
          ),
        ];
      } else if (motion === 2) {
        plate.tracks = [
          keyed(
            'bend',
            duration,
            [
              [0, bend],
              [0.15, bend + 0.22],
              [0.36, bend],
              [0.57, bend + 0.28],
              [0.77, bend - 0.1],
              [1, bend],
            ],
            band,
            0.13,
          ),
        ];
      } else {
        plate.tracks = [
          keyed(
            'repeats',
            duration,
            [
              [0, repeats],
              [0.28, repeats + 1],
              [0.7, Math.min(24, repeats + 4)],
              [1, repeats],
            ],
            band,
            0.06,
          ),
          keyed(
            'weight',
            duration,
            [
              [0, weight],
              [0.64, weight + 0.46],
              [1, weight],
            ],
            'level',
            0.045,
          ),
        ];
      }
      return [plate];
    },
  };
}

function milkBank({ slug, title, description, forms, tags, decks, masks, folds, companion }) {
  return {
    slug,
    title,
    description,
    forms,
    tags,
    engines: ['milk', 'shader'],
    build({ form, palette, motion, duration, rand, layer }) {
      const mixer = layer('milk', forms[form] + ' feedback');
      const ink = layer('shader', palette.name + ' ink and folds');
      const mix = 0.25 + rand() * 0.23,
        softness = 0.06 + rand() * 0.31,
        angle = Math.round(-96 + rand() * 192);
      const reverse = rand() > 0.5,
        spread = 0.16 + 0.12 * rand(),
        accent = ['mid', 'treble', 'bass', 'level'][motion];
      const b = (form + companion[motion]) % decks.length;
      mixer.settings = {
        version: 1,
        decks: [{ ...decks[form] }, { ...decks[b] }],
        mix,
        softness,
        angle,
        reverse,
        mode: masks[(form + motion) % masks.length],
        beat: ['off', 'pulse', 'pulse', 'switch'][motion],
        sensitivity: 0.42 + rand() * 0.41,
        beatDepth: [0.24, 0.26, 0.56, 0.69][motion],
        switchEvery: [8, 4, 2, 2][motion],
      };
      const poses =
        motion === 2
          ? [
              [0, mix],
              [0.18, mix + spread],
              [0.36, mix],
              [0.63, mix + spread * 1.3],
              [1, mix],
            ]
          : [
              [0, mix],
              [0.5, mix + spread],
              [1, mix],
            ];
      mixer.tracks = [keyed('mix', duration, poses, accent, 0.08)];
      const axis = (rand() - 0.5) * 0.46;
      ink.settings = {
        source: grade,
        values: { ...colorInputs(palette), fold: folds[form], axis, bias: 0.94 + rand() * 0.38 },
      };
      ink.tracks = [
        keyed(
          'axis',
          duration,
          [
            [0, axis],
            [0.53, axis + [0.046, 0.22, 0.083, 0.16][motion]],
            [1, axis],
          ],
          'treble',
          0.019,
        ),
      ];
      return [mixer, ink];
    },
  };
}

export const collections = [
  milkBank({
    slug: 'echo-forge',
    title: 'Echo Forge',
    description:
      'Feed rotating dies, serrated carriers and shaped waveforms through two brushed-metal feedback decks.',
    tags: ['audio reactive', 'feedback', 'industrial', 'MilkDrop'],
    forms: ['Roller press', 'Conveyor teeth', 'Tempering arc', 'Crosshead die'],
    decks: pressDecks,
    masks: ['wipe', 'wave', 'checker', 'square'],
    folds: [0, 1, 0, 3],
    companion: [1, 3, 2, 1],
  }),
  milkBank({
    slug: 'orbital-engraving',
    title: 'Orbital Engraving',
    description:
      'Orbiting polygons and epicyclic custom waves cut new paths into a pair of slowly rotating feedback plates.',
    tags: ['audio reactive', 'feedback', 'orbital', 'MilkDrop'],
    forms: ['Apsidal rose', 'Planetary train', 'Inclined orbit', 'Crown gear'],
    decks: orbitalDecks,
    masks: ['circle', 'snail', 'wave', 'screen'],
    folds: [0, 3, 2, 1],
    companion: [2, 1, 3, 2],
  }),
  shaderBank({
    slug: 'bandpass-arcade',
    title: 'Bandpass Arcade',
    description:
      'Each illuminated bay takes its height from a frequency band. Segment seams, caps and shifting shadows reveal the beat.',
    tags: ['audio reactive', 'spectrum', 'architecture', 'ISF'],
    forms: ['Stepped bays', 'Double-ended fins', 'Swaying piers', 'Cantilever row'],
    source: arcade,
    counts: [9, 12, 8, 11],
    tiltRange: 0.22,
    band: 'bass',
  }),
  shaderBank({
    slug: 'cathode-atlas',
    title: 'Cathode Atlas',
    description:
      'Carrier curves give the oscilloscope a path in silence. A connected waveform bends its traces into glowing filaments.',
    tags: ['audio reactive', 'waveform', 'oscilloscope', 'ISF'],
    forms: ['Trace stack', 'Rosette sweep', 'Crosshatch scope', 'Lissajous petals'],
    source: oscilloscope,
    counts: [8, 12, 6, 9],
    tiltRange: 0.72,
    band: 'mid',
  }),
  shaderBank({
    slug: 'percussion-tesserae',
    title: 'Percussion Tesserae',
    description:
      'Individual cells pivot, swell and catch the light according to their frequency and place in the tiling.',
    tags: ['audio reactive', 'geometric', 'tiling', 'ISF'],
    forms: ['Square bearings', 'Hexagonal valves', 'Lozenge tiles', 'Triangular cams'],
    source: tessera,
    counts: [8, 7, 9, 8],
    tiltRange: 0.7,
    band: 'bass',
  }),
  shaderBank({
    slug: 'doppler-chart',
    title: 'Doppler Chart',
    description:
      'Scan lines cross engraved radial grooves. Spectrum bins change the plate radius and the strength of each spoke.',
    tags: ['audio reactive', 'spectrum', 'radial', 'ISF'],
    forms: ['Spiral grooves', 'Rotor vanes', 'Scalloped disc', 'Eccentric orbit'],
    source: polar,
    counts: [9, 6, 11, 7],
    tiltRange: 1.12,
    band: 'treble',
  }),
  shaderBank({
    slug: 'harmonic-loom',
    title: 'Harmonic Loom',
    description:
      'Two sampled waveforms pull across a patterned warp and weft. Alternating overlaps give the crossing yarns depth.',
    tags: ['audio reactive', 'waveform', 'weaving', 'ISF'],
    forms: ['Plain weave', 'Bias twill', 'Radial braid', 'Fishbone cloth'],
    source: loom,
    counts: [7, 9, 12, 9],
    tiltRange: 0.73,
    band: 'mid',
  }),
  shaderBank({
    slug: 'spectral-traverse',
    title: 'Spectral Traverse',
    description:
      'Successive ridgelines move in parallax as frequency peaks and the waveform cut a changing terrain silhouette.',
    tags: ['audio reactive', 'landscape', 'spectrum', 'ISF'],
    forms: ['Folded range', 'Fluted mesas', 'Terrace steps', 'River gorge'],
    source: strata,
    counts: [13, 10, 16, 11],
    tiltRange: 0.16,
    band: 'level',
  }),
];
