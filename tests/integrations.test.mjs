// Body measures from pose landmarks, body control mapping, tempo and beat
// commands from OSC, bridge configuration and video sharing sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyMeasures, EFFECTS } from '../camera-ai.js';
import { applyBody } from '../body-control.js';
import { routeCommand, bridgeConfig } from '../bridge-client.js';
import { shareSize } from '../video-share.js';
import { syncParts, videoParts } from '../connections-ui.js';
import { validateMedia, mediaDefaults } from '../media-model.js';
import { TARGET } from '../performance-model.js';

// A standing person facing the camera: shoulders at y 0.4, 0.2 apart.
function pose({ leftY = 0.7, rightY = 0.7, leftX = 0.6, rightX = 0.4, hipX = 0.5 } = {}) {
  const l = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  l[0] = { x: 0.5, y: 0.25, visibility: 0.9 };
  l[11] = { x: 0.6, y: 0.4, visibility: 0.9 };
  l[12] = { x: 0.4, y: 0.4, visibility: 0.9 };
  l[15] = { x: leftX, y: leftY, visibility: 0.9 };
  l[16] = { x: rightX, y: rightY, visibility: 0.9 };
  l[23] = { x: hipX + 0.05, y: 0.7, visibility: 0.9 };
  l[24] = { x: hipX - 0.05, y: 0.7, visibility: 0.9 };
  return l;
}

test('body measures from pose landmarks', () => {
  const down = bodyMeasures(pose());
  assert.ok(down.left < 0.15 && down.right < 0.15, 'hands down read low');
  assert.equal(down.handsUp, false);
  const up = bodyMeasures(pose({ leftY: 0.15, rightY: 0.15 }));
  assert.ok(up.left > 0.9 && up.right > 0.9, 'hands up read high');
  assert.equal(up.handsUp, true);
  const one = bodyMeasures(pose({ leftY: 0.15 }));
  assert.ok(one.left > 0.9 && one.right < 0.15, 'the left hand is the person’s own left');
  const wide = bodyMeasures(pose({ leftX: 0.95, rightX: 0.05 }));
  assert.ok(wide.spread > bodyMeasures(pose()).spread);
  // Facing the camera, stepping to your own right moves you left in the picture.
  assert.ok(bodyMeasures(pose({ hipX: 0.3 })).position > 0.6);
  assert.ok(bodyMeasures(pose({ hipX: 0.3 }), null, false).position < 0.4);
  const moved = bodyMeasures(pose({ leftY: 0.2 }), down);
  assert.ok(moved.energy > 0.5);
  assert.equal(bodyMeasures([]), null);
  const hidden = pose();
  hidden[11].visibility = 0.1;
  assert.equal(bodyMeasures(hidden), null);
});

test('body control moves macros and controls', () => {
  const calls = [];
  const values = { 'body.smoothing': 0, 'body.leftHand': 'macro.3', 'body.rightHand': 'look.hue', 'body.spread': '', 'body.position': '', 'body.energy': '' };
  const api = { targets: TARGET, setMacro: (i, v) => calls.push(['macro', i, v]), applyTarget: (t, v) => calls.push(['set', t, v]) };
  const smoothed = {};
  applyBody({ left: 1, right: 0.5, spread: 0.2, position: 0.5, energy: 0 }, smoothed, values, api);
  assert.deepEqual(calls, [
    ['macro', 2, 1],
    ['set', 'look.hue', 0],
  ]);
  calls.length = 0;
  applyBody({ left: 0, right: 0.5 }, smoothed, { ...values, 'body.smoothing': 0.5 }, api);
  assert.deepEqual(calls[0], ['macro', 2, 0.5], 'smoothing eases toward the new value');
});

test('OSC tempo and beat commands', () => {
  const calls = [];
  const api = { actions: [], setTempo: (b) => calls.push(['tempo', b]), beat: (b) => calls.push(['beat', b]) };
  assert.equal(routeCommand({ type: 'tempo', bpm: 128 }, api), '');
  assert.match(routeCommand({ type: 'tempo', bpm: 5 }, api), /20 to 300/);
  assert.equal(routeCommand({ type: 'beat', beat: null }, api), '');
  assert.equal(routeCommand({ type: 'beat', beat: 2 }, api), '');
  assert.deepEqual(calls, [
    ['tempo', 128],
    ['beat', null],
    ['beat', 2],
  ]);
});

test('bridge configuration for tempo followers and video sharing', () => {
  const base = { 'tempo.source': 'tap', 'tempo.djPlayer': '0', 'video.ndi': false, 'video.spout': true, 'video.syphon': false, 'video.name': 'Main' };
  assert.deepEqual(bridgeConfig(base).sync, { mode: 'off', player: 0 });
  assert.deepEqual(bridgeConfig({ ...base, 'tempo.source': 'djlink', 'tempo.djPlayer': '3' }).sync, { mode: 'djlink', player: 3 });
  assert.equal(bridgeConfig({ ...base, 'tempo.source': 'link' }).sync.mode, 'link');
  assert.deepEqual(bridgeConfig(base).video, { ndi: false, spout: true, syphon: false, name: 'Main' });
});

test('video sharing size follows the program shape', () => {
  assert.deepEqual(shareSize(1920, 1080, '1280'), { width: 1280, height: 720 });
  assert.deepEqual(shareSize(1080, 1920, '640'), { width: 640, height: 1138 });
  assert.deepEqual(shareSize(0, 0, 'bogus'), { width: 1280, height: 720 });
});

test('status lines for Link, Pro DJ Link and video sharing', () => {
  assert.deepEqual(syncParts({ mode: 'off' }), []);
  assert.match(syncParts({ mode: 'link', connected: true, peers: 2, bpm: 128 })[0], /2 other apps at 128 BPM/);
  assert.match(syncParts({ mode: 'link', connected: false, via: 'Carabiner' })[0], /waiting.*Carabiner/);
  assert.match(syncParts({ mode: 'djlink', connected: true, player: 2, bpm: 124.5 })[0], /player 2 at 124.5/);
  assert.match(videoParts({ name: 'Main', receiving: true, ndi: { enabled: true, error: '', receivers: 1 } })[0], /NDI "Main": 1 receiver/);
  assert.deepEqual(videoParts({ name: 'Main', ndi: { enabled: true, error: 'missing', receivers: 0 } }), []);
});

test('media layers accept person effects', () => {
  assert.ok(EFFECTS.length >= 5);
  for (const [effect] of EFFECTS) assert.equal(validateMedia({ ...mediaDefaults, source: 'camera', effect }).effect, effect);
  assert.throws(() => validateMedia({ ...mediaDefaults, effect: 'melt' }), /effect/);
  assert.equal(validateMedia({ ...mediaDefaults }).effect, 'none', 'older scenes load with no effect');
});
