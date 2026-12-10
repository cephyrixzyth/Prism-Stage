// Start the local studio first. A paused program renders only when asked, so media that
// finishes loading or seeking after that render must ask for one more frame.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
async function test() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PRISM_CHROME || undefined,
  });
  const fixture = await fs.readFile(path.join(__dirname, 'fixtures', 'media-rgb.webm'));
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(new URL('output.html', origin).href);
    const result = await p.evaluate(async (data) => {
      const [{ mediaLab: lab }, assets, frames] = await Promise.all([
        import('./media-lab.js'),
        import('./media-assets.js'),
        import('./frame-request.js'),
      ]);
      let requests = 0,
        wake = null;
      frames.onFrameRequest(() => {
        requests++;
        wake?.();
      });
      const nextRequest = (ms = 4000) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('No frame request')), ms);
          wake = () => {
            clearTimeout(timer);
            wake = null;
            resolve();
          };
        });
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d', { willReadFrequently: true }),
        center = () => [...ctx.getImageData(32, 32, 1, 1).data];
      const file = new File([Uint8Array.from(data)], 'rgb.webm', { type: 'video/webm' });
      const clip = await assets.storeClip(file),
        settings = { ...lab.defaults(), clip, source: 'video', zoom: 1, fit: 'stretch' };
      // No prepared clip is handed over, so the player loads it after this first render.
      const loaded = nextRequest();
      const player = lab.createPlayer(canvas, settings);
      player.render(1.9);
      const beforeLoad = center();
      await loaded;
      // The paused loop answers the request: this render starts the seek to 1.9 s (blue).
      const seeked = nextRequest();
      player.render(1.9);
      await seeked;
      player.render(1.9);
      let afterSeek = center();
      // The output page can ask for frames of its own while it starts, so the request above
      // may come before the seek lands. The player must still ask again once it does.
      for (let i = 0; i < 4 && !(afterSeek[2] > 180); i++) {
        await nextRequest();
        player.render(1.9);
        afterSeek = center();
      }
      // Rendering the same paused time again must settle, not seek and request forever.
      const settled = requests;
      player.render(1.9);
      await new Promise((r) => setTimeout(r, 300));
      const extra = requests - settled;
      player.dispose();
      return { beforeLoad, afterSeek, extra };
    }, [...fixture]);
    assert.deepEqual(errors, []);
    assert.ok(result.beforeLoad[3] < 10, 'nothing is drawn before the clip loads');
    const [r, g, b] = result.afterSeek;
    assert.ok(b > 180 && r < 80 && g < 80, 'paused redraw shows the sought blue frame: ' + result.afterSeek);
    assert.equal(result.extra, 0, 'a settled paused frame stops requesting redraws');
    console.log('Paused redraw smoke test passed. Load and seek completion request a fresh paused frame.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
