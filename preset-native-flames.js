import { TAU, between, direction, integer, motionTrack, round } from './preset-native-tools.js';

function affine(scale, angle, x, y, aspect = 1) {
  const a = scale * Math.cos(angle),
    b = scale * Math.sin(angle);
  return [a * aspect, b * aspect, -b / aspect, a / aspect, x, y].map(round);
}
function transform(name, coefs, weight, color, variations = [['linear', 1]]) {
  return { name, coefs, weight, color, variations, speed: 0.48, post: [1, 0, 0, 1, 0, 0], chaos: null };
}
function renderLayer(c, name, transforms, zoom, order) {
  const l = c.layer('flame', name);
  const s = l.settings,
    orbit = s.layers[0];
  s.name = name;
  s.seed = c.seed;
  s.camera = { x: 0, y: 0, zoom, rotation: between(c, -10, 10) };
  s.tone = { background: '#030609', brightness: between(c, 4.7, 6), gamma: between(c, 2.1, 2.5) };
  orbit.name = name;
  orbit.transforms = transforms;
  orbit.final = null;
  orbit.gradient = order.map((color, i) => ({
    position: i / (order.length - 1),
    color: c.palette.colors[color],
  }));
  return l;
}

// Conjugate a botanical affine in upward-growing herbarium coordinates into
// the centered canvas coordinate system, preserving its contracting orbit.
function frond(c) {
  const spread = between(c, 0.88, 1.36),
    bend = between(c, -0.055, 0.07);
  const sx = 0.28 * spread,
    sy = 0.225,
    offset = 1.12;
  function botanical(label, m, weight, color) {
    const [a, b, u, d, e, f] = m;
    return transform(
      label,
      [
        a,
        (-b * sy) / sx,
        (-u * sx) / sy,
        d,
        e * sx + (u * offset * sx) / sy,
        offset * (1 - d) - sy * f,
      ].map(round),
      weight,
      color,
    );
  }
  return [
    botanical('Root fibers', [0, 0, 0, 0.16, 0, 0], 0.023, 0.1),
    botanical('Leading pinna', [0.85, -0.04 + bend, 0.04, 0.85, 0, 1.6], 0.76, 0.91),
    botanical('Left leaflet', [0.2, 0.23, -0.26, 0.22, 0, 1.6], 0.12, 0.32),
    botanical('Right leaflet', [-0.15, 0.26, 0.28, 0.24, 0, 0.44], 0.1, 0.66),
  ];
}
function botanicalOrbit(c) {
  if (c.form === 0) return frond(c);
  const spread = between(c, 0.76, 1.18);
  if (c.form === 1) {
    const turn = between(c, 0.43, 0.83);
    return [
      transform('Cambium', [0.19, 0.02, 0.01, 0.56, 0, 0.49], 0.19, 0.25),
      transform('West branch', affine(0.66, turn, -0.3 * spread, -0.31, 1.06), 0.34, 0.67),
      transform('East branch', affine(0.63, -turn * 0.88, 0.28 * spread, -0.28), 0.32, 0.91),
      transform('Needle spray', affine(0.44, turn * 0.24, 0.03, -0.59, 0.76), 0.15, 0.47, [
        ['linear', 0.85],
        ['sinusoidal', 0.17],
      ]),
    ];
  }
  if (c.form === 2) {
    const tips = integer(c, 5, 7);
    return Array.from({ length: tips }, (_, i) => {
      const a = -Math.PI / 2 + (i * TAU) / tips,
        taper = 0.75 + 0.25 * Math.abs(Math.sin(a));
      return transform(
        'Bract ' + (i + 1),
        affine(
          between(c, 0.42, 0.53),
          0.32 * Math.sin(2 * a),
          0.66 * Math.cos(a) * spread,
          0.81 * Math.sin(a) * taper,
          0.9,
        ),
        between(c, 0.16, 0.3),
        (i + 0.45) / tips,
        [
          ['linear', 0.9],
          ['bubble', 0.1],
        ],
      );
    });
  }
  const twist = between(c, 0.28, 0.59);
  return [
    transform('Curled spine', affine(0.82, twist, -0.08, -0.26), 0.53, 0.86),
    transform('Counterleaf', affine(0.68, -twist * 1.6, 0.38, 0.16, 1.12), 0.31, 0.31),
    transform('Sepal', affine(0.44, twist * 2.2, -0.47, 0.39, 0.78), 0.12, 0.62, [
      ['linear', 0.82],
      ['waves2', 0.14, { scalex: 0.24, scaley: 0.12, freqx: 3.6, freqy: 5.3 }],
    ]),
    transform('Bud', affine(0.28, 0.34, 0.05, 0.64), 0.08, 0.99),
  ];
}
export function herbarium(c) {
  const l = renderLayer(
    c,
    ['Pressed pinnae', 'Coral branches', 'Radial bracts', 'Curled seed wing'][c.form],
    botanicalOrbit(c),
    [1.22, 1.19, 1.29, 1.2][c.form],
    [1, 2, 3, 4, 2, 3],
  );
  const a = l.settings.camera.rotation,
    swing = [3, 12, 5, 9][c.motion] * direction(c);
  l.tracks.push(
    motionTrack(c, 'engine.rotation', a - swing, a + swing),
    motionTrack(
      c,
      'engine.zoom',
      l.settings.camera.zoom * 0.94,
      l.settings.camera.zoom * 1.07,
      'level',
      0.012,
    ),
  );
  return [l];
}
export function julia(c) {
  const n = [3, 4, 5, 2][c.form],
    turn = between(c, -0.39, 0.42),
    distance = between(c, 0.54, 1.05);
  const orbit = transform(
    'Branched inverse root',
    affine(between(c, 0.73, 0.96), turn, between(c, -0.37, -0.12), between(c, 0.12, 0.35)),
    0.63,
    0.81,
    [
      [c.form === 1 ? 'juliascope' : 'julian', between(c, 0.78, 0.95), { power: n, dist: distance }],
      ['swirl', between(c, 0.08, 0.2)],
    ],
  );
  const forms = [orbit];
  const anchors = [3, 2, 4, 3][c.form];
  for (let i = 0; i < anchors; i++) {
    const a = (TAU * i) / anchors + turn;
    const mix = [
      [
        ['linear', 0.92],
        ['curl', 0.13, { c1: 0.24, c2: -0.14 }],
      ],
      [
        ['linear', 0.77],
        ['cylinder', 0.27],
      ],
      [
        ['linear', 0.67],
        ['blob', 0.3, { low: 0.62, high: 1.18, waves: n + 2 }],
      ],
      [
        ['linear', 0.78],
        ['sinusoidal', 0.19],
      ],
    ][c.form];
    const f = transform(
      'Cut ' + (i + 1),
      affine(
        between(c, 0.49, 0.72),
        between(c, -0.9, 0.9),
        between(c, 0.42, 0.68) * Math.cos(a),
        between(c, 0.42, 0.68) * Math.sin(a),
        between(c, 0.84, 1.18),
      ),
      between(c, 0.21, 0.39),
      (i + 0.15) / anchors,
      mix,
    );
    // Constrain repeated jumps between adjacent facets of the gem.
    f.chaos = Array.from({ length: anchors + 1 }, (_, j) => (j === 0 ? 1.65 : j === i + 1 ? 0.48 : 1));
    forms.push(f);
  }
  if (c.form === 3) {
    forms[1].expression = {
      x: 'a * sin(b*y) + x',
      y: 'y + c * sin(d*x)',
      weight: 0.24,
      params: {
        a: between(c, 0.25, 0.56),
        b: between(c, 3.4, 5.9),
        c: between(c, -0.55, -0.19),
        d: between(c, 2.2, 4.4),
      },
    };
  }
  const l = renderLayer(
    c,
    ['Triskelion fire', 'Twin cabochons', 'Star sapphire', 'Braided geode'][c.form],
    forms,
    between(c, 1.0, 1.25),
    [1, 3, 2, 4, 2, 3, 4],
  );
  const polish = transform('Gem cut', [1, 0, 0, 1, 0, 0], 1, 0.5, []);
  polish.speed = 0;
  if (c.form === 0 || c.form === 2) {
    polish.variations = [
      [
        'blob',
        1,
        { low: between(c, 0.32, 0.48), high: between(c, 1.07, 1.29), waves: c.form === 0 ? 3 : 5 },
      ],
    ];
    if (c.form === 0) polish.variations.push(['swirl', 0.13]);
  } else if (c.form === 1) {
    polish.expression = {
      x: 'a*x + b*x/sqrt(x*x + 0.014)',
      y: 'c*y + d*x',
      weight: 1,
      params: {
        a: between(c, 0.64, 0.81),
        b: between(c, 0.43, 0.61),
        c: between(c, 0.67, 0.89),
        d: between(c, -0.2, 0.19),
      },
    };
  } else {
    polish.expression = {
      x: 'x*cos(a*r2)-y*sin(a*r2)',
      y: 'b*(x*sin(a*r2)+y*cos(a*r2))+c*sin(d*x)',
      weight: 1,
      params: {
        a: between(c, 0.81, 1.39),
        b: between(c, 0.49, 0.67),
        c: between(c, 0.12, 0.26),
        d: between(c, 3.9, 6.1),
      },
    };
  }
  l.settings.layers[0].final = polish;
  const a = l.settings.camera.rotation,
    turnRange = [5, 22, 11, 16][c.motion];
  l.tracks.push(
    motionTrack(c, 'engine.rotation', a - turnRange, a + turnRange),
    motionTrack(c, 'engine.exposure', 4.2, 6.3, 'bass', 0.08),
  );
  return [l];
}
