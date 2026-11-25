// MilkDrop 3 double-preset header names, in the generator's order. Classic
// Prism shows still use their own image-space masks in milk-lab.js.
export const nativePatterns = {
  zoom: 'Uniform zoom blend',
  side: 'Directional wipe',
  plasma: 'Plasma',
  plasma2: 'Plasma II',
  plasma3: 'Plasma III',
  cercle: 'Circular iris',
  square: 'Square iris',
  snail: 'Spiral',
  snail2: 'Tight spiral',
  snail3: 'Coiled spiral',
  triangle: 'Diamond',
  donuts: 'Concentric rings',
  corner: 'Corner iris',
  patches: 'Patches',
  checkerboard: 'Checkerboard',
  bubbles: 'Bubbles',
  stars: 'Five-ray star',
  stars2: 'Ten-ray star',
  clock: 'Clock',
  nuclear: 'Three-ray fan',
  arrow: 'Arrow',
  cisor: 'Corner scissors',
  wave: 'Corner waves',
  curtain: 'Curtain',
  vertical: 'Vertical wipe',
  horizontal: 'Horizontal wipe',
  linesvertical: 'Vertical stripes',
  lineshorizontal: 'Horizontal stripes',
  cross: 'Cross',
  cross2: 'Cut-out cross',
};
export const reversiblePatterns = ['cercle', 'triangle', 'corner', 'patches'];
export const defaultRandoms = [0.3, 0.55, 0.65, 0.35, 0.45];
const columns = 64,
  rows = 48,
  stride = columns + 1;
const vertexCount = stride * (rows + 1);
const clamp = (v) => Math.max(0, Math.min(1, v));

function plasmaField(randoms, aspectX, aspectY, displacement) {
  const data = new Float64Array(vertexCount);
  const at = (x, y) => y * stride + x;
  data[0] = randoms[1];
  data[columns] = randoms[2];
  data[at(0, rows)] = randoms[3];
  data[at(columns, rows)] = randoms[4];
  const offsets = randoms.map((v) => 2 * v - 1);
  function subdivide(left, right, top, bottom, amplitude) {
    const mx = (left + right) >> 1,
      my = (top + bottom) >> 1;
    const tl = data[at(left, top)],
      tr = data[at(right, top)];
    const bl = data[at(left, bottom)],
      br = data[at(right, bottom)];
    if (bottom - top >= 2) {
      if (left === 0) data[at(left, my)] = (tl + bl) / 2 + amplitude * aspectY * offsets[0];
      data[at(right, my)] = (tr + br) / 2 + amplitude * aspectY * offsets[1];
    }
    if (right - left >= 2) {
      if (top === 0) data[at(mx, top)] = (tl + tr) / 2 + amplitude * aspectX * offsets[2];
      data[at(mx, bottom)] = (bl + br) / 2 + amplitude * aspectX * offsets[3];
    }
    if (right - left < 2 || bottom - top < 2) return;
    data[at(mx, my)] =
      (data[at(left, my)] + data[at(right, my)] + data[at(mx, top)] + data[at(mx, bottom)]) / 4 +
      amplitude * offsets[4];
    const half = amplitude / 2;
    subdivide(left, mx, top, my, half);
    subdivide(mx, right, top, my, half);
    subdivide(left, mx, my, bottom, half);
    subdivide(mx, right, my, bottom, half);
  }
  subdivide(0, columns, 0, rows, displacement);
  return data;
}

