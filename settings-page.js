// Settings page: every preference is generated from the schema in settings.js,
// so a new option needs one schema entry and nothing here.
import { SECTIONS, SETTINGS_KEY, keyLabel, eventCode, keyConflict, readSettingsImport, sanitize } from './settings.js';
import { PERFORMANCE_KEY } from './performance-model.js';
import { localUsage, storageStatus, requestPersistence, formatBytes } from './storage-health.js';

const MIDI_KEY = 'prism-stage.midi.v1';
// A rig file being imported waits here across the reload that applies it.
export const PENDING_RIG_KEY = 'prism-stage.pending-rig';
// Other per-computer stores that travel in a rig file (light fixtures, projectors).
export const RIG_STORES = ['prism-stage.dmx-fixtures.v1', 'prism-stage.projectors.v1'];

// Called at startup, before settings or panels read their stores.
export function applyPendingRig(session = globalThis.sessionStorage, storage = globalThis.localStorage) {
  const written = [];
  try {
    const raw = session.getItem(PENDING_RIG_KEY);
    if (!raw) return 'none';
    session.removeItem(PENDING_RIG_KEY);
    const rig = JSON.parse(raw);
    const entries = [
      [PERFORMANCE_KEY, rig.performance],
      [MIDI_KEY, rig.midi],
      ...RIG_STORES.map((key) => [key, rig.stores?.[key]]),
      [SETTINGS_KEY, rig.settings && sanitize(rig.settings)],
    ];
    for (const [key, value] of entries) {
      if (!value) continue;
      const previous = storage.getItem(key);
      storage.setItem(key, JSON.stringify(value));
      written.push([key, previous]);
    }
  } catch {
    let restored = true;
    for (const [key, previous] of written.reverse()) {
      try {
        if (previous === null) storage.removeItem(key);
        else storage.setItem(key, previous);
      } catch {
        restored = false;
      }
    }
    return restored ? 'failed' : 'partial';
  }
  return 'applied';
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

function display(item, value) {
  if (item.type === 'range' && item.unit === '%') return Math.round(value * 100) + '%';
  if (item.type === 'range' && item.unit === '×') return (Math.round(value * 100) / 100).toFixed(2) + '×';
  if (item.type === 'range') return value + (item.unit || '');
  return '';
}

export function mountSettingsPage(host, { settings, local, notify, download, exportShow, clearRecovery }) {
  host.classList.add('st-page');
  const controls = new Map();
  const toolbar = el('div', 'st-toolbar');
  const search = el('input');
  Object.assign(search, { type: 'search', placeholder: 'Find a setting', id: 'settings-search' });
  search.setAttribute('aria-label', 'Find a setting');
  const nav = el('nav', 'st-nav');
  nav.setAttribute('aria-label', 'Settings sections');
  const exportBtn = el('button', 'secondary', 'Export rig file');
  const importBtn = el('button', 'secondary', 'Import rig file');
  exportBtn.title = 'Settings, shortcuts, macros, LFOs, snapshots and every MIDI mapping, for another computer';
  const resetAll = el('button', 'secondary', 'Reset everything');
  for (const b of [exportBtn, importBtn, resetAll]) b.type = 'button';
  const file = el('input');
  Object.assign(file, { type: 'file', accept: '.json', hidden: true });
  toolbar.append(search, exportBtn, importBtn, resetAll, file);
  const body = el('div', 'st-sections');
  host.append(toolbar, nav, body);

  for (const section of SECTIONS) {
    const panel = el('section', 'panel st-section');
    panel.id = 'settings-' + section.id;
    const head = el('div', 'panel-title');
    head.append(el('h2', null, section.title));
    const reset = el('button', 'text-button', 'Reset section');
    reset.type = 'button';
    reset.onclick = () => {
      settings.reset(section.id);
      notify(section.title + ' restored to defaults.');
    };
    head.append(reset);
    panel.append(head);
    if (section.description) panel.append(el('p', 'st-description', section.description));
    const list = el('div', 'st-list');
    for (const item of section.items) {
      if (item.type === 'hidden') continue;
      const row = el('div', 'st-row');
      row.dataset.search = (item.label + ' ' + section.title + ' ' + (item.help || '')).toLowerCase();
      const id = 'setting-' + item.key.replace('.', '-');
      const label = el('label', 'st-label', item.label);
      label.htmlFor = id;
      const text = el('div', 'st-text');
      text.append(label);
      if (item.help) text.append(el('small', null, item.help));
      const field = el('div', 'st-field');
      let input,
        readout = null;
      if (item.type === 'bool') {
        input = el('input');
        input.type = 'checkbox';
        input.className = 'st-switch';
        input.onchange = () => settings.set(item.key, input.checked);
      } else if (item.type === 'select' || item.type === 'display') {
        input = el('select');
        if (item.type === 'select') for (const [v, l] of item.options) input.append(new Option(l, v));
        input.onchange = () => settings.set(item.key, input.value);
      } else if (item.type === 'range') {
        input = el('input');
        Object.assign(input, { type: 'range', min: item.min, max: item.max, step: item.step });
        readout = el('output');
        input.oninput = () => settings.set(item.key, input.valueAsNumber);
        input.ondblclick = () => settings.set(item.key, item.default);
        input.title = 'Double-click to reset';
      } else if (item.type === 'number') {
        input = el('input');
        Object.assign(input, { type: 'number', min: item.min, max: item.max, step: item.step });
        input.onchange = () => {
          if (input.value === '' || !input.checkValidity()) {
            input.value = settings.get(item.key);
            notify(item.label + ' must be between ' + item.min + ' and ' + item.max + '.');
          } else settings.set(item.key, input.valueAsNumber);
        };
        if (item.unit) readout = el('span', 'st-unit', item.unit);
      } else if (item.type === 'text') {
        input = el('input');
        Object.assign(input, { type: 'text', maxLength: item.max || 160, spellcheck: false, autocomplete: 'off' });
        if (item.placeholder) input.placeholder = item.placeholder;
        input.onchange = () => {
          const before = settings.get(item.key);
          const after = settings.set(item.key, input.value);
          if (after === before && input.value.trim() !== before) {
            input.value = before;
            notify(item.invalid || item.label + ' is not valid.');
          }
        };
      } else if (item.type === 'color') {
        input = el('input');
        input.type = 'color';
        input.oninput = () => settings.set(item.key, input.value);
      } else if (item.type === 'key') {
        input = el('button', 'st-key');
        input.type = 'button';
        input.onclick = () => {
          input.textContent = 'Press a key…';
          input.classList.add('listening');
        };
        input.onblur = () => {
          input.classList.remove('listening');
          input.textContent = keyLabel(settings.get(item.key));
        };
        input.onkeydown = (e) => {
          if (!input.classList.contains('listening')) return;
          if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          input.classList.remove('listening');
          if (e.key === 'Escape') return (input.textContent = keyLabel(settings.get(item.key)));
          const code = e.code === 'Backspace' || e.code === 'Delete' ? '' : eventCode(e);
          const clash = keyConflict(settings.values(), item.key, code);
          if (clash) {
            notify(keyLabel(code) + ' is already used for ' + clash + '.');
            input.textContent = keyLabel(settings.get(item.key));
            return;
          }
          settings.set(item.key, code);
          input.textContent = keyLabel(settings.get(item.key));
        };
      }
      input.id = id;
      field.append(input);
      if (readout) field.append(readout);
      if (item.type === 'display') {
        const detect = el('button', 'secondary', 'Detect displays');
        detect.type = 'button';
        detect.onclick = async () => {
          const found = await local.detectDisplays(true);
          fillDisplays();
          if (found.length) notify('Found ' + found.length + (found.length === 1 ? ' display.' : ' displays.'));
        };
        field.append(detect);
      }
      row.append(text, field);
      list.append(row);
      controls.set(item.key, { item, input, readout });
    }
    panel.append(list);
    body.append(panel);
    const link = el('a', null, section.title);
    link.href = '#settings';
    link.onclick = (e) => {
      e.preventDefault();
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    nav.append(link);
  }

  function fillDisplays() {
    const ctl = controls.get('output.display');
    if (!ctl) return;
    const current = settings.get('output.display');
    const options = [new Option('Wherever the browser opens it', 'auto')];
    const list = local.listDisplays();
    for (const d of list) options.push(new Option(d.label, d.id));
    if (current !== 'auto' && !list.some((d) => d.id === current))
      options.push(new Option('Saved display (not detected yet)', current));
    ctl.input.replaceChildren(...options);
    ctl.input.value = current;
  }
  local.onDisplaysChanged(fillDisplays);

  function sync(keys) {
    const values = settings.values();
    for (const [key, { item, input, readout }] of controls) {
      if (keys && !keys.includes(key)) continue;
      const value = values[key];
      if (item.type === 'bool') input.checked = value;
      else if (item.type === 'key') {
        if (!input.classList.contains('listening')) input.textContent = keyLabel(value);
      } else if (item.type === 'display') fillDisplays();
      else if (document.activeElement !== input || item.type !== 'number') input.value = value;
      if (item.type === 'range') {
        readout.textContent = display(item, value);
        input.style.setProperty('--value', ((value - item.min) / (item.max - item.min)) * 100 + '%');
      }
    }
  }
  settings.subscribe((keys) => sync(keys));
  sync();

  search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    for (const panel of body.children) {
      let any = false;
      for (const row of panel.querySelectorAll('.st-row')) {
        const hit = !q || row.dataset.search.includes(q);
        row.hidden = !hit;
        any ||= hit;
      }
      panel.hidden = !any;
    }
  };
  const readJSON = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  };
  // The rig file is the settings file plus the performance panel and MIDI panel stores.
  exportBtn.onclick = () => {
    const rig = JSON.parse(settings.exportJSON());
    rig.performance = readJSON(PERFORMANCE_KEY);
    rig.midi = readJSON(MIDI_KEY);
    rig.stores = Object.fromEntries(RIG_STORES.map((key) => [key, readJSON(key)]).filter(([, v]) => v));
    download(new Blob([JSON.stringify(rig, null, 2)], { type: 'application/json' }), 'Prism Stage rig.json');
  };
  importBtn.onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      if (f.size > 2000000) throw new Error('Rig files are small; this one is too large.');
      const text = await f.text();
      const data = readSettingsImport(text);
      if (data.performance || data.midi || data.stores) {
        const stores = data.stores && typeof data.stores === 'object' ? data.stores : undefined;
        sessionStorage.setItem(PENDING_RIG_KEY, JSON.stringify({
          settings: sanitize({ ...settings.values(), ...data.settings }),
          performance: data.performance,
          midi: data.midi,
          stores,
        }));
        settings.flush();
        notify('Rig imported. Reloading to apply macros, snapshots and MIDI mappings…');
        setTimeout(() => location.reload(), 900);
      } else {
        const saved = settings.replace({ ...settings.values(), ...data.settings });
        notify(saved ? 'Settings imported.' : 'Settings applied for this session. Browser storage could not save them.');
      }
    } catch (e) {
      notify('Could not import settings. ' + e.message);
    }
  };
  resetAll.onclick = () => {
    if (!confirm('Reset every setting on this computer to its default? Your show is not affected.')) return;
    settings.reset();
    notify('All settings restored to defaults.');
  };
  // ── Storage & backup ────────────────────────────────────────────────────
  const storagePanel = el('section', 'panel st-section');
  storagePanel.id = 'settings-storage';
  const sHead = el('div', 'panel-title');
  sHead.append(el('h2', null, 'Storage & backup'));
  storagePanel.append(
    sHead,
    el(
      'p',
      'st-description',
      'Your show, drafts and settings live in this browser. Video clips live in its local database. Back them up with a show export, and ask the browser to keep them.',
    ),
  );
  const sList = el('div', 'st-list');
  const row = (label, help, ...field) => {
    const r = el('div', 'st-row');
    r.dataset.search = (label + ' storage backup ' + help).toLowerCase();
    const text = el('div', 'st-text');
    text.append(el('span', 'st-label', label));
    if (help) text.append(el('small', null, help));
    const f = el('div', 'st-field');
    f.append(...field);
    r.append(text, f);
    sList.append(r);
    return r;
  };
  const persistOut = el('output');
  const persistBtn = el('button', 'secondary', 'Keep my data');
  persistBtn.type = 'button';
  persistBtn.id = 'storage-persist';
  persistBtn.onclick = async () => {
    const ok = await requestPersistence();
    notify(ok ? 'The browser will keep Prism Stage data when disk space runs low.' : 'The browser did not agree yet. It may grant this after you use the studio more, or allow it in site settings.');
    refreshStorage();
  };
  row('Protected from clean-up', 'Without this, the browser may delete stored clips and autosaves when the disk is nearly full.', persistOut, persistBtn);
  const localMeter = el('meter');
  Object.assign(localMeter, { min: 0, max: 1, low: 0.6, high: 0.85, optimum: 0.2 });
  localMeter.id = 'storage-local-meter';
  const localOut = el('output');
  row('Show and settings space', 'Browsers allow about 5 million characters for the autosave, recovery copies, drafts and settings together.', localMeter, localOut);
  const breakdown = el('ul', 'st-storage-list');
  const breakdownRow = row('What is using it', '', breakdown);
  const dbOut = el('output');
  row('Video clips and large copies', 'Space used by this site in the browser database, out of what the browser allows.', dbOut);
  const exportMedia = el('button', 'secondary', 'Export show with media');
  exportMedia.type = 'button';
  exportMedia.id = 'export-show-media';
  exportMedia.onclick = () => exportShow?.();
  row('Back up this show', 'Saves one .zip with the show and every video clip it uses. Open it with Open show on any computer.', exportMedia);
  const clearRec = el('button', 'secondary', 'Delete recovery copy');
  clearRec.type = 'button';
  clearRec.id = 'clear-recovery';
  clearRec.onclick = () => {
    if (!confirm('Delete the previous-show recovery copy? The current show is not affected.')) return;
    clearRecovery?.();
    refreshStorage();
    notify('Recovery copy deleted.');
  };
  row('Free space', 'Removes the "Restore previous" copy of an earlier show.', clearRec);
  storagePanel.append(sList);
  body.append(storagePanel);
  const sLink = el('a', null, 'Storage & backup');
  sLink.href = '#settings';
  sLink.onclick = (e) => {
    e.preventDefault();
    storagePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  nav.append(sLink);
  async function refreshStorage() {
    const usage = localUsage();
    const share = usage.total / usage.limit;
    localMeter.value = Math.min(1, share);
    localOut.textContent = Math.round(share * 100) + '% used';
    breakdown.replaceChildren(
      ...usage.rows.map((r) => el('li', null, r.label + ' · ' + Math.max(1, Math.round(r.chars / 1000)).toLocaleString() + 'k characters')),
    );
    breakdownRow.hidden = !usage.rows.length;
    const st = await storageStatus();
    persistOut.textContent = st.persisted === true ? 'Protected' : st.persisted === false ? 'Not protected' : 'Unknown';
    persistBtn.hidden = st.persisted === true;
    dbOut.textContent = formatBytes(st.usage) + (st.quota ? ' of ' + formatBytes(st.quota) : '');
  }
  refreshStorage();

  return {
    visit() {
      fillDisplays();
      refreshStorage();
    },
  };
}

// A hand-built settings panel (lists of fixtures or projectors) with its own nav link.
export function addSettingsPanel(host, { id, title, description, before }) {
  const body = host.querySelector('.st-sections'),
    nav = host.querySelector('.st-nav');
  const panel = el('section', 'panel st-section');
  panel.id = 'settings-' + id;
  const head = el('div', 'panel-title');
  head.append(el('h2', null, title));
  panel.append(head);
  if (description) panel.append(el('p', 'st-description', description));
  const content = el('div', 'st-custom');
  panel.append(content);
  const anchor = before && body.querySelector('#settings-' + before);
  if (anchor) anchor.after(panel);
  else body.append(panel);
  const link = el('a', null, title);
  link.href = '#settings';
  link.onclick = (e) => {
    e.preventDefault();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const links = [...nav.children];
  const at = anchor ? links.findIndex((a) => a.textContent === anchor.querySelector('h2')?.textContent) : -1;
  if (at >= 0) links[at].after(link);
  else nav.append(link);
  return { panel, content, head };
}
