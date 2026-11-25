import { spritePose } from './milk-sprite.js';

// Inject only into one dedicated Butterchurn deck. The pinned 2.6.7 renderer
// exposes its warp framebuffer and shape/wave passes. Restore every GL binding
// we touch before its next pass (including its texture-unit sampler).
export function attachSpriteFeedback(gl, renderer, prepared) {
  const { model, canvas } = prepared,
    config = model.config,
    layer = config.SpriteLayer;
  let frameTime = 0,
    progress = 0,
    active = false,
    first = false,
    cached = null;
  const pose = () => (cached ??= spritePose(model, frameTime, progress, renderer.audioLevels));
  const undo = [];
  let release = () => {};
  if (
    layer >= 0 &&
    layer <= 4 &&
    Number.isInteger(layer) &&
    (layer !== 0 || config.SpriteBurn !== 0)
  ) {
    const vs = `#version 300 es
      precision highp float;
      uniform vec2 pos, size, screen, repeatUV;
      uniform float angle;
      out vec2 texcoord;
      void main(){
        vec2 corner=vec2((gl_VertexID & 1)*2-1,(gl_VertexID >> 1)*2-1);
        vec2 p=corner*size;
        float c=cos(angle),s=sin(angle);
        p=vec2(c*p.x-s*p.y,s*p.x+c*p.y)+pos;
        // Butterchurn flips the feedback framebuffer when it composites to screen.
        gl_Position=vec4(p*max(screen.x,screen.y)/screen,0.,1.);
        texcoord=.5+.5*corner*repeatUV;
      }`;
    const fs = `#version 300 es
      precision highp float;
      in vec2 texcoord;
      uniform sampler2D spriteMap;
      uniform int mode;
      uniform float opacity;
      out vec4 color;
      void main(){
        vec4 t=texture(spriteMap,texcoord);
        vec3 rgb=t.rgb;
        float a=opacity;
        if(mode==1||mode==2){rgb*=opacity;a=1.;}
        if(mode==3)a=1.;
        if(mode==4||mode==7||mode==8)a*=t.a;
        if(mode==7)rgb=1.-rgb;
        if(mode==8)rgb=vec3(0.);
        if(mode==9)rgb=clamp(rgb+.5,0.,1.);
        if(mode==10)rgb=min(2.*rgb,1.);
        color=vec4(rgb,a);
      }`;
    const program = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(program, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      throw Error('The local sprite shader could not link.');
    }
    const tex = gl.createTexture(),
      vao = gl.createVertexArray();
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D),
      flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
      pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre);
    const loc = Object.fromEntries(
      ['pos', 'size', 'screen', 'angle', 'repeatUV', 'mode', 'opacity', 'spriteMap'].map((key) => [
        key,
        gl.getUniformLocation(program, key),
      ]),
    );
    const mode =
      Number.isInteger(config.SpriteBlend) && config.SpriteBlend >= 0 && config.SpriteBlend <= 10
        ? config.SpriteBlend
        : 0;
    const factors =
      mode === 1
        ? [gl.ONE, gl.ZERO]
        : [2, 10].includes(mode)
          ? [gl.ONE, gl.ONE]
          : mode === 3
            ? [gl.SRC_COLOR, gl.ONE_MINUS_SRC_COLOR]
            : mode === 5
              ? [gl.DST_COLOR, gl.ZERO]
              : mode === 6
                ? [gl.ZERO, gl.ONE_MINUS_SRC_COLOR]
                : mode === 9
                  ? [gl.ZERO, gl.SRC_COLOR]
                  : [gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA];
    function draw() {
      const p = pose();
      const previousProgram = gl.getParameter(gl.CURRENT_PROGRAM),
        previousVAO = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const fb = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
        viewport = gl.getParameter(gl.VIEWPORT);
      const enabled = gl.isEnabled(gl.BLEND),
        eqRGB = gl.getParameter(gl.BLEND_EQUATION_RGB),
        eqA = gl.getParameter(gl.BLEND_EQUATION_ALPHA);
      const blends = [
        gl.BLEND_SRC_RGB,
        gl.BLEND_DST_RGB,
        gl.BLEND_SRC_ALPHA,
        gl.BLEND_DST_ALPHA,
      ].map((x) => gl.getParameter(x));
      const activeUnit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0);
      const oldTex = gl.getParameter(gl.TEXTURE_BINDING_2D),
        oldSampler = gl.getParameter(gl.SAMPLER_BINDING);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, renderer.targetFrameBuffer);
      gl.viewport(0, 0, renderer.texsizeX, renderer.texsizeY);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(...factors);
      gl.bindSampler(0, null);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      const max = Math.max(canvas.width, canvas.height);
      gl.uniform2f(loc.pos, p.x, p.y);
      gl.uniform2f(loc.size, (p.sx * canvas.width) / max, (p.sy * canvas.height) / max);
      gl.uniform2f(loc.screen, renderer.width, renderer.height);
      gl.uniform1f(loc.angle, p.angle);
      gl.uniform2f(loc.repeatUV, config.SpriteRepeatX, config.SpriteRepeatY);
      gl.uniform1i(loc.mode, mode);
      gl.uniform1f(loc.opacity, p.alpha);
      gl.uniform1i(loc.spriteMap, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(previousVAO);
      gl.useProgram(previousProgram);
      gl.bindTexture(gl.TEXTURE_2D, oldTex);
      gl.bindSampler(0, oldSampler);
      gl.activeTexture(activeUnit);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.viewport(...viewport);
      gl.blendFuncSeparate(...blends);
      gl.blendEquationSeparate(eqRGB, eqA);
      if (!enabled) gl.disable(gl.BLEND);
    }
    function hook(obj, key, before) {
      const original = obj[key];
      obj[key] = function (...args) {
        if (active && before && !first) {
          draw();
          first = true;
        }
        const out = original.apply(this, args);
        if (active && !before && !first) {
          draw();
          first = true;
        }
        return out;
      };
      undo.push(() => {
        obj[key] = original;
      });
    }
    if (layer === 1) hook(renderer.motionVectors, 'drawMotionVectors', true);
    if (layer === 2 && renderer.customWaveforms[0])
      hook(renderer.customWaveforms[0], 'drawCustomWaveform', true);
    if (layer === 2 || layer === 3) hook(renderer.basicWaveform, 'drawBasicWaveform', true);
    if (layer === 4) hook(renderer.innerBorder, 'drawBorder', false);
    const render = renderer.renderToScreen;
    renderer.renderToScreen = function (...args) {
      if (active && layer > 0 && !first) {
        draw();
        first = true;
      }
      if (active && layer > 0 && config.SpriteBurn !== 0) draw();
      const value = render.apply(this, args);
      if (active && layer === 0 && config.SpriteBurn !== 0) draw();
      return value;
    };
    undo.push(() => {
      renderer.renderToScreen = render;
    });
    release = () => {
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }
  return {
    begin(t, mix) {
      frameTime = t;
      progress = mix;
      active = true;
      first = false;
      cached = null;
    },
    end() {
      active = false;
    },
    pose,
    dispose() {
      for (const f of undo) f();
      release();
    },
  };
}
