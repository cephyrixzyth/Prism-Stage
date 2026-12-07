import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, packShow, unpackShow, writeZip, readZip, isZip } from '../show-package.js';

test('crc32 matches the reference value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('a show package round-trips the show and its clips', async () => {
  const hash = 'a'.repeat(64),
    other = 'b'.repeat(64);
  const clip = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'video/webm' });
  const { blob, clips, missing } = await packShow(
    '{"name":"Show"}',
    [hash, other],
    async (h) => (h === hash ? { blob: clip, asset: { name: 'Loop.webm' } } : null),
  );
  assert.equal(clips, 1);
  assert.deepEqual(missing, [other]);
  const file = new File([blob], 'Show.prismshow.zip');
  assert.equal(await isZip(file), true);
  const stored = [];
  const result = await unpackShow(file, async (f, h) => {
    stored.push([f.name, f.type, h, [...new Uint8Array(await f.arrayBuffer())]]);
  });
  assert.equal(result.showText, '{"name":"Show"}');
  assert.equal(result.clips, 1);
  assert.deepEqual(stored, [['Loop.webm', 'video/webm', hash, [1, 2, 3, 4, 5]]]);
});

test('readZip lists entries written by writeZip', async () => {
  const zip = await writeZip([{ name: 'a.txt', data: 'hello' }, { name: 'é.txt', data: 'x' }]);
  const entries = await readZip(new File([zip], 'z.zip'));
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'é.txt']);
  assert.equal(await entries[0].blob.text(), 'hello');
});

test('a package writes clips only after the show is accepted and while it is current', async () => {
  const hash = 'a'.repeat(64);
  const { blob } = await packShow('show', [hash, 'b'.repeat(64)], async () => ({ blob: new Blob(['video']) }));
  const stored = [];
  const store = async (_clip, h) => stored.push(h);
  assert.equal(await unpackShow(blob, store, { acceptShow: async () => false }), null);
  assert.deepEqual(stored, []);
  const result = await unpackShow(blob, store, {
    acceptShow: async (text) => text === 'show',
    isCurrent: () => stored.length === 0,
  });
  assert.equal(result.clips, 1);
  assert.deepEqual(stored, [hash]);
});
