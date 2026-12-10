// Master effects applied to the finished program before the master look:
// mirror, kaleidoscope, RGB split, pixelate, trails and CRT (one WebGL pass), then
// an optional text or lyrics overlay drawn on top.

const VERTEX = `#version 300 es
in vec2 pos;
out vec2 uv;
void main() {
  uv = (pos + 1.0) * 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D program;
uniform sampler2D previous;
uniform vec2 size;
uniform float time;
uniform int mirror;
uniform float segments;
uniform float spin;
uniform float split;
uniform float pixel;
uniform float trails;
uniform float zoom;
uniform float crt;

vec2 kaleido(vec2 p) {
  vec2 c = (p - 0.5) * vec2(size.x / size.y, 1.0);
  float r = length(c);
  float a = atan(c.y, c.x) + time * spin;
  float sector = 6.2831853 / segments;
  a = mod(a, sector);
  a = abs(a - 0.5 * sector);
  c = r * vec2(cos(a), sin(a));
  return c / vec2(size.x / size.y, 1.0) + 0.5;
}

void main() {
  vec2 p = uv;
  // CRT: bend the picture like a curved tube; the corners outside it go black.
  if (crt > 0.0) {
    vec2 q = p * 2.0 - 1.0;
    q *= 1.0 + dot(q, q) * 0.12 * crt;
    if (abs(q.x) > 1.0 || abs(q.y) > 1.0) {
      color = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    p = q * 0.5 + 0.5;
  }
  if (zoom != 1.0) p = (p - 0.5) / zoom + 0.5;
  if (mirror == 1 || mirror == 3) p.x = p.x > 0.5 ? 1.0 - p.x : p.x;
  if (mirror == 2 || mirror == 3) p.y = p.y > 0.5 ? 1.0 - p.y : p.y;
  if (segments >= 2.0) p = kaleido(p);
  if (pixel > 1.0) {
    vec2 cell = pixel / size;
    p = (floor(p / cell) + 0.5) * cell;
  }
  p = abs(mod(p + 1.0, 2.0) - 1.0);
  vec3 c;
  if (split > 0.0) {
    vec2 d = vec2(split / size.x * 40.0, 0.0);
    c = vec3(texture(program, p + d).r, texture(program, p).g, texture(program, p - d).b);
  } else c = texture(program, p).rgb;
  if (trails > 0.0) c = max(c, texture(previous, uv).rgb * trails);
  if (crt > 0.0) {
    // Scanlines every 3 pixels, an RGB aperture mask, and darker edges.
    float line = 0.5 + 0.5 * cos(gl_FragCoord.y * 2.0943951);
    c *= 1.0 - crt * 0.45 * (1.0 - line);
    int col = int(mod(gl_FragCoord.x, 3.0));
    vec3 mask = col == 0 ? vec3(1.0, 0.7, 0.7) : col == 1 ? vec3(0.7, 1.0, 0.7) : vec3(0.7, 0.7, 1.0);
    c *= mix(vec3(1.0), mask, crt * 0.6);
    vec2 e = p * (1.0 - p);
    c *= mix(1.0, clamp(pow(e.x * e.y * 16.0, 0.25), 0.0, 1.0), crt);
    c *= 1.0 + crt * 0.25;
  }
  color = vec4(c, 1.0);
}`;

export function fxActive(v) {
  return (
    v['fx.mirror'] !== 'off' ||
    v['fx.kaleido'] >= 2 ||
    v['fx.split'] > 0 ||
    v['fx.splitAudio'] > 0 ||
    v['fx.pixel'] > 1 ||
    v['fx.trails'] > 0 ||
    v['fx.zoom'] !== 1 ||
    v['fx.crt'] > 0
  );
}

