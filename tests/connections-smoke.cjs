// Control bridge from the studio page: phone remote, DMX lights and PJ-Link.
// Start `python3 launch.py --no-browser` first (the bridge lives in it).
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const { waitForStudio } = require('./readiness.cjs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const remotePort = 20000 + Math.floor(Math.random() * 20000);

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
  });
  const errors = [];
  const lights = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const lightPort = await new Promise((r) => lights.bind(6454, '127.0.0.1', () => r(6454))).catch(() => 0);
  const projector = net.createServer((s) => {
    s.write('PJLINK 0\r');
    s.once('data', (d) => s.end('%1' + String(d).slice(2, 6) + '=' + (String(d).trim().endsWith('?') ? '0' : 'OK') + '\r'));
  });
  const pjPort = await new Promise((r) => projector.listen(0, '127.0.0.1', () => r(projector.address().port)));
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url + '#stage');
    await waitForStudio(p);
    await p.goto(url + '#settings');
    await p.locator('#settings-bridge-status .cx-status[data-tone="ok"]').waitFor();

    // Remote on, with a fixed PIN.
    await p.fill('#setting-bridge-remotePort', String(remotePort));
    await p.press('#setting-bridge-remotePort', 'Tab');
    await p.fill('#setting-bridge-pin', '13579');
    await p.press('#setting-bridge-pin', 'Tab');
    await p.check('#setting-bridge-remoteEnabled');
    await p.locator('.cx-pin strong', { hasText: '13579' }).waitFor();

    const r = await browser.newPage({ viewport: { width: 390, height: 844 } });
    r.on('pageerror', (e) => errors.push('remote: ' + e.message));
    await r.goto('http://127.0.0.1:' + remotePort + '/');
    await r.fill('#pin', '00000');
    await r.click('#login button');
    await r.locator('#login-error', { hasText: 'not right' }).waitFor();
    await r.fill('#pin', '13579');
    await r.click('#login button');
    await r.locator('#app').waitFor();
    assert.equal(await r.isVisible('#login'), false);
    await r.waitForFunction(() => document.getElementById('scene').textContent !== '—');
    assert.equal(await r.textContent('#scene'), await p.evaluate(() => document.getElementById('scene-name').textContent));

    await r.click('[data-act="blackout"]');
    await p.waitForFunction(() => document.getElementById('blackout').getAttribute('aria-pressed') === 'true');
    await r.locator('[data-act="blackout"][aria-pressed="true"]').waitFor();
    await r.click('[data-act="blackout"]');
    const before = await p.textContent('#scene-name');
    await r.click('[data-act="nextScene"]');
    await p.waitForFunction((b) => document.getElementById('scene-name').textContent !== b, before);
    await r.locator('#preview:not([hidden])').waitFor({ timeout: 15000 });

    // Lights: one RGB fixture, sent to a local Art-Net listener.
    await p.fill('#setting-dmx-host', '127.0.0.1');
    await p.press('#setting-dmx-host', 'Tab');
    await p.click('#settings-fixtures button:has-text("Add light")');
    if (lightPort) {
      const packet = new Promise((resolve) => lights.once('message', resolve));
      await p.check('#setting-dmx-enabled');
      const msg = await packet;
      assert.equal(msg.subarray(0, 8).toString('latin1'), 'Art-Net\0');
      assert.equal(msg.readUInt16BE(16), 512);
      const cleared = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { lights.off('message', onFrame); reject(new Error('No zero frame for removed fixture')); }, 5000);
        function onFrame(frame) {
          if (frame.length !== 530 || frame.readUInt16LE(14) !== 0 || frame.subarray(18).some(Boolean)) return;
          clearTimeout(timeout);
          lights.off('message', onFrame);
          resolve();
        }
        lights.on('message', onFrame);
      });
      await Promise.all([cleared, p.click('#settings-fixtures button:has-text("Remove")')]);
      await p.uncheck('#setting-dmx-enabled');
    }

    // Projector: status through PJ-Link.
    await p.click('#settings-projectors button:has-text("Add projector")');
    const row = p.locator('.cx-projector').first();
    await row.locator('input[aria-label="IP address"]').fill('127.0.0.1');
    await row.locator('input[aria-label="IP address"]').press('Tab');
    await row.locator('input[aria-label="Port"]').fill(String(pjPort));
    await row.locator('input[aria-label="Port"]').press('Tab');
    await row.locator('button', { hasText: 'Status' }).click();
    await row.locator('output', { hasText: 'Standby' }).waitFor();

    await p.uncheck('#setting-bridge-remoteEnabled');
    assert.deepEqual(errors, []);
    console.log('connections smoke passed');
  } finally {
    lights.close();
    projector.close();
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
