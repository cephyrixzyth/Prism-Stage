// LFO and macro presets in the performance panel. Start `python3 launch.py --no-browser` first.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url);
    await p.waitForSelector('#perf-panel');
    const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('prism-stage.performance.v1') || 'null'));

    // A built-in LFO preset sets every field and switches the LFO on.
    await p.selectOption('#lfo-2-preset', 'breathe');
    assert.equal(await p.inputValue('#lfo-2-target'), 'control.intensity');
    assert.equal(await p.inputValue('#lfo-2-shape'), 'sine');
    assert.equal(await p.inputValue('#lfo-2-sync'), '4');
    assert.equal(await p.inputValue('#lfo-2-depth'), '0.35');
    assert.ok(await p.isChecked('#lfo-2-on'));
    assert.equal(await p.inputValue('#lfo-2-preset'), '', 'the menu returns to its label');

    // Save LFO 2 and recall it on LFO 3, from any LFO's menu.
    await p.selectOption('#lfo-2-preset', '__save');
    const name = 'Intensity · Sine · 1 bar';
    await p.waitForFunction((n) => [...document.querySelectorAll('#lfo-3-preset option')].some((o) => o.value === 'saved:' + n), name);
    await p.selectOption('#lfo-3-preset', 'saved:' + name);
    assert.equal(await p.inputValue('#lfo-3-target'), 'control.intensity');
    assert.equal(await p.inputValue('#lfo-3-sync'), '4');
    await p.waitForTimeout(400);
    assert.equal((await stored()).presets.lfo[0].name, name);

    // A macro preset names the macro and assigns its targets.
    await p.click('.perf-assign summary');
    await p.selectOption('#macro-3-preset', 'wash-out');
    assert.equal(await p.inputValue('#macro-3-name'), 'Wash out');
    assert.equal(await p.inputValue('#macro-3-target-1'), 'look.saturation');
    assert.equal(await p.inputValue('#macro-3-target-2'), 'look.brightness');
    assert.equal(await p.textContent('#perf-panel .perf-knob:nth-child(3) span'), 'Wash out');
    await p.fill('#macro-3', '1');
    await p.selectOption('#macro-3-preset', '__save');
    await p.waitForFunction(() => [...document.querySelectorAll('#macro-1-preset option')].some((o) => o.value === 'saved:Wash out'));
    await p.selectOption('#macro-1-preset', 'saved:Wash out');
    assert.equal(await p.inputValue('#macro-1-name'), 'Wash out');

    // Saved presets survive a reload; Remove takes one out of every menu.
    await p.waitForTimeout(400);
    await p.reload();
    await p.waitForSelector('#perf-panel');
    await p.click('.perf-assign summary');
    await p.selectOption('#macro-2-preset', 'remove:Wash out');
    assert.ok(
      await p.evaluate(() => ![...document.querySelectorAll('#macro-4-preset option')].some((o) => o.value === 'saved:Wash out')),
    );
    assert.ok(await p.evaluate((n) => [...document.querySelectorAll('#lfo-1-preset option')].some((o) => o.value === 'saved:' + n), name));
    await p.waitForTimeout(400);
    assert.deepEqual((await stored()).presets.macro, []);
    assert.deepEqual(errors, []);
    console.log('Performance presets smoke test passed.');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
