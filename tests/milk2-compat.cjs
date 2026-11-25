// Supply one or more original .milk2 files for an independent, real-deck pixel check.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  { createHash } = require('node:crypto');
(async () => {
  const files = process.argv.slice(2);
  if (!files.length) throw Error('Pass one or more .milk2 files.');
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    for (const file of files) {
      const bytes = await fs.readFile(file);
      const result = await page.evaluate(async (raw) => {
        const { milkLab } = await import('./milk-lab.js'),
          { splitDouble } = await import('./milk-lab-format.js');
        const { settings } = splitDouble(raw),
          prepared = await milkLab.prepare(settings);
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const p = milkLab.createPlayer(c, settings, prepared),
          audio = {
            bass: 0.5,
            mid: 0.2,
            treble: 0.3,
            level: 0.37,
            waveform: Uint8Array.from(
              { length: 1024 },
              (_, i) => 128 + Math.round(65 * Math.sin(i * 0.1)),
            ),
          };
        try {
          const lit = [],
            frames = [];
          for (const mix of [0, 1]) {
            for (let i = 0; i < 12; i++) p.render((12 * mix + i) / 30, undefined, audio, { mix });
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let count = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) count++;
            lit.push(count);
            frames.push(d);
          }
          let diff = 0;
          for (let i = 0; i < frames[0].length; i += 4)
            for (let j = 0; j < 3; j++) diff += Math.abs(frames[0][i + j] - frames[1][i + j]);
          return {
            names: settings.decks.map((d) => d.name),
            mode: settings.mode,
            lit,
            meanDifference: diff / (3 * c.width * c.height),
          };
        } finally {
          p.dispose();
        }
      }, bytes.toString('utf8'));
      console.log(
        JSON.stringify({
          file: path.basename(file),
          sha256: createHash('sha256').update(bytes).digest('hex'),
          ...result,
        }),
      );
      assert.ok(
        result.lit.every((n) => n > 0),
        'each deck should draw visible pixels',
      );
      assert.ok(result.meanDifference > 0.1, 'the deck images should differ');
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
