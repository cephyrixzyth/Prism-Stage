// Start the local studio first. The browser uses the same UI and downloadable files as an operator.
const assert = require('node:assert/strict');
const { waitForStudio } = require('./readiness.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const exec = promisify(execFile);
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const showName = 'Workshop integration';
const shader = `/*{"ISFVSN":"2","INPUTS":[{"NAME":"gain","TYPE":"float","DEFAULT":0.15,"MIN":0,"MAX":1},{"NAME":"under","TYPE":"image"}]}*/
void main() {
  vec2 p = isf_FragNormCoord;
  vec4 lower = IMG_NORM_PIXEL(under, p);
  gl_FragColor = p.x < 0.5 ? lower : vec4(gain, 0.12, 1.0 - gain, 1.0);
}`;
function wav() {
  const rate = 22050,
    frames = 2 * rate,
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
    data.writeInt16LE(Math.round(13000 * Math.sin((2 * Math.PI * 170 * i) / rate)), 44 + i * 2);
  return { name: 'workshop-tone.wav', mimeType: 'audio/wav', buffer: data };
}
async function change(locator, value) {
  await locator.fill(String(value));
  await locator.press('Tab');
}
async function redAt(canvas) {
  return canvas.evaluate(
    (c) => c.getContext('2d').getImageData((c.width * 0.8) | 0, (c.height * 0.5) | 0, 1, 1).data[0],
  );
}
// The fragment shader samples the preceding layer on the left half of its output.
function leftPixels(canvas) {
  return canvas.evaluate((source) => {
    const reduced = document.createElement('canvas');
    reduced.width = 48;
    reduced.height = 36;
    const ctx = reduced.getContext('2d');
    ctx.drawImage(source, 0, 0, source.width / 2, source.height, 0, 0, 48, 36);
    return Array.from(ctx.getImageData(0, 0, 48, 36).data);
  });
}
const approx = (actual, target, margin = 5) =>
  assert.ok(
    Math.abs(actual - target) <= margin,
    'Expected ' + target + ' ± ' + margin + ', got ' + actual,
  );
async function downloaded(page, action, dir) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 45000 }), action()]);
  const dest = path.join(dir, item.suggestedFilename());
  await item.saveAs(dest);
  return dest;
}
function jsonFile(name, doc) {
  return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) };
}
// Python's standard ZIP reader verifies the central directory, CRCs, and every PNG member.
async function decodeSequence(page, file) {
  const program = `import base64,json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 print(json.dumps([[i.filename,base64.b64encode(z.read(i)).decode()] for i in z.infolist()]))`;
  const { stdout } = await exec(process.env.PYTHON || 'python3', ['-c', program, file], {
    maxBuffer: 8 * 1024 * 1024,
  });
  return page.evaluate(async (arr) => {
    const result = [];
    for (const [name, bytes] of arr) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + bytes;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.naturalWidth;
      c.height = image.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(image, 0, 0);
      result.push({
        name,
        width: c.width,
        height: c.height,
        red: ctx.getImageData((c.width * 0.8) | 0, c.height >> 1, 1, 1).data[0],
      });
    }
    return result;
  }, JSON.parse(stdout));
}
async function decodeRecording(page, file) {
  const data = await fs.readFile(file);
  return page.evaluate(
    async ({ bytes, mime }) => {
      const raw = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([raw], { type: mime }));
      const video = document.createElement('video');
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 18;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const frames = [];
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Recording decode timed out.')), 12000);
          video.onerror = () => {
            clearTimeout(timer);
            reject(new Error(video.error?.message || 'Video decode error'));
          };
          video.onended = () => {
            clearTimeout(timer);
            resolve();
          };
          function read(_, meta) {
            ctx.drawImage(video, 0, 0, 32, 18);
            const data = ctx.getImageData(0, 0, 32, 18).data;
            let lit = 0;
            for (let i = 0; i < data.length; i += 4)
              if (data[i] + data[i + 1] + data[i + 2] > 55) lit++;
            frames.push({ time: meta.mediaTime, lit, red: data[(9 * 32 + 25) * 4] });
            if (!video.ended) video.requestVideoFrameCallback(read);
          }
          video.requestVideoFrameCallback(read);
          video.play().catch(reject);
        });
        const audioCtx = new OfflineAudioContext(1, 1, 48000);
        const pcm = await audioCtx.decodeAudioData(raw.buffer.slice(0));
        const channel = pcm.getChannelData(0);
        let energy = 0,
          armed = false,
          previous = -1;
        const periods = [];
        for (let i = 0; i < channel.length; i++) {
          const sample = channel[i];
          energy += sample * sample;
          if (sample < -0.06) armed = true;
          if (armed && sample > 0.06) {
            if (previous >= 0) periods.push(i - previous);
            previous = i;
            armed = false;
          }
        }
        periods.sort((a, b) => a - b);
        const rms = Math.sqrt(energy / channel.length);
        const hz = periods.length ? pcm.sampleRate / periods[Math.floor(periods.length / 2)] : 0;
        return {
          width: video.videoWidth,
          height: video.videoHeight,
          frames,
          audioBytes: video.webkitAudioDecodedByteCount || 0,
          bytes: raw.length,
          rms,
          hz,
        };
      } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
      }
    },
    { bytes: data.toString('base64'), mime: file.endsWith('.mp4') ? 'video/mp4' : 'video/webm' },
  );
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: [
      '--disable-accelerated-2d-canvas',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prism-workshop-smoke-'));
  let step = 'startup';
  let debugPage;
  function mark(value) {
    step = value;
    if (process.env.PRISM_DEBUG) console.log(value);
  }
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 940 },
      acceptDownloads: true,
    });
    const page = await ctx.newPage(),
      errors = [];
    debugPage = page;
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(60000);
    const w = (k) => page.locator('[data-w="' + k + '"]'),
      m = (k) => page.locator('[data-m="' + k + '"]'),
      e = (k) => page.locator('[data-e="' + k + '"]'),
      s = (k) => page.locator('[data-s="' + k + '"]');
    const nav = async (k) => {
      await page.locator('[data-page="' + k + '"]').click();
      await page.locator('#' + k + '-page').waitFor({ state: 'visible' });
      if (k === 'workshop') await ready();
    };
    const ready = () =>
      page.waitForFunction(
        () =>
          document.querySelector('[data-w=state]')?.textContent === 'Preview ready' &&
          !document.querySelector('[data-w=take]').disabled,
      );
    const selected = (name) =>
      page.waitForFunction((n) => document.querySelector('#scene-name').textContent === n, name);
    const at = async (t) => {
      await w('scrub').evaluate((el, value) => {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, String(t));
    };
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await waitForStudio(page);
    await page.locator('#play').click();
    await page.locator('#audio-source').selectOption('off');
    const initialName = await page.locator('#scene-name').textContent();
    const signature = () => page.locator('#program').evaluate((c) => c.toDataURL('image/png'));
    const settleFrame = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
    await settleFrame();
    const initialFrame = await signature();

    mark('two layers and draft isolation');
    await nav('workshop');
    await ready();
    await w('start').click();
    await change(w('name'), showName);
    await ready();
    await w('engine').selectOption('shader');
    await w('add').click();
    await s('source').waitFor();
    await s('source').fill(shader);
    await s('apply').click();
    await ready();
    await page.locator('[data-tab=surface]').click();
    await page.getByLabel(/^Blend mode/).selectOption('normal');
    await ready();
    approx(await redAt(w('canvas')), 38);
    const compositedLeft = await leftPixels(w('canvas'));
    const visible = page.getByRole('checkbox', { name: 'Show ISF shader' });
    await visible.uncheck();
    await ready();
    const hiddenSample = await redAt(w('canvas'));
    assert.ok(Math.abs(hiddenSample - 38) > 5, 'hiding shader reveals the lower image');
    const lower = await leftPixels(w('canvas'));
    assert.ok(
      lower.some((n, i) => i % 4 !== 3 && n > 60),
      'the sampled layer must contain visible rings',
    );
    const feedDifference =
      lower.reduce((sum, n, i) => sum + Math.abs(n - compositedLeft[i]), 0) / lower.length;
    assert.ok(
      feedDifference < 3,
      'shader image input must carry the lower layer at its authored position',
    );
    await w('undo').click();
    await ready();
    assert.equal(await visible.isChecked(), true);
    approx(await redAt(w('canvas')), 38);
    assert.ok((await signature()) === initialFrame, 'draft editing changed the held program frame');
    assert.equal(await page.locator('#scene-name').textContent(), initialName);

    mark('keyframes and audio routing');
    await page.locator('[data-tab=motion]').click();
    await m('target').selectOption('engine.gain');
    await change(m('duration'), 2);
    await ready();
    await m('target').selectOption('engine.gain');
    await change(m('at'), 0);
    await change(m('value'), 0.1);
    await m('key').click();
    await ready();
    await change(m('at'), 1);
    await change(m('value'), 0.8);
    await m('key').click();
    await ready();
    await at(0.5);
    const middle = await redAt(w('canvas'));
    approx(middle, 115);
    await at(0);
    const silent = await redAt(w('canvas'));
    approx(silent, 26);
    await m('band').selectOption('bass');
    await ready();
    await change(m('amount'), 0.2);
    await ready();
    await nav('stage');
    await page.locator('#audio-source').selectOption('pulse');
    await nav('workshop');
    await at(0);
    const pulsed = await redAt(w('canvas'));
    assert.ok(pulsed > silent + 20, 'pulse must modulate gain on the actual canvas');
    await nav('stage');
    await page.locator('#audio-source').selectOption('off');
    await nav('workshop');
    await at(0);

    await settleFrame();
    const heldAfterAudio = await signature();
    mark('reject invalid shader and artwork import');
    await page.locator('[data-tab=engine]').click();
    await s('source').fill(shader.replace('vec4(gain,', 'vec4(missingShaderSymbol,'));
    await s('apply').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-w=take]').disabled &&
        /error|shader|undeclared/i.test(document.querySelector('[data-w=state]')?.textContent ?? ''),
    );
    assert.ok((await signature()) === heldAfterAudio, 'draft editing changed the held program frame');
    await s('source').fill(shader);
    await s('apply').click();
    await ready();
    const artPath = await downloaded(page, () => w('export').click(), dir);
    const art = JSON.parse(await fs.readFile(artPath, 'utf8'));
    assert.equal(art.name, showName);
    assert.deepEqual(
      art.model.layers.map((l) => l.engine),
      ['rings', 'shader'],
    );
    const tr = art.model.layers[1].tracks.find((t) => t.target === 'engine.gain');
    assert.deepEqual(
      tr.keys.map((k) => [k.t, k.v]),
      [
        [0, 0.1],
        [1, 0.8],
      ],
    );
    assert.equal(tr.band, 'bass');
    assert.equal(tr.amount, 0.2);
    const broken = structuredClone(art);
    broken.name = 'Malformed artwork';
    broken.model.layers[0].id = broken.model.layers[1].id;
    await w('file').setInputFiles(jsonFile('bad.prismart.json', broken));
    await page.waitForFunction(() =>
      /invalid/i.test(document.querySelector('[data-w=state]')?.textContent ?? ''),
    );
    assert.equal(await w('name').inputValue(), showName);
    assert.ok((await signature()) === heldAfterAudio, 'draft editing changed the held program frame');
    const badShader = structuredClone(art);
    badShader.name = 'Uncompiled source';
    badShader.model.layers[1].settings.source = shader.replace('vec4(gain,', 'vec4(unknownInput,');
    await w('file').setInputFiles(jsonFile('bad-shader.prismart.json', badShader));
    await page.waitForFunction(() =>
      /unknownInput|undeclared|compil/i.test(document.querySelector('[data-w=state]')?.textContent ?? ''),
    );
    assert.equal(await w('name').inputValue(), showName);
    assert.ok((await signature()) === heldAfterAudio, 'uncompilable artwork changed the held program');
    await change(w('name'), 'Temporary draft');
    await ready();
    await w('file').setInputFiles(artPath);
    await page.waitForFunction((n) => document.querySelector('[data-w=name]').value === n, showName);
    await ready();
    approx(await redAt(w('canvas')), 26);

    mark('offline PNG sequence');
    await page.locator('.ws-export > summary').click();
    await e('width').selectOption('320');
    await e('fps').selectOption('12');
    await change(e('from'), 0);
    await change(e('to'), 0.34);
    await e('queue').click();
    const zip = await downloaded(
      page,
      () => e('jobs').getByRole('link', { name: 'Download ZIP' }).click(),
      dir,
    );
    const images = await decodeSequence(page, zip);
    assert.equal(images.length, 5);
    assert.ok(images.every((f) => f.width === 320 && f.height === 180));
    assert.equal(new Set(images.map((f) => f.name)).size, 5);
    for (let i = 0; i < 5; i++) approx(images[i].red, 255 * (0.1 + (i * 0.7) / 12), 5);

    mark('take live, native show and artwork round trips');
    await w('save').click();
    assert.equal(await page.locator('#scene-name').textContent(), initialName);
    await w('take').click();
    await selected(showName);
    await nav('stage');
    const showPath = await downloaded(page, () => page.locator('#save').click(), dir);
    const show = JSON.parse(await fs.readFile(showPath, 'utf8')),
      asset = show.assets.find((a) => a.id === show.scene);
    assert.equal(asset.kind, 'artwork');
    assert.deepEqual(JSON.parse(asset.source), art.model);
    await page.locator('.scene-card').first().click();
    await selected(initialName);
    await page.locator('#show-file').setInputFiles(showPath);
    await selected(showName);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await selected(showName);
    await nav('workshop');
    await ready();
    assert.equal(await w('name').inputValue(), showName, 'local draft survives a reload');
    assert.equal(await page.locator('.ws-layer').count(), 2);
    await w('current').click();
    await ready();
    assert.equal(await w('name').inputValue(), showName);
    assert.equal(await page.locator('.ws-layer').count(), 2);
    await w('start').click();
    await nav('stage');

    mark('program capture with selected local audio and decoded video frames');
    await page.locator('#audio-file').setInputFiles(wav());
    await page.waitForFunction(
      () =>
        document.querySelector('#audio-source').value === 'track' &&
        !document.querySelector('#audio-player').paused,
    );
    if ((await page.locator('#play').getAttribute('aria-label')) === 'Resume animation')
      await page.locator('#play').click();
    await page.locator('.capture-settings summary').click();
    await page.locator('#record-audio').check();
    await page.locator('#record-program').click();
    assert.equal(await page.locator('#record-program').getAttribute('aria-pressed'), 'true');
    // Wait for two seconds of advancing program time and an actual change in the probe color.
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const end = performance.now() + 9000,
            start = performance.now(),
            seen = [];
          const c = document.querySelector('#program'),
            ctx = c.getContext('2d');
          function poll() {
            seen.push(ctx.getImageData((c.width * 0.8) | 0, c.height >> 1, 1, 1).data[0]);
            if (performance.now() - start > 2400 && Math.max(...seen) - Math.min(...seen) > 40)
              resolve();
            else if (performance.now() > end)
              reject(new Error('Program did not animate during capture'));
            else requestAnimationFrame(poll);
          }
          poll();
        }),
    );
    const recording = await downloaded(page, () => page.locator('#record-program').click(), dir);
    const film = await decodeRecording(page, recording);
    assert.equal(film.width, 1280);
    assert.equal(film.height, 720);
    assert.ok(
      film.frames.length >= 2 && film.frames.every((f) => f.lit > 50),
      'visible decoded frames required',
    );
    const reds = film.frames.map((f) => f.red);
    assert.ok(
      Math.max(...reds) - Math.min(...reds) > 35,
      'capture must contain changing program frames',
    );
    assert.ok(film.audioBytes > 0 && film.rms > 0.08, 'selected audio must decode above silence');
    approx(film.hz, 170, 6);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify(
        {
          layers: art.model.layers.map((l) => l.engine),
          timelineMidRed: middle,
          silentRed: silent,
          pulsedRed: pulsed,
          hiddenSample,
          feedDifference,
          sequence: images.map((i) => i.red),
          capture: {
            format: path.extname(recording),
            width: film.width,
            height: film.height,
            decodedFrames: film.frames.length,
            redRange: [Math.min(...reds), Math.max(...reds)],
            audioBytes: film.audioBytes,
            rms: film.rms,
            toneHz: film.hz,
          },
        },
        null,
        2,
      ),
    );
  } catch (err) {
    const state = await debugPage
      ?.locator('[data-w=state]')
      .textContent({ timeout: 1000 })
      .catch(() => null);
    const jobs = await debugPage
      ?.locator('[data-e=jobs]')
      .textContent({ timeout: 1000 })
      .catch(() => null);
    throw new Error(
      step + ' (' + (state || 'no workshop status') + ' / ' + jobs + '): ' + err.message,
      {
        cause: err,
      },
    );
  } finally {
    await browser.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
