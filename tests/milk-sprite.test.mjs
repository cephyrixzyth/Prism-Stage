import test from 'node:test';
import assert from 'node:assert/strict';
import { starterSprite, spriteField, parseSprite, spritePose } from '../milk-sprite.js';
import { defaults, validate, encodeDouble, splitDouble } from '../milk-lab-format.js';
test('ordered sprite assignments read live audio getters, time and an earlier local variable', () => {
  const block = starterSprite('sprites\\cube.png').replace(
    '[SPRITE1_END]',
    'code_3=sy=new_scale;\ncode_1=new_scale=1+.2*bass_att;\ncode_2=sx=new_scale;\ncode_4=x=.5+.1*sin(time);\n[SPRITE1_END]',
  );
  const parsed = parseSprite(spriteField(block, 'SpriteX', 0.3));
  assert.deepEqual(parsed.diagnostics, []);
  const audio = Object.create({
    get bass_att() {
      return 0.5;
    },
  });
  const pose = spritePose(parsed, Math.PI / 2, 0.4, audio);
  assert.ok(Math.abs(pose.x - 0.5) < 1e-6);
  assert.ok(Math.abs(pose.sx - 0.6) < 1e-6);
  assert.ok(Math.abs(pose.sy - 0.6) < 1e-6);
  assert.deepEqual(pose, spritePose(parsed, Math.PI / 2, 0.4, audio));
});
test('unsupported or stateful sprite expressions render from static fields and retain text', () => {
  const source = starterSprite().replace(
    '[SPRITE1_END]',
    'code_1=x=.75;\ncode_2=q=q+1;\ncode_3=a=0;\n[SPRITE1_END]',
  );
  const p = parseSprite(source);
  assert.equal(p.diagnostics.length, 1);
  const frame = spritePose(p, 1, 0.4, {});
  assert.equal(frame.alpha, 1);
  assert.equal(frame.x, 0);
  const s = { ...defaults(), mode: 'circle', spriteSource: source };
  const imported = splitDouble(encodeDouble(s)).settings;
  assert.equal(imported.spriteSource, source);
  assert.equal(validate(imported).spriteSource, source);
  assert.throws(
    () =>
      validate({
        ...s,
        spriteImage: { name: 'x', width: 4, height: 4, data: 'https://example.invalid/sprite.png' },
      }),
    /embedded image/,
  );
});
