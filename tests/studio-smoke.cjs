// Run against a local studio with Playwright available to Node.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const { waitForStudio } = require('./readiness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const root = path.resolve(__dirname, '..');
function audioFixture() {
  const rate = 22050,
    frames = rate * 2,
    data = Buffer.alloc(44 + frames * 2);
  data.write('RIFF');
  data.writeUInt32LE(36 + frames * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    data.writeInt16LE(Math.round(14000 * Math.sin((i * 2 * Math.PI * 180) / rate)), 44 + i * 2);
  return { name: 'tone.wav', mimeType: 'audio/wav', buffer: data };
}
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: [
      '--disable-accelerated-2d-canvas',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'prism-stage-test-'));
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1200, height: 840 },
      permissions: ['microphone'],
    });
    const p = await ctx.newPage(),
      errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const el = (id) => p.locator('#' + id);
    const page = (key) => p.locator('[data-page="' + key + '"]').click();
    const scene = (name) =>
      p.waitForFunction((n) => document.getElementById('scene-name').textContent === n, name);
    const text = (id, part) =>
      p.waitForFunction(([id, s]) => document.getElementById(id).textContent.includes(s), [id, part]);
    const lit = () =>
      el('program').evaluate((canvas) => {
        const thumb = document.createElement('canvas');
        thumb.width = 100;
        thumb.height = 56;
        const ctx = thumb.getContext('2d');
        ctx.drawImage(canvas, 0, 0, 100, 56);
        const data = ctx.getImageData(0, 0, 100, 56).data;
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 70) n++;
        return n;
      });
    await p.goto(url);
    await waitForStudio(p);
    assert.equal(await p.locator('.scene-card').count(), 12);
    await el('search').fill('unknown scene');
    assert(await el('empty-search').isVisible());
    await el('search').fill('');
    await el('family').selectOption('Feedback');
    assert.equal(await p.locator('.scene-card').count(), 2);
    await el('family').selectOption('');
    await p.locator('[data-scene="orbital-loom"]').click();
    await scene('Orbital Loom');
    await el('param-hue').fill('36');
    assert.equal(await el('value-hue').innerText(), '130°');
    await el('play').click();
    await p.waitForTimeout(80);
    const frozen = await el('program').evaluate((c) => c.toDataURL());
    await p.waitForTimeout(120);
    assert.equal(frozen, await el('program').evaluate((c) => c.toDataURL()));
    await el('blackout').click();
    assert.equal(await lit(), 0);
    await el('blackout').click();
    await el('play').click();
    await page('cues');
    await el('add-cue').click();
    assert.equal(await p.locator('.cue-row').count(), 4);
    const duration = p.locator('.cue-row input[type="number"]').first();
    await duration.fill('1');
    await duration.press('Tab');
    await el('fade').selectOption('0');
    await el('sequence').click();
    await text('cue-status', 'Cue 2');
    await el('sequence').click();
    await page('stage');
    await el('resolution').selectOption('dual');
    assert.equal(await el('program').evaluate((c) => c.width), 3840);
    await el('resolution').selectOption('hd');
    await el('audio-file').setInputFiles(audioFixture());
    await p.waitForFunction(
      () =>
        !document.getElementById('track-tools').hidden &&
        document.getElementById('audio-player').currentTime > 0.1,
    );
    await el('audio-source').selectOption('mic');
    await p.waitForFunction(
      () =>
        document.getElementById('track-tools').hidden &&
        document.getElementById('audio-source').value === 'mic',
    );
    await el('audio-source').selectOption('pulse');
    for (const [file, title] of [
      ['ember-arc.flame', 'ember-arc'],
      ['chromatic-relay.milk', 'chromatic-relay'],
    ]) {
      await el('preset-file').setInputFiles(path.join(root, 'examples', file));
      await scene(title);
      await p.waitForTimeout(400);
      assert((await lit()) > 3, 'Visible frame for imported ' + file);
    }
    await page('editor');
    await el('edit-current').click();
    await el('edit-name').fill('Relay edit');
    await el('edit-preview').click();
    await text('edit-status', 'Preview ready');
    await el('edit-take').click();
    await scene('Relay edit');
    await el('edit-text').fill('invalid');
    await el('edit-preview').click();
    await text('edit-status', 'classic .milk preset');
    assert(await el('edit-take').isDisabled());
    await page('stage');
    await p.locator('[data-scene="mineral-bloom"]').click();
    await scene('Mineral Bloom');
    await p.waitForTimeout(140);
    assert((await lit()) > 20);
    const editCard = p.locator('.scene-card').filter({ hasText: 'Relay edit' });
    await editCard.click();
    await scene('Relay edit');
    await el('show-name').fill('Studio QA');
    await el('show-name').press('Tab');
    const event = p.waitForEvent('download');
    await el('save').click();
    const download = await event;
    const file = path.join(temp, 'show.json');
    await download.saveAs(file);
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(saved.name, 'Studio QA');
    assert.equal(saved.assets.length, 2);
    assert.equal(saved.cues.length, 4);
    await p.locator('[data-scene="tidal-knot"]').click();
    await el('show-file').setInputFiles(file);
    await scene('Relay edit');
    await p.reload();
    await scene('Relay edit');
    await el('show-file').setInputFiles({
      name: 'invalid.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    });
    await text('notice', 'version 1');
    await scene('Relay edit');
    await page('mapping');
    const popup = ctx.waitForEvent('page');
    await el('open-output').click();
    const out = await popup;
    await out.locator('#mapped-frame').waitFor();
    await out.close();
    await text('output-count', '0 local');
    await page('stage');
    await p.setViewportSize({ width: 390, height: 844 });
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log(
      'Studio smoke test passed. Library, cue timing, audio, presets, editor, persistence, output and mobile layout verified.',
    );
  } finally {
    await browser.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