// Each vertex holds a linear function of progress, clipped *before* interpolation.
// The five randoms are replayed in fixed roles; they do not seed a PRNG.
export function createBlendMesh(pattern, direction, randoms, width, height) {
  if (!Object.hasOwn(nativePatterns, pattern)) throw new Error('Unknown MilkDrop blend pattern.');
  const [r1, r2, r3, r4] = randoms;
  const ax = Math.min(1, width / height),
    ay = Math.min(1, height / width);
  const slopes = new Float32Array(vertexCount),
    offsets = new Float32Array(vertexCount);
  const flipped = (v) => (direction === -1 ? 1 - v : v);
  const angle = pattern === 'side' ? 6.28 * r1 : 6.28;
  const cosAngle = Math.cos(angle),
    sinAngle = Math.sin(angle);
  const projection = (x, y) => (x * ax - 0.5) * cosAngle + (y * ay - 0.5) * sinAngle;
  const band =
    pattern === 'side'
      ? 0.1 + 0.2 * r2
      : pattern === 'plasma'
        ? 0.12 + 0.13 * r1
        : pattern === 'plasma2' || pattern === 'plasma3'
          ? 0.25 + 0.15 * r1
          : 0.02 + 0.14 * r1 + 0.34 * r2;
  const plasma = pattern.startsWith('plasma')
    ? plasmaField(randoms, ax, ay, pattern === 'plasma3' ? 0.75 : 0.25)
    : null;
  const min = plasma ? Math.min(...plasma, pattern === 'plasma3' ? plasma[0] / 2 : plasma[0]) : 0;
  const span = plasma
    ? Math.max(...plasma, pattern === 'plasma3' ? plasma[0] / 2 : plasma[0]) - min
    : 0;
  for (let i = 0; i < vertexCount; i++) {
    // The original horizontal wipe fills its mesh in column order.
    const x =
      pattern === 'horizontal' ? Math.floor(i / (rows + 1)) / columns : (i % stride) / columns;
    const y = pattern === 'horizontal' ? (i % (rows + 1)) / rows : Math.floor(i / stride) / rows;
    const dx = (x - 0.5) * ax,
      dy = (y - 0.5) * ay;
    const rad = Math.hypot(dx, dy),
      phi = Math.atan2(dy, dx);
    const cx = (x - 1) * ax,
      cy = y * ay;
    let field = 0,
      sweep = 1;
    switch (pattern) {
      case 'zoom':
        slopes[i] = 1;
        continue;
      case 'side':
        field = 0.5 + projection(x, y) / Math.SQRT2;
        break;
      case 'plasma':
      case 'plasma2':
      case 'plasma3': {
        // The all-equal, undisplaced mesh has no extent. A centred dissolve is defined here.
        const level = span > 1e-12 ? (plasma[i] - min) / span : 0.5;
        field = pattern === 'plasma' ? level : Math.sin(2 * level);
        break;
      }
      case 'cercle':
        field = flipped(1.41421 * rad);
        break;
      case 'square':
        field = 1.41421 * Math.max(Math.abs(dx), Math.abs(dy));
        break;
      case 'snail':
      case 'snail2':
      case 'snail3':
        sweep = 2;
        field =
          rad *
          (pattern === 'snail3'
            ? Math.sin(phi + 50 * rad + 0.5)
            : Math.cos(phi + (pattern === 'snail2' ? 25 : 10) * rad - 0.2));
        break;
      case 'triangle':
        field = flipped(Math.abs(dx) + Math.abs(dy));
        break;
      case 'donuts':
        sweep = 3;
        field = Math.sin(10 * rad + 90);
        break;
      case 'corner':
        field = flipped(clamp(1.41421 * Math.hypot(dx + 0.25 * ax, dy + 0.35 * ay)));
        break;
      case 'patches':
        field = flipped(0.5 + 0.25 * (Math.cos(10 * dy) + Math.sin(10 * dx)));
        break;
      case 'checkerboard':
        sweep = 3;
        field = Math.sin(10 * cx + 90) * Math.cos(10 * cy + 90);
        break;
      case 'bubbles':
        slopes[i] = 7;
        offsets[i] =
          2 * Math.sin((x - 10 * r1) * ax * 10 + 0.5 * r3) * Math.cos(10 * dy + 0.5 * r4) - 2;
        continue;
      case 'stars':
      case 'stars2':
        sweep = 3;
        field = Math.sin(phi * (pattern === 'stars' ? 5 : 10) + 90);
        break;
      case 'clock':
      case 'nuclear':
        sweep = 3;
        field = Math.sin(phi * (pattern === 'clock' ? 1 : 3));
        break;
      case 'arrow':
        field = 0.5 + 0.5 * Math.sin(Math.cos(4 * Math.atanh(dy)) + Math.atanh(dx));
        break;
      case 'cisor':
        sweep = 3;
        field = Math.sin(5 * Math.atan2(cy, cx) + 90);
        break;
      case 'wave':
        sweep = 3;
        field = Math.sin(10 * Math.hypot(cx, cy) + 90);
        break;
      case 'curtain':
        slopes[i] = 13 / 3;
        offsets[i] = ((Math.sin((projection(x, y) + 0.5) * Math.PI) - 1) * 5) / 3;
        continue;
      case 'vertical':
      case 'horizontal':
        slopes[i] = 6;
        offsets[i] = 5 * (projection(x, y) / Math.SQRT2 - 0.5);
        continue;
      case 'linesvertical':
      case 'lineshorizontal':
        slopes[i] = 7;
        offsets[i] = 2 * Math.sin(60 * r1 * (pattern === 'linesvertical' ? dx : dy)) - 2;
        continue;
      case 'cross':
      case 'cross2':
        field = 2 * Math.min(Math.abs(dx), Math.abs(dy));
        if (pattern === 'cross2' && field >= 0.3) continue;
        break;
    }
    slopes[i] = (band + sweep) / band;
    offsets[i] = (field - 1) / band;
  }
  return { slopes, offsets };
}

