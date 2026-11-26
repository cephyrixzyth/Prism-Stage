// Settings page: every preference is generated from the schema in settings.js,
// so a new option needs one schema entry and nothing here.
import { SECTIONS, keyLabel, eventCode, keyConflict } from './settings.js';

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

export function mountSettingsPage(host, { settings, local, notify, download }) {
  host.classList.add('st-page');
  const controls = new Map();
  const toolbar = el('div', 'st-toolbar');
  const search = el('input');
  Object.assign(search, { type: 'search', placeholder: 'Find a setting', id: 'settings-search' });
  search.setAttribute('aria-label', 'Find a setting');
  const nav = el('nav', 'st-nav');
  nav.setAttribute('aria-label', 'Settings sections');
  const exportBtn = el('button', 'secondary', 'Export settings');
  const importBtn = el('button', 'secondary', 'Import settings');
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
  exportBtn.onclick = () =>
    download(new Blob([settings.exportJSON()], { type: 'application/json' }), 'Prism Stage settings.json');
  importBtn.onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      if (f.size > 200000) throw new Error('Settings files are small; this one is too large.');
      settings.importJSON(await f.text());
      notify('Settings imported.');
    } catch (e) {
      notify('Could not import settings. ' + e.message);
    }
  };
  resetAll.onclick = () => {
    if (!confirm('Reset every setting on this computer to its default? Your show is not affected.')) return;
    settings.reset();
    notify('All settings restored to defaults.');
  };
  return {
    visit() {
      fillDisplays();
    },
  };
}
