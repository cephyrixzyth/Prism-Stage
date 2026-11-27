const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises');
(async () => {
  const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
  const b = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const p = await b.newPage();
    await p.goto(new URL('guide.html', base).href);
    const { report, src, asset } = await p.evaluate(async () => {
      const { milkLab } = await import('./milk-lab.js'),
        { defaults } = await import('./milk-lab-format.js');
      const { embedShaderTexture } = await import('./milk-textures.js'),
        { parseMilk, createMilkPlayer } = await import('./milk.js');
      const A = await import('./artwork.js');
      function canvas(w, h) {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
      }
      async function ink(name, left, right) {
        const c = canvas(16, 8),
          g = c.getContext('2d');
        g.fillStyle = left;
        g.fillRect(0, 0, 8, 8);
        g.fillStyle = right;
        g.fillRect(8, 0, 8, 8);
        return embedShaderTexture(new File([await new Promise((r) => c.toBlob(r))], name + '.png'));
      }
      const asset = await ink('quilt', '#ed1409', '#0725e0'),
        other = await ink('other', '#12ec25', '#ecab10');
      const s = defaults();
      s.mix = 0;
      s.mode = 'crossfade';
      s.beat = 'off';
      const sources = ['quilt', 'other'].map((name) =>
        [
          'MILKDROP_PRESET_VERSION=201',
          'PSVERSION=2',
          'PSVERSION_COMP=2',
          '[preset00]',
          'fDecay=.95',
          'comp_1=\x60#define ink sampler_' + name,
          'comp_2=\x60sampler ink;',
          'comp_3=\x60shader_body { ret=tex2D(ink,uv).rgb * (texsize_' + name + '.x / 16.); }',
        ].join('\n'),
      );
      sources.forEach((source, i) => (s.decks[i] = { name: 'Color plate ' + i, source }));
      try {
        await milkLab.prepare(s);
        throw Error('Missing textures accepted');
      } catch (e) {
        if (
          e.code !== 'PRISM_MISSING_MILK_TEXTURES' ||
          !e.message.includes('quilt') ||
          !e.message.includes('other')
        )
          throw e;
      }
      s.shaderTextures = [
        { name: 'Quilt', image: asset },
        { name: 'other', image: other },
      ];
      const model = A.newArt(),
        layer = await A.newLayer('milk');
      layer.settings = s;
      model.layers = [layer];
      const restored = await A.prepareArtwork(JSON.parse(JSON.stringify(model)));
      if (restored.model.layers[0].settings.shaderTextures[0].image.data !== asset.data)
        throw Error('Artwork lost embedded texture');
      const P = await import('./project.js'),
        show = await (await fetch('examples/lantern-rehearsal.prism.json')).json();
      show.assets = [
        P.packAsset({
          id: 'user-quilt',
          name: 'Quilt',
          kind: 'artwork',
          source: JSON.stringify(model),
        }),
      ];
      show.scene = 'user-quilt';
      show.cues = [];
      const reopened = await P.readShow(JSON.stringify(show));
      if (
        reopened.assets[0].descriptor.model.layers[0].settings.shaderTextures[1].image.data !==
        other.data
      )
        throw Error('Saved show lost its second deck image.');
      const mismatched = structuredClone(s);
      mismatched.shaderTextures[0].image.width = 17;
      let mismatch = '';
      try {
        await milkLab.prepare(mismatched);
      } catch (e) {
        mismatch = e.message;
      }
      if (!/dimensions/i.test(mismatch)) throw Error('Cached image ignored dimensions');
      const prepared = await milkLab.prepare(s);
      function draw(config) {
        const c = canvas(128, 80),
          player = milkLab.createPlayer(c, config, prepared);
        try {
          for (let i = 0; i < 5; i++)
            player.render(i / 30, { intensity: 0.65, scale: 0.5, motion: 0, hue: 0 }, {});
          const image = c.getContext('2d');
          return [24, 100].map((x) => Array.from(image.getImageData(x, 40, 1, 1).data));
        } finally {
          player.dispose();
        }
      }
      const redBlue = draw(s),
        greenAmber = draw({ ...s, mix: 1 });
      if (redBlue[0][0] < 120 || redBlue[0][2] > 60 || redBlue[1][2] < 120 || redBlue[1][0] > 60)
        throw Error('Wrong A texture ' + JSON.stringify(redBlue));
      if (greenAmber[0][1] < 130 || greenAmber[1][0] < 140 || greenAmber[1][2] > 70)
        throw Error('Wrong B texture ' + JSON.stringify(greenAmber));
      let rejected = false;
      try {
        const changed = structuredClone(s);
        changed.shaderTextures = [];
        draw(changed);
      } catch {
        rejected = true;
      }
      if (!rejected) throw Error('Stale prepared attachment reused');
      const original = await (await fetch('examples/copper-weave.prismart.json')).json();
      const native = await A.prepareArtwork(original.model),
        preview = canvas(192, 108),
        player = A.createArtworkPlayer(preview, native);
      try {
        await player.renderOfflineAt(0.4, { intensity: 0.65, motion: 0.5, scale: 0.5, hue: 0 }, {});
      } finally {
        player.dispose();
      }
      const pixels = preview.getContext('2d').getImageData(0, 0, 192, 108).data;
      let lit = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 90) lit++;
      if (lit < 500) throw Error('Original texture example dark');
      return { report: { redBlue, greenAmber, exampleLit: lit }, src: sources[0], asset };
    });
    await p.goto(base);
    await p.locator('[data-page=workshop]').click();
    const w = (key) => p.locator('[data-w="' + key + '"]');
    await w('engine').selectOption('milk');
    await w('new').click();
    const classicPicker = p.locator('.milk-lab input[accept*=".milk"]');
    await classicPicker.setInputFiles({
      name: 'Venue plate.milk',
      mimeType: 'text/plain',
      buffer: Buffer.from(src),
    });
    const link = p.getByLabel('Link shader texture quilt', { exact: true });
    await link.waitFor();
    await p.waitForFunction(
      () =>
        document.querySelector('[data-w=take]').disabled &&
        document.body.innerText.includes('image required'),
    );
    await link.setInputFiles({
      name: 'quilt.png',
      mimeType: 'image/png',
      buffer: Buffer.from(asset.data.split(',')[1], 'base64'),
    });
    await p.waitForFunction(
      () =>
        document.querySelector('[data-w=state]')?.textContent === 'Preview ready' &&
        !document.querySelector('[data-w=take]').disabled,
    );
    await w('take').click();
    await p.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('prism-stage.workshop.v1'))?.model.layers[0].settings
          .shaderTextures?.[0].name === 'quilt',
    );
    const download = p.waitForEvent('download');
    await w('export').click();
    const saved = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
    assert.equal(saved.model.layers[0].settings.shaderTextures[0].image.data, asset.data);
    console.log('Named shader textures passed', report);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
