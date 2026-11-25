// Raw presets without their companion files open in a private, repairable draft.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const source = [
  'MILKDROP_PRESET_VERSION=201',
  'PSVERSION=3',
  'PSVERSION_WARP=0',
  'PSVERSION_COMP=3',
  '[preset00]',
  'fDecay=0.95',
  'nWaveMode=0',
  'comp_1=`shader_body',
  'comp_2=`{',
  'comp_3=`    ret = tex2D(sampler_quilt,uv).rgb;',
  'comp_4=`}',
].join('\n');
const base = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    p.setDefaultTimeout(30000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const w = (k) => p.locator('[data-w="' + k + '"]');
    const waitText = (sel, s) =>
      p.waitForFunction(([sel, s]) => document.querySelector(sel)?.textContent === s, [sel, s]);
    await p.goto(base);
    await p.waitForFunction(() => document.querySelector('#scene-name')?.textContent?.trim());
    const live = await p.locator('#scene-name').textContent();
    await p
      .locator('#preset-file')
      .setInputFiles({
        name: 'Unlinked quilt.milk',
        mimeType: 'text/plain',
        buffer: Buffer.from(source),
      });
    await p.waitForFunction(
      () =>
        location.hash === '#workshop' &&
        document.querySelector('[data-w="name"]')?.value === 'Unlinked quilt',
    );
    await p.waitForFunction(() =>
      document.querySelector('[data-w="state"]')?.textContent.toLowerCase().includes('quilt'),
    );
    assert.equal(await p.locator('#scene-name').textContent(), live);
    assert(await w('take').isDisabled());
    const relink = p.getByLabel('Link shader texture quilt', { exact: true });
    await relink.setInputFiles(path.join(__dirname, '../examples/sprites/prism-beacon.png'));
    await waitText('[data-w="state"]', 'Preview ready');
    const [download] = await Promise.all([p.waitForEvent('download'), w('export').click()]);
    const art = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    assert.equal(art.model.layers[0].settings.shaderTextures[0].name.toLowerCase(), 'quilt');
    await w('take').click();
    await waitText('#scene-name', 'Unlinked quilt');
    delete art.model.layers[0].settings.shaderTextures;
    art.name = 'Native quilt without an attachment';
    await w('file').setInputFiles({
      name: 'quilt.prismart.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(art)),
    });
    await p.waitForFunction(
      () => document.querySelector('[data-w="name"]')?.value === 'Native quilt without an attachment',
    );
    assert.equal(await p.locator('#scene-name').textContent(), 'Unlinked quilt');
    await relink.setInputFiles(path.join(__dirname, '../examples/sprites/prism-beacon.png'));
    await waitText('[data-w="state"]', 'Preview ready');
    assert.deepEqual(errors, []);
    console.log(
      'Stage import handed a missing named sampler to a private draft. Relinking enabled export and Take Live; reopening and repairing an incomplete native artwork preserved the program.',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
