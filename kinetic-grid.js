// Grid solvers use unit cell spacing. Both keep the longest axis bounded as the output changes.
function gridFor(canvas, detail) {
  const longest = Math.round(60 + detail * 84);
  const scale = longest / Math.max(canvas.width, canvas.height);
  const width = Math.max(12, Math.round(canvas.width * scale));
  const height = Math.max(12, Math.round(canvas.height * scale));
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const pen = image.getContext('2d');
  const pixels = pen.createImageData(width, height);
  return {
    width,
    height,
    paint(ctx, table, valueAt, smooth) {
      const bytes = pixels.data;
      for (let i = 0; i < width * height; i++) {
        const k = Math.max(0, Math.min(255, Math.round(valueAt(i) * 255))) * 3;
        bytes[4 * i] = table[k];
        bytes[4 * i + 1] = table[k + 1];
        bytes[4 * i + 2] = table[k + 2];
        bytes[4 * i + 3] = 255;
      }
      pen.putImageData(pixels, 0, 0);
      ctx.imageSmoothingEnabled = smooth;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    },
  };
}
export function waveTank(canvas, s, rng) {
  const grid = gridFor(canvas, s.detail),
    { width: w, height: h } = grid;
  const size = w * h,
    solid = new Uint8Array(size);
  const sources = [],
    phase = rng() * 2 * Math.PI;
  const place = (x, y, offset = 0) =>
    sources.push([Math.round(x * (w - 1)) + w * Math.round(y * (h - 1)), offset]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1),
        v = y / (h - 1);
      let wall = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      if (s.layout === 'slits')
        wall ||= x === Math.round(w * 0.4) && Math.abs(v - 0.32) > 0.06 && Math.abs(v - 0.68) > 0.06;
      if (s.layout === 'islands')
        wall ||=
          Math.hypot(((u - 0.47) * w) / h, v - 0.31) < 0.115 ||
          Math.hypot(((u - 0.64) * w) / h, v - 0.69) < 0.15;
      solid[y * w + x] = wall;
    }
  if (s.layout === 'slits' || s.layout === 'islands') {
    for (let j = 1; j < 10; j++) place(0.1, j / 10, s.layout === 'islands' ? j * 0.3 : 0);
  } else if (s.layout === 'crossing') {
    place(0.25, 0.3);
    place(0.75, 0.7, 1.9);
    place(0.5, 0.78, 0.65);
  } else {
    for (let i = 0; i < 8; i++) place(0.08 + rng() * 0.84, 0.1 + rng() * 0.8, i * 1.7);
  }
  let field = new Float32Array(size),
    previous = new Float32Array(size),
    tick = 0;
  return {
    step(force) {
      const baseDecay = 0.998 - 0.008 * (1 - s.coupling);
      const decay = Math.pow(baseDecay, s.waveDamping);
      for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (solid[i]) continue;
          const center = field[i];
          const lap =
            (solid[i - 1] ? center : field[i - 1]) +
            (solid[i + 1] ? center : field[i + 1]) +
            (solid[i - w] ? center : field[i - w]) +
            (solid[i + w] ? center : field[i + w]) -
            4 * center;
          previous[i] = center + decay * (center - previous[i]) + s.waveTravel * lap;
        }
      tick++;
      for (const [i, offset] of sources) {
        const angle = tick * (0.18 + s.coupling * 0.19) * s.driveFrequency + phase + offset;
        const burst =
          s.layout === 'rain' ? Math.pow(Math.max(0, Math.cos(tick * 0.067 + offset)), 8) : 1;
        previous[i] += Math.sin(angle) * burst * (0.42 + force * 0.45);
      }
      [previous, field] = [field, previous];
    },
    draw(ctx, table) {
      grid.paint(
        ctx,
        table,
        (i) => {
          if (solid[i]) return 0.025;
          const slope = (field[i + 1] - field[i - 1]) * 0.9 + (field[i + w] - field[i - w]) * 0.5;
          const height = field[i];
          return (
            0.4 +
            0.34 * Math.tanh(slope * 4.5) +
            0.26 * Math.tanh(height * 2.1) +
            0.17 * Math.pow(Math.max(0, Math.cos(height * 10)), 12) * Math.min(1, Math.abs(slope) * 3)
          );
        },
        true,
      );
    },
    warmup: 240,
  };
}
export function cyclicLattice(canvas, s, rng) {
  const grid = gridFor(canvas, s.detail),
    { width: w, height: h } = grid,
    size = w * h;
  const phases = s.layout === 'hex' ? 9 : s.layout === 'seams' ? 16 : 12;
  let cells = new Uint8Array(size),
    next = new Uint8Array(size);
  const kernel =
    s.layout === 'diamond'
      ? [
          [0, -1],
          [-1, 0],
          [1, 0],
          [0, 1],
        ]
      : [
          [-1, -1],
          [0, -1],
          [1, -1],
          [-1, 0],
          [1, 0],
          [-1, 1],
          [0, 1],
          [1, 1],
        ];
  const neighbors = Array.from({ length: size }, (_, i) => {
    const x = i % w,
      y = Math.floor(i / w);
    const offsets =
      s.layout === 'hex'
        ? [
            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0],
            [y % 2 ? 1 : -1, -1],
            [y % 2 ? 1 : -1, 1],
          ]
        : kernel;
    return offsets.map(([dx, dy]) => ((y + h + dy) % h) * w + ((x + w + dx) % w));
  });
  const origins = Array.from({ length: 6 }, () => [rng() * w, rng() * h, rng() * phases]);
  for (let i = 0; i < size; i++) {
    const x = i % w,
      y = Math.floor(i / w);
    let phase;
    if (s.layout === 'seams') phase = x < w / 2 ? x * 0.46 + y * 0.11 : -x * 0.13 + y * 0.54;
    else if (s.layout === 'diamond') phase = (Math.abs(x - w * 0.34) + Math.abs(y - h * 0.62)) * 0.75;
    else if (s.layout === 'hex')
      phase =
        ((Math.atan2(y - h / 2, x - w / 2) + Math.PI) * phases) / Math.PI +
        Math.hypot(x - w / 2, y - h / 2) * 0.32;
    else phase = Math.min(...origins.map(([a, b, c]) => Math.hypot(x - a, y - b) * 0.73 + c));
    cells[i] = Math.floor(((phase % phases) + phases + (rng() < s.seedNoise ? rng() * 3 : 0)) % phases);
  }
  let tick = 0;
  return {
    step(force) {
      const threshold = s.threshold || (s.coupling < 0.68 ? 1 : 2);
      for (let i = 0; i < size; i++) {
        const target = (cells[i] + 1) % phases;
        let n = 0;
        for (const j of neighbors[i]) if (cells[j] === target) n++;
        next[i] = n >= threshold ? target : cells[i];
      }
      tick++;
      if (force > 0.5 && tick % 7 === 0) {
        const pivot = Math.floor(rng() * size);
        next[pivot] = (next[pivot] + 1) % phases;
      }
      [cells, next] = [next, cells];
    },
    draw(ctx, table) {
      grid.paint(
        ctx,
        table,
        (i) => {
          const phi = cells[i] / phases;
          const edge = cells[i] !== cells[neighbors[i][0]];
          return Math.min(
            1,
            0.05 + 0.78 * (0.5 - 0.5 * Math.cos(2 * Math.PI * phi)) + (edge ? 0.16 : 0),
          );
        },
        false,
      );
    },
    warmup: 15,
  };
}
