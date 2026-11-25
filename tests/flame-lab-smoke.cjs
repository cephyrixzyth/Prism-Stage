// Run against a local Prism Stage server using the same environment as studio-smoke.cjs.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--disable-accelerated-2d-canvas'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await p.goto(new URL('guide.html', base).href);
    const report = await p.evaluate(async () => {
      const { flameLab, importFlameXml, exportFlameXml, renderFlameStill } = await import(
        './flame-lab.js'
      );
      const { changeTransformOrder, starter, mutateFlame, flamePoseAt } = await import(
        './flame-lab-model.js'
      );
      const { FLAME_VARIATIONS } = await import('./flame-import.js');
      const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const must = (v, n) => {
        if (!v) throw Error(n);
      };
      const snapshot = (s, animated = {}) => {
        const cv = document.createElement('canvas');
        cv.width = 252;
        cv.height = 148;
        const player = flameLab.createPlayer(cv, s);
        for (let i = 0; i < 12; i++)
          player.render(0, { motion: 0, scale: 0.5, intensity: 0.5 }, {}, animated);
        const v = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        player.dispose();
        return v;
      };
      const diff = (a, b) => {
        let d = 0;
        for (let k = 0; k < a.length; k += 4)
          if (
            Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) >
            18
          )
            d++;
        return d;
      };
      const s = flameLab.defaults(),
        active = snapshot(s);
      let lit = 0;
      for (let i = 0; i < active.length; i += 4)
        if (active[i] + active[i + 1] + active[i + 2] > 100) lit++;
      must(lit > 1000, 'starter rendered too few pixels');
      const layered = starter(0);
      layered.layers.push(starter(2).layers[0]);
      layered.layers[1].name = 'Second & <overlay>';
      layered.layers[1].opacity = 0.45;
      layered.layers[0].transforms[0].chaos = [0.5, 0.9, 0.7];
      layered.layers[1].final = {
        ...structuredClone(layered.layers[1].transforms[0]),
        name: 'Final crop',
        chaos: null,
      };
      const xml = exportFlameXml(layered);
      const restored = importFlameXml(xml);
      must(equal(restored, flameLab.validate(layered)), 'layered XML round trip');
      const one = importFlameXml(exportFlameXml(s));
      must(equal(one, flameLab.validate(s)), 'single XML round trip');
      const sample = await (await fetch('examples/ember-arc.flame')).text();
      must(importFlameXml(sample).layers[0].transforms.length === 3, 'classic XML');
      const hidden = structuredClone(layered);
      hidden.layers[1].visible = false;
      const b = snapshot(layered),
        a = snapshot(hidden);
      const layerDiff = diff(a, b);
      must(layerDiff > 900, 'second layer not visible ' + layerDiff);
      const faded = structuredClone(layered);
      faded.layers[1].opacity = 0;
      must(diff(snapshot(faded), a) === 0, 'zero opacity');
      const changed = structuredClone(s);
      changed.layers[0].transforms[0].post[4] += 0.35;
      must(diff(active, snapshot(changed)) > 900, 'post matrix');
      const variation = structuredClone(s);
      variation.layers[0].transforms[1].variations = [
        ['julia', 0.7],
        ['heart', 0.3],
      ];
      must(diff(active, snapshot(variation)) > 900, 'mixed nonlinear variations');
      const cameraDiff = diff(
        active,
        snapshot(s, { viewX: 0.35, rotation: 42, zoom: 1.4, exposure: 6 }),
      );
      must(cameraDiff > 900, 'animated camera and exposure');
      const relink = structuredClone(layered.layers[0]);
      changeTransformOrder(relink, [2, 0, 1]);
      must(equal(relink.transforms[1].chaos, [0.7, 0.5, 0.9]), 'chaos columns after reorder');
      const broken = structuredClone(s);
      broken.layers[0].transforms[0].chaos = [0, 0, 0];
      try {
        flameLab.validate(broken);
        throw Error('invalid chaos accepted');
      } catch (e) {
        must(e.message.includes('reachable'), 'invalid chaos diagnostic');
      }
      const still = await renderFlameStill(s, 256, 144),
        png = await new Promise((r) => still.toBlob(r));
      must(png.size > 3000, 'PNG image');
      for (const name of FLAME_VARIATIONS) {
        const v = structuredClone(s);
        v.layers[0].transforms[0].variations = [[name, 0.8]];
        must(
          importFlameXml(exportFlameXml(v)).layers[0].transforms[0].variations[0][0] === name,
          'variation round trip ' + name,
        );
      }
      const paramScene = structuredClone(s);
      paramScene.layers[0].transforms[0].variations = [
        ['julian', 0.84, { power: 5, dist: 0.8 }],
        ['curl', 0.25, { c1: 0.3, c2: -0.4 }],
      ];
      const paramRound = importFlameXml(exportFlameXml(paramScene));
      must(
        equal(
          paramRound.layers[0].transforms[0].variations,
          paramScene.layers[0].transforms[0].variations,
        ),
        'named variation parameters',
      );
      const alt = structuredClone(paramScene);
      alt.layers[0].transforms[0].variations[0][2].power = 2;
      must(diff(snapshot(alt), snapshot(paramScene)) > 1000, 'Julia power changes image');
      const bad = structuredClone(paramScene);
      bad.layers[0].transforms[0].variations[0][2].power = 0;
      try {
        flameLab.validate(bad);
        throw Error('accepted zero power');
      } catch (e) {
        must(e.message.includes('nonzero integer'), 'integer diagnostic');
      }
      const mutation = mutateFlame(s, 12345, 0.62);
      must(equal(mutation, mutateFlame(s, 12345, 0.62)), 'mutation reproducibility');
      must(!equal(mutation, mutateFlame(s, 12346, 0.62)), 'mutation seed');
      must(equal(s, flameLab.defaults()), 'mutation changed source');
      const pair = structuredClone(s);
      pair.morph = { amount: 0.5, endLayers: mutation.layers };
      const atHalf = flamePoseAt(pair);
      const av = s.layers[0].transforms[0].coefs,
        bv = mutation.layers[0].transforms[0].coefs;
      must(
        Math.abs(atHalf.layers[0].transforms[0].coefs[4] - (av[4] + bv[4]) / 2) < 1e-12,
        'matrix interpolation',
      );
      const aMorph = snapshot(pair, { morph: 0 }),
        bMorph = snapshot(pair, { morph: 1 }),
        half = snapshot(pair, { morph: 0.436 });
      const morphDiff = diff(aMorph, half);
      must(morphDiff > 900 && diff(bMorph, half) > 900, 'animated morph');
      const xmlPose = importFlameXml(exportFlameXml(pair));
      must(
        Math.abs(xmlPose.layers[0].transforms[0].coefs[2] - atHalf.layers[0].transforms[0].coefs[2]) <
          1e-12,
        'XML position',
      );
      document.body.replaceChildren();
      const host = document.createElement('div');
      host.style.width = '620px';
      document.body.append(host);
      window.latest = structuredClone(s);
      window.cleanup = flameLab.mountEditor(host, s, (next) => (window.latest = next));
      return {
        lit,
        layerDiff,
        cameraDiff,
        morphDiff,
        variations: FLAME_VARIATIONS.length,
        png: png.size,
      };
    });
    const byName = (name) => p.getByRole('button', { name, exact: true });
    let tri = p.locator('.fl-triangle');
    await tri.scrollIntoViewIfNeeded();
    const box = await tri.boundingBox();
    const origin = await p.evaluate(() => window.latest.layers[0].transforms[0].coefs.slice(4));
    const x = box.x + box.width * 0.5 + (origin[0] * box.height) / 4,
      y = box.y + box.height * 0.5 - (origin[1] * box.height) / 4;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 36, y + 12, { steps: 4 });
    await p.mouse.up();
    const moved = await p.evaluate(() => window.latest.layers[0].transforms[0].coefs.slice(4));
    assert.ok(Math.abs(origin[0] - moved[0]) > 0.1, 'triangle drag');
    await byName('Undo').click();
    assert.deepEqual(
      await p.evaluate(() => window.latest.layers[0].transforms[0].coefs.slice(4)),
      origin,
    );
    await byName('Redo').click();
    await byName('Add transform').click();
    assert.equal(await p.evaluate(() => window.latest.layers[0].transforms.length), 4);
    await byName('Add variation').click();
    await p.getByLabel('Variation 2', { exact: true }).selectOption('diamond');
    await p.getByLabel('Variation 2', { exact: true }).selectOption('juliascope');
    await p.getByLabel('juliascope power').fill('-4');
    await p.getByLabel('juliascope power').press('Tab');
    assert.equal(
      await p.evaluate(() => window.latest.layers[0].transforms[1].variations[1][2].power),
      -4,
    );
    await p.getByLabel('Affine stage').selectOption('post');
    await p.getByLabel('Origin X', { exact: true }).fill('0.42');
    await p.getByLabel('Origin X', { exact: true }).press('Tab');
    assert.equal(await p.evaluate(() => window.latest.layers[0].transforms[1].post[4]), 0.42);
    await byName('Add final transform').click();
    assert.ok(await p.evaluate(() => !!window.latest.layers[0].final));
    await byName('Layers & color').click();
    await byName('Duplicate layer').click();
    await p.getByLabel('Opacity').fill('0.31');
    await p.getByLabel('Opacity').press('Tab');
    await byName('Hide layer').click();
    await byName('Add stop').click();
    await byName('Reverse gradient').click();
    assert.deepEqual(
      await p.evaluate(() => [
        window.latest.layers.length,
        window.latest.layers[1].opacity,
        window.latest.layers[1].visible,
        window.latest.layers[1].gradient.length,
      ]),
      [2, 0.31, false, 6],
    );
    await byName('Camera & file').click();
    await p.getByLabel('Load starter').selectOption('2');
    assert.equal(await p.evaluate(() => window.latest.name), 'Orchid spiral');
    await byName('Morph & mutate').click();
    const start = await p.evaluate(() => JSON.stringify(window.latest));
    await byName('Generate variations').click();
    await byName('Audition mutation 4').click();
    assert.equal(
      await p.evaluate(() => JSON.stringify(window.latest)),
      start,
      'audition touched live settings',
    );
    const images = () => p.locator('.fl-gallery img').evaluateAll((nodes) => nodes.map((n) => n.src));
    const comparisons = () =>
      p.locator('.fl-compare img').evaluateAll((nodes) => nodes.map((n) => n.src));
    const firstBatch = await images(),
      [reference, firstChoice] = await comparisons();
    assert.equal(new Set(firstBatch).size, 6, 'expected six different rendered thumbnails');
    assert.equal(firstChoice, firstBatch[3], 'comparison uses the selected rendered image');
    assert.notEqual(reference, firstChoice, 'parent and variation should differ');
    const changedPixels = await p.locator('.fl-compare img').evaluateAll(async (nodes) => {
      const pixels = await Promise.all(
        nodes.map(async (n) => {
          await n.decode();
          const c = document.createElement('canvas');
          c.width = n.naturalWidth;
          c.height = n.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(n, 0, 0);
          return ctx.getImageData(0, 0, c.width, c.height).data;
        }),
      );
      let different = 0;
      for (let i = 0; i < pixels[0].length; i += 4) {
        if (
          Math.abs(pixels[0][i] - pixels[1][i]) +
            Math.abs(pixels[0][i + 1] - pixels[1][i + 1]) +
            Math.abs(pixels[0][i + 2] - pixels[1][i + 2]) >
          18
        )
          different++;
      }
      return different;
    });
    assert.ok(changedPixels > 100, 'candidate should change actual pixels');
    await byName('Vary selected').click();
    await p.getByText('Batch 2 of 2', { exact: true }).waitFor();
    assert.equal((await comparisons())[0], firstChoice, 'child batch must use the chosen parent');
    await byName('Audition mutation 2').click();
    const secondBatch = await images();
    await byName('Previous batch').click();
    assert.deepEqual(await images(), firstBatch, 'back recalls all six original pictures');
    assert.equal(await byName('Audition mutation 4').getAttribute('aria-pressed'), 'true');
    await byName('Next batch').click();
    assert.deepEqual(await images(), secondBatch, 'forward recalls the child batch');
    assert.equal(await byName('Audition mutation 2').getAttribute('aria-pressed'), 'true');
    assert.equal(
      await p.evaluate(() => JSON.stringify(window.latest)),
      start,
      'history touched live state',
    );
    const downloaded = p.waitForEvent('download');
    await byName('Export selected .flame').click();
    const file = await downloaded;
    assert.match(file.suggestedFilename(), /-s1234-v2\.flame$/);
    const xml = await require('node:fs/promises').readFile(await file.path(), 'utf8');
    const exported = await p.evaluate(
      async (text) => (await import('./flame-lab.js')).importFlameXml(text),
      xml,
    );
    await byName('Apply mutation to start').click();
    assert.deepEqual(
      await p.evaluate(() => window.latest.layers),
      exported.layers,
      'exact audition export/commit',
    );
    await byName('Undo').click();
    assert.equal(
      await p.evaluate(() => JSON.stringify(window.latest)),
      start,
      'undo restores the draft',
    );
    await byName('Previous batch').click();
    await p.getByLabel('Mutation seed', { exact: true }).fill('1537');
    await p.getByLabel('Mutation seed', { exact: true }).press('Tab');
    await byName('Generate variations').click();
    await p.getByText('Batch 2 of 2', { exact: true }).waitFor();
    assert.ok(await byName('Next batch').isDisabled(), 'branch replaces the forward path');
    assert.notDeepEqual(
      await images(),
      secondBatch,
      'new seed should replace the abandoned child batch',
    );
    await byName('Previous batch').click();
    console.log('Mutation review passed', { changedPixels, batches: 2 });
    await byName('Use mutation as end pose').click();
    assert.ok(await p.evaluate(() => window.latest.morph.endLayers.length === 1));
    await p.getByLabel('Morph position', { exact: true }).focus();
    await p.getByLabel('Morph position', { exact: true }).press('End');
    assert.equal(await p.evaluate(() => window.latest.morph.amount), 1);
    await byName('Swap start and end').click();
    assert.equal(await p.evaluate(() => window.latest.morph.amount), 0);
    await byName('Clear end pose').click();
    assert.equal(await p.evaluate(() => window.latest.morph.endLayers), null);
    await p.evaluate(() => window.cleanup());
    console.log('Flame lab smoke passed', report);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
