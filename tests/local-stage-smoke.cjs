// Single-computer mode and Settings page. Start `python3 launch.py --no-browser` first.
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
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url);
    await p.waitForSelector('#master-strip');

    // Present here: fills the screen with the program and returns on Escape.
    await p.click('#present-here');
    await p.waitForSelector('#present-layer:not([hidden])');
    await p.waitForTimeout(300);
    const lit = await p.evaluate(() => {
      const c = document.querySelector('.ls-present-canvas');
      const d = c.getContext('2d').getImageData(c.width / 2 - 20, c.height / 2 - 20, 40, 40).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
      return { sum, w: c.width, h: c.height };
    });
    assert.ok(lit.w > 0 && lit.h > 0, 'present canvas has a size');
    assert.ok(lit.sum > 0, 'present canvas shows the program');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    if (await p.isVisible('#present-layer')) await p.keyboard.press('Escape');
    await p.waitForSelector('#present-layer', { state: 'hidden' });

    // Shortcut: P presents, Shift+/ shows help, Esc closes help then presentation.
    await p.click('body', { position: { x: 600, y: 20 } });
    await p.keyboard.press('KeyP');
    await p.waitForSelector('#present-layer:not([hidden])');
    await p.keyboard.press('Shift+Slash');
    await p.waitForSelector('.ls-help:not([hidden])');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.ls-help', { state: 'hidden' });
    await p.evaluate(() => document.exitFullscreen?.().catch(() => {}));
    await p.keyboard.press('Escape');
    await p.waitForSelector('#present-layer', { state: 'hidden' });

    // Speed keys and dimmer reach the master strip and persist as settings.
    await p.keyboard.press('BracketRight');
    assert.equal(await p.inputValue('#master-speed'), '1.1');
    await p.keyboard.press('Backslash');
    assert.equal(await p.inputValue('#master-speed'), '1');
    await p.keyboard.press('Minus');
    assert.equal(await p.inputValue('#master-dimmer'), '90');
    await p.waitForTimeout(400);
    const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.settings.v1')));
    assert.equal(stored['look.dimmer'], 0.9);

    // Dimmer darkens the program itself (so outputs and recordings see it).
    const level = () =>
      p.evaluate(() => {
        const c = document.getElementById('program');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 64) sum += d[i] + d[i + 1] + d[i + 2];
        return sum;
      });
    await p.keyboard.press('Space');
    await p.waitForTimeout(150);
    const before = await level();
    await p.fill('#master-dimmer', '20');
    await p.waitForTimeout(150);
    const after = await level();
    assert.ok(after < before * 0.5, 'dimmer reduces program brightness: ' + before + ' → ' + after);
    await p.dblclick('#master-dimmer');
    await p.keyboard.press('Space');

    // Shortcuts still work while a slider has focus (Space resumed playback above).
    assert.equal(await p.getAttribute('#play', 'aria-label'), 'Pause animation');

    // Tap tempo sets the BPM. Pause first so software rendering in CI does not delay the taps.
    await p.keyboard.press('Space');
    for (let i = 0; i < 4; i++) {
      await p.click('#tap-tempo');
      await p.waitForTimeout(500);
    }
    const bpm = Number((await p.textContent('#tempo-bpm')).split(' ')[0]);
    assert.ok(bpm > 90 && bpm < 130, 'tapped tempo ' + bpm);
    await p.click('body', { position: { x: 600, y: 20 } });
    await p.keyboard.press('Space');

    // Scene stepping changes the live scene.
    const name0 = await p.textContent('#scene-name');
    await p.click('body', { position: { x: 600, y: 20 } });
    await p.keyboard.press('Period');
    await p.waitForTimeout(100);
    assert.notEqual(await p.textContent('#scene-name'), name0);

    // Settings page: generated sections, search, shortcut rebinding, mini monitor.
    await p.goto(url + '#settings');
    await p.waitForSelector('#settings-present');
    const sections = await p.$$eval('.st-section', (s) => s.length);
    assert.ok(sections >= 9, 'settings sections: ' + sections);
    await p.fill('#settings-search', 'mirror');
    assert.equal(await p.isVisible('#setting-look-flipH'), true);
    assert.equal(await p.isVisible('#setting-present-fit'), false);
    await p.fill('#settings-search', '');
    await p.click('#setting-keys-present');
    await p.keyboard.press('KeyB');
    assert.match(await p.textContent('.notice, #notice'), /already used for Blackout/);
    await p.click('#setting-keys-present');
    await p.keyboard.press('KeyJ');
    assert.equal(await p.textContent('#setting-keys-present'), 'J');
    await p.check('#setting-ui-miniMonitor');
    await p.selectOption('#setting-ui-miniCorner', 'top-left');
    await p.goto(url + '#cues');
    await p.waitForSelector('#mini-monitor:not([hidden])');
    assert.equal(await p.getAttribute('#mini-monitor', 'data-corner'), 'top-left');
    await p.click('body', { position: { x: 900, y: 300 } });
    await p.keyboard.press('KeyJ');
    await p.waitForSelector('#present-layer:not([hidden])');
    await p.keyboard.press('Escape');

    // Startup preferences: reopen paused on the last page.
    await p.goto(url + '#settings');
    await p.waitForSelector('#settings-startup');
    await p.check('#setting-startup-paused');
    await p.waitForTimeout(400);
    await p.goto(url);
    await p.waitForSelector('#master-strip', { state: 'attached' });
    await p.waitForTimeout(300);
    assert.match(await p.textContent('#run-state'), /Paused/);
    assert.equal(new URL(p.url()).hash, '#settings');

    // Projector windows pick up the saved size.
    await p.goto(url + '#stage');
    await p.waitForTimeout(400);
    await p.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('prism-stage.settings.v1'));
      s['output.width'] = 640;
      s['output.height'] = 360;
      localStorage.setItem('prism-stage.settings.v1', JSON.stringify(s));
    });
    await p.reload();
    await p.waitForSelector('#master-strip');
    const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('#open-output')]);
    await popup.waitForLoadState();
    const size = await popup.evaluate(() => [window.outerWidth, window.outerHeight]);
    assert.ok(Math.abs(size[0] - 640) < 40, 'popup width ' + size[0]);
    await popup.close();
    assert.deepEqual(errors, []);
    console.log('Single-machine and settings smoke test passed.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
