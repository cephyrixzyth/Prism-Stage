import test from 'node:test';
import assert from 'node:assert/strict';
import { nextNavigation, startNavigation } from '../cue-navigation.js';

test('shuffle visits each row once per cycle, avoids adjacent repeats and keeps a bounded history', () => {
  let cursor = startNavigation();
  let previous = -1;
  for (let cycle = 0; cycle < 53; cycle++) {
    const seen = new Set();
    for (let i = 0; i < 7; i++) {
      cursor = nextNavigation(cursor, 7, 'shuffle', 1, () => 0.25);
      assert.ok(!seen.has(cursor.current));
      assert.notEqual(cursor.current, previous);
      seen.add(cursor.current);
      previous = cursor.current;
    }
  }
  assert.equal(cursor.past.length, 256);
});

test('Back and Go retrace the takes actually performed and leave the original cursor intact', () => {
  const first = startNavigation(3);
  const second = nextNavigation(first, 4, 'shuffle', 1, () => 0.5);
  const third = nextNavigation(second, 4, 'shuffle', 1, () => 0);
  const back = nextNavigation(third, 4, 'shuffle', -1);
  const again = nextNavigation(back, 4, 'shuffle');
  assert.equal(back.current, second.current);
  assert.deepEqual(again, third);
  assert.deepEqual(first, startNavigation(3));
  assert.equal(nextNavigation(first, 4, 'shuffle', -1), null);
});

test('empty, single and ordered playlists keep their expected boundaries', () => {
  for (const order of ['ordered', 'shuffle']) {
    assert.equal(nextNavigation(startNavigation(), 0, order), null);
    const single = nextNavigation(startNavigation(), 1, order);
    assert.equal(nextNavigation(single, 1, order).current, 0);
  }
  assert.equal(nextNavigation(startNavigation(2), 3, 'ordered').current, 0);
  assert.equal(nextNavigation(startNavigation(0), 3, 'ordered').current, 1);
});
