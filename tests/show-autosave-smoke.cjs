// Run against a local studio with Playwright available to Node.
// Reproduces the three show-data loss paths: a stale tab closing, opening an
// example over the autosave, and reloading after a restore failure.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const { waitForStudio } = require('./readiness.cjs');
const assert = require('node:assert/strict');
const url = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
const KEY = 'prism-stage.show.v1';
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.PRISM_CHROME || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 840 } });
    const errors = [];
    const open = async () => {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      // Open on the stage: a lone new tab otherwise returns to the last page used.
      await p.goto(url + '#stage');
      await waitForStudio(p);
      return p;
    };
    const stored = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    const rename = async (p, name) => {
      await p.locator('#show-name').fill(name);
      await p.waitForFunction(
        ([k, n]) => JSON.parse(localStorage.getItem(k) || 'null')?.name === n,
        [KEY, name],
      );
    };

    // 1. A stale, untouched tab must not overwrite newer work when it closes.
    const first = await open();
    await rename(first, 'Saved earlier');
    const stale = await open();
    await rename(first, 'Newer work');
    await stale.close({ runBeforeUnload: true });
    await first.waitForTimeout(150);
    assert.equal((await stored(first)).name, 'Newer work');
    // The other tab is told that a newer copy exists.
    const other = await open();
    await rename(first, 'Newer work 2');
    await other.waitForFunction(() => document.getElementById('notice').textContent.includes('another tab'));
    await other.close({ runBeforeUnload: true });
    await first.waitForTimeout(150);
    assert.equal((await stored(first)).name, 'Newer work 2');

    // 1b. The same holds for Workshop drafts, which used to be saved on disposal.
    const DRAFT = 'prism-stage.workshop.v1';
    const draftName = (p) =>
      p.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null')?.name, DRAFT);
    const toWorkshop = async (p) => {
      await p.locator('[data-page="workshop"]').click();
      await p.locator('[data-w="name"]').waitFor();
      await p.waitForFunction(() => document.querySelector('[data-w="name"]').value !== '');
    };
    const renameDraft = async (p, name) => {
      await p.locator('[data-w="name"]').fill(name);
      await p.locator('[data-w="name"]').dispatchEvent('change');
      await p.waitForFunction(
        ([k, n]) => JSON.parse(localStorage.getItem(k) || 'null')?.name === n,
        [DRAFT, name],
      );
    };
    await toWorkshop(first);
    await renameDraft(first, 'Draft earlier');
    const staleDraft = await open();
    await toWorkshop(staleDraft);
    await renameDraft(first, 'Draft newer');
    await staleDraft.close({ runBeforeUnload: true });
    await first.waitForTimeout(150);
    assert.equal(await draftName(first), 'Draft newer');
    await first.locator('[data-page="stage"]').click();

    // 2. Opening an example keeps the displaced show and can switch back.
    await first.locator('[data-page="cues"]').click();
    await first.locator('#cue-example').selectOption('five-windows');
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Five Windows');
    assert.equal((await stored(first)).name, 'Five Windows');
    assert(await first.locator('#recover').isVisible());
    await first.waitForFunction(() => document.getElementById('notice').textContent.includes('was kept'));
    // A second example does not push the person's own show out of recovery.
    await first.locator('#cue-example').selectOption('twin-arch');
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Twin Arch');
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Newer work 2');
    assert.equal((await stored(first)).name, 'Newer work 2');
    // The swap is reversible.
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Twin Arch');
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Newer work 2');

    // 3. An unreadable saved show survives a reload, and is kept once editing starts.
    const broken = JSON.stringify({ format: 'prism-stage', version: 99, name: 'Future show' });
    await first.evaluate(([k, v]) => {
      localStorage.setItem(k, v);
      localStorage.removeItem(k + ':meta');
    }, [KEY, broken]);
    await first.close({ runBeforeUnload: true });
    const reloaded = await open();
    await reloaded.waitForFunction(() =>
      document.getElementById('notice').textContent.includes('could not be opened'),
    );
    await reloaded.reload();
    await waitForStudio(reloaded);
    await reloaded.waitForTimeout(500);
    assert.equal(await reloaded.evaluate((k) => localStorage.getItem(k), KEY), broken);
    await rename(reloaded, 'Fresh start');
    assert.equal(
      await reloaded.evaluate((k) => localStorage.getItem(k + ':recovery'), KEY),
      broken,
    );
    assert(await reloaded.locator('#recover').isVisible());
    await reloaded.close({ runBeforeUnload: true });
    assert.deepEqual(errors, []);
    console.log(
      'Show autosave smoke test passed. Stale tab and draft exit, example replacement with recovery, and unreadable-show reload verified.',
    );
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
