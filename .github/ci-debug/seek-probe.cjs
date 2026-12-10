// Temporary CI probe: what a paused video shows at each point after a seek.
const { chromium } = require('playwright');
const fs = require('node:fs/promises'), path = require('node:path');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await fs.readFile(path.join(__dirname, '..', '..', 'tests', 'fixtures', 'media-rgb.webm'));
  const p = await browser.newPage();
  await p.goto('http://127.0.0.1:4863/output.html');
  const out = await p.evaluate(async (data) => {
    const assets = await import('./media-assets.js');
    const log = [];
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const blob = new Blob([Uint8Array.from(data)], { type: 'video/webm' });
    const clip = assets.openClip(blob);
    await clip.ready;
    const v = clip.video;
    const px = (label) => { ctx.drawImage(v, 0, 0, 64, 64); log.push(label + ' rs=' + v.readyState + ' t=' + v.currentTime.toFixed(3) + ' seeking=' + v.seeking + ' px=' + [...ctx.getImageData(32, 32, 1, 1).data].slice(0, 3)); };
    px('loaded');
    log.push('duration=' + v.duration + ' rvfc=' + ('requestVideoFrameCallback' in v));
    let rvfc = null;
    if (v.requestVideoFrameCallback) rvfc = new Promise((r) => v.requestVideoFrameCallback((now, m) => r('rvfc mediaTime=' + m.mediaTime)));
    await assets.seekVideo(v, 1.9);
    px('after seeked');
    await new Promise((r) => requestAnimationFrame(r)); px('after rAF');
    if (rvfc) log.push(await Promise.race([rvfc, new Promise((r) => setTimeout(() => r('rvfc timeout'), 1500))]));
    px('after rvfc wait');
    await new Promise((r) => setTimeout(r, 500)); px('after 500ms');
    return log;
  }, [...fixture]);
  console.log(out.join('\n'));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
