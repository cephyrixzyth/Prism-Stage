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
  function stash(raw, reason) {
    if (get(recoveryKey) === raw) return 'kept';
    const meta = JSON.stringify({ savedAt: now(), reason, name: describe(raw) });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        storage.setItem(recoveryKey, raw);
        storage.setItem(recoveryMetaKey, meta);
        return 'kept';
      } catch {
        // Make room by dropping the older recovery copy, then try once more.
        try {
          storage.removeItem(recoveryKey);
          storage.removeItem(recoveryMetaKey);
        } catch {}
      }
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
     * Returns 'clean' (nothing to do), 'saved', or 'saved-kept' when a record
     * from elsewhere was moved to recovery first. Throws if storage is full.
     */
    save(current, { force = false, edited = true } = {}) {
      if (!force && (!unsaved || current === text)) {
        if (current === text) unsaved = false;
        return 'clean';
      }
      const meta = json(metaKey),
        stored = get(key);
      let kept = false;
      if (
        stored != null &&
        stored !== current &&
        (foreign || (meta?.stamp ?? null) !== known) &&
        (foreign || meta?.edited !== false)
      )
        kept = stash(stored, foreign ? 'unreadable' : 'other-tab') === 'kept';
      const stamp = makeStamp();
      storage.setItem(key, current);
      try {
        storage.setItem(metaKey, JSON.stringify({ stamp, savedAt: now(), edited }));
      } catch {}
      known = stamp;
      text = current;
      unsaved = false;
      foreign = false;
      return kept ? 'saved-kept' : 'saved';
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
    /** The recovery copy, if any: { raw, savedAt, reason, name }. */
    recovery() {
      const raw = get(recoveryKey);
      return raw == null ? null : { ...json(recoveryMetaKey), raw };
    },
    discardRecovery() {
      try {
        storage.removeItem(recoveryKey);
        storage.removeItem(recoveryMetaKey);
      } catch {}
    },
  };
}
