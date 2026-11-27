// Per-cue timing panel: fade time and curve, transition, advance mode,
// pre-wait and operator notes. Folded away under a gear button on each row.
import { icon } from './icons.js';
import { ADVANCE, CURVES, TRANSITIONS } from './cue-timing.js';

let ids = 0;
function field(labelText, control) {
  const label = document.createElement('label');
  label.className = 'cue-opt';
  const span = document.createElement('span');
  span.textContent = labelText;
  label.append(span, control);
  return label;
}
function select(options, value) {
  const s = document.createElement('select');
  for (const [v, l] of options) s.append(new Option(l, v));
  s.value = value;
  return s;
}

export function cueOptionsEditor(cue, index, { showFade, onChange }) {
  const panelId = 'cue-opts-' + ++ids;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-button cue-opts-toggle';
  button.innerHTML = icon('gear');
  button.title = 'Cue ' + (index + 1) + ' timing, transition and notes';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', panelId);
  const panel = document.createElement('div');
  panel.className = 'cue-opts';
  panel.id = panelId;
  panel.hidden = true;
  const custom = cue.fade !== undefined || cue.curve || cue.transition || cue.advance || cue.preWait || cue.notes;
  button.classList.toggle('set', !!custom);
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  };

  const fade = document.createElement('input');
  fade.type = 'number';
  fade.min = 0;
  fade.max = 60;
  fade.step = 0.1;
  fade.placeholder = 'Show';
  fade.title = 'Empty uses the show crossfade (' + showFade() + ' s)';
  fade.value = cue.fade ?? '';
  fade.onchange = () => {
    const n = fade.value === '' ? undefined : Number(fade.value);
    if (n === undefined) delete cue.fade;
    else if (Number.isFinite(n) && n >= 0 && n <= 60) cue.fade = Math.round(n * 100) / 100;
    else fade.value = cue.fade ?? '';
    done();
  };
  const curve = select(CURVES, cue.curve || 'linear');
  const transition = select(TRANSITIONS, cue.transition || 'fade');
  const advance = select(ADVANCE, cue.advance || 'timer');
  const pre = document.createElement('input');
  pre.type = 'number';
  pre.min = 0;
  pre.max = 600;
  pre.step = 0.1;
  pre.value = cue.preWait || 0;
  const notes = document.createElement('textarea');
  notes.rows = 2;
  notes.maxLength = 500;
  notes.placeholder = 'Operator notes shown while this cue runs';
  notes.value = cue.notes || '';
  const pick = (el, key, def) => {
    el.onchange = () => {
      if (el.value === def) delete cue[key];
      else cue[key] = el.value;
      done();
    };
  };
  pick(curve, 'curve', 'linear');
  pick(transition, 'transition', 'fade');
  pick(advance, 'advance', 'timer');
  pre.onchange = () => {
    const n = Number(pre.value);
    if (Number.isFinite(n) && n > 0 && n <= 600) cue.preWait = Math.round(n * 100) / 100;
    else {
      delete cue.preWait;
      pre.value = 0;
    }
    done();
  };
  notes.onchange = () => {
    const t = notes.value.trim();
    if (t) cue.notes = t;
    else delete cue.notes;
    done();
  };
  function done() {
    const set = cue.fade !== undefined || cue.curve || cue.transition || cue.advance || cue.preWait || cue.notes;
    button.classList.toggle('set', !!set);
    onChange();
  }
  const n = (el, unit) => {
    const wrap = document.createElement('span');
    wrap.className = 'cue-opt-unit';
    wrap.append(el, ' ' + unit);
    return wrap;
  };
  panel.append(
    field('Fade time', n(fade, 's')),
    field('Fade curve', curve),
    field('Transition', transition),
    field('Moves on', advance),
    field('Pre-wait', n(pre, 's')),
    field('Notes', notes),
  );
  return { button, panel };
}
