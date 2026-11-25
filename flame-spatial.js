// Flame coordinates are measured in world units. Camera angles in the native
// editor use degrees. JWildfire's serialized cam_pitch/yaw/roll fields use radians.
export const DEPTH_PLANES = ['yzCoefs', 'zxCoefs', 'yzPost', 'zxPost'];
export const CAMERA_FIELDS = [
  ['yaw', 'Camera yaw °', 'cam_yaw'],
  ['pitch', 'Camera pitch °', 'cam_pitch'],
  ['bank', 'Camera bank °', 'cam_roll'],
  ['perspective', 'Perspective', 'cam_persp'],
  ['posX', '3D camera X', 'cam_pos_x'],
  ['posY', '3D camera Y', 'cam_pos_y'],
  ['posZ', '3D camera Z', 'cam_pos_z'],
];
export const radians = Math.PI / 180;
export function cameraMatrix(camera) {
  const cy = Math.cos(-(camera.yaw || 0) * radians),
    sy = Math.sin(-(camera.yaw || 0) * radians);
  const cb = Math.cos((camera.bank || 0) * radians),
    sb = Math.sin((camera.bank || 0) * radians);
  const cp = Math.cos((camera.pitch || 0) * radians),
    sp = Math.sin((camera.pitch || 0) * radians);
  // Basis for yaw about Z, bank about Y, then pitch about X.
  const basis = [
    cb * cy,
    -cb * sy,
    sb,
    cp * sy + sp * sb * cy,
    cp * cy - sp * sb * sy,
    -sp * cb,
    sp * sy - cp * sb * cy,
    sp * cy + cp * sb * sy,
    cp * cb,
  ];
  // Native 3D rotates around the origin before translating the camera or framing the image.
  if (camera.roll) {
    const cr = Math.cos(camera.roll * radians),
      sr = Math.sin(camera.roll * radians);
    for (let column = 0; column < 3; column++) {
      const x = basis[column],
        y = basis[3 + column];
      basis[column] = cr * x - sr * y;
      basis[3 + column] = sr * x + cr * y;
    }
  }
  return basis;
}
export function projectPoint(p, c, m, out) {
  const z = m[6] * p.x + m[7] * p.y + m[8] * p.z + (c.posZ || 0);
  const denominator = 1 - (c.perspective || 0) * z + (c.posZ || 0);
  if (denominator < 1e-8) return false;
  out.x = (m[0] * p.x + m[1] * p.y + m[2] * p.z + (c.posX || 0)) / denominator;
  out.y = (m[3] * p.x + m[4] * p.y + m[5] * p.z + (c.posY || 0)) / denominator;
  return true;
}
// JWildfire applies the three linear plane maps first, then sums the plane offsets.
export function affinePoint(p, xy, yz, zx) {
  let x = xy[0] * p.x + xy[2] * p.y,
    y = xy[1] * p.x + xy[3] * p.y,
    z = p.z;
  if (yz) {
    const nextY = yz[0] * y + yz[2] * z;
    z = yz[1] * y + yz[3] * z;
    y = nextY;
  }
  if (zx) {
    const nextX = zx[0] * x + zx[2] * z;
    z = zx[1] * x + zx[3] * z;
    x = nextX;
  }
  p.x = x + xy[4] + (zx?.[4] ?? 0);
  p.y = y + xy[5] + (yz?.[4] ?? 0);
  p.z = z + (yz?.[5] ?? 0) + (zx?.[5] ?? 0);
}
export function defaultBinding() {
  return {
    driver: 'color',
    target: 'xyz',
    strength: 0.45,
    phase: 0,
    closed: false,
    points: [
      [-0.72, -0.35, -0.55],
      [-0.26, 0.45, -0.15],
      [0.28, 0.34, 0.4],
      [0.72, -0.24, 0.6],
    ],
  };
}
export function validateBinding(v) {
  if (
    !v ||
    !['color', 'x', 'y', 'z'].includes(v.driver) ||
    !['xyz', 'x', 'y', 'z'].includes(v.target) ||
    typeof v.closed !== 'boolean' ||
    !Number.isFinite(v.strength) ||
    Math.abs(v.strength) > 8 ||
    !Number.isFinite(v.phase) ||
    Math.abs(v.phase) > 1 ||
    !Array.isArray(v.points) ||
    v.points.length < (v.closed ? 3 : 2) ||
    v.points.length > 24
  )
    throw Error('Invalid orbit guide driver, target, scale, phase or point count.');
  const points = v.points.map((p) => {
    if (!Array.isArray(p) || p.length !== 3 || !p.every((n) => Number.isFinite(n) && Math.abs(n) <= 16))
      throw Error('Guide points need three flame coordinates from −16 to 16.');
    return [...p];
  });
  if (points.every((p) => p.every((n, i) => n === points[0][i])))
    throw Error('The orbit guide needs two distinct points.');
  return {
    driver: v.driver,
    target: v.target,
    strength: v.strength,
    phase: v.phase,
    closed: v.closed,
    points,
  };
}
export function prepareBinding(binding) {
  if (!binding) return null;
  const edges = [],
    pts = binding.points;
  let length = 0;
  for (let i = 0; i < pts.length - (binding.closed ? 0 : 1); i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2];
    const span = Math.hypot(dx, dy, dz);
    if (span > 0) {
      edges.push({ a, delta: [dx, dy, dz], from: length, to: length + span });
      length += span;
    }
  }
  return { ...binding, edges, length };
}
export function bindPoint(p, guide) {
  if (!guide || !guide.strength || !guide.length) return;
  let u = (guide.driver === 'color' ? p.color : 0.5 + 0.5 * p[guide.driver]) + guide.phase;
  u = guide.closed ? u - Math.floor(u) : Math.max(0, Math.min(1, u));
  const distance = u * guide.length;
  let low = 0,
    high = guide.edges.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (guide.edges[mid].to < distance) low = mid + 1;
    else high = mid;
  }
  const edge = guide.edges[low],
    f = (distance - edge.from) / (edge.to - edge.from);
  if (guide.target === 'xyz' || guide.target === 'x')
    p.x += guide.strength * (edge.a[0] + f * edge.delta[0]);
  if (guide.target === 'xyz' || guide.target === 'y')
    p.y += guide.strength * (edge.a[1] + f * edge.delta[1]);
  if (guide.target === 'xyz' || guide.target === 'z')
    p.z += guide.strength * (edge.a[2] + f * edge.delta[2]);
}
