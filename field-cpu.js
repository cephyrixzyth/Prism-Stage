// Software sphere tracer for browser profiles without WebGL. It uses shorter
// rays and a coarser image but keeps the three fields and material controls.
import { clamp } from './lab-form.js';

const norm = (x, y, z) => {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function box(x, y, z) {
  const a = Math.abs(x) - 1,
    b = Math.abs(y) - 1,
    c = Math.abs(z) - 1;
  return Math.hypot(Math.max(0, a), Math.max(0, b), Math.max(0, c)) + Math.min(0, Math.max(a, b, c));
}
function trap(x, y, z, mode) {
  if (mode === 0) return Math.abs(y) + 0.17 * Math.abs(z);
  if (mode === 1) return Math.abs(Math.hypot(x, y, z) - 0.72);
  return Math.min(Math.hypot(x, y), Math.hypot(y, z), Math.hypot(x, z));
}
function primitive(x, y, z, p, kind, hit) {
  if (kind >= 3) {
    if (hit) hit.trap = trap(x, y, z, p.trap);
    if (kind === 3) return Math.hypot(x, y, z) - 0.86;
    if (kind === 4) return box(x / 0.78, y / 0.78, z / 0.78) * 0.78;
    if (kind === 5) return Math.hypot(Math.hypot(x, z) - 0.73, y) - 0.19;
    return Math.max(p.custom.evaluate(x, y, z) * p.formulaStep, box(x / 1.5, y / 1.5, z / 1.5) * 1.5);
  }
  let t = 2;
  if (kind === 2) {
    let d = box(x, y, z),
      s = 1;
    for (let i = 0; i < p.iterations; i++) {
      const a = x * s - 2 * Math.floor((x * s) / 2) - 1,
        b = y * s - 2 * Math.floor((y * s) / 2) - 1,
        c = z * s - 2 * Math.floor((z * s) / 2) - 1;
      const rx = Math.abs(1 - 3 * Math.abs(a)),
        ry = Math.abs(1 - 3 * Math.abs(b)),
        rz = Math.abs(1 - 3 * Math.abs(c));
      const cut = Math.min(Math.max(rx, ry), Math.max(ry, rz), Math.max(rz, rx));
      s *= 3;
      d = Math.max(d, (cut - p.fold) / s);
      if (hit) t = Math.min(t, trap(a, b, c, p.trap));
    }
    if (hit) hit.trap = t;
    return d;
  }
  if (kind === 1) {
    const ox = x * 2.8,
      oy = y * 2.8,
      oz = z * 2.8;
    let a = ox,
      b = oy,
      c = oz,
      dr = 1;
    for (let i = 0; i < p.iterations; i++) {
      a = 2 * clamp(a, -p.fold, p.fold) - a;
      b = 2 * clamp(b, -p.fold, p.fold) - b;
      c = 2 * clamp(c, -p.fold, p.fold) - c;
      const f = clamp(1 / Math.max(a * a + b * b + c * c, 0.25), 1, 4) * p.boxScale;
      a = a * f + ox;
      b = b * f + oy;
      c = c * f + oz;
      dr = Math.abs(f) * dr + 1;
      if (hit) t = Math.min(t, trap(a, b, c, p.trap));
      if (a * a + b * b + c * c > 1e7) break;
    }
    if (hit) hit.trap = t;
    return Math.max(Math.hypot(a, b, c) / (dr * 2.8) - 0.001, box(x / 1.04, y / 1.04, z / 1.04) * 1.04);
  }
  let a = x,
    b = y,
    c = z,
    r = Math.hypot(a, b, c),
    dr = 1;
  for (let i = 0; i < p.iterations && r <= 2.7; i++) {
    if (hit) t = Math.min(t, trap(a, b, c, p.trap));
    const theta = p.power * Math.acos(clamp(c / Math.max(r, 1e-7), -1, 1)),
      phi = p.power * Math.atan2(b, a);
    const rm = Math.max(1e-7, r) ** (p.power - 1),
      q = r * rm;
    dr = p.power * rm * dr + 1;
    a = q * Math.sin(theta) * Math.cos(phi) + x;
    b = q * Math.sin(theta) * Math.sin(phi) + y;
    c = q * Math.cos(theta) + z;
    r = Math.hypot(a, b, c);
  }
  if (hit) hit.trap = t;
  return (0.5 * Math.log(Math.max(r, 1e-7)) * r) / dr;
}
export function estimate(x, y, z, p, hit) {
  let d = primitive(x, y, z, p, p.shape, hit);
  for (const o of p.operands) {
    const tint = hit ? { trap: 0 } : null;
    let other =
      o.scale *
      primitive((x - o.x) / o.scale, (y - o.y) / o.scale, (z - o.z) / o.scale, p, o.kind, tint);
    if (o.op === 1) other = -other;
    if (o.op === 0 ? other < d : other > d) {
      d = other;
      if (hit) hit.trap = tint.trap;
    }
  }
  return d;
}
export function normal(x, y, z, p, e) {
  const a = estimate(x + e, y - e, z - e, p),
    b = estimate(x - e, y - e, z + e, p),
    c = estimate(x - e, y + e, z - e, p),
    d = estimate(x + e, y + e, z + e, p);
  return norm(a - b - c + d, -a - b + c + d, -a + b - c + d);
}
function swatch(table, value) {
  const k = 3 * Math.round(255 * clamp(value, 0, 1));
  return [table[k] / 255, table[k + 1] / 255, table[k + 2] / 255];
}
export function sky(ray, p) {
  const a = swatch(p.table, 0.18),
    b = swatch(p.table, 0.88);
  const highlight = 0.07 * (1 - Math.abs(ray[1])) ** 5 + 0.75 * Math.max(0, dot(ray, p.sun)) ** 50;
  return a.map((n, i) => [0.012, 0.018, 0.025][i] + n * 0.13 * (ray[1] * 0.5 + 0.5) + b[i] * highlight);
}
export function albedo(hit, z, p) {
  return swatch(
    p.table,
    0.42 * (1 - p.trapStrength) +
      p.trapStrength *
        clamp(0.5 + 0.43 * Math.cos(9 * hit.trap + 0.62 * z) + 0.07 * Math.sin(19 * hit.trap), 0, 1),
  );
}
function shade(x, y, z, ray, p, eps) {
  const hit = { trap: 0 };
  estimate(x, y, z, p, hit);
  const n = normal(x, y, z, p, eps),
    col = albedo(hit, z, p),
    diff = Math.max(0, dot(n, p.sun));
  let ao = 1,
    shadow = 1;
  const ox = x + n[0] * eps * 5,
    oy = y + n[1] * eps * 5,
    oz = z + n[2] * eps * 5;
  if (p.occlusion) {
    let depth = 0;
    for (let k = 1; k <= 3; k++) {
      const h = k * 0.067;
      depth += (h - estimate(x + n[0] * h, y + n[1] * h, z + n[2] * h, p)) * 0.58 ** (k - 1);
    }
    ao = 1 - p.occlusion * (1 - clamp(1 - 3.3 * depth, 0, 1));
  }
  if (p.shadow) {
    let travel = 0.017,
      vis = 1;
    for (let k = 0; k < 12 && travel < 3.8; k++) {
      const h = estimate(ox + p.sun[0] * travel, oy + p.sun[1] * travel, oz + p.sun[2] * travel, p);
      if (h < eps * 0.65) {
        vis = 0;
        break;
      }
      vis = Math.min(vis, (9 * h) / travel);
      travel += clamp(h, 0.024, 0.48);
    }
    shadow = 1 - p.shadow * (1 - clamp(vis, 0, 1));
  }
  const half = norm(p.sun[0] - ray[0], p.sun[1] - ray[1], p.sun[2] - ray[2]);
  const shine =
    Math.max(0, dot(n, half)) ** (106 - 101 * p.roughness) * (1.08 - 0.73 * p.roughness) * shadow;
  const lit = col.map(
    (a, i) =>
      a * (0.19 + 0.16 * Math.max(n[1], 0) + 0.83 * diff * shadow) * ao +
      ((1 - p.metallic) * [1, 0.94, 0.85][i] + p.metallic * a) * shine,
  );
  if (p.reflection) {
    const d = dot(ray, n),
      reflection = ray.map((v, i) => v - 2 * d * n[i]);
    let reflected = sky(reflection, p),
      t = 0.018;
    for (let k = 0; k < 9 && t < 3.5; k++) {
      const a = ox + t * reflection[0],
        b = oy + t * reflection[1],
        c = oz + t * reflection[2],
        dist = estimate(a, b, c, p);
      if (dist < eps) {
        estimate(a, b, c, p, hit);
        reflected = albedo(hit, c, p).map((v) => v * 0.52);
        break;
      }
      t += Math.max(eps, 0.82 * dist);
    }
    const reflectivity = p.reflection * (0.46 + 0.48 * (1 - Math.max(0, -d)) ** 3);
    return lit.map((v, i) => v + (reflected[i] - v) * reflectivity);
  }
  return lit;
}
export function fieldCpu(surface) {
  const ctx = surface.getContext('2d', { alpha: false });
  let image;
  return {
    render(p) {
      const w = surface.width,
        h = surface.height;
      if (!image || image.width !== w || image.height !== h) image = ctx.createImageData(w, h);
      const [cx, cy, cz] = p.eye,
        f = norm(-cx, -cy, -cz),
        right = norm(-f[2], 0, f[0]);
      const up = [-right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1]];
      const radius2 = dot(p.eye, p.eye),
        eps = clamp((p.fine ? 0.4 : 0.65) / h, 0.0012, 0.012),
        steps = p.fine ? 70 : 43;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
          const u = (x + 0.5 - w / 2) / h,
            v = (h / 2 - y - 0.5) / h;
          const ray = norm(
            f[0] * p.focal + right[0] * u + up[0] * v,
            f[1] * p.focal + up[1] * v,
            f[2] * p.focal + right[2] * u + up[2] * v,
          );
          const a = dot(p.eye, ray),
            disc = a * a - radius2 + p.bound * p.bound;
          let color = sky(ray, p);
          if (disc > 0) {
            const r = Math.sqrt(disc),
              end = -a + r;
            let t = Math.max(0, -a - r);
            for (let k = 0; k < steps && t < end; k++) {
              const px = cx + t * ray[0],
                py = cy + t * ray[1],
                pz = cz + t * ray[2],
                d = estimate(px, py, pz, p);
              if (d < eps) {
                color = shade(px, py, pz, ray, p, eps);
                break;
              }
              t += Math.max(eps * 0.4, 0.78 * d);
            }
          }
          for (let k = 0; k < 3; k++)
            image.data[i + k] = 255 * clamp(color[k] * p.exposure, 0, 1) ** 0.82;
          image.data[i + 3] = 255;
        }
      ctx.putImageData(image, 0, 0);
    },
  };
}
