import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCueHistory } from '../cue-history.js';

test('undo and redo step through cue list edits', () => {
  const h = createCueHistory();
  let cues = [{ scene: 'a', seconds: 20 }];
  h.reset(cues);
  assert.equal(h.track(cues), false, 'no change, no step');
  cues.push({ scene: 'b', seconds: 10 });
  h.track(cues);
  cues[1].seconds = 30; // edited in place, as the cue rows do
  h.track(cues);
  assert.ok(h.canUndo && !h.canRedo);
  cues = h.undo();
  assert.equal(cues[1].seconds, 10);
  cues[0].seconds = 99; // the restored list is a fresh copy
  cues = h.undo();
  assert.deepEqual(cues, [{ scene: 'a', seconds: 20 }]);
  assert.equal(h.undo(), null);
  cues = h.redo();
  assert.equal(cues.length, 2);
  cues = h.redo();
  assert.equal(cues[1].seconds, 30);
  assert.equal(h.redo(), null);
});

test('a new edit drops the redo steps, and the limit holds', () => {
  const h = createCueHistory(3);
  h.reset([]);
  h.track([{ scene: 'a' }]);
  h.undo();
  assert.ok(h.canRedo);
  h.track([{ scene: 'b' }]);
  assert.ok(!h.canRedo);
  for (let i = 0; i < 6; i++) h.track([{ scene: String(i) }]);
  let n = 0;
  while (h.undo()) n++;
  assert.equal(n, 3);
  h.reset([{ scene: 'x' }]);
  assert.ok(!h.canUndo && !h.canRedo);
});
