importScripts('vendor/milkdrop-preset-converter-0.1.2.min.js', 'milk-shader-compat.js');

// In a shader's integer loop, HLSL can pass the counter to float arithmetic
// implicitly. GLSL requires a cast. Keep indexing and loop headers integer.
function promoteLoopIndices(text) {
  const loops = /for\s*\(\s*int\s+([A-Za-z_]\w*)\s*=[^)]*\)\s*\{/g;
  const starts = [...text.matchAll(loops)].reverse();
  for (const start of starts) {
    const from = start.index + start[0].length;
    let end = from,
      depth = 1;
    while (end < text.length && depth) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
      end++;
    }
    const tokens = new RegExp('for\\s*\\([^)]*\\)|\\[[^\\]]*\\]|\\b' + start[1] + '\\b', 'g');
    const body = text
      .slice(from, end - 1)
      .replace(tokens, (t) => (t === start[1] ? 'float(' + t + ')' : t));
    text = text.slice(0, from) + body + text.slice(end - 1);
  }
  return text;
}

// Some original Martin/Stahlregen presets count a small, declared number of
// shader iterations with while. Restrict this fast path to a literal range
// and the single counter increment, and preserve the counter's final value.
function lowerCountedWhile(shader) {
  const loop =
    /(?:int|float)\s+(\w+)\s*=\s*(\d+)\s*;\s*(?:int|float)\s+(\w+)\s*=\s*(\d+)\s*;\s*while\s*\(\s*\3\s*(<=?)\s*\1\s*\)\s*\{([^{}]*)\}/g;
  return shader.replace(loop, (full, limit, stop, counter, start, op, body) => {
    if (counter === limit || /\bprismWhileStep\b/.test(shader)) return full;
    const increment = new RegExp('\\b' + counter + '\\s*\\+\\+\\s*;\\s*$');
    const count = Number(stop) - Number(start) + (op === '<=' ? 1 : 0);
    if (!increment.test(body) || count < 0 || count > 128) return full;
    const beforeIncrement = body.replace(increment, '');
    if (
      new RegExp('\\b(?:' + limit + '|' + counter + ')\\s*(?:[+*/-]?=|\\+\\+|--)').test(
        beforeIncrement,
      ) ||
      new RegExp('\\[[^\\]]*\\b(?:' + counter + '|' + limit + ')\\b').test(shader) ||
      /\b(?:continue|out|inout)\b/.test(body)
    )
      return full;
    return (
      'float ' +
      limit +
      '=' +
      stop +
      '; float ' +
      counter +
      '=' +
      start +
      '; for (int prismWhileStep=0; prismWhileStep<' +
      count +
      '; prismWhileStep++) {' +
      body +
      '}'
    );
  });
}

