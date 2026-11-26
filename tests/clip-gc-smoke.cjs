// Start the local studio first. Checks that stored video clips are swept only
// when nothing references them, and that abandoned uploads leave no clip.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const origin = process.env.PRISM_URL || 'http://127.0.0.1:4863/';
async function test() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PRISM_CHROME || undefined,
  });
  const fixture = await fs.readFile(path.join(__dirname, 'fixtures', 'media-rgb.webm'));
  try {
    const p = await (await browser.newContext()).newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(new URL('output.html', origin).href);
    const result = await p.evaluate(async (data) => {
      const assets = await import('./media-assets.js');
      const { mediaLab } = await import('./media-lab.js');
      const keys = () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('prism-stage-local-media', 1);
          open.onsuccess = () => {
            const r = open.result.transaction('clips').objectStore('clips').getAllKeys();
            r.onsuccess = () => {
              open.result.close();
              resolve(r.result);
            };
            r.onerror = () => reject(r.error);
          };
          open.onerror = () => reject(open.error);
        });
      const bytes = Uint8Array.from(data);
      // A second, distinct clip: same video, different trailing bytes.
      const variant = new Uint8Array(bytes.length + 1);
      variant.set(bytes);
      const clipA = await assets.storeClip(new File([bytes], 'a.webm'));
      const clipB = await assets.storeClip(new File([variant], 'b.webm'));
      localStorage.clear();
      // A recovery copy stores the clip as escaped JSON inside another string.
      localStorage.setItem(
        'prism-stage.show.v1:recovery',
        JSON.stringify({ show: JSON.stringify({ assets: [{ clip: clipA }] }) }),
      );
      const now = Date.now(),
        day = 864e5;
      const first = await assets.collectClipGarbage({ now, graceMs: 14 * day });
      const afterFirst = (await keys()).sort();
      // Live, unsaved state in this tab also protects a clip.
      const release = assets.addClipReferences(() => ({ clip: clipB }));
      const live = await assets.collectClipGarbage({ now: now + 15 * day, graceMs: 14 * day });
      release();
      const relisted = await assets.collectClipGarbage({ now: now + 15 * day, graceMs: 14 * day });
      const swept = await assets.collectClipGarbage({ now: now + 30 * day, graceMs: 14 * day });
      const afterSweep = await keys();
      const ledgerEmpty = localStorage.getItem(assets.ORPHAN_LEDGER_KEY) === null;
      // Unreadable storage must not delete anything.
      const storageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
      const clipC = await assets.storeClip(new File([variant], 'c.webm'));
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('blocked');
        },
      });
      let blockedThrew = false;
      try {
        await assets.collectClipGarbage({ now: now + 90 * day, graceMs: 0 });
      } catch {
        blockedThrew = true;
      }
      const blockedDiscard = await assets.discardClip(clipC.hash);
      if (storageDescriptor) Object.defineProperty(window, 'localStorage', storageDescriptor);
      else delete window.localStorage;
      const afterBlocked = await keys();
      // discardClip keeps referenced clips and removes unreferenced ones.
      const keptReferenced = !(await assets.discardClip(clipA.hash));
      const discarded = await assets.discardClip(clipC.hash);
      const afterDiscard = await keys();
      // Abandoned upload: close the media editor while the clip is still saving.
      const host = document.createElement('main');
      document.body.replaceChildren(host);
      const dispose = mediaLab.mountEditor(host, { ...mediaLab.defaults(), source: 'video' }, () => {});
      const input = [...host.querySelectorAll('input[type=file]')].find(
        (i) => i.getAttribute('aria-label') === 'Choose or replace clip',
      );
      const transfer = new DataTransfer();
      transfer.items.add(new File([variant], 'abandoned.webm', { type: 'video/webm' }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
      dispose();
      let afterAbandon = [];
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 50));
        afterAbandon = await keys();
        // storeClip writes then the lab discards; wait for both to settle.
        if (i > 20 && afterAbandon.length === 1) break;
      }
      return {
        hashes: { a: clipA.hash, b: clipB.hash },
        first,
        afterFirst,
        live,
        relisted,
        swept,
        afterSweep,
        ledgerEmpty,
        blockedThrew,
        blockedDiscard,
        afterBlocked,
        keptReferenced,
        discarded,
        afterDiscard,
        afterAbandon,
      };
    }, [...fixture]);
    const { a, b } = result.hashes;
    assert.notEqual(a, b);
    assert.deepEqual(result.first.removed, [], 'first sweep only records orphans');
    assert.deepEqual(result.first.pending, [b]);
    assert.deepEqual(result.afterFirst, [a, b].sort());
    assert.deepEqual(result.live.removed, [], 'live references keep a clip');
    assert.deepEqual(result.relisted.removed, [], 'a clip referenced again restarts its grace');
    assert.deepEqual(result.swept.removed, [b]);
    assert.deepEqual(result.afterSweep, [a], 'the clip in the recovery copy survives');
    assert.ok(result.ledgerEmpty);
    assert.ok(result.blockedThrew, 'sweep stops when references cannot be read');
    assert.equal(result.blockedDiscard, false);
    assert.equal(result.afterBlocked.length, 2);
    assert.ok(result.keptReferenced);
    assert.ok(result.discarded);
    assert.deepEqual(result.afterDiscard, [a]);
    assert.deepEqual(result.afterAbandon, [a], 'an abandoned upload leaves no clip');
    assert.deepEqual(errors, []);
    console.log('clip garbage collection: ok');
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
