// Start the local studio first (python3 launch.py --no-browser).
// The studio and receiver use their normal controls and an actual WebRTC connection.
// The paused program canvas receives two test colors so codec-tolerant pixel checks
// can distinguish crop, feather, blackout and calibration independently of a preset.
const assert = require('node:assert/strict');
const { waitForStudio } = require('./readiness.cjs');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');

const studioURL = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const lanIP = process.env.PRISM_LAN_IP;
const timeout = 20000;

async function changeNumber(locator, value) {
  await locator.fill(String(value));
  await locator.press('Tab');
}

async function signalState(receiver, expected) {
  await receiver.waitForFunction(
    (state) => document.querySelector('#screen').dataset.signal === state,
    expected,
    { timeout },
  );
}

async function expectColor(receiver, expected, tolerance = 22) {
  await receiver.waitForFunction(
    ({ expected, tolerance }) => {
      const canvas = document.querySelector('#screen canvas');
      const rgb = canvas
        .getContext('2d')
        .getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
      return expected.every((n, i) => Math.abs(n - rgb[i]) <= tolerance);
    },
    { expected, tolerance },
    { timeout },
  );
}

async function readPairingCode(page, field) {
  await page.waitForFunction((selector) => document.querySelector(selector)?.value.length > 0, field, {
    timeout,
  });
  return page.locator(field).inputValue();
}

