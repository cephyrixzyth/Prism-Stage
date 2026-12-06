import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from '../autosave.js';

function memoryStorage(limit = Infinity) {
  const map = new Map();
  const size = () => [...map.values()].reduce((n, v) => n + v.length, 0);
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      const previous = map.get(k);
      map.set(k, String(v));
      if (size() > limit) {
        if (previous === undefined) map.delete(k);
        else map.set(k, previous);
        throw new Error('QuotaExceededError');
      }
    },
    removeItem: (k) => map.delete(k),
  };
}
let counter = 0;
const tab = (storage, key = 'show') =>
  createAutosave(key, { storage, makeStamp: () => 'stamp-' + ++counter, describe: (raw) => raw });

function deferredOverflow() {
  const entries = new Map();
  const writes = [];
  return {
    entries,
    writes,
    store: {
      put: (key, raw) =>
        new Promise((resolve, reject) => {
          writes.push({
            commit() {
              entries.set(key, raw);
              resolve();
            },
            reject,
          });
        }),
      get: async (key) => entries.get(key),
      delete: async (key) => void entries.delete(key),
    },
  };
}

test('an untouched tab never writes, even when it holds an older snapshot', () => {
  const storage = memoryStorage();
  const a = tab(storage),
    b = tab(storage);
  a.load();
  b.load();
  a.touch();
  assert.equal(a.save('newer'), 'saved');
  // Tab B closes without edits: its stale state must not replace the newer save.
  assert.equal(b.save('older'), 'clean');
  assert.equal(storage.getItem('show'), 'newer');
  assert.equal(b.recovery(), null);
});

test('real edits over another tab’s newer save keep that save for recovery', () => {
  const storage = memoryStorage();
  const a = tab(storage),
    b = tab(storage);
  a.load();
  b.load();
  a.touch();
  a.save('from A');
  assert.equal(b.changedElsewhere(), true);
  b.touch();
  assert.equal(b.save('from B'), 'saved-kept');
  assert.equal(storage.getItem('show'), 'from B');
  assert.equal(b.recovery().raw, 'from A');
  assert.equal(b.recovery().reason, 'other-tab');
  // The tab that saved last keeps saving normally afterwards.
  b.touch();
  assert.equal(b.save('from B again'), 'saved');
});

test('a touch that leaves the content unchanged does not write', () => {
  const storage = memoryStorage();
  storage.setItem('show', 'same');
  const a = tab(storage);
  a.load();
  a.settle('same');
  a.touch();
  assert.equal(a.save('same'), 'clean');
  assert.equal(a.unsaved, false);
});

test('keep moves an edited show to recovery and skips an unedited opened one', () => {
  const storage = memoryStorage();
  const a = tab(storage);
  a.load();
  a.touch();
  a.save('my work');
  assert.equal(a.keep('replaced'), 'kept');
  a.save('Five Windows', { force: true, edited: false });
  assert.equal(a.recovery().raw, 'my work');
  // Opening a second example must not push the person’s work out of recovery.
  assert.equal(a.keep('replaced'), 'skipped');
  a.save('Twin Arch', { force: true, edited: false });
  assert.equal(a.recovery().raw, 'my work');
  assert.equal(a.recovery().name, 'my work');
  // Swapping back always keeps what it replaces.
  assert.equal(a.keep('restored', { always: true }), 'kept');
  a.save('my work', { force: true });
  assert.equal(a.recovery().raw, 'Twin Arch');
});

test('an unreadable record is never replaced without a recovery copy', () => {
  const storage = memoryStorage();
  storage.setItem('show', '{"version":99}');
  const a = tab(storage);
  a.load();
  a.reject();
  a.settle('blank session');
  // Reloading or closing without edits leaves the record alone.
  assert.equal(a.save('blank session'), 'clean');
  assert.equal(storage.getItem('show'), '{"version":99}');
  // The first real edit keeps it as the recovery copy.
  a.touch();
  assert.equal(a.save('blank session with an edit'), 'saved-kept');
  assert.equal(a.recovery().raw, '{"version":99}');
  assert.equal(a.recovery().reason, 'unreadable');
});

test('keep reports failure when storage has no room for the recovery copy', () => {
  const storage = memoryStorage(40);
  const a = tab(storage);
  a.load();
  a.touch();
  a.save('x'.repeat(24));
  assert.equal(a.keep('replaced'), 'failed');
  assert.equal(a.recovery(), null);
  assert.equal(storage.getItem('show'), 'x'.repeat(24));
});

