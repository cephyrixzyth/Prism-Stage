// Start the local studio first. Cue list edits can be undone and redone with the
// buttons and with Ctrl+Z / Ctrl+Shift+Z, including bringing back a removed cue.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const { waitForStudio } = require('./readiness.cjs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PRISM_CHROME || undefined });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url);
    await waitForStudio(p);
    await p.goto(url + '#cues');
    await p.waitForSelector('#cues-page:not([hidden])');
    const count = () => p.locator('#cue-list .cue-row').count();
    const start = await count();

    await p.click('#add-cue');
    await p.click('#add-cue');
    assert.equal(await count(), start + 2);
    assert.equal(await p.isDisabled('#cue-undo'), false);

    // Rename the last cue, then remove it.
    const last = p.locator('#cue-list .cue-label').last();
    await last.fill('Encore');
    await last.press('Enter');
    await p.locator('#cue-list .cue-row').last().locator('button[aria-label^="Remove"], button[title^="Remove"]').click();
    assert.equal(await count(), start + 1);

    await p.click('#cue-undo');
    assert.equal(await count(), start + 2, 'undo brings the removed cue back');
    assert.equal(await p.locator('#cue-list .cue-label').last().inputValue(), 'Encore');
    await p.locator('body').click({ position: { x: 5, y: 5 } });
    await p.keyboard.press('Control+KeyZ');
    assert.equal(await p.locator('#cue-list .cue-label').last().inputValue(), '', 'Ctrl+Z undoes the rename');
    await p.keyboard.press('Control+Shift+KeyZ');
    assert.equal(await p.locator('#cue-list .cue-label').last().inputValue(), 'Encore');
    await p.click('#cue-redo');
    assert.equal(await count(), start + 1, 'redo removes it again');
    assert.equal(await p.isDisabled('#cue-redo'), true);

    // Typing in a cue name keeps the browser's own undo.
    const label = p.locator('#cue-list .cue-label').first();
    await label.fill('Typed');
    await label.press('Control+KeyZ');
    assert.equal(await count(), start + 1);
    assert.deepEqual(errors, []);
    console.log('Cue undo smoke test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
