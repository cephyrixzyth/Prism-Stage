import { feedbackLantern } from './feedback-lantern.js';
import { fromShadertoy, isShadertoy } from './shadertoy-import.js';

// ISF 2 generator/filter subset. Each offscreen pass owns two textures so it can
// sample the previous frame while writing its next result.
const first = `/*{
  "ISFVSN":"2", "DESCRIPTION":"Feedback ink with a moving light source",
  "INPUTS":[{"NAME":"density","TYPE":"float","MIN":1,"MAX":14,"DEFAULT":5.0},{"NAME":"decay","TYPE":"float","MIN":0.3,"MAX":0.98,"DEFAULT":0.91},{"NAME":"tint","TYPE":"color","DEFAULT":[0.3,0.87,0.72,1]}],
  "PASSES":[{"TARGET":"history","PERSISTENT":true},{}]
}*/
void main() {
  vec2 uv = isf_FragNormCoord;
  vec2 p = (uv - 0.5) * vec2(RENDERSIZE.x/RENDERSIZE.y, 1.0);
  if (PASSINDEX == 0) {
    float a = atan(p.y,p.x);
    float wave = length(p) - 0.23 - 0.08*cos(density*a+TIME) - 0.045*cos(3.0*a-TIME*0.7);
    vec3 light = tint.rgb * exp(-155.0*abs(wave)) * (0.55+0.45*cos(2.0*a+TIME));
    vec2 q = uv-0.5;
    vec3 trail = IMG_NORM_PIXEL(history,0.5+mat2(0.995,0.012,-0.012,0.995)*q).rgb;
    gl_FragColor = vec4(light + decay*trail,1.0);
  } else {
    vec3 c=IMG_THIS_NORM_PIXEL(history).rgb;
    gl_FragColor=vec4(c+vec3(0.36,0.17,0.04)*c.g*c.g,1.0);
  }
}`;
const filter = `/*{"ISFVSN":"2","INPUTS":[{"NAME":"inputImage","TYPE":"image"},{"NAME":"folds","TYPE":"float","MIN":2,"MAX":18,"DEFAULT":7}]}*/
void main(){
  vec2 p=(isf_FragNormCoord-0.5)*vec2(RENDERSIZE.x/RENDERSIZE.y,1.0);
  float sector=6.2831853/folds;
  float ang=abs(mod(atan(p.y,p.x)+TIME*0.08+0.5*sector,sector)-0.5*sector);
  vec2 q=0.5+length(p)*vec2(cos(ang),sin(ang));
  gl_FragColor=IMG_NORM_PIXEL(inputImage,q);
}`;
const types = {
  float: 'float',
  long: 'int',
  bool: 'bool',
  point2D: 'vec2',
  color: 'vec4',
  image: 'sampler2D',
  audioFFT: 'sampler2D',
  audio: 'sampler2D',
};
const reserved = new Set([
  'TIME',
  'TIMEDELTA',
  'RENDERSIZE',
  'FRAMEINDEX',
  'PASSINDEX',
  'DATE',
  'isf_FragNormCoord',
  'prismAudio',
  'prismControls',
  'prismBeat',
  'main',
  'constructor',
  'prototype',
  '__proto__',
]);
function schema(source) {
  if (typeof source !== 'string' || source.length > 128000)
    throw new Error('An ISF shader must be under 128,000 characters.');
  const header = /^\s*\/\*([\s\S]*?)\*\//.exec(source);
  if (!header) throw new Error('Start the shader with an ISF JSON header.');
  let meta;
  try {
    meta = JSON.parse(header[1]);
  } catch {
    throw new Error('Invalid JSON in shader header.');
  }
  if (
    !meta ||
    typeof meta !== 'object' ||
    Array.isArray(meta) ||
    (meta.ISFVSN !== undefined && String(meta.ISFVSN) !== '2' && String(meta.ISFVSN) !== '2.0') ||
    meta.IMPORTED
  )
    throw new Error('Choose an ISF 2 generator or filter with local inputs.');
  const inputs = meta.INPUTS ?? [],
    passes = meta.PASSES ?? [{}],
    names = new Set();
  const addName = (n) => {
    if (
      typeof n !== 'string' ||
      n.length > 48 ||
      !/^[A-Za-z][A-Za-z0-9_]*$/.test(n) ||
      n.startsWith('gl_') ||
      reserved.has(n) ||
      names.has(n)
    )
      throw new Error('Invalid or duplicate shader input ' + n + '.');
    names.add(n);
  };
  if (
    !Array.isArray(inputs) ||
    inputs.length > 24 ||
    !Array.isArray(passes) ||
    !passes.length ||
    passes.length > 5
  )
    throw new Error('Use up to 24 inputs and five render passes.');
  for (const i of inputs) {
    if (!i || !Object.hasOwn(types, i.TYPE))
      throw new Error('Unsupported shader input type ' + i?.TYPE + '.');
    addName(i.NAME);
  }
  for (let k = 0; k < passes.length; k++) {
    const p = passes[k];
    if (
      !p ||
      typeof p !== 'object' ||
      Array.isArray(p) ||
      Object.keys(p).some((key) => !['TARGET', 'PERSISTENT'].includes(key))
    )
      throw new Error('This renderer supports RGBA8 passes at the canvas resolution.');
    if (k === passes.length - 1) {
      if (p.TARGET) throw new Error('The final pass must draw to the canvas.');
    } else addName(p.TARGET);
  }
  if (
    inputs.filter((i) => i.TYPE === 'image').length > 1 ||
    inputs.filter((i) => types[i.TYPE] === 'sampler2D').length + passes.length - 1 > 12
  )
    throw new Error('Use one lower-layer image input and up to twelve textures.');
  return { inputs, passes, body: source.slice(header[0].length) };
}
function inputValue(i, v) {
  const type = i.TYPE;
  if (type === 'bool') {
    v ??= i.DEFAULT ?? false;
    if (typeof v !== 'boolean') throw new Error('Invalid ' + i.NAME);
    return v;
  }
  const count = type === 'point2D' ? 2 : type === 'color' ? 4 : 0;
  const check = (n, lo, hi) => {
    if (
      !Number.isFinite(n) ||
      !Number.isFinite(lo) ||
      !Number.isFinite(hi) ||
      lo > hi ||
      n < lo ||
      n > hi
    )
      throw new Error('Value out of range for ' + i.NAME + '.');
    return n;
  };
  if (count) {
    const defaults = count === 4 ? [1, 1, 1, 1] : [0.5, 0.5];
    const val = v ?? i.DEFAULT ?? defaults;
    if (!Array.isArray(val) || val.length !== count) throw new Error('Invalid ' + i.NAME);
    return val.map((n, k) => check(n, i.MIN?.[k] ?? 0, i.MAX?.[k] ?? 1));
  }
  if (type === 'float' || type === 'long') {
    const lo = i.MIN ?? (type === 'long' ? Math.min(...(i.VALUES || [0])) : 0),
      hi = i.MAX ?? (type === 'long' ? Math.max(...(i.VALUES || [10])) : 1);
    const n = check(v ?? i.DEFAULT ?? lo, lo, hi);
    if (type === 'long' && (!Number.isInteger(n) || (i.VALUES && !i.VALUES.includes(n))))
      throw new Error('Invalid ' + i.NAME + ' choice.');
    return n;
  }
}
function validate(s) {
  const { inputs } = schema(s?.source);
  const values = {};
  for (const i of inputs)
    if (types[i.TYPE] !== 'sampler2D') values[i.NAME] = inputValue(i, s.values?.[i.NAME]);
  return { source: s.source, values };
}
function player(canvas, s, prepared, options = {}) {
  const surface = document.createElement('canvas');
  const factor = options.offline
    ? 1
    : Math.min(1, Math.sqrt((1280 * 720) / (canvas.width * canvas.height)));
  surface.width = Math.max(1, Math.round(canvas.width * factor));
  surface.height = Math.max(1, Math.round(canvas.height * factor));
  const w = surface.width,
    h = surface.height,
    gl = surface.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });
  if (!gl) throw new Error('Shader layers require WebGL 2.');
  const { inputs, passes, body } = schema(s.source);
  let program,
    buffer,
    framebuffer,
    lastTime = null,
    frame = 0;
  const textures = [],
    shaders = [],
    sources = new Map(),
    targets = new Map();
  function dispose() {
    for (const t of textures) gl.deleteTexture(t);
    for (const sh of shaders) gl.deleteShader(sh);
    gl.deleteBuffer(buffer);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  function shader(type, src) {
    const sh = gl.createShader(type);
    shaders.push(sh);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(sh).slice(0, 900));
    return sh;
  }
  function texture(width, height) {
    const t = gl.createTexture();
    textures.push(t);
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }
  const vertex =
    '#version 300 es\nin vec2 pos;out vec2 isf_FragNormCoord;void main(){isf_FragNormCoord=(pos+1.)*.5;gl_Position=vec4(pos,0.,1.);}';
  try {
    const uniforms = [
      ...inputs.map((i) => 'uniform ' + types[i.TYPE] + ' ' + i.NAME + ';'),
      ...passes.filter((p) => p.TARGET).map((p) => 'uniform sampler2D ' + p.TARGET + ';'),
    ].join('\n');
    const frag =
      '#version 300 es\nprecision highp float;precision highp int;in vec2 isf_FragNormCoord;out vec4 outColor;uniform vec2 RENDERSIZE;uniform float TIME,TIMEDELTA;uniform int FRAMEINDEX,PASSINDEX;uniform vec4 DATE,prismAudio,prismControls,prismBeat;\n#define gl_FragColor outColor\n#define IMG_NORM_PIXEL(s,p) texture(s,p)\n#define IMG_THIS_NORM_PIXEL(s) texture(s,isf_FragNormCoord)\n#define IMG_PIXEL(s,p) texture(s,(p)/vec2(textureSize(s,0)))\n#define IMG_SIZE(s) vec2(textureSize(s,0))\n' +
      uniforms +
      '\n#line 1\n' +
      body;
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    framebuffer = gl.createFramebuffer();
    for (const p of passes)
      if (p.TARGET)
        targets.set(p.TARGET, {
          read: texture(w, h),
          write: texture(w, h),
          persistent: !!p.PERSISTENT,
        });
    for (const i of inputs) if (types[i.TYPE] === 'sampler2D') sources.set(i.NAME, texture(1, 1));
  } catch (e) {
    dispose();
    throw e;
  }
  const ctx = canvas.getContext('2d', { alpha: true }),
    locations = new Map(),
    bytes = new Uint8Array(512 * 4);
  const u = (n) => {
    if (!locations.has(n)) locations.set(n, gl.getUniformLocation(program, n));
    return locations.get(n);
  };
  function clearTarget(t) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  return {
    dispose,
    clearHistory() {
      let cleared = false;
      for (const t of targets.values()) {
        if (!t.persistent) continue;
        clearTarget(t.read);
        clearTarget(t.write);
        cleared = true;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return cleared;
    },
    canSetSettings(next) {
      return next.source === s.source;
    },
    setSettings(next) {
      s = next;
    },
    render(time, c, a, anim = {}, environment = {}) {
      const dt = lastTime === null ? 0 : Math.max(0, time - lastTime),
        rewind = lastTime !== null && time < lastTime;
      lastTime = time;
      if (rewind) frame = 0;
      for (const tgt of targets.values()) if (rewind || !tgt.persistent) clearTarget(tgt.read);
      gl.useProgram(program);
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u('RENDERSIZE'), w, h);
      gl.uniform1f(u('TIME'), time);
      gl.uniform1f(u('TIMEDELTA'), dt);
      gl.uniform1i(u('FRAMEINDEX'), frame++);
      const now = new Date();
      gl.uniform4f(
        u('DATE'),
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
        now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000,
      );
      gl.uniform4f(u('prismAudio'), a.bass || 0, a.mid || 0, a.treble || 0, a.level || 0);
      gl.uniform4f(u('prismControls'), c.intensity, c.scale, c.motion, c.hue);
      // Beat phase, bar phase, tempo in BPM and the decaying hit pulse.
      gl.uniform4f(u('prismBeat'), a.beatPhase || 0, a.barPhase || 0, a.bpm || 120, a.hit || 0);
      let unit = 0;
      for (const i of inputs) {
        const loc = u(i.NAME),
          v = anim[i.NAME] ?? s.values[i.NAME];
        if (sources.has(i.NAME)) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, sources.get(i.NAME));
          if (i.TYPE === 'image' && environment.inputCanvas) {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.RGBA,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              environment.inputCanvas,
            );
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          }
          if (i.TYPE === 'audio' || i.TYPE === 'audioFFT') {
            const data = i.TYPE === 'audio' ? a.waveform : a.spectrum;
            for (let k = 0; k < 512; k++) {
              const val =
                data?.[Math.floor((k * (data?.length || 512)) / 512)] ?? (i.TYPE === 'audio' ? 128 : 0);
              bytes.set([val, val, val, 255], k * 4);
            }
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
          }
          gl.uniform1i(loc, unit++);
        } else if (i.TYPE === 'color') gl.uniform4fv(loc, v);
        else if (i.TYPE === 'point2D') gl.uniform2fv(loc, v);
        else if (i.TYPE === 'bool' || i.TYPE === 'long') gl.uniform1i(loc, Number(v));
        else gl.uniform1f(loc, v);
      }
      for (let k = 0; k < passes.length; k++) {
        const p = passes[k],
          tgt = targets.get(p.TARGET);
        let j = unit;
        for (const [n, t] of targets) {
          gl.activeTexture(gl.TEXTURE0 + j);
          gl.bindTexture(gl.TEXTURE_2D, t.read);
          gl.uniform1i(u(n), j++);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? framebuffer : null);
        if (tgt)
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tgt.write, 0);
        gl.uniform1i(u('PASSINDEX'), k);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (tgt) [tgt.write, tgt.read] = [tgt.read, tgt.write];
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(surface, 0, 0, canvas.width, canvas.height);
    },
  };
}
function mount(host, initial, edit, context = {}) {
  let s = structuredClone(initial);
  host.innerHTML =
    '<div class="ws-fields"><label>Starting shader<select data-s="recipe"><option value="">Choose a shader…</option><option value="feedback">Feedback ink</option><option value="filter">Kaleidoscope filter</option><option value="lantern">Feedback Lantern · lower layers</option></select></label><label>Import ISF or Shadertoy file<input data-s="file" type="file" accept=".fs,.frag,.glsl,.txt"></label></div><p class="ws-hint">Paste ISF source, or single-pass Shadertoy code with a mainImage function: it is wrapped automatically with iTime, iResolution, iChannel0 (audio spectrum), iChannel1 (waveform) and iChannel2 (layer below). prismBeat holds beat phase, bar phase, BPM and hit.</p><div class="ws-fields" data-s="inputs"></div><label>ISF fragment source<textarea data-s="source" rows="12" spellcheck="false"></textarea></label><div class="ws-buttons"><button class="secondary" data-s="apply">Apply source</button><button class="secondary" data-s="download">Download .fs</button><button class="secondary" data-s="clear" hidden>Clear feedback history</button><span data-s="status" role="status"></span></div>';
  const q = (k) => host.querySelector('[data-s="' + k + '"]');
  function refresh() {
    q('source').value = s.source;
    const { inputs, passes } = schema(s.source);
    q('clear').hidden = !passes.some((p) => p.PERSISTENT);
    q('clear').disabled = typeof context.clearHistory !== 'function';
    q('inputs').replaceChildren();
    for (const i of inputs) {
      if (types[i.TYPE] === 'sampler2D') continue;
      const l = document.createElement('label');
      l.textContent = i.LABEL || i.NAME;
      const el = document.createElement(i.TYPE === 'long' && i.VALUES ? 'select' : 'input');
      if (i.TYPE === 'bool') {
        el.type = 'checkbox';
        el.checked = s.values[i.NAME];
      } else if (el.tagName === 'SELECT') {
        el.append(...i.VALUES.map((v, k) => new Option(i.LABELS?.[k] || String(v), v)));
        el.value = s.values[i.NAME];
      } else if (['float', 'long'].includes(i.TYPE)) {
        el.type = 'number';
        el.step = i.TYPE === 'long' ? 1 : 'any';
        el.min = i.MIN ?? 0;
        el.max = i.MAX ?? (i.TYPE === 'long' ? 10 : 1);
        el.value = s.values[i.NAME];
      } else el.value = s.values[i.NAME].join(', ');
      el.onchange = () => {
        try {
          const v =
            i.TYPE === 'bool'
              ? el.checked
              : ['color', 'point2D'].includes(i.TYPE)
                ? el.value.split(',').map(Number)
                : Number(el.value);
          s.values[i.NAME] = inputValue(i, v);
          edit(structuredClone(s));
          q('status').textContent = '';
        } catch (e) {
          q('status').textContent = e.message;
        }
      };
      l.append(el);
      q('inputs').append(l);
    }
  }
  function apply(src) {
    try {
      const converted = isShadertoy(src);
      if (converted) src = fromShadertoy(src);
      const checked = validate({ source: src, values: {} });
      s = checked;
      edit(structuredClone(s));
      refresh();
      q('status').textContent = converted ? 'Shadertoy code wrapped as ISF.' : '';
    } catch (e) {
      q('status').textContent = e.message;
    }
  }
  q('apply').onclick = () => apply(q('source').value);
  q('recipe').onchange = () => {
    const source = { feedback: first, filter, lantern: feedbackLantern }[q('recipe').value];
    if (source) apply(source);
  };
  q('clear').onclick = () => {
    q('status').textContent = context.clearHistory?.()
      ? 'Feedback history cleared.'
      : 'The preview is still preparing.';
  };
  q('file').onchange = async () => {
    const f = q('file').files[0];
    if (f && f.size <= 128000) apply(await f.text());
    else q('status').textContent = 'Choose an ISF file under 128 KB.';
  };
  q('download').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([q('source').value], { type: 'text/plain' }));
    a.download = 'prism-shader.fs';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  refresh();
}
export const shaderLab = {
  id: 'shader',
  title: 'ISF shader',
  defaults: () => validate({ source: first }),
  validate,
  createPlayer: player,
  mountEditor: mount,
  motionTargets(s) {
    return schema(s.source)
      .inputs.filter((i) => i.TYPE === 'float')
      .map((i) => ({
        id: i.NAME,
        label: i.LABEL || i.NAME,
        min: i.MIN ?? 0,
        max: i.MAX ?? 1,
        step: 0.01,
        value: (settings) => settings.values[i.NAME],
        default: i.DEFAULT ?? i.MIN ?? 0,
      }));
  },
};
