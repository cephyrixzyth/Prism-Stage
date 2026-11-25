import {
  registerShaderTextures,
  missingTexturesError,
  setShaderTextureSizes,
} from './milk-textures.js';
import {
  guardCompiledLoops,
  withLoopBudget,
  initLoopLimit,
  frameLoopLimit,
} from './milk-eel-budget.js';
import { attachSpriteFeedback } from './milk-sprite-feedback.js';
import { hasClassicBody } from './milk-lab-format.js';
import { createShaderSpectrum } from './milk-spectrum.js';
let library;
export function loadMilkLibrary() {
  if (!library)
    library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './vendor/butterchurn-2.6.7.min.js';
      script.onload = () => resolve(window.butterchurn.default || window.butterchurn);
      script.onerror = () => {
        library = null;
        reject(new Error('The local Butterchurn renderer could not be loaded.'));
      };
      document.head.append(script);
    });
  return library;
}
export async function parseMilk(raw) {
  if (typeof raw !== 'string' || raw.length > 1048576 || !hasClassicBody(raw))
    throw new Error('Choose a classic .milk preset up to 1 MiB.');
  if (/^\s*\[preset0[1-9]\]/im.test(raw))
    throw new Error('This importer accepts one classic MilkDrop preset per file.');
  await loadMilkLibrary();
  return new Promise((resolve, reject) => {
    const worker = new Worker('./milk-worker.js');
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error('MilkDrop conversion exceeded 12 seconds.'));
    }, 12000);
    worker.onerror = (e) => {
      finish();
      reject(new Error('MilkDrop converter: ' + e.message));
    };
    worker.onmessage = ({ data }) => {
      finish();
      if (data.error) reject(new Error('MilkDrop converter: ' + data.error));
      else {
        try {
          data.preset.budgetedLoops = guardCompiledLoops(data.preset);
          resolve(data.preset);
        } catch (error) {
          reject(error);
        }
      }
    };
    // MD3 accepts versioned bodies without an INI section. Adapt only the
    // conversion copy: the editor and pair exporter keep the source as read.
    const source = raw.replace(/\r/g, '');
    worker.postMessage(
      /^\[preset00\]\s*$/im.test(source)
        ? source.replace(/^\[preset00\]\s*$/im, '[preset00]')
        : '[preset00]\n' + source,
    );
  });
}
export function createMilkPlayer(canvas, descriptor, sprite = null, shaderTextures = null) {
  const refs = descriptor.shaderTextureRefs || [];
  const missing = refs.filter((r) => !shaderTextures?.has(r.name.toLowerCase()));
  if (missing.length) throw missingTexturesError(missing.map((r) => r.name));
  const gpu = document.createElement('canvas');
  gpu.width = canvas.width;
  gpu.height = canvas.height;
  const gl = gpu.getContext('webgl2', {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  if (!gl)
    throw new Error(
      'Classic MilkDrop playback requires WebGL 2. Enable hardware acceleration or choose a native scene.',
    );
  let visualizer,
    spriteRuntime,
    extraTextures = [];
  function dispose() {
    spriteRuntime?.dispose();
    spriteRuntime = null;
    for (const tex of extraTextures) gl.deleteTexture(tex);
    extraTextures = [];
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  try {
    const api = window.butterchurn.default || window.butterchurn;
    visualizer = api.createVisualizer(null, gpu, {
      width: gpu.width,
      height: gpu.height,
      meshWidth: 32,
      meshHeight: 24,
      pixelRatio: 1,
      textureRatio: 1,
    });
    extraTextures = registerShaderTextures(gl, visualizer.renderer, refs, shaderTextures);
    const preset = structuredClone(descriptor);
    delete preset.shaderTextureRefs;
    const inline = preset.inlineShaders || {};
    delete preset.inlineShaders;
    const passes = ['warp', 'comp'];
    const namedPasses = new Set(refs.flatMap((r) => r.passes));
    for (const pass of passes) {
      if (namedPasses.has(pass) && !inline[pass])
        throw Error('Unsupported ' + pass + ' shader syntax for named textures.');
      if (inline[pass]) preset[pass] = inline[pass];
    }
    withLoopBudget(descriptor.budgetedLoops, initLoopLimit, 'initialization', () =>
      visualizer.loadPreset(preset, 0),
    );
    // The pinned player does not throw when a WebGL shader fails to link.
    // Check both passes before replacing a working live scene.
    const failed = () =>
      passes.filter((pass) => {
        const program = visualizer.renderer[pass + 'Shader'].shaderProgram;
        return !gl.getProgramParameter(program, gl.LINK_STATUS);
      });
    let failures = failed();
    if (failures.some((p) => namedPasses.has(p)))
      throw Error(
        'Unsupported MilkDrop ' + failures.join(' and ') + ' shader with named texture bindings.',
      );
    if (failures.some((pass) => inline[pass])) {
      const retry = structuredClone(descriptor);
      for (const pass of passes) {
        if (inline[pass] && !failures.includes(pass)) retry[pass] = inline[pass];
      }
      withLoopBudget(descriptor.budgetedLoops, initLoopLimit, 'initialization', () =>
        visualizer.loadPreset(retry, 0),
      );
      failures = failed();
    }
    if (failures.length)
      throw new Error('Unsupported MilkDrop ' + failures.join(' and ') + ' shader on this renderer.');
    setShaderTextureSizes(gl, visualizer.renderer, refs, shaderTextures);
    if (sprite) spriteRuntime = attachSpriteFeedback(gl, visualizer.renderer, sprite);
  } catch (e) {
    dispose();
    throw e;
  }
  const context = canvas.getContext('2d', { alpha: false });
  const fftPrograms = ['warp', 'comp']
    .map((pass) => {
      const program = visualizer.renderer[pass + 'Shader'].shaderProgram;
      return {
        program,
        bins: gl.getUniformLocation(program, 'stageBins[0]'),
        rate: gl.getUniformLocation(program, 'stageNyquist'),
      };
    })
    .filter((item) => item.bins !== null);
  const spectrum = fftPrograms.length ? createShaderSpectrum() : null;
  const flat = new Uint8Array(1024).fill(128);
  let previous = null,
    loopFailure = null;
  return {
    spritePose() {
      return spriteRuntime?.pose();
    },
    render(time, controls, audio, mix = 1) {
      if (loopFailure) throw loopFailure;
      const samples = audio.waveform || flat;
      if (spectrum) {
        const bins = spectrum(samples);
        for (const item of fftPrograms) {
          gl.useProgram(item.program);
          gl.uniform1fv(item.bins, bins);
          gl.uniform1f(item.rate, (audio.sampleRate || 44100) / 2);
        }
      }
      const elapsed = previous === null ? 1 / 30 : Math.min(0.15, Math.max(0.001, time - previous));
      previous = time;
      spriteRuntime?.begin(time, mix);
      try {
        withLoopBudget(descriptor.budgetedLoops, frameLoopLimit, 'frame', () =>
          visualizer.render({
            elapsedTime: elapsed * (0.25 + 1.875 * controls.motion),
            audioLevels: {
              timeByteArray: samples,
              timeByteArrayL: samples,
              timeByteArrayR: samples,
            },
          }),
        );
      } catch (error) {
        if (descriptor.budgetedLoops && error.code === 'PRISM_EEL_BUDGET')
          loopFailure = error;
        throw error;
      } finally {
        spriteRuntime?.end();
      }
      context.fillStyle = 'black';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const z = 0.65 + 0.7 * controls.scale;
      context.filter =
        'brightness(' + controls.intensity / 0.65 + ') hue-rotate(' + controls.hue * 360 + 'deg)';
      context.drawImage(
        gpu,
        ((1 - z) * canvas.width) / 2,
        ((1 - z) * canvas.height) / 2,
        z * canvas.width,
        z * canvas.height,
      );
      context.filter = 'none';
    },
    dispose,
  };
}
