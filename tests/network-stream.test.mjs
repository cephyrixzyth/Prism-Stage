import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureSize,
  createClock,
  decodedRate,
  defaultNetworkSettings,
  describeReport,
  presentationSlot,
  receiverReport,
  validateNetworkSettings,
} from '../network-stream.js';
test('legacy settings and 4K, panoramic, small and odd sources fit inside the capture ceiling', () => {
  assert.deepEqual(validateNetworkSettings(), defaultNetworkSettings());
  assert.deepEqual(captureSize(3840, 2160, '2160p'), [3840, 2160]);
  assert.deepEqual(captureSize(3840, 1080, '1080p'), [1920, 540]);
  assert.deepEqual(captureSize(321, 181, '2160p'), [320, 180]);
  assert.deepEqual(captureSize(1080, 1920, '720p'), [404, 720]);
  for (const bad of [
    null,
    { fps: 61 },
    { delay: 50 },
    { bitrate: Infinity },
    { bitrate: 0.1 },
    { bitrate: 101 },
    { resolution: '8K' },
  ])
    assert.throws(() =>
      validateNetworkSettings(bad === null ? null : { ...defaultNetworkSettings(), ...bad }),
    );
});
test('NTP offset excludes processing and chooses the smallest fresh round trip', () => {
  const a = createClock();
  assert.ok(a.observe(500, 1303, 1308, 511));
  assert.deepEqual(a.best(511), { time: 511, rtt: 6, offset: 800 });
  assert.ok(a.observe(520, 1330, 1330, 560));
  assert.equal(a.best(560).offset, 800);
  assert.equal(a.observe(550, 1300, 1290, 560), false);
  assert.equal(a.observe(5, 805, 805, 2000), false);
  assert.equal(a.best(11000), null);
  const stageSlot = presentationSlot(500, 800, 30, 250);
  assert.equal(stageSlot, presentationSlot(1400, -100, 30, 250));
  assert.ok(stageSlot >= 1550 && stageSlot < 1550 + 1000 / 30);
});
test('decoded frame rate measures count deltas and malformed telemetry is rejected', () => {
  assert.equal(decodedRate(null, {}), null);
  assert.equal(
    decodedRate({ timestamp: 100, framesDecoded: 4 }, { timestamp: 2100, framesDecoded: 44 }),
    20,
  );
  assert.equal(
    decodedRate({ timestamp: 50, framesDecoded: 2 }, { timestamp: 50, framesDecoded: 3 }),
    null,
  );
  const ok = { width: 320, height: 180, fps: 18.7, rtt: 2, mode: 'capture', late: 7 };
  assert.deepEqual(receiverReport(ok), ok);
  assert.match(describeReport(ok), /18.7 decoded fps/);
  for (const val of [
    { fps: '60' },
    { width: Infinity },
    { rtt: -1 },
    { mode: 'locked!' },
    { late: 9000 },
  ])
    assert.equal(receiverReport({ ...ok, ...val }), null);
});
