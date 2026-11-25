// Render an extracted local MilkDrop pack. Files are never sent to external services.
// Pass the data root (typically containing presets/, textures/ and sprites/).
// Optionally append --expect evidence/milkdrop-sprite-compatibility.json to check the official corpus.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
function textureHashes(rows = []) {
  return rows.map((r) => r.name.toLowerCase() + '/' + r.sha256).sort().join('|');
}

(async () => {
  const input = process.argv[2];
  if (!input) throw Error('Pass the local extracted MilkDrop data directory.');
  const expectPath = process.argv[3] === '--expect' && process.argv[4];
  if (process.argv.length > 3 && (!expectPath || process.argv.length !== 5)) {
    throw Error('Usage: node tests/milk-sprite-pack.cjs <data> [--expect <evidence.json>]');
  }
  const expected = expectPath ? JSON.parse(await fs.readFile(expectPath, 'utf8')) : null;
  const results = [];
  function report(record) {
    results.push(record);
    console.log(JSON.stringify(record));
  }
  const root = path.resolve(input),
    files = [];
  async function visit(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) await visit(file);
      else if (e.isFile()) files.push(file);
    }
  }
  await visit(root);
  const assets = new Map(
    files.map((f) => [path.relative(root, f).split(path.sep).join('/').toLowerCase(), f]),
  );
  const textureFiles = new Map();
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.jfif', '.webp'].includes(ext)) continue;
    const dirs = path.relative(root, path.dirname(f)).toLowerCase().split(path.sep);
    if (dirs[0] && !dirs.includes('textures')) continue;
    const stem = path.basename(f, path.extname(f)).toLowerCase();
    const matches = textureFiles.get(stem) || [];
    matches.push(f);
    textureFiles.set(stem, matches);
  }
  const byName = new Map();
  for (const f of files) {
    const name = path.basename(f).toLowerCase();
    byName.set(name, byName.has(name) ? null : f);
  }
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    await page.evaluate(async () => {
      const { namedTextureRefs, embedShaderTexture } = await import('./milk-textures.js');
      if (typeof namedTextureRefs !== 'function' || typeof embedShaderTexture !== 'function') {
        throw Error('The served build lacks the MilkDrop shader texture helpers.');
      }
    });
    let blocks = 0,
      drawn = 0;
    for (const f of files.filter((f) => f.toLowerCase().endsWith('.milk2'))) {
      const bytes = await fs.readFile(f);
      const raw = bytes.toString('latin1').replace(/\r/g, '');
      const ref = raw.match(/^\[SPRITE1_BEGIN\]\n[\s\S]*?^SpriteName=(.+)$/m)?.[1]?.trim();
      if (!ref || !/^sprite=1\s*$/im.test(raw)) continue;
      blocks++;
      const relative = ref.replaceAll('\\', '/').toLowerCase(),
        file = assets.get(relative) || byName.get(relative.split('/').at(-1));
      const record = {
        file: path.relative(root, f),
        reference: ref,
        sha256: sha256(bytes),
      };
      if (!file) {
        report({ ...record, error: 'Local sprite image missing or basename ambiguous.' });
        continue;
      }
      try {
        const spriteBytes = await fs.readFile(file);
        record.spriteSHA256 = sha256(spriteBytes);
        const image = spriteBytes.toString('base64');
        const refs = await page.evaluate(async (raw) => {
          const { splitDouble } = await import('./milk-lab-format.js');
          const { namedTextureRefs } = await import('./milk-textures.js');
          const bindings = new Map();
          for (const [i, deck] of splitDouble(raw).settings.decks.entries()) {
            for (const ref of namedTextureRefs(deck.source)) {
              const key = ref.name.toLowerCase();
              const value = bindings.get(key) || { name: ref.name, usedBy: [] };
              value.usedBy.push({ deck: i ? 'B' : 'A', passes: ref.passes });
              bindings.set(key, value);
            }
          }
          return [...bindings.values()];
        }, raw);
        record.shaderTextures = [];
        const textures = [];
        for (const ref of refs) {
          const matches = textureFiles.get(ref.name.toLowerCase()) || [];
          if (matches.length !== 1) {
            throw Error(
              'Expected one local shader texture for ' + ref.name + ', found ' + matches.length,
            );
          }
          const filename = path.basename(matches[0]);
          const bytes = await fs.readFile(matches[0]);
          record.shaderTextures.push({ ...ref, filename, sha256: sha256(bytes) });
          textures.push({ name: ref.name, filename, image: bytes.toString('base64') });
        }
        const stats = await page.evaluate(
          async ({ raw, image, filename, textures }) => {
            const { milkLab } = await import('./milk-lab.js'),
              { splitDouble } = await import('./milk-lab-format.js'),
              { embedSprite } = await import('./milk-sprite.js'),
              { embedShaderTexture } = await import('./milk-textures.js');
            const { settings } = splitDouble(raw),
              src = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
            settings.spriteImage = await embedSprite(new File([src], filename));
            settings.shaderTextures = await Promise.all(
              textures.map(async (texture) => {
                const bytes = Uint8Array.from(atob(texture.image), (c) => c.charCodeAt(0));
                return {
                  name: texture.name,
                  image: await embedShaderTexture(new File([bytes], texture.filename)),
                };
              }),
            );
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const data = await milkLab.prepare(settings),
              player = milkLab.createPlayer(c, settings, data);
            try {
              const audio = {
                waveform: Uint8Array.from(
                  { length: 1024 },
                  (_, i) => 128 + Math.round(53 * Math.sin(i * 0.17)),
                ),
              };
              for (let f = 0; f < 5; f++) player.render(f / 30, undefined, audio);
              const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
              let lit = 0;
              for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 24) lit++;
              return {
                lit,
                total: c.width * c.height,
                spriteDiagnostics: data.sprite.model.diagnostics,
              };
            } finally {
              player.dispose();
            }
          },
          { raw, image, filename: path.basename(file), textures },
        );
        if (stats.lit > 0) drawn++;
        report({ ...record, ...stats });
      } catch (error) {
        report({ ...record, error: error.message.split('\n')[0] });
      }
    }
    if (!blocks)
      throw Error('No .milk2 file with an image sprite block found under that directory.');
    console.log(JSON.stringify({ spritePairs: blocks, drawn, failedOrDark: blocks - drawn }));
    if (expected) {
      const errors = [];
      if (blocks !== expected.originalSpritePairs) errors.push('Original sprite pair count differs.');
      for (const item of expected.results) {
        const found = results.find((r) => r.sha256 === item.presetSHA256);
        if (!found || found.spriteSHA256 !== item.spriteSHA256) {
          errors.push('Source or sprite hash differs for ' + item.preset);
          continue;
        }
        if (textureHashes(found.shaderTextures) !== textureHashes(item.shaderTextures)) {
          errors.push('Shader texture hashes differ for ' + item.preset);
        }
        if (item.lit > 0 && !(found.lit > 0)) {
          errors.push(item.preset + ' · ' + (found.error || 'dark'));
        }
      }
      if (errors.length) throw Error(errors.join('\n'));
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
