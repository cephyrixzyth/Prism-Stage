import { studioId } from './studio-id.js';
import { defaultGuide, mountGuideEditor } from './guide-path.js';
import { mountRenderQueue } from './frame-export.js';
import {
  ENGINES,
  ASPECTS,
  frameSize,
  BLENDS,
  SURFACE_TARGETS,
  DEFAULT_HANDLES,
  sceneToArtwork,
  newArt,
  newLayer,
  prepareArtwork,
  validateArtworkDocument,
  createArtworkPlayer,
  baseValue,
  targets,
  valueAt,
} from './artwork.js';
import { DEFAULTS, MAX_SHOW } from './project.js';
import { addClipReferences, snapshotStore } from './media-assets.js';
import { createAutosave } from './autosave.js';

const STORE = 'prism-stage.workshop.v1';
const clone = structuredClone;
function node(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(text, fn) {
  const b = node('button', text, 'secondary');
  b.type = 'button';
  b.onclick = fn;
  return b;
}
function label(text, input) {
  const l = node('label', text);
  l.append(input);
  return l;
}
function safeName(n) {
  return n.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 96) || 'Composition';
}
function clockText(t) {
  return Math.max(0, t).toFixed(2) + ' s';
}
export function createWorkshop({
  host,
  selected,
  findAsset,
  getOutputSize,
  saveAsset,
  download,
  sample,
  notify,
}) {
  host.innerHTML = `
 <div class="ws-toolbar"><label class="ws-name">Composition<input data-w="name" maxlength="96" value="Untitled composition"></label>
 <div class="ws-buttons"><label class="ws-example"><select data-w="example" aria-label="Open an example composition"><option value="">Open example…</option><option value="gilded-current">Gilded Current · flame &amp; rings</option><option value="glass-observatory">Glass Observatory · field &amp; guide</option><option value="feedback-lantern">Feedback Lantern · pattern &amp; temporal filter</option><option value="afterimage-relay">Afterimage Relay · double deck &amp; shader</option><option value="copper-weave">Copper Weave · named shader texture</option><option value="beacon-bloom">Beacon Bloom · double deck &amp; sprite</option><option value="folded-lantern">Folded Lantern · 3D flame</option><option value="tidal-helix">Tidal Helix · XYZ expressions</option></select></label><button class="secondary" data-w="new">New</button><button class="secondary" data-w="undo">Undo</button><button class="secondary" data-w="redo">Redo</button><button class="secondary" data-w="load">Open artwork</button><button class="secondary" data-w="export">Export artwork</button></div></div>
 <div class="ws-desk"><section class="panel ws-monitor"><div class="panel-title"><h2>Composition preview</h2><span data-w="state" role="status"></span></div>
 <div class="ws-frame"><canvas data-w="canvas" width="640" height="360" aria-label="Animated composition draft"></canvas></div>
 <div class="ws-transport"><button class="secondary" data-w="play">Pause</button><button class="secondary" data-w="start" title="Return to start">↶</button><input type="range" data-w="scrub" aria-label="Composition playhead" min="0" max="12" step=".01" value="0"><output data-w="time"></output></div></section>
 <section class="panel ws-stack"><div class="panel-title"><h2>Layers</h2><span data-w="count"></span></div>
 <div class="ws-stack-scroll" data-w="layers"></div><div class="ws-insert"><label>Visual engine<select data-w="engine"></select></label><button class="secondary" data-w="add">Add layer</button></div>
 <div class="ws-stack-actions"><button class="secondary" data-w="save">Save to library</button><button class="primary" data-w="take">Take live</button></div></section></div>
 <section class="panel ws-inspector"><div class="ws-inspect-head"><div><small data-w="family"></small><h2 data-w="title"></h2></div>
 <div class="ws-tabs" aria-label="Layer controls"><button data-tab="engine">Engine</button><button data-tab="surface">Compositing</button><button data-tab="motion">Animation</button></div></div>
 <div data-w="engine-body" class="ws-body"></div><div data-w="surface-body" class="ws-body" hidden></div><div data-w="motion-body" class="ws-body" hidden></div></section>
 <div class="ws-footer"><a class="ws-manual" href="manual.html" target="_blank" rel="noopener">Artist manual ↗</a><button class="secondary" data-w="current">Edit live scene</button><button class="secondary" data-w="snapshot">Snapshot preview</button><button class="secondary" data-w="still">Render PNG</button><button class="secondary" data-w="cancel-still" hidden>Cancel still</button>
 <label>Still long edge<select data-w="size"><option value="1280">1280 px</option><option value="1920" selected>1920 px</option><option value="3840">3840 px</option></select></label></div>
 <div data-w="render-queue"></div><aside data-w="floating" class="ws-floating" hidden><header>Draft preview<button data-w="hide-float" class="icon-button" aria-label="Hide floating preview">×</button></header><canvas width="320" height="180"></canvas></aside>
 <input data-w="file" type="file" accept=".json,.prismart" hidden>`;
  const q = (k) => host.querySelector('[data-w="' + k + '"]'),
    canvas = q('canvas');
  const floating = q('floating'),
    small = floating.querySelector('canvas').getContext('2d');
  let dismissed = false,
    monitorVisible = true,
    exportsVisible = false;
  function syncFloat() {
    floating.hidden = !visible || monitorVisible || exportsVisible || dismissed || innerWidth < 850;
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === canvas) {
        monitorVisible = entry.isIntersecting;
        if (monitorVisible) dismissed = false;
      } else exportsVisible = entry.isIntersecting;
    }
    syncFloat();
  });
  observer.observe(canvas);
  observer.observe(q('render-queue'));
  q('hide-float').onclick = () => {
    dismissed = true;
    syncFloat();
  };
  const queue = mountRenderQueue(q('render-queue'), {
    prepare: prepareArtwork,
    makePlayer: createArtworkPlayer,
    getDraft() {
      if (!ready) throw new Error('Wait for a valid preview.');
      return { name: draft.name, model: prepared.model, ratio: getRatio() };
    },
  });
  const drafts = createAutosave(STORE, { overflow: snapshotStore });
  const tabs = [...host.querySelectorAll('[data-tab]')],
    previewCache = new Map();
  let draft = null,
    layerId = null,
    pane = 'engine',
    prepared = null,
    player = null,
    releaseEditor = null;
  let generation = 0,
    mountGeneration = 0,
    prepareTimer,
    persistTimer,
    playing = true,
    visible = false,
    time = 0,
    lastStamp = 0,
    raf = 0;
  let sleeping = false;
  let stillAbort = null,
    renderingStill = false;
  let ready = false,
    revision = 0,
    validRevision = -1,
    currentTarget = 'opacity',
    initPromise,
    editStamp = 0,
    editKey = '';
  const history = [],
    future = [];
  // Undo history and the open draft can still restore a clip, so keep it.
  const releaseClipReferences = addClipReferences(() => [draft && data(), history, future]);
  const active = () => draft?.model.layers.find((s) => s.id === layerId);
  const state = (text) => (q('state').textContent = text);
  function data() {
    return { name: draft.name, model: draft.model, origin: draft.origin };
  }
  function payload() {
    return { format: 'prism-artwork', version: 1, name: draft.name, model: draft.model };
  }
  function snapshot() {
    return JSON.stringify({ ...data(), layerId });
  }
  function remember(key = '') {
    const now = performance.now();
    if (!key || key !== editKey || now - editStamp > 500) {
      history.push(snapshot());
      while (
        history.length > 60 ||
        (history.length > 1 && history.reduce((n, v) => n + v.length, 0) > 16 * 1024 * 1024)
      )
        history.shift();
    }
    editKey = key;
    editStamp = now;
    future.length = 0;
  }
  function syncButtons() {
    const valid = ready && validRevision === revision;
    for (const key of ['save', 'take', 'snapshot', 'export']) q(key).disabled = !valid;
    q('still').disabled = !valid || renderingStill;
    q('undo').disabled = !history.length;
    q('redo').disabled = !future.length;
    q('current').disabled = !selected();
  }
  // Edits mark the draft unsaved; disposal and loading only write when this tab
  // has edits of its own, so a stale tab cannot replace a newer draft on exit.
  function persist(edited = true) {
    clearTimeout(persistTimer);
    if (!draft) return;
    if (edited) drafts.touch();
    const failed = () => state('Draft storage unavailable. Use Export artwork.');
    const finish = (result) => {
      if (result === 'failed') failed();
    };
    try {
      const result = drafts.save(JSON.stringify(data()));
      if (typeof result === 'string') finish(result);
      else result.then(finish, failed);
    } catch {
      failed();
    }
  }
  function change(fn, key = '', opts = {}) {
    remember(key);
    fn();
    revision++;
    ready = false;
    syncButtons();
    drafts.touch();
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persist, 280);
    schedule(opts.now ? 0 : 100);
  }
  function draw(t = time) {
    if (!player) return;
    player.renderAt(t, DEFAULTS, sample(t));
    if (!floating.hidden) small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
    const telemetry = player.telemetry?.(layerId);
    if (telemetry) canvas.dispatchEvent(new CustomEvent('prism-milk-meter', { detail: telemetry }));
  }
  function tick(stamp) {
    raf = 0;
    if (!visible) return;
    const dt = lastStamp ? Math.min(0.15, (stamp - lastStamp) / 1000) : 0;
    if (stamp - lastStamp >= 1000 / 24 || !lastStamp) {
      lastStamp = stamp;
      if (playing) {
        time += dt;
        if (time > draft.model.duration) {
          if (draft.model.loop) time %= draft.model.duration;
          else {
            time = draft.model.duration;
            playing = false;
            q('play').textContent = 'Play';
          }
        }
        try {
          draw();
        } catch (e) {
          state(e.message);
          playing = false;
          ready = false;
          q('play').textContent = 'Play';
          syncButtons();
        }
        updateClock();
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function updateClock() {
    q('scrub').value = time;
    q('time').textContent = clockText(time);
  }
  function seek(t) {
    time = Math.max(0, Math.min(draft.model.duration, t));
    playing = false;
    q('play').textContent = 'Play';
    try {
      draw();
    } catch (e) {
      state(e.message);
    }
    updateClock();
    if (pane === 'motion') syncKeyInputs();
  }
  function getRatio() {
    const [w, h] = getOutputSize();
    return ASPECTS[draft.model.aspect] || w / h;
  }
  function sizePreview() {
    const ratio = getRatio(),
      [w, h] = frameSize(640, ratio);
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    canvas.parentElement.style.aspectRatio = w + ' / ' + h;
    canvas.parentElement.style.maxHeight = Math.min(495, h + 90) + 'px';
    small.canvas.width = Math.round(w * 0.5);
    small.canvas.height = Math.round(h * 0.5);
    small.canvas.style.aspectRatio = w + ' / ' + h;
  }
  function schedule(delay = 0) {
    clearTimeout(prepareTimer);
    const token = ++generation;
    state('Updating preview…');
    prepareTimer = setTimeout(async () => {
      try {
        if (!visible) return;
        const next = await prepareArtwork(clone(draft.model), previewCache);
        if (token !== generation || !visible) return;
        sizePreview();
        if (player) player.update(next);
        else player = createArtworkPlayer(canvas, next);
        prepared = next;
        draw();
        validRevision = revision;
        ready = true;
        state('Preview ready');
      } catch (e) {
        if (token !== generation) return;
        ready = false;
        state(e.message);
      }
      syncButtons();
    }, delay);
  }
  function resetEditor() {
    mountGeneration++;
    if (typeof releaseEditor === 'function') releaseEditor();
    releaseEditor = null;
    q('engine-body').replaceChildren();
  }
  async function mount() {
    resetEditor();
    const tok = mountGeneration,
      layer = active();
    if (!layer) return;
    q('name').value = draft.name;
    q('title').textContent = layer.name;
    q('family').textContent = ENGINES[layer.engine].title;
    stack();
    q('scrub').max = draft.model.duration;
    updateClock();
    syncButtons();
    for (const b of tabs) {
      const select = b.dataset.tab === pane;
      b.setAttribute('aria-pressed', String(select));
      q(b.dataset.tab + '-body').hidden = !select;
    }
    try {
      const lab = await ENGINES[layer.engine].load();
      if (tok !== mountGeneration) return;
      if (pane === 'engine') {
        const incoming = (next) => {
          if (tok !== mountGeneration) return;
          change(() => {
            layer.settings = clone(next);
          }, 'engine-' + layer.id);
        };
        releaseEditor = lab.mountEditor(q('engine-body'), clone(layer.settings), incoming, {
          previewCanvas: canvas,
          clearHistory: () => {
            const cleared = player?.clearHistory(layer.id) ?? false;
            if (cleared && ready) draw();
            return cleared;
          },
        });
      } else if (pane === 'surface') surfaceForm();
      else motionForm(lab);
    } catch (e) {
      state(e.message);
    }
  }
  function stack() {
    q('count').textContent = draft.model.layers.length + ' / 12';
    const rows = draft.model.layers
      .slice()
      .reverse()
      .map((layer, visualIndex) => {
        const row = node('div', undefined, 'ws-layer');
        row.classList.toggle('is-current', layer.id === layerId);
        const visible = node('input');
        visible.type = 'checkbox';
        visible.checked = layer.enabled;
        visible.setAttribute('aria-label', 'Show ' + layer.name);
        visible.onchange = () => {
          change(() => {
            layer.enabled = visible.checked;
          });
        };
        const select = button(layer.name, () => {
          layerId = layer.id;
          mount();
        });
        select.className = 'ws-layer-name';
        select.title = 'Edit ' + layer.name;
        const actions = node('div', undefined, 'ws-layer-order'),
          index = draft.model.layers.length - visualIndex - 1;
        for (const [txt, step] of [
          ['↑', 1],
          ['↓', -1],
        ]) {
          const move = button(txt, () => {
            change(() => {
              const list = draft.model.layers;
              [list[index], list[index + step]] = [list[index + step], list[index]];
            });
            stack();
          });
          move.setAttribute('aria-label', 'Move ' + layer.name + (step === 1 ? ' up' : ' down'));
          move.disabled = index + step < 0 || index + step >= draft.model.layers.length;
          actions.append(move);
        }
        row.append(visible, select, actions);
        return row;
      });
    q('layers').replaceChildren(...rows);
  }
  function surfaceForm() {
    const l = active(),
      box = q('surface-body');
    box.replaceChildren();
    const fields = node('div', undefined, 'ws-fields');
    const name = node('input');
    name.maxLength = 96;
    name.value = l.name;
    name.onchange = () => {
      if (!name.value.trim()) {
        name.value = l.name;
        return;
      }
      change(() => {
        l.name = name.value.trim();
      });
      mount();
    };
    const blend = node('select');
    blend.append(...BLENDS.map((b) => new Option(b, b)));
    blend.value = l.blend;
    blend.onchange = () =>
      change(() => {
        l.blend = blend.value;
      });
    const aspect = node('select');
    aspect.append(
      ...Object.keys(ASPECTS).map((k) => new Option(k === 'output' ? 'Follow show output' : k, k)),
    );
    aspect.value = draft.model.aspect || 'output';
    aspect.onchange = () =>
      change(() => {
        draft.model.aspect = aspect.value;
        releaseEditor?.refreshAspect?.();
      });
    fields.append(
      label('Layer name', name),
      label('Blend mode', blend),
      label('Composition aspect', aspect),
    );
    for (const t of SURFACE_TARGETS) {
      const i = node('input');
      i.type = 'number';
      i.min = t.min;
      i.max = t.max;
      i.step = t.step;
      i.value = l[t.id];
      i.onchange = () => {
        if (!i.checkValidity() || !Number.isFinite(i.valueAsNumber)) {
          i.value = l[t.id];
          return;
        }
        change(() => {
          l[t.id] = i.valueAsNumber;
        });
      };
      fields.append(label(t.label, i));
    }
    const bg = node('input');
    bg.type = 'color';
    bg.value = draft.model.background;
    bg.oninput = () =>
      change(() => {
        draft.model.background = bg.value;
      }, 'background');
    fields.append(label('Canvas background', bg));
    const actions = node('div', undefined, 'ws-buttons');
    const dup = button('Duplicate layer', () => {
      const copy = clone(l);
      copy.id = 'layer-' + studioId();
      copy.name = (copy.name + ' copy').slice(0, 96);
      change(() => {
        draft.model.layers.splice(draft.model.layers.indexOf(l) + 1, 0, copy);
        layerId = copy.id;
      });
      mount();
    });
    dup.disabled = draft.model.layers.length >= 12;
    const remove = button('Remove layer', () => {
      change(() => {
        draft.model.layers.splice(draft.model.layers.indexOf(l), 1);
        layerId = draft.model.layers.at(-1).id;
      });
      mount();
    });
    remove.disabled = draft.model.layers.length === 1;
    const guideArea = node('div');
    actions.append(dup, remove);
    box.append(fields, guideArea, actions);
    releaseEditor = mountGuideEditor(
      guideArea,
      l.guide || defaultGuide(),
      (v, editKind) => change(() => {
        l.guide = v;
      }, editKind === 'trace' ? '' : 'guide-' + l.id),
      { getAspect: getRatio },
    );
  }
  let motionSync = null;
  function syncKeyInputs() {
    motionSync?.();
  }
  function motionForm(engine) {
    const l = active(),
      box = q('motion-body'),
      defs = targets(engine, l.settings);
    if (!defs.some((t) => t.id === currentTarget)) currentTarget = 'opacity';
    box.innerHTML = `<div class="ws-fields"><label>Animation target<select data-m="target"></select></label><label>Composition length (s)<input data-m="duration" type="number" min="1" max="600" step=".1"></label><label>Playback<select data-m="loop"><option value="true">Loop</option><option value="false">Hold last frame</option></select></label></div>
   <canvas data-m="graph" class="ws-curve" width="840" height="150" aria-label="Keyframe curve. Click to set time and value."></canvas>
   <div class="ws-fields"><label>Time (s)<input data-m="at" type="number" min="0" step=".01"></label><label>Value<input data-m="value" type="number"></label><label>Outgoing curve<select data-m="curve"><option value="linear">Linear</option><option value="smooth">Smooth</option><option value="hold">Hold</option><option value="bezier">Cubic Bézier</option></select></label>
   <label>Audio band<select data-m="band"><option value="none">Off</option><option value="bass">Bass</option><option value="mid">Mid</option><option value="treble">Treble</option><option value="level">Level</option></select></label><label>Audio depth (−1 to 1)<input data-m="amount" type="number" min="-1" max="1" step=".01"></label></div>
   <div class="ws-fields" data-m="handles" hidden></div><div class="ws-buttons"><button class="secondary" data-m="key">Set keyframe</button><button class="secondary" data-m="drop">Remove keyframe</button><button class="secondary" data-m="clear">Clear track</button></div><div class="ws-key-list" data-m="list"></div>`;
    const m = (k) => box.querySelector('[data-m="' + k + '"]');
    m('target').append(...defs.map((t) => new Option(t.label, t.id)));
    m('target').value = currentTarget;
    m('target').onchange = () => {
      currentTarget = m('target').value;
      motionForm(engine);
    };
    const def = defs.find((t) => t.id === currentTarget);
    const track = () => l.tracks.find((t) => t.target === currentTarget);
    const editTrack = (fn) => {
      change(() => {
        let tr = track();
        if (!tr) {
          tr = { target: currentTarget, keys: [], band: 'none', amount: 0 };
          l.tracks.push(tr);
        }
        fn(tr);
      });
      motionForm(engine);
    };
    const base = baseValue(l, def);
    function graph() {
      const g = m('graph'),
        ctx = g.getContext('2d');
      const tr = track() || { keys: [] },
        w = g.width,
        h = g.height;
      const Y = (v) => h - 8 - ((v - def.min) / (def.max - def.min)) * (h - 16);
      ctx.fillStyle = '#111915';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#334337';
      ctx.beginPath();
      for (let i = 1; i < 8; i++) {
        ctx.moveTo((w * i) / 8, 0);
        ctx.lineTo((w * i) / 8, h);
      }
      for (let i = 1; i < 4; i++) {
        ctx.moveTo(0, (i * h) / 4);
        ctx.lineTo(w, (i * h) / 4);
      }
      ctx.stroke();
      ctx.strokeStyle = '#dbb67b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const y = Y(valueAt(tr, (x / w) * draft.model.duration, base));
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = '#ecdbb2';
      for (const k of tr.keys) {
        ctx.beginPath();
        ctx.arc((k.t / draft.model.duration) * w, Y(k.v), 4, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.fillStyle = '#8fc4ab';
      ctx.fillRect((time / draft.model.duration) * w, 0, 2, h);
    }
    const handles = DEFAULT_HANDLES.map((n, i) => {
      const inp = node('input');
      Object.assign(inp, { type: 'number', min: 0, max: 1, step: 0.01, value: n });
      m('handles').append(
        label(['First handle X', 'First handle Y', 'Second handle X', 'Second handle Y'][i], inp),
      );
      return inp;
    });
    m('curve').onchange = () => (m('handles').hidden = m('curve').value !== 'bezier');
    const nearKey = (t) => track()?.keys.find((k) => Math.abs(k.t - t) < 0.005);
    motionSync = () => {
      m('at').value = time.toFixed(2);
      const key = nearKey(time);
      m('value').value = Number(valueAt(track() || { keys: [] }, time, base).toFixed(5));
      m('curve').value = key?.curve || 'linear';
      m('drop').disabled = !key;
      m('handles').hidden = key?.curve !== 'bezier';
      handles.forEach((inp, i) => (inp.value = (key?.handles || DEFAULT_HANDLES)[i]));
      graph();
    };
    m('duration').value = draft.model.duration;
    m('duration').onchange = () => {
      const d = m('duration').valueAsNumber;
      if (!Number.isFinite(d) || d < 1 || d > 600) {
        m('duration').value = draft.model.duration;
        return;
      }
      change(() => {
        const ratio = d / draft.model.duration;
        for (const ly of draft.model.layers)
          for (const tr of ly.tracks) for (const k of tr.keys) k.t = Math.min(d, k.t * ratio);
        draft.model.duration = d;
        time = Math.min(d, time);
      });
      mount();
    };
    m('at').max = draft.model.duration;
    m('at').onchange = () => {
      if (m('at').value !== '' && Number.isFinite(m('at').valueAsNumber)) seek(m('at').valueAsNumber);
    };
    m('loop').value = String(draft.model.loop);
    m('loop').onchange = () =>
      change(() => {
        draft.model.loop = m('loop').value === 'true';
      });
    Object.assign(m('value'), { min: def.min, max: def.max, step: 'any' });
    m('band').value = track()?.band || 'none';
    m('amount').value = track()?.amount || 0;
    m('band').onchange = () =>
      editTrack((tr) => {
        tr.band = m('band').value;
        if (!tr.amount && tr.band !== 'none') tr.amount = 0.1;
      });
    m('amount').onchange = () => {
      const n = m('amount').valueAsNumber;
      if (n >= -1 && n <= 1) editTrack((tr) => (tr.amount = n));
    };
    function setKey(t, v, curve) {
      if (
        !Number.isFinite(t) ||
        !Number.isFinite(v) ||
        v < def.min ||
        v > def.max ||
        t < 0 ||
        t > draft.model.duration
      )
        return notify('Enter a time and value within the displayed range.');
      const key = { t, v, curve };
      if (curve === 'bezier') {
        key.handles = handles.map((i) => i.valueAsNumber);
        if (key.handles.some((n) => !Number.isFinite(n) || n < 0 || n > 1))
          return notify('Bézier handle coordinates must be between zero and one.');
      }
      if ((track()?.keys.length ?? 0) >= 120 && !nearKey(t))
        return notify('A parameter supports 120 keyframes.');
      seek(t);
      editTrack((tr) => {
        const index = tr.keys.findIndex((k) => Math.abs(k.t - t) < 0.005);
        if (index >= 0) tr.keys[index] = key;
        else tr.keys.push(key);
        tr.keys.sort((a, b) => a.t - b.t);
      });
    }
    m('key').onclick = () => setKey(m('at').valueAsNumber, m('value').valueAsNumber, m('curve').value);
    m('drop').onclick = () =>
      editTrack((tr) => (tr.keys = tr.keys.filter((k) => Math.abs(k.t - time) >= 0.005)));
    m('clear').disabled = !track();
    m('clear').onclick = () => {
      change(() => {
        l.tracks = l.tracks.filter((t) => t.target !== currentTarget);
      });
      motionForm(engine);
    };
    m('graph').onclick = (e) => {
      const rect = m('graph').getBoundingClientRect();
      const t = Math.max(
        0,
        Math.min(
          draft.model.duration,
          Math.round(((e.clientX - rect.left) / rect.width) * draft.model.duration * 100) / 100,
        ),
      );
      const v =
        def.min +
        (def.max - def.min) *
          Math.min(1, Math.max(0, 1 - (((e.clientY - rect.top) / rect.height) * 150 - 8) / 134));
      setKey(t, Number(v.toFixed(5)), m('curve').value);
    };
    for (const k of track()?.keys || [])
      m('list').append(button(clockText(k.t) + ' · ' + Number(k.v.toFixed(3)), () => seek(k.t)));
    motionSync();
  }
  async function apply(next, selectedLayer, { stored = false } = {}) {
    draft = next;
    revision++;
    ready = false;
    layerId = draft.model.layers.some((l) => l.id === selectedLayer)
      ? selectedLayer
      : draft.model.layers.at(-1).id;
    time = 0;
    currentTarget = 'opacity';
    await mount();
    schedule(0);
    if (stored) drafts.settle(JSON.stringify(data()));
    else persist();
    if (visible && !raf) raf = requestAnimationFrame(tick);
  }
  async function init() {
    let d, raw;
    try {
      raw = drafts.load();
      if (raw) {
        const a = JSON.parse(raw);
        if (
          typeof a.name === 'string' &&
          a.model?.layers?.length &&
          a.model.layers.every((l) => Object.hasOwn(ENGINES, l.engine))
        )
          d = a;
      }
    } catch {}
    // An unreadable draft stays put until there are edits here; it then moves to recovery.
    if (raw && !d) drafts.reject();
    if (!d) {
      const model = newArt();
      model.layers.push(await newLayer('rings'));
      d = { name: 'Orbit study', model, origin: null };
    }
    if (d.origin && !findAsset(d.origin)) d.origin = null;
    await apply(d, undefined, { stored: true });
  }
  function restorePoint(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    const v = JSON.parse(from.pop());
    editKey = '';
    apply({ name: v.name, model: v.model, origin: v.origin }, v.layerId);
  }
  async function takeOrSave(live) {
    if (!ready || validRevision !== revision) return;
    try {
      const id = live && draft.origin ? draft.origin : 'user-' + studioId();
      const entry = {
        id,
        name: draft.name,
        kind: 'artwork',
        family: 'Composition',
        source: JSON.stringify(prepared.model),
        descriptor: prepared,
        description: 'Layered studio composition',
        colors: ['#508e84', '#adb891', '#d8a975'],
      };
      const thumb = document.createElement('canvas');
      thumb.width = 280;
      thumb.height = 145;
      const b = thumb.getContext('2d');
      const k = Math.min(280 / canvas.width, 145 / canvas.height);
      b.fillStyle = '#111';
      b.fillRect(0, 0, 280, 145);
      b.drawImage(
        canvas,
        (280 - k * canvas.width) / 2,
        (145 - k * canvas.height) / 2,
        k * canvas.width,
        k * canvas.height,
      );
      saveAsset(entry, { live, thumbnail: thumb.toDataURL('image/webp', 0.78) });
      draft.origin = id;
      persist();
      syncButtons();
      state(live ? 'Composition is live' : 'Saved a copy to the scene library');
    } catch (e) {
      state(e.message);
    }
  }
  async function exportStill() {
    if (!ready || renderingStill) return;
    const controller = new AbortController(),
      { signal } = controller,
      descriptor = prepared,
      at = time,
      name = safeName(draft.name);
    const out = document.createElement('canvas');
    [out.width, out.height] = frameSize(+q('size').value, getRatio());
    stillAbort = controller;
    renderingStill = true;
    q('cancel-still').hidden = false;
    syncButtons();
    let renderer;
    try {
      renderer = createArtworkPlayer(out, descriptor, { offline: true });
      const history = descriptor.model.layers.some(
        (l) => l.enabled && (['reaction', 'milk', 'shader', 'library', 'kinetics'].includes(l.engine) ||
          (l.engine === 'media' && l.settings.source === 'video' && l.settings.effect !== 'none')),
      );
      if (history) {
        for (let i = 0; i / 24 < at; i++) {
          signal.throwIfAborted();
          await renderer.renderOfflineAt(i / 24, DEFAULTS, sample(i / 24), { signal });
          if (i % 4 === 0) {
            state('Preparing still · ' + Math.round((100 * i) / (24 * at)) + '%');
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      }
      signal.throwIfAborted();
      await renderer.renderOfflineAt(at, DEFAULTS, sample(at), { signal });
      const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG export failed.');
      signal.throwIfAborted();
      download(blob, name + '.png');
      state('Still exported');
    } catch (e) {
      state(e.message);
    } finally {
      renderer?.dispose();
      out.width = 1;
      stillAbort = null;
      renderingStill = false;
      q('cancel-still').hidden = true;
      syncButtons();
    }
  }
  q('cancel-still').onclick = () => {
    stillAbort?.abort(new Error('Still cancelled.'));
  };
  q('snapshot').onclick = () => {
    const n = safeName(draft.name);
    canvas.toBlob((blob) => {
      if (blob) download(blob, n + ' - preview.png');
    }, 'image/png');
  };
  q('engine').append(...Object.entries(ENGINES).map(([id, v]) => new Option(v.title, id)));
  q('name').onchange = () => {
    const n = q('name').value.trim();
    if (!n) {
      q('name').value = draft.name;
      return;
    }
    change(() => (draft.name = n));
  };
  tabs.forEach(
    (b) =>
      (b.onclick = () => {
        pane = b.dataset.tab;
        motionSync = null;
        mount();
      }),
  );
  q('add').onclick = async () => {
    try {
      if (draft.model.layers.length >= 12) throw new Error('A composition holds twelve layers.');
      const current = draft,
        l = await newLayer(q('engine').value);
      if (current !== draft || draft.model.layers.length >= 12) return;
      l.blend = draft.model.layers.length ? 'screen' : 'normal';
      change(() => {
        draft.model.layers.push(l);
        layerId = l.id;
      });
      pane = 'engine';
      await mount();
    } catch (e) {
      state(e.message);
    }
  };
  q('new').onclick = async () => {
    try {
      const model = newArt();
      model.layers.push(await newLayer(q('engine').value));
      remember();
      pane = 'engine';
      await apply({ name: 'Untitled composition', origin: null, model });
    } catch (e) {
      state(e.message);
    }
  };
  q('undo').onclick = () => restorePoint(history, future);
  q('redo').onclick = () => restorePoint(future, history);
  q('current').onclick = async () => {
    const scene = selected();
    if (!scene) return;
    try {
      const model = await sceneToArtwork(scene);
      remember();
      pane = 'engine';
      await apply({
        name: scene.name.slice(0, 96),
        origin: scene.kind === 'artwork' && !scene.factory ? scene.id : null,
        model,
      });
    } catch (e) {
      state(e.message);
    }
  };
  q('play').onclick = () => {
    playing = !playing;
    if (playing && time >= draft.model.duration) time = 0;
    q('play').textContent = playing ? 'Pause' : 'Play';
  };
  q('start').onclick = () => seek(0);
  q('scrub').oninput = () => seek(q('scrub').valueAsNumber);
  q('save').onclick = () => takeOrSave(false);
  q('take').onclick = () => takeOrSave(true);
  q('export').onclick = () =>
    download(
      new Blob([JSON.stringify(payload(), null, 2)], { type: 'application/json' }),
      safeName(draft.name) + '.prismart.json',
    );
  q('still').onclick = exportStill;
  q('load').onclick = () => q('file').click();
  async function openRelinkDraft(doc, current = () => true) {
    validateArtworkDocument(doc);
    const { model } = await prepareArtwork(doc.model, previewCache, { prepareResources: false });
    const { namedTextureRefs } = await import('./milk-textures.js');
    const layer = model.layers.find((item) => {
      if (item.engine !== 'milk') return false;
      const present = new Set((item.settings.shaderTextures || []).map((t) => t.name.toLowerCase()));
      return item.settings.decks.some((deck) =>
        namedTextureRefs(deck.source).some((texture) => !present.has(texture.name.toLowerCase())),
      );
    });
    if (!layer) throw Error('The artwork has no unresolved shader image to relink.');
    if (!current()) return false;
    remember();
    pane = 'engine';
    await apply({ name: doc.name, origin: null, model }, layer.id);
    return true;
  }
  async function openDocument(doc) {
    validateArtworkDocument(doc);
    let verified;
    try {
      verified = await prepareArtwork(doc.model, previewCache);
      const probe = document.createElement('canvas');
      probe.width = 80;
      probe.height = 45;
      const check = createArtworkPlayer(probe, verified);
      try {
        check.renderAt(0, DEFAULTS, sample(0));
      } finally {
        check.dispose();
      }
    } catch (e) {
      if (e.code !== 'PRISM_MISSING_MILK_TEXTURES') throw e;
      await openRelinkDraft(doc);
      return;
    }
    remember();
    pane = 'engine';
    await apply({ name: doc.name, origin: null, model: verified.model }, verified.model.layers[0].id);
  }
  q('example').onchange = async () => {
    const id = q('example').value;
    if (!id) return;
    q('example').value = '';
    try {
      const flame = {
        'folded-lantern': ['Folded Lantern', 'folded-lantern.flame'],
        'tidal-helix': ['Tidal Helix', 'tidal-helix.prism.flame'],
      }[id];
      const res = await fetch('examples/' + (flame ? flame[1] : id + '.prismart.json'));
      if (!res.ok) throw new Error('Example could not be opened.');
      if (flame) {
        const name = flame[0];
        const model = await sceneToArtwork({ kind: 'flame', name, source: await res.text() });
        await openDocument({ format: 'prism-artwork', version: 1, name, model });
      } else await openDocument(await res.json());
    } catch (e) {
      state(e.message);
    }
  };
  q('file').onchange = async () => {
    const f = q('file').files[0];
    q('file').value = '';
    if (!f) return;
    try {
      if (f.size > MAX_SHOW * 2) throw new Error('Artwork document exceeds 16 MiB.');
      await openDocument(JSON.parse(await f.text()));
    } catch (e) {
      state(e.message);
    }
  };
  return {
    async relinkDocument(doc, current) {
      await (initPromise ||= init());
      return openRelinkDraft(doc, current);
    },
    async openFactory(scene) {
      await (initPromise ||= init());
      remember();
      pane = 'engine';
      await apply(
        { name: scene.name, origin: null, model: structuredClone(scene.descriptor.model) },
        scene.descriptor.model.layers[0].id,
      );
    },
    async visit() {
      visible = true;
      lastStamp = 0;
      try {
        await (initPromise ||= init());
        if (sleeping && visible) {
          sleeping = false;
          if (prepared && validRevision === revision) {
            sizePreview();
            player = createArtworkPlayer(canvas, prepared);
            draw();
            ready = true;
            state('Preview ready');
          }
          await mount();
        }
        if (visible && !ready) schedule(0);
        syncButtons();
        if (visible && !raf) raf = requestAnimationFrame(tick);
      } catch (e) {
        initPromise = null;
        state(e.message);
      }
    },
    leave() {
      if (!visible) return;
      visible = false;
      sleeping = true;
      state('Preview suspended');
      floating.hidden = true;
      cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(prepareTimer);
      generation++;
      resetEditor();
      player?.dispose();
      player = null;
      ready = false;
      syncButtons();
    },
    refresh: syncButtons,
    resize() {
      if (draft) schedule(0);
    },
    reconcile(assets) {
      if (draft?.origin && !assets.some((a) => a.id === draft.origin)) {
        draft.origin = null;
        persist();
      }
    },
    dispose() {
      visible = false;
      stillAbort?.abort(new Error('Still cancelled.'));
      observer.disconnect();
      queue.dispose();
      generation++;
      cancelAnimationFrame(raf);
      clearTimeout(prepareTimer);
      persist(false);
      resetEditor();
      player?.dispose();
      releaseClipReferences();
    },
  };
}
