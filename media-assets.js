const STORE = 'clips';
// Version 2 adds a store for large show snapshots (recovery copies that do not
// fit in localStorage), so the two can share one database connection.
const SNAPSHOTS = 'snapshots';
const DB_VERSION = 2;
const cache = new Map();
const events = new EventTarget();
const referenceSources = new Set();
let connection;
// Hashes of clips this tab has seen unreferenced, with the time first seen.
export const ORPHAN_LEDGER_KEY = 'prism-stage-clip-orphans';
// A clip must stay unreferenced this long before it is deleted. The delay
// covers unsaved edits in other open tabs, undo history, and exported show
// files that may be opened again soon.
export const CLIP_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

function openDatabase() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open('prism-stage-local-media', DB_VERSION);
    } catch {
      reject(new Error('Local video storage is unavailable in this browser.'));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'hash' });
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = null;
      };
      // The browser can close the database on its own (storage cleared, disk
      // trouble). Drop the dead connection so the next request reopens it.
      db.onclose = () => {
        connection = null;
      };
      resolve(db);
    };
    request.onerror = () =>
      reject(new Error('Cannot open local video storage. Check browser storage permissions.'));
    request.onblocked = () =>
      reject(new Error('Another Prism Stage tab is holding local media storage open.'));
  }).catch((error) => {
    connection = null;
    throw error;
  });
  return connection;
}
async function storage(mode, operation, store = STORE, retry = true) {
  const db = await openDatabase();
  let tx;
  try {
    tx = db.transaction(store, mode);
  } catch (e) {
    // A connection closed under us: reopen once.
    if (retry && e?.name === 'InvalidStateError') {
      connection = null;
      return storage(mode, operation, store, false);
    }
    throw new Error('The browser could not open local media storage.');
  }
  return new Promise((resolve, reject) => {
    const request = operation(tx.objectStore(store));
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = tx.onerror = () =>
      reject(
        new Error(
          (tx.error || request.error)?.name === 'QuotaExceededError'
            ? 'The video could not be saved. Browser storage is full.'
            : 'The browser could not read or save this local video.',
        ),
      );
  });
}
// Hash the ordered SHA-256 digests of fixed-size chunks. Chunk boundaries are
// independent of filename and MIME type. Large clips never need one huge buffer.
export async function clipDigest(blob) {
  if (!crypto.subtle) throw new Error('Local video storage needs localhost or HTTPS.');
  const size = 4 * 1024 * 1024,
    chunks = Math.ceil(blob.size / size);
  if (!chunks) throw new Error('This video file is empty.');
  const prefix = new TextEncoder().encode('prism-stage-video-tree-v1:' + blob.size + ':');
  const message = new Uint8Array(prefix.length + chunks * 32);
  message.set(prefix);
  for (let i = 0; i < chunks; i++)
    message.set(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', await blob.slice(i * size, (i + 1) * size).arrayBuffer()),
      ),
      prefix.length + i * 32,
    );
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', message)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The browser could not decode this image.'));
    image.src = url;
  });
}
export async function embedImage(file) {
  if (!file || !file.size) throw new Error('Choose a local image file.');
  if (file.size > 90 * 1024 * 1024) throw new Error('Choose a source image smaller than 90 MiB.');
  // Decode only raster formats. SVG may reference external resources.
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer()),
    sig = String.fromCharCode(...bytes);
  const raster =
    (bytes[0] === 137 && sig.slice(1, 4) === 'PNG') ||
    (bytes[0] === 255 && bytes[1] === 216) ||
    sig.startsWith('GIF8') ||
    (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WEBP') ||
    sig.startsWith('BM') ||
    sig.slice(4, 8) === 'ftyp';
  if (!raster) throw new Error('Choose a raster image such as PNG, JPEG, WebP, GIF or AVIF.');
  const url = URL.createObjectURL(file);
  let image;
  try {
    image = await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  let scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('2d', { alpha: true });
  let blob;
  for (let i = 0; i < 9; i++) {
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (!blob) throw new Error('Image compression was unavailable.');
    if (blob.size <= 256 * 1024) break;
    scale *= 0.78;
  }
  if (blob.size > 256 * 1024) throw new Error('Could not fit the image in the local show format.');
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Cannot read the compressed image.'));
    r.readAsDataURL(blob);
  });
  return {
    name: (file.name || 'Image').slice(0, 128),
    data,
    width: canvas.width,
    height: canvas.height,
  };
}
const images = new Map();
export async function prepareImage(image) {
  if (!image) return null;
  if (!images.has(image.data)) {
    const pending = loadImage(image.data)
      .then((decoded) => {
        if (decoded.naturalWidth !== image.width || decoded.naturalHeight !== image.height)
          throw new Error('Embedded image dimensions do not match the saved asset.');
        return decoded;
      })
      .catch((e) => {
        images.delete(image.data);
        throw e;
      });
    images.set(image.data, pending);
    if (images.size > 4) images.delete(images.keys().next().value);
  }
  return images.get(image.data);
}
function waitMedia(video, event, run, errorMessage, signal) {
  return new Promise((resolve, reject) => {
    let timer;
    const finish = (error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener('error', bad);
      video.removeEventListener('emptied', empty);
      signal?.removeEventListener('abort', abort);
      error ? reject(error) : resolve();
    };
    const abort = () => finish(signal.reason),
      ok = () => finish(),
      bad = () => finish(new Error(errorMessage)),
      empty = () => {
        if (!video.src) bad();
      };
    video.addEventListener(event, ok);
    video.addEventListener('error', bad);
    video.addEventListener('emptied', empty);
    timer = setTimeout(bad, 12000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) return abort();
    try {
      run();
    } catch {
      bad();
    }
  });
}
export function seekVideo(video, time, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) < 0.001)
    return Promise.resolve();
  return waitMedia(
    video,
    'seeked',
    () => {
      video.currentTime = time;
    },
    'The selected video frame could not be decoded.',
    signal,
  );
}
export function openClip(blob) {
  const video = document.createElement('video'),
    url = URL.createObjectURL(blob);
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const ready = waitMedia(
    video,
    'loadeddata',
    () => {
      video.src = url;
      video.load();
    },
    'The browser could not decode this video. Use a locally supported video codec.',
  );
  return {
    video,
    ready,
    dispose() {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    },
  };
}
async function describe(blob) {
  const clip = openClip(blob);
  try {
    await clip.ready;
    const v = clip.video;
    if (!Number.isFinite(v.duration)) {
      // Some locally recorded WebM files omit duration until the final frame is located.
      await seekVideo(v, 1e7);
      await seekVideo(v, 0);
    }
    if (!Number.isFinite(v.duration) || v.duration <= 0 || !v.videoWidth || !v.videoHeight)
      throw new Error('Video duration or image dimensions could not be read.');
    const poster = document.createElement('canvas'),
      q = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    poster.width = Math.max(1, Math.round(v.videoWidth * q));
    poster.height = Math.max(1, Math.round(v.videoHeight * q));
    poster.getContext('2d').drawImage(v, 0, 0, poster.width, poster.height);
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, poster };
  } finally {
    clip.dispose();
  }
}
function keep(hash, value) {
  cache.set(hash, value);
  if (cache.size > 3) cache.delete(cache.keys().next().value);
}
export async function storeClip(file, expectedHash, options = {}) {
  if (!file || !file.size) throw new Error('Choose a local video clip.');
  const hash = await clipDigest(file);
  if (expectedHash && hash !== expectedHash)
    throw new Error(
      'This file differs from the saved clip. Relink the original file or choose Replace clip.',
    );
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  const format =
    header.slice(4, 8) === 'ftyp'
      ? 'video/mp4'
      : header.startsWith('\x1aE\xdf\xa3')
        ? 'video/webm'
        : header.startsWith('OggS')
          ? 'video/ogg'
          : header.startsWith('RIFF') && header.slice(8, 12) === 'AVI '
            ? 'video/x-msvideo'
            : null;
  if (!format) throw new Error('Choose a self-contained MP4, WebM, Ogg or AVI video file.');
  const blob = new Blob([file], { type: format });
  const info = await describe(blob);
  const asset = {
    name: (file.name || 'Video').slice(0, 128),
    hash,
    width: info.width,
    height: info.height,
    duration: info.duration,
    bytes: file.size,
  };
  const existed = (await storage('readonly', (store) => store.count(hash))) > 0;
  await storage('readwrite', (store) => {
    if (options.isCurrent && !options.isCurrent()) throw new Error('The show import was superseded.');
    return store.put({ hash, blob, asset });
  });
  options.onCreated?.(!existed);
  keep(hash, { blob, poster: info.poster });
  events.dispatchEvent(new CustomEvent('stored', { detail: hash }));
  return asset;
}
export async function prepareClip(asset) {
  if (!asset) return null;
  if (cache.has(asset.hash)) return cache.get(asset.hash);
  const record = await storage('readonly', (store) => store.get(asset.hash));
  if (!record) return null;
  const info = await describe(record.blob);
  const source = { blob: record.blob, poster: info.poster };
  keep(asset.hash, source);
  return source;
}
export async function getClipRecord(hash) {
  return (await storage('readonly', (store) => store.get(hash))) || null;
}
// Large text snapshots (show recovery copies) that do not fit in localStorage.
export const snapshotStore = {
  put: (key, text) => storage('readwrite', (store) => store.put(text, key), SNAPSHOTS),
  get: (key) => storage('readonly', (store) => store.get(key), SNAPSHOTS),
  delete: (key) => storage('readwrite', (store) => store.delete(key), SNAPSHOTS),
  values: () => storage('readonly', (store) => store.getAll(), SNAPSHOTS),
};
export function onClipStored(handler) {
  events.addEventListener('stored', handler);
  return () => events.removeEventListener('stored', handler);
}

