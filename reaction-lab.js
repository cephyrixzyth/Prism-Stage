// Gray–Scott U/V concentrations on a regular grid, with a nine-point Laplacian.
const recipes = {
  coral: { feed: 0.0545, kill: 0.062 },
  mitosis: { feed: 0.0367, kill: 0.0649 },
  worms: { feed: 0.078, kill: 0.061 },
  waves: { feed: 0.026, kill: 0.051 },
};
const fields = [
  ['feed', 'Feed rate', 0, 0.1, 0.0001],
  ['kill', 'Removal rate', 0, 0.1, 0.0001],
  ['du', 'Diffusion U', 0.02, 0.24, 0.005],
  ['dv', 'Diffusion V', 0.005, 0.15, 0.005],
  ['rate', 'Simulation speed', 0.1, 4, 0.05],
  ['contrast', 'Contrast', 0.25, 4, 0.05],
  ['population', 'Initial colonies', 0, 60, 1],
  ['seed', 'Random seed', 1, 999999, 1],
];
const defaults = () => ({
  ...recipes.coral,
  du: 0.16,
  dv: 0.08,
  rate: 1,
  contrast: 1.5,
  seed: 2347,
  population: 22,
  grid: 150,
  boundary: 'wrap',
  view: 'relief',
  ink: '#10283a',
  mid: '#428e8c',
  light: '#ffca81',
  marks: [],
});
const clamp = (n, l, h) => Math.max(l, Math.min(h, n));
function validate(s) {
  if (
    !s ||
    ![96, 150, 220, 300].includes(s.grid) ||
    !['wrap', 'sealed'].includes(s.boundary) ||
    !['density', 'relief', 'contours'].includes(s.view) ||
    !['ink', 'mid', 'light'].every((k) => /^#[0-9a-f]{6}$/i.test(s[k])) ||
    !Array.isArray(s.marks) ||
    s.marks.length > 200
  )
    throw new Error('Invalid reaction field.');
  for (const [key, , min, max, step] of fields)
    if (
      !Number.isFinite(s[key]) ||
      s[key] < min ||
      s[key] > max ||
      (step === 1 && !Number.isInteger(s[key]))
    )
      throw new Error('Invalid reaction field ' + key + '.');
  if (
    !s.marks.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 3 &&
        p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
        p[2] >= 0.005 &&
        p[2] <= 0.25,
    )
  )
    throw new Error('Invalid seed brush mark.');
  return Object.fromEntries([...Object.keys(defaults()).map((k) => [k, structuredClone(s[k])])]);
}
function drawSeeds(canvas, s) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = s.ink;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [x, y, r] of positions(s)) {
    ctx.beginPath();
    ctx.fillStyle = s.mid;
    ctx.arc(x * canvas.width, y * canvas.height, r * canvas.height, 0, 2 * Math.PI);
    ctx.fill();
  }
}
function positions(s) {
  let seed = s.seed;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return [
    ...Array.from({ length: s.population }, () => [rand(), rand(), 0.016 + rand() * 0.036]),
    ...s.marks,
  ];
}
function editor(host, settings, onEdit) {
  let s = structuredClone(settings);
  const controls = new Map();
  host.innerHTML =
    '<div class="lab-grid"><section><h3>Chemical model</h3><label>Reaction recipe<select data-r="recipe"><option value="">Custom</option></select></label><div data-r="sliders"></div></section><section><h3>Growth field</h3><canvas width="420" height="225" data-r="seedmap" aria-label="Click to deposit a seed"></canvas><p>Click the field to seed a colony.</p><label>Brush radius<input data-r="brush" type="range" min=".005" max=".16" step=".005" value=".04"></label><button class="secondary" data-r="clear">Clear painted seeds</button><label>Simulation width<select data-r="grid"></select></label><label>Boundary<select data-r="boundary"></select></label><label>Display<select data-r="view"></select></label><div data-r="colors"></div></section></div>';
  const q = (k) => host.querySelector('[data-r="' + k + '"]');
  const update = () => {
    drawSeeds(q('seedmap'), s);
    onEdit(structuredClone(s));
  };
  for (const name of Object.keys(recipes))
    q('recipe').add(new Option(name[0].toUpperCase() + name.slice(1), name));
  q('recipe').onchange = () => {
    if (!q('recipe').value) return;
    Object.assign(s, recipes[q('recipe').value]);
    for (const k of ['feed', 'kill']) controls.get(k).value = s[k];
    update();
  };
  for (const [key, name, min, max, step] of fields) {
    const label = document.createElement('label');
    label.textContent = name;
    const i = document.createElement('input');
    i.type = 'number';
    i.min = min;
    i.max = max;
    i.step = step;
    i.value = s[key];
    i.onchange = () => {
      if (!Number.isFinite(i.valueAsNumber)) return;
      i.value = clamp(step === 1 ? Math.round(i.valueAsNumber) : i.valueAsNumber, min, max);
      s[key] = +i.value;
      if (key === 'feed' || key === 'kill') q('recipe').value = '';
      update();
    };
    controls.set(key, i);
    label.append(i);
    q('sliders').append(label);
  }
  for (const [key, items] of [
    ['grid', [96, 150, 220, 300]],
    ['boundary', ['wrap', 'sealed']],
    ['view', ['density', 'relief', 'contours']],
  ]) {
    const el = q(key);
    el.append(...items.map((v) => new Option(String(v), v)));
    el.value = s[key];
    el.onchange = () => {
      s[key] = key === 'grid' ? Number(el.value) : el.value;
      update();
    };
  }
  for (const [key, label] of [
    ['ink', 'Low density'],
    ['mid', 'Midtone'],
    ['light', 'High density'],
  ]) {
    const row = document.createElement('label');
    row.textContent = label;
    const i = document.createElement('input');
    i.type = 'color';
    i.value = s[key];
    i.oninput = () => {
      s[key] = i.value;
      update();
    };
    row.append(i);
    q('colors').append(row);
  }
  q('seedmap').onclick = (e) => {
    if (s.marks.length >= 200) return;
    const b = q('seedmap').getBoundingClientRect();
    s.marks.push([
      clamp((e.clientX - b.left) / b.width, 0, 1),
      clamp((e.clientY - b.top) / b.height, 0, 1),
      Number(q('brush').value),
    ]);
    update();
  };
  q('clear').onclick = () => {
    s.marks = [];
    update();
  };
  drawSeeds(q('seedmap'), s);
}
function player(canvas, initial) {
  let s = initial;
  const rw = s.grid,
    rh = Math.max(20, Math.round((rw * canvas.height) / canvas.width));
  const size = rw * rh,
    raster = document.createElement('canvas');
  raster.width = rw;
  raster.height = rh;
  const r = raster.getContext('2d'),
    ctx = canvas.getContext('2d', { alpha: false }),
    img = r.createImageData(rw, rh);
  let U = new Float32Array(size),
    V = new Float32Array(size),
    un = new Float32Array(size),
    vn = new Float32Array(size);
  const adj = Array.from({ length: 8 }, () => new Int32Array(size));
  function neighbors() {
    const offsets = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++)
        offsets.forEach(([dx, dy], i) => {
          const xx = s.boundary === 'wrap' ? (x + dx + rw) % rw : clamp(x + dx, 0, rw - 1);
          const yy = s.boundary === 'wrap' ? (y + dy + rh) % rh : clamp(y + dy, 0, rh - 1);
          adj[i][y * rw + x] = yy * rw + xx;
        });
  }
  function seed() {
    U.fill(1);
    V.fill(0);
    for (const [px, py, rad] of positions(s)) {
      const radius = Math.max(1, rad * rh),
        cx = px * rw,
        cy = py * rh;
      for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(rh, cy + radius); y++)
        for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(rw, cx + radius); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 > radius ** 2) continue;
          U[y * rw + x] = 0.38;
          V[y * rw + x] = 0.85;
        }
    }
  }
  function tick(feed, kill, du, dv) {
    const [l, rr, up, d, a, b, c, e] = adj;
    for (let i = 0; i < size; i++) {
      const u = U[i],
        v = V[i],
        uvv = u * v * v;
      const lu =
        0.2 * (U[l[i]] + U[rr[i]] + U[up[i]] + U[d[i]]) +
        0.05 * (U[a[i]] + U[b[i]] + U[c[i]] + U[e[i]]) -
        u;
      const lv =
        0.2 * (V[l[i]] + V[rr[i]] + V[up[i]] + V[d[i]]) +
        0.05 * (V[a[i]] + V[b[i]] + V[c[i]] + V[e[i]]) -
        v;
      un[i] = clamp(u + du * lu - uvv + feed * (1 - u), 0, 1);
      vn[i] = clamp(v + dv * lv + uvv - (feed + kill) * v, 0, 1);
    }
    [U, un] = [un, U];
    [V, vn] = [vn, V];
  }
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let last = null,
    carry = 0;
  function reset() {
    carry = 0;
    seed();
    for (let i = 0; i < 55; i++) tick(s.feed, s.kill, s.du, s.dv);
  }
  neighbors();
  reset();
  return {
    render(t, controls, audio, m = {}) {
      if (last !== null && t < last) reset();
      const dt = last === null ? 0 : Math.max(0, Math.min(0.25, t - last));
      last = t;
      carry += dt * (m.rate ?? s.rate) * 60 * (0.3 + 1.75 * controls.motion);
      while (carry >= 1) {
        tick(m.feed ?? s.feed, m.kill ?? s.kill, s.du, s.dv);
        carry--;
      }
      const colors = [s.ink, s.mid, s.light].map(rgb);
      for (let i = 0; i < size; i++) {
        let v = V[i] * (m.contrast ?? s.contrast) * 1.9;
        if (s.view === 'relief') v += (V[adj[1][i]] - V[adj[2][i]]) * 2.8;
        if (s.view === 'contours') v = 0.5 - 0.5 * Math.cos(v * 15);
        v = clamp(v, 0, 1);
        const lo = v < 0.5 ? 0 : 1,
          f = v < 0.5 ? v * 2 : (v - 0.5) * 2;
        for (let j = 0; j < 3; j++)
          img.data[i * 4 + j] = colors[lo][j] + (colors[lo + 1][j] - colors[lo][j]) * f;
        img.data[i * 4 + 3] = 255;
      }
      r.putImageData(img, 0, 0);
      ctx.fillStyle = s.ink;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.filter =
        'brightness(' + controls.intensity / 0.65 + ') hue-rotate(' + controls.hue * 360 + 'deg)';
      const z = 0.5 + controls.scale;
      ctx.drawImage(
        raster,
        (canvas.width * (1 - z)) / 2,
        (canvas.height * (1 - z)) / 2,
        canvas.width * z,
        canvas.height * z,
      );
      ctx.filter = 'none';
    },
  };
}
export const reactionLab = {
  id: 'reaction',
  title: 'Reaction diffusion',
  defaults,
  validate,
  mountEditor: editor,
  createPlayer: player,
  motionTargets: fields
    .filter(([key]) => ['feed', 'kill', 'rate', 'contrast'].includes(key))
    .map(([id, label, min, max, step]) => ({
      id,
      label,
      min,
      max,
      step,
      default: defaults()[id],
      value: (s) => s[id],
    })),
};
