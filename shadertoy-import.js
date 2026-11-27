// Wraps single-pass Shadertoy code (a mainImage function) as an ISF 2 shader so
// it runs in the shader layer with time, resolution and audio already connected.
// iChannel0 is the audio spectrum, iChannel1 the waveform, iChannel2 the layer
// below (or the camera/media it is filtering) and iChannel3 the spectrum again.

export function isShadertoy(source) {
  return (
    typeof source === 'string' &&
    !/^\s*\/\*\s*\{/.test(source) &&
    /\bvoid\s+mainImage\s*\(/.test(source)
  );
}

export function fromShadertoy(source, name = 'Shadertoy import') {
  if (!isShadertoy(source)) throw new Error('Paste Shadertoy code that defines mainImage.');
  if (/\bvoid\s+main\s*\(\s*(void)?\s*\)/.test(source))
    throw new Error('Remove the main() function; Prism Stage supplies one.');
  const body = source
    // Version and precision lines are already set by the shader layer.
    .replace(/^\s*#version[^\n]*\n?/gm, '')
    .replace(/^\s*precision\s+\w+\s+\w+\s*;[^\n]*\n?/gm, '');
  const header = {
    ISFVSN: '2',
    DESCRIPTION: String(name).slice(0, 80),
    CREDIT: 'Imported from Shadertoy; keep the original author credit and licence.',
    INPUTS: [
      { NAME: 'iChannel0', TYPE: 'audioFFT' },
      { NAME: 'iChannel1', TYPE: 'audio' },
      { NAME: 'iChannel2', TYPE: 'image' },
      { NAME: 'iChannel3', TYPE: 'audioFFT' },
    ],
  };
  return (
    '/*' +
    JSON.stringify(header) +
    '*/\n' +
    '#define iTime TIME\n' +
    '#define iGlobalTime TIME\n' +
    '#define iTimeDelta TIMEDELTA\n' +
    '#define iFrame FRAMEINDEX\n' +
    '#define iFrameRate 60.0\n' +
    '#define iResolution vec3(RENDERSIZE, 1.0)\n' +
    '#define iMouse vec4(0.0)\n' +
    '#define iDate DATE\n' +
    '#define iSampleRate 44100.0\n' +
    '#define iChannelTime float[4](TIME, TIME, TIME, TIME)\n' +
    '#define iChannelResolution vec3[4](vec3(512.0, 1.0, 1.0), vec3(512.0, 1.0, 1.0), vec3(RENDERSIZE, 1.0), vec3(512.0, 1.0, 1.0))\n' +
    body.trim() +
    '\nvoid main() {\n  vec4 prismColor = vec4(0.0, 0.0, 0.0, 1.0);\n  mainImage(prismColor, isf_FragNormCoord * RENDERSIZE);\n  gl_FragColor = vec4(prismColor.rgb, 1.0);\n}\n'
  );
}
