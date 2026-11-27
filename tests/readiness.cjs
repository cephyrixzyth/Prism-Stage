// Shared readiness checks for the browser tests.
// A cold Windows load can take longer than Playwright's 30 s default before the
// first scene card exists, so wait on the studio's own ready marker instead.
const readyTimeout = Number(process.env.PRISM_READY_TIMEOUT) || 120000;

async function waitForStudio(page, timeout = readyTimeout) {
  const handle = await page.waitForFunction(
    () => {
      const state = document.documentElement.dataset.studio;
      return state === 'ready' || state === 'failed' ? state : null;
    },
    null,
    { timeout, polling: 100 },
  );
  if ((await handle.jsonValue()) === 'failed') {
    const notice = await page.evaluate(() => document.getElementById('notice')?.textContent || '');
    throw new Error('Studio startup failed: ' + notice);
  }
  await page.locator('.scene-card').first().waitFor({ timeout });
}

module.exports = { readyTimeout, waitForStudio };
