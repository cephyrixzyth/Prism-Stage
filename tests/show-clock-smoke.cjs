const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1340, height: 850 } });
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    await page.addInitScript(() => {
      const port = Object.assign(new EventTarget(), {
        type: 'input',
        id: 'test-mtc',
        name: 'Software timecode',
        state: 'connected',
        async open() {},
        async close() {},
      });
      const access = Object.assign(new EventTarget(), { inputs: new Map([[port.id, port]]) });
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
      window.sendQuarterFrames = (hour, second) => {
        const n = [0, 0, second & 15, second >> 4, 0, 0, hour & 15, 6 | (hour >> 4)];
        for (const [i, nibble] of n.entries()) {
          const e = new Event('midimessage');
          Object.defineProperty(e, 'data', { value: Uint8Array.of(0xf1, (i << 4) | nibble) });
          port.dispatchEvent(e);
        }
      };
    });
    const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
    await page.goto(base);
    // Freeze local playback so a slow test host can inspect the exact located countdown.
    await page.locator('#play[aria-label="Pause animation"]').click();
    await page.locator('[data-page="cues"]').click();
    const p = (id) => page.locator('#' + id);
    const text = (id, value) =>
      page.waitForFunction(
        ([id, value]) => document.querySelector('#' + id).textContent.includes(value),
        [id, value],
      );
    await page.locator('.cue-show-clock summary').click();
    await p('cue-position').fill('24.5');
    await p('cue-locate').click();
    await text('cue-status', 'Cue 2 of 3');
    await text('cue-status', '16 s remaining');
    await p('cue-position').fill('600');
    await p('cue-locate').click();
    await text('cue-clock-state', 'inside the cue list');
    await text('cue-status', 'Cue 2 of 3');
    await p('cue-clock-origin').fill('01:00:00:00');
    await p('cue-clock-origin').press('Tab');
    await page.locator('[data-page="stage"]').click();
    await page.locator('#performance-midi summary').click();
    await page.getByRole('button', { name: 'Connect MIDI', exact: true }).click();
    await page.getByLabel('MIDI input', { exact: true }).selectOption('test-mtc');
    await page.locator('[data-page="cues"]').click();
    await p('cue-chase').check();
    await page.evaluate(() => window.sendQuarterFrames(1, 45));
    await text('cue-clock-state', '01:00:45:02');
    await text('cue-status', 'Cue 3 of 3');
    await text('cue-status', '15 s remaining · timecode');
    await text('cue-clock-state', 'Timecode stopped');
    await page.waitForTimeout(1100);
    await text('cue-status', '15 s remaining · timecode');
    await page.evaluate(() => window.sendQuarterFrames(1, 3));
    await text('cue-status', 'Cue 1 of 3');
    await p('cue-cut').click();
    assert.equal(await p('cue-chase').isChecked(), false);
    await text('cue-status', 'Cue 2 of 3');
    const [saved] = await Promise.all([page.waitForEvent('download'), p('save').click()]);
    const bytes = await fs.readFile(await saved.path());
    assert.equal(JSON.parse(bytes).clockOrigin, '01:00:00:00');
    await p('cue-clock-origin').fill('00:00:00:00');
    await p('cue-clock-origin').press('Tab');
    await p('show-file').setInputFiles({
      name: 'clock.prism.json',
      mimeType: 'application/json',
      buffer: bytes,
    });
    await page.waitForFunction(
      () => document.querySelector('#cue-clock-origin').value === '01:00:00:00',
    );
    assert.equal(await p('cue-chase').isChecked(), false);
    assert.deepEqual(issues, []);
    console.log(
      'Manual locate, out-of-range protection, Web MIDI quarter-frame chase through the selected port, clock loss, reposition, manual takeover and saved show origin passed.',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
