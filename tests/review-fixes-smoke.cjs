// Post-merge review fixes: hidden-window rendering, next-cue warm-up, Take B,
// snapshots, show packages, storage page, rig file and crash resume.
// Start `python3 launch.py --no-browser` first.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const open = async (hash = 'stage') => {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url + '#' + hash);
      await p.waitForSelector('#perf-panel', { state: 'attached' });
      return p;
    };
    let p = await open();

    // 1. With animation frames stopped and the page hidden, the worker clock keeps rendering.
    const clock = () => p.textContent('#clock');
    await p.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const c0 = await clock();
    await p.waitForTimeout(1500);
    assert.notEqual(await clock(), c0, 'program clock advances while hidden');
    await p.close();
    p = await open();

    // 2. Next-cue warm-up: the next cue is prepared during the hold and taken on Go.
    await p.click('[data-page="cues"]');
    await p.click('#sequence');
    await p.click('[data-page="stage"]');
    await p.waitForSelector('#next-up:not([hidden])', { timeout: 15000 });
    const nextName = (await p.textContent('#next-up-name')).split(' · ')[1];
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction((n) => document.getElementById('scene-name').textContent === n, nextName);
    assert.equal(await p.isHidden('#next-up'), true);

    // 3. Take B hands deck B to the program.
    await p.click('[data-page="cues"]');
    await p.click('#sequence');
    await p.click('[data-page="stage"]');
    await p.focus('#deck-b');
    const option = await p.evaluate(() => {
      const s = document.getElementById('deck-b');
      const live = document.getElementById('scene-name').textContent;
      return [...s.options].find((o) => o.value && !o.text.startsWith(live)).value;
    });
    await p.selectOption('#deck-b', option);
    await p.fill('#deck-b-hue', '0.5');
    await p.click('#xfade-take');
    await p.waitForFunction(() => document.getElementById('crossfader').value === '0', null, { timeout: 10000 });
    assert.equal(await p.inputValue('#param-hue'), '50', 'deck B controls go live with it');

    // 4. Snapshots store and recall the performance surface.
    await p.fill('#macro-2', '0.8');
    await p.click('#snap-store');
    await p.click('#snap-1');
    await p.fill('#macro-2', '0.1');
    await p.click('#snap-1');
    assert.equal(Number(await p.inputValue('#macro-2')), 0.8);

    // 5. A show package opens (clip-free here; packaging itself is unit tested).
    const pkg = await p.evaluate(async () => {
      const { writeZip } = await import('./show-package.js');
      const show = JSON.parse(localStorage.getItem('prism-stage.show.v1'));
      show.name = 'Packaged show';
      const zip = await writeZip([{ name: 'show.prism.json', data: JSON.stringify(show) }]);
      return [...new Uint8Array(await zip.arrayBuffer())];
    });
    await p.setInputFiles('#show-file', { name: 'Packaged.prismshow.zip', mimeType: 'application/zip', buffer: Buffer.from(pkg) });
    await p.waitForFunction(() => document.getElementById('show-name').value === 'Packaged show');

    // 6. Storage page and rig file.
    await p.click('[data-page="settings"]');
    await p.waitForSelector('#settings-storage');
    assert.ok(Number(await p.evaluate(() => document.getElementById('storage-local-meter').value)) > 0);
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('text=Export rig file')]);
    const rig = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(rig.format, 'prism-stage-settings');
    assert.equal(rig.performance.snapshots[0].macros[1], 0.8);

    // 7. After an unclean exit mid-cue, the studio resumes that cue.
    await p.click('[data-page="cues"]');
    await p.click('#sequence');
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(2600);
    const cue = await p.textContent('#cue-status');
    // Simulate a crash: the clean-exit record is never written.
    await p.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'prism-stage.live.v1' && String(v).includes('"clean":true')) return;
        return set.call(this, k, v);
      };
    });
    await p.close();
    await new Promise((r) => setTimeout(r, 6500)); // let the closed tab's presence expire
    p = await open('cues');
    await p.waitForFunction(() => document.getElementById('notice').textContent.includes('Resumed'));
    assert.equal((await p.textContent('#cue-status')).split(' · ')[0], cue.split(' · ')[0]);

    assert.deepEqual(errors, []);
    console.log('Review fixes smoke test passed.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
