// Performance panel: eight macro knobs, four LFOs, an A/B deck crossfader,
// strobe with a photosensitive flash limiter, and MIDI / keyboard Learn for
// any control in the studio that has an id.
import { icon } from './icons.js';
import { eventCode, ACTIONS, typingTarget, SLIDER_KEYS } from './settings.js';
import { decodeMidi } from './midi.js';
import { claimMidi, registerMidiOwner } from './midi-claims.js';
import {
  PERFORMANCE_KEY,
  TARGETS,
  TARGET,
  SHAPES,
  SYNCS,
  sanitizePerformance,
  modulation,
  applyOffset,
  macroValue,
  strobeRate,
  strobeLit,
  createFlashGuard,
  describeSource,
  takeSnapshot,
  DECK_DEFAULTS,
  isAudioShape,
  LFO_PRESETS,
  MACRO_PRESETS,
  lfoPreset,
  macroPreset,
  savePreset,
} from './performance-model.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
function range(id, min, max, step, label) {
  const r = el('input');
  Object.assign(r, { type: 'range', min, max, step, id });
  r.setAttribute('aria-label', label);
  return r;
}
function select(id, options, label) {
  const s = el('select');
  s.id = id;
  s.setAttribute('aria-label', label);
  for (const [v, l] of options) s.append(new Option(l, v));
  return s;
}
function btn(id, label, html, cls = 'secondary') {
  const b = el('button', cls);
  b.type = 'button';
  b.id = id;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = html;
  return b;
}
const paint = (input, fraction) => input.style.setProperty('--value', Math.round(fraction * 100) + '%');

const LEARNABLE =
  'input[type=range][id],input[type=checkbox][id],input[type=number][id],select[id],button[id]';
const NOT_LEARNABLE = '#learn-toggle,#learn-clear,.st-key,.ls-help,.perf-mappings,.perf-preset,[type=file]';

