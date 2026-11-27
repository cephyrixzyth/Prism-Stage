import assert from 'node:assert/strict';
import test from 'node:test';
import { fromShadertoy, isShadertoy } from '../shadertoy-import.js';
import { shaderLab } from '../shader-lab.js';

const toy = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float fft = texture(iChannel0, vec2(uv.x, 0.25)).x;
  fragColor = vec4(uv, 0.5 + 0.5 * sin(iTime) + fft, 1.0);
}`;

test('shadertoy code is detected and wrapped as valid ISF', () => {
  assert.equal(isShadertoy(toy), true);
  const isf = fromShadertoy(toy);
  assert.equal(isShadertoy(isf), false);
  const checked = shaderLab.validate({ source: isf, values: {} });
  assert.equal(checked.source, isf);
  assert.match(isf, /mainImage\(prismColor, isf_FragNormCoord \* RENDERSIZE\)/);
});

test('code that defines main is refused', () => {
  assert.throws(() => fromShadertoy(toy + '\nvoid main() {}'));
});
