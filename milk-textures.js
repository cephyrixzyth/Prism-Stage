import { embedSprite, validateSpriteImage } from './milk-sprite.js';
import { prepareImage } from './media-assets.js';
import { namedTextureRefs, validTextureName, registryName } from './milk-texture-source.js';
export { namedTextureRefs };
export const embedShaderTexture = embedSprite;

export function validateShaderTextures(entries) {
  if (entries === undefined) return [];
  if (!Array.isArray(entries) || entries.length > 8)
    throw Error('A mixer can attach up to eight named shader textures.');
  const keys = new Set();
  return entries.map((entry) => {
    const name = entry?.name;
    if (!validTextureName(name) || keys.has(name.toLowerCase()))
      throw Error('Invalid or duplicate named shader texture.');
    if (!entry.image || typeof entry.image !== 'object')
      throw Error('Select an embedded image for ' + name + '.');
    keys.add(name.toLowerCase());
    return { name, image: validateSpriteImage(entry.image) };
  });
}
export function missingTexturesError(names) {
  const error = Error(
    'Relink named shader ' +
      (names.length === 1 ? 'texture ' : 'textures ') +
      names.join(', ') +
      ' in the MilkDrop mixer.',
  );
  error.code = 'PRISM_MISSING_MILK_TEXTURES';
  return error;
}
export async function prepareShaderTextures(settings) {
  const refs = settings.decks.flatMap((deck, i) =>
    namedTextureRefs(deck.source).map((ref) => ({ ...ref, deck: i })),
  );
  const slots = new Map((settings.shaderTextures || []).map((e) => [e.name.toLowerCase(), e]));
  const missing = refs.filter((r) => !slots.has(r.name.toLowerCase()));
  if (missing.length)
    throw missingTexturesError([
      ...new Set(missing.map((r) => '“' + r.name + '” (deck ' + (r.deck ? 'B' : 'A') + ')')),
    ]);
  const needed = new Set(refs.map((r) => r.name.toLowerCase()));
  return new Map(
    await Promise.all(
      [...needed].map(async (key) => {
        const asset = slots.get(key).image;
        const image = await prepareImage(asset);
        if (image.naturalWidth !== asset.width || image.naturalHeight !== asset.height)
          throw Error(
            'Embedded dimensions do not match the shader texture ' + slots.get(key).name + '.',
          );
        return [key, { asset, image }];
      }),
    ),
  );
}
export function registerShaderTextures(gl, renderer, refs, images) {
  const results = [];
  if (!refs?.length) return results;
  const missing = refs.filter((ref) => !images?.has(ref.name.toLowerCase()));
  if (missing.length) throw missingTexturesError(missing.map((r) => r.name));
  const room = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) - 15;
  const needed = Math.max(
    ...['warp', 'comp'].map((pass) => refs.filter((r) => r.passes.includes(pass)).length),
  );
  if (needed > room)
    throw Error(
      'This MilkDrop pass needs ' +
        needed +
        ' named texture slots; this GPU offers ' +
        Math.max(0, room) +
        '.',
    );
  try {
    for (const ref of refs) {
      const key = registryName(ref.name),
        { image, asset } = images.get(ref.name.toLowerCase());
      const texture = gl.createTexture();
      if (!texture) throw Error('Cannot allocate the shader texture ' + ref.name + '.');
      results.push(texture);
      // The library's loadExtraImages queues onload with no completion promise.
      // Populate its registry synchronously from the image decoded in prepare().
      renderer.image.bindTexture(texture, image, asset.width, asset.height);
      renderer.image.samplers[key] = texture;
    }
  } catch (e) {
    for (const tex of results) gl.deleteTexture(tex);
    throw e;
  }
  return results;
}

export function setShaderTextureSizes(gl, renderer, refs, images) {
  if (!refs.length) return;
  const old = gl.getParameter(gl.CURRENT_PROGRAM);
  try {
    for (const pass of ['warp', 'comp']) {
      const program = renderer[pass + 'Shader'].shaderProgram;
      gl.useProgram(program);
      for (const ref of refs.filter((r) => r.passes.includes(pass))) {
        const location = gl.getUniformLocation(program, 'stageSize_' + registryName(ref.name));
        if (location === null) continue;
        const { width, height } = images.get(ref.name.toLowerCase()).asset;
        gl.uniform4f(location, width, height, 1 / width, 1 / height);
      }
    }
  } finally {
    gl.useProgram(old);
  }
}
