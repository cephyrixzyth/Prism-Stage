// Recipes use only the seeded context passed by the catalog.
export const TAU = Math.PI * 2;
export const round = (v) => Number(v.toFixed(5)) || 0;
export const between = (c, low, high) => round(low + (high - low) * c.rand());
export const integer = (c, low, high) => Math.floor(low + (high - low + 1) * c.rand());
export const direction = (c) => (c.rand() < 0.5 ? -1 : 1);
export const positiveSeed = (c) => 1 + (c.seed % 2147483646);
export function stops(c, order = [0, 1, 2, 3, 4]) {
  return order.map((k, i) => ({ at: i / (order.length - 1), color: c.palette.colors[k] }));
}
export function motionTrack(c, target, low, high, band = 'none', amount = 0) {
  const middle = (low + high) * 0.5;
  const shape = [
    [
      [0, middle],
      [0.51, high],
      [1, middle],
    ],
    [
      [0, middle],
      [0.25, high],
      [0.74, low],
      [1, middle],
    ],
    [
      [0, low],
      [0.27, high],
      [0.56, low],
      [0.8, middle],
      [1, low],
    ],
    [
      [0, low],
      [0.28, middle],
      [0.5, high],
      [0.72, middle],
      [1, low],
    ],
  ][c.motion];
  return {
    target,
    band,
    amount,
    keys: shape.map(([t, v]) => ({ t: round(t * c.duration), v: round(v), curve: 'smooth' })),
  };
}
