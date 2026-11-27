import assert from 'node:assert/strict';
import test from 'node:test';
import { autoPool, createSceneMarks, matchesFilter, mutateControls, sanitizeMarks } from '../scene-marks.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

test('marks persist ratings, labels, skip and hotkeys', () => {
  const storage = memory();
  const a = createSceneMarks(storage);
  a.set('aurora', { rating: 4, color: 'blue', skip: true, hotkey: 'KeyQ' });
  const b = createSceneMarks(storage);
  assert.deepEqual(b.get('aurora'), { rating: 4, color: 'blue', skip: true, hotkey: 'KeyQ' });
  assert.equal(b.sceneForKey('KeyQ'), 'aurora');
  b.set('aurora', { rating: undefined, skip: undefined });
  assert.deepEqual(b.get('aurora'), { color: 'blue', hotkey: 'KeyQ' });
});

test('sanitize drops bad values', () => {
  const clean = sanitizeMarks({ scenes: { ok: { rating: 9, color: 'pink', hotkey: '!!' }, 'bad id!': { rating: 3 } } });
  assert.deepEqual(clean.scenes, {});
});

test('autopilot pool honours skip, ratings and playlists', () => {
  const marks = createSceneMarks(memory());
  const scenes = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  marks.set('a', { skip: true });
  marks.set('b', { rating: 3 });
  marks.set('c', { rating: 5 });
  assert.deepEqual(autoPool(scenes, marks).map((s) => s.id), ['b', 'c', 'd']);
  assert.deepEqual(autoPool(scenes, marks, 'rated').map((s) => s.id), ['b', 'c']);
  assert.deepEqual(autoPool(scenes, marks, 'top').map((s) => s.id), ['c']);
  marks.createPlaylist('Set 1');
  marks.toggleInPlaylist('Set 1', 'd');
  assert.deepEqual(autoPool(scenes, marks, 'playlist').map((s) => s.id), ['d']);
  assert.equal(matchesFilter({ id: 'd' }, marks, 'playlist:Set 1'), true);
  assert.equal(matchesFilter({ id: 'b' }, marks, 'playlist:Set 1'), false);
});

test('mutations stay in range', () => {
  const set = mutateControls({ intensity: 1, scale: 0, motion: 0.5, hue: 0.95 }, 8, 0.5);
  assert.equal(set.length, 8);
  for (const c of set) for (const v of Object.values(c)) assert.ok(v >= 0 && v <= 1);
});
