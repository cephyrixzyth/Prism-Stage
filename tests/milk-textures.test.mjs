import test from 'node:test';
import assert from 'node:assert/strict';
import { textureShader, namedTextureRefs } from '../milk-texture-source.js';
import { validateShaderTextures } from '../milk-textures.js';
const hdr = '#define painted sampler_Pattern_032\nsampler painted;\nsampler sampler_Old;\n';
test('name lookup expands simple sampler macros, ignores comments, unused declarations and built-ins', () => {
  const body = hdr + 'shader_body { ret=tex2D(painted,uv)+tex2D(sampler_main,uv); /* sampler_Fake */ }';
  const result = textureShader(body);
  assert.deepEqual(result.names, ['Pattern_032']);
  assert.match(result.shader, /uniform sampler2D sampler_prismasset_pattern_032;/);
  assert.match(result.shader, /tex2D\(sampler_prismasset_pattern_032,uv\)/);
  const src =
    body
      .split('\n')
      .map((s, i) => 'warp_' + (i + 1) + '=\x60' + s)
      .join('\n') + '\ncomp_1=\x60shader_body {ret=tex2d(sampler_pattern_032,uv);}';
  assert.deepEqual(namedTextureRefs(src), [{ name: 'Pattern_032', passes: ['warp', 'comp'] }]);
});
test('volume references are unsupported, and image payloads require verified local raster signatures', () => {
  const r = textureShader(
    'sampler3D sampler_Volume; shader_body{ ret=tex3D(sampler_Volume, float3(uv,.5));}',
  );
  assert.deepEqual(r.names, []);
  assert.deepEqual(r.unsupported, ['volume']);
  assert.throws(() => validateShaderTextures([{ name: '../image' }]), /Invalid/);
  assert.throws(
    () =>
      validateShaderTextures([
        {
          name: 'cloth',
          image: { name: 'image', data: 'https://example.com/test', width: 1, height: 1 },
        },
      ]),
    /embedded/,
  );
  assert.throws(() => validateShaderTextures(Array(9).fill(null)), /eight/);
  const image = {
    name: 'one',
    data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
    width: 1,
    height: 1,
  };
  assert.throws(
    () =>
      validateShaderTextures([
        { name: 'cloth', image },
        { name: 'Cloth', image },
      ]),
    /duplicate/,
  );
});
