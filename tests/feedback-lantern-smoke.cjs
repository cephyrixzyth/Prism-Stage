// Checks actual framebuffer history and the operator's Clear button on the native example.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const pg = await browser.newPage({ viewport: { width: 1050, height: 800 } });
    pg.setDefaultTimeout(45000);
    await pg.goto(new URL('output.html', url).href);
    const observed = await pg.evaluate(async () => {
      const { shaderLab } = await import('./shader-lab.js'),
        { feedbackLantern } = await import('./feedback-lantern.js');
      const output = document.createElement('canvas'),
        input = document.createElement('canvas');
      input.width = output.width = 96;
      input.height = output.height = 64;
      const ctx = input.getContext('2d'),
        result = output.getContext('2d'),
        W = input.width,
        H = input.height;
      const controls = { scale: 0.5, motion: 0.4, intensity: 0.65, hue: 0 };
      const settings = shaderLab.validate({
        source: feedbackLantern,
        values: { liveGain: 1, retention: 0.5, turn: 0, magnification: 1, blackLevel: 0 },
      });
      const player = shaderLab.createPlayer(output, settings);
      const paint = (color) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, W, H);
      };
      let index = 0;
      const step = () => player.render(index++ / 30, controls, {}, {}, { inputCanvas: input });
      const pixel = () => [...result.getImageData(48, 32, 1, 1).data];
      function set(values) {
        Object.assign(settings.values, values);
        player.setSettings(settings);
      }
      try {
        paint('rgb(255,0,0)');
        step();
        const first = pixel();
        paint('black');
        const decay = [];
        for (let i = 0; i < 6; i++) {
          step();
          decay.push(pixel()[0]);
        }
        set({ liveGain: 0 });
        paint('red');
        player.clearHistory();
        step();
        const cleared = pixel();
        set({ liveGain: 0.5 });
        step();
        const gain = pixel();
        function center() {
          const x0 = W / 2,
            y0 = H / 2,
            data = result.getImageData(0, 0, W, H).data;
          let x = 0,
            y = 0,
            mass = 0;
          for (let n = 0; n < W * H; n++) {
            const v = data[n * 4] / 255;
            mass += v;
            x += ((n % W) - x0) * v;
            y += (Math.floor(n / W) - y0) * v;
          }
          return { x: x / mass, y: y / mass, r: Math.hypot(x / mass, y / mass) };
        }
        function geometry(turn, zoom) {
          player.clearHistory();
          set({ liveGain: 1, retention: 1, turn: 0, magnification: 1 });
          paint('black');
          ctx.fillStyle = 'red';
          ctx.fillRect(69, 29, 6, 6);
          step();
          const start = center();
          paint('black');
          set({ liveGain: 0, turn, magnification: zoom });
          step();
          return { start, end: center() };
        }
        const rotated = geometry(12, 1),
          zoomed = geometry(0, 1.15);
        paint('rgb(12,12,12)');
        player.clearHistory();
        set({ liveGain: 1, turn: 0, magnification: 1, blackLevel: 0.1 });
        step();
        const cutoff = pixel();
        const sample = await (await fetch('./examples/feedback-lantern.prismart.json')).json();
        if (sample.model.layers[1].settings.source !== feedbackLantern)
          throw Error('Example and template diverged');
        return { first, decay, cleared, gain, rotated, zoomed, cutoff };
      } finally {
        player.dispose();
      }
    });
    assert.deepEqual(observed.first, [255, 0, 0, 255]);
    assert.deepEqual(observed.decay, [128, 64, 32, 16, 8, 4]);
    assert.deepEqual(observed.cleared, [0, 0, 0, 255]);
    assert.deepEqual(observed.gain, [128, 0, 0, 255]);
    assert(Math.abs(observed.rotated.end.y - observed.rotated.start.y) > 4);
    assert(Math.abs(observed.rotated.end.r - observed.rotated.start.r) < 1);
    assert(observed.zoomed.end.r > observed.zoomed.start.r * 1.12);
    assert.deepEqual(observed.cutoff, [0, 0, 0, 255]);

    await pg.goto(url);
    await pg.locator('[data-page=workshop]').click();
    const w = (k) => pg.locator('[data-w="' + k + '"]');
    const ready = () =>
      pg.waitForFunction(
        () =>
          document.querySelector('[data-w=state]')?.textContent === 'Preview ready' &&
          !document.querySelector('[data-w=take]').disabled,
      );
    await ready();
    await w('example').selectOption('feedback-lantern');
    await pg.getByRole('button', { name: 'Feedback Lantern', exact: true }).click();
    await ready();
    if ((await w('play').textContent()) === 'Pause') await w('play').click();
    const uiEnergy = () =>
      w('canvas').evaluate((cv) => {
        const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
        return sum;
      });
    const before = await uiEnergy();
    assert(before > 2000);
    const input = pg.getByLabel('Live input gain', { exact: true });
    await input.fill('0');
    await input.press('Tab');
    await ready();
    assert((await uiEnergy()) > 0, 'Changing a uniform must preserve history');
    await pg.getByRole('button', { name: 'Clear feedback history', exact: true }).click();
    await pg.waitForFunction(
      () => document.querySelector('[data-s=status]')?.textContent === 'Feedback history cleared.',
    );
    assert.equal(await uiEnergy(), 0, 'Paused preview should clear immediately when live gain is zero');
    await input.fill('.95');
    await input.press('Tab');
    await ready();
    assert((await uiEnergy()) > 2000, 'Lower layer must feed the cleared history again');
    await pg.locator('[data-s=recipe]').selectOption('filter');
    assert(
      await pg.locator('[data-s=clear]').isHidden(),
      'A single-pass filter should have no clear button',
    );
    await pg.locator('[data-s=recipe]').selectOption('lantern');
    assert.equal(await pg.getByLabel('Feedback retention', { exact: true }).inputValue(), '0.91');
    console.log(
      'Feedback Lantern passed',
      JSON.stringify(observed),
      'workshop live gain / retained settings / paused clear / reseed / template',
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
