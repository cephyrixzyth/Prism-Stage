// Ableton Link (through a fake Carabiner), Pioneer Pro DJ Link, NDI video
// sharing, person effects on a camera layer and body control.
// Start `python3 launch.py --no-browser` first (Link, DJ Link and NDI live in it).
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const { waitForStudio } = require('./readiness.cjs');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';

function beatPacket(player, bpm, beatInBar) {
  const p = Buffer.alloc(0x60);
  p.write('Qspt1WmJOL', 0, 'ascii');
  p[0x0a] = 0x28;
  p.write('CDJ-TEST', 0x0b, 'ascii');
  p[0x1f] = 1;
  p[0x21] = player;
  p.writeUInt16BE(0x3c, 0x22);
  p.writeUInt32BE(Math.round(60000 / bpm), 0x24);
  p.writeUInt32BE(0x100000, 0x54);
  p.writeUInt16BE(Math.round(bpm * 100), 0x5a);
  p[0x5c] = beatInBar;
  p[0x5f] = player;
  return p;
}

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });
  const errors = [];
  // Fake Carabiner: answers "status" and takes "bpm" commands like the real one.
  let linkBpm = 133;
  const linkCommands = [];
  const carabiner = net.createServer((s) => {
    let buf = '';
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        linkCommands.push(line);
        if (line.startsWith('bpm ')) linkBpm = Number(line.slice(4));
        if (line === 'status')
          s.write('status { :peers 2 :bpm ' + linkBpm.toFixed(6) + ' :start 1 :beat ' + (performance.now() / (60000 / linkBpm)).toFixed(6) + ' }\n');
      }
    });
    s.on('error', () => {});
  });
  const carabinerUp = await new Promise((r) => {
    carabiner.once('error', () => r(false));
    carabiner.listen(17000, '127.0.0.1', () => r(true));
  });
  const udp = dgram.createSocket('udp4');
  let beatTimer = 0;
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.grantPermissions(['camera'], { origin: new URL(url).origin });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url + '#stage');
    await waitForStudio(p);
    await p.goto(url + '#settings');
    await p.locator('#settings-bridge-status .cx-status[data-tone="ok"]').waitFor();
    const bpm = () => p.evaluate(() => Number(document.getElementById('tempo-bpm').textContent.replace(/[^\d.]/g, '')));

    // 1. Pro DJ Link: beat packets from player 2 set the tempo and the bar.
    await p.selectOption('#setting-tempo-source', 'djlink');
    await p.waitForTimeout(400);
    let n = 0;
    beatTimer = setInterval(() => udp.send(beatPacket(2, 124, (n++ % 4) + 1), 50001, '127.0.0.1'), 60000 / 124);
    await p.waitForFunction(() => document.getElementById('tempo-bpm').textContent.includes('124'), null, { timeout: 8000 });
    await p.locator('#settings-bridge-status .cx-status', { hasText: 'Pro DJ Link: following player 2' }).waitFor({ timeout: 8000 });
    clearInterval(beatTimer);
    beatTimer = 0;
    console.log('pro dj link ok');

    // 2. Ableton Link through Carabiner: follow its tempo, send ours back.
    if (carabinerUp) {
      await p.selectOption('#setting-tempo-source', 'link');
      await p.waitForFunction(() => document.getElementById('tempo-bpm').textContent.includes('133'), null, { timeout: 10000 });
      await p.locator('#settings-bridge-status .cx-status', { hasText: 'Ableton Link: 2 other apps' }).waitFor({ timeout: 8000 });
      await p.fill('#setting-tempo-bpm', '140');
      await p.press('#setting-tempo-bpm', 'Tab');
      await p.waitForFunction(() => document.getElementById('tempo-bpm').textContent.includes('140'), null, { timeout: 5000 });
      for (let i = 0; i < 40 && !linkCommands.some((c) => c.startsWith('bpm 140')); i++) await p.waitForTimeout(100);
      assert.ok(linkCommands.some((c) => c.startsWith('bpm 140')), 'tempo change reaches Link');
      await p.waitForTimeout(800);
      assert.equal(Math.round(await bpm()), 140, 'Link keeps the tempo we set');
      console.log('ableton link ok');
    } else console.log('ableton link skipped: port 17000 busy');
    await p.selectOption('#setting-tempo-source', 'tap');

    // 3. NDI: frames reach the launcher; without NDI Tools the panel says what to install.
    await p.check('#setting-video-ndi');
    await p.waitForFunction(
      async () => {
        const info = await (await fetch('/api/info')).json();
        return info.video.frames > 3 && info.video.width === 1280;
      },
      null,
      { timeout: 10000, polling: 300 },
    );
    const info = await p.evaluate(async () => (await fetch('/api/info')).json());
    if (info.video.ndi.error) {
      await p.locator('#settings-bridge-status .cx-error', { hasText: 'NDI' }).waitFor();
      console.log('ndi ok (runtime not installed here: ' + info.video.ndi.error + ')');
    } else console.log('ndi ok (sending)');
    await p.uncheck('#setting-video-ndi');

    // 4. Person effects on a camera layer: the model loads from this computer and
    // the fake camera (no person in it) leaves the silhouette empty.
    const effect = await p.evaluate(async () => {
      const { enableCamera } = await import('./media-camera.js');
      const { createMediaPlayer } = await import('./media-player.js');
      const { mediaDefaults } = await import('./media-model.js');
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const make = (effect) => createMediaPlayer(canvas, { ...structuredClone(mediaDefaults), source: 'camera', effect });
      const plain = make('none');
      await enableCamera('');
      const lit = () => {
        const d = canvas.getContext('2d').getImageData(0, 0, 160, 90).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++;
        return n;
      };
      const until = async (fn, ms = 60000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      };
      await until(() => (plain.render(0), lit() > 1000));
      const plainLit = lit();
      plain.dispose();
      const results = { plainLit };
      for (const name of ['silhouette', 'cutout', 'glow', 'outline', 'trails']) {
        const player = make(name);
        const ready = await until(() => (player.render(0), player.getTelemetry().person === 'ready'));
        await new Promise((r) => setTimeout(r, 300));
        player.render(0);
        results[name] = { ready, lit: lit(), error: player.getTelemetry().error };
        player.dispose();
      }
      return results;
    });
    assert.ok(effect.plainLit > 1000, 'camera draws without an effect');
    for (const name of ['silhouette', 'cutout', 'glow', 'outline', 'trails']) {
      assert.ok(effect[name].ready, name + ' loads person detection');
      assert.equal(effect[name].error, '', name + ' runs without errors');
      assert.ok(effect[name].lit < 200, name + ' draws nothing when nobody is in the picture (' + effect[name].lit + ')');
    }
    console.log('person effects ok');

    // 5. Body control: pose tracking loads and reports that nobody is in the picture.
    await p.check('#setting-body-enabled');
    await p.locator('#settings-body-status .cx-status', { hasText: 'camera is off' }).waitFor();
    await p.click('#body-camera');
    await p.locator('#settings-body-status .cx-status', { hasText: 'Step into the camera picture' }).waitFor({ timeout: 60000 });
    await p.uncheck('#setting-body-enabled');
    await p.locator('#settings-body-status .cx-status', { hasText: 'Body control is off' }).waitFor();
    console.log('body control ok');

    assert.deepEqual(errors, []);
    console.log('integrations smoke passed');
  } finally {
    if (beatTimer) clearInterval(beatTimer);
    udp.close();
    carabiner.close();
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
