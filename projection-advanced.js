export const patterns = {
  grid: 'Registration grid',
  bars: 'Color bars',
  gray: 'Gray ramp',
  checker: 'Checkerboard',
  white: 'White field',
};
export const MIN_MESH_NODES = 2;
export const MAX_MESH_NODES = 7;
const defaultSize = Object.freeze([3, 3]);
export const meshDimensions = (output) =>
  output.meshSize === undefined ? defaultSize : output.meshSize;
export const meshActive = (output) => !!output.mesh && !output.meshBypassed;
const validCount = (n) => Number.isInteger(n) && n >= MIN_MESH_NODES && n <= MAX_MESH_NODES;
const validSize = (size) =>
  Array.isArray(size) && size.length === 2 && validCount(size[0]) && validCount(size[1]);
const grids = new Map();

// Input coordinates, triangle diagonals and the exterior boundary are shared across
// every output with these dimensions. Only the destination points are editable.
function topology(columns, rows) {
  if (!validCount(columns) || !validCount(rows)) throw new Error('Invalid mesh dimensions.');
  const key = columns + 'x' + rows;
  if (grids.has(key)) return grids.get(key);
  const unit = [],
    faces = [],
    perimeter = [],
    lines = [];
  for (let row = 0; row < rows; row++) {
    const horizontal = [];
    for (let col = 0; col < columns; col++) {
      const i = row * columns + col;
      horizontal.push(i);
      unit.push([col / (columns - 1), row / (rows - 1)]);
      if (row < rows - 1 && col < columns - 1) {
        faces.push([i, i + 1, i + columns + 1], [i, i + columns + 1, i + columns]);
      }
    }
    lines.push(horizontal);
  }
  for (let col = 0; col < columns; col++)
    lines.push(Array.from({ length: rows }, (_, row) => row * columns + col));
  perimeter.push(
    ...lines[0],
    ...lines.at(-1).slice(1),
    ...lines[rows - 1].slice(0, -1).reverse(),
    ...lines[rows].slice(1, -1).reverse(),
  );
  const grid = { unit, faces, perimeter, lines };
  grids.set(key, grid);
  return grid;
}
export const regularMesh = (columns = 3, rows = 3) => topology(columns, rows).unit.map((p) => [...p]);
export const meshLines = (columns, rows) => topology(columns, rows).lines;
export const neutralColor = () => ({ brightness: 1, gamma: 1, red: 1, green: 1, blue: 1 });
export const extras = () => ({ mesh: null, masks: [], tone: neutralColor(), pattern: 'grid' });
const numeric = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const point = (p) => Array.isArray(p) && p.length === 2 && numeric(p[0], 0, 1) && numeric(p[1], 0, 1);
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const between = (a, b, c) =>
  Math.abs(orient(a, b, c)) < 1e-9 &&
  c[0] >= Math.min(a[0], b[0]) - 1e-9 &&
  c[0] <= Math.max(a[0], b[0]) + 1e-9 &&
  c[1] >= Math.min(a[1], b[1]) - 1e-9 &&
  c[1] <= Math.max(a[1], b[1]) + 1e-9;
function intersects(a, b, c, d) {
  return (
    between(a, b, c) ||
    between(a, b, d) ||
    between(c, d, a) ||
    between(c, d, b) ||
    (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0)
  );
}
export function validPolygon(vertices) {
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 12 || !vertices.every(point))
    return false;
  return simpleBoundary(vertices);
}
function simpleBoundary(vertices) {
  const n = vertices.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i],
      b = vertices[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.004) return false;
    area += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(a, b, vertices[j], vertices[(j + 1) % n])) return false;
    }
  }
  return Math.abs(area) > 0.001;
}
export const faces = topology(3, 3).faces;
export function validMesh(mesh, columns = 3, rows = 3) {
  if (
    !validCount(columns) ||
    !validCount(rows) ||
    !Array.isArray(mesh) ||
    mesh.length !== columns * rows ||
    !Array.from(mesh).every(point)
  )
    return false;
  const { faces, perimeter } = topology(columns, rows);
  const minOrientation = 0.004 / ((columns - 1) * (rows - 1));
  return (
    faces.every(([a, b, c]) => orient(mesh[a], mesh[b], mesh[c]) > minOrientation) &&
    simpleBoundary(perimeter.map((i) => mesh[i]))
  );
}

