import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIONS,
  SETTINGS_KEY,
  coerce,
  createAudioShaper,
  createSettings,
  defaults,
  keyConflict,
  keyLabel,
  lookFilter,
  sanitize,
  tapTempo,
} from '../settings.js';
import { fitRect } from '../local-stage.js';
import { applyPendingRig, PENDING_RIG_KEY } from '../settings-page.js';
import { PERFORMANCE_KEY } from '../performance-model.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

test('a failed rig write restores existing stores and cancels the queued import', () => {
  const midiKey = 'prism-stage.midi.v1';
  const initial = { [SETTINGS_KEY]: '{"look.flipH":false}', [PERFORMANCE_KEY]: '{"macros":[]}' };
  const storage = memoryStorage(initial);
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === midiKey) throw new Error('Storage quota exceeded');
    write(key, value);
  };
  const session = memoryStorage({
    [PENDING_RIG_KEY]: JSON.stringify({
      settings: { 'look.flipH': true },
      performance: { macros: [{ name: 'Imported' }] },
      midi: { mappings: [] },
    }),
  });

  assert.equal(applyPendingRig(session, storage), 'failed');
  assert.deepEqual(Object.fromEntries(storage.data), initial);
  assert.equal(applyPendingRig(session, storage), 'none');
});

test('a queued rig applies settings and restores legacy queues without settings', () => {
  const storage = memoryStorage({ [SETTINGS_KEY]: '{"look.flipH":false}' });
  const session = memoryStorage({
    [PENDING_RIG_KEY]: JSON.stringify({ settings: { 'look.flipH': true }, performance: { macros: [] } }),
  });

  assert.equal(applyPendingRig(session, storage), 'applied');
  assert.equal(createSettings(storage).get('look.flipH'), true);
  session.setItem(PENDING_RIG_KEY, JSON.stringify({ performance: { snapshots: [] } }));
  assert.equal(applyPendingRig(session, storage), 'applied');
  assert.equal(storage.getItem(PERFORMANCE_KEY), '{"snapshots":[]}');
  assert.equal(createSettings(storage).get('look.flipH'), true);
});

test('defaults are valid under their own coercion', () => {
  for (const [key, value] of Object.entries(defaults())) assert.deepEqual(coerce(key, value), value, key);
});

test('settings import reports a storage rejection while keeping the session values', () => {
  const settings = createSettings({
    getItem: () => null,
    setItem() { throw new Error('Storage quota exceeded'); },
  });
  assert.equal(settings.importJSON(JSON.stringify({
    format: 'prism-stage-settings',
    settings: { 'look.flipH': true },
  })), false);
  assert.equal(settings.get('look.flipH'), true);
});

test('default shortcuts never collide', () => {
  const values = defaults();
  const codes = ACTIONS.map(([id]) => values['keys.' + id]).filter(Boolean);
  assert.equal(new Set(codes).size, codes.length);
  for (const [id] of ACTIONS) assert.equal(keyConflict(values, 'keys.' + id, values['keys.' + id]), null, id);
});

test('sanitize clamps numbers and rejects bad types and unknown keys', () => {
  const clean = sanitize({
    'playback.speed': 99,
    'look.dimmer': -1,
    'present.fit': 'sideways',
    'ui.accent': 'red',
    'keys.blackout': 'Shift+KeyB',
    'keys.present': '<script>',
    'output.hideCursor': 'yes',
    bogus: 1,
  });
  assert.equal(clean['playback.speed'], 4);
  assert.equal(clean['look.dimmer'], 0);
  assert.equal(clean['present.fit'], 'contain');
  assert.equal(clean['ui.accent'], '#e8ba7c');
  assert.equal(clean['keys.blackout'], 'Shift+KeyB');
  assert.equal(clean['keys.present'], 'KeyP');
  assert.equal(clean['output.hideCursor'], true);
  assert.ok(!('bogus' in clean));
  assert.deepEqual(sanitize(null), defaults());
  assert.deepEqual(sanitize([1, 2]), defaults());
});

test('store persists, notifies, resets sections and round-trips export', async () => {
  const storage = memoryStorage();
  const s = createSettings(storage);
  const seen = [];
  s.subscribe((keys) => seen.push(...keys));
  s.set('look.flipH', true);
  s.set('look.flipH', true);
  s.set('playback.speed', 'nonsense');
  assert.deepEqual(seen, ['look.flipH']);
  s.flush();
  assert.equal(JSON.parse(storage.getItem(SETTINGS_KEY))['look.flipH'], true);
  assert.equal(createSettings(storage).get('look.flipH'), true);
  const exported = s.exportJSON();
  s.reset('look');
  assert.equal(s.get('look.flipH'), false);
  s.importJSON(exported);
  assert.equal(s.get('look.flipH'), true);
  assert.throws(() => s.importJSON('{"format":"other"}'), /not a Prism Stage settings file/);
  s.reset();
  assert.deepEqual(s.all(), defaults());
});

