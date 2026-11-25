const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
  });
  try {
    const p = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await p.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const result = await p.evaluate(async () => {
      const { layoutConfig, createProjection, createMappedOutput } = await import('./projection.js');
      const { regularMesh, resampleMesh } = await import('./projection-advanced.js');
      document.body.replaceChildren();
      document.body.style.cssText = 'display:block;margin:0;background:black';
      const out = document.createElement('canvas'),
        v = document.createElement('div');
      v.style.cssText = 'position:relative;width:400px;height:200px;background:black;overflow:hidden';
      v.append(out);
      document.body.append(v);
      const renderer = createMappedOutput(out);
      const frame = document.createElement('canvas');
      frame.width = 400;
      frame.height = 200;
      const context = frame.getContext('2d');
      context.fillStyle = 'red';
      context.fillRect(0, 0, 200, 200);
      context.fillStyle = 'blue';
      context.fillRect(200, 0, 200, 200);
      const config = layoutConfig(),
        o = config.outputs[0],
        opts = { width: 400, height: 200 };
      const px = (x, y) => Array.from(out.getContext('2d').getImageData(x, y, 1, 1).data).slice(0, 3);
      const ok = (v, msg) => {
        if (!v) throw Error(msg);
      };
      renderer.render(frame, o, opts);
      ok(px(225, 100)[2] > 230, 'plain plane B');
      o.mesh = regularMesh();
      o.mesh[4] = [0.67, 0.5];
      renderer.render(frame, o, opts);
      ok(px(225, 100)[0] > 230 && px(290, 100)[2] > 230, 'mesh center must bend red/blue boundary');
      o.mesh = resampleMesh(o.mesh, [3, 3], [7, 3]);
      o.meshSize = [7, 3];
      renderer.render(frame, o, opts);
      ok(px(245, 100)[0] > 230 && px(290, 100)[2] > 230, '7 × 3 surface retains calibrated center');
      o.mesh[10][0] = 0.58;
      renderer.render(frame, o, opts);
      ok(px(245, 100)[2] > 230, 'in-place point edit invalidates cached triangle mapping');
      o.mesh[10][0] = 0.67;
      o.meshBypassed = true;
      renderer.render(frame, o, opts);
      ok(px(245, 100)[2] > 230, 'bypass returns to the four-corner plane');
      delete o.meshBypassed;
      o.masks = [
        {
          type: 'include',
          points: [
            [0.15, 0.1],
            [0.85, 0.1],
            [0.85, 0.9],
            [0.15, 0.9],
          ],
        },
        {
          type: 'exclude',
          points: [
            [0.4, 0.3],
            [0.6, 0.3],
            [0.5, 0.68],
          ],
        },
      ];
      renderer.render(frame, o, opts);
      ok(
        px(5, 50).every((n) => n === 0) && px(200, 90).every((n) => n === 0) && px(88, 70)[0] > 230,
        'inclusion minus exclusion',
      );
      for (const pattern of ['grid', 'white', 'bars', 'gray', 'checker']) {
        o.pattern = pattern;
        renderer.render(frame, o, { ...opts, grid: true });
        ok(
          px(90, 79).some((n) => n > 0),
          'test pattern ' + pattern,
        );
        renderer.render(frame, o, { ...opts, grid: true, blackout: true });
        ok(
          px(90, 79).every((n) => n === 0),
          'blackout ' + pattern,
        );
      }
      o.pattern = 'white';
      o.tone = { brightness: 0.8, gamma: 1, red: 0.5, green: 1, blue: 0.25 };
      renderer.render(frame, o, { ...opts, grid: true });
      const panel = document.createElement('div');
      document.body.append(panel);
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'mapping.css';
      document.head.append(css);
      let status = '';
      const studio = createProjection({
        container: panel,
        getFrame: () => frame,
        onStatus: (message) => {
          status = message;
        },
      });
      const get = (k) => panel.querySelector('[data-extra="' + k + '"]');
      get('tool').value = 'mesh';
      get('tool').dispatchEvent(new Event('change'));
      get('use-mesh').click();
      get('point').value = 4;
      get('point').dispatchEvent(new Event('change'));
      get('x').value = 63;
      get('x').dispatchEvent(new Event('change'));
      ok(studio.serialize().outputs[0].mesh[4][0] === 0.63, 'editor mesh position');
      const select = (key, value) => {
        get(key).value = String(value);
        get(key).dispatchEvent(new Event('change'));
      };
      select('mesh-columns', 5);
      select('mesh-rows', 7);
      get('resize-mesh').click();
      const configured = studio.serialize();
      ok(
        configured.outputs[0].meshSize.join(',') === '5,7' &&
          configured.outputs[0].mesh[17][0] === 0.63,
        'resampled center in rectangular show',
      );
      ok(
        get('point').options.length === 35 &&
          get('point').selectedOptions[0].textContent === 'Row 4 · column 3',
        'rectangular editor coordinates',
      );
      ok(panel.querySelectorAll('[data-vertex]').length === 35, 'rectangular preview handles');
      select('point', 7);
      get('x').value = 54;
      get('x').dispatchEvent(new Event('change'));
      ok(
        studio.serialize().outputs[0].mesh[7][1] === configured.outputs[0].mesh[7][1],
        'editing X preserves unrounded Y',
      );
      get('use-mesh').click();
      const bypassed = studio.serialize();
      studio.restore(JSON.parse(JSON.stringify(bypassed)));
      ok(!get('use-mesh').checked && !panel.querySelector('[data-vertex]'), 'restore bypass');
      get('use-mesh').click();
      ok(studio.serialize().outputs[0].mesh[7][0] === 0.54, 'bypassed mesh retains calibration');
      get('reset-mesh').click();
      ok(
        studio.serialize().outputs[0].mesh[7][0] === 0.5 && get('point').options.length === 35,
        'explicit reset retains chosen dimensions',
      );
      studio.restore(configured);
      ok(
        +get('mesh-columns').value === 5 &&
          +get('mesh-rows').value === 7 &&
          studio.serialize().outputs[0].mesh[17][0] === 0.63,
        'restore rectangular UI and calibration',
      );
      const concave = layoutConfig();
      concave.outputs[0].mesh = [
        [0.07, 0],
        [0.52, 0.57],
        [0.48, 0.45],
        [0.4, 1],
        [0.36, 0.87],
        [0.88, 0.15],
        [0.69, 1],
        [0.79, 0.68],
        [0.77, 0.66],
      ];
      studio.restore(concave);
      select('mesh-columns', 2);
      select('mesh-rows', 2);
      get('resize-mesh').click();
      ok(
        status.includes('would fold') && JSON.stringify(studio.serialize()) === JSON.stringify(concave),
        'a folded resize leaves the original calibration intact',
      );
      studio.restore(configured);
      get('tool').value = 'mask';
      get('tool').dispatchEvent(new Event('change'));
      get('new-mask').click();
      get('insert').click();
      ok(studio.serialize().outputs[0].masks[0].points.length === 5, 'insert polygon point');
      get('remove').click();
      get('type').value = 'include';
      get('type').dispatchEvent(new Event('change'));
      ok(studio.serialize().outputs[0].masks[0].type === 'include', 'keep region');
      get('delete-mask').click();
      ok(studio.serialize().outputs[0].masks.length === 0, 'remove polygon');
      studio.dispose();
      window.disposeProjection = () => renderer.dispose();
      return {
        geometry: true,
        renderedMesh: '7 × 3',
        restoredEditor: '5 × 7',
        patterns: 5,
        editor: true,
      };
    });
    // Read the browser compositor because color correction is a per-output display filter.
    const bytes = await p.screenshot({ clip: { x: 0, y: 0, width: 400, height: 200 } });
    const rgb = await p.evaluate(async (b64) => {
      const im = new Image();
      im.src = 'data:image/png;base64,' + b64;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = 400;
      c.height = 200;
      const ctx = c.getContext('2d');
      ctx.drawImage(im, 0, 0);
      return Array.from(ctx.getImageData(88, 70, 1, 1).data).slice(0, 3);
    }, bytes.toString('base64'));
    assert.ok(
      Math.abs(rgb[0] - 102) <= 4 && Math.abs(rgb[1] - 204) <= 4 && Math.abs(rgb[2] - 51) <= 4,
      'expected calibrated white ' + rgb,
    );
    await p.evaluate(() => window.disposeProjection());
    console.log(JSON.stringify({ ...result, compositedRgb: rgb }));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
