const tau = Math.PI * 2;
const wrap = (v, period) => v - period * Math.floor(v / period);
const shortest = (v, period) => v - period * Math.round(v / period);

// Reynolds-style local alignment, separation and cohesion on a torus.
export function flock(canvas, s, random) {
  const aspect = canvas.width / canvas.height,
    count = Math.round(28 + 92 * s.detail),
    tail = 14;
  const birds = Array.from({ length: count }, (_, i) => {
    const angle = random() * tau,
      group = i % 2;
    const x =
      (s.layout === 'confluence' ? (group ? 0.76 : 0.24) + (random() - 0.5) * 0.22 : random()) * aspect;
    const y = s.layout === 'river' ? 0.25 + random() * 0.5 : random();
    const heading = s.layout === 'confluence' ? Math.PI * group + 0.5 * (random() - 0.5) : angle;
    return {
      x,
      y,
      dx: Math.cos(heading) * 0.006,
      dy: Math.sin(heading) * 0.006,
      trail: new Float32Array(tail * 2),
      group,
      tint: random(),
    };
  });
  const ax = new Float32Array(count),
    ay = new Float32Array(count);
  let tick = 0,
    cursor = 0;
  function step(force) {
    for (let i = 0; i < count; i++) {
      const b = birds[i];
      let parallelX = 0,
        parallelY = 0,
        centerX = 0,
        centerY = 0,
        avoidX = 0,
        avoidY = 0,
        n = 0;
      for (let j = 0; j < count; j++) {
        if (j === i) continue;
        const other = birds[j],
          x = shortest(other.x - b.x, aspect),
          y = shortest(other.y - b.y, 1),
          r2 = x * x + y * y;
        if (r2 > s.neighborRadius * s.neighborRadius || r2 < 1e-10) continue;
        if (s.layout !== 'confluence' || other.group === b.group) {
          parallelX += other.dx;
          parallelY += other.dy;
          centerX += x;
          centerY += y;
          n++;
        }
        if (r2 < 0.0025) {
          avoidX -= x / r2;
          avoidY -= y / r2;
        }
      }
      let fx = 0,
        fy = 0;
      if (s.layout === 'gyre' || s.layout === 'binary') {
        const split = s.layout === 'binary',
          right = b.x > aspect / 2;
        const cx = aspect * (split ? (right ? 0.73 : 0.27) : 0.5),
          cy = split ? (right ? 0.62 : 0.38) : 0.5;
        const x = b.x - cx,
          y = b.y - cy,
          r = Math.max(0.035, Math.hypot(x, y)),
          dir = split && right ? -1 : 1;
        fx = (-y * dir - x * (r - 0.32) * 2) / r;
        fy = (x * dir - y * (r - 0.32) * 2) / r;
      } else if (s.layout === 'river') {
        fx = 1;
        fy = 2.6 * (0.5 + 0.23 * Math.sin((tau * b.x) / aspect + tick * 0.012) - b.y);
      } else {
        fx = b.group ? -1 : 1;
        fy = Math.sin((tau * b.x) / aspect + tick * 0.023) * (b.group ? 0.8 : -0.8);
      }
      const blend = s.coupling;
      ax[i] =
        (n ? ((parallelX / n - b.dx) * 0.07 + (centerX / n) * 0.006) * blend : 0) +
        avoidX * 0.000009 * s.separation +
        fx * (0.00036 + force * 0.00042);
      ay[i] =
        (n ? ((parallelY / n - b.dy) * 0.07 + (centerY / n) * 0.006) * blend : 0) +
        avoidY * 0.000009 * s.separation +
        fy * (0.00036 + force * 0.00042);
    }
    for (let i = 0; i < count; i++) {
      const b = birds[i];
      b.dx += ax[i];
      b.dy += ay[i];
      const speed = Math.hypot(b.dx, b.dy) || 1,
        cap = Math.min(1, (0.006 + 0.0025 * force) / speed);
      b.dx *= cap;
      b.dy *= cap;
      b.x = wrap(b.x + b.dx, aspect);
      b.y = wrap(b.y + b.dy, 1);
      b.trail[cursor * 2] = b.x;
      b.trail[cursor * 2 + 1] = b.y;
    }
    cursor = (cursor + 1) % tail;
    tick++;
  }
  return {
    warmup: 36,
    step,
    draw(ctx, table, css) {
      const h = canvas.height,
        w = canvas.width;
      ctx.fillStyle = css[0];
      ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = Math.max(0.8, h * 0.0018);
      ctx.lineCap = 'round';
      for (const b of birds) {
        ctx.strokeStyle = css[Math.round(40 + 148 * b.tint)];
        ctx.beginPath();
        let lx, ly;
        for (let k = 0; k < tail; k++) {
          const j = (cursor + k) % tail,
            x = b.trail[2 * j],
            y = b.trail[2 * j + 1];
          if (!k || Math.abs(x - lx) > aspect / 2 || Math.abs(y - ly) > 0.5) ctx.moveTo(x * h, y * h);
          else ctx.lineTo(x * h, y * h);
          lx = x;
          ly = y;
        }
        ctx.stroke();
        const a = Math.atan2(b.dy, b.dx),
          x = b.x * h,
          y = b.y * h,
          size = Math.max(1.4, h * (0.006 + 0.006 * b.tint));
        ctx.fillStyle = css[Math.round(156 + 96 * b.tint)];
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * size * 1.5, y + Math.sin(a) * size * 1.5);
        ctx.lineTo(x + Math.cos(a + 2.65) * size * 1.4, y + Math.sin(a + 2.65) * size * 1.4);
        ctx.lineTo(x, y);
        ctx.lineTo(x + Math.cos(a - 2.65) * size * 1.4, y + Math.sin(a - 2.65) * size * 1.4);
        ctx.closePath();
        ctx.fill();
      }
    },
  };
}

