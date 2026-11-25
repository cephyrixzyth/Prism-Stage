// Names supplied directly by Butterchurn's warp and composition shader headers.
const builtIns = new Set([
  'main',
  'fc_main',
  'fw_main',
  'pc_main',
  'pw_main',
  'blur1',
  'blur2',
  'blur3',
  'noise_hq',
  'noise_lq',
  'noise_lq_lite',
  'noise_mq',
  'noisevol_hq',
  'noisevol_lq',
  'pw_noise_lq',
]);
const logicalName = /^[a-z0-9_]{1,80}$/i;
export const registryName = (name) => 'prismasset_' + name.toLowerCase();
export function validTextureName(name) {
  return typeof name === 'string' && logicalName.test(name) && !builtIns.has(name.toLowerCase());
}
const passBlocks = new Map();
export function namedTextureRefs(source) {
  if (passBlocks.has(source)) return passBlocks.get(source);
  const passes = { warp: [], comp: [] };
  for (const line of source.split('\n')) {
    const match = /^\s*(warp|comp)_(\d+)\s*=\s*`?(.*)$/i.exec(line);
    if (match) passes[match[1].toLowerCase()].push([Number(match[2]), match[3]]);
  }
  const refs = new Map();
  for (const [pass, lines] of Object.entries(passes)) {
    const shader = lines
      .sort((a, b) => a[0] - b[0])
      .map((line) => line[1])
      .join('\n');
    for (const name of textureShader(shader).names) {
      const key = name.toLowerCase();
      if (!refs.has(key)) refs.set(key, { name, passes: [] });
      refs.get(key).passes.push(pass);
    }
  }
  const result = Array.from(refs.values(), (item) =>
    Object.freeze({ ...item, passes: Object.freeze(item.passes) }),
  );
  if (passBlocks.size >= 12) passBlocks.delete(passBlocks.keys().next().value);
  passBlocks.set(source, Object.freeze(result));
  return result;
}
export function textureShader(raw) {
  let shader = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const aliases = new Map();
  shader = shader.replace(
    /^\s*#define[ \t]+([A-Za-z_]\w*)[ \t]+(sampler_\w+)[ \t]*\r?$/gm,
    (line, alias, ref) => {
      if (!validTextureName(ref.slice(8))) return line;
      aliases.set(alias, ref);
      return '';
    },
  );
  if (aliases.size)
    shader = shader.replace(/\b[A-Za-z_]\w*\b/g, (token) => aliases.get(token) ?? token);
  const dimensions = new Map();
  shader = shader.replace(
    /\b(?:uniform\s+)?(sampler(?:1D|2D|3D|CUBE)?)\s+(sampler_(\w+))\s*;/gi,
    (decl, type, symbol, name) => {
      if (!validTextureName(name)) return decl;
      dimensions.set(name.toLowerCase(), type.toLowerCase());
      return '';
    },
  );
  const refs = new Map(),
    unsupported = new Set();
  for (const call of shader.matchAll(/\btex(1D|3D|CUBE)\w*\s*\(\s*sampler_(\w+)/gi))
    if (validTextureName(call[2])) unsupported.add(call[2].toLowerCase());
  shader = shader.replace(/\bsampler_(\w+)\b/gi, (symbol, name) => {
    if (!validTextureName(name)) return symbol;
    const key = name.toLowerCase(),
      dimension = dimensions.get(key);
    if (unsupported.has(key) || (dimension && !['sampler', 'sampler2d'].includes(dimension))) {
      unsupported.add(key);
      return symbol;
    }
    if (!refs.has(key)) refs.set(key, name);
    return 'sampler_' + registryName(name);
  });
  const names = [...refs.values()];
  // Native texsize_Name contains dimensions and their reciprocals for an
  // image sampled by this pass. Leave unrelated engine-defined uniforms alone.
  const sizes = new Set();
  shader = shader.replace(/\btexsize_(\w+)\b/gi, (symbol, name) => {
    if (!refs.has(name.toLowerCase())) return symbol;
    const id = 'stageSize_' + registryName(name);
    sizes.add(id);
    return id;
  });
  for (const name of sizes) {
    shader = shader.replace(new RegExp('\\b(?:uniform\\s+)?float4\\s+' + name + '\\s*;', 'g'), '');
  }
  // Butterchurn discovers user bindings from literal GLSL uniform declarations.
  const header = names
    .map((name) => 'uniform sampler2D sampler_' + registryName(name) + ';')
    .join('\n');
  const sizeHeader = [...sizes].map((name) => 'uniform vec4 ' + name + ';').join('\n');
  return { names, unsupported: [...unsupported], shader: header + '\n' + sizeHeader + '\n' + shader };
}
