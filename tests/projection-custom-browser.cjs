// Use the real studio, show file, projector popup and a locally paired WebRTC receiver.
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/',
  ip = process.env.PRISM_LAN_IP || '127.0.0.1';
const selector = (page, key) => page.locator('[data-role="' + key + '"]');
async function exportShow(stage) {
  const [download] = await Promise.all([
    stage.waitForEvent('download'),
    stage.locator('#save').click(),
  ]);
  return JSON.parse(await fs.readFile(await download.path(), 'utf8'));
}
async function pause(stage) {
  await stage.locator('[data-page=stage]').click();
  const play = stage.locator('#play');
  if ((await play.getAttribute('aria-label')) === 'Pause animation') await play.click();
  await stage.locator('[data-page=mapping]').click();
}
async function paint(stage, columns, rows, phase) {
  return stage.locator('#program').evaluate(
    (cv, { columns, rows, phase }) => {
      const ctx = cv.getContext('2d'),
        colors = [];
      for (let i = 0; i < columns * rows; i++) {
        const rgb = [
          (38 + 47 * i + phase * 103) % 240,
          (61 + 63 * Math.floor(i / columns) + phase * 48) % 245,
          (47 + 53 * (i % columns) + phase * 107) % 250,
        ];
        colors.push(rgb);
        ctx.fillStyle = 'rgb(' + rgb.join(',') + ')';
        const x = Math.round(((i % columns) * cv.width) / columns),
          y = Math.round((Math.floor(i / columns) * cv.height) / rows);
        ctx.fillRect(x, y, Math.ceil(cv.width / columns), Math.ceil(cv.height / rows));
      }
      return colors;
    },
    { columns, rows, phase },
  );
}
async function pixels(view, selector, rgb, tolerance) {
  await view.waitForFunction(
    ({ selector, rgb, tolerance }) => {
      const c = document.querySelector(selector);
      if (!c?.width) return false;
      const ctx = c.getContext('2d');
      return [
        [0.3, 0.3],
        [0.5, 0.5],
        [0.7, 0.7],
      ].every(([x, y]) => {
        const px = ctx.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data;
        return rgb.every((v, k) => Math.abs(px[k] - v) <= tolerance);
      });
    },
    { selector, rgb, tolerance },
    { timeout: 30000 },
  );
}
async function pair(stage, receiver) {
  await stage.locator('.lan-panel > summary').click();
  await stage.locator('.lan-address summary').click();
  await stage.locator('[data-lan=address]').fill(ip);
  await receiver.goto(new URL('receiver.html', base).href);
  await receiver.locator('.lan-address summary').click();
  await receiver.locator('#address').fill(ip);
  await stage.locator('[data-lan=pair]').click();
  await stage.waitForFunction(() => !!document.querySelector('[data-lan=offer]')?.value);
  await receiver.locator('#offer').fill(await stage.locator('[data-lan=offer]').inputValue());
  await receiver.locator('#accept').click();
  await receiver.waitForFunction(() => !!document.querySelector('#answer').value);
  await stage.locator('[data-lan=answer]').fill(await receiver.locator('#answer').inputValue());
  await stage.locator('[data-lan=connect]').click();
  await receiver.waitForFunction(
    () => document.querySelector('#screen').dataset.signal === 'live',
    null,
    { timeout: 30000 },
  );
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
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    const stage = await context.newPage(),
      receiver = await context.newPage(),
      errors = [];
    const track = (p) => p.on('pageerror', (e) => errors.push(e.message));
    track(stage);
    track(receiver);
    await stage.goto(base);
    await pause(stage);
    const role = (k) => selector(stage, k),
      apply = stage.locator('[data-act=layout]');
    const draft = async (columns, rows, count, overlap) => {
      await role('layout').selectOption('custom');
      await role('custom-columns').fill(String(columns));
      await role('custom-rows').fill(String(rows));
      await role('custom-count').selectOption(String(count));
      await role('overlap').fill(String(overlap));
    };
    await draft(3, 2, 5, 10);
    assert.deepEqual(await role('custom-tiles').locator('span').allTextContents(), [
      '1',
      '2',
      '3',
      '4',
      '5',
      '',
    ]);
    assert.equal(await role('routing-rows').locator('tr').count(), 1);
    await apply.click();
    const rows = role('routing-rows').locator('tr');
    assert.equal(await rows.count(), 5);
    assert.match(await rows.nth(4).innerText(), /Row 2 · column 2/);
    await role('output').selectOption('4');
    const show = await exportShow(stage);
    assert.deepEqual(show.projection.custom, { columns: 3, rows: 2, count: 5 });
    assert.equal(show.projection.outputs[4].feather.right, 0);
    assert.equal(show.projection.outputs[2].feather.bottom, 0);
    await role('custom-columns').fill('16');
    await role('custom-rows').fill('16');
    assert.ok(await apply.isDisabled());
    assert.equal(await rows.count(), 5);
    await draft(3, 2, 5, 10);
    const [popup] = await Promise.all([
      stage.waitForEvent('popup'),
      stage.locator('[data-act=open]').click(),
    ]);
    track(popup);
    await popup.setViewportSize({ width: 300, height: 180 });
    const colors = await paint(stage, 3, 2, 0);
    await pixels(popup, '#mapped-frame', colors[4], 3);
    await pair(stage, receiver);
    await pixels(receiver, '#screen canvas', colors[4], 20);
    await draft(1, 5, 5, 0);
    await apply.click();
    assert.match(await rows.nth(4).innerText(), /Row 5 · column 1/);
    const stack = await paint(stage, 1, 5, 1);
    await Promise.all([
      pixels(popup, '#mapped-frame', stack[4], 3),
      pixels(receiver, '#screen canvas', stack[4], 20),
    ]);
    await stage
      .locator('#show-file')
      .setInputFiles({
        name: 'five-output-wall.prism',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(show)),
      });
    await stage.waitForFunction(
      () =>
        document.querySelector('[data-role=custom-columns]').value === '3' &&
        document.querySelector('[data-role=custom-count]').value === '5',
    );
    const restored = await exportShow(stage);
    assert.deepEqual(restored.projection, show.projection);
    await pause(stage);
    const final = await paint(stage, 3, 2, 2);
    await Promise.all([
      pixels(popup, '#mapped-frame', final[4], 3),
      pixels(receiver, '#screen canvas', final[4], 20),
    ]);
    await draft(1, 1, 1, 0);
    const closed = popup.waitForEvent('close');
    await apply.click();
    await closed;
    await receiver.waitForFunction(
      () =>
        document.querySelector('#screen').dataset.signal === 'black' &&
        document.querySelector('#project').disabled,
    );
    assert.deepEqual(errors, []);
    console.log(
      'Verified a five-output partial 3 × 2 wall and 1 × 5 stack, preview and validation, row-major routing, retained live popup and WebRTC peer, show-file round trip, 18 pixel probes, and removed-route disconnect.',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
