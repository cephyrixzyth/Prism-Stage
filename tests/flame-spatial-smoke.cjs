const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(35000);
    const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
    await page.goto(new URL('guide.html', base).href);
    const report = await page.evaluate(async () => {
      const { flameLab, exportFlameXml, importFlameXml, renderFlameStill } = await import(
        './flame-lab.js'
      );
      const { createFlamePlayer, parseFlame } = await import('./flame-import.js');
      const { defaultBinding } = await import('./flame-spatial.js');
      const src = await (await fetch('examples/folded-lantern.flame')).text();
      const s = importFlameXml(src);
      const must = (v, msg) => {
        if (!v) throw Error(msg);
      };
      const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      must(s.camera.pitch === 28 && s.camera.bank === 22 && s.camera.yaw === -12, 'JWF camera units');
      const classic = parseFlame(src);
      const make = () => {
        const c = document.createElement('canvas');
        c.width = 288;
        c.height = 176;
        return c;
      };
      const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const frame = (setting, anim = {}) => {
        const cv = make(),
          p = flameLab.createPlayer(cv, setting);
        for (let k = 0; k < 10; k++) p.render(0, { scale: 0.5, motion: 0, intensity: 0.5 }, {}, anim);
        const b = pixels(cv);
        p.dispose();
        return b;
      };
      const diff = (a, b) => {
        let changed = 0;
        for (let i = 0; i < a.length; i += 4)
          if (
            Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) >
            22
          )
            changed++;
        return changed;
      };
      const lit = (a) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] > 96) n++;
        return n;
      };
      const orig = frame(s),
        makeEdit = (fn) => {
          const next = structuredClone(s);
          fn(next);
          return frame(next);
        };
      const report = {
        lit: lit(orig),
        yaw: diff(orig, frame(s, { yaw: 42 })),
        pitch: diff(orig, frame(s, { pitch: -30 })),
        perspective: diff(orig, frame(s, { perspective: 0.62 })),
        bank: diff(orig, frame(s, { bank: -45 })),
        depth: diff(
          orig,
          makeEdit((v) =>
            v.layers[0].transforms.forEach((f) => {
              delete f.yzCoefs;
              delete f.zxCoefs;
            }),
          ),
        ),
        variation: diff(
          orig,
          makeEdit(
            (v) =>
              (v.layers[0].transforms[2].variations = [
                ['linear3D', 0.82],
                ['ztranslate', 0.24],
              ]),
          ),
        ),
      };
      const g = structuredClone(s);
      g.layers[0].transforms[0].binding = defaultBinding();
      report.orbitBinding = diff(orig, frame(g));
      const remap = structuredClone(g);
      remap.layers[0].transforms[0].binding.target = 'z';
      report.axis = diff(frame(g), frame(remap));
      const final = structuredClone(s);
      final.layers[0].final = {
        ...structuredClone(s.layers[0].transforms[0]),
        coefs: [1, 0, 0, 1, 0, 0],
        yzCoefs: [1, 0, 0, 1, 0, 0],
        binding: defaultBinding(),
      };
      const unboundFinal = structuredClone(final);
      delete unboundFinal.layers[0].final.binding;
      report.finalBinding = diff(frame(unboundFinal), frame(final));
      must(eq(importFlameXml(exportFlameXml(g)), flameLab.validate(g)), '3D and guide XML round trip');
      const small = make(),
        classicP = createFlamePlayer(small, classic);
      for (let k = 0; k < 8; k++) classicP.render(0, { scale: 0.5, motion: 0, intensity: 0.5 }, {});
      report.classicLit = lit(pixels(small));
      const still = await renderFlameStill(
          g,
          288,
          176,
          () => {},
          () => false,
          6,
        ),
        flat = await renderFlameStill(
          { ...g, camera: { ...g.camera, pitch: 0, bank: 0, yaw: 0 } },
          288,
          176,
          () => {},
          () => false,
          6,
        );
      report.still = diff(pixels(still), pixels(flat));
      for (const [k, n] of Object.entries(report)) must(n > 180, k + ' pixels: ' + n);
      for (const key of ['cam_dof', 'solid_rendering_enabled', 'cam_zdimish']) {
        let rejected = false;
        try {
          parseFlame(src.replace('<flame ', '<flame ' + key + '="1" '));
        } catch (e) {
          rejected = e.message.includes(key);
        }
        must(rejected, 'unsupported ' + key);
      }
      for (const [field, value] of [
        ['stereo3d_mode', 'ANAGLYPH'],
        ['preserve_z', '.5'],
      ]) {
        let message = '';
        try {
          parseFlame(src.replace('<flame ', '<flame ' + field + '="' + value + '" '));
        } catch (error) {
          message = error.message;
        }
        must(message.includes(field), 'invalid flag ' + field);
      }
      const example = await (await fetch('examples/lantern-orbit-guide.flame')).text();
      must(
        importFlameXml(example).layers[0].transforms[0].binding.points.length === 4,
        'bound example',
      );
      return report;
    });
    await page.goto(base);
    await page.locator('[data-page=workshop]').click();
    const w = (k) => page.locator('[data-w="' + k + '"]'),
      b = (name) => page.getByRole('button', { name, exact: true });
    await w('engine').selectOption('flame');
    await w('new').click();
    await b('Camera & file').click();
    await page
      .locator('.fl-editor input[type=file]')
      .setInputFiles(path.resolve(__dirname, '../examples/folded-lantern.flame'));
    await page.getByText('Imported folded-lantern.flame.').waitFor();
    assert.equal(await page.getByLabel('Camera pitch °', { exact: true }).inputValue(), '28');
    await b('Transforms').click();
    await page.getByLabel('Affine stage').selectOption('yzCoefs');
    const z = page.getByLabel('Origin Z', { exact: true });
    await z.fill('0.73');
    await z.press('Tab');
    await b('Add orbit guide').click();
    await page.getByLabel('Guide sample coordinate').selectOption('z');
    await page.getByLabel('Guide output axes').selectOption('z');
    await page.getByLabel('Guide Z', { exact: true }).fill('1.4');
    await page.getByLabel('Guide Z', { exact: true }).press('Tab');
    await b('Insert guide point').click();
    await b('Camera & file').click();
    const dl = page.waitForEvent('download');
    await b('Export flame XML').click();
    const file = await dl;
    const xml = await fs.readFile(await file.path(), 'utf8');
    assert.match(xml, /prism_binding=/);
    const state = await page.evaluate(async (text) => {
      const { importFlameXml } = await import('./flame-lab-model.js');
      return importFlameXml(text);
    }, xml);
    assert.equal(state.layers[0].transforms[0].yzCoefs[5], 0.73);
    assert.equal(state.layers[0].transforms[0].binding.points[0][2], 1.4);
    assert.equal(state.layers[0].transforms[0].binding.points.length, 5);
    await page.waitForFunction(() => document.querySelector('[data-w=take]').disabled === false);
    await w('take').click();
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('prism-stage.workshop.v1'))?.model.layers[0].settings.layers[0]
          .transforms[0].binding?.driver === 'z',
    );
    console.log('Flame spatial Workshop and pixel checks passed', report);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
