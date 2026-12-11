// Start the local studio first. Projection mapping changes can be undone and redone
// with the buttons and with Ctrl+Z / Ctrl+Shift+Z on the Projection page.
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
    await p.locator('[data-page=mapping]').click();
    const role = (name) => p.locator('[data-role="' + name + '"]');
    const outputs = () => role('output').locator('option').count();
    const start = await outputs();
    await role('layout').selectOption(start === 2 ? 'solo' : 'pair');
    await p.locator('[data-act="layout"]').click();
    const changed = await outputs();
    assert.notEqual(changed, start);
    assert.equal(await p.isDisabled('#mapping-undo'), false);

    await p.click('#mapping-undo');
    assert.equal(await outputs(), start, 'undo restores the output layout');
    await p.click('#mapping-redo');
    assert.equal(await outputs(), changed);
    await p.locator('body').click({ position: { x: 5, y: 5 } });
    await p.keyboard.press('Control+KeyZ');
    assert.equal(await outputs(), start, 'Ctrl+Z undoes on the Projection page');
    await p.keyboard.press('Control+Shift+KeyZ');
    assert.equal(await outputs(), changed);
    await p.keyboard.press('Control+KeyZ');
    assert.deepEqual(errors, []);
    console.log('Mapping undo smoke test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
