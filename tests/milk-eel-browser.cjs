// Probe the pinned converter, actual Butterchurn equation callbacks and GPU output.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const result = await page.evaluate(async () => {
      const { parseMilk, createMilkPlayer } = await import('./milk.js');
      const { putCode } = await import('./milk-lab-format.js');
      const base =
        'MILKDROP_PRESET_VERSION=201\nPSVERSION=2\nPSVERSION_COMP=2\n[preset00]\n' +
        'fDecay=1\nfWaveAlpha=0\nfGammaAdj=1\ncomp_1=`shader_body { ret=float3(q1,0,0); }\n';
      const controls = { motion: 0.4, intensity: 0.65, scale: 0.5, hue: 0 };
      const audio = { waveform: new Uint8Array(1024).fill(128) };
      async function probe(init, frame) {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 18;
        const source = putCode(putCode(base, 'per_frame_init_', init), 'per_frame_', frame);
        const preset = await parseMilk(source);
        const t = performance.now();
        let player;
        try {
          player = createMilkPlayer(canvas, preset);
          player.render(0, controls, audio);
          return { red: canvas.getContext('2d').getImageData(16, 9, 1, 1).data[0] };
        } catch (error) {
          let sticky = false;
          if (player) {
            try {
              player.render(1 / 30, controls, audio);
            } catch (again) {
              sticky = again === error;
            }
          }
          return {
            error: error.message,
            code: error.code,
            sticky,
            elapsedMs: performance.now() - t,
          };
        } finally {
          player?.dispose();
        }
      }
      return {
        conditional: await probe('', 'n=0;while(exec2(n+=1,n<3));q1=n/5;'),
        bulk: await probe(
          'n=0;loop(100000,megabuf(n)=0;gmegabuf(n)=0;n+=1;);megabuf(n-1)=0.4;',
          'q1=megabuf(99999);',
        ),
        infinite: await probe('while(exec2(n+=1,1));', 'q1=0;'),
        excessive: await probe('', 'n=0;while(exec2(n+=1,n<5000));q1=n;'),
      };
    });
    assert.ok(Math.abs(result.conditional.red - 153) <= 3, JSON.stringify(result.conditional));
    assert.ok(Math.abs(result.bulk.red - 102) <= 3, JSON.stringify(result.bulk));
    for (const key of ['infinite', 'excessive']) {
      assert.equal(result[key].code, 'PRISM_EEL_BUDGET');
      assert.ok(result[key].elapsedMs < 5000, JSON.stringify(result[key]));
    }
    assert.match(result.infinite.error, /initialization exceeded/);
    assert.match(result.excessive.error, /frame exceeded/);
    assert.equal(result.excessive.sticky, true);
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
