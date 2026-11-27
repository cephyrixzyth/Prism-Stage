// Stage controls for scene marks: rating, colour, never-auto-pick, hotkey,
// playlists, a library filter, gallery badges and the variations grid.
import { COLORS, matchesFilter, mutateControls } from './scene-marks.js';
import { eventCode, keyConflict, keyLabel } from './settings.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const typing = (t) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t.tagName === 'TEXTAREA' ||
    t.tagName === 'SELECT' ||
    (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)));

export function mountSceneMarks({
  marks,
  settings,
  host,
  filterHost,
  currentScene,
  currentControls,
  takeScene,
  renderVariant,
  takeVariant,
  addVariantCue,
  refreshGallery,
  notify,
}) {
  const bar = el('div', 'sm-bar');
  bar.setAttribute('aria-label', 'Scene marks');
  const stars = el('div', 'sm-stars');
  stars.setAttribute('role', 'radiogroup');
  stars.setAttribute('aria-label', 'Rating');
  const starButtons = [1, 2, 3, 4, 5].map((n) => {
    const b = el('button', 'sm-star', '★');
    b.type = 'button';
    b.title = n + (n === 1 ? ' star' : ' stars');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', b.title);
    b.onclick = () => {
      const id = currentScene();
      marks.set(id, { rating: marks.get(id).rating === n ? undefined : n });
    };
    stars.append(b);
    return b;
  });
  const color = el('select', 'sm-color');
  color.setAttribute('aria-label', 'Colour label');
  for (const [v, l] of COLORS) color.append(new Option(l, v));
  color.onchange = () => marks.set(currentScene(), { color: color.value || undefined });
  const skip = el('button', 'secondary sm-skip', 'Never auto-pick');
  skip.type = 'button';
  skip.title = 'Autopilot and random picks skip this scene';
  skip.onclick = () => {
    const id = currentScene();
    marks.set(id, { skip: !marks.get(id).skip || undefined });
  };
  const hotkey = el('button', 'secondary sm-hotkey');
  hotkey.type = 'button';
  let capturing = false;
  hotkey.onclick = () => {
    capturing = !capturing;
    syncBar();
  };
  const playlist = el('select', 'sm-playlist');
  playlist.setAttribute('aria-label', 'Playlist');
  const toggleList = el('button', 'secondary sm-list-toggle');
  toggleList.type = 'button';
  const variations = el('button', 'secondary sm-variations', 'Variations');
  variations.type = 'button';
  variations.title = 'Eight variations of this scene with different live controls';
  bar.append(stars, color, skip, hotkey, playlist, toggleList, variations);
  host.append(bar);

  playlist.onchange = () => {
    if (playlist.value === '__new') {
      const name = prompt('Playlist name');
      playlist.value = marks.active;
      if (!name) return;
      try {
        marks.createPlaylist(name);
      } catch (e) {
        notify(e.message);
      }
      return;
    }
    if (playlist.value === '__delete') {
      const name = marks.active;
      playlist.value = name;
      if (name && confirm('Delete playlist "' + name + '"? Scenes stay in the library.')) marks.deletePlaylist(name);
      return;
    }
    marks.setActive(playlist.value);
  };
  toggleList.onclick = () => {
    if (!marks.active) return notify('Choose or create a playlist first.');
    const added = marks.toggleInPlaylist(marks.active, currentScene());
    notify((added ? 'Added to ' : 'Removed from ') + marks.active + '.');
  };

  // Library filter beside the engine filter.
  const filter = el('select', 'sm-filter');
  filter.id = 'scene-marks-filter';
  filter.setAttribute('aria-label', 'Filter by rating, label or playlist');
  filterHost?.after(filter);
  function fillFilter() {
    const old = filter.value;
    filter.replaceChildren(
      new Option('All marks', ''),
      new Option('★★★ and up', 'rated'),
      new Option('★★★★★ only', 'top'),
      new Option('Never auto-pick', 'skip'),
    );
    for (const [c, l] of COLORS) if (c) filter.append(new Option(l + ' label', 'color:' + c));
    for (const name of marks.playlists()) filter.append(new Option('Playlist: ' + name, 'playlist:' + name));
    filter.value = [...filter.options].some((o) => o.value === old) ? old : '';
  }
  filter.onchange = () => refreshGallery();

  function syncBar() {
    const id = currentScene();
    const m = marks.get(id);
    starButtons.forEach((b, i) => {
      b.classList.toggle('on', (m.rating || 0) > i);
      b.setAttribute('aria-checked', String(m.rating === i + 1));
    });
    color.value = m.color || '';
    bar.dataset.color = m.color || '';
    skip.setAttribute('aria-pressed', String(!!m.skip));
    hotkey.textContent = capturing ? 'Press a key…' : m.hotkey ? 'Key ' + keyLabel(m.hotkey) : 'Set hotkey';
    hotkey.title = 'A key that takes this scene live. Backspace clears it.';
    hotkey.setAttribute('aria-pressed', String(capturing));
    playlist.replaceChildren(new Option('No playlist', ''));
    for (const name of marks.playlists()) playlist.append(new Option(name + ' (' + marks.playlist(name).length + ')', name));
    playlist.append(new Option('New playlist…', '__new'));
    if (marks.active) playlist.append(new Option('Delete this playlist', '__delete'));
    playlist.value = marks.active;
    const inList = marks.active && marks.playlist(marks.active).includes(id);
    toggleList.textContent = inList ? '− Playlist' : '+ Playlist';
    toggleList.disabled = !marks.active;
    toggleList.title = marks.active ? (inList ? 'Remove from ' : 'Add to ') + marks.active : 'Choose a playlist';
    fillFilter();
  }

  function decorate(gallery) {
    for (const card of gallery.querySelectorAll('.scene-card')) {
      const m = marks.get(card.dataset.scene);
      card.dataset.color = m.color || '';
      card.classList.toggle('sm-skipped', !!m.skip);
      let badge = card.querySelector('.sm-badge');
      const text = (m.rating ? '★'.repeat(m.rating) : '') + (m.hotkey ? ' ' + keyLabel(m.hotkey) : '');
      if (!text.trim()) {
        badge?.remove();
        continue;
      }
      if (!badge) {
        badge = el('span', 'sm-badge');
        card.querySelector('.art')?.append(badge);
      }
      badge.textContent = text.trim();
    }
  }

  window.addEventListener('keydown', (e) => {
    if (capturing) {
      if (e.code === 'Escape') {
        capturing = false;
        return syncBar();
      }
      if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = currentScene();
      if (e.code === 'Backspace' || e.code === 'Delete') {
        marks.set(id, { hotkey: undefined });
        capturing = false;
        return syncBar();
      }
      const code = eventCode(e);
      const clash = keyConflict(settings.values(), '', code);
      const other = marks.sceneForKey(code);
      if (clash) notify(keyLabel(code) + ' is already the shortcut for ' + clash + '.');
      else if (other && other !== id) notify(keyLabel(code) + ' already takes another scene.');
      else {
        marks.set(id, { hotkey: code });
        notify(keyLabel(code) + ' now takes this scene live.');
      }
      capturing = false;
      return syncBar();
    }
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (!settings.get('keys.enabled')) return;
    const id = marks.sceneForKey(eventCode(e));
    if (!id) return;
    e.preventDefault();
    try {
      takeScene(id);
    } catch (err) {
      notify(err.message);
    }
  }, true);

  // Variations grid: eight static renders of the current scene with nearby controls.
  const dialog = el('dialog', 'sm-dialog');
  const head = el('div', 'sm-dialog-head');
  const title = el('strong', '', 'Variations');
  const again = el('button', 'secondary', 'Shuffle again');
  const close = el('button', 'secondary', 'Close');
  again.type = close.type = 'button';
  head.append(title, again, close);
  const grid = el('div', 'sm-grid');
  const hint = el('p', 'sm-hint', 'Click a variation to take it live. Shift-click adds it to the cue list.');
  dialog.append(head, grid, hint);
  document.body.append(dialog);
  close.onclick = () => dialog.close();
  async function fillVariations() {
    grid.replaceChildren();
    const set = mutateControls(currentControls());
    for (const controls of set) {
      const b = el('button', 'sm-variant');
      b.type = 'button';
      const c = el('canvas');
      c.width = 320;
      c.height = 180;
      b.append(c);
      b.title = 'Intensity ' + Math.round(controls.intensity * 100) + '% · Scale ' + Math.round(controls.scale * 100) +
        '% · Motion ' + Math.round(controls.motion * 100) + '% · Hue ' + Math.round(controls.hue * 360) + '°';
      b.onclick = (e) => {
        try {
          if (e.shiftKey) {
            addVariantCue(controls);
            notify('Variation added to the cue list.');
          } else {
            takeVariant(controls);
            dialog.close();
          }
        } catch (err) {
          notify(err.message);
        }
      };
      grid.append(b);
    }
    // Render one at a time so only one extra graphics context exists at once.
    const buttons = [...grid.children];
    for (let i = 0; i < set.length; i++) {
      if (!dialog.open) return;
      try {
        renderVariant(set[i], buttons[i].firstChild);
      } catch (err) {
        buttons[i].textContent = 'Preview unavailable';
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  again.onclick = fillVariations;
  variations.onclick = () => {
    title.textContent = 'Variations';
    dialog.showModal();
    fillVariations();
  };

  marks.subscribe(() => {
    syncBar();
    refreshGallery();
  });
  syncBar();
  return {
    sync: syncBar,
    decorate,
    accepts: (scene) => matchesFilter(scene, marks, filter.value),
  };
}
