import { between, direction, integer, motionTrack, stops } from './preset-native-tools.js';

const object = (shape, operation, x, y, z, scale) => ({ shape, operation, x, y, z, scale });
function material(c, l, organic) {
  const s = l.settings;
  Object.assign(s, {
    azimuth: between(c, -62, 67),
    elevation: between(c, 12, 34),
    distance: between(c, 3.65, 4.35),
    orbitSpeed: [1.25, 4.2, 2.1, 6][c.motion] * direction(c),
    lightYaw: between(c, -72, -28),
    lightElevation: between(c, 32, 62),
    shadow: between(c, 0.38, 0.65),
    occlusion: between(c, 0.48, 0.74),
    roughness: organic ? between(c, 0.29, 0.55) : between(c, 0.19, 0.42),
    metallic: organic ? between(c, 0.17, 0.35) : between(c, 0.4, 0.74),
    reflection: between(c, 0.06, 0.2),
    exposure: between(c, 1.12, 1.43),
    trapStrength: between(c, 0.77, 0.99),
    trap: ['plane', 'axes', 'sphere', 'plane'][c.form],
    palette: stops(c, organic ? [1, 3, 2, 4, 3] : [1, 2, 3, 4, 2]),
  });
  l.tracks.push(
    motionTrack(c, 'engine.lightYaw', s.lightYaw - 17, s.lightYaw + 24),
    motionTrack(c, 'engine.elevation', s.elevation - 5, s.elevation + 7, 'mid', 0.012),
  );
}
export function monuments(c) {
  const l = c.layer(
      'field',
      ['Perforated keep', 'Portal courtyard', 'Broken astrolabe', 'Clipped observatory'][c.form],
    ),
    s = l.settings;
  material(c, l, false);
  const r = between(c, 0.56, 0.88),
    shift = between(c, -0.28, 0.27);
  if (c.form === 0)
    Object.assign(s, {
      shape: 'menger',
      iterations: integer(c, 3, 5),
      fold: between(c, 0.84, 1.16),
      objects: [
        object('sphere', 'subtract', shift, 0.59, 0.86, r),
        object('box', 'subtract', -0.7, 0.88, -0.58, between(c, 0.54, 0.86)),
      ],
    });
  if (c.form === 1)
    Object.assign(s, {
      shape: 'mandelbox',
      iterations: integer(c, 6, 9),
      boxScale: between(c, 1.83, 2.52),
      fold: between(c, 0.79, 1.24),
      objects: [
        object('sphere', 'subtract', shift, 0.19, 0.84, r),
        object('box', 'intersect', 0, 0.12, 0, between(c, 1.23, 1.56)),
      ],
    });
  if (c.form === 2)
    Object.assign(s, {
      shape: 'bulb',
      power: between(c, 4.5, 9.5),
      iterations: integer(c, 5, 7),
      objects: [
        object('sphere', 'subtract', 0.63, shift, 0.58, r),
        object('torus', 'union', 0.03, -0.35, 0, between(c, 1.36, 1.6)),
        object('sphere', 'subtract', -0.75, 0.74, 0.16, 0.47),
      ],
    });
  if (c.form === 3)
    Object.assign(s, {
      shape: 'menger',
      iterations: integer(c, 3, 5),
      fold: between(c, 0.91, 1.27),
      objects: [
        object('sphere', 'intersect', 0, 0.09, shift, between(c, 1.24, 1.48)),
        object('torus', 'union', 0, -0.27, 0, between(c, 1.29, 1.54)),
        object('sphere', 'subtract', 0.41, 0.76, 0.62, r),
      ],
    });
  return [l];
}
export function porcelain(c) {
  const l = c.layer(
      'field',
      ['Fluted amphora', 'Braided spindle', 'Perforated lantern', 'Undulant shell'][c.form],
    ),
    s = l.settings;
  material(c, l, true);
  const h = between(c, 0.8, 1.08),
    rad = between(c, 0.42, 0.57),
    thick = between(c, 0.11, 0.18),
    f = between(c, 3.2, 5.2);
  s.shape = 'custom';
  s.formulaStep = [0.63, 0.4, 0.24, 0.49][c.form];
  s.distance = between(c, 3.35, 3.83);
  if (c.form === 0) {
    const ribs = between(c, 9, 15);
    s.formula =
      'max(abs(len(x,0,z)-(' +
      rad +
      '+0.20*cos(' +
      f +
      '*y)+0.065*sin(' +
      ribs +
      '*y)))-' +
      thick +
      ',abs(y)-' +
      h +
      ')';
    s.objects = [object('torus', 'union', 0, -h + 0.05, 0, between(c, 0.55, 0.71))];
  }
  if (c.form === 1) {
    const k = between(c, 2.7, 4.4),
      tube = between(c, 0.17, 0.25);
    s.formula =
      'max(min(len(x-' +
      rad +
      '*cos(' +
      k +
      '*y),0,z-' +
      rad +
      '*sin(' +
      k +
      '*y)),len(x+' +
      rad +
      '*cos(' +
      k +
      '*y),0,z+' +
      rad +
      '*sin(' +
      k +
      '*y)))-' +
      tube +
      ',abs(y)-' +
      h +
      ')';
    s.objects = [
      object('torus', 'union', 0, -h + 0.09, 0, between(c, 0.6, 0.79)),
      object('torus', 'union', 0, h - 0.09, 0, between(c, 0.6, 0.79)),
    ];
  }
  if (c.form === 2) {
    // Thickened gyroid nodal surface, clipped by a sphere.
    const k = between(c, 3.5, 5.3);
    s.formula =
      'max(len(x,y,z)-' +
      h +
      ',abs(sin(' +
      k +
      '*x)*cos(' +
      k +
      '*y)+sin(' +
      k +
      '*y)*cos(' +
      k +
      '*z)+sin(' +
      k +
      '*z)*cos(' +
      k +
      '*x))-' +
      between(c, 0.28, 0.58) +
      ')';
    s.objects = [];
  }
  if (c.form === 3) {
    // Two intersecting wavy shells share the origin, leaving a curved aperture.
    s.formula =
      'abs(len(x,y,z)-(' +
      between(c, 0.76, 0.95) +
      '+0.11*sin(' +
      f +
      '*x)*sin(' +
      f +
      '*z)+0.07*cos(7*y)))-' +
      thick;
    s.objects = [
      object('sphere', 'subtract', 0.43, 0.38, 0.62, between(c, 0.79, 1.1)),
      object('sphere', 'subtract', -0.82, -0.14, -0.28, 0.53),
    ];
  }
  return [l];
}