// Wraps lines of text to a maximum width on a 2D context.
export function wrapLines(ctx, text, maxWidth) {
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const next = line ? line + ' ' + w : w;
      if (line && ctx.measureText(next).width > maxWidth) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export function createMasterFx({ program, values, invalidate }) {
  const ctx = program.getContext('2d', { alpha: false });
  let gl = null,
    surface = null,
    shader = null,
    tex = null,
    feedback = [],
    fbo = null,
    failed = false,
    w = 0,
    h = 0,
    flip = 0;
  const locs = {};
  // Text overlay state: the line on screen and its fade.
  let text = '',
    textFrom = 0,
    textShownText = '';

  function build() {
    surface = document.createElement('canvas');
    gl = surface.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: false, antialias: false });
    if (!gl) throw new Error('Master effects need WebGL 2.');
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    shader = gl.createProgram();
    gl.attachShader(shader, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(shader, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(shader);
    if (!gl.getProgramParameter(shader, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(shader));
    gl.useProgram(shader);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(shader, 'pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['program', 'previous', 'size', 'time', 'mirror', 'segments', 'spin', 'split', 'pixel', 'trails', 'zoom', 'crt'])
      locs[n] = gl.getUniformLocation(shader, n);
    const texture = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    tex = texture();
    feedback = [texture(), texture()];
    fbo = gl.createFramebuffer();
  }
  function resize() {
    w = program.width;
    h = program.height;
    surface.width = w;
    surface.height = h;
    for (const t of feedback) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
  }
  function effects(v, time, audio) {
    if (failed) return;
    try {
      if (!gl) build();
    } catch (e) {
      failed = true;
      console.warn('Master effects unavailable:', e.message);
      return;
    }
    if (w !== program.width || h !== program.height) resize();
    gl.viewport(0, 0, w, h);
    gl.useProgram(shader);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, program);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.uniform1i(locs.program, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, feedback[flip]);
    gl.uniform1i(locs.previous, 1);
    gl.uniform2f(locs.size, w, h);
    gl.uniform1f(locs.time, time);
    gl.uniform1i(locs.mirror, { off: 0, horizontal: 1, vertical: 2, quad: 3 }[v['fx.mirror']] || 0);
    gl.uniform1f(locs.segments, v['fx.kaleido'] >= 2 ? Math.round(v['fx.kaleido']) : 0);
    gl.uniform1f(locs.spin, v['fx.kaleidoSpin']);
    gl.uniform1f(locs.split, v['fx.split'] + v['fx.splitAudio'] * (audio?.bass || 0));
    gl.uniform1f(locs.pixel, v['fx.pixel']);
    gl.uniform1f(locs.trails, v['fx.trails']);
    gl.uniform1f(locs.zoom, v['fx.zoom']);
    gl.uniform1f(locs.crt, v['fx.crt'] || 0);
    // Draw into the other feedback texture (for trails), then to the screen surface.
    const target = feedback[1 - flip];
    if (v['fx.trails'] > 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      flip = 1 - flip;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ctx.drawImage(surface, 0, 0);
  }
  function drawText(v, now) {
    const fadeMs = v['text.fade'] * 1000;
    const k = fadeMs ? Math.min(1, (now - textFrom) / fadeMs) : 1;
    const alpha = text ? k : 1 - k;
    const shown = text || (k < 1 ? textShownText : '');
    if (!shown || alpha <= 0) return;
    if (k < 1) invalidate();
    const w = program.width,
      h = program.height;
    const size = Math.round(h * v['text.size']);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = (v['text.bold'] ? '700 ' : '400 ') + size + 'px ' + v['text.font'];
    ctx.textAlign = v['text.align'];
    ctx.textBaseline = 'middle';
    const margin = w * 0.06;
    const lines = wrapLines(ctx, shown, w - margin * 2);
    const lh = size * 1.18;
    const block = lh * lines.length;
    const y0 =
      v['text.position'] === 'top' ? margin + lh / 2 : v['text.position'] === 'middle' ? h / 2 - block / 2 + lh / 2 : h - margin - block + lh / 2;
    const x = v['text.align'] === 'left' ? margin : v['text.align'] === 'right' ? w - margin : w / 2;
    if (v['text.box']) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, y0 - lh / 2 - size * 0.25, w, block + size * 0.5);
    }
    ctx.fillStyle = v['text.color'];
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = size * 0.15;
    lines.forEach((line, i) => ctx.fillText(line, x, y0 + i * lh));
    ctx.restore();
  }
  return {
    // Called after the program composite and before the master look.
    apply(black, time, audio, now = performance.now()) {
      if (black) return;
      const v = values();
      if (fxActive(v)) effects(v, time, audio);
      drawText(v, now);
    },
    // Shows a line of text (empty clears it) with the configured fade.
    setText(next) {
      const clean = String(next || '').slice(0, 400);
      if (clean === text) return;
      if (text) textShownText = text;
      text = clean;
      if (clean) textShownText = clean;
      textFrom = performance.now();
      invalidate();
    },
    get text() {
      return text;
    },
    get available() {
      return !failed;
    },
  };
}
