// Macros, LFOs, A/B decks, strobe and Learn. Start `python3 launch.py --no-browser` first.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
  });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url);
    await p.waitForSelector('#perf-panel');
    const level = () =>
      p.evaluate(() => {
        const c = document.getElementById('program');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 64) sum += d[i] + d[i + 1] + d[i + 2];
        return sum / (d.length / 64) / 765;
      });

    // Macro 1 drives the master dimmer.
    await p.click('.perf-assign summary');
    await p.selectOption('#macro-1-target-1', 'look.dimmer');
    await p.fill('#macro-1', '0');
    assert.equal(await p.inputValue('#master-dimmer'), '0');
    await p.waitForTimeout(200);
    assert.ok((await level()) < 0.01, 'macro at zero darkens the program');
    await p.fill('#macro-1', '1');
    assert.equal(await p.inputValue('#master-dimmer'), '100');

    // LFO on hue shift leaves the saved control alone.
    const hue = await p.inputValue('#param-hue');
    await p.check('#lfo-1-on');
    await p.selectOption('#lfo-1-target', 'control.hue');
    await p.fill('#lfo-1-depth', '1');
    await p.waitForTimeout(300);
    assert.equal(await p.inputValue('#param-hue'), hue);
    assert.ok(await p.evaluate(() => document.querySelector('.perf-lfo').classList.contains('active')));
    await p.uncheck('#lfo-1-on');

    // An LFO that follows the audio level lifts a dimmed program while sound plays.
    await p.fill('#macro-1', '0');
    await p.waitForTimeout(200);
    assert.ok((await level()) < 0.01, 'dimmer at zero before the audio LFO');
    await p.selectOption('#lfo-1-shape', 'audio-level');
    await p.selectOption('#lfo-1-target', 'look.dimmer');
    await p.check('#lfo-1-on');
    assert.ok(await p.isDisabled('#lfo-1-rate'), 'rate does not apply to an audio LFO');
    assert.equal(await p.textContent('.perf-lfo output'), 'audio');
    await p.waitForFunction(() => {
      const c = document.getElementById('program');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 64) sum += d[i] + d[i + 1] + d[i + 2];
      return sum / (d.length / 64) / 765 > 0.01;
    }, null, { timeout: 5000 });
    assert.equal(await p.inputValue('#master-dimmer'), '0', 'the saved dimmer is unchanged');
    await p.uncheck('#lfo-1-on');
    await p.selectOption('#lfo-1-shape', 'sine');
    await p.fill('#macro-1', '1');

    // A/B decks: cue a scene in B, fade over, take it live.
    const choice = await p.evaluate(() => {
      const s = document.getElementById('deck-b');
      s.dispatchEvent(new Event('focus'));
      const o = [...s.options].find(
        (o) => o.value && o.text.split(' · ')[0] !== document.getElementById('scene-name').textContent,
      );
      return { value: o.value, name: o.text.split(' · ')[0] };
    });
    await p.selectOption('#deck-b', choice.value);
    // The preview monitor shows deck B while the fader is still at A, and in a blackout.
    assert.ok(await p.isHidden('#deck-b-preview'));
    await p.click('#deck-b-preview-toggle');
    assert.equal(await p.getAttribute('#deck-b-preview-toggle', 'aria-pressed'), 'true');
    const previewLit = () =>
      p.waitForFunction(() => {
        const c = document.getElementById('deck-b-preview');
        if (c.hidden || !c.width) return false;
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 16) sum += d[i] + d[i + 1] + d[i + 2];
        return sum / (d.length / 16) / 765 > 0.01;
      }, null, { timeout: 8000 });
    await previewLit();
    await p.click('#blackout');
    await p.evaluate(() => {
      const c = document.getElementById('deck-b-preview');
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
    });
    await previewLit();
    await p.click('#blackout');
    await p.click('#deck-b-preview-toggle');
    assert.ok(await p.isHidden('#deck-b-preview'));
    await p.fill('#crossfader', '1');
    await p.waitForTimeout(200);
    await p.click('#xfade-take');
    assert.equal(await p.textContent('#scene-name'), choice.name);
    assert.equal(await p.inputValue('#crossfader'), '0');

    // Strobe is capped by the limiter and lights the program.
    assert.match(await p.textContent('.perf-strobe'), /at most 3 flashes per second/);
    await p.click('#strobe-toggle');
    assert.equal(await p.getAttribute('#strobe-toggle', 'aria-pressed'), 'true');
    let bright = 0;
    for (let i = 0; i < 16; i++) {
      bright = Math.max(bright, await level());
      await p.waitForTimeout(40);
    }
    assert.ok(bright > 0.6, 'strobe flash visible: ' + bright);
    await p.click('#strobe-toggle');

    // Learn a key for blackout and for an LFO switch.
    await p.click('#learn-toggle');
    await p.click('#blackout');
    await p.keyboard.press('KeyQ');
    await p.click('#lfo-2-on');
    await p.keyboard.press('KeyW');
    assert.equal(await p.isChecked('#lfo-2-on'), false, 'learn click does not toggle');
    await p.click('#learn-toggle');
    assert.equal(await p.$$eval('.perf-mappings li', (l) => l.length), 2);
    await p.click('body', { position: { x: 640, y: 20 } });
    await p.keyboard.press('KeyQ');
    assert.equal(await p.getAttribute('#blackout', 'aria-pressed'), 'true');
    await p.keyboard.press('KeyQ');
    assert.equal(await p.getAttribute('#blackout', 'aria-pressed'), 'false');
    await p.keyboard.press('KeyW');
    assert.equal(await p.isChecked('#lfo-2-on'), true);

    // Everything survives a reload.
    await p.waitForTimeout(500);
    await p.reload();
    await p.waitForSelector('#perf-panel');
    assert.equal(await p.$$eval('.perf-mappings li', (l) => l.length), 2);
    assert.equal(await p.inputValue('#macro-1-target-1'), 'look.dimmer');
    assert.equal(await p.isChecked('#lfo-2-on'), true);
    assert.deepEqual(errors, []);
    console.log('Performance smoke test passed.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
