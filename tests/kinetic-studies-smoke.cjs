const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--disable-background-timer-throttling',
    ],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 930 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(30000);
    await page.goto(new URL('guide.html', base).href);
    const results = await page.evaluate(async () => {
      const { BANKS } = await import('./preset-catalog.js');
      const { buildPresetModel } = await import('./preset-recipe.js');
      const { prepareArtwork, createArtworkPlayer } = await import('./artwork.js');
      const { DEFAULTS } = await import('./project.js');
      const bank = BANKS.find((b) => b.slug === 'kinetic-studies');
      const cache = new Map();
      const summary = [];
      async function film(model, frames = 12, offline = false) {
        const c = document.createElement('canvas');
        c.width = 192;
        c.height = 108;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        const d = await prepareArtwork(model, cache);
        const player = createArtworkPlayer(c, d, { offline });
        const snapshot = () => ctx.getImageData(0, 0, c.width, c.height).data;
        try {
          player.renderAt(0, DEFAULTS, { bass: 0.4, mid: 0, treble: 0, level: 0.4 });
          const first = snapshot();
          for (let n = 1; n <= frames; n++)
            player.renderAt((0.8 * n) / frames, DEFAULTS, { bass: 0.4, mid: 0, treble: 0, level: 0.4 });
          const last = snapshot();
          let moving = 0;
          for (let i = 0; i < last.length; i += 4)
            if (
              Math.abs(last[i] - first[i]) +
                Math.abs(last[i + 1] - first[i + 1]) +
                Math.abs(last[i + 2] - first[i + 2]) >
              8
            )
              moving++;
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', last)), (n) =>
            n.toString(16).padStart(2, '0'),
          ).join('');
          return { hash, moving };
        } finally {
          player.dispose();
        }
      }
      for (const [i, work] of bank.works.entries()) {
        const m = await buildPresetModel(bank, i);
        const result = await film(m);
        if (i % 4 === 0 && i < 16) {
          if ((await film(m, 1, true)).hash !== (await film(m, 24, true)).hash)
            throw Error('Frame-rate dependent offline solver: ' + work.name);
          const varied = structuredClone(m),
            settings = varied.layers[0].settings;
          const control = {
            waves: ['waveTravel', 0.2],
            flock: ['neighborRadius', 0.08],
            pendulum: ['gravity', 2],
            cells: ['threshold', 3],
          }[settings.solver];
          settings[control[0]] = control[1];
          if ((await film(varied)).hash === result.hash)
            throw Error('Dynamics control did not change ' + work.name);
          if ((await film(m)).hash !== result.hash) throw Error('Unstable seed: ' + work.name);
          m.layers[0].settings.seed = (m.layers[0].settings.seed % 65535) + 1;
          if ((await film(m)).hash === result.hash) throw Error('Insensitive seed: ' + work.name);
        }
        summary.push({ name: work.name, ...result });
      }
      return summary;
    });
    assert.equal(new Set(results.map((x) => x.hash)).size, 24);
    for (const r of results) assert(r.moving > 30, r.name + ' changed only ' + r.moving + ' pixels.');
    const b = (k) => page.locator('[data-b="' + k + '"]'),
      w = (k) => page.locator('[data-w="' + k + '"]');
    const waitText = (sel, value) =>
      page.waitForFunction(
        ([sel, value]) => document.querySelector(sel)?.textContent === value,
        [sel, value],
      );
    await page.goto(new URL('?collection=kinetic-studies#presets', base).href);
    assert.equal(await b('section').inputValue(), 'studies');
    assert.equal(await b('bank').inputValue(), 'kinetic-studies');
    assert.equal(await b('count').innerText(), '24 presets');
    await page.locator('[data-preset="factory-v1-kinetic-studies-002"]').click();
    await waitText('[data-b="status"]', 'Audition ready');
    assert.equal(await b('title').innerText(), 'Rain on Basalt');
    await b('cue').click();
    await b('edit').click();
    const solver = page.getByLabel('System', { exact: true });
    const arrangement = page.getByLabel('Arrangement', { exact: true });
    assert.equal(await solver.inputValue(), 'waves');
    await solver.selectOption('pendulum');
    await arrangement.selectOption('mirrors');
    const gravity = page.getByLabel('Gravity multiplier', { exact: true });
    await gravity.press('End');
    assert.equal(await gravity.inputValue(), '2.5');
    assert.equal(await page.getByLabel('Neighbor radius', { exact: true }).isVisible(), false);
    await page.getByLabel('Initial seed').fill('12345');
    await page.getByLabel('Initial seed').press('Tab');
    await w('name').fill('Two mirrored clocks');
    await w('name').press('Tab');
    const [file] = await Promise.all([page.waitForEvent('download'), w('export').click()]);
    const bytes = await fs.readFile(await file.path()),
      doc = JSON.parse(bytes);
    assert.equal(doc.name, 'Two mirrored clocks');
    const s = doc.model.layers[0].settings;
    assert.equal(s.gravity, 2.5);
    assert.deepEqual([s.solver, s.layout, s.seed], ['pendulum', 'mirrors', 12345]);
    await solver.selectOption('cells');
    await w('file').setInputFiles({
      name: 'clock.prismart.json',
      mimeType: 'application/json',
      buffer: bytes,
    });
    await page.waitForFunction(
      () => document.querySelector('[data-param="solver"]')?.value === 'pendulum',
    );
    assert.equal(await arrangement.inputValue(), 'mirrors');
    assert.equal(await page.getByLabel('Initial seed').inputValue(), '12345');
    await w('take').click();
    await waitText('#scene-name', 'Two mirrored clocks');
    await page.locator('[data-page="cues"]').click();
    await page.getByLabel('Open an example show').selectOption('kinetic-score');
    await page.waitForFunction(() => document.querySelector('#show-name').value === 'Kinetic Score');
    assert.equal(await page.locator('#cue-list .cue-row').count(), 6);
    await waitText('#scene-name', 'Breakwater Choir');
    await page.goto(new URL('manual.html#kinetic-studies', base).href);
    await page.getByRole('heading', { name: 'Kinetic Studies', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'Rendered 24 distinct animated designs. Minimum pixels changed:',
      Math.min(...results.map((r) => r.moving)),
      'of 20,736. Four solvers reproduced a seed and changed with another. Library, workshop, cue, export, import, take and manual passed.',
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
