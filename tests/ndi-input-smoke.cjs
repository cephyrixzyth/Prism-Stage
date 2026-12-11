// NDI input through the launcher. Start the local studio first. Without the NDI
// runtime the test checks that the live video picker still works and offers no
// NDI sources. With the stand-in runtime (tests/fixtures/fake-ndi.c, see its
// header) it starts NDI input from the picker and checks the picture.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PRISM_CHROME || undefined });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(new URL('output.html', origin).href);
    const info = await p.evaluate(async () => (await fetch('/api/video-in/sources')).json());
    await p.evaluate(async () => {
      const { mediaLab } = await import('./media-lab.js');
      document.body.className = '';
      document.body.replaceChildren();
      document.body.style.cssText = 'position:static;background:#222;color:white;overflow:auto;height:auto';
      const host = document.createElement('main');
      document.body.append(host);
      const settings = { ...mediaLab.defaults(), source: 'camera', zoom: 1, fit: 'stretch' };
      window.unmount = mediaLab.mountEditor(host, settings, () => {});
      window.canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 36;
      window.player = mediaLab.createPlayer(canvas, settings);
    });
    const pick = p.getByLabel('Live video source');
    await p.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.value === 'screen'));
    const options = await pick.evaluate((s) => [...s.options].map((o) => o.value));
    if (!info.available) {
      assert.ok(!options.some((v) => v.startsWith('ndi:')), 'no NDI sources without the runtime');
      assert.match(info.error, /NDI runtime not found/);
      assert.deepEqual(errors, []);
      console.log('ndi input ok (runtime not installed here)');
      return;
    }
    const source = 'ndi:' + info.sources[0];
    await p.waitForFunction((v) => [...document.querySelectorAll('select option')].some((o) => o.value === v), source);
    await pick.selectOption(source);
    await p.getByRole('button', { name: 'Start NDI input', exact: true }).click();
    const sample = () =>
      p.evaluate(() => {
        player.render(0);
        const d = canvas.getContext('2d').getImageData(0, 0, 64, 36).data;
        const at = (x, y) => [...d.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
        return { tl: at(8, 8), tr: at(56, 8), bl: at(8, 28), br: at(56, 28) };
      });
    await p.waitForFunction(() => {
      player.render(0);
      const d = canvas.getContext('2d').getImageData(8, 8, 1, 1).data;
      return d[0] > 200 && d[1] > 200;
    }, null, { timeout: 15000 });
    const a = await sample();
    assert.ok(a.tr[0] < 60 && a.tr[1] > 200, 'top right is green ' + a.tr);
    assert.ok(a.bl[0] > 200 && a.bl[1] < 60, 'bottom left is red ' + a.bl);
    // Frames keep arriving: the blue channel counts up.
    await p.waitForTimeout(500);
    const b = await sample();
    assert.notEqual(a.br[2], b.br[2], 'the picture is live');
    await p.getByRole('button', { name: 'Stop camera', exact: true }).click();
    await p.waitForFunction(async () => (await (await fetch('/api/video-in/sources')).json()).watching === '', null, {
      timeout: 15000,
    });
    assert.deepEqual(errors, []);
    console.log('ndi input ok (' + info.sources[0] + ')');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