test('corrupt storage falls back to defaults', () => {
  const s = createSettings(memoryStorage({ [SETTINGS_KEY]: '{not json' }));
  assert.deepEqual(s.all(), defaults());
});

test('master look filter is empty at defaults and composes adjustments', () => {
  const v = defaults();
  assert.equal(lookFilter(v), '');
  const f = lookFilter({ ...v, 'look.dimmer': 0.5, 'look.contrast': 1.2, 'look.invert': true, 'look.hue': 30 });
  assert.match(f, /brightness\(0\.500\)/);
  assert.match(f, /contrast\(1\.2\)/);
  assert.match(f, /hue-rotate\(30deg\)/);
  assert.match(f, /invert\(1\)/);
});

test('audio shaper applies gain, gate, weights and smoothing once per frame', () => {
  const shape = createAudioShaper();
  const v = defaults();
  const frame = () => ({ bass: 0.5, mid: 0.05, treble: 0.2, level: 0.4 });
  assert.deepEqual(shape(frame(), v, 0), frame());
  const loud = shape(frame(), { ...v, 'audio.gain': 2, 'audio.gate': 0.1, 'audio.treble': 0 }, 1);
  assert.equal(loud.mid, 0);
  assert.equal(loud.treble, 0);
  assert.ok(Math.abs(loud.bass - ((0.5 - 0.1) / 0.9) * 2) < 1e-9);
  const smooth = { ...v, 'audio.smoothing': 0.5 };
  const s2 = createAudioShaper();
  const a = s2({ bass: 1, mid: 0, treble: 0, level: 0 }, smooth, 1);
  assert.equal(a.bass, 0.5);
  // A second reader in the same frame sees the same value instead of advancing the filter.
  assert.equal(s2({ bass: 1, mid: 0, treble: 0, level: 0 }, smooth, 1).bass, 0.5);
  assert.equal(s2({ bass: 1, mid: 0, treble: 0, level: 0 }, smooth, 2).bass, 0.75);
});

test('tap tempo averages recent taps and restarts after a pause', () => {
  let t = tapTempo([], 0);
  assert.equal(t.bpm, null);
  t = tapTempo(t.taps, 500);
  assert.equal(t.bpm, 120);
  t = tapTempo(t.taps, 1000);
  t = tapTempo(t.taps, 1500);
  assert.equal(t.bpm, 120);
  t = tapTempo(t.taps, 9000);
  assert.equal(t.bpm, null);
  assert.deepEqual(t.taps, [9000]);
});

test('key labels read naturally', () => {
  assert.equal(keyLabel('KeyB'), 'B');
  assert.equal(keyLabel('Shift+Slash'), 'Shift /');
  assert.equal(keyLabel('Digit3'), '3');
  assert.equal(keyLabel(''), 'None');
});

test('number keys conflict with cue shortcuts only when enabled', () => {
  const v = defaults();
  assert.equal(keyConflict(v, 'keys.present', 'Digit2'), 'Take cue by number');
  assert.equal(keyConflict({ ...v, 'keys.cueNumbers': false }, 'keys.present', 'Digit2'), null);
  assert.equal(keyConflict(v, 'keys.present', 'KeyB'), 'Blackout');
});

test('fit rectangles letterbox, crop and stretch', () => {
  assert.deepEqual(fitRect(1600, 900, 1000, 1000, 'contain'), [0, 218.75, 1000, 562.5]);
  const [x, y, w, h] = fitRect(1600, 900, 1000, 1000, 'cover');
  assert.equal(h, 1000);
  assert.ok(x < 0 && y === 0 && w > 1000);
  assert.deepEqual(fitRect(1600, 900, 1000, 1000, 'fill'), [0, 0, 1000, 1000]);
});

test('flush writes only pending changes and adopt takes another tab’s values', () => {
  const storage = memoryStorage();
  const s = createSettings(storage);
  s.flush();
  assert.equal(storage.getItem(SETTINGS_KEY), null);
  storage.setItem(SETTINGS_KEY, JSON.stringify({ 'look.invert': true }));
  const seen = [];
  s.subscribe((keys) => seen.push(...keys));
  s.adopt(storage.getItem(SETTINGS_KEY));
  assert.equal(s.get('look.invert'), true);
  assert.deepEqual(seen, ['look.invert']);
  s.flush();
  assert.equal(JSON.parse(storage.getItem(SETTINGS_KEY))['look.dimmer'], undefined);
  s.adopt('{broken');
  assert.equal(s.get('look.invert'), true);
});
