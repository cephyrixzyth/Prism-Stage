import test from 'node:test';
import assert from 'node:assert/strict';
import { createTabPresence, TABS_KEY } from '../tab-presence.js';

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('tabs see each other until one stops or goes stale', () => {
  const storage = memory();
  let t = 1000;
  const a = createTabPresence({ storage, now: () => t });
  const b = createTabPresence({ storage, now: () => t });
  assert.equal(a.others(), 0);
  a.start();
  assert.equal(b.others(), 1);
  assert.equal(a.others(), 0);
  b.start();
  assert.equal(a.others(), 1);
  b.stop();
  assert.equal(a.others(), 0);
  t += 7000;
  assert.equal(b.others(), 0, 'a tab that stopped beating expires');
  a.stop();
  assert.equal(storage.getItem(TABS_KEY), null);
});
