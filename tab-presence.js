// Lets a studio tab tell whether other studio tabs are open in this browser.
// Each tab refreshes a timestamp in one shared record; stale entries expire.
export const TABS_KEY = 'prism-stage.tabs.v1';
const BEAT_MS = 2000,
  STALE_MS = 6000;

export function createTabPresence({ storage = globalThis.localStorage, now = () => Date.now() } = {}) {
  const id = globalThis.crypto?.randomUUID?.() || String(Math.random()).slice(2);
  let timer = 0;
  function read() {
    try {
      const data = JSON.parse(storage.getItem(TABS_KEY) || '{}');
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }
  function write(mutate) {
    const data = read(),
      t = now();
    for (const [key, seen] of Object.entries(data)) if (!(t - Number(seen) < STALE_MS)) delete data[key];
    mutate(data, t);
    try {
      if (Object.keys(data).length) storage.setItem(TABS_KEY, JSON.stringify(data));
      else storage.removeItem(TABS_KEY);
    } catch {
      /* Presence is a hint; nothing depends on it being stored. */
    }
  }
  return {
    id,
    /** Number of other studio tabs that were alive in the last few seconds. */
    others() {
      const t = now();
      return Object.entries(read()).filter(([key, seen]) => key !== id && t - Number(seen) < STALE_MS).length;
    },
    start() {
      const beat = () => write((data, t) => (data[id] = t));
      beat();
      clearInterval(timer);
      timer = setInterval(beat, BEAT_MS);
    },
    stop() {
      clearInterval(timer);
      write((data) => delete data[id]);
    },
  };
}
