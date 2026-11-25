import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeEelSource } from '../milk-eel-source.js';

const context = vm.createContext({ setTimeout, clearTimeout });
context.self = context;
vm.runInContext(
  await readFile(new URL('../vendor/milkdrop-preset-converter-0.1.2.min.js', import.meta.url), 'utf8'),
  context,
);
const convert = (source) => context.milkdropPresetConverter.convertPreset(source);
function run(code, state, helpers = {}) {
  vm.runInNewContext(
    code,
    { a: state, div: (a, b) => (b ? a / b : 0), sign: Math.sign, ...helpers },
    { timeout: 300 },
  );
}
test('original assignment and unary-plus forms fail upstream and execute after normalization', async () => {
  const chain = '[preset00]\nper_frame_init_1=n=0;loop(3,megabuf(n)=gmegabuf(n)=0;n+=1;);';
  await assert.rejects(() => convert(chain), /Parse error/);
  const pair = await convert(normalizeEelSource(chain));
  const state = { n: 90, megabuf: [4, 5, 6], gmegabuf: [7, 8, 9] };
  run(pair.init_eqs_str, state);
  assert.deepEqual(state, { n: 3, megabuf: [0, 0, 0], gmegabuf: [0, 0, 0] });
  const unary = '[preset00]\nper_frame_1=dx=0;\nper_pixel_1=warp = + (sign(rad-(1 + sin(time))));';
  await assert.rejects(() => convert(unary), /Parse error/);
  const originalSign = await convert(normalizeEelSource(unary));
  for (const [rad, expected] of [
    [0, -1],
    [1, 0],
    [2, 1],
  ]) {
    const pixel = { rad, time: 0 };
    run(originalSign.pixel_eqs_str, pixel);
    assert.equal(pixel.warp, expected);
  }
});
test('chained compound assignment yields the updated cell and evaluates its index and right operand once', async () => {
  const raw = '[preset00]\nper_frame_1=held=megabuf(rand(10))-=rand(20);';
  const preset = await convert(normalizeEelSource(raw));
  const calls = [],
    state = { megabuf: [4, 10, 7] };
  run(preset.frame_eqs_str, state, {
    randint: (limit) => {
      calls.push(limit);
      return limit === 10 ? 1 : 3;
    },
  });
  assert.deepEqual(calls, [10, 20]);
  assert.equal(state.held, 7);
  assert.deepEqual(state.megabuf, [4, 7, 7]);
});
test('a standalone arithmetic statement retains its side effect and separator before the next assignment', async () => {
  const raw = '[preset00]\nper_frame_1=vol*vol*atten+(1-atten)*rand(10); beat=1;';
  const broken = await convert(raw);
  assert.throws(() => new vm.Script(broken.frame_eqs_str), /Unexpected identifier/);
  const fixed = await convert(normalizeEelSource(raw));
  let calls = 0;
  const state = { vol: 2, atten: 0.5 };
  run(fixed.frame_eqs_str, state, { randint: () => ++calls });
  assert.equal(calls, 1);
  assert.equal(state.beat, 1);
  assert.equal(state.vol, 2);
});
test('register chain inside a branch remains lazy and statements after the chain execute in order', async () => {
  const raw = '[preset00]\nper_frame_1=if(enabled,r=r2=g=g2=b=b2=rand(10);a=a2=1;,0);x=2+3;';
  const preset = await convert(normalizeEelSource(raw));
  const state = { enabled: 0 };
  let calls = 0;
  const helpers = { randint: () => ++calls };
  run(preset.frame_eqs_str, state, helpers);
  assert.equal(calls, 0);
  assert.equal(state.r, undefined);
  assert.equal(state.x, 5);
  state.enabled = 1;
  run(preset.frame_eqs_str, state, helpers);
  assert.equal(calls, 1);
  for (const name of ['r', 'r2', 'g', 'g2', 'b', 'b2', 'a', 'a2']) assert.equal(state[name], 1);
});
test('normalization is idempotent and confined to numbered EEL programs, preserving comments, shader bytes and CRLF', async () => {
  const raw = [
    '[preset00]',
    'fDecay=.96',
    'per_frame_1=x=a= // outer = x=y; +z',
    'warp_1=`float3 c = a=b=1;',
    'per_frame_2=if(b,+(2+3),+(-4));',
    'per_frame_3=y=x+ +b;',
    'per_frame_4=p=1e+3; /* comment u=v=w; +q */',
    'comp_1=`ret = +(a+b);',
    'shape_0_init1=r=r2=4;',
    '',
  ].join('\r\n');
  const expected = raw
    .replace('x=a=', 'x=if(1,a=')
    .replace('if(b,+(2+3),+(-4));', 'if(b,(2+3),(-4)),0);')
    .replace('x+ +b;', 'x+ b;')
    .replace('r=r2=4;', 'r=if(1,r2=4,0);');
  assert.equal(normalizeEelSource(raw), expected);
  assert.equal(normalizeEelSource(expected), expected);
  const untouched = '[preset00]\nper_frame_1=a=(b==c)+(b>=1); n=2E+4; // a=b=c;\n';
  assert.equal(normalizeEelSource(untouched), untouched);
  await assert.rejects(
    () => convert(normalizeEelSource('[preset00]\nper_frame_1=a=b=;')),
    /Parse error/,
  );
});
