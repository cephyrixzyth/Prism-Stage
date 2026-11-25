// Start the local studio, then run this build tool with Playwright and Chromium.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const fs = require('node:fs/promises'),
  path = require('node:path');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const dir = path.join(__dirname, '../preset-thumbs');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--disable-background-timer-throttling',
    ],
  });
  try {
    await fs.mkdir(dir, { recursive: true });
    const page = await browser.newPage();
    await page.exposeFunction('reportPresetProgress', (bank, count, total) =>
      console.error(bank + ' ' + count + '/' + total),
    );
    await page.goto(new URL('guide.html', origin).href);
    const banks = await page.evaluate(async () =>
      (await import('./preset-catalog.js')).BANKS.map((b) => b.slug),
    );
    const selected = process.argv.slice(2);
    for (const bank of banks.filter((s) => !selected.length || selected.includes(s))) {
      const start = Date.now();
      const result = await page.evaluate(async (slug) => {
        const { BANKS } = await import('./preset-catalog.js'),
          { bankSize, buildPresetModel } = await import('./preset-recipe.js');
        const { createArtworkPlayer, prepareArtwork } = await import('./artwork.js');
        const { DEFAULTS } = await import('./project.js');
        const bank = BANKS.find((b) => b.slug === slug),
          w = 160,
          h = 90;
        const sheet = document.createElement('canvas');
        sheet.width = 8 * w;
        const count = bankSize(bank);
        sheet.height = Math.ceil(count / 8) * h;
        const pen = sheet.getContext('2d');
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const probe = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        const hashes = new Set(),
          issues = [],
          variances = [],
          cache = new Map();
        let player;
        const frequencies = Uint8Array.from({ length: 512 }, (_, i) =>
          Math.round(18 + 163 * Math.exp(-i / 270) * (0.56 + 0.44 * Math.cos(i * 0.047) ** 2)),
        );
        const waveform = Uint8Array.from({ length: 1024 }, (_, i) =>
          Math.round(128 + 53 * Math.sin(i * 0.047) + 15 * Math.cos(i * 0.223)),
        );
        const audio = {
          bass: 0.48,
          mid: 0.32,
          treble: 0.24,
          level: 0.43,
          waveform,
          spectrum: frequencies,
          sampleRate: 44100,
        };
        try {
          for (let i = 0; i < count; i++) {
            const model = await buildPresetModel(bank, i);
            // Reuse compatible shader programs and distance fields for this offline contact sheet.
            // Stateful simulation layers begin each thumbnail with a fresh player.
            model.layers.forEach((l, n) => {
              if (l.engine === 'shader' || l.engine === 'field') l.id = 'layer-sheet-' + n;
            });
            const descriptor = await prepareArtwork(model, cache);
            if (player) player.update(descriptor);
            else player = createArtworkPlayer(canvas, descriptor);
            const t = 2.35,
              steps = bank.engines.includes('milk') ? 14 : bank.engines.includes('reaction') ? 7 : 3;
            for (let n = 0; n < steps; n++) player.renderAt((t * n) / (steps - 1), DEFAULTS, audio);
            pen.drawImage(canvas, (i % 8) * w, Math.floor(i / 8) * h);
            const data = probe.getImageData(0, 0, w, h).data;
            let hash = 2166136261,
              acc = 0,
              squares = 0;
            for (let j = 0; j < data.length; j += 4) {
              const l = (data[j] + data[j + 1] + data[j + 2]) / 3;
              acc += l;
              squares += l * l;
              for (let k = 0; k < 3; k++) hash = Math.imul(hash ^ data[j + k], 16777619);
            }
            const std = Math.sqrt(Math.max(0, squares / (w * h) - (acc / (w * h)) ** 2));
            variances.push(std);
            if (std < 1 || hashes.has(hash)) issues.push({ i, std, duplicate: hashes.has(hash) });
            hashes.add(hash);
            if (i % 32 === 31) await window.reportPresetProgress(slug, i + 1, count);
            if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
          }
        } finally {
          player?.dispose();
        }
        return {
          image: sheet.toDataURL('image/webp', 0.84).split(',')[1],
          unique: hashes.size,
          minContrast: Math.min(...variances),
          issues,
        };
      }, bank);
      const filename = path.join(dir, bank + '.webp');
      const tmp = filename + '.partial';
      await fs.writeFile(tmp, Buffer.from(result.image, 'base64'));
      await fs.rename(tmp, filename);
      console.log(
        JSON.stringify({
          bank,
          unique: result.unique,
          minContrast: result.minContrast,
          issues: result.issues,
          seconds: (Date.now() - start) / 1000,
        }),
      );
      if (result.issues.length) process.exitCode = 1;
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
