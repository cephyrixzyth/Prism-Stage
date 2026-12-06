import { studioId } from './studio-id.js';
import { DEFAULTS, imported } from './project.js';
import { makeDeck } from './deck.js';

export function createEditor({ selected, take, download }) {
  const el = (id) => document.getElementById('edit-' + id);
  const [kind, name, text, status, preview, takeButton, canvas] = [
    'kind',
    'name',
    'text',
    'status',
    'preview',
    'take',
    'canvas',
  ].map(el);
  let validated = null,
    sourceId = null,
    revision = 0,
    initialized = false;
  function clearPreview(message) {
    revision++;
    validated = null;
    takeButton.disabled = true;
    preview.disabled = false;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#080c09';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    status.textContent = message;
  }
  async function template() {
    clearPreview('Loading example…');
    sourceId = null;
    const token = revision;
    const flame = kind.value === 'flame';
    try {
      const response = await fetch(
        flame ? 'examples/ember-arc.flame' : 'examples/chromatic-relay.milk',
      );
      if (!response.ok) throw new Error('The example file could not be loaded.');
      const source = await response.text();
      if (revision !== token) return;
      name.value = flame ? 'Ember Arc' : 'Chromatic Relay';
      text.value = source;
      status.textContent = 'Edit the example, then render a preview.';
    } catch (e) {
      if (revision === token) status.textContent = e.message;
    }
  }
  function selectedState() {
    el('current').disabled = !['milk','flame'].includes(selected()?.kind);
  }
  function loadCurrent() {
    const s = selected();
    if (!['milk','flame'].includes(s?.kind)) return;
    name.value = s.name;
    kind.value = s.kind;
    text.value = s.source;
    sourceId = s.id;
    clearPreview('Editing ' + s.name + '. Taking it live will update this library preset.');
    initialized = true;
  }
  async function render() {
    clearPreview('Rendering preview…');
    preview.disabled = true;
    const token = revision;
    try {
      const scene = await imported({
        id: sourceId || 'user-' + studioId(),
        kind: kind.value,
        name: name.value.trim(),
        source: text.value,
      });
      if (token !== revision) return;
      const deck = makeDeck(scene, [canvas.width, canvas.height], DEFAULTS);
      try {
        const waveform = new Uint8Array(1024);
        for (let k = 0; k < waveform.length; k++)
          waveform[k] = Math.round(128 + 25 * Math.sin(k * 0.11) + 26 * Math.sin(k * 0.035));
        for (let i = 0; i < 16; i++)
          deck.render(i / 30, { bass: 0.35, mid: 0.18, treble: 0.12, level: 0.25, waveform });
        canvas.getContext('2d').drawImage(deck.canvas, 0, 0);
      } finally {
        deck.dispose();
      }
      validated = scene;
      takeButton.disabled = false;
      status.textContent = scene.descriptor.warnings?.length
        ? scene.descriptor.warnings.join(' ')
        : 'Preview ready. Take live adds this version to your show.';
    } catch (e) {
      if (revision === token) status.textContent = e.message;
    } finally {
      if (revision === token) preview.disabled = false;
    }
  }
  takeButton.onclick = () => {
    if (!validated) return;
    try {
      take(validated);
      sourceId = validated.id;
      status.textContent = validated.name + ' is live.';
    } catch (e) {
      status.textContent = e.message;
    }
  };
  preview.onclick = render;
  el('template').onclick = template;
  el('current').onclick = loadCurrent;
  for (const input of [name, text, kind])
    input.addEventListener('input', () => {
      clearPreview('Source changed. Render a new preview.');
    });
  el('download').onclick = () =>
    download(
      new Blob([text.value], { type: 'text/plain' }),
      (name.value
        .trim()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .slice(0, 128) || 'Preset') +
        '.' +
        kind.value,
    );
  return {
    visit() {
      selectedState();
      if (!initialized) {
        initialized = true;
        template();
      }
    },
    refresh: selectedState,
    reset() {
      initialized = false;
      sourceId = null;
      clearPreview('Load a preset to edit.');
    },
  };
}