// Clip garbage collection. Clips are stored once per content hash and outlive
// the show that imported them, so unreferenced clips are swept here.
//
// A clip counts as referenced when its hash appears anywhere in this origin's
// localStorage (show autosave, workshop draft, recovery copies and any other
// snapshot, whatever its key or nesting), or in live state that a page
// registers with addClipReferences (unsaved edits, undo history). Matching any
// 64-digit hex run errs toward keeping clips: a false match only delays a delete.
const HASH_RUN = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g;
export function collectHashes(values, into = new Set()) {
  for (const value of values) {
    if (value == null) continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    for (const match of text.matchAll(HASH_RUN)) into.add(match[0]);
  }
  return into;
}
// Decide which stored clips to delete. Returns the clips to remove and the
// ledger to save. A clip is removed only when it was already recorded as
// unreferenced at least graceMs ago and is still unreferenced now.
export function planClipSweep({ stored, referenced, ledger = {}, now, graceMs = CLIP_GRACE_MS }) {
  const remove = [],
    next = {};
  for (const hash of stored) {
    if (referenced.has(hash)) continue;
    const since = Number(ledger[hash]);
    if (Number.isFinite(since) && since <= now && now - since >= graceMs) remove.push(hash);
    else next[hash] = Number.isFinite(since) && since <= now ? since : now;
  }
  return { remove, ledger: next };
}
// Register live references, such as the open show or workshop undo history.
// The provider returns values (strings or objects) that are scanned for hashes.
export function addClipReferences(provider) {
  referenceSources.add(provider);
  return () => referenceSources.delete(provider);
}
// Returns the referenced hashes, or throws when localStorage cannot be read, so
// that callers never delete a clip because the references were unreadable.
function referencedHashes() {
  const values = [];
  const local = globalThis.localStorage;
  if (!local) throw new Error('Local storage is unavailable.');
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i);
    if (key !== ORPHAN_LEDGER_KEY) values.push(local.getItem(key));
  }
  for (const provider of referenceSources) values.push(provider());
  return collectHashes(values);
}
function readLedger() {
  try {
    const ledger = JSON.parse(localStorage.getItem(ORPHAN_LEDGER_KEY) || '{}');
    return ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger : {};
  } catch {
    return {};
  }
}
async function removeClips(hashes) {
  if (!hashes.length) return;
  await storage('readwrite', (store) => {
    let request;
    for (const hash of hashes) request = store.delete(hash);
    return request;
  });
  for (const hash of hashes) cache.delete(hash);
}
// Sweep clips nothing has referenced for graceMs. Safe to call from several
// tabs: each delete re-checks references inside this call.
// Snapshots kept in IndexedDB reference clips too; unreadable means keep everything.
async function snapshotHashes(into) {
  return collectHashes(await snapshotStore.values(), into);
}
export async function collectClipGarbage({ now = Date.now(), graceMs = CLIP_GRACE_MS } = {}) {
  const stored = await storage('readonly', (store) => store.getAllKeys());
  const referenced = await snapshotHashes(referencedHashes());
  const plan = planClipSweep({ stored, referenced, ledger: readLedger(), now, graceMs });
  await removeClips(plan.remove);
  try {
    if (Object.keys(plan.ledger).length)
      localStorage.setItem(ORPHAN_LEDGER_KEY, JSON.stringify(plan.ledger));
    else localStorage.removeItem(ORPHAN_LEDGER_KEY);
  } catch {}
  return { removed: plan.remove, pending: Object.keys(plan.ledger) };
}
// Delete a clip that an abandoned upload just created, unless something
// already references it. Returns true when the clip was deleted.
export async function discardClip(hash) {
  let referenced;
  try {
    referenced = await snapshotHashes(referencedHashes());
  } catch {
    return false;
  }
  if (referenced.has(hash)) return false;
  await removeClips([hash]);
  return true;
}
// Run a sweep once the page has settled, without blocking startup.
export function scheduleClipGarbageCollection(delay = 30000) {
  const timer = setTimeout(() => {
    const run = () => collectClipGarbage().catch(() => {});
    if (globalThis.requestIdleCallback) requestIdleCallback(run, { timeout: 60000 });
    else run();
  }, delay);
  return () => clearTimeout(timer);
}
