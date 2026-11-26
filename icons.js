const paths = {
  library:
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  edit: '<path d="M4 16 16 4l4 4L8 20l-5 1zM13 7l4 4"/>',
  stage: '<path d="m3 5 4 2.7L3 10.4M9 6h12M9 10h8M3 15h18M3 19h13"/>',
  queue: '<path d="M4 6h12M4 11h12M4 16h7l6-1v6l5-3-5-3"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  save: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  folder: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h8a2 2 0 0 1 2 2v10H3z"/>',
  book: '<path d="M3 4c4-1 6 0 9 2 3-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2zM12 6v14"/>',
  external: '<path d="M14 3h7v7m0-7L10 14M10 6H4v14h14v-6"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  controls:
    '<path d="M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  reset: '<path d="M4 10a8 8 0 1 1 .5 6M4 4v6h6"/>',
  wave: '<path d="M2 12h3l2-6 3 13 3-16 3 14 2-7 2 2h2"/>',
  pause: '<path stroke-width="3" d="M8 5v14m8-14v14"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.5"/>',
  black: '<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5 17.5 6.5"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  import: '<path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5"/>',
  check: '<path d="m3 12 6 6L21 6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  up: '<path d="m5 15 7-7 7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  trash: '<path d="M4 6h16M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  present: '<rect x="3" y="4" width="18" height="13" rx="1"/><path d="M8 21h8M12 17v4M9 8.5l6 2-6 2z"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="1"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
  freeze: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3"/>',
  fade: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M4.9 19.1 7 17m10-10 2.1-2.1"/>',
  shuffle: '<path d="M3 6h4l10 12h4M3 18h4l3-3.6M14 9.6 17 6h4m-3-3 3 3-3 3m0 6 3 3-3 3"/>',
  next: '<path d="m5 5 9 7-9 7zM18 5v14"/>',
  prev: '<path d="m19 5-9 7 9 7zM6 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
};
export function icon(id) {
  return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (paths[id] || '') + '</svg>';
}
export function mountIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.outerHTML = icon(el.dataset.icon);
  });
}
