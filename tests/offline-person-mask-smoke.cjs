// Start the local studio first. The RGB fixture is generated video and the test
// worker returns deterministic masks without running inference on photographs.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const { waitForStudio } = require('./readiness.cjs');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const worker = `
  self.onmessage = ({ data: msg }) => {
    if (msg.type === 'load') {
      setTimeout(() => self.postMessage({ type: 'ready' }), 30);
      return;
    }
    const c = new OffscreenCanvas(1, 1);
    const ctx = c.getContext('2d');
    ctx.drawImage(msg.bitmap, 0, 0, 1, 1);
    msg.bitmap.close();
    const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
    self.postMessage({ type: 'mask', id: msg.id - 1, width: 2, height: 1, data: new Float32Array(2) });
    setTimeout(() => {
      if (blue > red && blue > green) {
        self.postMessage({ type: 'error', id: msg.id, message: 'synthetic inference failure' });
        return;
      }
      const data = Float32Array.from(red > green ? [1, 0] : [0, 1]);
      self.postMessage({ type: 'mask', id: msg.id, width: 2, height: 1, data });
    }, 60);
  };
`;

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PRISM_CHROME || undefined });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await page.route('**/camera-ai-worker.js', (route) =>
      route.fulfill({ body: worker, contentType: 'text/javascript' }),
    );
    await page.goto(origin + '#stage');
    await waitForStudio(page);
    await page.goto(origin + '#workshop');
    const fixture = await fs.readFile(path.join(__dirname, 'fixtures', 'media-rgb.webm'));
    const artwork = await page.evaluate(async (bytes) => {
      const { storeClip } = await import('./media-assets.js');
      const { newArt, newLayer } = await import('./artwork.js');
      const clip = await storeClip(new File([Uint8Array.from(atob(bytes), (s) => s.charCodeAt(0))], 'rgb.webm', { type: 'video/webm' }));
      const layer = await newLayer('media');
      Object.assign(layer.settings, { source: 'video', clip, effect: 'cutout', effectSoftness: 0, fit: 'stretch' });
      return { format: 'prism-artwork', version: 1, name: 'Offline mask', model: { ...newArt(), background: '#000000', layers: [layer] } };
    }, fixture.toString('base64'));
    const result = await page.evaluate(async ({ model }) => {
      const { createArtworkPlayer, prepareArtwork } = await import('./artwork.js');
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 40;
      const ctx = canvas.getContext('2d');
      const positions = () => [6, 58].map((x) => [...ctx.getImageData(x, 20, 1, 1).data]);
      const descriptor = await prepareArtwork(model);
      const open = () => createArtworkPlayer(canvas, descriptor, { offline: true });
      const player = open();
      const pixels = [];
      for (const time of [0, 1.05, 0.2]) {
        await player.renderOfflineAt(time, {}, {});
        pixels.push(positions());
      }
      const failure = await player.renderOfflineAt(1.9, {}, {}).then(() => '', (err) => err.message);
      player.dispose();
      const other = open();
      const abort = new AbortController();
      const cancelledFrame = other.renderOfflineAt(0, {}, {}, { signal: abort.signal });
      setTimeout(() => abort.abort(new Error('Test render cancelled')), 20);
      const cancelled = await cancelledFrame.then(() => '', (err) => err.message);
      other.dispose();
      const clean = open();
      await clean.renderOfflineAt(1.05, {}, {});
      const cleanPixels = positions();
      clean.dispose();
      return { pixels, failure, cancelled, cleanPixels };
    }, artwork);
    const [red, green, wrapped] = result.pixels;
    assert.ok(red[0][0] > 210 && red[1][0] < 10, 'first frame has its red mask: ' + JSON.stringify(red));
    assert.ok(green[0][1] < 75 && green[1][1] > 175, 'green frame has its own mask: ' + JSON.stringify(green));
    assert.ok(wrapped[0][0] > 175 && wrapped[1][0] < 75, 'backward seek uses the new frame: ' + JSON.stringify(wrapped));
    assert.match(result.failure, /person detection.*synthetic inference failure/i);
    assert.equal(result.cancelled, 'Test render cancelled');
    assert.ok(result.cleanPixels[0][1] < 10 && result.cleanPixels[1][1] > 210, 'new job starts with clean mask history');

    // Render the first still via the operator's UI and inspect the downloaded PNG.
    const workshop = (key) => page.locator('[data-w="' + key + '"]');
    await workshop('file').setInputFiles({
      name: 'mask.prismart.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(artwork)),
    });
    await page.waitForFunction(() => document.querySelector('[data-w=name]')?.value === 'Offline mask');
    await workshop('start').click();
    const [download] = await Promise.all([page.waitForEvent('download'), workshop('still').click()]);
    const png = await fs.readFile(await download.path());
    const still = await page.evaluate(async (bytes) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + bytes;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return [0.1, 0.9].map((x) => [...ctx.getImageData(x * c.width, c.height / 2, 1, 1).data]);
    }, png.toString('base64'));
    assert.ok(still[0][0] > 210 && still[1][0] < 10, 'still contains the first frame mask: ' + JSON.stringify(still));
    console.log('Offline person mask smoke passed.');
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