export function createPerformance({
  settings,
  program,
  host,
  notify,
  invalidate,
  catalog,
  makeDeck,
  takeScene,
  currentScene,
  currentControls = () => ({}),
  setControl,
  sceneName,
  storage = globalThis.localStorage,
}) {
  let store;
  try {
    store = sanitizePerformance(JSON.parse(storage?.getItem(PERFORMANCE_KEY) || 'null'));
  } catch {
    store = sanitizePerformance(null);
  }
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
  }
  function flush() {
    clearTimeout(saveTimer);
    try {
      storage?.setItem(PERFORMANCE_KEY, JSON.stringify(store));
    } catch {
      /* Performance state is a convenience; playback continues without it. */
    }
  }
  const disposers = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    disposers.push(() => target.removeEventListener(type, fn, opts));
  };

  // ── Presets ── A menu per LFO and per macro: built-in settings, the
  // operator's saved ones, Save current settings, and Remove for saved ones.
  const presetMenus = { lfo: new Set(), macro: new Set() };
  function presetMenu(kind, id, label, onApply, current) {
    const menu = el('select', 'perf-preset');
    menu.id = id;
    menu.setAttribute('aria-label', label);
    const fill = () => {
      const saved = store.presets[kind];
      const group = (name, items) => {
        const g = el('optgroup');
        g.label = name;
        for (const [v, l] of items) g.append(new Option(l, v));
        return g;
      };
      menu.replaceChildren(
        new Option('Presets…', ''),
        group('Built in', (kind === 'lfo' ? LFO_PRESETS : MACRO_PRESETS).map(([v, l]) => [v, l])),
      );
      if (saved.length) menu.append(group('Saved', saved.map((p) => ['saved:' + p.name, p.name])));
      menu.append(new Option('Save current settings as a preset', '__save'));
      if (saved.length) menu.append(group('Remove saved', saved.map((p) => ['remove:' + p.name, 'Remove ' + p.name])));
      menu.value = '';
    };
    presetMenus[kind].add(fill);
    fill();
    menu.addEventListener('change', () => {
      const v = menu.value;
      menu.value = '';
      if (!v) return;
      if (v === '__save') {
        const { presets, name } = savePreset(store.presets, kind, current());
        store.presets = presets;
        notify?.('Saved preset ' + name + '.');
      } else if (v.startsWith('remove:')) {
        store.presets = { ...store.presets, [kind]: store.presets[kind].filter((p) => p.name !== v.slice(7)) };
      } else {
        const preset = kind === 'lfo' ? lfoPreset(v, store.presets) : macroPreset(v, store.presets);
        if (preset) onApply(preset);
        save();
        return;
      }
      save();
      for (const f of presetMenus[kind]) f();
    });
    return { menu, dispose: () => presetMenus[kind].delete(fill) };
  }

  // ── Per-frame modulation ──────────────────────────────────────────────
  let mods = new Map(),
    merged = settings.values(),
    controlMods = false,
    settingMods = false;
  const bpm = () => settings.values()['tempo.bpm'];
  // The latest audio analysis frame, for LFOs that follow the music.
  let heard = null;
  function tick(now) {
    mods = modulation(store.lfos, now / 1000, bpm(), heard);
    controlMods = settingMods = false;
    for (const id of mods.keys()) {
      if (id.startsWith('control.')) controlMods = true;
      else if (!id.startsWith('perf.')) settingMods = true;
    }
    const base = settings.values();
    if (settingMods) {
      merged = { ...base };
      for (const [id, offset] of mods)
        if (!id.startsWith('control.') && !id.startsWith('perf.')) merged[id] = applyOffset(id, base[id], offset);
    } else merged = base;
    stepAuto(now);
    if (mods.size || strobeOn || holding || autoXfade) invalidate();
    if (now - meterAge > 60) {
      meterAge = now;
      drawMeters(now);
      if (now - lightsAge > 200) {
        lightsAge = now;
        syncLights();
      }
    }
  }
  // Without settings modulation, read straight through so edits show immediately.
  const values = () => (settingMods ? merged : settings.values());
  function controls(base) {
    if (!controlMods) return null;
    const out = { ...base };
    for (const [id, offset] of mods)
      if (id.startsWith('control.')) {
        const key = id.slice(8);
        out[key] = applyOffset(id, base[key], offset);
      }
    return out;
  }

  // ── Panel ──────────────────────────────────────────────────────────────
  const panel = el('section', 'panel perf-panel');
  panel.id = 'perf-panel';
  const title = el('div', 'panel-title');
  const h2 = el('h2');
  h2.innerHTML = icon('controls') + 'Performance';
  const learnBtn = btn('learn-toggle', 'Learn: link any control to a MIDI knob, pad or key', 'Learn');
  learnBtn.setAttribute('aria-pressed', 'false');
  title.append(h2, learnBtn);
  const grid = el('div', 'perf-grid');
  panel.append(title, grid);
  host.append(panel);

  // Macros
  const macroCard = el('div', 'perf-card perf-macros');
  macroCard.append(el('h3', null, 'Macros'));
  const knobs = el('div', 'perf-knobs');
  const macroInputs = store.macros.map((m, i) => {
    const box = el('label', 'perf-knob');
    const r = range('macro-' + (i + 1), 0, 1, 0.005, m.name);
    r.setAttribute('orient', 'vertical');
    const name = el('span', null, m.name);
    const out = el('output');
    box.append(out, r, name);
    knobs.append(box);
    r.addEventListener('input', () => {
      m.value = r.valueAsNumber;
      applyMacro(m);
      syncMacro(i);
      save();
    });
    return { r, name, out, box };
  });
  const assign = el('details', 'perf-assign');
  assign.append(el('summary', null, 'Assign macros'));
  const assignBody = el('div', 'perf-assign-body');
  assign.append(assignBody);
  macroCard.append(knobs, assign);
  grid.append(macroCard);
  const targetOptions = [['', 'Nothing'], ...TARGETS.map(([id, label]) => [id, label])];
  let assignMenus = [];
  function renderAssign() {
    for (const m of assignMenus) m.dispose();
    assignMenus = [];
    const rows = store.macros.map((m, i) => {
      const row = el('div', 'perf-assign-row');
      const name = el('input');
      Object.assign(name, { type: 'text', maxLength: 24, value: m.name, id: 'macro-' + (i + 1) + '-name' });
      name.setAttribute('aria-label', 'Macro ' + (i + 1) + ' name');
      name.onchange = () => {
        m.name = name.value.trim() || 'Macro ' + (i + 1);
        name.value = m.name;
        syncMacro(i);
        save();
      };
      const preset = presetMenu(
        'macro',
        'macro-' + (i + 1) + '-preset',
        'Macro ' + (i + 1) + ' presets',
        (p) => {
          m.name = p.name;
          m.targets = p.targets.slice(0, 2);
          renderAssign();
          syncMacro(i);
        },
        () => ({ name: m.name, targets: m.targets }),
      );
      assignMenus.push(preset);
      row.append(name, preset.menu);
      for (let t = 0; t < 2; t++) {
        const slot = m.targets[t] || { target: '', lo: 0, hi: 1 };
        const target = select('macro-' + (i + 1) + '-target-' + (t + 1), targetOptions, 'Macro ' + (i + 1) + ' target ' + (t + 1));
        target.value = slot.target;
        const lo = el('input'),
          hi = el('input');
        for (const [f, v, label] of [[lo, slot.lo, 'from'], [hi, slot.hi, 'to']]) {
          Object.assign(f, { type: 'number', min: 0, max: 100, step: 1, value: Math.round(v * 100) });
          f.setAttribute('aria-label', 'Macro ' + (i + 1) + ' target ' + (t + 1) + ' ' + label + ' percent');
        }
        const commit = () => {
          const list = [...m.targets];
          if (!target.value) list.splice(t, 1);
          else
            list[t] = {
              target: target.value,
              lo: Math.min(1, Math.max(0, (lo.valueAsNumber || 0) / 100)),
              hi: Math.min(1, Math.max(0, (Number.isFinite(hi.valueAsNumber) ? hi.valueAsNumber : 100) / 100)),
            };
          m.targets = list.filter(Boolean);
          save();
          renderAssign();
          syncMacro(i);
        };
        target.onchange = lo.onchange = hi.onchange = commit;
        const group = el('span', 'perf-assign-target');
        group.append(target, lo, el('span', null, '→'), hi, el('span', null, '%'));
        row.append(group);
        if (!m.targets[t]) break;
      }
      return row;
    });
    assignBody.replaceChildren(
      el(
        'p',
        'perf-hint',
        'Each macro can drive two targets. Set the range it sweeps as a percentage of the target, or start from a preset.',
      ),
      ...rows,
    );
  }
  function applyMacro(m) {
    for (const t of m.targets) {
      const value = macroValue(t, m.value);
      if (t.target.startsWith('control.')) setControl(t.target.slice(8), value);
      else if (t.target === 'perf.crossfader') setCrossfader(value);
      else settings.set(t.target, value);
    }
  }
  function syncMacro(i) {
    const m = store.macros[i],
      { r, name, out, box } = macroInputs[i];
    r.value = m.value;
    paint(r, m.value);
    name.textContent = m.name;
    r.setAttribute('aria-label', m.name);
    out.textContent = Math.round(m.value * 100);
    box.title = m.targets.length
      ? m.name + ' → ' + m.targets.map((t) => TARGET.get(t.target).label).join(', ')
      : m.name + ' (not assigned: open Assign macros)';
    box.classList.toggle('unassigned', !m.targets.length);
  }

  // A/B decks
  const abCard = el('div', 'perf-card perf-ab');
  abCard.append(el('h3', null, 'A/B decks'));
  const deckA = el('div', 'perf-deck');
  const aName = el('strong');
  deckA.append(el('span', null, 'A · live'), aName);
  const deckB = el('div', 'perf-deck');
  const bSelect = select('deck-b', [['', 'Choose a scene…']], 'Deck B scene');
  deckB.append(el('span', null, 'B · cued'), bSelect);
  const fader = range('crossfader', 0, 1, 0.005, 'A/B crossfader');
  fader.className = 'perf-fader';
  const abButtons = el('div', 'perf-row');
  const autoBtn = btn('xfade-auto', 'Auto crossfade to the other deck', 'Auto');
  const takeBtn = btn('xfade-take', 'Take deck B live and reset the fader', 'Take B');
  const cueLive = btn('xfade-copy', 'Load the live scene into deck B', 'A → B');
  const previewBtn = btn('deck-b-preview-toggle', 'Show deck B in a preview monitor before it goes live', 'Preview');
  abButtons.append(autoBtn, takeBtn, cueLive, previewBtn);
  // A small monitor of the cued deck, so a look can be checked before it is faded up.
  const previewB = el('canvas', 'perf-preview');
  previewB.id = 'deck-b-preview';
  previewB.setAttribute('role', 'img');
  previewB.setAttribute('aria-label', 'Deck B preview');
  // Deck B's own controls, so the cued look can be shaped before it goes live.
  const bControls = el('div', 'perf-deck-controls');
  const bInputs = {};
  for (const [key, label] of [['intensity', 'Intensity'], ['scale', 'Scale'], ['motion', 'Motion'], ['hue', 'Hue']]) {
    const box = el('label', 'perf-mini');
    const r = range('deck-b-' + key, 0, 1, 0.01, 'Deck B ' + label.toLowerCase());
    box.append(el('span', null, label), r);
    r.addEventListener('input', () => {
      store.controlsB[key] = r.valueAsNumber;
      paint(r, r.valueAsNumber);
      if (bDeck) bDeck.controls = { ...store.controlsB };
      save();
      invalidate();
    });
    r.addEventListener('dblclick', () => {
      store.controlsB[key] = DECK_DEFAULTS[key];
      syncBControls();
      if (bDeck) bDeck.controls = { ...store.controlsB };
      save();
    });
    bInputs[key] = r;
    bControls.append(box);
  }
  function syncBControls() {
    for (const [key, r] of Object.entries(bInputs)) {
      r.value = store.controlsB[key];
      paint(r, store.controlsB[key]);
    }
  }
  const faderRow = el('div', 'perf-xfade');
  faderRow.append(el('span', null, 'A'), fader, el('span', null, 'B'));
  abCard.append(deckA, faderRow, deckB, previewB, bControls, abButtons);
  on(previewBtn, 'click', () => {
    store.previewB = !store.previewB;
    syncAB();
    save();
    invalidate();
  });
  grid.append(abCard);
  function fillScenes() {
    const keep = store.sceneB;
    const list = catalog();
    bSelect.replaceChildren(
      new Option('Choose a scene…', ''),
      ...list.map((s) => new Option(s.name + ' · ' + s.family, s.id)),
    );
    if (keep && !list.some((s) => s.id === keep)) bSelect.append(new Option(sceneName(keep) || keep, keep));
    bSelect.value = keep;
  }
  on(bSelect, 'focus', fillScenes);
  on(bSelect, 'pointerdown', fillScenes);
  on(bSelect, 'change', () => {
    store.sceneB = bSelect.value;
    syncAB();
    disposeB();
    save();
    invalidate();
  });
  on(fader, 'input', () => {
    autoXfade = null;
    setCrossfader(fader.valueAsNumber);
  });
  on(autoBtn, 'click', () => {
    if (!store.sceneB) return notify('Choose a scene for deck B first.');
    const from = store.crossfader;
    autoXfade = { from, to: from < 0.5 ? 1 : 0, start: performance.now(), seconds: settings.get('xfade.seconds') };
  });
  on(takeBtn, 'click', takeB);
  on(cueLive, 'click', () => {
    store.sceneB = currentScene();
    fillScenes();
    disposeB();
    save();
  });
  let bDeck = null,
    bIdle = 0,
    autoXfade = null,
    warnedB = false;
  function setCrossfader(x) {
    store.crossfader = Math.min(1, Math.max(0, x));
    if (store.crossfader > 0 && !store.sceneB && !warnedB) {
      warnedB = true;
      notify('Choose a scene for deck B to crossfade into.');
    }
    syncAB();
    save();
    invalidate();
  }
  function stepAuto(now) {
    if (!autoXfade) return;
    const p = autoXfade.seconds ? Math.min(1, (now - autoXfade.start) / (autoXfade.seconds * 1000)) : 1;
    store.crossfader = autoXfade.from + (autoXfade.to - autoXfade.from) * p;
    syncAB();
    if (p >= 1) {
      const then = autoXfade.then;
      autoXfade = null;
      save();
      if (then === 'take') promoteB();
    }
  }
  // Take B finishes the crossfade first, then hands the running deck B to the
  // program, so the look carries on without a cut or a restart.
  function takeB() {
    if (!store.sceneB) return notify('Choose a scene for deck B first.');
    const x = store.crossfader;
    const seconds = settings.get('xfade.seconds') * (1 - x);
    if (x < 0.999 && seconds > 0.05) {
      autoXfade = { from: x, to: 1, start: performance.now(), seconds, then: 'take' };
      invalidate();
      return;
    }
    promoteB();
  }
  function promoteB() {
    const next = store.sceneB,
      previous = currentScene(),
      previousControls = currentControls(),
      controls = { ...store.controlsB };
    let deck = bDeck;
    bDeck = null;
    try {
      takeScene(next, deck, controls);
    } catch (e) {
      deck?.dispose();
      return notify(e.message);
    }
    store.sceneB = previous;
    store.controlsB = { ...DECK_DEFAULTS, ...previousControls };
    autoXfade = null;
    fillScenes();
    syncBControls();
    setCrossfader(0);
  }
  function disposeB() {
    bDeck?.dispose();
    bDeck = null;
  }
  function syncAB() {
    fader.value = store.crossfader;
    paint(fader, store.crossfader);
    const name = sceneName(currentScene());
    if (aName.textContent !== name) aName.textContent = name;
    autoBtn.setAttribute('aria-pressed', String(!!autoXfade));
    previewBtn.setAttribute('aria-pressed', String(store.previewB));
    previewB.hidden = !(store.previewB && store.sceneB);
  }
  // Draws deck B over the program at the crossfader level (plus any LFO on it),
  // and into the preview monitor while that is on. A blacked-out program still
  // updates the preview, so the next look can be checked in the dark.
  let previewAge = 0;
  function compositeB(time, audio, frozen, now, black = false) {
    const x = black ? 0 : applyOffset('perf.crossfader', store.crossfader, mods.get('perf.crossfader') || 0);
    const previewing = store.previewB && !!store.sceneB && !previewB.hidden;
    if ((x <= 0 && !previewing) || !store.sceneB) {
      if (bDeck && now - bIdle > 3000) disposeB();
      return;
    }
    bIdle = now;
    if (bDeck && (bDeck.canvas.width !== program.width || bDeck.canvas.height !== program.height)) disposeB();
    if (!bDeck) {
      try {
        bDeck = makeDeck(store.sceneB, store.controlsB);
      } catch (e) {
        store.sceneB = '';
        fillScenes();
        notify('Deck B could not load that scene. ' + e.message);
        return;
      }
    }
    if (!frozen) bDeck.render(time, audio);
    if (previewing && now - previewAge > 40) {
      previewAge = now;
      const w = previewB.clientWidth || 320,
        h = Math.round((w * program.height) / program.width);
      if (previewB.width !== w || previewB.height !== h) Object.assign(previewB, { width: w, height: h });
      previewB.getContext('2d').drawImage(bDeck.canvas, 0, 0, w, h);
    }
    if (x <= 0) return;
    const ctx = program.getContext('2d');
    ctx.save();
    ctx.globalAlpha = x;
    ctx.drawImage(bDeck.canvas, 0, 0, program.width, program.height);
    ctx.restore();
  }

  // LFOs
  const lfoCard = el('div', 'perf-card perf-lfos');
  lfoCard.append(el('h3', null, 'LFOs'));
  const lfoRows = store.lfos.map((lfo, i) => {
    const n = i + 1;
    const row = el('div', 'perf-lfo');
    const enable = el('input');
    Object.assign(enable, { type: 'checkbox', id: 'lfo-' + n + '-on', checked: lfo.on });
    enable.setAttribute('aria-label', 'LFO ' + n + ' on');
    const target = select('lfo-' + n + '-target', TARGETS.map(([id, label]) => [id, label]), 'LFO ' + n + ' target');
    const shape = select('lfo-' + n + '-shape', SHAPES, 'LFO ' + n + ' shape');
    const sync = select('lfo-' + n + '-sync', SYNCS, 'LFO ' + n + ' timing');
    const rate = range('lfo-' + n + '-rate', 0.01, 4, 0.01, 'LFO ' + n + ' rate in hertz');
    const depth = range('lfo-' + n + '-depth', 0, 1, 0.01, 'LFO ' + n + ' depth');
    const meter = el('canvas', 'perf-lfo-meter');
    meter.width = 48;
    meter.height = 16;
    const rateOut = el('output');
    const head = el('div', 'perf-row');
    const body = el('div', 'perf-row perf-lfo-body');
    const rateBox = el('label', 'perf-param'),
      depthBox = el('label', 'perf-param');
    rateBox.append(el('span', null, 'Rate'), rate, rateOut);
    depthBox.append(el('span', null, 'Depth'), depth);
    const { menu: preset } = presetMenu(
      'lfo',
      'lfo-' + n + '-preset',
      'LFO ' + n + ' presets',
      (settings) => {
        Object.assign(lfo, settings);
        syncLfo(i);
        invalidate();
      },
      () => ({ ...lfo }),
    );
    head.append(enable, el('span', 'perf-lfo-name', 'LFO ' + n), target, preset, meter);
    body.append(shape, sync, rateBox, depthBox);
    row.append(head, body);
    lfoCard.append(row);
    const commit = () => {
      Object.assign(lfo, {
        on: enable.checked,
        target: target.value,
        shape: shape.value,
        sync: sync.value,
        rate: rate.valueAsNumber,
        depth: depth.valueAsNumber,
      });
      syncLfo(i);
      save();
      invalidate();
    };
    for (const c of [enable, target, shape, sync]) c.addEventListener('change', commit);
    for (const c of [rate, depth]) c.addEventListener('input', commit);
    return { enable, target, shape, sync, rate, depth, rateOut, meter, row };
  });
  grid.append(lfoCard);
  function syncLfo(i) {
    const lfo = store.lfos[i],
      r = lfoRows[i];
    r.enable.checked = lfo.on;
    r.target.value = lfo.target;
    r.shape.value = lfo.shape;
    r.sync.value = lfo.sync;
    r.rate.value = lfo.rate;
    r.depth.value = lfo.depth;
    paint(r.rate, lfo.rate / 4);
    paint(r.depth, lfo.depth);
    const audio = isAudioShape(lfo.shape);
    r.rate.disabled = audio || lfo.sync !== '0';
    r.sync.disabled = audio;
    r.rateOut.textContent = audio ? 'audio' : lfo.sync === '0' ? lfo.rate.toFixed(2) + ' Hz' : 'synced';
    r.row.classList.toggle('active', lfo.on);
  }
  let meterAge = 0,
    lightsAge = 0;
  function drawMeters(now) {
    store.lfos.forEach((lfo, i) => {
      const ctx = lfoRows[i].meter.getContext('2d');
      ctx.clearRect(0, 0, 48, 16);
      if (!lfo.on) return;
      const t = TARGET.get(lfo.target);
      const offset = mods.get(lfo.target) || 0,
        span = t.max - t.min || 1;
      // Audio offsets only push up, so their meter runs from the left edge.
      const x = isAudioShape(lfo.shape)
        ? 4 + Math.min(1, Math.max(0, offset / span)) * 40
        : 24 + Math.max(-1, Math.min(1, offset / (span / 2))) * 22;
      ctx.fillStyle = '#41473e';
      ctx.fillRect(2, 7, 44, 2);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#e8ba7c';
      ctx.fillRect(Math.round(x) - 2, 3, 4, 10);
    });
  }

  // Strobe
  const strobeCard = el('div', 'perf-card perf-strobe');
  strobeCard.append(el('h3', null, 'Strobe'));
  const strobeBtn = btn('strobe-toggle', 'Strobe on or off', 'Strobe');
  const holdBtn = btn('strobe-hold', 'Strobe while held', 'Hold');
  holdBtn.dataset.momentary = 'true';
  const strobeRateInput = range('strobe-rate', 0.5, 20, 0.5, 'Strobe rate');
  const rateOut = el('output');
  const style = select('strobe-style', [['white', 'White'], ['black', 'Black gaps'], ['color', 'Colour'], ['invert', 'Invert']], 'Strobe style');
  const limiter = el('p', 'perf-hint');
  const row1 = el('div', 'perf-row');
  row1.append(strobeBtn, holdBtn, style);
  const row2 = el('div', 'perf-row');
  row2.append(el('span', null, 'Rate'), strobeRateInput, rateOut);
  strobeCard.append(row1, row2, limiter);
  grid.append(strobeCard);
  let strobeOn = false,
    holding = false;
  on(strobeBtn, 'click', () => setStrobe(!strobeOn));
  const hold = (down) => {
    holding = down;
    syncStrobe();
    invalidate();
  };
  on(holdBtn, 'pointerdown', (e) => {
    if (document.documentElement.classList.contains('learning')) return;
    holdBtn.setPointerCapture?.(e.pointerId);
    hold(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(holdBtn, type, () => hold(false));
  on(holdBtn, 'keydown', (e) => {
    if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) hold(true);
  });
  on(holdBtn, 'keyup', () => hold(false));
  on(strobeRateInput, 'input', () => settings.set('strobe.rate', strobeRateInput.valueAsNumber));
  on(style, 'change', () => settings.set('strobe.mode', style.value));
  function setStrobe(value) {
    strobeOn = value;
    syncStrobe();
    invalidate();
  }
  function syncStrobe() {
    const v = settings.values();
    strobeBtn.setAttribute('aria-pressed', String(strobeOn));
    holdBtn.setAttribute('aria-pressed', String(holding));
    strobeRateInput.value = v['strobe.rate'];
    paint(strobeRateInput, (v['strobe.rate'] - 0.5) / 19.5);
    style.value = v['strobe.mode'];
    const hz = strobeRate(v, v['tempo.bpm']);
    rateOut.textContent = (Math.round(hz * 10) / 10) + ' Hz';
    limiter.textContent = v['safety.limiter']
      ? 'Flash limiter on · at most ' + v['safety.maxFlashes'] + ' flashes per second. It reads overall brightness, so it cannot catch every flash.'
      : 'Flash limiter is off. Fast strobes can trigger seizures in people with photosensitive epilepsy.';
    limiter.classList.toggle('warn', !v['safety.limiter']);
  }
  function strobe(now) {
    if (!strobeOn && !holding) return;
    const v = values();
    if (!strobeLit(now / 1000, strobeRate(v, v['tempo.bpm']), v['strobe.duty'])) return;
    const ctx = program.getContext('2d');
    ctx.save();
    const mode = v['strobe.mode'];
    if (mode === 'invert') {
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
    } else ctx.fillStyle = mode === 'black' ? '#000' : mode === 'color' ? v['strobe.color'] : '#fff';
    ctx.fillRect(0, 0, program.width, program.height);
    ctx.restore();
  }

  // Flash limiter: samples the finished frame and blends toward the last shown
  // frame when a brightness swing would exceed the allowed flash rate.
  const guard = createFlashGuard();
  const probe = document.createElement('canvas');
  probe.width = 32;
  probe.height = 18;
  // GPU canvas: the browser scales on the GPU and reads back only 32 × 18 pixels.
  const probeCtx = probe.getContext('2d');
  const held = document.createElement('canvas');
  const heldCtx = held.getContext('2d', { alpha: false });
  let limited = 0;
  function luminance() {
    probeCtx.drawImage(program, 0, 0, 32, 18);
    const d = probeCtx.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return sum / (255 * (d.length / 4));
  }
  let lastProbe = -Infinity,
    heldFresh = false;
  function limit(black, now) {
    const v = values();
    if (!v['safety.limiter']) return;
    const { width, height } = program;
    if (held.width !== width || held.height !== height) {
      held.width = width;
      held.height = height;
      heldFresh = false;
      guard.reset();
    }
    if (black) {
      // Blackout is never softened: the screen goes dark at once.
      guard.dark();
      heldCtx.fillStyle = '#000';
      heldCtx.fillRect(0, 0, width, height);
      heldFresh = true;
      return;
    }
    const max = v['safety.maxFlashes'];
    const armed = strobeOn || holding || guard.armed(now, max);
    // Reading pixels back stalls the graphics pipeline, so sample at about 30 Hz
    // until flashing starts, then every frame. 30 Hz still sees every swing of a
    // flash pattern fast enough to matter (3 per second).
    if (!armed && now - lastProbe < 32) return;
    lastProbe = now;
    const k = guard.check(luminance(), now, { maxFlashes: max, threshold: v['safety.threshold'] });
    const ctx = program.getContext('2d');
    if (k < 1 && heldFresh) {
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.drawImage(held, 0, 0);
      ctx.restore();
      if (now - limited > 4000) {
        limited = now;
        limitNote.hidden = false;
        setTimeout(() => (limitNote.hidden = true), 2500);
      }
    }
    // The full-frame copy is only needed while the limiter may engage.
    if (armed || k < 1) {
      heldCtx.drawImage(program, 0, 0);
      heldFresh = true;
    } else heldFresh = false;
  }
  const limitNote = el('p', 'perf-hint perf-limiting', 'Flash limiter is softening rapid flashes.');
  limitNote.hidden = true;
  strobeCard.append(limitNote);

  // ── Snapshots ─────────────────────────────────────────────────────────
  // Eight slots that store and recall macro positions, LFO switches, the
  // crossfader and deck B. Press Store, then a slot; press a slot to recall it.
  const snapCard = el('div', 'perf-card perf-snapshots');
  const snapHead = el('div', 'perf-row');
  snapHead.append(el('h3', null, 'Snapshots'));
  const storeBtn = btn('snap-store', 'Store the current performance in the next slot you press', 'Store');
  storeBtn.setAttribute('aria-pressed', 'false');
  snapHead.append(storeBtn);
  const snapRow = el('div', 'perf-snap-row');
  let storing = false;
  const snapButtons = store.snapshots.map((_, i) => {
    const b = btn('snap-' + (i + 1), 'Snapshot ' + (i + 1), String(i + 1));
    b.addEventListener('click', () => (storing ? storeSnapshot(i) : recallSnapshot(i)));
    snapRow.append(b);
    return b;
  });
  snapCard.append(snapHead, snapRow, el('p', 'perf-hint', 'Store, then press a slot. Press a slot to recall it.'));
  grid.append(snapCard);
  on(storeBtn, 'click', () => {
    storing = !storing;
    syncSnapshots();
  });
  function storeSnapshot(i) {
    store.snapshots[i] = takeSnapshot(store, 'Snapshot ' + (i + 1));
    storing = false;
    save();
    syncSnapshots();
    notify('Stored snapshot ' + (i + 1) + '.');
  }
  function recallSnapshot(i) {
    const snap = store.snapshots[i];
    if (!snap) return notify('Snapshot ' + (i + 1) + ' is empty. Press Store, then this slot.');
    store.macros.forEach((m, k) => {
      m.value = snap.macros[k];
      applyMacro(m);
      syncMacro(k);
    });
    store.lfos.forEach((l, k) => {
      Object.assign(l, snap.lfos[k]);
      syncLfo(k);
    });
    if (snap.sceneB !== store.sceneB) {
      store.sceneB = snap.sceneB;
      disposeB();
      fillScenes();
    }
    store.controlsB = { ...snap.controlsB };
    if (bDeck) bDeck.controls = { ...store.controlsB };
    syncBControls();
    autoXfade = null;
    setCrossfader(snap.crossfader);
    syncSnapshots(i);
    notify('Recalled snapshot ' + (i + 1) + '.');
  }
  let lastRecalled = -1;
  function syncSnapshots(recalled) {
    if (recalled !== undefined) lastRecalled = recalled;
    storeBtn.setAttribute('aria-pressed', String(storing));
    snapCard.classList.toggle('storing', storing);
    snapButtons.forEach((b, i) => {
      const filled = !!store.snapshots[i];
      b.classList.toggle('filled', filled);
      b.setAttribute('aria-pressed', String(i === lastRecalled));
      b.title = (storing ? 'Store in slot ' : filled ? 'Recall snapshot ' : 'Empty slot ') + (i + 1);
    });
  }

  // ── Learn ──────────────────────────────────────────────────────────────
  const mapCard = el('div', 'perf-card perf-mappings');
  const mapHead = el('div', 'perf-row');
  mapHead.append(el('h3', null, 'Mappings'));
  const clearBtn = btn('learn-clear', 'Remove every Learn mapping', 'Clear all', 'text-button');
  mapHead.append(clearBtn);
  const mapList = el('ul');
  const mapHint = el(
    'p',
    'perf-hint',
    'Press Learn, click any button, slider, switch or menu in the studio (including Settings), then move a MIDI control or press a key. Press Learn again or Esc to finish.',
  );
  mapCard.append(mapHead, mapHint, mapList);
  grid.append(mapCard);
  let learning = false,
    pending = null,
    midi = null;
  const ccDown = new Map();
  const momentary = new Map([['strobe-hold', hold]]);
  function labelFor(target) {
    const node = document.getElementById(target);
    if (!node) return target + ' (not on this page)';
    const text =
      node.getAttribute('aria-label') ||
      node.labels?.[0]?.textContent ||
      node.title ||
      node.textContent ||
      target;
    return text.replace(/\s+/g, ' ').trim().slice(0, 48);
  }
  function renderMappings() {
    mapList.replaceChildren(
      ...store.bindings.map((b) => {
        const li = el('li');
        const remove = el('button', 'icon-button');
        remove.type = 'button';
        remove.innerHTML = icon('trash');
        remove.title = remove.ariaLabel = 'Remove mapping';
        remove.onclick = () => {
          store.bindings = store.bindings.filter((x) => x !== b);
          save();
          renderMappings();
        };
        li.append(el('code', null, describeSource(b.source)), el('span', null, labelFor(b.target)), remove);
        return li;
      }),
    );
    mapCard.classList.toggle('empty', !store.bindings.length);
  }
  on(clearBtn, 'click', () => {
    store.bindings = [];
    save();
    renderMappings();
  });
  function setLearning(value) {
    learning = value;
    document.documentElement.classList.toggle('learning', value);
    learnBtn.setAttribute('aria-pressed', String(value));
    learnBtn.textContent = value ? 'Done' : 'Learn';
    setPending(null);
    if (value) {
      connectMidi(true);
      notify('Learn: click a control, then move a MIDI knob or press a key.');
    }
  }
  function setPending(node) {
    pending?.classList.remove('learn-pending');
    pending = node;
    node?.classList.add('learn-pending');
  }
  on(learnBtn, 'click', () => setLearning(!learning));
  const learnable = (node) => {
    const hit = node?.closest?.(LEARNABLE);
    return hit && !hit.closest(NOT_LEARNABLE) ? hit : null;
  };
  const block = (e) => {
    if (!learning) return;
    const hit = learnable(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'pointerdown') setPending(hit);
  };
  for (const type of ['pointerdown', 'mousedown', 'click']) on(document, type, block, true);
  function bind(source) {
    if (!pending) return;
    const target = pending.id;
    store.bindings = store.bindings.filter((b) => b.source !== source);
    store.bindings.push({ source, target });
    save();
    renderMappings();
    let extra = '';
    if (!source.startsWith('key:')) {
      const removed = claimMidi(source, 'learn');
      if (removed.length) extra = ' It no longer drives ' + removed.join(', ') + '.';
    }
    if (source.startsWith('key:')) {
      const code = source.slice(4);
      const clash = ACTIONS.find(([id]) => settings.get('keys.' + id) === code);
      if (clash) extra = ' It now replaces the “' + clash[1] + '” shortcut.';
    }
    notify(describeSource(source) + ' → ' + labelFor(target) + '.' + extra);
    setPending(null);
  }
  function emit(node) {
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // m: { kind: 'cc' | 'note' | 'key', value 0..127, pressed, rising }
  function drive(node, m) {
    if (node.disabled) return;
    const hold = momentary.get(node.id);
    if (hold) {
      if (m.kind !== 'cc' || m.rising || !m.pressed) hold(m.pressed);
      return;
    }
    if (node.tagName === 'BUTTON') {
      if (m.kind === 'cc' ? m.rising : m.pressed) node.click();
      return;
    }
    if (node.tagName === 'SELECT') {
      const n = node.options.length;
      if (!n) return;
      if (m.kind === 'cc') node.selectedIndex = Math.round((m.value / 127) * (n - 1));
      else if (m.pressed) node.selectedIndex = (node.selectedIndex + 1) % n;
      else return;
      emit(node);
      return;
    }
    if (node.type === 'checkbox') {
      if (m.kind === 'cc') {
        if (node.checked !== m.pressed) node.click();
      } else if (m.pressed) node.click();
      return;
    }
    const min = Number(node.min || 0),
      max = Number(node.max || 1);
    let value;
    if (m.kind === 'cc') value = min + ((max - min) * m.value) / 127;
    else if (!m.pressed) return;
    else if (m.kind === 'note') value = Number(node.value) >= max ? min : max;
    else {
      value = Number(node.value) + (max - min) / 10;
      if (value > max + 1e-9) value = min;
    }
    node.value = value;
    emit(node);
  }
  function dispatch(source, m) {
    let hit = false;
    for (const b of store.bindings) {
      if (b.source !== source) continue;
      const node = document.getElementById(b.target);
      if (node) {
        drive(node, m);
        hit = true;
      }
    }
    return hit;
  }
  // ── Controller lights ─────────────────────────────────────────────────
  // Buttons and switches mapped to pads light the pad while they are on. Only
  // controllers that have sent us something are written to (matched by name).
  const talking = new Set(),
    lit = new Map();
  function controllerState(node) {
    if (!node) return null;
    if (node.type === 'checkbox') return node.checked;
    const pressed = node.getAttribute('aria-pressed');
    return pressed === null ? null : pressed === 'true';
  }
  function syncLights() {
    if (!midi || !talking.size || !v_feedback()) return;
    const outputs = [...midi.outputs.values()].filter((o) => talking.has(o.name));
    if (!outputs.length) return;
    for (const b of store.bindings) {
      if (b.source.startsWith('key:')) continue;
      const on = controllerState(document.getElementById(b.target));
      if (on === null || lit.get(b.source) === on) continue;
      lit.set(b.source, on);
      const [kind, channel, address] = b.source.split(':');
      const status = (kind === 'note' ? 0x90 : 0xb0) | (Number(channel) - 1);
      for (const out of outputs) {
        try {
          out.send([status, Number(address), on ? 127 : 0]);
        } catch {}
      }
    }
  }
  const v_feedback = () => settings.get('midi.feedback') !== false;
  function onMidi(event) {
    if (event.currentTarget?.name) talking.add(event.currentTarget.name);
    const m = decodeMidi(event.data && [...event.data]);
    if (!m || m.kind === 'reset') return;
    const source = m.kind + ':' + m.channel + ':' + m.address;
    if (learning && pending) {
      if (m.kind === 'note' && !m.pressed) return;
      return bind(source);
    }
    if (m.kind === 'cc') {
      const was = ccDown.get(source) || false;
      ccDown.set(source, m.pressed);
      m.rising = m.pressed && !was;
    }
    dispatch(source, m);
  }
  async function connectMidi(prompt) {
    if (midi || typeof navigator.requestMIDIAccess !== 'function') return;
    try {
      if (!prompt) {
        const state = await navigator.permissions?.query({ name: 'midi' });
        if (state?.state !== 'granted') return;
      }
      midi = await navigator.requestMIDIAccess();
      const attach = () => {
        for (const input of midi.inputs.values()) input.addEventListener('midimessage', onMidi);
      };
      attach();
      midi.addEventListener('statechange', attach);
    } catch {
      if (prompt) notify('MIDI is unavailable, so Learn will use keys only.');
    }
  }
  const keysDown = new Set();
  on(
    window,
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (learning) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          return setLearning(false);
        }
        if (!pending || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        return bind('key:' + eventCode(e));
      }
      if (e.repeat || typingTarget(e.target)) return;
      if (e.target?.closest?.('input[type=range]') && SLIDER_KEYS.has(e.code)) return;
      const code = eventCode(e);
      const source = 'key:' + code;
      if (!store.bindings.some((b) => b.source === source)) return;
      e.preventDefault();
      keysDown.add(e.code);
      dispatch(source, { kind: 'key', value: 127, pressed: true });
    },
    true,
  );
  on(
    window,
    'keyup',
    (e) => {
      if (!keysDown.delete(e.code)) return;
      for (const source of ['key:' + e.code, 'key:Shift+' + e.code])
        for (const b of store.bindings)
          if (b.source === source && momentary.has(b.target)) momentary.get(b.target)(false);
    },
    true,
  );
  if (store.bindings.some((b) => !b.source.startsWith('key:'))) connectMidi(false);
  disposers.push(
    registerMidiOwner('learn', {
      has: (source) => store.bindings.some((b) => b.source === source),
      forget(source) {
        const gone = store.bindings.filter((b) => b.source === source);
        if (!gone.length) return '';
        store.bindings = store.bindings.filter((b) => b.source !== source);
        save();
        renderMappings();
        return gone.map((b) => labelFor(b.target)).join(', ');
      },
    }),
  );

  function sync() {
    store.macros.forEach((_, i) => syncMacro(i));
    store.lfos.forEach((_, i) => syncLfo(i));
    syncAB();
    syncBControls();
    syncStrobe();
    syncSnapshots();
  }
  disposers.push(
    settings.subscribe((keys) => {
      if (keys.some((k) => k.startsWith('strobe.') || k.startsWith('safety.') || k === 'tempo.bpm')) syncStrobe();
    }),
  );
  renderAssign();
  fillScenes();
  renderMappings();
  sync();

  return {
    values,
    controls,
    tick,
    hear(audio) {
      heard = audio;
    },
    // After the program composite and before the master look.
    composite(time, audio, black, frozen, now) {
      if (black) return compositeB(time, audio, frozen, now, true);
      compositeB(time, audio, frozen, now);
      strobe(now);
    },
    // After the master look: the last step before the frame leaves the studio.
    limit,
    sync: syncAB,
    handlers: {
      strobe: () => setStrobe(!strobeOn),
      xfadeAuto: () => autoBtn.click(),
      swapAB: takeB,
      learn: () => setLearning(!learning),
    },
    get learning() {
      return learning;
    },
    // Remote control (OSC, REST, phone): the same paths the knobs use.
    setMacro(i, value) {
      const m = store.macros[i];
      if (!m) return false;
      m.value = Math.min(1, Math.max(0, value));
      applyMacro(m);
      syncMacro(i);
      save();
      return true;
    },
    applyTarget(target, value) {
      const t = TARGET.get(target);
      if (!t) return false;
      const x = Math.min(t.max, Math.max(t.min, value));
      if (target.startsWith('control.')) setControl(target.slice(8), x);
      else if (target === 'perf.crossfader') setCrossfader(x);
      else settings.set(target, x);
      return true;
    },
    macros: () => store.macros.map((m) => ({ name: m.name, value: m.value })),
    crossfader: () => store.crossfader,
    strobing: () => strobeOn,
    dispose() {
      flush();
      disposeB();
      midi?.inputs.forEach((input) => input.removeEventListener('midimessage', onMidi));
      for (const d of disposers) d();
      panel.remove();
    },
  };
}
