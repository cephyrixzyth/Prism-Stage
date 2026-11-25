// Profile the actual deck-local EEL budget on a local original .milk2 pair.
// Pass a file, deck A/B, and optional number of frames (default 60).
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const [file, which, frameCount = '60'] = process.argv.slice(2);
  const frames = Number(frameCount);
  if (
    !file ||
    !['A', 'B'].includes(which) ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > 1200
  )
    throw Error('Usage: node tests/milk-eel-profile.cjs <pair.milk2> A|B [1..1200 frames]');
  const raw = await fs.readFile(file, 'latin1');
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const result = await page.evaluate(
      async ({ raw, which, frames }) => {
        const { parseMilk, createMilkPlayer } = await import('./milk.js');
        const { splitDouble } = await import('./milk-lab-format.js');
        const deck = splitDouble(raw).settings.decks[which === 'A' ? 0 : 1];
        const preset = await parseMilk(deck.source);
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const audio = {
          waveform: Uint8Array.from(
            { length: 1024 },
            (_, i) => 128 + Math.round(53 * Math.sin(i * 0.17)),
          ),
        };
        const controls = { motion: 0.4, intensity: 0.65, scale: 0.5, hue: 0 };
        function sample(run) {
          let steps = 0,
            cells = 0,
            ms = 0,
            started = 0,
            held,
            depth = 0;
          const slot = Symbol.for('prism.milkdrop.counted-loop-budget');
          Object.defineProperty(globalThis, slot, {
            configurable: true,
            get: () => held,
            set(budget) {
              held = budget;
              const { enter, leave, step, clear } = budget;
              budget.enter = function () {
                if (depth++ === 0) started = performance.now();
                return enter.call(this);
              };
              budget.leave = function (part) {
                try {
                  return leave.call(this, part);
                } finally {
                  if (--depth === 0) ms += performance.now() - started;
                }
              };
              budget.step = function (part, prior) {
                steps++;
                return step.call(this, part, prior);
              };
              budget.clear = function (a, buffers, n, part) {
                cells += buffers.length * n;
                return clear.call(this, a, buffers, n, part);
              };
            },
          });
          try {
            run();
          } finally {
            delete globalThis[slot];
          }
          return { steps, cells, ms: Math.round(ms * 1000) / 1000 };
        }
        let player;
        const init = sample(() => {
          player = createMilkPlayer(canvas, preset);
        });
        try {
          const samples = [];
          for (let frame = 0; frame < frames; frame++)
            samples.push(sample(() => player.render(frame / 30, controls, audio)));
          const percentile = (key, p) => {
            const vals = samples.map((s) => s[key]).sort((a, b) => a - b);
            return vals[Math.round((vals.length - 1) * p)];
          };
          return {
            name: deck.name,
            frames,
            init,
            frame: {
              minSteps: percentile('steps', 0),
              medianSteps: percentile('steps', 0.5),
              maxSteps: percentile('steps', 1),
              medianEquationMs: percentile('ms', 0.5),
              p95EquationMs: percentile('ms', 0.95),
              maxEquationMs: percentile('ms', 1),
            },
          };
        } finally {
          player.dispose();
        }
      },
      { raw, which, frames },
    );
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