export function resampleMesh(mesh, from, to) {
  if (!validSize(from) || !validSize(to) || !validMesh(mesh, ...from))
    throw new Error('Invalid projector mesh or dimensions.');
  const [columns, rows] = from;
  const next = topology(...to).unit.map(([u, v]) => {
    const x = u * (columns - 1),
      y = v * (rows - 1);
    const col = Math.min(Math.floor(x), columns - 2),
      row = Math.min(Math.floor(y), rows - 2);
    const dx = x - col,
      dy = y - row;
    const i = row * columns + col;
    const a = mesh[i],
      c = mesh[i + columns + 1];
    const b = dx >= dy ? mesh[i + 1] : mesh[i + columns];
    const wa = 1 - Math.max(dx, dy),
      wb = Math.abs(dx - dy),
      wc = Math.min(dx, dy);
    return [0, 1].map((axis) => Math.max(0, Math.min(1, a[axis] * wa + b[axis] * wb + c[axis] * wc)));
  });
  if (!validMesh(next, ...to))
    throw new Error('This size would fold the calibrated surface. Choose another mesh size.');
  return next;
}
export function normalizeExtras(o) {
  const mesh = o.mesh === undefined ? null : o.mesh,
    masks = o.masks === undefined ? [] : o.masks,
    tone = o.tone === undefined ? neutralColor() : o.tone,
    pattern = o.pattern === undefined ? 'grid' : o.pattern;
  const size = meshDimensions(o);
  if (
    !validSize(size) ||
    (o.meshBypassed !== undefined && (typeof o.meshBypassed !== 'boolean' || mesh === null)) ||
    (mesh !== null && !validMesh(mesh, ...size)) ||
    !Array.isArray(masks) ||
    masks.length > 4 ||
    masks.some((m) => !['include', 'exclude'].includes(m?.type) || !validPolygon(m.points)) ||
    !tone ||
    !numeric(tone.brightness, 0, 2) ||
    !numeric(tone.gamma, 0.25, 4) ||
    !['red', 'green', 'blue'].every((k) => numeric(tone[k], 0, 2)) ||
    typeof pattern !== 'string' ||
    !Object.hasOwn(patterns, pattern)
  )
    throw new Error('Invalid projector mesh, polygon, tone or test pattern.');
  return {
    mesh: mesh?.map((p) => [...p]) ?? null,
    ...(o.meshSize === undefined ? {} : { meshSize: [...size] }),
    ...(o.meshBypassed ? { meshBypassed: true } : {}),
    masks: masks.map((m) => ({ type: m.type, points: m.points.map((p) => [...p]) })),
    tone: Object.fromEntries(Object.keys(neutralColor()).map((k) => [k, tone[k]])),
    pattern,
  };
}