// Rasterize the centred 32 × 24 composite mesh. Its duplicated centre seams
// have identical positions, so store one copy (31 × 23 distinct vertices).
export function createBlendRaster(width, height, maskWidth, maskHeight) {
  const cellsX = 30,
    cellsY = 22,
    compStride = cellsX + 1;
  const squish = (n) => 0.5 + 0.5 * (2 * n - 1) ** 3;
  const xs = Array.from({ length: compStride }, (_, i) => squish(i / cellsX));
  const ys = Array.from({ length: cellsY + 1 }, (_, i) => squish(i / cellsY));
  const lookup = [];
  for (const v of ys)
    for (const u of xs) {
      const x = Math.min(columns - 1, Math.max(0, (u - 0.5 / width) * stride));
      const y = Math.min(rows - 1, Math.max(0, (1 - v + 0.5 / height) * (rows + 1)));
      lookup.push({ index: Math.floor(y) * stride + Math.floor(x), fx: x % 1, fy: y % 1 });
    }
  const pixelCount = maskWidth * maskHeight,
    indices = new Uint16Array(pixelCount * 3);
  const weights = new Float32Array(pixelCount * 3);
  let cy = 0;
  for (let y = 0, i = 0; y < maskHeight; y++) {
    const v = (y + 0.5) / maskHeight;
    while (cy < cellsY - 1 && ys[cy + 1] < v) cy++;
    const fy = (v - ys[cy]) / (ys[cy + 1] - ys[cy]);
    let cx = 0;
    for (let x = 0; x < maskWidth; x++, i += 3) {
      const u = (x + 0.5) / maskWidth;
      while (cx < cellsX - 1 && xs[cx + 1] < u) cx++;
      const fx = (u - xs[cx]) / (xs[cx + 1] - xs[cx]);
      const a = cy * compStride + cx,
        b = a + 1,
        c = a + compStride,
        d = c + 1;
      const diagonal =
        cx < cellsX / 2 !== cy < cellsY / 2 || (cx === cellsX / 2 && cy === cellsY / 2);
      if (diagonal && fx >= fy) {
        indices.set([a, b, d], i);
        weights.set([1 - fx, fx - fy, fy], i);
      } else if (diagonal) {
        indices.set([a, c, d], i);
        weights.set([1 - fy, fy - fx, fx], i);
      } else if (fx + fy <= 1) {
        indices.set([a, b, c], i);
        weights.set([1 - fx - fy, fx, fy], i);
      } else {
        indices.set([d, b, c], i);
        weights.set([fx + fy - 1, 1 - fy, 1 - fx], i);
      }
    }
  }
  const alpha = new Uint8Array(vertexCount),
    composite = new Uint8Array(lookup.length);
  return (mesh, progress, rgba) => {
    for (let i = 0; i < alpha.length; i++)
      alpha[i] = Math.floor(255 * clamp(progress * mesh.slopes[i] + mesh.offsets[i]));
    for (let i = 0; i < lookup.length; i++) {
      const { index, fx, fy } = lookup[i];
      const upper = alpha[index] * (1 - fx) + alpha[index + 1] * fx;
      const lower = alpha[index + stride] * (1 - fx) + alpha[index + stride + 1] * fx;
      composite[i] = Math.floor(upper * (1 - fy) + lower * fy);
    }
    for (let i = 0, j = 3; i < indices.length; i += 3, j += 4)
      rgba[j] =
        composite[indices[i]] * weights[i] +
        composite[indices[i + 1]] * weights[i + 1] +
        composite[indices[i + 2]] * weights[i + 2];
  };
}
