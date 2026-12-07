const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const { waitForStudio } = require('./readiness.cjs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'light' });
    await page.goto(new URL('#stage', url).href);
    await waitForStudio(page);
    await page.getByRole('link', { name: 'Scene workshop', exact: true }).click();
    await page.getByRole('heading', { name: 'Scene workshop', exact: true }).waitFor();
    const withinViewport = async (control) => {
      const box = await control.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= 320, 'Control extends past the viewport');
    };
    await withinViewport(page.locator('#open-output'));
    await page.getByRole('link', { name: 'Projection', exact: true }).click();
    await withinViewport(page.locator('#open-output'));
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await withinViewport(page.getByRole('button', { name: 'Detect displays', exact: true }));
    const workspace = page.locator('#mobile-workspace');
    await workspace.waitFor();
    assert.equal(await workspace.textContent(), 'Settings');
    await withinViewport(page.getByRole('link', { name: 'Operator guide' }));
    await page.getByRole('link', { name: 'Prism Stage', exact: true }).click();
    await page.getByRole('heading', { name: 'Live stage', exact: true }).waitFor();
    let allowPresetModule;
    const presetModuleReady = new Promise((resolve) => {
      allowPresetModule = resolve;
    });
    await page.route('**/preset-browser.js', async (route) => {
      await presetModuleReady;
      await route.continue();
    });
    await page.getByRole('link', { name: 'Preset library', exact: true }).click();
    try {
      const loading = page.locator('#presets-page').getByRole('status');
      await loading.waitFor({ timeout: 5000 });
      assert.equal(await loading.textContent(), 'Loading preset library…');
    } finally {
      allowPresetModule();
    }
    await page.locator('.pb-card').first().waitFor();
    console.log('Compact layout, named home link, and preset library loading verified.');
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