// A plain shader body can run directly in Butterchurn after translating its
// shared HLSL/GLSL intrinsics. This keeps rad, ang and uv in fragment scope.
// Float-only helper functions can use the same translation. Integer, matrix and
// preprocessor-heavy programs use the full upstream converter.
function simpleShader(source, pass, textureShader) {
  const lines = [];
  const key = new RegExp('^' + pass + '_(\\d+)\\s*=\\s*`?(.*)$', 'i');
  for (const line of source.split('\n')) {
    const match = key.exec(line.trimStart());
    if (match) lines.push({ order: Number(match[1]), text: match[2] });
  }
  const shaderText = lowerCountedWhile(
    lines
      .sort((a, b) => a.order - b.order)
      .map((l) => l.text)
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, ''),
  );
  const textureInfo = textureShader(shaderText);
  if (textureInfo.unsupported.length)
    throw Error('Only named 2D shader textures are supported: ' + textureInfo.unsupported.join(', '));
  const shader = self.prismMilkShaderWidths(textureInfo.shader);
  const body = /^([\s\S]*?)\bshader_body\s*\{([\s\S]*)\}\s*$/.exec(shader);
  if (
    !body ||
    /^\s*#(?!define\s+[A-Za-z_]\w*\s+(?:[+\-]?[\d.]+|[A-Za-z_]\w*)\s*$)|\b(?:uint|while|switch|half\w*)\b/m.test(
      shader,
    )
  )
    return null;
  const substitutions = {
    mul: 'stageMul',
    lerp: 'stageMix',
    pow: 'stagePower',
    static: '',
    tex2Dlod: 'stageTextureLod',
    ddx: 'dFdx',
    ddy: 'dFdy',
    float2: 'vec2',
    float3: 'vec3',
    float4: 'vec4',
    tex2D: 'texture',
    tex2d: 'texture',
    tex3d: 'texture',
    rsqrt: 'inversesqrt',
    lum: 'stageLuma',
    max: 'stageMax',
    tex3D: 'texture',

    frac: 'fract',
    atan2: 'atan',
    fmod: 'stageRemainder',
  };
  // Keep integer declarations, loop counters and array indices typed as integers.
  // All remaining integer literals belong to HLSL's floating-point expressions.
  const translate = (text) =>
    text.replace(
      /for\s*\(\s*int\b[^)]*\)|\[\s*\d+\s*\]|[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g,
      (token) => {
        if (/^\d+$/.test(token)) return token + '.0';
        return Object.hasOwn(substitutions, token) ? substitutions[token] : token;
      },
    );
  for (let r = 2; r <= 4; r++)
    for (let c = 2; c <= 4; c++)
      substitutions['float' + r + 'x' + c] = r === c ? 'mat' + r : 'mat' + r + 'x' + c;
  const helpers = [];
  if (/\bmax\s*\(/.test(shader)) {
    helpers.push(
      'float stageMax(float a,float b){return max(a,b);}',
      'int stageMax(int a,int b){return max(a,b);}',
    );
    for (const size of [2, 3, 4]) {
      const v = 'vec' + size;
      helpers.push(
        v + ' stageMax(' + v + ' a,' + v + ' b){return max(a,b);}',
        v + ' stageMax(' + v + ' a,float b){return max(a,b);}',
        v + ' stageMax(float a,' + v + ' b){return max(' + v + '(a),b);}',
      );
    }
    helpers.push(
      'vec3 stageMax(vec3 a,vec4 b){return max(a,b.rgb);}',
      'vec3 stageMax(vec4 a,vec3 b){return max(a.rgb,b);}',
    );
  }
  if (/\blum\s*\(/.test(shader)) {
    // MilkDrop's expression is scalar. Butterchurn's lum returns a vec3.
    helpers.push(
      'float stageLuma(vec3 v){return dot(v,vec3(0.32,0.49,0.29));}',
      'float stageLuma(vec4 v){return stageLuma(v.rgb);}',
      'float stageLuma(float v){return stageLuma(vec3(v));}',
    );
  }
  const writesComponent = /\.\s*[xyzwrgba]\s*[+*/-]?=(?!=)/.test(body[2]);
  const scalarInitializers = /\bfloat\s+\w+\s*=/.test(body[2]);
  if (writesComponent || scalarInitializers) {
    helpers.push('float stageComponent(float v){return v;}');
    for (const size of [2, 3, 4]) helpers.push('float stageComponent(vec' + size + ' v){return v.x;}');
  }
  if (/\blerp\s*\(/.test(shader)) {
    helpers.push('float stageMix(float x,float y,float a){return mix(x,y,a);}');
    for (const v of ['vec2', 'vec3', 'vec4'])
      for (const x of ['float', v])
        for (const y of ['float', v])
          for (const a of ['float', v]) {
            if (x === 'float' && y === 'float' && a === 'float') continue;
            helpers.push(
              v +
                ' stageMix(' +
                x +
                ' x,' +
                y +
                ' y,' +
                a +
                ' a){return mix(' +
                v +
                '(x),' +
                v +
                '(y),a);}',
            );
          }
  }
  if (/\bmul\s*\(/.test(shader)) {
    for (let r = 2; r <= 4; r++) {
      helpers.push('float stageMul(vec' + r + ' a,vec' + r + ' b){return dot(a,b);}');
      for (let c = 2; c <= 4; c++) {
        const m = substitutions['float' + r + 'x' + c];
        helpers.push(
          'vec' + r + ' stageMul(' + m + ' a,vec' + c + ' b){return b*a;}',
          'vec' + c + ' stageMul(vec' + r + ' a,' + m + ' b){return b*a;}',
        );
      }
    }
  }

  if (/\bpow\s*\(/.test(shader)) {
    helpers.push('float stagePower(float x,float y){return pow(x,y);}');
    for (const type of ['vec2', 'vec3', 'vec4'])
      helpers.push(
        type + ' stagePower(' + type + ' x,' + type + ' y){return pow(x,y);}',
        type + ' stagePower(' + type + ' x,float y){return pow(x,' + type + '(y));}',
        type + ' stagePower(float x,' + type + ' y){return pow(' + type + '(x),y);}',
      );
  }
  if (/\btex2Dlod\s*\(/.test(shader))
    helpers.push(
      'vec4 stageTextureLod(sampler2D s,vec4 coord){return textureLod(s,coord.xy,coord.w);}',
    );
  if (/\bfmod\s*\(/.test(shader))
    helpers.push('#define stageRemainder(x,y) ((x) - (y) * trunc((x) / (y)))');
  if (/\bsaturate\s*\(/.test(shader)) helpers.push('#define saturate(x) clamp(x, 0.0, 1.0)');
  if (/\bGetPixel\s*\(/.test(shader)) helpers.push('#define GetPixel(x) texture(sampler_main,x).xyz');
  for (let i = 1; i <= 3; i++)
    if (shader.includes('GetBlur' + i))
      helpers.push(
        '#define GetBlur' +
          i +
          '(x) (texture(sampler_blur' +
          i +
          ',x).xyz * scale' +
          i +
          ' + bias' +
          i +
          ')',
      );
  if (/\bget_fft(?:_hz)?\s*\(/.test(shader))
    helpers.push(
      'uniform float stageBins[64];',
      'uniform float stageNyquist;',
      'float get_fft(float pos) {float p=clamp(pos,0.0,1.0)*63.0; int i=int(p); return mix(stageBins[i],stageBins[min(63,i+1)],fract(p));}',
      'float get_fft_hz(float hz) {return get_fft(hz/stageNyquist);}',
    );
  // GLSL global initializers must be compile-time constants. MilkDrop globals
  // can read registers supplied for this frame and earlier global variables.
  const init = [];
  let header = body[1].replace(
    /\bstatic\s+(?:const\s+)?(float(?:[2-4](?:x[2-4])?)?)\s+([^;]+);/g,
    (_, type, decls) => {
      const parts = self.prismMilkShaderArgs(decls),
        names = [], assignments=[];
      for (const part of parts) {
        const m = /^\s*(\w+)\s*=\s*([\s\S]+)$/.exec(part);
        if (!m) return _;
        names.push(m[1]);
        assignments.push(m[1] + '=' + self.prismMilkShaderInitializer(m[2],type,shader) + ';');
      }
      init.push(...assignments);
      return type + ' ' + names.join(',') + ';';
    },
  );
  header=header.replace(/;\s*;+/g,';');
  let main = init.join('\n') + '\n' + body[2];
  // A preset can leave unused texture declarations in its header. Keep any
  // sampler that is actually read, including dependencies of helper functions.
  const declarations = header;
  header = header.replace(/\bsampler(?:2D|3D)?\s+(\w+)\s*;/g, (decl, name) => {
    const rest = declarations.replace(decl, '') + '\n' + main;
    return new RegExp('\\b' + name + '\\b').test(rest) ? decl : '';
  });
  // MilkDrop permits a temporary write to a q register inside the current
  // fragment. GLSL uniforms are read-only, so use a local copy for that pass.
  const writes = new Set(
    [...main.matchAll(/\b(q(?:[1-9]|[12]\d|3[0-2]))\s*(?:[+*\/-]?=)(?!=)/g)].map((m) => m[1]),
  );
  for (const q of writes) {
    const local = 'stageLocal' + q.toUpperCase();
    main = 'float ' + local + '=' + q + ';\n' + main.replace(new RegExp('\\b' + q + '\\b', 'g'), local);
  }
  if (/\bfloat\s+aspect\s*=/.test(main))
    main = main.replace(/\baspect\b(?!\s*\.)/g, 'stageLocalAspect');
  if (/\bfloat\s+mod\s*\(/.test(header)) {
    header = header.replace(/\bmod\b/g, 'stageMod');
    main = main.replace(/\bmod\b/g, 'stageMod');
  }
  main = main.replace(/\b(float[234]?)\s+(\w+)\s*=\s*([^;]+);/g, (declaration, type, name, rhs) => {
    let depth = 0;
    for (const token of rhs) {
      if (token === '(' || token === '[') depth++;
      else if (token === ')' || token === ']') depth--;
      else if (depth === 0 && token === ',') return declaration;
    }
    const cast = type === 'float' ? 'stageComponent' : type;
    return type + ' ' + name + '=' + cast + '(' + rhs + ');';
  });
  const vectors = new Map();
  for (const decl of (header + '\n' + body[2]).matchAll(
    /\b(float[234])\s+([a-z_]\w*(?:\s*,\s*[a-z_]\w*)*)\s*;/gi,
  ))
    for (const identifier of decl[2].split(',')) vectors.set(identifier.trim(), decl[1]);
  // Preserve the left-hand vector's width in simple subsequent assignments.
  // HLSL coerces an unswizzled rand_frame register to that width in vector arithmetic.
  main = main.replace(/(?<![.\w])(\w+)\s*=(?!=)\s*([^;{}]+);/g, (full, name, rhs) => {
    const type = vectors.get(name);
    if (!type || /,\s*\w+\s*=/.test(rhs)) return full;
    if (type === 'float2' && /\b(?:uv|uv_orig)\b/.test(rhs))
      rhs = rhs.replace(/\brand_frame\b(?!\s*\.)/g, 'rand_frame.xy');
    return name + '=' + type + '(' + rhs + ');';
  });
  // HLSL assignments truncate extra components and expand a scalar. The
  // target of ret is always RGB, and a single-component swizzle is scalar.
  main = main.replace(/\bret\s*=(?!=)\s*([^;]+);/g, 'ret = float3($1);');
  if (writesComponent)
    main = main.replace(/(\.\s*[xyzwrgba]\s*[+*/-]?=)(?!=)\s*([^;]+);/g, '$1 stageComponent($2);');
  return (
    helpers.join('\n') +
    '\n' +
    promoteLoopIndices(translate(header)) +
    '\nshader_body {\nvec2 stageUV = uv;\n' +
    promoteLoopIndices(translate(main)).replace(/\buv\b/g, 'stageUV') +
    '\n}'
  );
}
self.onmessage = async ({ data }) => {
  try {
    const { textureShader, namedTextureRefs } = await import('./milk-texture-source.js');
    const { normalizeEelSource } = await import('./milk-eel-source.js');
    const preset = await self.milkdropPresetConverter.convertPreset(normalizeEelSource(data));
    delete preset.presetParts;
    preset.inlineShaders = {
      warp: simpleShader(data, 'warp', textureShader),
      comp: simpleShader(data, 'comp', textureShader),
    };
    const refs = namedTextureRefs(data);
    if (refs.length) preset.shaderTextureRefs = refs;
    self.postMessage({ preset });
  } catch (error) {
    self.postMessage({ error: String(error?.message || error).slice(0, 240) });
  }
};
