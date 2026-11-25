import { BANKS, PRESETS, SECTIONS, findPreset, loadPresetScene } from './preset-catalog.js';
import { PALETTES, MOTIONS, bankSize } from './preset-recipe.js';
import { createArtworkPlayer, ENGINES } from './artwork.js';
import { DEFAULTS } from './project.js';

const PAGE_SIZE = 24;
const favoritesKey = 'prism-stage.favorite-presets.v1';
const format = (n) => n.toLocaleString('en-US');
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
export function mountPresetBrowser(host, { sample, take, addCue, edit, download, notify }) {
  host.innerHTML = `<div class="pb-searchbar" data-b="filters"><label class="pb-search">Search presets<input type="search" data-b="search" placeholder="Try a look, collection, or technique"></label>
 <button class="pb-compact secondary" data-b="refine" aria-expanded="false">Filters</button><label>Discipline<select data-b="section"><option value="">All disciplines</option></select></label>
 <label>Collection<select data-b="bank"></select></label>
 <label>Palette<select data-b="palette"><option value="">All palettes</option></select></label>
 <label>Motion<select data-b="motion"><option value="">All motion</option></select></label></div>
 <div class="pb-workbench"><section class="pb-results"><header class="pb-controls"><strong data-b="count" aria-live="polite"></strong>
 <button class="secondary" data-b="favorites" aria-pressed="false">☆ Favorites</button><button class="secondary" data-b="random">Surprise me</button><a class="pb-download-all" href="factory-presets-v1.zip" download>Download all</a>
 </header><div class="pb-grid" data-b="grid"></div><p data-b="empty" hidden>No matching presets. <button class="secondary" data-b="clear">Reset filters</button></p>
 <nav aria-label="Preset results pages" class="pb-pages"><button class="secondary" data-b="prev">← Previous</button><span data-b="page"></span><button class="secondary" data-b="next">Next →</button></nav></section>
 <aside class="pb-monitor panel" data-b="monitor"><div class="pb-preview-head"><span>Audition monitor</span><button class="pb-compact secondary" data-b="expand" aria-expanded="false">Show preview</button><button class="pb-transport" data-b="play" aria-label="Pause audition">Pause</button></div>
 <canvas data-b="canvas" width="480" height="270" aria-label="Animated preset audition"></canvas><div class="pb-detail"><div class="pb-family" data-b="family"></div><h2 data-b="title">Choose a preset</h2><p data-b="description"></p>
 <div class="pb-swatches" data-b="swatches"></div><div class="pb-actions"><button class="primary" data-b="take">Take live</button><button class="secondary" data-b="cue">Add to cues</button><button class="secondary" data-b="edit">Edit in workshop</button><button class="secondary" data-b="star" aria-pressed="false">☆ Favorite</button></div>
 <button class="pb-file-action" data-b="save">Download artwork</button><p class="pb-status" role="status" data-b="status"></p></div></aside></div>`;
  const q = (name) => host.querySelector('[data-b="' + name + '"]');
  const phone = matchMedia('(max-width:760px)');
  const monitor = q('monitor');
  function expandPreview(open) {
    monitor.classList.toggle('pb-expanded', open);
    q('expand').setAttribute('aria-expanded', String(open));
    q('expand').textContent = open ? 'Hide preview' : 'Show preview';
    run();
  }
  q('refine').onclick = () => {
    const visible = q('filters').classList.toggle('pb-revealed');
    q('refine').setAttribute('aria-expanded', String(visible));
  };
  q('expand').onclick = () => expandPreview(!monitor.classList.contains('pb-expanded'));
  phone.addEventListener('change', run);
  const canvas = q('canvas'),
    byBank = new Map(BANKS.map((b) => [b.slug, b]));
  let starred = new Set(),
    favoritesOnly = false,
    shown = [],
    page = 0,
    selected = null,
    scene = null,
    player = null,
    visible = false,
    playing = true,
    token = 0,
    raf = 0,
    last = 0,
    clock = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(favoritesKey) || '[]');
    if (Array.isArray(saved)) starred = new Set(saved.filter(findPreset));
  } catch {}
  function options(select, items) {
    for (const [name, id] of items) select.add(new Option(name, id));
  }
  options(
    q('section'),
    SECTIONS.map((v) => [v.name, v.id]),
  );
  options(
    q('palette'),
    PALETTES.map((v) => [v.name, v.id]),
  );
  options(
    q('motion'),
    MOTIONS.map((v) => [v.name, v.name]),
  );
  function bankOptions() {
    const group = q('section').value,
      old = q('bank').value;
    q('bank').replaceChildren(new Option('All collections', ''));
    options(
      q('bank'),
      BANKS.filter((b) => !group || b.section === group).map((b) => [b.title, b.slug]),
    );
    if ([...q('bank').options].some((o) => o.value === old)) q('bank').value = old;
  }
  function status(s) {
    q('status').textContent = s;
  }
  function buttons() {
    for (const k of ['take', 'cue', 'edit', 'save']) q(k).disabled = !scene;
    q('star').disabled = !selected;
    q('play').disabled = !player;
    const liked = starred.has(selected?.id);
    q('star').textContent = liked ? '★ Favorited' : '☆ Favorite';
    q('star').setAttribute('aria-pressed', String(liked));
  }
  function paintThumb(box, p) {
    const col = p.index % 8,
      row = Math.floor(p.index / 8),
      rows = Math.ceil(bankSize(byBank.get(p.bank)) / 8);
    box.style.backgroundImage = 'url("preset-thumbs/' + p.bank + '.webp")';
    box.style.backgroundSize = '800% ' + rows * 100 + '%';
    box.style.backgroundPosition = (col / 7) * 100 + '% ' + (row / Math.max(1, rows - 1)) * 100 + '%';
  }
  function cards() {
    const max = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
    page = Math.max(0, Math.min(page, max - 1));
    q('empty').hidden = !!shown.length;
    q('count').textContent =
      format(shown.length) +
      (favoritesOnly ? ' favorite' : ' preset') +
      (shown.length === 1 ? '' : 's');
    q('page').textContent = 'Page ' + (page + 1) + ' of ' + max;
    q('prev').disabled = !page;
    q('next').disabled = page + 1 >= max;
    q('random').disabled = !shown.length;
    const fragment = new DocumentFragment();
    for (const p of shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
      const b = el('button', null, 'pb-card');
      b.type = 'button';
      b.dataset.preset = p.id;
      b.title = 'Audition ' + p.name;
      b.setAttribute('aria-pressed', String(p.id === selected?.id));
      const image = el('span', null, 'pb-image');
      paintThumb(image, p);
      if (starred.has(p.id)) {
        const mark = el('span', '★', 'pb-marker');
        mark.setAttribute('aria-label', 'Favorite');
        image.append(mark);
      }
      const copy = el('span', null, 'pb-copy');
      copy.append(el('strong', p.name), el('small', p.family));
      b.append(image, copy);
      b.onclick = () => {
        choose(p);
        if (phone.matches) {
          expandPreview(true);
          monitor.scrollIntoView({ block: 'start' });
        }
      };
      fragment.append(b);
    }
    q('grid').replaceChildren(fragment);
  }
  function filter() {
    const activeFilters = ['section', 'bank', 'palette', 'motion'].filter((k) => q(k).value).length;
    q('refine').textContent = activeFilters ? 'Filters (' + activeFilters + ')' : 'Filters';
    const terms = q('search').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    shown = PRESETS.filter(
      (p) =>
        (!q('section').value || p.section === q('section').value) &&
        (!q('bank').value || p.bank === q('bank').value) &&
        (!q('palette').value || p.palette === q('palette').value) &&
        (!q('motion').value || p.motion === q('motion').value) &&
        (!favoritesOnly || starred.has(p.id)) &&
        terms.every((t) => p.search.includes(t)),
    );
    page = 0;
    cards();
    if (visible && !shown.includes(selected)) {
      if (shown.length) choose(shown[0]);
      else {
        ++token;
        selected = null;
        clearPlayer();
        q('title').textContent = 'Choose a preset';
        for (const k of ['family', 'description', 'swatches', 'status']) q(k).replaceChildren();
        buttons();
      }
    }
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }
  function animate(t) {
    raf = 0;
    if (!visible || !player || !playing) return;
    if (!last || t - last >= 1000 / 24) {
      clock += last ? Math.min(0.2, (t - last) / 1000) : 0;
      last = t;
      try {
        player.render(clock, DEFAULTS, sample(clock));
      } catch (e) {
        status(e.message);
        playing = false;
        q('play').textContent = 'Play';
        return;
      }
    }
    raf = requestAnimationFrame(animate);
  }
  function run() {
    stop();
    if (playing && visible && player && (!phone.matches || monitor.classList.contains('pb-expanded')))
      raf = requestAnimationFrame(animate);
  }
  function clearPlayer() {
    stop();
    player?.dispose();
    player = null;
    scene = null;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b100e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  async function choose(p) {
    if (!p || !visible) return;
    const request = ++token;
    selected = p;
    clearPlayer();
    clock = 0;
    const bank = byBank.get(p.bank);
    q('family').textContent = bank.title;
    q('title').textContent = p.name;
    q('description').textContent = p.description;
    const strip = q('swatches');
    strip.replaceChildren();
    for (const c of p.colors) {
      const chip = el('i');
      chip.style.background = c;
      strip.append(chip);
    }
    strip.append(
      el(
        'span',
        p.engines.map((e) => ENGINES[e].title).join(' + ') +
          ' · ' +
          p.duration +
          ' s',
      ),
    );
    buttons();
    for (const card of q('grid').children)
      card.setAttribute('aria-pressed', String(card.dataset.preset === p.id));
    status('Preparing audition…');
    try {
      const next = await loadPresetScene(p.id);
      if (request !== token || !visible) return;
      const prepared = createArtworkPlayer(canvas, next.descriptor);
      try {
        prepared.render(0, DEFAULTS, sample(0));
      } catch (e) {
        prepared.dispose();
        throw e;
      }
      player = prepared;
      scene = next;
      buttons();
      status('Audition ready');
      run();
    } catch (e) {
      if (request === token) status('Cannot audition. ' + e.message);
    }
  }
  q('save').onclick = () => {
    if (!scene) return;
    const doc = {
      format: 'prism-artwork',
      version: 1,
      name: scene.name,
      model: scene.descriptor.model,
    };
    download(
      new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }),
      scene.name + '.prismart.json',
    );
  };
  q('search').oninput = filter;
  q('section').onchange = () => {
    bankOptions();
    filter();
  };
  for (const k of ['bank', 'palette', 'motion']) q(k).onchange = filter;
  q('favorites').onclick = () => {
    favoritesOnly = !favoritesOnly;
    q('favorites').setAttribute('aria-pressed', String(favoritesOnly));
    filter();
  };
  q('clear').onclick = () => {
    for (const k of ['search', 'section', 'palette', 'motion', 'bank']) q(k).value = '';
    favoritesOnly = false;
    q('favorites').setAttribute('aria-pressed', 'false');
    bankOptions();
    filter();
  };
  function changePage(n) {
    page = n;
    cards();
    q('count').scrollIntoView({ block: 'nearest' });
  }
  q('prev').onclick = () => changePage(page - 1);
  q('next').onclick = () => changePage(page + 1);
  q('random').onclick = () => {
    const choices = shown.length > 1 ? shown.filter((p) => p !== selected) : shown;
    const p = choices[Math.floor(Math.random() * choices.length)];
    if (p) {
      page = Math.floor(shown.indexOf(p) / PAGE_SIZE);
      cards();
      choose(p);
    }
  };
  q('star').onclick = () => {
    if (!selected) return;
    if (starred.has(selected.id)) starred.delete(selected.id);
    else starred.add(selected.id);
    try {
      localStorage.setItem(favoritesKey, JSON.stringify([...starred]));
    } catch {
      notify('Favorites are available for this session. Browser storage is full or unavailable.');
    }
    buttons();
    if (favoritesOnly) filter();
    else cards();
  };
  q('play').onclick = () => {
    playing = !playing;
    q('play').textContent = playing ? 'Pause' : 'Play';
    q('play').setAttribute('aria-label', playing ? 'Pause audition' : 'Play audition');
    run();
  };
  for (const [k, fn, msg] of [
    ['take', take, ' is live'],
    ['cue', addCue, ' added to cues'],
    ['edit', edit, ' opened in workshop'],
  ]) {
    q(k).onclick = async () => {
      const current = scene;
      if (!current) return;
      try {
        await fn(current);
        if (visible && scene === current) status(current.name + msg);
      } catch (e) {
        status(e.message);
        notify(e.message);
      }
    };
  }
  const initialBank = byBank.get(new URLSearchParams(location.search).get('collection'));
  if (initialBank) q('section').value = initialBank.section;
  bankOptions();
  if (initialBank) q('bank').value = initialBank.slug;
  filter();
  buttons();
  return {
    visit() {
      if (visible) return;
      visible = true;
      choose(selected || shown[0]);
    },
    leave() {
      if (!visible) return;
      visible = false;
      token++;
      clearPlayer();
      buttons();
    },
    dispose() {
      phone.removeEventListener('change', run);
      visible = false;
      token++;
      clearPlayer();
    },
  };
}
