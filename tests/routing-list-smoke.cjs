// Exercise the live studio and a real popup. No attached projector is required.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--disable-accelerated-2d-canvas', '--disable-background-timer-throttling'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 840 } });
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const role = (name) => page.locator('[data-role="' + name + '"]');
    const action = (name) => page.locator('[data-act="' + name + '"]');
    const extra = (name) => page.locator('[data-extra="' + name + '"]');
    const route = (index) => role('routing-rows').locator('tr').nth(index);
    const expectCell = async (index, column, expected) => {
      const cell = route(index).locator('th,td').nth(column);
      await page.waitForFunction(
        ({ index, column, expected }) => {
          const value =
            document.querySelector('[data-role=routing-rows]')?.rows[index]?.cells[column]?.textContent;
          return value?.includes(expected);
        },
        { index, column, expected },
      );
      assert.ok((await cell.textContent()).includes(expected));
    };
    await page.goto(process.env.PRISM_URL || 'http://127.0.0.1:4863/', {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('[data-page=stage]').click();
    if ((await page.locator('#play').getAttribute('aria-label')) === 'Pause animation')
      await page.locator('#play').click();
    await page.locator('[data-page=mapping]').click();
    await expectCell(0, 1, '1280 × 720 px');
    await expectCell(0, 3, 'Closed');
    assert.equal(await role('routing-master').textContent(), 'Master 1280 × 720');

    await role('layout').selectOption('wall');
    await role('overlap').fill('0');
    await action('layout').click();
    assert.equal(await role('routing-rows').locator('tr').count(), 4);
    await expectCell(3, 0, 'Output 04');
    await expectCell(3, 1, '640 × 360 pxat 640, 360 px');
    await role('output').selectOption('3');
    assert.equal(await route(3).getAttribute('aria-current'), 'true');
    await page.locator('[data-crop="2"]').fill('25');
    await page.locator('[data-crop="2"]').press('Tab');
    await expectCell(3, 1, '320 × 360 pxat 640, 360 px');
    await extra('tool').selectOption('mesh');
    await extra('use-mesh').check();
    await extra('tool').selectOption('mask');
    await extra('new-mask').click();
    await expectCell(3, 2, '3 × 3 mesh · 1 mask');
    await extra('type').selectOption('include');
    await extra('tool').selectOption('mesh');
    await extra('mesh-columns').selectOption('5');
    await extra('resize-mesh').click();
    await expectCell(3, 2, '5 × 3 mesh · 1 mask');
    await extra('pattern').selectOption('bars');
    await role('grid').check();
    await expectCell(0, 2, 'Four corners');

    const [popup] = await Promise.all([page.waitForEvent('popup'), action('open').click()]);
    await expectCell(3, 3, 'Open');
    await expectCell(0, 3, 'Closed');
    const expectBand = async (magenta) => {
      await popup.waitForFunction((wantMagenta) => {
        const c = document.querySelector('#mapped-frame');
        if (!c?.width) return false;
        const rgb = c.getContext('2d').getImageData(c.width * 0.58, c.height * 0.5, 1, 1).data;
        return rgb[0] > 225 && rgb[1] < 25 && (wantMagenta ? rgb[2] > 225 : rgb[2] < 25);
      }, magenta);
    };
    await expectBand(false);
    await extra('point').selectOption('7');
    await extra('x').fill('67');
    await extra('x').press('Tab');
    await expectBand(true);
    await extra('use-mesh').uncheck();
    await expectCell(3, 2, 'Four corners · 1 mask');
    await expectBand(false);
    await extra('use-mesh').check();
    await expectCell(3, 2, '5 × 3 mesh · 1 mask');
    await expectBand(true);
    await popup.close();
    await expectCell(3, 3, 'Closed');

    await page.locator('[data-page=stage]').click();
    await page.locator('#resolution').selectOption('full');
    await page.locator('[data-page=mapping]').click();
    await expectCell(3, 1, '480 × 540 pxat 960, 540 px');
    assert.equal(await role('routing-master').textContent(), 'Master 1920 × 1080');

    await role('layout').selectOption('solo');
    await action('layout').click();
    assert.equal(await role('routing-rows').locator('tr').count(), 1);
    await expectCell(0, 1, '1920 × 1080 pxat 0, 0 px');
    await page.setViewportSize({ width: 390, height: 720 });
    const fits = await role('routing-rows').evaluate((rows) => {
      const panel = rows.closest('.mp-routing');
      return panel.getBoundingClientRect().right <= document.documentElement.clientWidth + 1;
    });
    assert.ok(fits, 'narrow route table must stay inside the viewport');
    assert.deepEqual(errors, []);
    console.log(
      'Verified source crop, 5 × 3 popup pixel displacement, calibration bypass, local window, master resize, layout replacement and narrow viewport.',
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
