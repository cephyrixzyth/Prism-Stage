import { parseScalar } from './scalar-expression.js';
// A small scalar expression language. Its AST is evaluated on the CPU and
// translated into equivalent GLSL for live projection.
const signatures = { abs: 1, sin: 1, cos: 1, sqrt: 1, min: 2, max: 2, len: 3 };
let cachedText = '',
  cached;
export function compileFormula(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 480)
    throw new Error('Use a distance expression of 1–480 characters.');
  if (source === cachedText) return cached;
  const tree = parseScalar(source, ['x', 'y', 'z'], signatures);
  function shader(node) {
    const [op, a, b, c] = node;
    if (op === 'number') return Number.isInteger(a) ? a + '.0' : String(a);
    if (!a) return 'p.' + op;
    if (op === 'neg') return '(-' + shader(a) + ')';
    if (['+', '-', '*'].includes(op)) return '(' + shader(a) + op + shader(b) + ')';
    if (op === '/') return 'safeDiv(' + shader(a) + ',' + shader(b) + ')';
    if (op === 'sqrt') return 'sqrt(max(0.,' + shader(a) + '))';
    if (op === 'len') return 'length(vec3(' + [a, b, c].map(shader).join(',') + '))';
    return op + '(' + node.slice(1).map(shader).join(',') + ')';
  }
  function evaluate(node, x, y, z) {
    const [op, a, b, c] = node;
    if (op === 'number') return a;
    if (op === 'x') return x;
    if (op === 'y') return y;
    if (op === 'z') return z;
    const v = evaluate(a, x, y, z);
    if (op === 'neg') return -v;
    if (op === 'abs') return Math.abs(v);
    if (op === 'sin') return Math.sin(v);
    if (op === 'cos') return Math.cos(v);
    if (op === 'sqrt') return Math.sqrt(Math.max(0, v));
    const w = evaluate(b, x, y, z);
    if (op === '+') return v + w;
    if (op === '-') return v - w;
    if (op === '*') return v * w;
    if (op === '/') return v / (Math.abs(w) < 1e-6 ? (w < 0 ? -1e-6 : 1e-6) : w);
    if (op === 'min') return Math.min(v, w);
    if (op === 'max') return Math.max(v, w);
    return Math.hypot(v, w, evaluate(c, x, y, z));
  }
  cachedText = source;
  cached = { glsl: shader(tree), evaluate: (x, y, z) => evaluate(tree, x, y, z) };
  return cached;
}
