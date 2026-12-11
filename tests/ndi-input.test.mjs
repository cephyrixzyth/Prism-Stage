import test from 'node:test';
import assert from 'node:assert/strict';
import { frameUrl, isNdiChoice, listNdiSources, ndiChoice, readFrame } from '../ndi-input.js';

const frameResponse = (width, height, seq, bytes) =>
  new Response(bytes, {
    status: 200,
    headers: { 'X-Frame-Width': String(width), 'X-Frame-Height': String(height), 'X-Frame-Seq': String(seq) },
  });

test('NDI choices round-trip through the live video picker value', () => {
  assert.equal(ndiChoice('STUDIO (Cam 1)'), 'ndi:STUDIO (Cam 1)');
  assert.ok(isNdiChoice('ndi:STUDIO (Cam 1)'));
  for (const other of ['', 'screen', 'ndi:', 'abc123', null]) assert.equal(isNdiChoice(other), false);
});

test('frame URLs escape the source name and clamp the cursor', () => {
  assert.equal(frameUrl('A & B (x)', 12), '/api/video-in/frame?source=A%20%26%20B%20(x)&after=12');
  assert.equal(frameUrl('A', -3), '/api/video-in/frame?source=A&after=0');
});

test('readFrame returns pixels, null when nothing is newer, and rejects a bad size', async () => {
  const frame = await readFrame(frameResponse(2, 1, 5, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255])));
  assert.deepEqual([frame.width, frame.height, frame.seq, frame.pixels.length], [2, 1, 5, 8]);
  assert.equal(await readFrame(new Response(null, { status: 204 })), null);
  await assert.rejects(readFrame(frameResponse(2, 2, 1, new Uint8Array(8))), /did not match/);
  await assert.rejects(readFrame(new Response('no', { status: 403 })), /refused/);
});

test('listNdiSources is empty without the launcher and keeps only names', async () => {
  assert.deepEqual(await listNdiSources(async () => new Response('', { status: 404 })), []);
  assert.deepEqual(
    await listNdiSources(async () => {
      throw new TypeError('offline');
    }),
    [],
  );
  const ok = async () => Response.json({ available: true, sources: ['B', '', 3, 'A'] });
  assert.deepEqual(await listNdiSources(ok), ['B', 'A']);
});
