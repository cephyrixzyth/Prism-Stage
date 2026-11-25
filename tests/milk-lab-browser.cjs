// Set PRISM_URL to a running local studio. Optional PRISM_MILK2 exercises an external double preset.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const imported = process.env.PRISM_MILK2
      ? await fs.readFile(process.env.PRISM_MILK2, 'utf8')
      : null;
    const result = await page.evaluate(async (raw) => {
      const { milkLab } = await import('./milk-lab.js'),
        fmt = await import('./milk-lab-format.js');
      const conf = milkLab.defaults(),
        clone = milkLab.validate(JSON.parse(JSON.stringify(conf)));
      const tone = {
        bass: 0.82,
        mid: 0.44,
        treble: 0.26,
        level: 0.6,
        waveform: Uint8Array.from({ length: 1024 }, (_, i) => 128 + Math.round(95 * Math.sin(i * 0.1))),
      };
      const silence = {
        bass: 0,
        mid: 0,
        treble: 0,
        level: 0,
        waveform: new Uint8Array(1024).fill(128),
      };
      const controls = { intensity: 0.65, motion: 0.4, scale: 0.5, hue: 0 };
      const check = (v, m) => {
        if (!v) throw new Error(m);
      };
      const newCanvas = () => {
        const c = document.createElement('canvas');
        c.width = 200;
        c.height = 128;
        return c;
      };
      const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const mean = (data, ch) => {
        let sum = 0;
        for (let i = ch; i < data.length; i += 4) sum += data[i];
        return sum / (data.length / 4);
      };
      const rms = (a, b) => {
        let n = 0;
        for (let i = 0; i < a.length; i++) if (i % 4 !== 3) n += (a[i] - b[i]) ** 2;
        return Math.sqrt(n / (a.length * 0.75));
      };
      const host = document.createElement('div'),
        cv = newCanvas();
      let edited;
      const down = milkLab.mountEditor(
        host,
        clone,
        (s) => {
          edited = s;
        },
        { previewCanvas: cv },
      );
      document.body.append(host);
      const decay = host.querySelector('[aria-label="Trail persistence"]');
      decay.value = 0.81;
      decay.dispatchEvent(new Event('input', { bubbles: true }));
      check(
        +fmt.param(edited.decks[0].source, 'fDecay') === 0.81,
        'editing trail persistence must update source',
      );
      const pre = await milkLab.prepare(conf);
      function render(config, ready, signal, auto = {}, n = 15) {
        const c = newCanvas(),
          p = milkLab.createPlayer(c, config, ready);
        try {
          for (let i = 0; i < n; i++) p.render(i / 30, controls, signal, auto);
          return new Uint8ClampedArray(pixels(c));
        } finally {
          p.dispose();
        }
      }
      const frameA = render(conf, pre, tone, { mix: 0 }),
        frameB = render(conf, pre, tone, { mix: 1 });
      const ab = rms(frameA, frameB);
      check(ab > 8, 'starter decks must visibly differ');
      const audioDifference = rms(frameA, render(conf, pre, silence, { mix: 0 }));
      check(audioDifference > 1, 'audio waveform should alter rendered pixels');
      const edit = structuredClone(conf);
      edit.decks[0].source = fmt.putCode(edit.decks[0].source, 'per_frame_', 'rot=0.12;\nzoom=1.08;');
      const equationChange = rms(frameA, render(edit, await milkLab.prepare(edit), tone, { mix: 0 }));
      check(equationChange > 2, 'frame equations should change the output');
      // Shaders paint uniform primary colors, giving exact tests of A/B mixing and masks.
      const pure = structuredClone(conf);
      for (let i = 0; i < 2; i++)
        pure.decks[i].source = fmt.putCode(
          pure.decks[i].source,
          'comp_',
          i ? 'shader_body { ret=float3(0,0,1); }' : 'shader_body { ret=float3(1,0,0); }',
        );
      const primary = await milkLab.prepare(pure);
      const red = render(pure, primary, silence, { mix: 0 }, 1),
        blue = render(pure, primary, silence, { mix: 1 }, 1);
      check(
        mean(red, 0) > 220 && mean(red, 2) < 5 && mean(blue, 2) > 220 && mean(blue, 0) < 5,
        'both linked composition shaders must execute',
      );
      const cross = render({ ...pure, mode: 'crossfade' }, primary, silence, { mix: 0.5 }, 1);
      check(mean(cross, 0) > 110 && mean(cross, 2) > 110, 'both decks must contribute to the dissolve');
      const curtain = render(
        { ...pure, mode: 'wipe' },
        primary,
        silence,
        { mix: 0.5, softness: 0.01 },
        1,
      );
      const left = (64 * 200 + 12) * 4,
        right = (64 * 200 + 188) * 4;
      check(
        curtain[left + 2] > 200 && curtain[right] > 200,
        'wipe must reveal B on left and A on right',
      );
      const live = milkLab.createPlayer(
        cv,
        { ...pure, beat: 'switch', beatDepth: 1, switchEvery: 1 },
        primary,
      );
      try {
        live.render(0, controls, silence);
        live.render(0.4, controls, tone);
        const telemetry = live.getTelemetry();
        check(telemetry.count === 1 && telemetry.mix === 1, 'first beat should switch decks');
        check(
          host.querySelector('meter[aria-label="Bass"]').value > 0.8,
          'preview meters must receive real input',
        );
      } finally {
        live.dispose();
      }
      down();
      host.remove();
      let fixture;
      if (raw) {
        const read = fmt.splitDouble(raw);
        try {
          const ready = await milkLab.prepare(read.settings),
            f = render(read.settings, ready, tone, {}, 3);
          fixture = {
            decks: read.settings.decks.map((d) => d.name),
            mode: read.settings.mode,
            meanRGB: [0, 1, 2].map((ch) => mean(f, ch)),
          };
        } catch (e) {
          fixture = { decks: read.settings.decks.map((d) => d.name), error: e.message };
        }
      }
      return { deckRms: ab, audioRms: audioDifference, equationRms: equationChange, fixture };
    }, imported);
    assert.ok(result.deckRms > 8);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
