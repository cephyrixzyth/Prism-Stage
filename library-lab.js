import { PRESETS, createSynth } from './synth.js';
import { DISTANCE_PRESET, createDistancePlayer } from './distance-field.js';
const catalog = [...PRESETS, DISTANCE_PRESET];
export const libraryLab = {
  id: 'library',
  title: 'Scene library',
  defaults: () => ({ preset: PRESETS[0].id }),
  validate(s) {
    if (!catalog.some((p) => p.id === s?.preset)) throw new Error('Unknown built-in look.');
    return { preset: s.preset };
  },
  mountEditor(host, s, edit) {
    const label = document.createElement('label');
    label.textContent = 'Built-in scene';
    const sel = document.createElement('select');
    sel.append(...catalog.map((p) => new Option(p.name + ' · ' + p.family, p.id)));
    sel.value = s.preset;
    sel.onchange = () => edit({ preset: sel.value });
    label.append(sel);
    host.replaceChildren(label);
  },
  createPlayer(canvas, s) {
    if (s.preset === DISTANCE_PRESET.id) return createDistancePlayer(canvas);
    const p = createSynth(canvas);
    return {
      render(t, c, a) {
        p.render(s.preset, t, c, a);
      },
      dispose() {
        p.dispose?.();
      },
    };
  },
};
