import assert from 'node:assert/strict';
import test from 'node:test';
import { guardCompiledLoops, withLoopBudget } from '../milk-eel-budget.js';
const generated =
  "for(var mdparser_idx1=0;mdparser_idx1<a['n'];mdparser_idx1++){a['sum']++;a['n']=99;}";
test('count evaluates once and uses native ties-to-even rounding', () => {
  const d = { frame_eqs_str: generated };
  assert.equal(guardCompiledLoops(d), true);
  const run = new Function('a', d.frame_eqs_str);
  for (const [n, want] of [
    [2.5, 2],
    [3.5, 4],
    [0.5, 0],
    [-2, 0],
  ]) {
    const a = { n, sum: 0 };
    withLoopBudget(true, 4, 'frame', () => run(a));
    assert.equal(a.sum, want);
  }
});
test('a shared cap bounds nested invocations, and clears across frames, exceptions and nested players', () => {
  const waves = { point_eqs_str: generated };
  const d = { waves: [waves] };
  guardCompiledLoops(d);
  const point = new Function('a', waves.point_eqs_str),
    exec = () => point({ n: 2, sum: 0 });
  assert.throws(
    () =>
      withLoopBudget(true, 3, 'frame', () => {
        exec();
        exec();
      }),
    /frame exceeded 3.*wave 1 point/,
  );
  assert.doesNotThrow(() =>
    withLoopBudget(true, 4, 'frame', () => {
      exec();
      withLoopBudget(true, 2, 'frame', exec);
      exec();
    }),
  );
  const nested = {
    frame_eqs_str: generated.replace("a['sum']++;", generated.replaceAll('idx1', 'idx2')),
  };
  guardCompiledLoops(nested);
  const run = new Function('a', nested.frame_eqs_str);
  assert.throws(() => withLoopBudget(true, 3, 'frame', () => run({ n: 2, sum: 0 })), /exceeded 3/);
});
test('large literal loops and unsupported translated control structures fail before load', () => {
  assert.throws(
    () =>
      guardCompiledLoops({
        init_eqs_str: generated.replace("a['n'];mdparser", '2000000;mdparser'),
      }),
    /2000000.*65536/,
  );
  assert.throws(
    () => guardCompiledLoops({ frame_eqs_str: 'while(true){doSomething();}' }),
    /condition-controlled/,
  );
  assert.throws(
    () => guardCompiledLoops({ frame_eqs_str: 'for(;;){}' }),
    /Unrecognized counted-loop/,
  );
});
const conditional = (body, id = 1) => {
  const i = 'mdparser_idx' + id,
    c = 'mdparser_count' + (id + 1);
  return (
    '(function(){var ' +
    i +
    ';var ' +
    c +
    '=0;do{' +
    c +
    '+=1;' +
    i +
    '=(function(){' +
    body +
    '})()}while(Math.abs(' +
    i +
    ')>0.000010&&' +
    c +
    '<1048576);}());'
  );
};
function compile(body, key = 'frame_eqs_str') {
  const d = { [key]: body };
  guardCompiledLoops(d);
  return new Function('a', d[key]);
}
test('conditional loops run once and preserve post-test magnitude, threshold, ordering and nesting', () => {
  const f = compile(conditional('a.n++;return a.n < a.end ? a.truth : 0;'));
  for (const [value, expected] of [
    [0, 1],
    [1e-5, 4],
    [-1e-5, 4],
    [0.99999e-5, 1],
    [NaN, 1],
    [-0.01, 4],
  ]) {
    const a = { n: 0, end: 4, truth: value };
    withLoopBudget(true, 4, 'frame', () => f(a));
    assert.equal(a.n, expected);
  }
  const nested = compile(
    conditional(
      'a.outer++;a.n=0;' +
        conditional('a.n++;a.total++;return a.n < 2;', 3) +
        'return a.outer < 2;',
    ),
  );
  const a = { outer: 0, total: 0 };
  withLoopBudget(true, 6, 'frame', () => nested(a));
  assert.equal(a.total, 4);
  assert.throws(
    () => withLoopBudget(true, 5, 'frame', () => nested({ outer: 0, total: 0 })),
    /exceeded 5/,
  );
  assert.throws(
    () => compile(conditional('return 0;').replace('abs(mdparser_idx1)', 'abs(mdparser_idx3)')),
    /Unrecognized condition-controlled/,
  );
});
test('nonterminating equations stop by count or elapsed equation time; later decks retain fresh budgets', () => {
  const f = compile(conditional('a.n++;return 1;'));
  const a = { n: 0 };
  assert.throws(() => withLoopBudget(true, 10, 'frame', () => f(a)), { code: 'PRISM_EEL_BUDGET' });
  assert.equal(a.n, 10);
  let ticks = 0;
  assert.throws(
    () =>
      withLoopBudget(
        true,
        8192,
        'frame',
        () => f(a),
        () => ++ticks * 26,
      ),
    /25 ms/,
  );
  assert.ok(a.n < 100);
  const once = compile(conditional('a.n++;return 0;'));
  assert.doesNotThrow(() => withLoopBudget(true, 1, 'frame', () => once(a)));
  // Two individually short wave/shape callbacks can consume one stage deadline.
  const times = [0, 10, 1000, 1020];
  assert.throws(
    () =>
      withLoopBudget(
        true,
        4096,
        'frame',
        () => {
          once(a);
          once(a);
        },
        () => times.shift(),
      ),
    /25 ms/,
  );
});
const zero = (count, both = false) =>
  "a['n']=0; for(var mdparser_idx1=0;mdparser_idx1<" +
  count +
  ";mdparser_idx1++){a['gmegabuf'][Math.floor(a['n'])]=0; " +
  (both ? "a['megabuf'][Math.floor(a['n'])]=0; " : '') +
  "a['n']+=1;}";
