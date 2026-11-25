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
      '--disable-renderer-backgrounding',
    ],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1380, height: 900 } });
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(45000);
    page.on('pageerror', (e) => errors.push(e.message));
    const b = (k) => page.locator('[data-b="' + k + '"]'),
      w = (k) => page.locator('[data-w="' + k + '"]');
    const nav = (k) => page.locator('[data-page="' + k + '"]').click();
    const textIs = (selector, s) =>
      page.waitForFunction(
        ([selector, s]) => document.querySelector(selector)?.textContent === s,
        [selector, s],
        { timeout: 45000 },
      );
    async function ready() {
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-b="status"]')?.textContent;
          return status === 'Audition ready' || status?.startsWith('Cannot audition.');
        },
        null,
        { timeout: 60000, polling: 100 },
      );
      assert.equal(await b('status').textContent(), 'Audition ready');
    }
    const scene = () => page.locator('#scene-name').textContent();
    async function getDownload(action) {
      const [file] = await Promise.all([page.waitForEvent('download'), action()]);
      return { name: file.suggestedFilename(), contents: await fs.readFile(await file.path()) };
    }
    await page.goto(new URL('#presets', base).href);
    await ready();
    const original = await scene();
    assert(!(await b('refine').isVisible()));
    assert(!(await b('expand').isVisible()));
    assert.equal(await b('count').innerText(), '3,096 presets');
    assert.equal(await page.locator('.pb-card').count(), 24);
    await b('next').click();
    assert.equal(await b('page').innerText(), 'Page 2 of 129');
    await b('prev').click();
    await b('random').click();
    await ready();
    assert.equal(await scene(), original);
    await b('section').selectOption('projection');
    await b('bank').selectOption('lantern-frontage');
    await b('palette').selectOption('fjord');
    await b('motion').selectOption('Orbit');
    assert.equal(await b('count').innerText(), '4 presets');
    await page.locator('.pb-card').last().click();
    await ready();
    const id = await page.locator('.pb-card[aria-pressed="true"]').getAttribute('data-preset');
    const name = await b('title').innerText();
    const artwork = await getDownload(() => b('save').click());
    const art = JSON.parse(artwork.contents);
    assert.equal(art.format, 'prism-artwork');
    assert.equal(art.name, name);
    assert.equal(art.model.layers.length, 2);
    await b('star').click();
    await b('favorites').click();
    assert.equal(await b('count').innerText(), '1 favorite');
    await b('search').fill('nothing matches this phrase');
    assert(await b('take').isDisabled());
    assert.equal(await b('title').innerText(), 'Choose a preset');
    await b('clear').click();
    await ready();
    await b('favorites').click();
    await ready();
    assert.equal(await b('title').innerText(), name);
    await b('cue').click();
    assert.equal(await scene(), original);
    await page.reload();
    await ready();
    await b('favorites').click();
    await ready();
    assert.equal(await b('title').innerText(), name);
    await nav('cues');
    await page.getByRole('button', { name: 'Run from ' + name, exact: true }).click();
    assert.equal(await scene(), name);
    await page.locator('#sequence').click();
    await nav('presets');
    await ready();
    await b('favorites').click();
    await b('section').selectOption('sound');
    await b('bank').selectOption('echo-forge');
    await ready();
    assert.match(await b('family').innerText(), /Echo Forge/);
    assert(
      await page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .some((r) => r.name.endsWith('/factory-milk-decks.json')),
      ),
    );
    await b('bank').selectOption('harmonic-loom');
    await ready();
    const audioName = await b('title').innerText();
    await b('take').click();
    await textIs('#scene-name', audioName);
    await nav('mapping');
    const [output] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('#open-output').click(),
    ]);
    await output.waitForFunction(
      () => {
        const source = document.querySelector('#mapped-frame');
        if (!source) return false;
        const sample = document.createElement('canvas');
        sample.width = 40;
        sample.height = 24;
        const g = sample.getContext('2d');
        g.drawImage(source, 0, 0, 40, 24);
        const px = g.getImageData(0, 0, 40, 24).data;
        return px.some((n, i) => i % 4 !== 3 && n > 65);
      },
      null,
      { timeout: 45000 },
    );
    await output.close();
    const showFile = await getDownload(() => page.locator('#save').click()),
      show = JSON.parse(showFile.contents);
    assert.ok(show.scene.startsWith('factory-v1-harmonic-loom-'));
    assert.equal(show.assets.length, 0);
    assert.equal(show.cues.at(-1).scene, id);
    assert.equal(show.cues.at(-1).seconds, 18);
    await nav('stage');
    await page.locator('[data-scene="orbital-loom"]').click();
    await page
      .locator('#show-file')
      .setInputFiles({ name: showFile.name, mimeType: 'application/json', buffer: showFile.contents });
    await textIs('#scene-name', audioName);
    await nav('presets');
    await ready();
    await b('section').selectOption('');
    await b('bank').selectOption('');
    await b('favorites').click();
    await ready();
    assert.equal(await b('title').innerText(), name);
    await b('edit').click();
    await page.waitForFunction((n) => document.querySelector('[data-w="name"]').value === n, name);
    await w('name').fill('Lantern dress rehearsal');
    await w('name').press('Tab');
    await w('save').click();
    assert.equal(await scene(), audioName);
    await w('file').setInputFiles({
      name: artwork.name,
      mimeType: 'application/json',
      buffer: artwork.contents,
    });
    await page.waitForFunction((n) => document.querySelector('[data-w="name"]').value === n, name);
    const stored = JSON.parse((await getDownload(() => page.locator('#save').click())).contents);
    assert.equal(stored.assets.length, 1);
    assert.equal(stored.assets[0].name, 'Lantern dress rehearsal');
    assert.match(stored.assets[0].id, /^user-/);
    await nav('presets');
    await ready();
    await page.setViewportSize({ width: 390, height: 690 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Preset library overflows mobile viewport',
    );
    await b('refine').click();
    assert(await b('bank').isVisible());
    await b('refine').click();
    await page.locator('.pb-card').first().click();
    assert(await b('canvas').isVisible());
    await b('expand').click();
    assert(!(await b('canvas').isVisible()));
    const pack = await getDownload(() => page.getByRole('link', { name: 'Download all' }).click());
    assert.equal(pack.name, 'factory-presets-v1.zip');
    assert.equal(pack.contents.readUInt32LE(), 0x04034b50);
    await nav('stage');
    await page
      .locator('#preset-file')
      .setInputFiles({ name: artwork.name, mimeType: 'application/json', buffer: artwork.contents });
    await textIs('#scene-name', name);
    for (const [file, layout, count] of [
      ['courtyard-at-dusk', 'solo', 4],
      ['signal-gallery', 'wall', 6],
      ['kinetic-score', 'wall', 6],
    ]) {
      const example = await page.evaluate(
        async ({ file }) => {
          const doc = await (await fetch('examples/' + file + '.prism.json')).text();
          const { readShow } = await import('./project.js');
          const parsed = await readShow(doc);
          return {
            layout: parsed.projection.layout,
            cues: parsed.cues.length,
            scenes: parsed.factoryScenes.size,
          };
        },
        { file },
      );
      assert.deepEqual(example, { layout, cues: count, scenes: count });
    }
    await page.goto(new URL('manual.html#projection-app-review', base).href);
    await page
      .getByRole('heading', { name: 'Choosing a projection and visual-performance workflow' })
      .waitFor();
    assert.equal(await page.locator('article table').count(), 2);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: browse, filter, favorites, audition, editable download, cue recall, live output pixels, show restore, workshop copy/import, complete pack, mobile layout and research manual.',
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
