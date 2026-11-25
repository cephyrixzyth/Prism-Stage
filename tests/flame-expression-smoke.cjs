// Run with the local studio running. Supports PRISM_URL, PRISM_PLAYWRIGHT and PRISM_CHROME.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');

(async () => {
  const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const p = await browser.newPage();
    await p.goto(new URL('guide.html', base).href);
    const { document, measurements } = await p.evaluate(async () => {
      const { flameLab, renderFlameStill, importFlameXml, exportFlameXml } = await import(
        './flame-lab.js'
      );
      const { flamePoseAt } = await import('./flame-lab-model.js');
      const { defaultExpression } = await import('./flame-lab-expression.js');
      const { newArt, newLayer, prepareArtwork } = await import('./artwork.js');
      const clone = structuredClone;
      const must = (test, message) => {
        if (!test) throw Error(message);
      };
      const pixels = async (s) => {
        const canvas = await renderFlameStill(s, 192, 112, undefined, undefined, 8);
        return canvas.getContext('2d').getImageData(0, 0, 192, 112).data;
      };
      function diff(a, b, threshold = 24) {
        let different = 0;
        for (let i = 0; i < a.length; i += 4)
          if (
            Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) >
            threshold
          )
            different++;
        return different;
      }
      const baseline = flameLab.defaults();
      must(
        JSON.stringify(importFlameXml(exportFlameXml(baseline))) ===
          JSON.stringify(flameLab.validate(baseline)),
        'Legacy XML changed',
      );
      const plain = clone(baseline);
      const xf = plain.layers[0].transforms[0];
      must(
        JSON.stringify(xf.variations) === JSON.stringify([['linear', 1]]),
        'Unexpected starter transform',
      );
      const identity = { ...defaultExpression(), x: 'x', y: 'y', weight: 1 };
      xf.variations = [];
      xf.expression = clone(identity);
      const reference = await pixels(baseline),
        same = await pixels(plain);
      must(
        diff(reference, same, 0) === 0,
        'Procedural identity must reproduce the stock orbit byte for byte',
      );
      const nonlinear = clone(plain),
        form = nonlinear.layers[0].transforms[0];
      form.expression = { ...defaultExpression(), weight: 1 };
      const curved = await pixels(nonlinear),
        orbitPixels = diff(reference, curved);
      must(orbitPixels > 900, 'Expression did not change orbit geometry');
      const locals = clone(nonlinear);
      locals.layers[0].transforms[0].expression.params.b = 8;
      const parameterPixels = diff(curved, await pixels(locals));
      must(parameterPixels > 700, 'Local parameter did not change orbit geometry');
      const mixed = clone(plain),
        f = mixed.layers[0].transforms[0];
      f.expression.weight = 0.65;
      f.variations = [['linear', 0.35]];
      must(
        diff(reference, await pixels(mixed), 1) < 8,
        'Native and stock weights did not sum correctly',
      );
      const verifyInvalid = (value, match) => {
        let error = '';
        try {
          flameLab.validate(value);
        } catch (e) {
          error = e.message;
        }
        must(match.test(error), 'Missing validation diagnostic matching ' + match + ' (' + error + ')');
      };
      for (const [bad, pattern] of [
        ['sin(', /X expression/],
        ['x; y', /position/],
        ['x+y+'.repeat(50) + 'x', /128 tokens/],
        ['x'.repeat(481), /480 characters/],
        ['window(x)', /supported function/],
      ]) {
        const invalid = clone(nonlinear);
        invalid.layers[0].transforms[0].expression.x = bad;
        verifyInvalid(invalid, pattern);
      }
      const { prepareExpressionForm } = await import('./flame-lab-expression.js');
      const formula = prepareExpressionForm({
        expression: {
          x: 'r + r2 + theta + atan2(y,x) + pi + hypot(x,y) + a + b + c + d',
          y: 'sqrt(-1) + fract(-.25) + floor(-.25) + min(3,4) + max(3,4) + 1e-9 / 0',
          params: { a: 1, b: 2, c: 3, d: 4 },
          weight: 1,
        },
      }).compiledExpressions[0];
      Object.assign(formula.scope, { x: 3, y: 4, r2: 25 });
      must(
        Math.abs(formula.x(formula.scope) - (45 + 2 * Math.atan2(4, 3) + Math.PI)) < 1e-12,
        'Polar, constant or parameter semantics',
      );
      must(
        Math.abs(formula.y(formula.scope) - 7.75) < 1e-12,
        'Division, square root, floor or fractional bound',
      );
      const invalidLocal = clone(nonlinear);
      invalidLocal.layers[0].transforms[0].expression.params.c = Infinity;
      verifyInvalid(invalidLocal, /Parameter c/);
      const invalidWeight = clone(plain);
      invalidWeight.layers[0].transforms[0].expression.weight = 0;
      verifyInvalid(invalidWeight, /nonzero variation/);
      const final = clone(baseline);
      final.layers[0].final = {
        ...clone(xf),
        coefs: [1, 0, 0, 1, 0, 0],
        post: [1, 0, 0, 1, 0, 0],
        speed: 0,
        expression: identity,
      };
      must(diff(reference, await pixels(final), 0) === 0, 'Identity final changed orbit');
      final.layers[0].final.expression = {
        ...identity,
        x: 'x + a * cos(y)',
        y: 'y',
        params: { a: 0.5, b: 0, c: 0, d: 0 },
      };
      const finalPixels = diff(reference, await pixels(final));
      must(finalPixels > 900, 'Custom final failed to alter plotted points');
      const morph = clone(nonlinear);
      morph.morph = { amount: 0.5, endLayers: clone(locals.layers) };
      const halfway = flamePoseAt(morph);
      must(
        halfway.layers[0].transforms[0].expression.params.b === 5.5,
        'Matching source must interpolate local parameters',
      );
      const end = morph.morph.endLayers[0].transforms[0];
      end.expression = { ...identity, x: 'x - .5 * sin(y)', weight: 0.8 };
      const middle = flamePoseAt(morph).layers[0].transforms[0];
      must(
        middle.expressionMix.length === 2 &&
          middle.expressionMix[1].weight === 0.4 &&
          middle.variations.length === 0,
        'Different source must cross-weight both expressions, keeping the original affine',
      );
      const middlePixels = diff(curved, await pixels(morph));
      must(middlePixels > 600, 'Two-expression morph failed to render');
      for (const source of [
        plain,
        final,
        { ...baseline, morph: { amount: 0, endLayers: clone(nonlinear.layers) } },
      ]) {
        let msg = '';
        try {
          exportFlameXml(source);
        } catch (e) {
          msg = e.message;
        }
        must(/\.prismart/.test(msg), 'XML must reject authored expressions in either endpoint');
      }
      const artwork = newArt(),
        slot = await newLayer('flame');
      slot.settings = morph;
      artwork.layers = [slot];
      const { model } = await prepareArtwork(JSON.parse(JSON.stringify(artwork)));
      const document = { format: 'prism-artwork', version: 1, name: 'Programmable flame test', model };
      return { document, measurements: { orbitPixels, parameterPixels, finalPixels, middlePixels } };
    });

    await p.goto(base);
    await p.locator('[data-page="workshop"]').click();
    const w = (key) => p.locator('[data-w="' + key + '"]');
    // Wait for the first draft to finish loading before replacing it.
    await p.waitForFunction(
      () =>
        document.querySelector('[data-w=state]')?.textContent === 'Preview ready' &&
        !document.querySelector('[data-w=take]').disabled,
    );
    await w('file').setInputFiles({
      name: 'Expression.prismart.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(document)),
    });
    await p.getByLabel('X expression', { exact: true }).waitFor();
    const x = p.getByLabel('X expression', { exact: true }),
      apply = p.getByRole('button', { name: 'Apply expression', exact: true });
    assert.equal(
      await x.inputValue(),
      document.model.layers[0].settings.layers[0].transforms[0].expression.x,
    );
    await x.fill('bad(x)');
    assert.equal(await apply.isDisabled(), true);
    assert.match(await p.locator('.fl-editor').innerText(), /X expression.*supported function/);
    await x.fill('x + a * cos(y)');
    await p.getByLabel('Parameter a', { exact: true }).fill('.27');
    await apply.click();
    await p.waitForFunction(
      () => document.querySelector('[data-w=state]')?.textContent === 'Preview ready',
    );
    const download = p.waitForEvent('download');
    await w('export').click();
    const saved = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
    const exp = saved.model.layers[0].settings.layers[0].transforms[0].expression;
    assert.equal(exp.x, 'x + a * cos(y)');
    assert.equal(exp.params.a, 0.27);
    assert.deepEqual(
      saved.model.layers[0].settings.morph.endLayers,
      document.model.layers[0].settings.morph.endLayers,
    );
    await p.getByRole('button', { name: 'Remove expression', exact: true }).click();
    await p.getByRole('button', { name: 'Add variation expression', exact: true }).waitFor();
    assert.equal(await x.count(), 0);
    await w('file').setInputFiles({
      name: 'Saved.prismart.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await p.waitForFunction(
      () => document.querySelector('.fl-field textarea')?.value === 'x + a * cos(y)',
    );
    assert.equal(await p.getByLabel('Parameter a', { exact: true }).inputValue(), '0.27');
    console.log('Flame expression smoke passed', measurements);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
