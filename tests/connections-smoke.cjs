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
  const lightPort = await new Promise((r) => lights.bind(6454, '127.0.0.2', () => r(6454))).catch(() => 0);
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

    await r.locator('#preview:not([hidden])').waitFor({ timeout: 15000 });
    await r.click('[data-act="blackout"]');
    await p.waitForFunction(() => document.getElementById('blackout').getAttribute('aria-pressed') === 'true');
    await r.locator('[data-act="blackout"][aria-pressed="true"]').waitFor();
    await r.click('[data-act="blackout"]');
    const before = await p.textContent('#scene-name');
    await r.click('[data-act="nextScene"]');
    await p.waitForFunction((b) => document.getElementById('scene-name').textContent !== b, before);

    // Lights: one RGB fixture, sent to a local Art-Net listener.
    await p.fill('#setting-dmx-host', '127.0.0.2');
    await p.press('#setting-dmx-host', 'Tab');
    await p.click('#settings-fixtures button:has-text("Add light")');
    if (lightPort) {
      const { once } = require('node:events');
      const packet = once(lights, 'message', { signal: AbortSignal.timeout(10000) });
      await p.check('#setting-dmx-enabled');
      const [msg] = await packet;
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

    // A fixture on invalid sACN universe 0 must not hide successful output.
    await p.selectOption('#setting-dmx-protocol', 'sacn');
    await p.waitForFunction(async () => (await (await fetch('/api/info')).json()).dmx.protocol === 'sacn');
    const fixtures = p.locator('#settings-fixtures');
    for (let i = 0; i < 3; i++) {
      await fixtures.getByRole('button', { name: 'Add light' }).click();
      if (i) {
        const universe = fixtures.locator('.cx-fixture').nth(i).locator('label').filter({ hasText: 'Universe' }).locator('input');
        await universe.fill(String(i));
        await universe.press('Tab');
      }
    }
    const seen = [];
    await p.route('**/api/dmx', async (route) => {
      const body = route.request().postDataBuffer();
      const universes = [];
      for (let i = 0; i < body.length; ) {
        universes.push(body.readUInt16BE(i));
        i += 4 + body.readUInt16BE(i + 2);
      }
      if (seen.length === 0 || universes.join() !== seen.at(-1).join()) seen.push(universes);
      const response = await route.fetch();
      const result = await response.json();
      if (universes.join() === '0,1,2' && removing && !simulatedFailure &&
          !body.subarray(520, 1032).some(Boolean) && !body.subarray(1036).some(Boolean)) {
        simulatedFailure = true;
        result.sent = [1]; // Simulate a lost acknowledgment for one of two clears.
      }
      await route.fulfill({ response, json: result });
    });
    let removing = false, simulatedFailure = false;
    const active = p.waitForResponse(async (res) => res.url().endsWith('/api/dmx') && (await res.json()).sent?.join() === '1,2');
    await p.check('#setting-dmx-enabled');
    await active;
    removing = true;
    const settled = p.waitForResponse((res) =>
      res.url().endsWith('/api/dmx') && res.request().postDataBuffer().length === 516);
    await fixtures.evaluate((panel) => {
      const remove = () => [...panel.querySelectorAll('button')].filter((b) => b.textContent === 'Remove').at(-1).click();
      remove();
      remove();
    });
    await settled;
    assert.equal(simulatedFailure, true);
    assert.deepEqual(seen, [[0, 1, 2], [0, 2], [0]]);
    await p.uncheck('#setting-dmx-enabled');
    await p.unrouteAll({ behavior: 'wait' });

    // Projector: status through PJ-Link.
    await p.click('#settings-projectors button:has-text("Add projector")');
    const row = p.locator('.cx-projector').first();
    await row.locator('input[aria-label="IP address"]').fill('127.0.0.1');
    await row.locator('input[aria-label="IP address"]').press('Tab');
    await row.locator('input[aria-label="Port"]').fill(String(pjPort));
    await row.locator('input[aria-label="Port"]').press('Tab');
    await row.locator('button', { hasText: 'Status' }).click();
    await row.locator('output', { hasText: 'Standby' }).waitFor();

    // A fresh browser context starts with default rig settings.
    const follower = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const followerConfig = [];
    follower.on('request', (req) => { if (req.url().endsWith('/api/config')) followerConfig.push(req); });
    follower.on('pageerror', (e) => errors.push('follower: ' + e.message));
    await follower.goto(url + '#settings');
    await follower.locator('#settings-bridge-status .cx-status', { hasText: 'another studio tab' }).waitFor();
    await follower.fill('#setting-bridge-pin', '24680');
    await follower.press('#setting-bridge-pin', 'Tab');
    assert.equal(followerConfig.length, 0);
    const config = await p.evaluate(async () => (await fetch('/api/info')).json());
    assert.equal(config.remote.enabled, true);
    assert.equal(config.pin, '13579');
    assert.equal(config.dmx.protocol, 'sacn');

    await p.close();
    await follower.locator('#settings-bridge-status .cx-status', { hasNotText: 'another studio tab' }).waitFor();
    await follower.waitForFunction(async () => {
      const info = await (await fetch('/api/info')).json();
      return info.pin === '24680' && !info.remote.enabled && info.dmx.protocol === 'artnet';
    });
    assert.deepEqual(errors, []);
    console.log('connections smoke passed');
  } finally {
    lights.close();
    projector.close();
    for (const context of browser.contexts())
      for (const page of context.pages()) await page.unrouteAll({ behavior: 'ignoreErrors' });
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
