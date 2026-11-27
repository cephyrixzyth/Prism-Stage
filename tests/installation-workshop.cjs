const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(new URL('#workshop', url).href);
    async function ready() {
      await page.waitForFunction(
        () => document.querySelector('[data-w=state]')?.textContent === 'Preview ready',
      );
    }
    await ready();
    for (const [id, name] of [
      ['gilded-current', 'Gilded Current'],
      ['glass-observatory', 'Glass Observatory'],
      ['afterimage-relay', 'Afterimage Relay'],
    ]) {
      await page.selectOption('[data-w=example]', id);
      await page.waitForFunction((n) => document.querySelector('[data-w=name]').value === n, name);
      await ready();
      assert.equal(await page.locator('.ws-layer-name').count(), 2);
    }
    for (const [id, name] of [
      ['folded-lantern', 'Folded Lantern'],
      ['tidal-helix', 'Tidal Helix'],
      ['beacon-bloom', 'Beacon Bloom'],
      ['copper-weave', 'Copper weave'],
    ]) {
      await page.selectOption('[data-w=example]', id);
      await page.waitForFunction((n) => document.querySelector('[data-w=name]').value === n, name);
      await ready();
      assert.equal(await page.locator('.ws-layer-name').count(), 1);
    }
    const source = await fs.readFile(path.join(__dirname, '../examples/twin-arch.prism.json'));
    await page
      .locator('#show-file')
      .setInputFiles({ name: 'Twin Arch.prism.json', mimeType: 'application/json', buffer: source });
    await page.waitForFunction(() => document.querySelector('#show-name').value === 'Twin Arch');
    assert.equal(await page.locator('#cue-list .cue-row').count(), 3);
    await page.waitForFunction(() => {
      const c = document.querySelector('[data-w=canvas]');
      return c.width === 640 && c.height === 180;
    });
    await page.click('[data-tab=surface]');
    await page.getByLabel('Composition aspect').selectOption('9:16');
    await ready();
    await page.waitForFunction(() => {
      const c = document.querySelector('[data-w=canvas]');
      return c.width === 360 && c.height === 640;
    });
    const margins = await page.evaluate(async () => {
      const { newArt, newLayer, createArtworkPlayer, prepareArtwork } = await import('./artwork.js'),
        { DEFAULTS } = await import('./project.js');
      const l = await newLayer('rings');
      l.enabled = false;
      const model = { ...newArt(), layers: [l], aspect: '9:16', background: '#ff5500' };
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const p = createArtworkPlayer(c, await prepareArtwork(model));
      try {
        p.renderAt(0, DEFAULTS, {});
        const ctx = c.getContext('2d');
        return [5, 80, 155].map((x) => [...ctx.getImageData(x, 45, 1, 1).data].slice(0, 3));
      } finally {
        p.dispose();
      }
    });
    assert.deepEqual(margins, [
      [0, 0, 0],
      [255, 85, 0],
      [0, 0, 0],
    ]);
    await page.locator('a[data-page=stage]').click();
    await page.locator('a[data-page=workshop]').click();
    await ready();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.setViewportSize({ width: 1200, height: 850 });
    await page.locator('[data-page="cues"]').click();
    await page.getByLabel('Open an example show').selectOption('five-windows');
    await page.waitForFunction(() => document.querySelector('#show-name').value === 'Five Windows');
    assert.equal(await page.locator('#cue-clock-origin').inputValue(), '01:00:00:00');
    assert.equal(await page.locator('#cue-list .cue-row').count(), 5);
    await page.locator('#fade').selectOption('0');
    const addresses = await page
      .locator('#cue-list button[title^="Run from "]')
      .evaluateAll((nodes) => nodes.map((n) => n.title.slice(9)));
    assert.equal(addresses.length, 5);
    const frames = new Set();
    for (const title of addresses) {
      await page.getByRole('button', { name: 'Run from ' + title, exact: true }).click();
      await page.waitForFunction(
        (value) => document.querySelector('#scene-name').textContent === value,
        title,
      );
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      frames.add(
        await page.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = 64;
          c.height = 36;
          c.getContext('2d').drawImage(document.querySelector('#program'), 0, 0, 64, 36);
          return c.toDataURL();
        }),
      );
    }
    assert.equal(frames.size, 5);
    await page.locator('[data-page="mapping"]').click();
    assert.equal(await page.locator('[data-role="routing-rows"] tr').count(), 5);
    await page.goto(new URL('manual.html', url).href);
    await page.getByRole('heading', { name: 'Scene workshop', exact: true }).waitFor();
    for (const link of await page.locator('nav a').all()) {
      await link.click();
      const expected = await link.getAttribute('href');
      await page.waitForFunction(
        (id) =>
          document.querySelector('nav [aria-current=page]')?.hash === id &&
          document.title === document.querySelector('article h1')?.textContent + ' · Prism Stage',
        expected,
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      'Seven example compositions, three-cue panorama, five distinct live cues on a custom five-output wall, live aspect changes, letterbox pixels, mobile workshop and artist manual passed.',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
