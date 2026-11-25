// Run with a local Prism server and the same browser variables as the flame workshop smoke.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
  const b = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const page = await b.newPage();
    await page.goto(new URL('guide.html', base).href);
    const report = await page.evaluate(async () => {
      const { flameLab, importFlameXml, exportFlameXml, renderFlameStill } = await import(
        './flame-lab.js'
      );
      const { flamePoseAt } = await import('./flame-lab-model.js');
      const { parseFlame, createFlamePlayer } = await import('./flame-import.js');
      const source = await (await fetch('examples/tidal-helix.prism.flame')).text();
      const s = importFlameXml(source),
        clone = structuredClone;
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const require = (ok, reason) => {
        if (!ok) throw Error(reason);
      };
      const make = () => {
        const c = document.createElement('canvas');
        c.width = 240;
        c.height = 144;
        return c;
      };
      const read = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const live = (v) => {
        const c = make(),
          p = flameLab.createPlayer(c, v);
        for (let i = 0; i < 9; i++) p.render(0, { motion: 0, intensity: 0.5, scale: 0.5 }, {});
        p.dispose();
        return read(c);
      };
      const still = async (v) =>
        read(
          await renderFlameStill(
            v,
            240,
            144,
            () => {},
            () => false,
            8,
          ),
        );
      const diff = (a, b, threshold = 20) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 4)
          if (
            Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) >
            threshold
          )
            n++;
        return n;
      };
      const output = live(s),
        off = clone(s),
        independent = clone(s);
      delete off.layers[0].transforms[0].expression.z;
      independent.layers[0].transforms[0].expression.x = 'x';
      independent.layers[0].transforms[0].expression.y = 'y';
      const report = {
        liveDepth: diff(output, live(off)),
        inputDepth: diff(output, live(independent)),
        stillDepth: diff(await still(s), await still(off)),
      };
      async function firstOfflineFrame(settings) {
        const { newArt, newLayer, prepareArtwork, createArtworkPlayer } = await import('./artwork.js');
        const { renderSequence } = await import('./frame-export.js');
        const model = newArt(),
          layer = await newLayer('flame');
        layer.settings = settings;
        model.layers = [layer];
        const archive = await renderSequence({
          prepare: prepareArtwork,
          makePlayer: createArtworkPlayer,
          model,
          width: 320,
          fps: 12,
          from: 0,
          to: 1 / 12,
          name: 'depth',
          progress() {},
          cancelled() {
            return false;
          },
        });
        const bytes = await archive.arrayBuffer(),
          view = new DataView(bytes);
        require(view.getUint32(0, true) === 0x04034b50, 'Expected PNG sequence');
        const offset = 30 + view.getUint16(26, true) + view.getUint16(28, true);
        const png = bytes.slice(offset, offset + view.getUint32(18, true));
        const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
        const target = make();
        target.width = bitmap.width;
        target.height = bitmap.height;
        target.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        return read(target);
      }
      report.offlinePng = diff(await firstOfflineFrame(s), await firstOfflineFrame(off));
      const zero = clone(off);
      zero.layers[0].transforms[0].expression.z = '0';
      require(diff(live(off), live(zero), 0) === 0, 'Legacy absent Z must add zero');
      const identity = clone(s),
        regular = identity.layers[0].transforms[0];
      const expr = { ...regular.expression, x: 'x', y: 'y', z: 'z', weight: 1 };
      regular.expression = expr;
      const native = clone(identity),
        stock = native.layers[0].transforms[0];
      delete stock.expression;
      stock.variations = [['linear3D', 1]];
      require(diff(live(identity), live(native), 0) ===
        0, 'XYZ identity must exactly reproduce stock linear3D');
      const f = clone(s);
      f.layers[0].final = {
        ...clone(regular),
        coefs: [1, 0, 0, 1, 0, 0],
        post: [1, 0, 0, 1, 0, 0],
        speed: 0,
        expression: { ...expr, z: 'z + .65 * sin(3 * x)' },
      };
      delete f.layers[0].final.yzCoefs;
      const finalFlat = clone(f);
      finalFlat.layers[0].final.expression.z = 'z';
      report.finalDepth = diff(live(f), live(finalFlat));
      const moved = clone(f);
      moved.morph.amount = 0.4;
      moved.morph.endLayers = clone(f.layers);
      moved.morph.endLayers[0].transforms[0].expression.z = 'z - a * cos(y)';
      moved.morph.endLayers[0].final.expression.params.d = 0.53;
      const mid = flamePoseAt(moved).layers[0];
      require(mid.transforms[0].expressionMix.length === 2 &&
        mid.final.expression.z ===
          f.layers[0].final.expression
            .z, 'Interpolate matching XYZ sources and mix different Z outputs');
      const xml = exportFlameXml(moved, { prismExpressions: true }),
        restored = importFlameXml(xml);
      require(same(
        restored,
        flameLab.validate(moved),
      ), 'Round trip active morph endpoints, XYZ formula and binding');
      require(diff(await still(moved), await still(restored), 0) ===
        0, 'Morph still changed in Prism XML round-trip');
      const plain = parseFlame(source),
        classicCanvas = make(),
        classic = createFlamePlayer(classicCanvas, plain);
      for (let i = 0; i < 8; i++) classic.render(0, { motion: 0, intensity: 0.5, scale: 0.5 }, {});
      report.classicLit = read(classicCanvas).filter((v, i) => i % 4 === 0 && v > 45).length;
      for (const [key, count] of Object.entries(report))
        require(count > 200, key + ' affected ' + count + ' pixels');
      for (const [invalid, expected] of [
        [source.replace('z + d * sin(b*x)', 'bad(z)'), /Z expression/],
        [source.replace(/prism_expression="[^"]+"/, 'prism_expression="{"'), /metadata/],
        [xml.replace(/prism_morph="[^"]+"/, 'prism_morph="null"'), /Prism morph/],
      ]) {
        let message = '';
        try {
          importFlameXml(invalid);
        } catch (e) {
          message = e.message;
        }
        require(expected.test(message), 'Expected ' +
          expected +
          ' from invalid metadata; got ' +
          message);
      }
      return report;
    });
    await page.goto(base);
    await page.locator('[data-page=workshop]').click();
    const action = (name) => page.getByRole('button', { name, exact: true }),
      w = (key) => page.locator('[data-w="' + key + '"]');
    await w('engine').selectOption('flame');
    await w('new').click();
    await action('Camera & file').click();
    await page
      .locator('.fl-editor input[type=file]')
      .setInputFiles(path.resolve(__dirname, '../examples/tidal-helix.prism.flame'));
    await page.getByText('Imported tidal-helix.prism.flame.').waitFor();
    await action('Transforms').click();
    const z = page.getByLabel('Z expression', { exact: true }),
      apply = action('Apply expression');
    assert.equal(await z.inputValue(), 'z + d * sin(b*x)');
    await z.fill('unlisted(z)');
    assert.equal(await apply.isDisabled(), true);
    await z.fill('z - .33 * cos(b*x)');
    await apply.click();
    await action('Camera & file').click();
    const dl = page.waitForEvent('download');
    await action('Export Prism expression XML').click();
    const xml = await fs.readFile(await (await dl).path(), 'utf8');
    assert.match(xml, /z - .33 \* cos\(b\*x\)/);
    await page.waitForFunction(() => !document.querySelector('[data-w=take]').disabled);
    await w('take').click();
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('prism-stage.workshop.v1'))?.model.layers[0].settings.layers[0]
          .transforms[0].expression?.z === 'z - .33 * cos(b*x)',
    );
    const saved = page.waitForEvent('download');
    await w('export').click();
    const native = await fs.readFile(await (await saved).path(), 'utf8');
    assert.equal(
      JSON.parse(native).model.layers[0].settings.layers[0].transforms[0].expression.z,
      'z - .33 * cos(b*x)',
    );
    await w('file').setInputFiles({
      name: 'Tidal.prismart.json',
      mimeType: 'application/json',
      buffer: Buffer.from(native),
    });
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.fl-field textarea')).some(
        (el) => el.value === 'z - .33 * cos(b*x)',
      ),
    );
    await z.fill('');
    await apply.click();
    assert.equal(await z.inputValue(), '');
    console.log('Flame expression depth smoke passed', report);
  } finally {
    await b.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
