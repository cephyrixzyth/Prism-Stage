// Run against a locally served Prism Stage with Playwright available.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1050, height: 900 } });
    await p.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const report = await p.evaluate(async () => {
      const { defaultGuide, validateGuide, drawGuide, mountGuideEditor } = await import(
        './guide-path.js'
      );
      const must = (v, n) => {
          if (!v) throw Error(n);
        },
        cv = (w, h) => {
          const n = document.createElement('canvas');
          n.width = w;
          n.height = h;
          return n;
        };
      const dims = [480, 270],
        source = cv(...dims),
        s = source.getContext('2d');
      s.fillStyle = '#fa500a';
      s.fillRect(70, 105, 330, 60);
      s.fillStyle = '#28f5d5';
      s.fillRect(330, 55, 55, 155);
      const snap = (guide, custom) => {
        const canvas = cv(...dims),
          g = canvas.getContext('2d');
        g.translate(240, 135);
        drawGuide(g, custom ?? source, guide, 480, 270);
        return g.getImageData(0, 0, 480, 270).data;
      };
      const diff = (a, b) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 4)
          if (
            Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 3] - b[i + 3]) >
            20
          )
            n++;
        return n;
      };
      must(diff(s.getImageData(0, 0, 480, 270).data, snap(defaultGuide())) === 0, 'disabled identity');
      const base = validateGuide({
        ...defaultGuide(),
        enabled: true,
        count: 6,
        size: 0.12,
        matte: 'source',
        taper: 0,
      });
      const a = snap(base),
        lit = Array.from({ length: 480 * 270 }, (_, i) => a[i * 4 + 3]).filter((x) => x > 64).length;
      must(lit > 600, 'stamping empty');
      const tangent = diff(a, snap({ ...base, orient: false })),
        travel = diff(a, snap({ ...base, travel: 0.18 })),
        taper = diff(a, snap({ ...base, taper: 0.8 })),
        curves = diff(a, snap({ ...base, curve: 'linear' })),
        loop = diff(a, snap({ ...base, closed: true }));
      must(
        [tangent, travel, taper, curves, loop].every((n) => n > 150),
        'guide controls change real pixels ' + [tangent, travel, taper, curves, loop],
      );
      const mark = cv(480, 270),
        m = mark.getContext('2d');
      m.fillStyle = 'white';
      m.fillRect(180, 104, 120, 62);
      const horizontal = {
        ...base,
        count: 4,
        size: 0.06,
        orient: false,
        curve: 'linear',
        points: [
          { x: -0.42, y: 0 },
          { x: -0.41, y: 0 },
          { x: 0.42, y: 0 },
        ],
      };
      const line = snap(horizontal, mark);
      let runs = [],
        run = null;
      for (let x = 0; x < 480; x++) {
        const hit = line[(135 * 480 + x) * 4 + 3] > 100;
        if (hit && run === null) run = x;
        if (!hit && run !== null) {
          runs.push((run + x - 1) / 2);
          run = null;
        }
      }
      must(
        runs.length === 4 &&
          Math.max(...runs.slice(1).map((v, i) => Math.abs(v - runs[i] - 100.8))) <= 1,
        'arc spacing ' + runs,
      );
      const solid = cv(...dims);
      solid.getContext('2d').fillRect(0, 0, 480, 270);
      const feathered = diff(
        snap({ ...base, matte: 'source' }, solid),
        snap({ ...base, matte: 'feather' }, solid),
      );
      must(feathered > 500, 'feather mask');
      const openSingle = {
        ...base,
        count: 1,
        curve: 'linear',
        points: [
          { x: -0.4, y: 0 },
          { x: 0.4, y: 0 },
        ],
      };
      must(diff(snap(openSingle), snap({ ...openSingle, travel: 1 })) > 100, 'single-stamp travel');
      for (const bad of [
        {
          ...base,
          points: [
            { x: 0, y: 0 },
            { x: 0, y: 0 },
          ],
        },
        { ...base, count: 1.6 },
        { ...base, closed: true, points: openSingle.points },
      ]) {
        let rejected = false;
        try {
          validateGuide(bad);
        } catch {
          rejected = true;
        }
        must(rejected, 'invalid guide accepted');
      }
      document.body.replaceChildren();
      const host = document.createElement('div');
      host.style.width = '620px';
      document.body.append(host);
      window.guideModel = defaultGuide();
      window.unmount = mountGuideEditor(host, window.guideModel, (v) => (window.guideModel = v));
      return { lit, tangent, travel, taper, curves, loop, feathered, centers: runs };
    });
    await p.getByLabel('Distribute along guide').check();
    await p.getByLabel('Guide shape').selectOption('Loop');
    assert.equal(await p.evaluate(() => window.guideModel.closed), true);
    const c = p.locator('.gp-plane'),
      rect = await c.boundingBox();
    const before = await p.evaluate(() => window.guideModel.points[0]);
    const x = rect.x + rect.width * (0.5 + before.x * 0.89),
      y = rect.y + rect.height * (0.5 + before.y * 0.89);
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 48, y + 17, { steps: 4 });
    await p.mouse.up();
    const moved = await p.evaluate(() => window.guideModel.points[0]);
    assert.ok(Math.abs(moved.x - before.x) > 0.05);
    await c.focus();
    await c.press('Shift+ArrowRight');
    const nudged = await p.evaluate(() => window.guideModel.points[0].x);
    assert.ok(Math.abs(nudged - moved.x - 0.05) < 0.0001);
    await p.getByRole('button', { name: 'Insert point' }).click();
    assert.equal(await p.evaluate(() => window.guideModel.points.length), 7);
    await p.getByRole('button', { name: 'Remove point' }).click();
    await p.getByLabel('Stamp count').fill('21');
    await p.getByLabel('Stamp count').press('Tab');
    assert.equal(await p.evaluate(() => window.guideModel.count), 21);
    await p.evaluate(() => window.unmount());
    assert.equal(await p.locator('.gp-editor').count(), 0);
    console.log('Guide path smoke passed', report);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
