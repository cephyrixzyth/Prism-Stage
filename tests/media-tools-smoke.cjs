// Music video render, GIF and image-sequence clips, and the cue timeline.
// Start `python3 launch.py --no-browser` first. Needs ffmpeg-free fixtures only.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const { waitForStudio } = require('./readiness.cjs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

// A two-second stereo WAV with a 60 Hz pulse on each beat.
function song(seconds = 2, rate = 22050) {
  const n = seconds * rate,
    data = Buffer.alloc(44 + n * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + n * 4, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      v = Math.round(20000 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-((t * 2) % 1) * 8));
    data.writeInt16LE(v, 44 + i * 4);
    data.writeInt16LE(v, 46 + i * 4);
  }
  return data;
}

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
  });
  const errors = [];
  try {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url + '#stage');
    await waitForStudio(p);

    // Timeline: locate into the second cue, then drag the first cue longer.
    await p.goto(url + '#cues');
    if (!(await p.locator('.cue-row').count())) {
      for (let i = 0; i < 2; i++) await p.click('#add-cue');
    }
    const canvas = p.locator('.ct-canvas');
    await canvas.waitFor();
    const box = await canvas.boundingBox();
    const k = await p.locator('.ct-zoom input').inputValue().then(Number);
    const first = await p.inputValue('[aria-label="Cue 1 duration in seconds"]').then(Number);
    await p.mouse.click(box.x + (first + 2) * k, box.y + 30);
    await p.locator('#cue-status', { hasText: 'Cue 2 of' }).waitFor();
    await p.mouse.move(box.x + first * k, box.y + 30);
    await p.mouse.down();
    await p.mouse.move(box.x + (first + 5) * k, box.y + 30, { steps: 4 });
    await p.mouse.up();
    assert.equal(Number(await p.inputValue('[aria-label="Cue 1 duration in seconds"]')), first + 5);
    await p.setInputFiles('.cue-timeline input[type=file]', { name: 'beat.wav', mimeType: 'audio/wav', buffer: song() });
    await p.locator('.cue-timeline .text-button', { hasText: 'Remove song' }).waitFor();

    // Music video: a short WebM with VP8/VP9 video and Opus sound.
    await p.goto(url + '#workshop');
    await p.selectOption('[data-w="example"]', 'feedback-lantern');
    await p.locator('.ws-export summary').click();
    await p.selectOption('[data-e="width"]', '320');
    await p.selectOption('[data-e="fps"]', '12');
    await p.setInputFiles('[data-e="song"]', { name: 'beat.wav', mimeType: 'audio/wav', buffer: song() });
    await p.locator('[data-e="song-name"]', { hasText: '0:02' }).waitFor();
    await p.fill('[data-e="to"]', '');
    await p.click('[data-e="music"]');
    const link = p.locator('[data-e="jobs"] a', { hasText: 'Download video' });
    await link.waitFor({ timeout: 120000 });
    const bytes = await p.evaluate(async (href) => new Uint8Array(await (await fetch(href)).arrayBuffer()).slice(0, 4096), await link.getAttribute('href'));
    const head = Buffer.from(Object.values(bytes));
    assert.deepEqual([...head.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
    assert.ok(head.includes(Buffer.from('A_OPUS')), 'Opus track');
    assert.ok(head.includes(Buffer.from('V_VP')), 'VP8/VP9 track');

    // Animated GIF → local clip (a tiny two-frame GIF).
    const gif = Buffer.from(
      'R0lGODlhAgACAPABAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAgAAA/wAAAAIChFEAOw==',
      'base64',
    );
    await p.goto(url + 'output.html');
    await p.evaluate(async () => {
      const { mediaLab } = await import('./media-lab.js');
      const { mediaDefaults } = await import('./media-model.js');
      const host = document.createElement('div');
      document.body.append(host);
      window.cur = { ...structuredClone(mediaDefaults), source: 'video' };
      mediaLab.mountEditor(host, window.cur, (n) => (window.cur = n));
    });
    await p.locator('input[aria-label="Animated image or image sequence"]').setInputFiles({ name: 'blink.gif', mimeType: 'image/gif', buffer: gif });
    await p.waitForFunction(() => window.cur.clip, null, { timeout: 30000 });
    const clip = await p.evaluate(() => window.cur.clip);
    assert.equal(clip.name, 'blink.webm');
    assert.ok(clip.duration > 0.15 && clip.duration < 0.25, 'GIF timing ' + clip.duration);

    assert.deepEqual(errors, []);
    console.log('media tools smoke passed');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