let nextFilter = 0;
function applyTone(target, tone) {
  const { canvas } = target;
  if (!tone || Object.values(tone).every((v) => v === 1)) {
    if (target.toneKey) {
      canvas.style.filter = '';
      target.toneKey = '';
    }
    return;
  }
  const key = [tone.brightness, tone.gamma, tone.red, tone.green, tone.blue].join('/');
  if (key === target.toneKey) return;
  target.toneKey = key;
  if (!target.toneSvg) {
    const doc = canvas.ownerDocument,
      ns = 'http://www.w3.org/2000/svg',
      create = (tag) => doc.createElementNS(ns, tag);
    const svg = create('svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    const filter = create('filter');
    filter.id = 'prism-calibration-tone-' + ++nextFilter;
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const transfer = create('feComponentTransfer');
    target.toneFns = ['R', 'G', 'B'].map((c) => {
      const func = create('feFunc' + c);
      func.setAttribute('type', 'gamma');
      transfer.append(func);
      return func;
    });
    filter.append(transfer);
    svg.append(filter);
    doc.body.append(svg);
    target.toneSvg = svg;
    target.toneFilter = filter;
  }
  target.toneFns.forEach((fn, i) => {
    fn.setAttribute('amplitude', tone.brightness * tone[['red', 'green', 'blue'][i]]);
    fn.setAttribute('exponent', 1 / tone.gamma);
  });
  canvas.style.filter = 'url("#' + target.toneFilter.id + '")';
}
export function releaseSurface(target) {
  target.toneSvg?.remove();
  if (target.meshInput) target.meshInput.width = 1;
}

/* Solve a 2-D affine map per triangular cell. The full-projector perspective transform
   still acts on the result. The tiny clip overlap avoids hairline gaps on shared edges. */
function warpTriangles(target, config, w, h) {
  const [columns, rows] = meshDimensions(config);
  const mesh = config.mesh;
  const prior = target.meshPlan;
  if (
    prior &&
    prior.width === w &&
    prior.height === h &&
    prior.columns === columns &&
    prior.rows === rows &&
    mesh.every(([x, y], i) => x === prior.points[i][0] && y === prior.points[i][1])
  )
    return prior.triangles;
  const { unit, faces } = topology(columns, rows);
  const triangles = [];
  target.meshPlan = { width: w, height: h, columns, rows, points: mesh.map((p) => [...p]), triangles };
  if (mesh.every(([x, y], i) => Math.abs(x - unit[i][0]) < 1e-10 && Math.abs(y - unit[i][1]) < 1e-10))
    return triangles;
  for (const indices of faces) {
    const [[s0, t0], [s1, t1], [s2, t2]] = indices.map((i) => unit[i]);
    const [[x0, y0], [x1, y1], [x2, y2]] = indices.map((i) => [mesh[i][0] * w, mesh[i][1] * h]);
    const det = (s1 - s0) * (t2 - t0) - (s2 - s0) * (t1 - t0);
    const ax = ((x1 - x0) * (t2 - t0) - (x2 - x0) * (t1 - t0)) / det;
    const bx = ((x2 - x0) * (s1 - s0) - (x1 - x0) * (s2 - s0)) / det;
    const ay = ((y1 - y0) * (t2 - t0) - (y2 - y0) * (t1 - t0)) / det;
    const by = ((y2 - y0) * (s1 - s0) - (y1 - y0) * (s2 - s0)) / det;
    const mx = (x0 + x1 + x2) / 3,
      my = (y0 + y1 + y2) / 3;
    const clip = new Path2D();
    [
      [x0, y0],
      [x1, y1],
      [x2, y2],
    ].forEach(([x, y], i) => {
      const dx = x - mx,
        dy = y - my,
        scale = 0.72 / (Math.hypot(dx, dy) || 1);
      if (i) clip.lineTo(x + dx * scale, y + dy * scale);
      else clip.moveTo(x + dx * scale, y + dy * scale);
    });
    clip.closePath();
    triangles.push({
      clip,
      transform: [ax / w, ay / w, bx / h, by / h, x0 - ax * s0 - bx * t0, y0 - ay * s0 - by * t0],
    });
  }
  return triangles;
}
function meshWarp(ctx, input, triangles, w, h) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  for (const { clip, transform } of triangles) {
    ctx.save();
    ctx.clip(clip);
    ctx.transform(...transform);
    ctx.drawImage(input, 0, 0, w, h);
    ctx.restore();
  }
}
function polygon(ctx, verts, w, h) {
  ctx.beginPath();
  verts.forEach(([x, y], i) => {
    if (i) ctx.lineTo(x * w, y * h);
    else ctx.moveTo(x * w, y * h);
  });
  ctx.closePath();
  ctx.fill();
}
function maskImage(target, masks, w, h) {
  const key = w + '/' + h + '/' + JSON.stringify(masks);
  if (target.stencilKey === key) return target.stencil;
  const c = target.stencil ?? target.canvas.ownerDocument.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'black';
  const include = masks.filter((m) => m.type === 'include');
  if (include.length) {
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-out';
    for (const m of include) polygon(ctx, m.points, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  for (const m of masks) if (m.type === 'exclude') polygon(ctx, m.points, w, h);
  target.stencilKey = key;
  target.stencil = c;
  return c;
}
export function finishMapping(target, config, w, h) {
  const { canvas, ctx } = target;
  applyTone(target, config.tone);
  const triangles = meshActive(config) ? warpTriangles(target, config, w, h) : null;
  if (triangles?.length) {
    const c = target.meshInput ?? (target.meshInput = canvas.ownerDocument.createElement('canvas'));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    c.getContext('2d', { alpha: false }).drawImage(canvas, 0, 0);
    meshWarp(ctx, c, triangles, w, h);
  }
  if (config.masks?.length) ctx.drawImage(maskImage(target, config.masks, w, h), 0, 0);
}
export function fillPattern(canvas, kind) {
  const ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  if (kind === 'gray') {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'black');
    g.addColorStop(1, 'white');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (kind === 'bars') {
    const colors = ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f', '#000'];
    colors.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(Math.floor((i * w) / 8), 0, Math.ceil(w / 8) + 1, h);
    });
  } else if (kind === 'checker') {
    const step = Math.max(1, Math.round(h / 9));
    for (let y = 0; y < h; y += step)
      for (let x = 0; x < w; x += step) {
        ctx.fillStyle = (x / step + y / step) % 2 === 0 ? '#ddd' : '#222';
        ctx.fillRect(x, y, step, step);
      }
  } else {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  }
  return canvas;
}
