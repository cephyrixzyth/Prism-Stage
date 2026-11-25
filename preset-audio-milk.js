// Original classic presets for the two mixers. Each pair exposes its full EEL source in the deck editor.
const press = [
  {
    name: 'Billet rollers',
    sides: 4,
    instances: 3,
    wave: 2,
    rotation: 0.012,
    zoom: 1.014,
    point: 'x=.08+.84*sample;\ny=.50+.15*sin(6.283*sample*2+time*.52)+.037*cos(6.283*sample*7)+t3;',
    shape:
      'x=.18+.32*instance;\ny=.48+.11*sin(time*.48+instance*1.6);\nang=.785+.23*sin(time*.36+instance);\nrad=.092+.010*bass_att;',
    mesh: 'rot=rot+.004*sin(y*9+time*.38);\nzoom=zoom+.008*cos(x*10-time*.42);',
  },
  {
    name: 'Conveyor teeth',
    sides: 3,
    instances: 5,
    wave: 4,
    rotation: -0.016,
    zoom: 1.022,
    point: 'x=.07+.86*sample;\ny=.48+.18*(abs(sin(6.283*sample*3+time*.43))-.45)+t3;',
    shape:
      'x=.1+.195*instance;\ny=.5+.19*cos(instance*1.21+time*.32);\nang=.18+instance*.81+time*.22;\nrad=.068+.014*mid_att;',
    mesh: 'dx=dx+.002*sin(y*15-time*.60);\nrot=rot+.009*sin(ang*3+time*.23);',
  },
  {
    name: 'Tempering arc',
    sides: 12,
    instances: 2,
    wave: 0,
    rotation: 0.024,
    zoom: 1.017,
    point: 't1=sample*3.14159;\nx=.50+.37*cos(t1);\ny=.37+.23*sin(t1)*(1+.23*sin(5*t1-time))+t3;',
    shape:
      'x=.5+.218*cos(time*.29+instance*3.14159);\ny=.49+.14*sin(time*.51+instance*3.14159);\nang=time*.17;\nrad=.100+.021*sin(time*.64+instance)+.006*bass;',
    mesh: 'zoom=zoom+.007*cos(rad*17-time*.68);\ndy=dy+.002*cos(x*9+time*.4);',
  },
  {
    name: 'Crosshead die',
    sides: 4,
    instances: 4,
    wave: 7,
    rotation: -0.01,
    zoom: 1.029,
    point:
      't1=sample*6.28318;\nx=.50+.29*cos(t1)+.065*cos(3*t1+time*.31);\ny=.49+.12*sin(2*t1-time*.24)+t3;',
    shape:
      'x=.5+.245*cos(instance*1.5708+time*.12);\ny=.5+.20*sin(instance*1.5708+time*.12);\nang=instance*.785-time*.20;\nrad=.075+.010*treb_att;',
    mesh: 'rot=rot+.009*cos(ang*4+time*.28);\nsx=1+.007*sin(rad*8+time*.41);',
  },
];

const orbital = [
  {
    name: 'Apsidal rose',
    sides: 7,
    instances: 3,
    wave: 5,
    rotation: 0.024,
    zoom: 1.011,
    point: 't1=sample*6.28318;\nt2=.18+.07*cos(5*t1+time*.42)+t3;\nx=.5+t2*cos(t1);\ny=.5+t2*sin(t1);',
    shape:
      't1=time*.27+instance*2.0944;\nx=.5+.245*cos(t1);\ny=.5+.245*sin(t1);\nang=-t1;\nrad=.043+.008*mid_att;',
    mesh: 'rot=rot+.013*sin(ang*5+time*.37);\nzoom=zoom+.005*sin(rad*18);',
  },
  {
    name: 'Planetary train',
    sides: 6,
    instances: 5,
    wave: 3,
    rotation: -0.019,
    zoom: 1.024,
    point:
      't1=sample*6.28318;\nx=.5+.22*cos(t1)+(.09+t3)*cos(4*t1-time*.31);\ny=.5+.17*sin(t1)-(.09+t3)*sin(4*t1-time*.31);',
    shape:
      't1=time*.23+instance*1.25664;\nx=.5+.31*cos(t1);\ny=.5+.17*sin(t1);\nang=t1+time*.32;\nrad=.049+.011*bass_att;',
    mesh: 'zoom=zoom+.009*cos(ang*3-time*.31);\nrot=rot+.006*sin(rad*19+time*.29);',
  },
  {
    name: 'Inclined orbit',
    sides: 3,
    instances: 2,
    wave: 6,
    rotation: 0.014,
    zoom: 1.028,
    point: 't1=sample*6.28318;\nx=.50+(.32+t3)*cos(t1);\ny=.5+.095*sin(t1)+.115*cos(t1)*sin(time*.38);',
    shape:
      't1=instance*3.14159+time*.31;\nx=.50+.26*cos(t1);\ny=.50+.11*sin(t1);\nang=t1+1.57;\nrad=.078+.009*treb;',
    mesh: 'sx=1+.012*sin(y*9+time*.34);\nsy=1-.007*cos(x*8+time*.22);',
  },
  {
    name: 'Crown gear',
    sides: 8,
    instances: 4,
    wave: 1,
    rotation: -0.029,
    zoom: 1.01,
    point:
      't1=sample*6.28318;\nt2=.215+.051*abs(sin(6*t1+time*.40))+t3;\nx=.5+t2*cos(t1);\ny=.5+t2*sin(t1);',
    shape:
      't1=time*.19+instance*1.5708;\nx=.5+.17*cos(t1);\ny=.5+.17*sin(t1);\nang=-time*.33;\nrad=.055+.014*mid;',
    mesh: 'rot=rot+.012*cos(ang*8-time*.31);\nzoom=zoom+.005*sin(rad*24-time*.47);',
  },
];

