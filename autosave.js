import { studioId } from './studio-id.js';
// Guards one localStorage autosave record shared by every open tab.
//
// Each write carries a stamp in a small side record. A tab only writes when it
// has its own unsaved edits, so an untouched or stale tab can never replace
// newer work on exit. When a tab does write over a record it did not produce
// (another tab saved since, or the record could not be opened), the displaced
// record moves to a single recovery slot first.
export function createAutosave(
  key,
  {
    storage = globalThis.localStorage,
    now = () => Date.now(),
    makeStamp = () => studioId(),
    describe = () => '',
    // Optional async store ({ put, get, delete }) for a recovery copy too large
    // for localStorage. Without it, such a copy cannot be kept.
    overflow = null,
  } = {},
) {
  const metaKey = key + ':meta',
    recoveryKey = key + ':recovery',
    recoveryMetaKey = key + ':recovery-meta';
  let known = null,
    knownRaw = null,
    text = null,
    unsaved = false,
    foreign = false,
    saveRevision = 0,
    recoveryRevision = 0;
  const parse = (raw) => {
    try {
      return JSON.parse(raw) || null;
    } catch {
      return null;
    }
  };
  const get = (k) => {
    try {
      return storage.getItem(k);
    } catch {
      return null;
    }
  };
  const json = (k) => parse(get(k));
  function overflowKey(meta) {
    if (meta?.where !== 'overflow') return null;
    // Existing recovery markers use the shared recovery key.
    return typeof meta.id === 'string' && meta.id.startsWith(recoveryKey + ':')
      ? meta.id
      : recoveryKey;
  }
  function removeOverflow(id) {
    if (!overflow || !id) return;
    try {
      Promise.resolve(overflow.delete(id)).catch(() => {});
    } catch {}
  }
  function stash(raw, reason, isCurrent) {
    const previous = get(recoveryKey);
    const previousMeta = get(recoveryMetaKey);
    const previousId = overflowKey(parse(previousMeta));
    if (previous === raw && !previousId) return 'kept';
    const info = { savedAt: now(), reason, name: describe(raw) };
    try {
      storage.setItem(recoveryMetaKey, JSON.stringify(info));
      try {
        storage.setItem(recoveryKey, raw);
      } catch (error) {
        // A failed setItem leaves the old value intact.
        if (previousMeta == null) storage.removeItem(recoveryMetaKey);
        else storage.setItem(recoveryMetaKey, previousMeta);
        throw error;
      }
      removeOverflow(previousId);
      return 'kept';
    } catch {
      if (!overflow) return 'failed';
    }
    const revision = recoveryRevision;
    return (async () => {
      // A private key lets a failed or stale attempt leave the published copy alone.
      const id = recoveryKey + ':' + makeStamp();
      const stillCurrent = () =>
        isCurrent() &&
        revision === recoveryRevision &&
        get(recoveryKey) === previous &&
        get(recoveryMetaKey) === previousMeta;
      try {
        await overflow.put(id, raw);
      } catch {
        return stillCurrent() ? 'failed' : 'stale';
      }
      if (!stillCurrent()) {
        removeOverflow(id);
        return 'stale';
      }
      try {
        storage.setItem(recoveryMetaKey, JSON.stringify({ ...info, where: 'overflow', id }));
      } catch {
        removeOverflow(id);
        return 'failed';
      }
      if (previous != null) {
        try {
          storage.removeItem(recoveryKey);
        } catch {}
      }
      removeOverflow(previousId);
      return 'kept';
    })();
  }
  function savedRecord() {
    const raw = storage.getItem(key);
    const metadata = storage.getItem(metaKey);
    const meta = parse(metadata);
    const stamp = meta?.stamp ?? null;
    const displaced =
      raw != null &&
      (foreign ||
        (stamp !== known && meta?.edited !== false) ||
        (stamp === known && raw !== knownRaw));
    return {
      raw,
      displaced,
      edited: meta?.edited,
      unchanged: () => get(key) === raw && get(metaKey) === metadata,
    };
  }
  function commit(current, edited) {
    const stamp = makeStamp();
    storage.setItem(key, current);
    try {
      storage.setItem(metaKey, JSON.stringify({ stamp, savedAt: now(), edited }));
      known = stamp;
    } catch {
      known = json(metaKey)?.stamp ?? null;
    }
    knownRaw = text = current;
    unsaved = false;
    foreign = false;
  }
  function recovery() {
    const meta = json(recoveryMetaKey);
    if (overflow && overflowKey(meta)) return { ...meta, raw: null };
    const raw = get(recoveryKey);
    return raw != null ? { ...meta, raw } : null;
  }
  return {
    key,
    /** Read the saved record and adopt it as this tab's baseline. */
    load() {
      const raw = get(key);
      known = json(metaKey)?.stamp ?? null;
      knownRaw = text = raw;
      unsaved = false;
      foreign = false;
      saveRevision++;
      return raw;
    },
    /** The saved record could not be opened: never overwrite it without keeping a copy. */
    reject() {
      foreign = true;
    },
    /** This tab's state now matches what is saved (for example, right after loading it). */
    settle(current) {
      text = current;
      unsaved = false;
      saveRevision++;
    },
    /** Record that the person changed something in this tab. */
    touch() {
      unsaved = true;
      saveRevision++;
    },
    get unsaved() {
      return unsaved;
    },
    /** True when another tab has saved since this tab last loaded or saved. */
    changedElsewhere() {
      return (json(metaKey)?.stamp ?? null) !== known;
    },
    /**
     * Save `current` if this tab has unsaved edits (or `force` is set).
     * Ordinary localStorage writes complete synchronously. A recovery that
     * needs IndexedDB returns a promise, with the same result after commit.
     * 'failed' leaves both the previous record and the unsaved edits intact.
     */
    save(current, { force = false, edited = true, isCurrent = () => true } = {}) {
      if (!isCurrent()) return 'stale';
      if (!force && (!unsaved || current === text)) {
        if (current === text) unsaved = false;
        return 'clean';
      }
      const record = savedRecord();
      const revision = ++saveRevision;
      if (!record.displaced || record.raw === current) {
        commit(current, edited);
        return 'saved';
      }
      const canCommit = () => isCurrent() && revision === saveRevision && record.unchanged();
      const finish = (result) => {
        if (result !== 'kept') return result;
        if (!canCommit()) return 'stale';
        commit(current, edited);
        return 'saved-kept';
      };
      const kept = stash(record.raw, foreign ? 'unreadable' : 'other-tab', canCommit);
      return typeof kept === 'string' ? finish(kept) : kept.then(finish);
    },
    /**
     * Keep the live text (when edited) or saved record before replacing it.
     * An unedited record (an example or file opened and not changed) is skipped
     * because it can be reopened, unless `always` is set.
     * With live text, save() handles an unreadable or other tab's record. A
     * 'conflict' signals that this would leave live edits without a recovery copy.
     */
    keep(reason, { always = false, current, isCurrent = () => true } = {}) {
      if (!isCurrent()) return 'stale';
      const record = savedRecord();
      const liveEdited = current !== undefined && current !== text && current !== record.raw;
      if (current !== undefined && record.displaced) return liveEdited ? 'conflict' : 'skipped';
      const canCommit = () => isCurrent() && record.unchanged();
      if (liveEdited) return stash(current, reason, canCommit);
      if (record.raw == null || (!always && !record.displaced && record.edited === false))
        return 'skipped';
      return stash(record.raw, reason, canCommit);
    },
    /**
     * The recovery copy, if any: { raw, savedAt, reason, name }. A copy kept in
     * the overflow store has raw === null; read it with recoveryText().
     */
    recovery,
    async recoveryText(copy = recovery()) {
      if (!copy) return null;
      if (copy.raw != null) return copy.raw;
      const id = overflowKey(copy);
      return id && overflow ? (await overflow.get(id)) ?? null : null;
    },
    discardRecovery(expected) {
      if (expected && JSON.stringify(recovery()) !== JSON.stringify(expected)) return;
      const id = overflowKey(json(recoveryMetaKey));
      recoveryRevision++;
      try {
        storage.removeItem(recoveryKey);
        storage.removeItem(recoveryMetaKey);
      } catch {}
      removeOverflow(id);
    },
  };
}