async function run() {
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
    const context = await browser.newContext({ viewport: { width: 960, height: 620 } });
    const stage = await context.newPage();
    const receiver = await context.newPage();
    const errors = [];
    for (const page of [stage, receiver]) page.on('pageerror', (error) => errors.push(error.message));
    // Hold the stage's animation callbacks on demand. Chromium continues the
    // real media and data connection during this simulated render-loop stall.
    await stage.addInitScript(() => {
      const nativeRequest = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => {
        const dispatch = (timestamp) => {
          if (window.prismTestStallFrames) nativeRequest(dispatch);
          else callback(timestamp);
        };
        return nativeRequest(dispatch);
      };
    });
    await Promise.all([stage.goto(studioURL), receiver.goto(new URL('receiver.html', studioURL).href)]);
    await waitForStudio(stage);
    await stage.locator('#play').click();
    await stage.getByRole('button', { name: 'Resume animation' }).waitFor();
    await stage.locator('#program').evaluate((canvas) => {
      const ctx = canvas.getContext('2d'),
        half = canvas.width / 2;
      ctx.fillStyle = '#f03a29';
      ctx.fillRect(0, 0, half, canvas.height);
      ctx.fillStyle = '#18e948';
      ctx.fillRect(half, 0, half, canvas.height);
    });
    const navigate = (name) => stage.locator('[data-page="' + name + '"]').click();
    await navigate('mapping');
    await stage.locator('[data-role="layout"]').selectOption('pair');
    await changeNumber(stage.locator('[data-role="overlap"]'), 0);
    await stage.locator('[data-act="layout"]').click();
    await stage.locator('[data-role="output"]').selectOption('1');
    await stage.locator('.lan-panel > summary').click();
    await receiver.waitForFunction(
      () => typeof document.querySelector('#accept').onclick === 'function',
    );
    if (lanIP) {
      await stage.locator('.lan-address summary').click();
      await stage.locator('[data-lan="address"]').fill(lanIP);
      await receiver.locator('.lan-address summary').click();
      await receiver.locator('#address').fill(lanIP);
    }
    await stage.locator('[data-lan="pair"]').click();
    await receiver.locator('#offer').fill(await readPairingCode(stage, '[data-lan="offer"]'));
    await receiver.locator('#accept').click();
    await stage.locator('[data-lan="answer"]').fill(await readPairingCode(receiver, '#answer'));
    await stage.locator('[data-lan="connect"]').click();
    try {
      await signalState(receiver, 'live');
    } catch (error) {
      const note = await receiver.locator('#state').innerText();
      throw new Error(
        'LAN pairing failed (' +
          note +
          '). On networks without mDNS, set PRISM_LAN_IP to this test computer’s private IPv4 address.',
        { cause: error },
      );
    }
    await expectColor(receiver, [24, 233, 72]);
    // The receiver crops the master bars to their right half. The red/blue boundary
    // is at x=.50 until the center mesh point moves it across our probe at .58.
    await stage.locator('[data-extra="pattern"]').selectOption('bars');
    await stage.locator('[data-role="grid"]').check();
    const meshProbe = (red) =>
      receiver.waitForFunction(
        (expectRed) => {
          const c = document.querySelector('#screen canvas'),
            d = c.getContext('2d').getImageData(c.width * 0.58, c.height * 0.5, 1, 1).data;
          return expectRed ? d[0] > 220 && d[2] < 20 : d[2] > 220 && d[0] < 20;
        },
        red,
        { timeout },
      );
    await meshProbe(false);
    await stage.locator('[data-extra="tool"]').selectOption('mesh');
    await stage.locator('[data-extra="use-mesh"]').check();
    await stage.locator('[data-extra="point"]').selectOption('4');
    await changeNumber(stage.locator('[data-extra="x"]'), 67);
    await meshProbe(true);
    await stage.locator('[data-extra="tool"]').selectOption('mask');
    await stage.locator('[data-extra="new-mask"]').click();
    await expectColor(receiver, [0, 0, 0], 0);
    await stage.locator('[data-extra="delete-mask"]').click();
    await meshProbe(true);
    await stage.locator('[data-tone="red"]').evaluate((input) => {
      input.value = '.5';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await receiver.waitForFunction(() =>
      document.querySelector('#screen canvas').style.filter.includes('prism-calibration-tone'),
    );
    await stage.locator('[data-tone="red"]').evaluate((input) => {
      input.value = '1';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await stage.locator('[data-extra="tool"]').selectOption('mesh');
    await stage.locator('[data-extra="use-mesh"]').uncheck();
    await stage.locator('[data-extra="tool"]').selectOption('perspective');
    await stage.locator('[data-extra="pattern"]').selectOption('grid');
    await stage.locator('[data-role="grid"]').uncheck();
    await changeNumber(stage.locator('[data-crop="0"]'), 0);
    await expectColor(receiver, [240, 58, 41]);
    await changeNumber(stage.locator('[data-axis="0"]'), 12);
    await stage.locator('[data-edge="left"]').evaluate((input) => {
      input.value = '40';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await receiver.waitForFunction(
      () => {
        const c = document.querySelector('#screen canvas');
        const matrix = new DOMMatrix(getComputedStyle(c).transform);
        const r = c.getContext('2d').getImageData(0, c.height >> 1, 1, 1).data[0];
        return matrix.m41 > innerWidth * 0.1 && r < 80;
      },
      null,
      { timeout },
    );

    await navigate('stage');
    await stage.locator('#blackout').click();
    await signalState(receiver, 'black');
    await expectColor(receiver, [0, 0, 0], 0);
    await stage.locator('#blackout').click();
    await signalState(receiver, 'live');
    await navigate('mapping');
    await stage.locator('[data-role="grid"]').check();
    await receiver.waitForFunction(
      () => {
        const canvas = document.querySelector('#screen canvas');
        const x = canvas.width >> 1;
        const pixels = canvas.getContext('2d').getImageData(x, 0, canvas.width - x, canvas.height).data;
        let gridBackground = 0,
          goldLines = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i],
            g = pixels[i + 1],
            b = pixels[i + 2];
          if (Math.abs(r - 16) < 3 && Math.abs(g - 22) < 3 && Math.abs(b - 19) < 3) gridBackground++;
          if (r > 180 && g > 135 && g < r && b < 175) goldLines++;
        }
        return gridBackground > pixels.length / 8 && goldLines > 8;
      },
      null,
      { timeout },
    );

    await receiver.locator('#project').click();
    await receiver.waitForFunction(() => document.body.classList.contains('projecting'));
    await stage.evaluate(() => {
      window.prismTestStallFrames = true;
    });
    try {
      await signalState(receiver, 'black');
      await expectColor(receiver, [0, 0, 0], 0);
      assert.equal(await receiver.locator('#pair-console').isVisible(), false);
    } finally {
      await stage.evaluate(() => {
        window.prismTestStallFrames = false;
      });
    }
    await signalState(receiver, 'live');
    await stage.locator('[data-lan="end"]').click();
    await signalState(receiver, 'black');
    await expectColor(receiver, [0, 0, 0], 0);
    assert.deepEqual(errors, []);
    console.log(
      'Network smoke test passed. Real studio pairing, crop, pin, mesh, polygon, color filter, patterns, feather, blackout, heartbeat recovery and disconnect verified.',
    );
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