function equations(prefix, code) {
  return code
    .trim()
    .split('\n')
    .map((line, i) => prefix + (i + 1) + '=' + line);
}
function encode(s, i, metal) {
  const values = {
    fRating: 4,
    fGammaAdj: 1.28,
    fDecay: 0.94 + i * 0.008,
    fVideoEchoZoom: 1.017 + i * 0.009,
    fVideoEchoAlpha: 0.11 + i * 0.03,
    nVideoEchoOrientation: i % 3,
    nWaveMode: s.wave,
    bAdditiveWaves: 1,
    bWaveDots: 0,
    bWaveThick: 1,
    fWaveAlpha: 0.38,
    fWaveScale: 1.1,
    fWaveSmoothing: 0.45,
    zoom: s.zoom,
    rot: s.rotation,
    warp: 0.18 + i * 0.09,
    cx: 0.5,
    cy: 0.5,
    sx: 1,
    sy: 1,
    wave_r: 0.47,
    wave_g: 0.71,
    wave_b: 0.65,
    wave_x: 0.5,
    wave_y: 0.5,
    shapecode_0_enabled: 1,
    shapecode_0_sides: s.sides,
    shapecode_0_num_inst: s.instances,
    shapecode_0_additive: 0,
    shapecode_0_thickOutline: 1,
    shapecode_0_textured: 0,
    shapecode_0_x: 0.5,
    shapecode_0_y: 0.5,
    shapecode_0_rad: 0.09,
    shapecode_0_ang: 0,
    shapecode_0_r: metal ? 0.62 : 0.3,
    shapecode_0_g: 0.5,
    shapecode_0_b: metal ? 0.21 : 0.9,
    shapecode_0_a: 0.64,
    shapecode_0_r2: 0.085,
    shapecode_0_g2: 0.16,
    shapecode_0_b2: 0.24,
    shapecode_0_a2: 0.64,
    shapecode_0_border_r: 0.9,
    shapecode_0_border_g: 0.83,
    shapecode_0_border_b: 0.66,
    shapecode_0_border_a: 0.74,
    wavecode_0_enabled: 1,
    wavecode_0_samples: 256,
    wavecode_0_bSpectrum: i % 2,
    wavecode_0_bAdditive: 1,
    wavecode_0_bDrawThick: 1,
    wavecode_0_bUseDots: i === 3 ? 1 : 0,
    wavecode_0_scaling: 1,
    wavecode_0_smoothing: 0.42,
    wavecode_0_r: 0.76,
    wavecode_0_g: 0.89,
    wavecode_0_b: 0.72,
    wavecode_0_a: 0.82,
  };
  const lines = [
    'MILKDROP_PRESET_VERSION=201',
    'PSVERSION=0',
    'PSVERSION_COMP=0',
    'PSVERSION_WARP=0',
    '[preset00]',
    ...Object.entries(values).map(([k, v]) => k + '=' + v),
    ...equations(
      'per_frame_',
      'q1=bass_att;\nq2=mid_att;\nrot=' +
        s.rotation +
        '+.004*sin(time*.41)+.0015*bass_att;\nzoom=' +
        s.zoom +
        '+.003*cos(time*.23)+.0012*mid_att;',
    ),
    ...equations('per_pixel_', s.mesh),
    ...equations('shape_0_per_frame', s.shape),
    ...equations('wave_0_per_point', 't3=.072*value1+.026*value2;\n' + s.point),
  ];
  return { name: s.name, source: lines.join('\n') + '\n' };
}
export const pressDecks = press.map((spec, i) => encode(spec, i, true));
export const orbitalDecks = orbital.map((spec, i) => encode(spec, i, false));
