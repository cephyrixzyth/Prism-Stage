// CPU path integration in a dedicated worker. A sample follows one random
// diffuse or rough glossy direction at each bounce, in addition to sampling
// the directional area light. Averaged radiance is tone-mapped for display.
import { stillParams } from './field-lab.js';
import { estimate, normal, sky, albedo } from './field-cpu.js';
import { clamp } from './lab-form.js';
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  };
}
function hemisphere(n, rng, spread = 1) {
  const u = unit(cross(n, Math.abs(n[1]) > 0.83 ? [1, 0, 0] : [0, 1, 0])),
    v = cross(n, u);
  const a = rng() * Math.PI * 2,
    r = Math.sqrt(rng()) * spread,
    z = Math.sqrt(Math.max(0, 1 - r * r));
  return unit(n.map((x, k) => x * z + r * (u[k] * Math.cos(a) + v[k] * Math.sin(a))));
}
function intersect(origin, ray, p, eps, limit = 90) {
  const b = dot(origin, ray),
    disc = b * b - dot(origin, origin) + p.bound * p.bound;
  if (disc <= 0) return null;
  const root = Math.sqrt(disc),
    end = -b + root;
  let t = Math.max(0, -b - root);
  for (let i = 0; i < limit && t < end; i++) {
    const x = origin[0] + t * ray[0],
      y = origin[1] + t * ray[1],
      z = origin[2] + t * ray[2],
      d = estimate(x, y, z, p);
    if (d < eps) return [x, y, z];
    t += Math.max(eps * 0.36, d * 0.77);
  }
  return null;
}
function path(eye, ray, p, bounces, rng, eps) {
  let origin = eye,
    weight = [1, 1, 1],
    radiance = [0, 0, 0];
  for (let bounce = 0; bounce <= bounces; bounce++) {
    const point = intersect(origin, ray, p, eps);
    if (!point) {
      const env = sky(ray, p);
      for (let k = 0; k < 3; k++) radiance[k] += weight[k] * env[k];
      break;
    }
    const [x, y, z] = point,
      hit = { trap: 0 };
    estimate(x, y, z, p, hit);
    const n = normal(x, y, z, p, eps),
      base = albedo(hit, z, p);
    origin = point.map((v, k) => v + n[k] * eps * 5);
    const light = hemisphere(p.sun, rng, 0.095),
      ndotl = Math.max(0, dot(n, light));
    const blocked = p.shadow && ndotl > 0 && intersect(origin, light, p, eps * 0.8, 55);
    const direct = blocked ? 1 - p.shadow : 1;
    const half = unit(light.map((v, k) => v - ray[k]));
    const highlight = Math.max(0, dot(n, half)) ** (5 + 120 * (1 - p.roughness) ** 2);
    const fresnel = (1 - Math.max(0, -dot(ray, n))) ** 5;
    const glossy = clamp(0.04 + p.reflection * 0.58 + p.metallic * 0.25 + fresnel * 0.16, 0.04, 0.94);
    for (let k = 0; k < 3; k++)
      radiance[k] +=
        weight[k] *
        direct *
        ndotl *
        (base[k] * (1 - glossy) + highlight * glossy * (1 - p.roughness * 0.8));
    if (bounce === bounces) break;
    if (rng() < glossy) {
      const reflected = unit(ray.map((v, k) => v - 2 * dot(ray, n) * n[k]));
      ray = hemisphere(reflected, rng, Math.max(0.015, p.roughness ** 2));
      if (dot(n, ray) <= 0) ray = reflected;
      for (let k = 0; k < 3; k++) weight[k] *= 0.94 * (1 - p.metallic) + base[k] * p.metallic;
    } else {
      ray = hemisphere(n, rng);
      for (let k = 0; k < 3; k++) weight[k] *= base[k];
    }
  }
  return radiance;
}
self.onmessage = ({ data }) => {
  try {
    const { width: w, height: h, samples, bounces, seed, time, settings } = data;
    const p = stillParams(settings, time),
      f = unit(p.eye.map((v) => -v)),
      r = unit(cross(f, [0, 1, 0])),
      u = cross(r, f);
    const sum = new Float32Array(w * h * 3),
      eps = clamp(0.35 / h, 0.0004, 0.007),
      rows = Math.max(1, Math.floor(3000 / w));
    for (let sample = 1; sample <= samples; sample++) {
      for (let y0 = 0; y0 < h; y0 += rows) {
        const count = Math.min(rows, h - y0),
          pixels = new Uint8ClampedArray(w * count * 4);
        for (let y = y0, i = 0; y < y0 + count; y++)
          for (let x = 0; x < w; x++, i += 4) {
            const index = y * w + x,
              rng = random(
                (seed ^ Math.imul(index + 1, 0x85ebca6b) ^ Math.imul(sample, 0x9e3779b9)) >>> 0,
              );
            const px = (x + rng() - w / 2) / h,
              py = (h / 2 - y - rng()) / h,
              ray = unit(f.map((v, k) => v * p.focal + r[k] * px + u[k] * py));
            const color = path(p.eye, ray, p, bounces, rng, eps);
            for (let k = 0; k < 3; k++) {
              const slot = 3 * index + k;
              sum[slot] += color[k] * p.exposure;
              const linear = sum[slot] / sample;
              pixels[i + k] = 255 * Math.pow(clamp(linear / (0.5 + linear), 0, 1), 1 / 2.2);
            }
            pixels[i + 3] = 255;
          }
        self.postMessage(
          {
            type: 'tile',
            sample,
            width: w,
            height: count,
            y: y0,
            progress: (sample - 1 + (y0 + count) / h) / samples,
            pixels: pixels.buffer,
          },
          [pixels.buffer],
        );
      }
    }
    self.postMessage({ type: 'done' });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
