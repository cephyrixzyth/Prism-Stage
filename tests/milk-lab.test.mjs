import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaults,
  validate,
  param,
  putParam,
  putCode,
  codeBlock,
  splitDouble,
} from '../milk-lab-format.js';
import { createShaderSpectrum } from '../milk-spectrum.js';
import { beatTracker } from '../milk-lab.js';

test('a show round trip preserves editable complete deck sources and mixer settings', () => {
  const c = defaults();
  c.decks[1].source = putParam(c.decks[1].source, 'shapecode_3_enabled', 1);
  c.decks[0].source = putCode(
    c.decks[0].source,
    'per_pixel_',
    'rot=rot+0.03*sin(rad*8);\nzoom=zoom*q1;',
  );
  c.decks[0].source = putCode(c.decks[0].source, 'comp_', 'shader_body { ret=float3(1,0,0); }');
  const n = validate(JSON.parse(JSON.stringify(c)));
  assert.deepEqual(n, c);
  assert.equal(codeBlock(n.decks[0].source, 'per_pixel_'), 'rot=rot+0.03*sin(rad*8);\nzoom=zoom*q1;');
  assert.equal(param(n.decks[0].source, 'PSVERSION_COMP'), '2');
  assert.equal(param(n.decks[1].source, 'shapecode_3_enabled'), '1');
  assert.throws(() => validate({ ...c, angle: Infinity }));
  assert.throws(() => validate({ ...c, decks: [{}] }));
});
test('native double envelope preserves both sources and translates its spatial blend', () => {
  const [a, b] = defaults().decks;
  const text =
    'blending_pattern=cercle\nblending_progress=0.28\nblending_direction=1\n' +
    [a, b]
      .map(
        (d, i) =>
          '[PRESET' +
          (i + 1) +
          '_BEGIN]\nNAME=' +
          d.name +
          '\n' +
          d.source +
          '[PRESET' +
          (i + 1) +
          '_END]',
      )
      .join('\n');
  const { settings } = splitDouble(text);
  assert.deepEqual(settings.decks, [a, b]);
  assert.equal(settings.mix, 0.28);
  assert.equal(settings.mode, 'circle');
  assert.throws(() => splitDouble(text.replace('[PRESET2_END]', '')));
  assert.match(splitDouble(text.replace('cercle', 'unfamiliar')).message, /crossfade/);
});
test('beat onset has a refractory period and shader spectrum locates a known tone', () => {
  const detect = beatTracker();
  assert.equal(detect(0, { bass: 0 }, 0.5).count, 0);
  assert.equal(detect(0.4, { bass: 1 }, 0.5).count, 1);
  assert.equal(detect(0.5, { bass: 1 }, 0.5).count, 1);
  detect(0.7, { bass: 0 }, 0.5);
  assert.equal(detect(1.1, { bass: 1 }, 0.5).count, 2);
  const spectrum = createShaderSpectrum(),
    silent = new Uint8Array(1024).fill(128);
  assert.ok(spectrum(silent).every((x) => x === 0));
  const signal = Uint8Array.from(
    silent,
    (_, i) => 128 + Math.round(100 * Math.sin((2 * Math.PI * 32 * i) / 256)),
  );
  const bands = spectrum(signal);
  assert.equal(bands.indexOf(Math.max(...bands)), 16);
  assert.ok(bands[16] > 0.65);
});
