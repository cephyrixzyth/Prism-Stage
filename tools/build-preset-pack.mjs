// Rebuild the downloadable individual artworks from the same recipes as the live library.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANKS, PRESETS } from '../preset-catalog.js';
import { buildPresetModel } from '../preset-recipe.js';

const destination = fileURLToPath(new URL('../factory-presets-v1.zip', import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--check'))
  throw Error('Use node tools/build-preset-pack.mjs [--check].');
const checkOnly = args[0] === '--check';
const tree = await mkdtemp(path.join(tmpdir(), 'prism-factory-pack-'));
try {
  for (const bank of BANKS) {
    const folder = path.join(tree, bank.title);
    await mkdir(folder);
    const entries = PRESETS.filter((p) => p.bank === bank.slug);
    for (const entry of entries) {
      const model = await buildPresetModel(bank, entry.index);
      const document = { format: 'prism-artwork', version: 1, name: entry.name, model };
      const number = String(entry.index + 1).padStart(3, '0');
      await writeFile(
        path.join(folder, number + ' - ' + entry.name + '.prismart.json'),
        JSON.stringify(document) + '\n',
      );
    }
  }
  execFileSync(
    'python3',
    [
      '-c',
      `
import os, pathlib, sys, tempfile, zipfile
root, target = map(pathlib.Path, sys.argv[1:3])
expected = int(sys.argv[3])
def verify(archive):
    with zipfile.ZipFile(archive) as z:
        models={p.relative_to(root).as_posix():p for p in root.rglob("*.prismart.json")}
        assert len(models)==len(z.infolist())==expected and set(z.namelist())==set(models)
        for name,path in models.items():
            if z.read(name)!=path.read_bytes():
                raise ValueError("Preset differs from recipe: "+name)
if sys.argv[4]=='check':
    verify(target)
    sys.exit()
fd, scratch = tempfile.mkstemp(dir=target.parent, suffix=".partial")
os.close(fd)
try:
    with zipfile.ZipFile(scratch, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for f in sorted(root.rglob("*.prismart.json")):
            member = zipfile.ZipInfo(f.relative_to(root).as_posix())
            member.external_attr = 0o100644 << 16
            z.writestr(member, f.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    verify(scratch)
    os.chmod(scratch, 0o644)
    os.replace(scratch, target)
finally:
    if os.path.exists(scratch): os.unlink(scratch)
`,
      tree,
      destination,
      String(PRESETS.length),
      checkOnly ? 'check' : 'build',
    ],
    { stdio: 'inherit' },
  );
  console.log(
    (checkOnly ? 'Verified ' : 'Packed ') +
      PRESETS.length +
      ' artworks across ' +
      BANKS.length +
      ' collections.',
  );
} finally {
  await rm(tree, { recursive: true, force: true });
}
