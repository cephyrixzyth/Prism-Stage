// Start the local studio first. This fixture contains 0.8 seconds each of red,
// green and blue video at 10 fps, generated locally and encoded as WebM/VP9.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
async function openPage(context) {
  const p = await context.newPage();
  await p.goto(new URL('output.html', origin).href);
  await p.evaluate(async () => {
    const [{ mediaLab }, assets] = await Promise.all([
      import('./media-lab.js'),
      import('./media-assets.js'),
    ]);
    window.lab = mediaLab;
    window.assets = assets;
    document.body.className = '';
    document.body.replaceChildren();
    document.body.style.cssText =
      'position:static;background:#222;color:white;overflow:auto;height:auto';
    const host = document.createElement('main');
    host.id = 'host';
    document.body.append(host);
  });
  return p;
}
async function test() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const fixture = await fs.readFile(path.join(__dirname, 'fixtures', 'media-rgb.webm'));
  try {
    const local = await browser.newContext({ permissions: ['camera'] });
    const p = await openPage(local);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const result = await p.evaluate(
      async (data) => {
        const canvas = document.createElement('canvas');
        canvas.width = 60;
        canvas.height = 40;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }),
          sample = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
        const source = document.createElement('canvas');
        source.width = 60;
        source.height = 40;
        const b = source.getContext('2d');
        b.fillStyle = '#00ff00';
        b.fillRect(0, 0, 20, 40);
        b.fillStyle = 'rgba(255,0,0,.5)';
        b.fillRect(20, 0, 20, 40);
        b.fillStyle = 'rgb(0,167,0)';
        b.fillRect(40, 0, 7, 40);
        const png = await new Promise((r) => source.toBlob(r));
        const image = await assets.embedImage(new File([png], 'matte.png', { type: 'image/png' }));
        const settings = { ...lab.defaults(), source: 'image', image, zoom: 1, fit: 'stretch' };
        const player = lab.createPlayer(canvas, settings, await lab.prepare(settings));
        await player.renderOffline(0);
        const imagePixels = [sample(8, 16), sample(30, 16), sample(52, 16)];
        player.setSettings({ ...settings, chroma: true, opacity: 0.5 });
        await player.renderOffline(0);
        const keyed = [sample(8, 16), sample(30, 16), sample(52, 16), sample(43, 16)];
        let invalid = false;
        try {
          lab.validate({ ...settings, image: { ...image, data: 'https://example.invalid/file' } });
        } catch {
          invalid = true;
        }
        const file = new File([Uint8Array.from(data)], 'rgb.webm', { type: 'video/webm' });
        const clip = await assets.storeClip(file),
          video = { ...lab.defaults(), clip, source: 'video', zoom: 1 };
        player.setSettings(video, await lab.prepare(video));
        canvas.width = 64;
        canvas.height = 64;
        const samples = [];
        for (const t of [0.2, 1.05, 1.9, 0.21]) {
          await player.seekOffline(t);
          player.render(t);
          samples.push(sample(32, 32));
        }
        const contained = sample(32, 3);
        player.setSettings({ ...video, fit: 'cover', trimIn: 0.8, trimOut: 1.7, speed: 2, loop: true });
        await player.renderOffline(0.42);
        const trimmed = sample(32, 3);
        await player.renderOffline(0.51);
        const wrapped = sample(32, 32);
        player.setSettings({
          ...video,
          fit: 'cover',
          trimIn: 0.8,
          trimOut: 1.7,
          speed: 2,
          loop: false,
        });
        await player.renderOffline(5);
        const held = sample(32, 32);
        let wrongFile = false;
        try {
          await assets.storeClip(new File(['wrong'], 'changed.webm'), clip.hash);
        } catch (e) {
          wrongFile = e.message.includes('differs');
        }
        player.dispose();
        return {
          imagePixels,
          keyed,
          invalid,
          clip,
          video,
          samples,
          contained,
          trimmed,
          wrapped,
          held,
          wrongFile,
          size: JSON.stringify(video).length,
        };
      },
      [...fixture],
    );
    assert.ok(result.invalid && result.wrongFile);
    assert.ok(result.imagePixels[0][1] > 230 && result.imagePixels[0][3] === 255);
    assert.ok(Math.abs(result.imagePixels[1][3] - 128) < 3);
    assert.equal(result.imagePixels[2][3], 0);
    assert.equal(result.keyed[0][3], 0);
    assert.ok(Math.abs(result.keyed[1][3] - 64) < 3);
    assert.equal(result.keyed[2][3], 0);
    assert.ok(result.keyed[3][3] > 5 && result.keyed[3][3] < 122, 'Soft chroma transition');
    const channel = (rgb, i) =>
      assert.ok(rgb[i] > 210 && rgb[(i + 1) % 3] < 55 && rgb[(i + 2) % 3] < 55, JSON.stringify(rgb));
    for (const [i, color] of [0, 1, 2, 0].entries()) channel(result.samples[i], color);
    assert.equal(result.contained[3], 0);
    channel(result.trimmed, 2);
    channel(result.wrapped, 1);
    channel(result.held, 2);
    assert.ok(result.size < 1800);
    const pngColors = await p.evaluate(async (settings) => {
      const { newArt, newLayer, prepareArtwork, createArtworkPlayer } = await import('./artwork.js');
      const { renderSequence } = await import('./frame-export.js');
      const model = newArt(),
        layer = await newLayer('media');
      layer.settings = settings;
      model.layers.push(layer);
      const archive = await renderSequence({
        prepare: prepareArtwork,
        makePlayer: createArtworkPlayer,
        model,
        width: 320,
        fps: 10,
        from: 0.72,
        to: 0.99,
        name: 'test',
        progress() {},
        cancelled() {
          return false;
        },
      });
      const bytes = new Uint8Array(await archive.arrayBuffer()),
        view = new DataView(bytes.buffer),
        colors = [];
      let pos = 0;
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 180;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      while (view.getUint32(pos, true) === 0x04034b50) {
        const length = view.getUint32(pos + 18, true),
          start = pos + 30 + view.getUint16(pos + 26, true) + view.getUint16(pos + 28, true);
        const image = await createImageBitmap(
          new Blob([bytes.slice(start, start + length)], { type: 'image/png' }),
        );
        ctx.drawImage(image, 0, 0);
        image.close();
        colors.push([...ctx.getImageData(160, 90, 1, 1).data]);
        pos = start + length;
      }
      return colors;
    }, result.video);
    assert.equal(pngColors.length, 3);
    channel(pngColors[0], 0);
    channel(pngColors[1], 1);
    channel(pngColors[2], 1);
    await p.reload();
    assert(
      await p.evaluate(
        async (s) => !!(await (await import('./media-lab.js')).mediaLab.prepare(s)).clip?.blob,
        result.video,
      ),
    );
    const fresh = await browser.newContext();
    const q = await openPage(fresh);
    await q.evaluate(async (s) => {
      window.relinkSettings = s;
      window.host = document.querySelector('#host');
      window.unmount = lab.mountEditor(host, s, (next) => {
        window.relinkSettings = next;
      });
      const canvas = document.createElement('canvas');
      window.missingPlayer = lab.createPlayer(canvas, s, await lab.prepare(s));
      try {
        await missingPlayer.seekOffline(0.2);
      } catch (e) {
        window.missingMessage = e.message;
      }
    }, result.video);
    await q.getByText('Missing rgb.webm.', { exact: false }).waitFor();
    assert.match(await q.evaluate(() => window.missingMessage), /relink/i);
    await q
      .locator('input[aria-label="Relink original file"]')
      .setInputFiles({ name: 'rgb.webm', mimeType: 'video/webm', buffer: fixture });
    await q.waitForFunction(() => window.relinkSettings.mediaRevision === 1);
    await q.evaluate(async () => {
      await missingPlayer.seekOffline(0.2);
      missingPlayer.dispose();
      unmount();
    });
    await q.evaluate(() => {
      window.cam = lab.createPlayer(document.createElement('canvas'), {
        ...lab.defaults(),
        source: 'camera',
      });
      window.unmount = lab.mountEditor(
        document.querySelector('#host'),
        { ...lab.defaults(), source: 'camera' },
        () => {},
      );
      window.calls = 0;
      const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (options) => {
        calls++;
        return g(options);
      };
    });
    const cdp = await fresh.newCDPSession(q),
      { targetInfo } = await cdp.send('Target.getTargetInfo');
    await cdp.send('Browser.setPermission', {
      permission: { name: 'camera' },
      setting: 'denied',
      origin: new URL(origin).origin,
      browserContextId: targetInfo.browserContextId,
    });
    await q.getByRole('button', { name: 'Enable camera', exact: true }).click();
    await q.getByText('Camera access was denied.', { exact: false }).waitFor();
    assert.equal(await q.evaluate(() => calls), 1);
    await q.evaluate(() => {
      cam.dispose();
      unmount();
    });
    await q.close();
    await fresh.close();
    const cam = await openPage(local);
    await cam.evaluate(() => {
      window.calls = 0;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (o) => {
        calls++;
        window.testStream = await orig(o);
        return testStream;
      };
      const settings = { ...lab.defaults(), source: 'camera', zoom: 1 };
      window.unmount = lab.mountEditor(document.querySelector('#host'), settings, () => {});
      window.canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 72;
      window.player = lab.createPlayer(canvas, settings);
    });
    assert.equal(await cam.evaluate(() => calls), 0);
    await cam.getByRole('button', { name: 'Enable camera', exact: true }).click();
    await cam.waitForFunction(() => {
      player.render(0);
      const p = canvas.getContext('2d').getImageData(0, 0, 128, 72).data;
      for (let i = 0; i < p.length; i += 4) if (p[i + 1] > 40 && p[i + 3] > 240) return true;
      return false;
    });
    assert.equal(await cam.evaluate(() => testStream.getAudioTracks().length), 0);
    assert.equal(
      await cam.evaluate(async () => {
        try {
          await player.seekOffline(0);
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
    await cam.getByRole('button', { name: 'Stop camera', exact: true }).click();
    assert.equal(await cam.evaluate(() => testStream.getVideoTracks()[0].readyState), 'ended');
    await cam.getByRole('button', { name: 'Enable camera', exact: true }).click();
    await cam.waitForFunction(() => testStream.getVideoTracks()[0].readyState === 'live');
    await cam.evaluate(() => {
      player.dispose();
      unmount();
    });
    await cam.waitForFunction(() => testStream.getVideoTracks()[0].readyState === 'ended');
    await cam.evaluate(() => {
      const s = lab.defaults();
      window.edit = s;
      window.closeEditor = lab.mountEditor(document.querySelector('#host'), s, (n) => {
        window.edit = n;
      });
    });
    await cam.getByRole('button', { name: 'Insert vertex' }).click();
    assert.equal(await cam.evaluate(() => edit.points.length), 13);
    await cam.evaluate(() => closeEditor());
    assert.deepEqual(errors, []);
    console.log(
      'Media smoke test passed. Alpha, chroma, exact seeks, loop/hold, fit, clip persistence/relink, camera permission/stop, sprite editor and URL rejection verified.',
    );
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
