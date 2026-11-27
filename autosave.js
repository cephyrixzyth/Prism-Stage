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
    makeStamp = () => globalThis.crypto.randomUUID(),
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
    text = null,
    unsaved = false,
    foreign = false;
  const json = (k) => {
    try {
      return JSON.parse(storage.getItem(k)) || null;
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
  let pendingOverflow = null;
  function stash(raw, reason) {
    if (get(recoveryKey) === raw) return 'kept';
    const info = { savedAt: now(), reason, name: describe(raw) };
    const meta = JSON.stringify(info);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        storage.setItem(recoveryKey, raw);
        storage.setItem(recoveryMetaKey, meta);
        overflow?.delete(recoveryKey)?.catch?.(() => {});
        return 'kept';
      } catch {
        // Make room by dropping the older recovery copy, then try once more.
        try {
          storage.removeItem(recoveryKey);
          storage.removeItem(recoveryMetaKey);
        } catch {}
      }
    }
    if (overflow) {
      // Too large for localStorage: keep it in IndexedDB and leave a small marker.
      try {
        storage.setItem(recoveryMetaKey, JSON.stringify({ ...info, where: 'overflow' }));
        pendingOverflow = Promise.resolve(overflow.put(recoveryKey, raw)).catch(() => {
          try {
            storage.removeItem(recoveryMetaKey);
          } catch {}
        });
        return 'kept';
      } catch {}
    }
    return 'failed';
  }
  return {
    key,
    /** Read the saved record and adopt it as this tab's baseline. */
    load() {
      const raw = get(key);
      known = json(metaKey)?.stamp ?? null;
      text = raw;
      unsaved = false;
      foreign = false;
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
    },
    /** Record that the person changed something in this tab. */
    touch() {
      unsaved = true;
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
     * Returns 'clean' (nothing to do), 'saved', 'saved-kept' when a record
     * from elsewhere was moved to recovery first, or 'saved-lost' when there was
     * no room to keep it. Throws if storage is full.
     */
    save(current, { force = false, edited = true } = {}) {
      if (!force && (!unsaved || current === text)) {
        if (current === text) unsaved = false;
        return 'clean';
      }
      const meta = json(metaKey);
      let kept = false,
        lost = false;
      // Only read the saved record back when it may belong to someone else:
      // reading and comparing megabytes on every save costs frames.
      if (foreign || ((meta?.stamp ?? null) !== known && meta?.edited !== false)) {
        const stored = get(key);
        if (stored != null && stored !== current) {
          kept = stash(stored, foreign ? 'unreadable' : 'other-tab') === 'kept';
          lost = !kept;
        }
      }
      const stamp = makeStamp();
      storage.setItem(key, current);
      try {
        storage.setItem(metaKey, JSON.stringify({ stamp, savedAt: now(), edited }));
      } catch {}
      known = stamp;
      text = current;
      unsaved = false;
      foreign = false;
      return kept ? 'saved-kept' : lost ? 'saved-lost' : 'saved';
    },
    /**
     * Move the saved record to recovery before something replaces it.
     * An unedited record (an example or file opened and not changed) is skipped
     * because it can be reopened, unless `always` is set.
     * Returns 'kept', 'skipped', or 'failed'.
     */
    keep(reason, { always = false } = {}) {
      const stored = get(key);
      if (stored == null) return 'skipped';
      if (!always && !foreign && json(metaKey)?.edited === false) return 'skipped';
      return stash(stored, reason);
    },
    /**
     * The recovery copy, if any: { raw, savedAt, reason, name }. A copy kept in
     * the overflow store has raw === null; read it with recoveryText().
     */
    recovery() {
      const raw = get(recoveryKey);
      if (raw != null) return { ...json(recoveryMetaKey), raw };
      const meta = json(recoveryMetaKey);
      return overflow && meta?.where === 'overflow' ? { ...meta, raw: null } : null;
    },
    async recoveryText() {
      const raw = get(recoveryKey);
      if (raw != null) return raw;
      if (!overflow || json(recoveryMetaKey)?.where !== 'overflow') return null;
      await pendingOverflow;
      return (await overflow.get(recoveryKey)) ?? null;
    },
    discardRecovery() {
      try {
        storage.removeItem(recoveryKey);
        storage.removeItem(recoveryMetaKey);
      } catch {}
      overflow?.delete(recoveryKey)?.catch?.(() => {});
    },
  };
}
