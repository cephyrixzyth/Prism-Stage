// Real capture, encoding and two WebRTC decoders with synthetic master artwork.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const base = process.env.PRISM_URL || 'http://127.0.0.1:4885/';
const ip = process.env.PRISM_LAN_IP || '127.0.0.1';
const field = (page, name) => page.locator('[data-lan="' + name + '"]');
async function code(loc) {
  await loc.evaluate(
    (el) =>
      new Promise((resolve) => {
        if (el.value) return resolve();
        const watch = setInterval(() => {
          if (el.value) {
            clearInterval(watch);
            resolve();
          }
        }, 25);
      }),
  );
  return loc.inputValue();
}
async function pair(stage, peer, index, receiverBase = base) {
  await stage.evaluate((i) => (window.fixture.map.selected = i), index);
  await field(stage, 'pair').click();
  const row = stage.locator('.lan-session').nth(index);
  await peer.goto(new URL('receiver.html', receiverBase).href);
  await peer.locator('.lan-address summary').click();
  await peer.locator('#address').fill(ip);
  await peer.locator('#offer').fill(await code(field(row, 'offer')));
  await peer.locator('#accept').click();
  await field(row, 'answer').fill(await code(peer.locator('#answer')));
  await field(row, 'connect').click();
  await peer.waitForFunction(() => document.querySelector('#screen').dataset.signal === 'live', null, {
    timeout: 40000,
  });
  return row;
}
async function actual(page) {
  return page
    .locator('#measurements')
    .evaluate((el) => ({ text: el.textContent, mode: el.dataset.mode }));
}
async function changes(page, predicate, arg) {
  try {
    await page.waitForFunction(predicate, arg, { timeout: 35000 });
  } catch (error) {
    const details = await page.evaluate(() => {
      const c = document.querySelector('#screen canvas'),
        v = document.querySelector('video');
      function pixel(src) {
        if (!src) return;
        const temp = document.createElement('canvas');
        temp.width = 8;
        temp.height = 8;
        const ctx = temp.getContext('2d');
        ctx.drawImage(src, 0, 0, 8, 8);
        return Array.from(ctx.getImageData(4, 4, 1, 1).data);
      }
      return {
        state: document.querySelector('#state')?.textContent,
        signal: c?.parentElement.dataset.signal,
        measurements: document.querySelector('#measurements')?.textContent,
        output: pixel(c),
        video: pixel(v),
      };
    });
    throw new Error(error.message + ' ' + JSON.stringify(details), { cause: error });
  }
}
async function observeMarker(page, masked) {
  return page.evaluate(
    (masked) =>
      new Promise((resolve, reject) => {
        const el = document.querySelector('#screen');
        const timer = setTimeout(() => {
          obs.disconnect();
          reject(Error('Clocked mark did not appear'));
        }, 6500);
        const obs = new MutationObserver(() => {
          if (el.dataset.timing === 'mark') {
            const c = el.querySelector('canvas'),
              pixel = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
            if (pixel[0] < 220 || pixel[1] < 220 || pixel[2] < 220) return;
            const edge = c.getContext('2d').getImageData(c.width * 0.06, c.height * 0.5, 1, 1).data;
            if (masked ? edge[0] > 5 : edge[0] < 220) {
              clearTimeout(timer);
              obs.disconnect();
              reject(Error('Unexpected calibrated timing-mark pixel ' + edge[0]));
              return;
            }
            clearTimeout(timer);
            obs.disconnect();
            resolve(performance.timeOrigin + performance.now());
          }
        });
        obs.observe(el, { attributes: true, attributeFilter: ['data-timing'] });
      }),
    masked,
  );
}
async function observeGreen(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const start = performance.now(),
          c = document.querySelector('#screen canvas'),
          ctx = c.getContext('2d');
        function tick() {
          if (ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[1] > 175)
            return resolve(performance.timeOrigin + performance.now());
          if (performance.now() - start > 6500) return reject(Error('Timed artwork did not arrive'));
          requestAnimationFrame(tick);
        }
        tick();
      }),
  );
}
async function fixture(stage, stageBase = base) {
  await stage.goto(new URL('guide.html', stageBase).href);
  await stage.evaluate(async () => {
    const { createRemote } = await import('./remote.js'),
      { layoutConfig } = await import('./projection.js');
    document.body.replaceChildren();
    const host = document.createElement('div'),
      master = document.createElement('canvas');
    master.width = 320;
    master.height = 180;
    document.body.append(host);
    const ctx = master.getContext('2d');
    const f = (window.fixture = { map: layoutConfig('pair', 0), master, black: false, green: false });
    f.map.outputs[0].masks = [
      {
        type: 'exclude',
        points: [
          [0.01, 0.28],
          [0.13, 0.28],
          [0.13, 0.7],
          [0.01, 0.7],
        ],
      },
    ];
    const remote = createRemote({
      container: host,
      getFrame: () => master,
      getMapping: () => f.map,
      isBlackout: () => f.black,
    });
    f.remote = remote;
    const real = RTCRtpSender.prototype.setParameters;
    RTCRtpSender.prototype.setParameters = function (params) {
      if (f.rejectOnce) {
        f.rejectOnce = false;
        return Promise.reject(Error('Simulated encoder rejection'));
      }
      return real.call(this, params);
    };
    function frame(time) {
      ctx.setTransform(master.width / 320, 0, 0, master.height / 180, 0, 0);
      ctx.fillStyle = f.green ? '#22ed37' : '#f22434';
      ctx.fillRect(0, 0, 160, 180);
      ctx.fillStyle = f.green ? '#22ed37' : '#1835f2';
      ctx.fillRect(160, 0, 160, 180);
      ctx.fillStyle = '#ddd';
      ctx.fillRect(Math.floor(time * 0.12) % 320, 5, 12, 12);
      remote.renderFrame();
      requestAnimationFrame(frame);
    }
    frame(0);
  });
  await stage.locator('.lan-panel > summary').click();
  await stage.locator('.lan-address > summary').click();
  await field(stage, 'address').fill(ip);
}
async function legacyPeers(browser, previous) {
  for (const [stageBase, receiverBase] of [
    [base, previous],
    [previous, base],
  ]) {
    const context = await browser.newContext({ viewport: { width: 500, height: 320 } });
    try {
      const stage = await context.newPage(),
        receiver = await context.newPage();
      await fixture(stage, stageBase);
      await pair(stage, receiver, 0, receiverBase);
      await changes(receiver, () => {
        const c = document.querySelector('#screen canvas'),
          rgb = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
        return rgb[0] > 180 && rgb[2] < 90;
      });
    } finally {
      await context.close();
    }
  }
}
async function showRoundTrip(browser) {
  const p = await browser.newPage();
  await p.goto(base + '#mapping');
  await p.locator('.lan-panel > summary').click();
  await field(p, 'profile').selectOption('4');
  await field(p, 'delay').selectOption('250');
  const [file] = await Promise.all([p.waitForEvent('download'), p.locator('#save').click()]);
  const saved = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
  assert.deepEqual(saved.network, { resolution: '2160p', fps: 60, bitrate: 45, delay: 250 });
  await field(p, 'profile').selectOption('1');
  const read = (json) =>
    p.locator('#show-file').setInputFiles({
      name: 'show.prism',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(json)),
    });
  await read(saved);
  await changes(p, () => document.querySelector('[data-lan=profile]').value === '4');
  await p.reload();
  await changes(p, () => document.querySelector('[data-lan=delay]')?.value === '250');
  delete saved.network;
  await read(saved);
  await changes(
    p,
    () =>
      document.querySelector('[data-lan=profile]').value === '0' &&
      document.querySelector('[data-lan=delay]').value === '0',
  );
  await p.close();
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  try {
    if (process.env.PRISM_LEGACY_URL) {
      await legacyPeers(browser, process.env.PRISM_LEGACY_URL);
      console.log(
        'Real previous-stage/current-receiver and current-stage/previous-receiver pairs displayed the assigned source pixels.',
      );
      if (process.env.PRISM_COMPAT_ONLY === '1') return;
    }
    const context = await browser.newContext({ viewport: { width: 640, height: 420 } });
    context.setDefaultTimeout(40000);
    const [stage, a, b] = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
    const errors = [];
    for (const p of [stage, a, b]) p.on('pageerror', (e) => errors.push(e.message));
    await fixture(stage);
    await field(stage, 'profile').selectOption('4');
    await field(stage, 'delay').selectOption('250');
    const first = await pair(stage, a, 0),
      second = await pair(stage, b, 1);
    const ready = () => {
      const el = document.querySelector('#measurements');
      return (
        ['capture', 'arrival'].includes(el.dataset.mode) &&
        el.textContent.includes('320 × 180 decoded') &&
        /[1-9][0-9]*\.\d decoded fps/.test(el.textContent)
      );
    };
    await Promise.all([changes(a, ready), changes(b, ready)]);
    const readings = await Promise.all([actual(a), actual(b)]);
    await Promise.all(
      [a, b].map((p, output) =>
        changes(
          p,
          (index) => {
            const c = document.querySelector('#screen canvas');
            const rgb = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
            return (
              document.querySelector('#screen').dataset.signal === 'live' && rgb[index ? 2 : 0] > 180
            );
          },
          output,
        ),
      ),
    );
    const firstColor = await Promise.all(
      [a, b].map((p) =>
        p.evaluate(() => {
          const c = document.querySelector('#screen canvas');
          return Array.from(
            c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data,
          ).slice(0, 3);
        }),
      ),
    );
    assert.ok(firstColor[0][0] > 180 && firstColor[1][2] > 180, JSON.stringify(firstColor));
    const [markA, markB] = await Promise.all([
      observeMarker(a, true),
      observeMarker(b, false),
      field(stage, 'timing').click(),
    ]);
    const markSkew = Math.abs(markA - markB);
    assert.ok(markSkew < 180, 'timing mark skew ' + markSkew);
    await Promise.all(
      [a, b].map((p) => changes(p, () => document.querySelector('#screen').dataset.timing === 'off')),
    );
    const [tA, tB, start] = await Promise.all([
      observeGreen(a),
      observeGreen(b),
      stage.evaluate(() => {
        window.fixture.green = true;
        return performance.timeOrigin + performance.now();
      }),
    ]);
    const videoSkew = Math.abs(tA - tB),
      ages = [tA - start, tB - start];
    assert.ok(
      ages.every((n) => n > 130 && n < 1600),
      'delayed video arrivals ' + ages,
    );
    assert.ok(videoSkew < 220, 'software video skew ' + videoSkew);
    await field(stage, 'profile').selectOption('1');
    assert.match(await field(first, 'active-profile').innerText(), /UHD 4K.*60 fps/);
    await stage.evaluate(() => (window.fixture.rejectOnce = true));
    await field(first, 'apply').click();
    await changes(stage, () =>
      document.querySelector('[data-lan=state]').textContent.includes('Previous stream settings'),
    );
    assert.match(await field(first, 'active-profile').innerText(), /UHD 4K.*60 fps/);
    await field(first, 'apply').click();
    await changes(a, () => document.querySelector('#stream-profile').textContent.includes('24 fps'));
    assert.match(await field(second, 'active-profile').innerText(), /UHD 4K.*60 fps/);
    await stage.evaluate(() => (window.fixture.black = true));
    for (const p of [a, b])
      await changes(
        p,
        () =>
          document.querySelector('#screen').dataset.signal === 'black' &&
          document.querySelector('#screen').dataset.timing === 'off',
      );
    let uhdReading;
    if (process.env.PRISM_TEST_UHD === '1') {
      await field(first, 'end').click();
      await field(stage, 'profile').selectOption('3');
      await field(stage, 'fps').selectOption('24');
      await field(stage, 'delay').selectOption('0');
      await field(stage.locator('.lan-session').first(), 'apply').click();
      await changes(b, () => document.querySelector('#stream-profile').textContent.includes('24 fps'));
      await stage.evaluate(() => {
        const f = window.fixture;
        f.master.width = 3840;
        f.master.height = 2160;
        f.black = false;
      });
      await changes(
        b,
        () =>
          document.querySelector('#measurements').textContent.includes('3840 × 2160 decoded') &&
          document.querySelector('#screen').dataset.signal === 'live',
      );
      uhdReading = await b.locator('#measurements').evaluate(
        (el) =>
          new Promise((resolve, reject) => {
            let intervals = 0;
            const timer = setTimeout(() => {
              observer.disconnect();
              reject(Error('UHD telemetry stopped'));
            }, 6000);
            const observer = new MutationObserver(() => {
              if (!el.textContent.includes('3840 × 2160 decoded')) return;
              if (++intervals < 2) return;
              clearTimeout(timer);
              observer.disconnect();
              resolve({ text: el.textContent, mode: el.dataset.mode });
            });
            observer.observe(el, { childList: true });
          }),
      );
    }
    await Promise.all([stage.close(), a.close(), b.close()]);
    await showRoundTrip(browser);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        requested: 'UHD 4K 60 fps / 45 Mbps',
        received: readings,
        uhdReading,
        source: '320 × 180',
        firstColor,
        markSkewMs: markSkew,
        videoSkewMs: videoSkew,
        observedVideoDelaysMs: ages,
        peerIsolation: true,
        rollback: true,
        blackout: true,
        showRoundTrip: true,
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