// Equal point masses and two freely rotating, massless rods, with gravity.
// A midpoint integration step uses angular velocities from both joints.
function derivatives(a, b, u, v, l1, l2, g) {
  const d = a - b,
    denom = 3 - Math.cos(2 * d);
  return [
    u,
    v,
    (-3 * g * Math.sin(a) -
      g * Math.sin(a - 2 * b) -
      2 * Math.sin(d) * (v * v * l2 + u * u * l1 * Math.cos(d))) /
      (l1 * denom),
    (2 * Math.sin(d) * (2 * u * u * l1 + 2 * g * Math.cos(a) + v * v * l2 * Math.cos(d))) /
      (l2 * denom),
  ];
}
export function pendulums(canvas, s, random) {
  const w = canvas.width,
    h = canvas.height,
    n = Math.round(3 + 9 * s.detail),
    tail = 76;
  const systems = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1),
      side = i % 2 ? 1 : -1;
    let x = 0.5,
      y = 0.46,
      span = 0.24,
      a = 1.74 + t * 0.42,
      b = 2.4 - t * 0.32;
    if (s.layout === 'arcade') {
      x = 0.09 + t * 0.82;
      y = 0.31;
      span = 0.15;
      a = 0.88 * Math.cos(t * tau);
      b = 1.8 * Math.sin(t * tau + 0.42);
    }
    if (s.layout === 'mirrors') {
      x = side < 0 ? 0.34 : 0.66;
      y = 0.47;
      span = 0.18;
      a = side * (1.8 + t * 0.35);
      b = -side * (1.5 + t * 0.28);
    }
    if (s.layout === 'cascade') {
      x = 0.19 + t * 0.62;
      y = 0.17 + t * 0.51;
      span = 0.13;
      a = 1.75 + t;
      b = 0.4 + t * 1.8;
    }
    return {
      x: x * w,
      y: y * h,
      unit: Math.min(h, w) * span,
      a,
      b,
      u: (random() - 0.5) * 0.16,
      v: 0,
      l1: 0.85 + t * 0.24,
      l2: (0.54 + s.coupling * 0.64) * s.lowerRod,
      trail: new Float32Array(tail * 2),
      color: Math.round(48 + t * 200),
    };
  });
  let cursor = 0,
    ticks = 0;
  function point(p) {
    const x1 = p.x + p.unit * p.l1 * Math.sin(p.a),
      y1 = p.y + p.unit * p.l1 * Math.cos(p.a);
    return [x1, y1, x1 + p.unit * p.l2 * Math.sin(p.b), y1 + p.unit * p.l2 * Math.cos(p.b)];
  }
  return {
    warmup: tail,
    step(force) {
      const dt = 1 / 60,
        g = (7 + s.coupling * 3 + force * 3) * s.gravity;
      for (const p of systems) {
        const v = derivatives(p.a, p.b, p.u, p.v, p.l1, p.l2, g);
        const k = derivatives(
          p.a + (v[0] * dt) / 2,
          p.b + (v[1] * dt) / 2,
          p.u + (v[2] * dt) / 2,
          p.v + (v[3] * dt) / 2,
          p.l1,
          p.l2,
          g,
        );
        p.a += k[0] * dt;
        p.b += k[1] * dt;
        p.u += k[2] * dt;
        p.v += k[3] * dt;
        const xy = point(p);
        p.trail[2 * cursor] = xy[2];
        p.trail[2 * cursor + 1] = xy[3];
      }
      cursor = (cursor + 1) % tail;
      ticks++;
    },
    draw(ctx, table, css) {
      ctx.fillStyle = css[0];
      ctx.fillRect(0, 0, w, h);
      ctx.lineCap = 'round';
      for (const p of systems) {
        const [ax, ay, bx, by] = point(p);
        ctx.strokeStyle = css[p.color];
        ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.003);
        ctx.beginPath();
        for (let i = 0; i < Math.min(ticks, tail); i++) {
          const j = (i + cursor) % tail,
            x = p.trail[j * 2],
            y = p.trail[j * 2 + 1];
          if (!i) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = Math.max(0.7, Math.min(w, h) * 0.0016);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = css[246];
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1.5, 0.005 * Math.min(w, h)), 0, tau);
        ctx.fill();
      }
    },
  };
}
