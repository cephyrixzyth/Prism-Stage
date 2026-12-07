// "Show with media" packages: a plain, uncompressed .zip holding the show file
// and every local video clip it uses, so a show opens on another computer (or
// after its clips were cleaned up here) without relinking.
//
// Layout: show.prism.json, then clips/<hash>.<ext> and clips/<hash>.json (the
// clip's name and type). Video is already compressed, so entries are stored.

export const PACKAGE_SHOW = 'show.prism.json';
const LIMIT = 0xfffffffe; // No ZIP64: each entry and the whole file stay under 4 GiB.

let table;
function crcTable() {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
export function crc32(bytes, crc = 0) {
  const t = crcTable();
  crc = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = t[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}
async function blobCrc(blob) {
  let crc = 0;
  if (blob.stream) {
    const reader = blob.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      crc = crc32(value, crc);
    }
    return crc;
  }
  return crc32(new Uint8Array(await blob.arrayBuffer()));
}
function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return [time & 0xffff, day & 0xffff];
}
const extensionFor = (type) =>
  ({ 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/x-msvideo': 'avi' })[type] || 'bin';

/** entries: [{ name, data: Blob|string }] → zip Blob (stored, UTF-8 names). */
export async function writeZip(entries, now = new Date()) {
  const enc = new TextEncoder();
  const [time, day] = dosTime(now);
  const parts = [],
    central = [];
  let offset = 0;
  for (const entry of entries) {
    const blob = typeof entry.data === 'string' ? new Blob([entry.data]) : entry.data;
    if (blob.size > LIMIT) throw new Error(entry.name + ' is larger than 4 GB and cannot be packaged.');
    const name = enc.encode(entry.name),
      crc = await blobCrc(blob);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name, blob);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, time, true);
    dir.setUint16(14, day, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, blob.size, true);
    dir.setUint32(24, blob.size, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(dir.buffer, name);
    offset += 30 + name.length + blob.size;
    if (offset > LIMIT) throw new Error('This show and its clips are larger than 4 GB together.');
  }
  const dirSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export async function isZip(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;
}

/** Reads a stored (uncompressed) zip. Returns [{ name, blob }]. */
export async function readZip(file) {
  const tail = Math.min(file.size, 65557);
  const end = new DataView(await file.slice(file.size - tail).arrayBuffer());
  let at = -1;
  for (let i = end.byteLength - 22; i >= 0; i--)
    if (end.getUint32(i, true) === 0x06054b50) {
      at = i;
      break;
    }
  if (at < 0) throw new Error('This is not a readable show package.');
  const count = end.getUint16(at + 10, true),
    dirSize = end.getUint32(at + 12, true),
    dirOffset = end.getUint32(at + 16, true);
  const dir = new DataView(await file.slice(dirOffset, dirOffset + dirSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw new Error('The show package is damaged.');
    const method = dir.getUint16(p + 10, true),
      size = dir.getUint32(p + 20, true),
      nameLen = dir.getUint16(p + 28, true),
      extraLen = dir.getUint16(p + 30, true),
      commentLen = dir.getUint16(p + 32, true),
      local = dir.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(dir.buffer, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (method !== 0) throw new Error('This package was re-compressed. Export it again from Prism Stage.');
    const head = new DataView(await file.slice(local, local + 30).arrayBuffer());
    const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    out.push({ name, blob: file.slice(start, start + size) });
  }
  return out;
}

/**
 * Package a show. `hashes` are the clip hashes the show uses and `getRecord`
 * returns { blob, asset } for a hash (or null when it is not stored here).
 */
export async function packShow(showText, hashes, getRecord) {
  const entries = [{ name: PACKAGE_SHOW, data: showText }];
  const missing = [];
  let clips = 0;
  for (const hash of hashes) {
    const record = await getRecord(hash);
    if (!record?.blob) {
      missing.push(hash);
      continue;
    }
    const type = record.blob.type || 'video/mp4';
    entries.push(
      { name: 'clips/' + hash + '.' + extensionFor(type), data: record.blob },
      { name: 'clips/' + hash + '.json', data: JSON.stringify({ name: record.asset?.name || 'Video', type }) },
    );
    clips++;
  }
  return { blob: await writeZip(entries), clips, missing };
}

/**
 * Unpack a show package. Each clip is handed to `storeClip(file, hash)`, which
 * verifies its content against the hash. Returns { showText, clips, failed }.
 */
export async function unpackShow(file, storeClip, { acceptShow, isCurrent = () => true } = {}) {
  const entries = await readZip(file);
  const show = entries.find((e) => e.name === PACKAGE_SHOW);
  if (!show) throw new Error('This package has no show file in it.');
  const showText = await show.blob.text();
  if (!isCurrent() || (acceptShow && !(await acceptShow(showText)))) return null;
  const meta = new Map();
  for (const e of entries) {
    const m = /^clips\/([0-9a-f]{64})\.json$/.exec(e.name);
    if (m) {
      try {
        meta.set(m[1], JSON.parse(await e.blob.text()));
      } catch {}
    }
  }
  let clips = 0;
  const failed = [];
  for (const e of entries) {
    if (!isCurrent()) break;
    const m = /^clips\/([0-9a-f]{64})\.(?!json$)\w+$/.exec(e.name);
    if (!m) continue;
    const info = meta.get(m[1]) || {};
    const clip = new File([e.blob], String(info.name || 'Video').slice(0, 128), { type: info.type || '' });
    try {
      await storeClip(clip, m[1]);
      clips++;
    } catch (err) {
      failed.push((info.name || m[1].slice(0, 8)) + ': ' + err.message);
    }
  }
  return { showText, clips, failed };
}