test('bulk zeroing preserves earlier contents outside the range, final cursor, storage growth and stage limits', () => {
  const f = compile(zero(100000, true), 'init_eqs_str');
  const a = { n: 5, megabuf: [5, 5, 5], gmegabuf: Array(100001).fill(7) };
  withLoopBudget(true, 5, 'initialization', () => f(a));
  assert.equal(a.n, 100000);
  assert.equal(a.megabuf.length, 100000);
  assert.equal(a.gmegabuf[100000], 7);
  assert.ok(a.megabuf.every((v) => v === 0) && a.gmegabuf.slice(0, 100000).every((v) => v === 0));
  const tooMany = compile(zero(2000000), 'init_eqs_str'),
    b = { gmegabuf: Array(1048577).fill(7) };
  withLoopBudget(true, 5, 'initialization', () => tooMany(b));
  assert.equal(b.n, 1048576);
  assert.equal(b.gmegabuf[1048576], 7);
  assert.throws(
    () =>
      withLoopBudget(true, 5, 'initialization', () => {
        tooMany(b);
        tooMany(b);
        tooMany(b);
      }),
    /buffer-clear cells/,
  );
  assert.throws(
    () => compile(zero(100000).replace(']=0; a', ']=1; a'), 'init_eqs_str'),
    /100000.*65536/,
  );
  assert.throws(() => compile(zero(100000)), /100000.*4096/);
});
test('only a discarded statement-level conditional can repair a generated return-for', () => {
  const body = "((Math.abs(a['enabled'])>0.00001)?((function(){return " + generated + '})()):(0));';
  const f = compile(body);
  for (const enabled of [0, 1]) {
    const a = { n: 3, sum: 0, enabled };
    withLoopBudget(true, 3, 'frame', () => f(a));
    assert.equal(a.sum, enabled ? 3 : 0);
  }
  assert.throws(() => compile("a['result']=" + body), /value-bearing/);
});
