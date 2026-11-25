const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url + '#cues');
    await page.locator('.cue-row').first().waitFor();
    const click = (id) => page.locator('#' + id).click();
    const active = () => page.locator('.cue-row.active > span').first().innerText();
    const status = () => page.locator('#cue-status').innerText();
    const show = () => page.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.show.v1')));
    await page.locator('#cue-order').selectOption('shuffle');
    await click('sequence');
    await click('cue-hold');
    const first = await active();
    const remaining = await status();
    assert.match(remaining, /held/);
    const clock = await page.locator('#clock').innerText();
    await page.waitForFunction((v) => document.querySelector('#clock').textContent !== v, clock);
    assert.equal(await status(), remaining);
    await click('cue-cut');
    const second = await active();
    assert.notEqual(first, second);
    await click('cue-next');
    const third = await active();
    assert.equal(new Set([first, second, third]).size, 3);
    await click('cue-back');
    assert.equal(await active(), second);
    await click('cue-next');
    assert.equal(await active(), third);
    await click('cue-hold');
    assert.doesNotMatch(await status(), /held/);
    await click('sequence');
    await page.locator('[data-page="stage"]').click();
    await click('play');
    await page.locator('[data-scene="orbital-loom"]').click();
    await page.locator('#param-hue').fill('37');
    await page.locator('[data-page="cues"]').click();
    await page.getByLabel('Cue 1 look name', { exact: true }).fill('Encore');
    await page
      .getByRole('button', { name: 'Capture current live look into cue 1', exact: true })
      .click();
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('prism-stage.show.v1'))?.cues[0].controls.hue === 0.37,
    );
    const stored = await show();
    assert.equal(stored.cues[0].scene, 'orbital-loom');
    assert.equal(stored.cues[0].label, 'Encore');
    assert.equal(stored.cues[0].seconds, 20);
    assert.equal(stored.fade, 1.5);
    assert.equal(stored.cueOrder, 'shuffle');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#cue-order').value === 'shuffle');
    assert.equal(await page.getByLabel('Cue 1 look name', { exact: true }).inputValue(), 'Encore');
    assert.match(await page.locator('.cue-name small').first().innerText(), /Orbital Loom .*Hue 133°/);
    await page.setViewportSize({ width: 390, height: 700 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false, 'cue controls should fit a 390-pixel viewport');
    const result = await page.evaluate(async (raw) => {
      const { readShow, imported, DEFAULTS } = await import('./project.js');
      const { makeDeck } = await import('./deck.js');
      const legacy = { ...raw };
      delete legacy.cueOrder;
      const old = await readShow(JSON.stringify(legacy));
      let rejected = false;
      try {
        await readShow(JSON.stringify({ ...raw, cueOrder: 'unknown' }));
      } catch {
        rejected = true;
      }
      const asset = await imported({
        kind: 'flame',
        id: 'user-interop',
        name: 'Ember Arc',
        source: await (await fetch('examples/ember-arc.flame')).text(),
      });
      const deck = makeDeck(asset, [400, 240], DEFAULTS);
      for (let i = 0; i < 24; i++) deck.render(i / 30, { level: 0, bass: 0, mid: 0, treble: 0 });
      const { data } = deck.canvas.getContext('2d').getImageData(0, 0, 400, 240);
      const colors = new Set();
      for (let i = 0; i < data.length; i += 4)
        colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      deck.dispose();
      return { legacyOrder: old.cueOrder, rejected, colors: colors.size };
    }, stored);
    assert.equal(result.legacyOrder, 'ordered');
    assert.ok(result.rejected);
    assert.ok(result.colors > 100, 'Ember Arc should render visible color in the standard import deck');
    await page.locator('#show-file').setInputFiles(path.join(__dirname, '../examples/lantern-rehearsal.prism.json'));
    await page.waitForFunction(() => document.querySelector('#show-name').value === 'Lantern Rehearsal');
    assert.equal(await page.locator('.cue-row').count(), 4);
    await click('sequence');
    await click('cue-hold');
    const frame = () => {
      const sample = document.createElement('canvas');
      sample.width = 64;
      sample.height = 36;
      sample.getContext('2d').drawImage(document.querySelector('#program'), 0, 0, 64, 36);
      return sample.toDataURL();
    };
    const heldFrame = await page.evaluate(frame);
    await page.waitForTimeout(600);
    assert.notEqual(await page.evaluate(frame), heldFrame, 'live pixels should move during a cue hold');
    await click('cue-cut');
    assert.equal(await page.locator('#param-hue').inputValue(), '39');
    await click('cue-cut');
    assert.equal(await page.locator('#scene-name').innerText(), 'Feedback Lantern');
    await click('cue-cut');
    assert.equal(await active(), '04');
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        shuffleSequence: [first, second, third],
        heldProgramClockAdvanced: true,
        capturedHue: stored.cues[0].controls.hue,
        ...result,
      }),
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