test('a full storage surfaces as an error from save', () => {
  const storage = memoryStorage(10);
  const a = tab(storage);
  a.load();
  a.touch();
  assert.throws(() => a.save('y'.repeat(20)));
  assert.equal(a.unsaved, true);
});

test('a recovery copy too large for localStorage moves to the overflow store', async () => {
  const storage = memoryStorage(300);
  const big = new Map();
  const overflow = {
    put: async (k, v) => void big.set(k, v),
    get: async (k) => big.get(k),
    delete: async (k) => void big.delete(k),
  };
  const make = () => createAutosave('show', { storage, overflow, makeStamp: () => 'stamp-' + ++counter });
  const a = make(),
    b = make();
  a.load();
  b.load();
  a.touch();
  a.save('A'.repeat(125));
  b.touch();
  // b overwrites a's record, which no longer fits beside it in localStorage.
  assert.equal(await b.save('B'.repeat(120)), 'saved-kept');
  const copy = b.recovery();
  assert.equal(copy.raw, null);
  assert.equal(copy.where, 'overflow');
  assert.equal(await b.recoveryText(), 'A'.repeat(125));
  b.discardRecovery();
  await Promise.resolve();
  assert.equal(b.recovery(), null);
  assert.equal(big.size, 0);
});

test('without a usable recovery store a stale save fails and leaves the earlier show', () => {
  const storage = memoryStorage(300);
  const a = createAutosave('show', { storage }),
    b = createAutosave('show', { storage });
  a.load();
  b.load();
  a.touch();
  a.save('A'.repeat(100));
  b.touch();
  assert.equal(b.save('B'.repeat(150)), 'failed');
  assert.equal(b.unsaved, true);
  assert.equal(storage.getItem('show'), 'A'.repeat(100));
});

test('an overflow save keeps the primary intact until its recovery transaction commits', async () => {
  const storage = memoryStorage(300);
  const { store, writes } = deferredOverflow();
  const make = () => createAutosave('show', { storage, overflow: store, makeStamp: () => 'stamp-' + ++counter });
  const a = make(), b = make();
  a.load();
  b.load();
  a.touch();
  const original = 'A'.repeat(125);
  assert.equal(a.save(original), 'saved');
  b.touch();
  const incoming = 'B'.repeat(120);
  const pending = b.save(incoming);
  assert.equal(storage.getItem('show'), original);
  assert.equal(b.recovery(), null);
  assert.equal(b.unsaved, true);
  writes[0].commit();
  assert.equal(await pending, 'saved-kept');
  const refreshed = make();
  assert.equal(refreshed.load(), incoming);
  assert.equal(await refreshed.recoveryText(), original);
});

test('a rejected overflow save preserves the primary and the prior recovery copy', async () => {
  const storage = memoryStorage(300);
  const { store, writes } = deferredOverflow();
  const make = () => createAutosave('show', { storage, overflow: store, makeStamp: () => 'stamp-' + ++counter });
  const a = make(), b = make();
  const original = 'A'.repeat(125);
  a.load();
  b.load();
  a.touch();
  a.save(original);
  storage.setItem('show:recovery', 'older copy');
  b.touch();
  const pending = b.save('B'.repeat(145));
  writes[0].reject(new Error('transaction aborted'));
  assert.equal(await pending, 'failed');
  assert.equal(b.unsaved, true);
  assert.equal(storage.getItem('show'), original);
  assert.equal(b.recovery().raw, 'older copy');
});

test('an overflow completion cannot publish a recovery copy after a newer save', async () => {
  const storage = memoryStorage(300);
  const { store, writes } = deferredOverflow();
  const make = () => createAutosave('show', { storage, overflow: store, makeStamp: () => 'stamp-' + ++counter });
  const a = make(), b = make(), c = make();
  a.load();
  b.load();
  c.load();
  a.touch();
  a.save('A'.repeat(125));
  b.touch();
  c.touch();
  const stale = b.save('B'.repeat(125));
  const current = c.save('C'.repeat(125));
  writes[1].commit();
  assert.equal(await current, 'saved-kept');
  writes[0].commit();
  assert.equal(await stale, 'stale');
  assert.equal(storage.getItem('show'), 'C'.repeat(125));
  assert.equal(await c.recoveryText(), 'A'.repeat(125));
});
