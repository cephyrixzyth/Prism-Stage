const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const p = await b.newPage();
    await p.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const pixels = await p.evaluate(async () => {
      const { parseMilk } = await import('./milk.js');
      async function probe(lines, helpers = []) {
        const source = [
          'MILKDROP_PRESET_VERSION=201',
          'PSVERSION=2',
          '[preset00]',
          'fRating=4',
          'fDecay=0.98',
          ...[...helpers, 'shader_body', '{', ...lines, '}'].map(
            (l, i) => 'comp_' + (i + 1) + '=\x60' + l,
          ),
        ].join('\n');
        const compiled = (await parseMilk(source)).inlineShaders.comp;
        if (!compiled) throw Error('Typed HLSL did not select the normal worker translation.');
        const split = compiled.lastIndexOf('shader_body');
        const fragment =
          '#version 300 es\nprecision highp float;\n' +
          compiled.slice(0, split) +
          '\nout vec4 color; vec2 uv=vec2(0.2,0.4); vec4 rand_frame=vec4(0.2,0.4,0.9,0.6), roam_cos=vec4(0.2,0.4,0.6,0.8); void main(){ vec3 ret=vec3(0.);' +
          compiled.slice(split + 'shader_body'.length) +
          'color=vec4(ret,1.); }';
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        const g = c.getContext('webgl2'),
          program = g.createProgram();
        for (const [type, source] of [
          [
            g.VERTEX_SHADER,
            '#version 300 es\nvoid main(){gl_PointSize=1.;gl_Position=vec4(0.,0.,0.,1.);}',
          ],
          [g.FRAGMENT_SHADER, fragment],
        ]) {
          const sh = g.createShader(type);
          g.shaderSource(sh, source);
          g.compileShader(sh);
          if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(sh));
          g.attachShader(program, sh);
        }
        g.linkProgram(program);
        if (!g.getProgramParameter(program, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(program));
        g.useProgram(program);
        g.drawArrays(g.POINTS, 0, 1);
        const pixel = new Uint8Array(4);
        g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, pixel);
        g.getExtension('WEBGL_lose_context')?.loseContext();
        return Array.from(pixel);
      }
      return [
        await probe([
          'float1 amount=.25;',
          'float2 sum=uv+rand_frame*.5;',
          'float3 rgb;',
          'rgb=amount;',
          'rgb *= (1.+roam_cos);',
          'rgb.yz=rgb.x;',
          'ret=lerp(rgb,float4(sum,0.2,1.),.5);',
        ]),
        await probe(['float1 full=M_INV_PI_2*M_PI_2;', 'ret=float3(full,.5*M_PI_2*M_INV_PI_2,0.25);']),
        await probe(
          ['ret=float3(inside(uv,.3,.21),inside(uv,.1,.05),fold(.2,2));'],
          [
            'bool inside(float2 p,float2 c,float2 r){return (p.x>c.x-r.x)*(p.x<c.x+r.x)*(p.y>c.y-r.y)*(p.y<c.y+r.y);}',
            'float fold(float2 p,int n){float f=.25; return n*f+p;}',
          ],
        ),
        await probe([
          'float2x2 m={.2,.3,.4,.1};',
          'float2 v=float2(.5,.25);',
          'float2 right=mul(m,v);',
          'float2 left=mul(v,m);',
          'ret=float3(right.x,right.y,left.x);',
        ]),
        await probe(
          ['ret=float3(axes.x,1.+axes.y,flags.z);'],
          [
            'static const float2 axes=float2(rand_frame.x,-(rand_frame.y));',
            'static const float3 flags=(rand_frame>.35);',
          ],
        ),
        await probe(
          ['ret=float3(.5+.2*halve(-3),.5+.2*halve(3),.5);'],
          ['float halve(int n){return n/2;}'],
        ),
      ];
    });
    for (const [i, expected] of [
      [0, [77, 115, 64, 255]],
      [1, [255, 128, 64, 255]],
      [2, [255, 0, 179, 255]],
      [3, [45, 57, 51, 255]],
      [4, [51, 153, 255, 255]],
      [5, [77, 179, 128, 255]],
    ]) {
      for (let j = 0; j < 4; j++)
        assert.ok(Math.abs(pixels[i][j] - expected[j]) <= 1, JSON.stringify(pixels[i]));
    }
    console.log('MilkDrop shader numerical probes passed', pixels);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
