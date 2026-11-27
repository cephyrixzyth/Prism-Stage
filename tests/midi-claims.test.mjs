import test from 'node:test';
import assert from 'node:assert/strict';
import { createMidiRouter } from '../midi.js';
import { registerMidiOwner, claimedElsewhere, claimMidi } from '../midi-claims.js';

test('Learn mappings take precedence over the MIDI panel and learning moves a source', () => {
  const calls = [];
  const router = createMidiRouter({ setControl: (t, v) => calls.push([t, v]) });
  router.use({ intensity: { kind: 'cc', channel: 1, address: 7 } });
  const release = registerMidiOwner('panel', {
    has: (s) => !!router.targetFor(s),
    forget: (s) => {
      const t = router.targetFor(s);
      router.clear(t);
      return t;
    },
  });
  let learned = new Set();
  const releaseLearn = registerMidiOwner('learn', {
    has: (s) => learned.has(s),
    forget: (s) => (learned.delete(s) ? 'macro' : ''),
  });
  router.receive([0xb0, 7, 64]);
  assert.equal(calls.length, 1);
  learned.add('cc:1:7');
  assert.equal(claimedElsewhere('cc:1:7', 'panel'), true);
  router.receive([0xb0, 7, 100]);
  assert.equal(calls.length, 1, 'panel stays quiet while Learn owns the knob');
  assert.deepEqual(claimMidi('cc:1:7', 'learn'), ['intensity']);
  assert.equal(router.targetFor('cc:1:7'), '');
  // Learning on the panel takes the source back from Learn.
  router.learn('scale');
  router.receive([0xb0, 7, 10]);
  assert.equal(learned.has('cc:1:7'), false);
  assert.equal(router.targetFor('cc:1:7'), 'scale');
  release();
  releaseLearn();
});
