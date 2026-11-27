// What the studio keeps in this browser, how much room it uses, and whether the
// browser has agreed not to clear it under disk pressure.
export const LOCAL_LIMIT = 5 * 1024 * 1024; // characters; Chrome and Firefox allow about this much.

const LABELS = [
  [/^prism-stage\.show\.v1$/, 'Show autosave'],
  [/^prism-stage\.show\.v1:recovery$/, 'Previous show (recovery copy)'],
  [/^prism-stage\.workshop\.v1$/, 'Workshop draft'],
  [/^prism-stage\.workshop\.v1:recovery$/, 'Previous workshop draft'],
  [/^prism-stage\.settings\.v1$/, 'Settings'],
  [/^prism-stage\.performance\.v1$/, 'Macros, LFOs, snapshots and Learn'],
  [/^prism-stage\.midi\.v1$/, 'MIDI panel mappings'],
];

/** localStorage records grouped by what they hold, largest first. */
export function localUsage(storage = globalThis.localStorage) {
  const rows = new Map();
  let total = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i),
        size = key.length + (storage.getItem(key)?.length || 0);
      total += size;
      const label = LABELS.find(([re]) => re.test(key))?.[1] || 'Other studio data';
      rows.set(label, (rows.get(label) || 0) + size);
    }
  } catch {
    /* Storage is blocked: report nothing. */
  }
  return {
    total,
    limit: LOCAL_LIMIT,
    rows: [...rows].map(([label, chars]) => ({ label, chars })).sort((a, b) => b.chars - a.chars),
  };
}

export async function storageStatus(nav = globalThis.navigator) {
  const out = { persisted: null, usage: null, quota: null };
  try {
    out.persisted = (await nav.storage?.persisted?.()) ?? null;
  } catch {}
  try {
    const e = await nav.storage?.estimate?.();
    if (e) Object.assign(out, { usage: e.usage ?? null, quota: e.quota ?? null });
  } catch {}
  return out;
}

export async function requestPersistence(nav = globalThis.navigator) {
  try {
    if (await nav.storage?.persisted?.()) return true;
    return !!(await nav.storage?.persist?.());
  } catch {
    return false;
  }
}

// Ask once, after the person first interacts (Firefox only shows its prompt
// for a user gesture; Chrome decides silently from site engagement).
export function armPersistence(target = globalThis.window) {
  let done = false;
  const ask = () => {
    if (done) return;
    done = true;
    target.removeEventListener('pointerdown', ask, true);
    target.removeEventListener('keydown', ask, true);
    requestPersistence();
  };
  target.addEventListener('pointerdown', ask, true);
  target.addEventListener('keydown', ask, true);
}

export const formatBytes = (n) =>
  n == null
    ? 'unknown'
    : n < 1024 * 1024
      ? Math.max(1, Math.round(n / 1024)) + ' KB'
      : n < 1024 ** 3
        ? (n / 1024 / 1024).toFixed(1) + ' MB'
        : (n / 1024 ** 3).toFixed(2) + ' GB';
