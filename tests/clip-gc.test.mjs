import assert from 'node:assert/strict';
import test from 'node:test';
import { collectHashes, planClipSweep, CLIP_GRACE_MS } from '../media-assets.js';

const a = 'a'.repeat(64),
  b = 'b'.repeat(64),
  c = '0123456789abcdef'.repeat(4);

test('collectHashes finds clip hashes in objects, raw JSON and escaped snapshots', () => {
  const show = { assets: [{ model: { layers: [{ clip: { hash: a } }] } }] };
  const escaped = JSON.stringify({ history: [JSON.stringify({ clip: { hash: b } })] });
  const found = collectHashes([show, escaped, 'prefix' + c + 'suffix', null, undefined]);
  assert.deepEqual([...found].sort(), [c, a, b].sort());
  // A longer hex run is not a clip hash, and a run inside letters g-z still counts.
  assert.equal(collectHashes(['f' + c]).size, 0);
  assert.ok(collectHashes(['x' + c + 'y']).has(c));
});

test('planClipSweep keeps referenced clips and starts the grace period for new orphans', () => {
  const now = 1_000_000_000_000;
  const plan = planClipSweep({ stored: [a, b], referenced: new Set([a]), ledger: {}, now });
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.ledger, { [b]: now });
});

test('planClipSweep removes clips only after the full grace period', () => {
  const now = 1_000_000_000_000;
  const early = planClipSweep({
    stored: [b],
    referenced: new Set(),
    ledger: { [b]: now - CLIP_GRACE_MS + 1 },
    now,
  });
  assert.deepEqual(early.remove, []);
  assert.deepEqual(early.ledger, { [b]: now - CLIP_GRACE_MS + 1 });
  const late = planClipSweep({
    stored: [b],
    referenced: new Set(),
    ledger: { [b]: now - CLIP_GRACE_MS },
    now,
  });
  assert.deepEqual(late.remove, [b]);
  assert.deepEqual(late.ledger, {});
});

test('planClipSweep forgets clips that are referenced again or no longer stored', () => {
  const now = 1_000_000_000_000;
  const plan = planClipSweep({
    stored: [a],
    referenced: new Set([a]),
    ledger: { [a]: 1, [b]: 1 },
    now,
  });
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.ledger, {});
});

test('planClipSweep restarts the clock for invalid or future ledger times', () => {
  const now = 1_000_000_000_000;
  const plan = planClipSweep({
    stored: [a, b],
    referenced: new Set(),
    ledger: { [a]: 'soon', [b]: now + 5 },
    now,
    graceMs: 0,
  });
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.ledger, { [a]: now, [b]: now });
});
