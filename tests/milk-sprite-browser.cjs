const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    await page.evaluate(async () => {
      const { milkLab } = await import('./milk-lab.js'),
        host = document.createElement('section');
      host.id = 'milk-sprite-test';
      document.body.prepend(host);
      window.teardown = milkLab.mountEditor(host, milkLab.defaults(), (s) => {
        window.spriteSettings = s;
      });
    });
    const editor = page.locator('#milk-sprite-test');
    await editor
      .locator('input[type=file]')
      .setInputFiles(path.join(__dirname, '../examples/beacon-bloom.milk2'));
    await editor.getByText(/Image unresolved.*prism-beacon.png/).waitFor();
    await editor
      .getByLabel('Relink sprite image')
      .setInputFiles(path.join(__dirname, '../examples/sprites/prism-beacon.png'));
    await editor.getByText(/Embedded prism-beacon.png/).waitFor();
    await editor.getByLabel('Horizontal offset', { exact: true }).fill('0.21');
    await editor.getByLabel('Horizontal offset', { exact: true }).press('Tab');
    const download = page.waitForEvent('download');
    await editor.getByRole('button', { name: 'Download pair .milk2' }).click();
    const text = await fs.readFile(await (await download).path(), 'utf8');
    assert.match(text, /SpriteX=0.21/);
    assert.match(text, /code_1=new_scale=/);
    assert.ok(!text.includes('data:image'));
    const opts = { fullPair: process.env.PRISM_MILK_SPRITE_FULL === '1' };
    if (process.argv.length >= 4) {
      opts.realPair = await fs.readFile(process.argv[2], 'latin1');
      opts.image = await fs.readFile(process.argv[3], 'base64');
    }
    const results = await page.evaluate(
      async ({ text, realPair, image: real, fullPair }) => {
        const F = await import('./milk-lab-format.js'),
          S = await import('./milk-sprite.js'),
          { milkLab } = await import('./milk-lab.js'),
          A = await import('./artwork.js');
        const check = (v, m) => {
          if (!v) throw Error(m);
        };
        const cv = (w = 160, h = 96) => {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          return c;
        };
        const sprite = cv(16, 8),
          brush = sprite.getContext('2d');
        brush.fillStyle = '#00ff00';
        brush.fillRect(0, 0, 4, 8);
        brush.fillStyle = '#ff0000';
        brush.fillRect(4, 0, 8, 8);
        brush.fillStyle = 'rgba(255,0,0,.5)';
        brush.fillRect(12, 0, 4, 8);
        const asset = { name: 'local.png', data: sprite.toDataURL(), width: 16, height: 8 };
        const block = (props = {}, code = '') => {
          let src = S.starterSprite('sprites\\local.png');
          for (const [k, v] of Object.entries({
            SpriteColorKey: '0x00ff00',
            SpriteSX: -0.5,
            SpriteSY: -0.5,
            ...props,
          }))
            src = S.spriteField(src, k, v);
          return code ? src.replace('[SPRITE1_END]', code + '\n[SPRITE1_END]') : src;
        };
        const control = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 },
          audio = {
            waveform: new Uint8Array(1024).fill(128),
            bass: 0.2,
            mid: 0.1,
            treble: 0.05,
            level: 0.1,
          };
        const solid = (name, rgb) => ({
          name,
          source:
            'MILKDROP_PRESET_VERSION=201\nPSVERSION=2\nPSVERSION_COMP=2\n[preset00]\nfDecay=1\nfWaveAlpha=0\nfGammaAdj=1\ncomp_1=`shader_body { ret=float3(' +
            rgb +
            '); }\n',
        });
        const red = solid('black', '0,0,0'),
          blue = solid('blue', '0,0,1');
        const base = { ...F.defaults(), mode: 'crossfade', mix: 1, decks: [red, blue] };
        const rgba = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3);
        async function render(s, t = 0, w = 160, h = 96, count = 1, signal = audio) {
          const c = cv(w, h),
            p = milkLab.createPlayer(c, s, await milkLab.prepare(s));
          try {
            for (let i = 0; i < count; i++) p.render(t + i / 30, control, signal);
            return c;
          } finally {
            p.dispose();
          }
        }
        let original = F.splitDouble(text).settings;
        check(
          original.spriteSource === window.spriteSettings.spriteSource &&
            original.spriteImage === undefined,
          'Pair source/reference round trip',
        );
        check(
          window.spriteSettings.spriteImage.data.startsWith('data:image/png;base64,'),
          'Local lossless PNG embedded',
        );
        const restored = milkLab.validate(JSON.parse(JSON.stringify(window.spriteSettings)));
        check(
          restored.spriteImage.data === window.spriteSettings.spriteImage.data,
          'Native settings round trip',
        );
        const missing = await render({ ...base, spriteSource: block() });
        check(rgba(missing, 80, 48)[2] > 248, 'Missing image should leave the deck running');
        const settings = {
          ...base,
          spriteSource: block({ SpriteX: 0.25, SpriteY: -0.2, SpriteAlpha: 0.5 }),
          spriteImage: asset,
        };
        const visible = await render(settings);
        // X centre 100, Y centre 32; drawn 80×40 despite the widescreen output.
        const keyed = rgba(visible, 63, 32),
          centre = rgba(visible, 100, 32),
          half = rgba(visible, 132, 32);
        check(
          keyed[2] > 245 && keyed[0] < 4,
          'Opaque keyed green should reveal the blue stage ' + keyed,
        );
        check(
          centre[0] > 118 && centre[0] < 136 && centre[2] > 118,
          'Static location/opacity ' + centre,
        );
        check(half[0] > 54 && half[0] < 76, 'Image alpha multiplied by sprite alpha ' + half);
        const offlineDoc = await (await fetch('./examples/beacon-bloom.prismart.json')).json();
        offlineDoc.model.layers[0].settings = settings;
        const desc = await A.prepareArtwork(offlineDoc.model);
        const out = cv(),
          p = A.createArtworkPlayer(out, desc);
        try {
          await p.renderOfflineAt(0, control, audio);
          const off = rgba(out, 100, 32);
          check(
            Math.abs(off[0] - centre[0]) < 4,
            'Offline artwork sprite ' + off + ' live ' + centre,
          );
        } finally {
          p.dispose();
        }
        const moving = {
          ...base,
          spriteImage: asset,
          spriteSource: block(
            { SpriteSX: -0.84, SpriteSY: -0.84 },
            'code_1=offset=0.18*sin(time);\ncode_2=x=0.5+offset;',
          ),
        };
        const early = await render(moving),
          late = await render(moving, Math.PI / 2);
        check(
          rgba(early, 80, 48)[0] > 230 && rgba(late, 80, 48)[0] < 8 && rgba(late, 109, 48)[0] > 230,
          'Sprite expression must move the bitmap',
        );
        // A dark warp and neutral comp make each feedback-layer injection independently visible.
        const neutral = {
          name: 'buffer',
          source:
            '[preset00]\nPSVERSION=2\nfGammaAdj=1\nfWaveAlpha=0\nwarp_1=`shader_body { ret=tex2D(sampler_main,uv).xyz*.50; }\ncomp_1=`shader_body { ret=tex2D(sampler_main,uv).xyz; }\n',
        };
        const stage = { ...base, decks: [red, neutral], spriteImage: asset };
        let layers = [];
        for (let layer = 1; layer <= 4; layer++) {
          const c = await render({
            ...stage,
            spriteSource: block({
              SpriteLayer: layer,
              SpriteBurn: 0,
              SpriteX: 0.25,
              SpriteY: -0.2,
            }),
          });
          layers.push(rgba(c, 100, 32));
        }
        check(
          layers.every((x) => x[0] > 200),
          'Deck feedback stages: ' + JSON.stringify(layers),
        );
        const halfRed = cv(8, 8),
          hb = halfRed.getContext('2d');
        hb.fillStyle = 'rgb(128,0,0)';
        hb.fillRect(0, 0, 8, 8);
        const ember = { name: 'ember.png', data: halfRed.toDataURL(), width: 8, height: 8 };
        const one = await render({
          ...stage,
          spriteImage: ember,
          spriteSource: block({ SpriteLayer: 2, SpriteBurn: 0, SpriteBlend: 2, SpriteAlpha: 0.25 }),
        });
        const twice = await render({
          ...stage,
          spriteImage: ember,
          spriteSource: block({ SpriteLayer: 2, SpriteBurn: 1, SpriteBlend: 2, SpriteAlpha: 0.25 }),
        });
        const actualBurn = rgba(twice, 80, 48)[0] - rgba(one, 80, 48)[0];
        check(
          actualBurn > 18 && actualBurn < 49,
          'Burn should add one extra feedback draw: ' + actualBurn,
        );
        const swatch = cv(4, 4),
          sc = swatch.getContext('2d');
        sc.fillStyle = 'rgba(150,72,190,0.75)';
        sc.fillRect(0, 0, 4, 4);
        const source = sc.getImageData(1, 1, 1, 1).data,
          texture = [...source].map((v) => v / 255);
        const backdrop = [36, 112, 83],
          alpha = 127 / 255;
        let worstBlendError = 0;
        for (let mode = 0; mode < 11; mode++) {
          const canvas = cv(32, 32),
            ctx = canvas.getContext('2d');
          ctx.fillStyle = 'rgb(' + backdrop.join(',') + ')';
          ctx.fillRect(0, 0, 32, 32);
          const model = S.parseSprite(block({ SpriteAlpha: 0.5, SpriteBlend: mode }));
          S.overlaySprite({ model, canvas: swatch }, ctx)(S.spritePose(model, 0, 1, {}));
          const got = rgba(canvas, 16, 16);
          for (let k = 0; k < 3; k++) {
            const t = texture[k],
              d = backdrop[k] / 255,
              m = texture[3] * alpha;
            const want = [
              t * alpha + d * (1 - alpha),
              t * alpha,
              t * alpha + d,
              t * t + d * (1 - t),
              t * m + d * (1 - m),
              t * d,
              d * (1 - t),
              (1 - t) * m + d * (1 - m),
              d * (1 - m),
              d * Math.min(1, t + 0.5),
              Math.min(1, 2 * t) + d,
            ][mode];
            worstBlendError = Math.max(
              worstBlendError,
              Math.abs(got[k] - Math.round(255 * Math.min(1, want))),
            );
          }
        }
        check(worstBlendError <= 3, 'Overlay blend table error: ' + worstBlendError);
        const metadata = S.parseSprite(block({}, 'code_1=unsupported(time);'));
        check(metadata.diagnostics.length === 1, 'Unsupported expression fallback');
        const sourceDoc = await (await fetch('./examples/beacon-bloom.prismart.json')).json();
        const art = await A.prepareArtwork(sourceDoc.model),
          master = cv(),
          demo = A.createArtworkPlayer(master, art);
        try {
          await demo.renderOfflineAt(1, control, audio);
          check(
            master
              .getContext('2d')
              .getImageData(0, 0, 160, 96)
              .data.some((v, i) => i % 4 !== 3 && v > 70),
            'Demo art',
          );
        } finally {
          demo.dispose();
        }
        let shipped;
        if (realPair) {
          const imported = F.splitDouble(realPair).settings,
            parsed = S.parseSprite(imported.spriteSource);
          const arr = Uint8Array.from(atob(real), (ch) => ch.charCodeAt(0));
          const img = await S.embedSprite(
            new File([arr], parsed.config.SpriteName.split(/[\\/]/).at(-1)),
          );
          const snapshot = await render(
            { ...stage, spriteImage: img, spriteSource: imported.spriteSource },
            0,
            160,
            96,
            3,
          );
          let lit = 0;
          const pixels = snapshot.getContext('2d').getImageData(0, 0, 160, 96).data;
          for (let i = 0; i < pixels.length; i += 4)
            if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 45) lit++;
          check(lit > 20, 'Installer sprite sampled over isolated decks');
          shipped = {
            ref: parsed.config.SpriteName,
            layer: parsed.config.SpriteLayer,
            blend: parsed.config.SpriteBlend,
            lit,
          };
          if (fullPair) {
            const waveform = Uint8Array.from(
              { length: 1024 },
              (_, i) => 128 + Math.round(53 * Math.sin(i * 0.17)),
            );
            const full = await render({ ...imported, spriteImage: img }, 0, 160, 90, 5, {
              ...audio,
              waveform,
            });
            const px = full.getContext('2d').getImageData(0, 0, full.width, full.height).data;
            let active = 0;
            for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 24) active++;
            check(active > 0, 'Original pair should paint the complete mix.');
            shipped.fullPairLit = active;
          }
        }
        window.teardown();
        return { keyed, centre, half, layers, actualBurn, worstBlendError, shipped };
      },
      { text, ...opts },
    );
    console.log(results);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
