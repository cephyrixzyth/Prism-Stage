// Start the local studio first. Headless Chromium skips the back-forward cache, so this
// dispatches the persisted pagehide/pageshow pair a cached receiver would see.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
async function test() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PRISM_CHROME || undefined,
  });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(new URL('receiver.html', origin).href);
    const r = await p.evaluate(async () => {
      let frames = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (f) => {
        frames++;
        return raf(f);
      };
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await wait(200);
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      await wait(50);
      const hidden = frames;
      await wait(200);
      const whileHidden = frames - hidden;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const shown = frames;
      await wait(300);
      return {
        whileHidden,
        resumed: frames - shown,
        status: document.getElementById('state').textContent,
      };
    });
    assert.deepEqual(errors, []);
    assert.equal(r.whileHidden, 0, 'the draw loop pauses while the page is cached');
    assert.ok(r.resumed > 3, 'the draw loop resumes after a back-forward cache restore');
    assert.match(r.status, /fresh offer/);
    console.log('Receiver lifecycle smoke test passed. The draw loop pauses and resumes with the back-forward cache.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
