// Performer marks for scenes: star ratings, colour labels, "never auto-pick",
// a hotkey per scene, and named playlists. Stored on this computer, apart
// from the show, so a library of ratings follows you between shows.
export const MARKS_KEY = 'prism-stage.scene-marks.v1';
export const COLORS = [
  ['', 'No label'],
  ['red', 'Red'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['purple', 'Purple'],
];
const ID = /^[\w:.\-]{1,120}$/;
const KEY = /^(Shift\+)?[A-Za-z][A-Za-z0-9]{0,24}$/;

export function sanitizeMarks(raw) {
  const out = { scenes: {}, playlists: {}, active: '' };
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, m] of Object.entries(raw.scenes || {})) {
    if (!ID.test(id) || !m || typeof m !== 'object') continue;
    const clean = {};
    if (Number.isInteger(m.rating) && m.rating >= 1 && m.rating <= 5) clean.rating = m.rating;
    if (COLORS.some(([c]) => c && c === m.color)) clean.color = m.color;
    if (m.skip === true) clean.skip = true;
    if (typeof m.hotkey === 'string' && KEY.test(m.hotkey)) clean.hotkey = m.hotkey;
    if (Object.keys(clean).length) out.scenes[id] = clean;
  }
  for (const [name, ids] of Object.entries(raw.playlists || {})) {
    const n = String(name).trim().slice(0, 40);
    if (!n || !Array.isArray(ids)) continue;
    out.playlists[n] = [...new Set(ids.filter((id) => typeof id === 'string' && ID.test(id)))].slice(0, 500);
  }
  if (typeof raw.active === 'string' && out.playlists[raw.active]) out.active = raw.active;
  return out;
}

export function createSceneMarks(storage = globalThis.localStorage) {
  let data = sanitizeMarks(null);
  try {
    data = sanitizeMarks(JSON.parse(storage?.getItem(MARKS_KEY) || 'null'));
  } catch {
    /* Unreadable marks start empty. */
  }
  const listeners = new Set();
  function save() {
    try {
      storage?.setItem(MARKS_KEY, JSON.stringify(data));
    } catch {
      /* Marks are a convenience. */
    }
    for (const fn of listeners) fn();
  }
  return {
    get: (id) => data.scenes[id] || {},
    set(id, patch) {
      if (!ID.test(id)) return;
      const next = { ...data.scenes[id], ...patch };
      for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '' || next[k] === false || next[k] === 0) delete next[k];
      data = sanitizeMarks({ ...data, scenes: { ...data.scenes, [id]: next } });
      save();
    },
    sceneForKey(code) {
      return Object.entries(data.scenes).find(([, m]) => m.hotkey === code)?.[0] || null;
    },
    playlists: () => Object.keys(data.playlists),
    playlist: (name) => data.playlists[name] || [],
    get active() {
      return data.active;
    },
    setActive(name) {
      data.active = data.playlists[name] ? name : '';
      save();
    },
    createPlaylist(name) {
      const n = String(name || '').trim().slice(0, 40);
      if (!n) throw new Error('Name the playlist first.');
      if (!data.playlists[n]) data.playlists[n] = [];
      data.active = n;
      save();
      return n;
    },
    deletePlaylist(name) {
      delete data.playlists[name];
      if (data.active === name) data.active = '';
      save();
    },
    toggleInPlaylist(name, id) {
      const list = data.playlists[name];
      if (!list) return false;
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1);
      else list.push(id);
      save();
      return at < 0;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // Replaces everything with marks saved by another tab.
    adopt(text) {
      try {
        data = sanitizeMarks(JSON.parse(text));
        for (const fn of listeners) fn();
      } catch {
        /* Ignore partial writes. */
      }
    },
  };
}

// Scenes the autopilot and random picks may choose from.
export function autoPool(scenes, marks, mode = 'all') {
  let pool = scenes.filter((s) => !marks.get(s.id).skip);
  if (mode === 'rated') pool = pool.filter((s) => (marks.get(s.id).rating || 0) >= 3);
  else if (mode === 'top') pool = pool.filter((s) => (marks.get(s.id).rating || 0) >= 5);
  else if (mode === 'playlist' && marks.active) {
    const ids = new Set(marks.playlist(marks.active));
    pool = pool.filter((s) => ids.has(s.id));
  }
  return pool;
}

// Library filter values: '', 'rated', 'top', 'color:<c>', 'playlist:<name>', 'skip'.
export function matchesFilter(scene, marks, filter) {
  if (!filter) return true;
  const m = marks.get(scene.id);
  if (filter === 'rated') return (m.rating || 0) >= 3;
  if (filter === 'top') return (m.rating || 0) >= 5;
  if (filter === 'skip') return !!m.skip;
  if (filter.startsWith('color:')) return m.color === filter.slice(6);
  if (filter.startsWith('playlist:')) return marks.playlist(filter.slice(9)).includes(scene.id);
  return true;
}

// Eight variations of a scene's live controls around the current values.
export function mutateControls(base, count = 8, amount = 0.35, random = Math.random) {
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const out = [];
  for (let i = 0; i < count; i++) {
    const k = amount * (0.5 + i / (count * 1.4));
    out.push({
      intensity: clamp(base.intensity + (random() * 2 - 1) * k),
      scale: clamp(base.scale + (random() * 2 - 1) * k),
      motion: clamp(base.motion + (random() * 2 - 1) * k),
      hue: (((base.hue + (random() * 2 - 1) * k) % 1) + 1) % 1,
    });
  }
  return out;
}
