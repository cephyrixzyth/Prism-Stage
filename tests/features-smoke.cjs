// Competitor-review features: cue timing, scene marks, master effects, text
// overlay, HUD, settings sections. Start `python3 launch.py --no-browser` first.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
  });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept('Opener'));
    await p.goto(url + '#stage');
    await p.waitForSelector('.sm-bar');

    // Audio: tab or system audio is offered.
    assert.ok(await p.$('#audio-source option[value="system"]'), 'system audio option');

    // Scene marks: rating, playlist and a hotkey that takes the scene.
    const first = await p.textContent('#scene-name');
    await p.click('.sm-star >> nth=4');
    await p.selectOption('.sm-playlist', '__new');
    await p.click('.sm-list-toggle');
    await p.click('.sm-hotkey');
    await p.keyboard.press('KeyQ');
    const marks = await p.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.scene-marks.v1')));
    const id = Object.keys(marks.scenes)[0];
    assert.equal(marks.scenes[id].rating, 5);
    assert.equal(marks.scenes[id].hotkey, 'KeyQ');
    assert.deepEqual(marks.playlists.Opener, [id]);
    assert.ok((await p.textContent('.sm-badge')).includes('★★★★★'), 'gallery badge');
    await p.selectOption('#scene-marks-filter', 'top');
    assert.equal(await p.locator('#gallery .scene-card').count(), 1, 'filter to 5-star scenes');
    await p.selectOption('#scene-marks-filter', '');
    await p.click('#gallery .scene-card >> nth=3');
    assert.notEqual(await p.textContent('#scene-name'), first);
    await p.click('body', { position: { x: 600, y: 20 } });
    await p.keyboard.press('KeyQ');
    await p.waitForTimeout(200);
    assert.equal(await p.textContent('#scene-name'), first, 'hotkey takes the scene');

    // Variations grid renders eight previews.
    await p.click('.sm-variations');
    await p.waitForFunction(() => document.querySelectorAll('.sm-variant canvas').length === 8);
    await p.waitForTimeout(500);
    const painted = await p.evaluate(() => {
      const c = document.querySelector('.sm-variant canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
      return s;
    });
    assert.ok(painted > 0, 'variation painted');
    await p.click('.sm-dialog button:has-text("Close")');

    // Cue options: transition, own fade, manual advance and notes persist in the show.
    await p.goto(url + '#cues');
    await p.click('.cue-opts-toggle >> nth=0');
    const opts = p.locator('.cue-opts >> nth=0');
    await opts.locator('input[type=number] >> nth=0').fill('0.8');
    await opts.locator('input[type=number] >> nth=0').dispatchEvent('change');
    await opts.locator('select >> nth=1').selectOption('wipe-left');
    await opts.locator('select >> nth=2').selectOption('manual');
    await opts.locator('textarea').fill('Wait for the drop');
    await opts.locator('textarea').dispatchEvent('change');
    await p.waitForTimeout(700);
    const cue = await p.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.show.v1')).cues[0]);
    assert.equal(cue.fade, 0.8);
    assert.equal(cue.transition, 'wipe-left');
    assert.equal(cue.advance, 'manual');
    assert.equal(cue.notes, 'Wait for the drop');
    await p.click('.cue-row >> nth=0 >> button[aria-label^="Run from"]');
    await p.waitForTimeout(300);
    assert.equal(await p.textContent('#cue-note'), 'Wait for the drop');
    assert.match(await p.textContent('#cue-status'), /waiting for Go/);

    // A Go can wait, while Cut next should cancel that wait and take immediately.
    const nextCue = p.locator('.cue-row').nth(1);
    await nextCue.locator('.cue-opts-toggle').click();
    const preWait = nextCue.getByLabel('Pre-wait', { exact: false });
    await preWait.fill('10');
    await preWait.dispatchEvent('change');
    await p.goto(url + '#settings');
    await p.selectOption('#setting-cues-quantize', 'bar');
    await p.goto(url + '#cues');
    await p.click('#cue-next');
    assert.match(await p.textContent('#cue-status'), /Cue 2 in/);
    await p.click('#cue-cut');
    assert.match(await p.textContent('#cue-status'), /^Cue 2 of/);
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('prism-stage.show.v1'))?.cues[1]?.preWait === 10);
    await p.reload();
    await p.locator('.cue-opts-toggle.set').first().waitFor();

    // Master effects and text overlay paint without errors; Shift+X clears effects.
    await p.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('prism-stage.settings.v1') || '{}');
      Object.assign(s, { 'fx.kaleido': 6, 'fx.split': 0.3, 'fx.trails': 0.5, 'fx.crt': 1, 'ui.hud': true });
      localStorage.setItem('prism-stage.settings.v1', JSON.stringify(s));
    });
    await p.goto(url + '#stage');
    await p.reload();
    await p.waitForSelector('.perf-hud:not([hidden])');
    // The CRT tube curve leaves the program's corners black and its centre lit.
    await p.waitForFunction(() => {
      const c = document.getElementById('program');
      const ctx = c.getContext('2d');
      const corner = ctx.getImageData(1, 1, 1, 1).data,
        mid = ctx.getImageData(c.width >> 1, c.height >> 1, 8, 8).data;
      let lit = 0;
      for (let i = 0; i < mid.length; i += 4) lit = Math.max(lit, mid[i] + mid[i + 1] + mid[i + 2]);
      return corner[0] + corner[1] + corner[2] === 0 && lit > 30;
    }, null, { timeout: 10000 });
    await p.click('.text-overlay summary');
    await p.fill('.to-lyrics textarea', 'First line\nSecond line');
    await p.click('#text-next');
    assert.match(await p.textContent('.to-status'), /line 1 of 2/);
    await p.click('#text-next');
    assert.match(await p.textContent('.to-status'), /line 2 of 2/);
    await p.waitForTimeout(800);
    assert.match(await p.textContent('.perf-hud pre'), /fps/);
    await p.click('body', { position: { x: 600, y: 20 } });
    await p.keyboard.press('Shift+KeyX');
    await p.keyboard.press('KeyH');
    await p.waitForTimeout(500);
    const fx = await p.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.settings.v1')));
    assert.equal(fx['fx.kaleido'], 0);
    assert.equal(fx['fx.crt'], 0);
    assert.match(await p.textContent('.to-status'), /Hidden/);

    // Settings page renders the new sections.
    await p.goto(url + '#settings');
    for (const title of ['Master effects', 'Text and lyrics overlay', 'Audio analysis', 'Cues', 'Gamepad'])
      assert.ok(await p.locator('#settings-page h2, #settings-page h3', { hasText: title }).count(), title);

    // A selected external clock suspends audio detection until Tap is active again.
    await p.locator('#setting-tempo-detect').check();
    await p.selectOption('#setting-tempo-source', 'link');
    await p.goto(url + '#stage');
    assert.equal(await p.locator('#tempo-detect').isDisabled(), true);
    assert.equal(await p.locator('#tempo-detect').getAttribute('aria-pressed'), 'false');
    await p.goto(url + '#settings');
    await p.selectOption('#setting-tempo-source', 'tap');
    await p.goto(url + '#stage');
    assert.equal(await p.locator('#tempo-detect').isDisabled(), false);
    assert.equal(await p.locator('#tempo-detect').getAttribute('aria-pressed'), 'true');

    // LTC follow row is in the show clock.
    await p.goto(url + '#cues');
    assert.ok(await p.$('.ltc-row input[type=checkbox]'), 'LTC row');
    assert.deepEqual(errors, []);
    console.log('features smoke passed');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
