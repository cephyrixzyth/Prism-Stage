import { parseScalar } from './scalar-expression.js';

const variables = ['x', 'y', 'z', 'r', 'r2', 'theta', 'pi', 'a', 'b', 'c', 'd'];
export const expressionParams = ['a', 'b', 'c', 'd'];
const unary = {
  sin: Math.sin,
  cos: Math.cos,
  abs: Math.abs,
  atan: Math.atan,
  sqrt: (n) => Math.sqrt(Math.max(0, n)),
  floor: Math.floor,
  fract: (n) => n - Math.floor(n),
};
const binary = { min: Math.min, max: Math.max, atan2: Math.atan2, hypot: Math.hypot };
const signatures = Object.fromEntries([
  ...Object.keys(unary).map((name) => [name, 1]),
  ...Object.keys(binary).map((name) => [name, 2]),
]);
const operations = {
  ...binary,
  '+': (x, y) => x + y,
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => x / (Math.abs(y) < 1e-9 ? (y < 0 ? -1e-9 : 1e-9) : y),
};
const compiled = new Map();

// Build functions once. All axes read one scratch object per transform and
// sample, so nested evaluations do not allocate operand arrays.
function build(node) {
  const [op, left, right] = node;
  if (op === 'number') return () => left;
  if (op === 'pi') return () => Math.PI;
  if (op === 'r') return (p) => Math.sqrt(p.r2);
  if (op === 'theta') return (p) => Math.atan2(p.y, p.x);
  if (variables.includes(op)) return (p) => p[op];
  const a = build(left);
  if (op === 'neg') return (p) => -a(p);
  if (Object.hasOwn(unary, op)) {
    const fn = unary[op];
    return (p) => fn(a(p));
  }
  const b = build(right),
    fn = operations[op];
  return (p) => fn(a(p), b(p));
}
function compile(source, axis) {
  if (compiled.has(source)) return compiled.get(source);
  try {
    const fn = build(parseScalar(source, variables, signatures));
    if (compiled.size >= 128) compiled.delete(compiled.keys().next().value);
    compiled.set(source, fn);
    return fn;
  } catch (error) {
    throw Error(axis + ' expression: ' + error.message);
  }
}
export const defaultExpression = () => ({
  x: 'x + a * sin(b * y)',
  y: 'y + a * sin(b * x)',
  weight: 0.5,
  params: { a: 0.35, b: 3, c: 0, d: 0 },
});
function numeric(value, label) {
  if (!Number.isFinite(value) || Math.abs(value) > 1000)
    throw Error(label + ' must be from −1000 to 1000.');
  return value;
}
export function validateExpression(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw Error('Invalid variation expression.');
  compile(raw.x, 'X');
  compile(raw.y, 'Y');
  if (raw.z !== undefined) compile(raw.z, 'Z');
  const { params } = raw;
  if (
    !params ||
    typeof params !== 'object' ||
    Array.isArray(params) ||
    Object.keys(params).some((k) => !expressionParams.includes(k))
  )
    throw Error('Use local expression parameters a, b, c and d.');
  return {
    x: raw.x,
    y: raw.y,
    ...(raw.z === undefined ? {} : { z: raw.z }),
    weight: numeric(raw.weight, 'Expression weight'),
    params: Object.fromEntries(expressionParams.map((k) => [k, numeric(params[k], 'Parameter ' + k)])),
  };
}
export function prepareExpressionForm(form) {
  if (!form) return form;
  const programs = form.expressionMix || (form.expression ? [form.expression] : []);
  if (!programs.some((p) => p.weight !== 0)) return form;
  return {
    ...form,
    compiledExpressions: programs
      .filter((p) => p.weight !== 0)
      .map((p) => ({
        x: compile(p.x, 'X'),
        y: compile(p.y, 'Y'),
        z: p.z === undefined ? null : compile(p.z, 'Z'),
        weight: p.weight,
        scope: { ...p.params, x: 0, y: 0, z: 0, r2: 0 },
      })),
  };
}
export function interpolateExpressions(a, b, t) {
  if (!a && !b) return {};
  const lerp = (v, w) => v + (w - v) * t;
  if (a && b && a.x === b.x && a.y === b.y && a.z === b.z) {
    return {
      expression: {
        x: a.x,
        y: a.y,
        ...(a.z === undefined ? {} : { z: a.z }),
        weight: lerp(a.weight, b.weight),
        params: Object.fromEntries(expressionParams.map((k) => [k, lerp(a.params[k], b.params[k])])),
      },
    };
  }
  const parts = [];
  if (a) parts.push({ ...a, weight: a.weight * (1 - t) });
  if (b) parts.push({ ...b, weight: b.weight * t });
  return parts.length === 1 ? { expression: parts[0] } : { expressionMix: parts };
}
