// Exercises real Workshop history, composition aspect and local-only raster import.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 900 } });
    const error = [];
    page.on('pageerror', (e) => error.push(e.message));
    page.setDefaultTimeout(40000);
    await page.goto(process.env.PRISM_URL || 'http://127.0.0.1:4863/');
    await page.locator('[data-page=workshop]').click();
    const w = (n) => page.locator('[data-w="' + n + '"]');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const storedGuide = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('prism-stage.workshop.v1')).model.layers[0].guide,
      );
    const waitForCount = (n) =>
      page.waitForFunction(
        (n) =>
          JSON.parse(localStorage.getItem('prism-stage.workshop.v1'))?.model.layers[0].guide?.points
            .length === n,
        n,
      );
    await w('new').click();
    await page.locator('[data-tab=surface]').click();
    const aspect = page.getByLabel('Composition aspect');
    await aspect.selectOption('9:16');
    await page.getByLabel('Distribute along guide').check();
    await page.getByLabel('Guide shape').selectOption('Loop');
    await waitForCount(6);
    const original = await storedGuide();
    await page.locator('.gp-trace summary').click();
    const upload = async (mode) => {
      const encoded = await page.evaluate((mode) => {
        const c = document.createElement('canvas');
        c.width = 96;
        c.height = 48;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#eee';
        ctx.fillRect(0, 0, c.width, c.height);
        if (mode === 'ridge') {
          ctx.fillStyle = '#111';
          for (let x = 0; x < 96; x++)
            if (x < 36 || x >= 60) ctx.fillRect(x, 8 + Math.floor(x / 4), 1, 2);
        }
        return c.toDataURL('image/png').split(',')[1];
      }, mode);
      await page.getByLabel('Local reference image').setInputFiles({
        name: mode + '.png',
        mimeType: 'image/png',
        buffer: Buffer.from(encoded, 'base64'),
      });
    };
    await upload('flat');
    await page.getByText('The image has too little contrast to trace.').waitFor();
    assert.ok(await button('Apply trace').isDisabled());
    assert.deepEqual(await storedGuide(), original);
    await page.getByLabel('Trace polarity').selectOption('dark');
    await upload('ridge');
    await page.getByText('ridge.png · 12 guide points').waitFor();
    assert.deepEqual(await storedGuide(), original, 'preview must leave the working layer unchanged');
    const image = page.getByRole('img', { name: 'Image trace preview' });
    await aspect.selectOption('32:9');
    assert.equal(await image.evaluate((cv) => cv.width / cv.height), 32 / 9, 're-fit open preview');
    await aspect.selectOption('9:16');
    await page.getByText('ridge.png · 12 guide points').waitFor();
    const preview = await image.evaluate((canvas) => {
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let teal = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] < 150 && data[i + 1] > 170 && data[i + 2] > 150) teal++;
      return { teal, w: canvas.width, h: canvas.height };
    });
    assert.ok(preview.teal > 30);
    assert.equal(preview.w / preview.h, 9 / 16);
    await button('Apply trace').click();
    await waitForCount(12);
    const traced = await storedGuide();
    assert.equal(traced.closed, false);
    assert.ok(traced.points[0].x < -0.44 && traced.points[0].y > -0.14 && traced.points.at(-1).y > 0);
    for (const k of ['size', 'count', 'travel', 'taper', 'orient', 'matte', 'curve', 'tension'])
      assert.equal(original[k], traced[k], k);
    assert.ok(!JSON.stringify(traced).includes('ridge.png'));
    await w('undo').click();
    await waitForCount(6);
    assert.deepEqual(await storedGuide(), original);
    await w('redo').click();
    await waitForCount(12);
    assert.deepEqual(await storedGuide(), traced);
    await page.getByLabel('Guide point', { exact: true }).selectOption('3');
    const point = page.getByLabel('Point Y', { exact: true });
    await point.fill('0.19');
    await point.press('Tab');
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('prism-stage.workshop.v1')).model.layers[0].guide.points[3]
          .y === 0.19,
    );
    assert.deepEqual(error, []);
    console.log('Trace Workshop passed', {
      points: traced.points.length,
      preview,
      undoRestored: original.closed,
    });
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
