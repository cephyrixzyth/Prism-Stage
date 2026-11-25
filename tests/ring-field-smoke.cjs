// With the local studio running, run: node tests/ring-field-smoke.cjs
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');

async function verify(software) {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: software ? ['--disable-webgl'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('output.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    return await page.evaluate(async (cpu) => {
      const { ringLab } = await import('./ring-lab.js'),
        { fieldLab } = await import('./field-lab.js');
      const makeCanvas = () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 80 });
        canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        return canvas;
      };
      const read = (canvas) =>
        canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      function different(a, b) {
        let change = 0;
        for (let i = 0; i < a.length; i += 4)
          if (
            Math.max(
              Math.abs(a[i] - b[i]),
              Math.abs(a[i + 1] - b[i + 1]),
              Math.abs(a[i + 2] - b[i + 2]),
            ) > 3
          )
            change++;
        return change / (a.length / 4);
      }
      function changed(result, key, a, b, threshold = 0.001) {
        const fraction = different(a, b);
        result[key] = Number(fraction.toFixed(4));
        if (fraction < threshold) throw Error(key + ' had insufficient pixel change: ' + fraction);
      }
      const s = ringLab.defaults(),
        canvas = makeCanvas(),
        ring = ringLab.createPlayer(canvas, s);
      const frame = (patch = {}, time = 3.4, animated) => {
        ring.setSettings({ ...s, ...patch });
        ring.render(time, {}, {}, animated);
        return read(canvas);
      };
      const r0 = frame(),
        ringResult = {};
      const ringEdits = {
        vertices: { mode: 'vertices' },
        filled: { mode: 'filled' },
        direction: { direction: 'inward' },
        polygonWeights: { weights: [0, 0, 100, 0, 0, 0, 0, 0, 0, 0] },
        seed: { seed: 9217 },
        center: { centerX: 0.27 },
        damping: { damping: 0 },
        spin: { spin: -122 },
        spacing: { spacing: 2.1 },
        trail: { erase: false, trail: 1 },
        palette: {
          palette: [
            { at: 0, color: '#a00015' },
            { at: 1, color: '#ffff78' },
          ],
        },
        cycle: { cycle: 'fixed' },
      };
      for (const [k, patch] of Object.entries(ringEdits)) changed(ringResult, k, r0, frame(patch));
      changed(ringResult, 'keyframed center', r0, frame({}, 3.4, { centerY: 0.26 }));
      frame({}, 10);
      if (different(r0, frame({}, 3.4)) !== 0)
        throw Error('Seeking with the same seed changed ring pixels.');
      let rejected = false;
      try {
        ringLab.validate({ ...s, weights: Array(10).fill(0) });
      } catch {
        rejected = true;
      }
      if (!rejected) throw Error('Empty weights accepted.');
      const defaults = fieldLab.defaults(),
        fieldCanvas = makeCanvas(),
        field = fieldLab.createPlayer(fieldCanvas, defaults),
        fieldResult = {};
      if (field.backend !== (cpu ? 'cpu' : 'webgl'))
        throw Error('Expected ' + (cpu ? 'cpu' : 'WebGL') + ' field route, saw ' + field.backend);
      const picture = (patch = {}, animated) => {
        field.setSettings({ ...defaults, ...patch });
        field.render(1.75, {}, {}, animated);
        return read(fieldCanvas);
      };
      const f0 = picture();
      for (const [k, patch] of Object.entries({
        mandelbox: { shape: 'mandelbox' },
        menger: { shape: 'menger' },
        power: { power: 3.6 },
        iterations: { iterations: 2 },
        camera: { azimuth: -50 },
        dolly: { distance: 5.8 },
        trap: { trap: 'axes' },
        palette: {
          palette: [
            { at: 0, color: '#b00004' },
            { at: 1, color: '#eeef27' },
          ],
        },
        lights: { lightYaw: 150 },
        roughness: { roughness: 0.97 },
        shadow: { shadow: 0 },
        occlusion: { occlusion: 0 },
        reflection: { reflection: 1 },
        quality: { quality: 'fine' },
      })) {
        changed(fieldResult, k, f0, picture(patch));
      }
      changed(
        fieldResult,
        'Menger fold',
        picture({ shape: 'menger' }),
        picture({ shape: 'menger', fold: 0.57 }),
      );
      changed(
        fieldResult,
        'Mandelbox fold',
        picture({ shape: 'mandelbox' }),
        picture({ shape: 'mandelbox', fold: 0.62 }),
      );
      changed(fieldResult, 'keyframed camera', f0, picture({}, { elevation: -45 }));
      const operand = { shape: 'sphere', operation: 'union', x: 0.54, y: 0.1, z: 0.63, scale: 1.05 };
      for (const operation of ['union', 'subtract', 'intersect'])
        changed(fieldResult, 'CSG ' + operation, f0, picture({ objects: [{ ...operand, operation }] }));
      changed(
        fieldResult,
        'operand move and scale',
        picture({ objects: [operand] }),
        picture({ objects: [{ ...operand, x: -0.85, scale: 0.55 }] }),
      );
      const cut = { ...operand, operation: 'subtract' };
      changed(
        fieldResult,
        'CSG order',
        picture({ objects: [operand, cut] }),
        picture({ objects: [cut, operand] }),
      );
      changed(
        fieldResult,
        'custom field',
        picture({ shape: 'custom' }),
        picture({ shape: 'custom', formula: 'max(len(x,y,z)-0.98,abs(y)-0.36)' }),
      );
      if (field.backend !== (cpu ? 'cpu' : 'webgl'))
        throw Error('Custom field unexpectedly changed backend.');
      let invalid = 0;
      for (const formula of ['for(;;)', 'bad(x)', 'x+', 'x+1;', 'min(x)']) {
        try {
          fieldLab.validate({ ...defaults, formula });
        } catch {
          invalid++;
        }
      }
      if (invalid !== 5) throw Error('Invalid distance expression accepted.');
      const editorHost = document.createElement('div');
      document.body.append(editorHost);
      let edited;
      const unmount = fieldLab.mountEditor(editorHost, defaults, (s) => (edited = s), {
        previewCanvas: fieldCanvas,
      });
      const select = editorHost.querySelector('[data-param="shape"]');
      select.value = 'menger';
      select.dispatchEvent(new Event('change'));
      if (edited.shape !== 'menger') throw Error('Field editor failed to publish settings.');
      const pad = editorHost.querySelector('.rf-pad');
      pad.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      if (edited.azimuth === defaults.azimuth) throw Error('Orbit control failed.');
      fieldCanvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
      if (edited.distance <= defaults.distance) throw Error('Dolly gesture failed.');
      unmount();
      let ringEdit;
      const teardown = ringLab.mountEditor(editorHost, s, (x) => (ringEdit = x));
      const recipe = [...editorHost.querySelectorAll('button')].find(
        (b) => b.textContent === 'Build from seed',
      );
      recipe.click();
      const once = JSON.stringify(ringEdit);
      recipe.click();
      if (JSON.stringify(ringEdit) !== once) throw Error('Seeded recipe did not replay.');
      const starter = editorHost.querySelector('select');
      starter.value = 'Paper iris';
      starter.dispatchEvent(new Event('change'));
      if (ringEdit.mode !== 'filled') throw Error('Starter did not apply.');
      teardown();
      if (editorHost.childElementCount) throw Error('Editor did not unmount.');
      field.dispose();
      if (!cpu) {
        const { startFieldStill } = await import('./field-still.js');
        const s = { ...defaults, shape: 'sphere', objects: [{ ...operand, operation: 'subtract' }] };
        async function trace(options) {
          const buf = new Uint8ClampedArray(48 * 32 * 4),
            passes = new Set();
          let last = 0;
          const job = startFieldStill(s, {
            width: 48,
            height: 32,
            samples: 3,
            bounces: 2,
            seed: 701,
            ...options,
            onTile(tile) {
              buf.set(new Uint8ClampedArray(tile.pixels), tile.y * tile.width * 4);
              if (tile.progress < last) throw Error('Progress moved backward.');
              last = tile.progress;
              passes.add(tile.sample);
            },
          });
          const res = await job.done;
          if (res.cancelled || last !== 1 || passes.size !== (options.samples ?? 3))
            throw Error('Incomplete still.');
          return buf;
        }
        const still = await trace({});
        if (different(still, await trace({})) !== 0) throw Error('Still seed is not repeatable.');
        changed(fieldResult, 'stochastic samples', still, await trace({ samples: 1 }));
        changed(fieldResult, 'trace seed', still, await trace({ seed: 108 }));
        changed(fieldResult, 'bounce count', still, await trace({ bounces: 1 }), 0.0001);
        const cancelJob = startFieldStill(s, {
          width: 160,
          height: 90,
          samples: 64,
          onTile() {
            cancelJob.cancel();
          },
        });
        if (!(await cancelJob.done).cancelled) throw Error('Still failed to cancel.');
      }
      return { backend: field.backend, ringResult, fieldResult };
    }, software);
  } finally {
    await browser.close();
  }
}
(async () => {
  for (const cpu of [false, true]) {
    const result = await verify(cpu);
    assert.ok(result.fieldResult.mandelbox > 0.005);
    console.log(
      result.backend +
        ' passed. ' +
        Object.keys(result.ringResult).length +
        ' ring and ' +
        Object.keys(result.fieldResult).length +
        ' field pixel comparisons, replay, starter and editor controls.',
    );
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
