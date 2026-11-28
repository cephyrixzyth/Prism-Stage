// Cue timeline: every cue as a block whose width is its hold time, a playhead
// for the running cue, and an optional song waveform underneath for lining
// cues up with music. Click to locate, double-click to take a cue from its
// start, drag a block's right edge to change its hold.

export function cueStarts(cues) {
  const starts = [];
  let t = 0;
  for (const c of cues) {
    starts.push(t);
    t += c.seconds;
  }
  return { starts, total: t };
}

// Peak envelope (0–1) of a mono sample array in `columns` buckets.
export function peaks(samples, columns) {
  const out = new Float32Array(columns);
  const per = samples.length / columns;
  for (let c = 0; c < columns; c++) {
    let max = 0;
    const end = Math.min(samples.length, Math.floor((c + 1) * per));
    for (let i = Math.floor(c * per); i < end; i++) max = Math.max(max, Math.abs(samples[i]));
    out[c] = max;
  }
  return out;
}

export function formatTime(s) {
  const m = Math.floor(s / 60),
    sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export function mountCueTimeline(host, { cues, position, cueName, locate, take, setSeconds, notify }) {
  host.classList.add('cue-timeline');
  const head = el('div', 'ct-head');
  const title = el('strong', null, 'Timeline');
  const readout = el('span', 'ct-time');
  const zoomLabel = el('label', 'ct-zoom', 'Zoom ');
  const zoom = el('input');
  Object.assign(zoom, { type: 'range', min: 2, max: 60, step: 1, value: 8 });
  zoom.setAttribute('aria-label', 'Timeline zoom, pixels per second');
  zoomLabel.append(zoom);
  const songBtn = el('button', 'secondary', 'Line up with a song…');
  songBtn.type = 'button';
  songBtn.title = 'Draw a song under the cues to place them on the music. The song is not played or saved.';
  const songInput = el('input');
  Object.assign(songInput, { type: 'file', accept: 'audio/*', hidden: true });
  const clearSong = el('button', 'text-button', 'Remove song');
  clearSong.type = 'button';
  clearSong.hidden = true;
  head.append(title, readout, zoomLabel, songBtn, songInput, clearSong);
  // The canvas covers only the visible part of the timeline and redraws as it
  // scrolls; a spacer gives the scroll width. A canvas as wide as a whole show
  // (an hour at the default zoom is 28,800 px, twice that on a HiDPI screen)
  // goes past the browser's canvas size limit and draws nothing.
  const scroller = el('div', 'ct-scroll');
  const spacer = el('div', 'ct-spacer');
  const canvas = el('canvas', 'ct-canvas');
  canvas.height = 76;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Cue timeline');
  scroller.append(canvas, spacer);
  scroller.addEventListener('scroll', () => draw(), { passive: true });
  const hint = el('p', 'ct-hint', 'Click to jump to that moment · double-click a cue to take it · drag a cue’s right edge to change its hold');
  host.append(head, scroller, hint);

  let song = null,
    songName = '',
    drag = null,
    hover = -1,
    raf = 0;
  const pps = () => zoom.valueAsNumber;
  const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

  songBtn.onclick = () => songInput.click();
  songInput.onchange = async () => {
    const file = songInput.files[0];
    songInput.value = '';
    if (!file) return;
    try {
      const ctx = new OfflineAudioContext(1, 1, 22050);
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      song = { samples: buffer.getChannelData(0), rate: buffer.sampleRate, duration: buffer.duration };
      songName = file.name;
      clearSong.hidden = false;
      draw();
    } catch {
      notify('The browser could not decode that audio file.');
    }
  };
  clearSong.onclick = () => {
    song = null;
    clearSong.hidden = true;
    draw();
  };
  zoom.oninput = () => draw();

  function layout() {
    const list = cues();
    const { starts, total } = cueStarts(list);
    const span = Math.max(total, song?.duration || 0, 10);
    const view = Math.max(1, scroller.clientWidth || 600);
    const width = Math.max(view, Math.ceil(span * pps()) + 40);
    return { list, starts, total, width, view };
  }
  function draw() {
    const { list, starts, total, width, view } = layout();
    const dpr = window.devicePixelRatio || 1;
    if (spacer.style.width !== width + 'px') spacer.style.width = width + 'px';
    if (canvas.width !== Math.round(view * dpr) || canvas.height !== 76 * dpr) {
      canvas.width = Math.round(view * dpr);
      canvas.style.width = view + 'px';
      canvas.height = 76 * dpr;
      canvas.style.height = '76px';
    }
    const left = scroller.scrollLeft || 0;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, -left * dpr, 0);
    const ink = css('--ink', '#ecede4'),
      muted = css('--muted', '#a5ada1'),
      accent = css('--accent', '#e8ba7c'),
      line = css('--line', '#343a33');
    g.clearRect(left, 0, view, 76);
    const k = pps();
    // Ruler
    g.fillStyle = muted;
    g.font = '10px system-ui, sans-serif';
    const step = k >= 20 ? 5 : k >= 8 ? 10 : 30;
    for (let s = Math.floor(left / k / (step * 2)) * step * 2; s * k < left + view; s += step) {
      g.fillRect(s * k, 0, 1, s % (step * 2) === 0 ? 8 : 4);
      if (s % (step * 2) === 0) g.fillText(formatTime(s), s * k + 3, 9);
    }
    // Song waveform
    if (song) {
      const cols = Math.ceil(song.duration * k);
      if (song.cols !== cols) Object.assign(song, { cols, env: peaks(song.samples, cols) });
      const env = song.env;
      g.fillStyle = 'rgba(166, 199, 165, 0.35)';
      for (let x = Math.max(0, Math.floor(left)), end = Math.min(cols, Math.ceil(left + view)); x < end; x++) {
        const h = env[x] * 24;
        g.fillRect(x, 64 - h, 1, Math.max(1, h));
      }
      g.fillStyle = muted;
      g.fillText(songName, left + 4, 74);
    }
    // Cue blocks
    list.forEach((c, i) => {
      const x = starts[i] * k,
        w = Math.max(2, c.seconds * k);
      if (x > left + view || x + w < left) return;
      const active = i === position().index;
      g.fillStyle = active ? accent : i === hover ? '#3a4138' : '#2a302a';
      g.fillRect(x + 1, 14, w - 2, 34);
      g.strokeStyle = line;
      g.strokeRect(x + 0.5, 14.5, w - 1, 33);
      g.fillStyle = active ? '#1b1a16' : ink;
      g.save();
      g.beginPath();
      g.rect(x + 2, 14, w - 6, 34);
      g.clip();
      g.font = '11px system-ui, sans-serif';
      g.fillText(i + 1 + '. ' + cueName(i), x + 6, 29);
      g.fillStyle = active ? '#3a3528' : muted;
      g.fillText(c.seconds + ' s' + (c.advance === 'manual' ? ' · waits' : ''), x + 6, 43);
      g.restore();
      // Resize handle
      g.fillStyle = active ? '#1b1a16' : muted;
      g.fillRect(x + w - 4, 24, 2, 14);
    });
    // Playhead
    const p = position();
    if (p.index >= 0 && list[p.index]) {
      const t = starts[p.index] + Math.min(p.elapsed, list[p.index].seconds);
      g.fillStyle = '#ff5d5d';
      g.fillRect(t * k, 10, 2, 60);
      readout.textContent = formatTime(t) + ' / ' + formatTime(total);
    } else readout.textContent = list.length ? 'Stopped · ' + formatTime(total) + ' in all' : '';
  }

  function hit(e) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left + (scroller.scrollLeft || 0);
    const { list, starts } = layout();
    const t = x / pps();
    let index = -1,
      edge = false;
    list.forEach((c, i) => {
      const end = (starts[i] + c.seconds) * pps();
      if (Math.abs(x - end) <= 6) {
        index = i;
        edge = true;
      } else if (!edge && t >= starts[i] && t < starts[i] + c.seconds) index = i;
    });
    return { t, index, edge, starts };
  }
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const r = canvas.getBoundingClientRect();
      const seconds = Math.round((e.clientX - r.left + (scroller.scrollLeft || 0)) / pps() - drag.start);
      const next = Math.min(3600, Math.max(1, seconds));
      if (next !== cues()[drag.index].seconds) setSeconds(drag.index, next, false);
      draw();
      return;
    }
    const h = hit(e);
    canvas.style.cursor = h.edge ? 'ew-resize' : h.index >= 0 ? 'pointer' : 'default';
    if (h.index !== hover) {
      hover = h.index;
      draw();
    }
  });
  canvas.addEventListener('pointerleave', () => {
    hover = -1;
    draw();
  });
  canvas.addEventListener('pointerdown', (e) => {
    const h = hit(e);
    if (h.edge) {
      drag = { index: h.index, start: h.starts[h.index] };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    }
  });
  canvas.addEventListener('pointerup', () => {
    if (drag) {
      setSeconds(drag.index, cues()[drag.index].seconds, true);
      drag = null;
      return;
    }
  });
  canvas.addEventListener('click', (e) => {
    if (e.detail > 1) return;
    const h = hit(e);
    if (h.edge || h.index < 0) return;
    locate(h.t);
  });
  canvas.addEventListener('dblclick', (e) => {
    const h = hit(e);
    if (h.index >= 0 && !h.edge) take(h.index);
  });
  canvas.addEventListener('keydown', (e) => {
    const { list } = layout();
    const p = position();
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const i = Math.min(list.length - 1, Math.max(0, (p.index < 0 ? -1 : p.index) + (e.key === 'ArrowRight' ? 1 : -1)));
      if (list[i]) take(i);
    }
  });

  // Redraw only while visible; the playhead moves with the running cue.
  let lastDraw = 0;
  function loop(now = 0) {
    raf = requestAnimationFrame(loop);
    if (host.offsetParent !== null && now - lastDraw > 90) {
      lastDraw = now;
      draw();
    }
  }
  loop();
  return { draw, dispose: () => cancelAnimationFrame(raf) };
}
