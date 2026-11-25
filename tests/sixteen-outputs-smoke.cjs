// A real stage and 16 browser output windows verify the route assigned to each tile.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME,
    args: [
      '--disable-accelerated-2d-canvas',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 840 } });
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
    await page.goto(base);
    await page.locator('#play[aria-label="Pause animation"]').click();
    await page.locator('[data-page=mapping]').click();
    const role = (name) => page.locator('[data-role="' + name + '"]'),
      action = (name) => page.locator('[data-act="' + name + '"]');
    await role('layout').selectOption('sixteen');
    await role('overlap').fill('0');
    await action('layout').click();
    const rows = role('routing-rows').locator('tr');
    assert.equal(await rows.count(), 16);
    const outputs = [];
    for (let i = 0; i < 16; i++) {
      await role('output').selectOption(String(i));
      const [popup] = await Promise.all([page.waitForEvent('popup'), action('open').click()]);
      popup.on('pageerror', (e) => issues.push(e.message));
      await popup.setViewportSize({ width: 256, height: 144 });
      await popup.locator('#mapped-frame').waitFor({ state: 'attached' });
      outputs.push(popup);
    }
    async function paintAndCheck(phase) {
      const colors = await page.evaluate((phase) => {
        const cv = document.querySelector('#program'),
          ctx = cv.getContext('2d'),
          rgb = [];
        for (let i = 0; i < 16; i++) {
          const color = [
            (24 + 47 * i + phase * 100) % 256,
            (38 + 64 * Math.floor(i / 4) + phase * 40) % 256,
            (60 + 42 * (i % 4) + phase * 90) % 256,
          ];
          rgb.push(color);
          ctx.fillStyle = 'rgb(' + color.join(',') + ')';
          ctx.fillRect(
            ((i % 4) * cv.width) / 4,
            (Math.floor(i / 4) * cv.height) / 4,
            cv.width / 4,
            cv.height / 4,
          );
        }
        return rgb;
      }, phase);
      await Promise.all(
        outputs.map((popup, i) =>
          popup.waitForFunction(
            (expected) => {
              const c = document.querySelector('#mapped-frame');
              if (!c?.width || !c.height) return false;
              const ctx = c.getContext('2d');
              return [
                [0.15, 0.2],
                [0.5, 0.5],
                [0.85, 0.8],
              ].every(([x, y]) => {
                const pixel = ctx.getImageData(
                  Math.floor(x * c.width),
                  Math.floor(y * c.height),
                  1,
                  1,
                ).data;
                return expected.every((v, k) => Math.abs(pixel[k] - v) <= 3);
              });
            },
            colors[i],
            { timeout: 20000 },
          ),
        ),
      );
      return colors;
    }
    await paintAndCheck(0);
    await paintAndCheck(1);
    assert.deepEqual(await rows.locator('td:last-child').allTextContents(), Array(16).fill('Open'));
    assert.equal(outputs.filter((p) => !p.isClosed()).length, 16);
    await role('layout').selectOption('solo');
    await action('layout').click();
    await page.waitForFunction(
      () => document.querySelector('[data-role="routing-rows"]').children.length === 1,
    );
    await Promise.all(
      outputs.slice(1).map(async (p) => {
        if (!p.isClosed()) await p.waitForEvent('close', { timeout: 10000 });
      }),
    );
    assert(!outputs[0].isClosed());
    await outputs[0].close();
    assert.deepEqual(issues, []);
    console.log(
      '16 windows displayed two successive independent 4 × 4 master patterns; 96 sampled colors matched. Applying a solo layout closed the 15 surplus windows.',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
