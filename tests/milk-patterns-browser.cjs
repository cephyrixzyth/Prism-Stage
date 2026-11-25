// Supply optional, unmodified classic .milk files on the command line to render them as well.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    await page.evaluate(async () => {
      const fmt = await import('./milk-lab-format.js');
      const { milkLab } = await import('./milk-lab.js');
      const host = document.createElement('section');
      host.id = 'pattern-editor';
      document.body.prepend(host);
      window.lastEdit = null;
      window.unmount = milkLab.mountEditor(host, fmt.defaults(), (s) => {
        window.lastEdit = s;
      });
    });
    const host = page.locator('#pattern-editor');
    await host
      .locator('input[type=file]')
      .setInputFiles(path.join(__dirname, '../examples/copper-glacier-plasma.milk2'));
    await page.waitForFunction(() => window.lastEdit?.mode === 'plasma3');
    await host.getByText('MilkDrop pattern values', { exact: true }).click();
    await host.getByLabel('Random 5', { exact: true }).fill('0.684573');
    await host.getByLabel('Random 5', { exact: true }).press('Tab');
    const download = page.waitForEvent('download');
    await host.getByRole('button', { name: 'Download pair .milk2' }).click();
    const saved = await fs.readFile(await (await download).path(), 'utf8');
    assert.match(saved, /random_5=0\.684573/);
    const before = await page.evaluate(() => window.lastEdit.milk3.randoms.slice());
    await host.getByRole('button', { name: 'Reroll pattern values' }).click();
    const after = await page.evaluate(() => window.lastEdit.milk3.randoms);
    assert.notDeepEqual(before, after);
    assert.ok(after.every((n) => n >= 0 && n <= 1));
    const result = await page.evaluate(async (saved) => {
      const fmt = await import('./milk-lab-format.js');
      const { milkLab } = await import('./milk-lab.js');
      const { parseMilk } = await import('./milk.js');
      const { defaultRandoms } = await import('./milk-blend-patterns.js');
      const pair = fmt.splitDouble(saved).settings;
      if (pair.milk3.randoms[4] !== 0.684573) throw Error('Downloaded random value changed.');
      const simple = (rgb) =>
        'MILKDROP_PRESET_VERSION=201\nPSVERSION=2\nPSVERSION_COMP=2\nfDecay=1\nfWaveAlpha=0\nfGammaAdj=1\ncomp_1=`shader_body {ret=float3(' +
        rgb +
        ');}\n';
      const settings = {
        ...fmt.defaults(),
        decks: [
          { name: 'Red', source: simple('1,0,0') },
          { name: 'Blue', source: simple('0,0,1') },
        ],
        milk3: { randoms: [0.3, 0.4, 0.5, 0.5, 0.5], direction: 1 },
        mode: 'circle',
      };
      const prepared = await milkLab.prepare(settings);
      const get = (mode, progress, direction = 1, randoms = settings.milk3.randoms) => {
        const c = document.createElement('canvas');
        c.width = 800;
        c.height = 450;
        const p = milkLab.createPlayer(
          c,
          { ...settings, mode, reverse: direction === -1, milk3: { direction, randoms } },
          prepared,
        );
        try {
          p.render(0, undefined, {}, { mix: progress });
          const frame = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          const at = (x, y, ch) => frame[(y * c.width + x) * 4 + ch];
          const row = Array.from({ length: c.width }, (_, x) => at(x, 225, 2) / 255);
          return { row, colors: [at(400, 225, 0), at(20, 225, 2)], frame };
        } finally {
          p.dispose();
        }
      };
      const forwards = get('circle', 0.5);
      const backwards = get('circle', 0.5, -1);
      if (!forwards.colors.every((v) => v > 245) || !backwards.colors.every((v) => v < 10))
        throw Error('Circular reveal direction disagrees with the saved header.');
      function crossings(row, level) {
        const out = [];
        for (let i = 0; i < row.length - 1; i++)
          if ((row[i] - level) * (row[i + 1] - level) < 0)
            out.push(i + (level - row[i]) / (row[i + 1] - row[i]));
        return out;
      }
      const radii = [0.05, 0.5, 0.95].map((level) => {
        const xs = crossings(forwards.row, level);
        return (xs[1] - xs[0]) / 2;
      });
      const measured = [213, 278, 347];
      if (radii.some((r, i) => !Number.isFinite(r) || Math.abs(r - measured[i]) > 8))
        throw Error('Circle contours ' + radii);
      const a = get('plasma2', 0.35, 1, defaultRandoms).frame;
      const replay = get('plasma2', 0.35, 1, defaultRandoms).frame;
      if (!a.every((v, i) => v === replay[i]))
        throw Error('Frozen pair changed across separate players.');
      const cut = get('cross2', 1, 1, defaultRandoms);
      if (!cut.row.some((x) => x > 0.95) || !cut.frame.some((v, i) => i % 4 === 0 && v >= 250))
        throw Error('Cross2 lost its native holes at full progress.');
      const conditional = await parseMilk(
        fmt.putCode(fmt.starter(0).source, 'per_frame_', 'while(exec2(q1=q1+1,q1<2));'),
      );
      if (!conditional.budgetedLoops) throw Error('Live EEL while loop requires instrumentation.');
      const budgetSource = fmt.putCode(
        simple('q1,0,0'),
        'per_frame_',
        'q1=0;n=2.5;loop(n,q1=q1+0.3;n=5;);',
      );
      const budgetSettings = {
        ...settings,
        mode: 'crossfade',
        decks: [{ name: 'Counted EEL', source: budgetSource }, settings.decks[1]],
        mix: 0,
      };
      delete budgetSettings.milk3;
      const budgetCanvas = document.createElement('canvas');
      budgetCanvas.width = 32;
      budgetCanvas.height = 18;
      const budgetPlayer = milkLab.createPlayer(
        budgetCanvas,
        budgetSettings,
        await milkLab.prepare(budgetSettings),
      );
      try {
        budgetPlayer.render(0, undefined, {});
        const red = budgetCanvas.getContext('2d').getImageData(16, 9, 1, 1).data[0];
        if (Math.abs(red - 153) > 3)
          throw Error('Counted EEL must use the rounded initial count, got red ' + red);
      } finally {
        budgetPlayer.dispose();
      }
      const excessive = fmt.putCode(simple('q1,0,0'), 'per_frame_', 'n=5000;loop(n,q1=q1+1;);');
      const bad = {
        ...budgetSettings,
        decks: [{ name: 'Excessive frame', source: excessive }, settings.decks[1]],
      };
      const badPlayer = milkLab.createPlayer(budgetCanvas, bad, await milkLab.prepare(bad));
      try {
        let error = '';
        try {
          badPlayer.render(0, undefined, {});
        } catch (e) {
          error = e.message;
        }
        if (!error.includes('4096 counted iterations'))
          throw Error('Missing dynamic EEL budget error: ' + error);
      } finally {
        badPlayer.dispose();
      }
      window.unmount();
      return { radii };
    }, saved);
    console.log(
      'Native-pattern editor, export, headerless decks, replay, cutout and circle radii:',
      result,
    );
    for (const file of process.argv.slice(2)) {
      const bytes = await fs.readFile(file);
      const stats = await page.evaluate(async (raw) => {
        const { parseMilk, createMilkPlayer } = await import('./milk.js');
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const p = createMilkPlayer(c, await parseMilk(raw));
        const audio = {
          waveform: Uint8Array.from(
            { length: 1024 },
            (_, i) => 128 + Math.round(77 * Math.sin(i * 0.1)),
          ),
        };
        try {
          for (let i = 0; i < 12; i++)
            p.render(i / 30, { intensity: 0.65, motion: 0.4, scale: 0.5, hue: 0 }, audio);
          const image = c.getContext('2d').getImageData(0, 0, 160, 90).data;
          let lit = 0;
          for (let i = 0; i < image.length; i += 4)
            if (image[i] + image[i + 1] + image[i + 2] > 24) lit++;
          return { lit, total: 160 * 90 };
        } finally {
          p.dispose();
        }
      }, bytes.toString('latin1'));
      assert.ok(stats.lit > 50, path.basename(file) + ' should paint visible pixels');
      console.log(
        JSON.stringify({
          name: path.basename(file),
          sha256: createHash('sha256').update(bytes).digest('hex'),
          ...stats,
        }),
      );
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
