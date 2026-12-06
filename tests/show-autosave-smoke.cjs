// Run against a local studio with Playwright available to Node.
// Exercises stale tabs, edits during show parsing, and recovery under quota pressure.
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

    // 2. Open an example whose parser is waiting on its factory catalog. The
    // latest edit can't reach the primary autosave but must reach recovery.
    let releaseCatalog, catalogRequested;
    const catalogGate = new Promise((resolve) => (releaseCatalog = resolve));
    const parsing = new Promise((resolve) => (catalogRequested = resolve));
    await first.route('**/preset-catalog.js', async (route) => {
      catalogRequested();
      await catalogGate;
      await route.continue();
    }, { times: 1 });
    await first.locator('[data-page="cues"]').click();
    await first.locator('#cue-example').selectOption('five-windows');
    await parsing;
    await first.evaluate((key) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, value) {
        if (k === key && JSON.parse(value).name === 'Edit during parsing')
          throw new DOMException('Primary quota exceeded', 'QuotaExceededError');
        return set.call(this, k, value);
      };
      window.restorePrimaryStorage = () => (Storage.prototype.setItem = set);
    }, KEY);
    await first.locator('#show-name').fill('Edit during parsing');
    releaseCatalog();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Five Windows');
    assert.equal((await stored(first)).name, 'Five Windows');
    assert(await first.locator('#recover').isVisible());
    assert.equal(
      await first.evaluate((k) => JSON.parse(localStorage.getItem(k + ':recovery')).name, KEY),
      'Edit during parsing',
    );
    await first.evaluate(() => window.restorePrimaryStorage());
    await first.waitForFunction(() => document.getElementById('notice').textContent.includes('was kept'));
    // A second example does not push the person's own show out of recovery.
    await first.locator('#cue-example').selectOption('twin-arch');
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Twin Arch');
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Edit during parsing');
    assert.equal((await stored(first)).name, 'Edit during parsing');
    // The swap is reversible.
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Twin Arch');
    await first.locator('#recover').click();
    await first.waitForFunction(() => document.querySelector('#show-name').value === 'Edit during parsing');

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

    // 4. Deny localStorage recovery and abort the real IndexedDB transaction.
    // Canceling the confirmation keeps the current edits and earlier records.
    await reloaded.evaluate((key) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, value) {
        if (k === key || k === key + ':recovery')
          throw new DOMException('Test quota exceeded', 'QuotaExceededError');
        return set.call(this, k, value);
      };
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args);
        if (this.name === 'snapshots') this.transaction.abort();
        return request;
      };
      window.restoreStorage = () => {
        Storage.prototype.setItem = set;
        IDBObjectStore.prototype.put = put;
      };
    }, KEY);
    await reloaded.locator('#show-name').fill('Unsaved quota edit');
    await reloaded.locator('[data-page="cues"]').click();
    const confirmReplacement = reloaded.waitForEvent('dialog', { timeout: 10000 }).then(async (dialog) => {
      const message = dialog.message();
      await dialog.dismiss();
      return message;
    });
    const [confirmation] = await Promise.all([
      confirmReplacement, reloaded.locator('#cue-example').selectOption('twin-arch'),
    ]);
    assert.match(confirmation, /Unsaved quota edit/);
    assert.equal(await reloaded.locator('#show-name').inputValue(), 'Unsaved quota edit');
    assert.equal((await stored(reloaded)).name, 'Fresh start');
    assert.equal(await reloaded.evaluate((k) => localStorage.getItem(k + ':recovery'), KEY), broken);
    await reloaded.evaluate(() => window.restoreStorage());

    // The normal pagehide path still commits without waiting for an async task.
    await reloaded.close({ runBeforeUnload: true });
    const afterExit = await open();
    assert.equal((await stored(afterExit)).name, 'Unsaved quota edit');
    assert.deepEqual(errors, []);
    console.log(
      'Show autosave smoke test passed. Stale tabs, edits during parsing, quota recovery, and pagehide verified.',
    );
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
