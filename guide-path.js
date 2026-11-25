const presetPoints = {
  Arc: [
    [-0.37, 0.19],
    [-0.18, -0.17],
    [0.15, -0.22],
    [0.39, 0.14],
  ],
  Wave: [
    [-0.43, 0.13],
    [-0.22, -0.19],
    [0, 0.08],
    [0.23, 0.2],
    [0.43, -0.1],
  ],
  Loop: [
    [0, -0.31],
    [0.27, -0.13],
    [0.3, 0.15],
    [0.03, 0.31],
    [-0.27, 0.17],
    [-0.29, -0.13],
  ],
  Zigzag: [
    [-0.39, 0.18],
    [-0.16, -0.22],
    [0.1, 0.19],
    [0.37, -0.18],
  ],
};
const pointsFor = (key) => presetPoints[key].map(([x, y]) => ({ x, y }));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function defaultGuide() {
  return {
    enabled: false,
    closed: false,
    curve: 'smooth',
    points: pointsFor('Arc'),
    orient: true,
    count: 12,
    size: 0.16,
    taper: 0.35,
    travel: 0,
    tension: 0,
    matte: 'feather',
  };
}
function numeric(value, lo, hi, key) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi)
    throw Error('Guide ' + key + ' must be between ' + lo + ' and ' + hi + '.');
  return value;
}
export function validateGuide(raw) {
  if (raw === undefined || raw === null) return defaultGuide();
  if (typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid layer guide.');
  const v = { ...defaultGuide(), ...raw };
  for (const key of ['enabled', 'orient', 'closed'])
    if (typeof v[key] !== 'boolean') throw Error('Invalid guide ' + key + '.');
  if (!['linear', 'smooth'].includes(v.curve) || !['source', 'feather'].includes(v.matte))
    throw Error('Unsupported guide curve or edge.');
  if (!Array.isArray(v.points) || v.points.length < (v.closed ? 3 : 2) || v.points.length > 32)
    throw Error('Use ' + (v.closed ? 3 : 2) + '–32 guide points.');
  const points = v.points.map((p) => {
    if (!p || typeof p !== 'object') throw Error('Invalid guide point.');
    return { x: numeric(p.x, -1, 1, 'point X'), y: numeric(p.y, -1, 1, 'point Y') };
  });
  for (let i = 0; i < points.length; i++) {
    const next = points[i + 1] ?? (v.closed ? points[0] : null);
    if (next && Math.hypot(next.x - points[i].x, next.y - points[i].y) < 1e-6)
      throw Error('Adjacent guide points must be distinct.');
  }
  if (!Number.isInteger(v.count)) throw Error('Guide stamp count must be a whole number.');
  return {
    enabled: v.enabled,
    closed: v.closed,
    curve: v.curve,
    points,
    orient: v.orient,
    count: numeric(v.count, 1, 96, 'stamp count'),
    size: numeric(v.size, 0.01, 1.5, 'stamp size'),
    taper: numeric(v.taper, -1, 1, 'taper'),
    travel: numeric(v.travel, 0, 1, 'travel'),
    tension: numeric(v.tension, 0, 1, 'tension'),
    matte: v.matte,
  };
}
const pathCache = new WeakMap();
function pathTable(guide, w, h) {
  const cached = pathCache.get(guide.points);
  if (
    cached &&
    cached.w === w &&
    cached.h === h &&
    cached.curve === guide.curve &&
    cached.closed === guide.closed &&
    cached.tension === guide.tension &&
    cached.coords.length === guide.points.length * 2 &&
    guide.points.every((p, i) => p.x === cached.coords[2 * i] && p.y === cached.coords[2 * i + 1])
  )
    return cached;
  const pts = guide.points.map((p) => ({ x: p.x * w, y: p.y * h })),
    samples = [];
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const count = pts.length,
    segments = guide.closed ? count : count - 1;
  function point(index) {
    if (guide.closed) return pts[(index + count) % count];
    if (index >= 0 && index < count) return pts[index];
    const a = index < 0 ? pts[0] : pts[count - 1],
      b = index < 0 ? pts[1] : pts[count - 2];
    return { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
  }
  let length = 0;
  function add(x, y, segment) {
    const prev = samples.at(-1);
    const step = prev ? Math.hypot(prev.x - x, prev.y - y) : 0;
    if (prev && step < 1e-8) return;
    length += step;
    samples.push({ x, y, d: length, segment });
  }
  add(pts[0].x, pts[0].y, 0);
  for (let i = 0; i < segments; i++) {
    const a = point(i),
      b = point(i + 1);
    if (guide.curve === 'linear') {
      add(b.x, b.y, i);
      continue;
    }
    const prev = point(i - 1),
      next = point(i + 2);
    const d0 = Math.sqrt(Math.max(1e-9, distance(prev, a))),
      d1 = Math.sqrt(Math.max(1e-9, distance(a, b))),
      d2 = Math.sqrt(Math.max(1e-9, distance(b, next)));
    const tension = 1 - (guide.tension ?? 0);
    function tangents(k) {
      return [
        tension * d1 * ((a[k] - prev[k]) / d0 - (b[k] - prev[k]) / (d0 + d1) + (b[k] - a[k]) / d1),
        tension * d1 * ((b[k] - a[k]) / d1 - (next[k] - a[k]) / (d1 + d2) + (next[k] - b[k]) / d2),
      ];
    }
    const [mx, nx] = tangents('x'),
      [my, ny] = tangents('y');
    const n = clamp(Math.ceil(distance(a, b) / 8), 24, 128);
    for (let j = 1; j <= n; j++) {
      const t = j / n,
        t2 = t * t,
        t3 = t2 * t,
        aa = 2 * t3 - 3 * t2 + 1,
        bb = -2 * t3 + 3 * t2,
        cc = t3 - 2 * t2 + t,
        dd = t3 - t2;
      add(aa * a.x + bb * b.x + cc * mx + dd * nx, aa * a.y + bb * b.y + cc * my + dd * ny, i);
    }
  }
  const table = {
    w,
    h,
    coords: guide.points.flatMap((p) => [p.x, p.y]),
    curve: guide.curve,
    closed: guide.closed,
    tension: guide.tension,
    samples,
    length,
  };
  pathCache.set(guide.points, table);
  return table;
}
function pointAt(table, t) {
  const d = clamp(t, 0, 1) * table.length,
    s = table.samples;
  let low = 1,
    high = s.length - 1;
  while (low < high) {
    const i = (low + high) >>> 1;
    if (s[i].d < d) low = i + 1;
    else high = i;
  }
  const a = s[low - 1],
    b = s[low],
    u = clamp((d - a.d) / (b.d - a.d), 0, 1);
  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    segment: b.segment,
  };
}
function stamps(guide, table) {
  return Array.from({ length: guide.count }, (_, i) => {
    let t =
      guide.count === 1 ? guide.travel : (i + (guide.closed ? 0 : 0.5)) / guide.count + guide.travel;
    if (guide.count > 1 || guide.closed) t -= Math.floor(t);
    const position = pointAt(table, t),
      profile = guide.closed ? 0.5 - 0.5 * Math.cos(2 * Math.PI * t) : t;
    return { ...position, t, size: guide.size * Math.max(0, 1 - guide.taper * profile) };
  });
}
const matteCache = new WeakMap();
function feather(surface, extent) {
  const scale = Math.min(
    1,
    Math.max(32, Math.min(1024, extent)) / Math.max(surface.width, surface.height),
  );
  const w = Math.max(1, Math.round(surface.width * scale)),
    h = Math.max(1, Math.round(surface.height * scale));
  let entry = matteCache.get(surface);
  if (!entry || entry.cv.width !== w || entry.cv.height !== h) {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const mask = document.createElement('canvas');
    mask.width = w;
    mask.height = h;
    const m = mask.getContext('2d');
    m.scale(w, h);
    const g = m.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.68, '#fff');
    g.addColorStop(1, '#fff0');
    m.fillStyle = g;
    m.fillRect(0, 0, 1, 1);
    entry = { cv, ctx: cv.getContext('2d'), mask };
    matteCache.set(surface, entry);
  }
  const c = entry.ctx;
  c.globalCompositeOperation = 'copy';
  c.drawImage(surface, 0, 0, w, h);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(entry.mask, 0, 0);
  return entry.cv;
}
export function drawGuide(ctx, surface, guide, width, height) {
  if (!guide?.enabled) {
    ctx.drawImage(surface, -width / 2, -height / 2, width, height);
    return;
  }
  if (!width || !height || !surface.width || !surface.height) return;
  const table = pathTable(guide, width, height);
  const stamp =
    guide.matte === 'feather'
      ? feather(surface, Math.max(width, height) * guide.size * (1 + Math.max(0, -guide.taper)))
      : surface;
  for (const pose of stamps(guide, table)) {
    if (pose.size <= 0) continue;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    if (guide.orient) ctx.rotate(pose.angle);
    const w = width * pose.size,
      h = height * pose.size;
    ctx.drawImage(stamp, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
}
function element(tag, text) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
}
function group(...items) {
  const n = element('div');
  n.className = 'gp-row';
  n.append(...items);
  return n;
}
function labeled(label, field) {
  const n = element('label');
  n.className = 'gp-field';
  n.append(element('span', label), field);
  field.setAttribute('aria-label', label);
  return n;
}
function button(label, act, disabled = false) {
  const b = element('button', label);
  b.type = 'button';
  b.disabled = disabled;
  b.onclick = act;
  return b;
}
function select(label, options, v, change) {
  const n = element('select');
  for (const [key, name] of options) {
    const opt = element('option', name);
    opt.value = key;
    n.append(opt);
  }
  n.value = String(v);
  n.onchange = () => change(n.value);
  return labeled(label, n);
}
function numericField(label, v, min, max, step, change) {
  const n = element('input');
  n.type = 'number';
  n.min = min;
  n.max = max;
  n.step = step;
  n.value = v;
  n.dataset.gpFocus = label;
  n.onchange = () => change(n.valueAsNumber);
  return labeled(label, n);
}
function loadCss() {
  const href = new URL('./guide-path.css', import.meta.url).href;
  if ([...document.head.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.href === href))
    return;
  const link = element('link');
  link.rel = 'stylesheet';
  link.dataset.guidePath = '';
  link.href = href;
  document.head.append(link);
}

// Trace one brightness ridge from left to right. Store ordinary stage-normalized
// points so projection, undo, export and animation can use their regular paths.
function imageFit(aspect, imageAspect) {
  return { w: Math.min(1, imageAspect / aspect), h: Math.min(1, aspect / imageAspect) };
}
export function traceImageGuide(
  image,
  { polarity = 'bright', samples = 16, aspect = 16 / 9, imageAspect = image.width / image.height } = {},
) {
  const { width, height, data } = image;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    width > 640 ||
    height > 640 ||
    data?.length !== width * height * 4
  )
    throw Error('Use a sampled image with two or more pixels per side, up to 640 × 640.');
  if (
    !['bright', 'dark'].includes(polarity) ||
    !Number.isInteger(samples) ||
    samples < 3 ||
    samples > 32 ||
    !Number.isFinite(aspect) ||
    aspect <= 0 ||
    !Number.isFinite(imageAspect) ||
    imageAspect <= 0
  )
    throw Error('Invalid image trace settings.');
  const columns = Math.min(samples, width);
  const signal = new Float32Array(width * height);
  let low = 255,
    high = 0;
  for (let i = 0; i < signal.length; i++) {
    const k = 4 * i;
    const luma = 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2];
    const value = (data[k + 3] / 255) * (polarity === 'dark' ? 255 - luma : luma);
    signal[i] = value;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (high - low < 24) throw Error('The image has too little contrast to trace.');
  const threshold = low + 0.55 * (high - low);
  const fit = imageFit(aspect, imageAspect),
    points = [];
  for (let c = 0; c < columns; c++) {
    const left = Math.floor((c * width) / columns),
      right = Math.floor(((c + 1) * width) / columns);
    let sumX = 0,
      sumY = 0,
      weight = 0;
    for (let x = left; x < right; x++) {
      let darkest = 255,
        lightest = 0,
        yMoment = 0,
        xWeight = 0;
      for (let y = 0; y < height; y++) {
        const value = signal[y * width + x];
        darkest = Math.min(darkest, value);
        lightest = Math.max(lightest, value);
        const excess = Math.max(0, value - threshold);
        const w = excess * excess;
        yMoment += (y + 0.5) * w;
        xWeight += w;
      }
      // A column uniformly above threshold has no vertical location.
      if (lightest - darkest < 24 || xWeight === 0) continue;
      sumX += (x + 0.5) * xWeight;
      sumY += yMoment;
      weight += xWeight;
    }
    if (weight > 0) {
      points.push({
        x: (sumX / weight / width - 0.5) * fit.w,
        y: (sumY / weight / height - 0.5) * fit.h,
      });
    }
  }
  if (points.length < 3)
    throw Error(
      'The ridge needs visible contrast in at least three strips. Try the other polarity or a clearer image.',
    );
  return points;
}
async function sampleTraceFile(file) {
  if (
    !/^(image\/(png|jpeg|webp|gif|bmp|x-ms-bmp|avif))$/.test(file.type) &&
    !(file.type === '' && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name))
  )
    throw Error('Choose a local PNG, JPEG, WebP, GIF, BMP or AVIF image.');
  const url = URL.createObjectURL(file),
    img = new Image();
  try {
    img.src = url;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest) throw Error('The image has no pixels.');
    const scale = Math.min(1, 640 / longest);
    const src = document.createElement('canvas');
    src.width = Math.max(1, Math.round(img.naturalWidth * scale));
    src.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = src.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, src.width, src.height);
    return {
      src,
      data: ctx.getImageData(0, 0, src.width, src.height),
      name: file.name,
      aspect: img.naturalWidth / img.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
function guideCanvasSize(aspect) {
  return aspect >= 1
    ? [704, Math.max(1, Math.round(704 / aspect))]
    : [Math.max(1, Math.round(704 * aspect)), 704];
}
export function mountGuideEditor(host, guide, onChange, { getAspect = () => 16 / 9 } = {}) {
  loadCss();
  let state = validateGuide(guide),
    selected = 0,
    radius = state.points.some((p) => Math.abs(p.x) > 0.5 || Math.abs(p.y) > 0.5) ? 1 : 0.5;
  let snap = false,
    disposed = false;
  const section = element('section'),
    body = element('div'),
    status = element('div');
  section.className = 'gp-editor';
  status.className = 'gp-status';
  status.setAttribute('role', 'status');
  section.append(body, status);
  host.append(section);
  function apply(next, redraw = true, editKind) {
    try {
      const checked = validateGuide(next);
      onChange(structuredClone(checked), editKind);
      state = checked;
      selected = clamp(selected, 0, state.points.length - 1);
      status.textContent = '';
    } catch (e) {
      status.textContent = e.message;
      if (redraw) render();
      return false;
    }
    if (redraw) render();
    return true;
  }
  function set(key, value) {
    apply({ ...state, [key]: value });
  }
  function pointEdit(index, x, y, redraw = true) {
    const points = state.points.map((p, i) =>
      i === index
        ? { x: Number(clamp(x, -1, 1).toFixed(5)), y: Number(clamp(y, -1, 1).toFixed(5)) }
        : p,
    );
    return apply({ ...state, points }, redraw);
  }
  function insert() {
    if (state.points.length >= 32) return;
    const points = [...state.points];
    let idx = selected;
    if (!state.closed && idx === points.length - 1) idx--;
    const a = points[idx],
      b = points[(idx + 1) % points.length];
    selected = idx + 1;
    points.splice(selected, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    set('points', points);
  }
  function remove() {
    if (state.points.length <= (state.closed ? 3 : 2)) return;
    const points = [...state.points];
    points.splice(selected, 1);
    selected = Math.min(selected, points.length - 1);
    set('points', points);
  }
  function move(delta) {
    const n = selected + delta;
    if (n < 0 || n >= state.points.length) return;
    const points = [...state.points];
    [points[n], points[selected]] = [points[selected], points[n]];
    selected = n;
    set('points', points);
  }
  const traceBox = element('details'),
    traceBody = element('div');
  traceBox.className = 'gp-trace';
  traceBox.append(element('summary', 'Trace image'), traceBody);
  let traceFile = null,
    traceToken = 0,
    traceMessage = '',
    polarity = 'bright',
    samples = 16;
  function stageAspect() {
    const value = getAspect();
    return Number.isFinite(value) && value > 0 ? value : 16 / 9;
  }
  function paintTrace(canvas, points, aspect) {
    const ctx = canvas.getContext('2d'),
      { width: w, height: h } = canvas;
    const fit = imageFit(aspect, traceFile.aspect);
    ctx.fillStyle = '#141818';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(traceFile.src, ((1 - fit.w) * w) / 2, ((1 - fit.h) * h) / 2, fit.w * w, fit.h * h);
    if (!points) return;
    const table = pathTable({ ...state, points, closed: false }, w, h);
    ctx.translate(w / 2, h / 2);
    ctx.beginPath();
    table.samples.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = '#172624';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = '#67ffdb';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  function traceControls() {
    const aspect = stageAspect();
    const file = element('input');
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';
    file.onchange = async () => {
      const source = file.files?.[0];
      if (!source) return;
      const token = ++traceToken;
      traceFile = null;
      traceMessage = 'Reading image…';
      traceControls();
      try {
        const result = await sampleTraceFile(source);
        if (disposed || token !== traceToken) return;
        traceFile = result;
        traceMessage = '';
      } catch (e) {
        if (disposed || token !== traceToken) return;
        traceMessage =
          e.name === 'EncodingError' ? 'This file could not be decoded as an image.' : e.message;
      }
      traceControls();
    };
    traceBody.replaceChildren(
      labeled('Local reference image', file),
      group(
        select(
          'Trace polarity',
          [
            ['bright', 'Bright ridge'],
            ['dark', 'Dark ridge'],
          ],
          polarity,
          (v) => {
            polarity = v;
            traceControls();
          },
        ),
        select(
          'Trace detail',
          [
            [8, '8 strips'],
            [16, '16 strips'],
            [24, '24 strips'],
            [32, '32 strips'],
          ],
          samples,
          (v) => {
            samples = Number(v);
            traceControls();
          },
        ),
      ),
    );
    const message = element(
      'p',
      traceMessage || 'Choose an image with a ridge running from left to right.',
    );
    message.setAttribute('role', 'status');
    let points = null;
    if (traceFile) {
      try {
        points = traceImageGuide(traceFile.data, {
          polarity,
          samples,
          aspect,
          imageAspect: traceFile.aspect,
        });
        message.textContent = traceFile.name + ' · ' + points.length + ' guide points';
      } catch (e) {
        message.textContent = e.message;
      }
      const preview = element('canvas');
      [preview.width, preview.height] = guideCanvasSize(aspect);
      preview.className = 'gp-trace-preview';
      preview.setAttribute('role', 'img');
      preview.setAttribute('aria-label', 'Image trace preview');
      paintTrace(preview, points, aspect);
      traceBody.append(preview);
    }
    traceBody.append(
      message,
      group(
        button(
          'Apply trace',
          () => {
            if (!points) return;
            if (aspect !== stageAspect()) {
              render();
              status.textContent =
                'The output aspect changed. Review the updated trace before applying.';
              return;
            }
            selected = 0;
            if (apply({ ...state, closed: false, points }, true, 'trace')) {
              traceFile = null;
              traceMessage = '';
              traceBox.open = false;
              traceControls();
              status.textContent = 'Applied ' + points.length + ' editable guide points.';
            }
          },
          !points,
        ),
        button(
          'Clear image',
          () => {
            traceToken++;
            traceFile = null;
            traceMessage = '';
            traceControls();
          },
          !traceFile && !traceMessage,
        ),
      ),
    );
  }
  function render() {
    if (disposed) return;
    const focus = document.activeElement?.dataset.gpFocus;
    const controls = element('div');
    const check = element('input');
    check.type = 'checkbox';
    check.checked = state.enabled;
    check.onchange = () => set('enabled', check.checked);
    const toggle = element('label');
    toggle.className = 'gp-toggle';
    toggle.append(check, document.createTextNode(' Distribute along guide'));
    controls.append(toggle);
    if (state.enabled) {
      controls.append(
        group(
          select(
            'Guide shape',
            [['', 'Choose shape…'], ...Object.keys(presetPoints).map((n) => [n, n])],
            '',
            (v) => {
              if (v) {
                selected = 0;
                radius = 0.5;
                apply({
                  ...state,
                  points: pointsFor(v),
                  closed: v === 'Loop',
                  curve: v === 'Zigzag' ? 'linear' : 'smooth',
                });
              }
            },
          ),
          select(
            'Path type',
            [
              ['open', 'Open'],
              ['closed', 'Closed loop'],
            ],
            state.closed ? 'closed' : 'open',
            (v) => set('closed', v === 'closed'),
          ),
          select(
            'Interpolation',
            [
              ['smooth', 'Smooth spline'],
              ['linear', 'Straight segments'],
            ],
            state.curve,
            (v) => set('curve', v),
          ),
        ),
      );
      const canvas = element('canvas');
      [canvas.width, canvas.height] = guideCanvasSize(stageAspect());
      canvas.className = 'gp-plane';
      canvas.tabIndex = 0;
      canvas.setAttribute(
        'aria-label',
        'Guide points. Select and drag a handle. Arrow keys nudge it. Double-click the path to insert a point.',
      );
      controls.append(
        canvas,
        element(
          'p',
          'Drag a point to shape the path. Double-click to insert. Arrow keys nudge the selected point. Hold Shift for larger steps.',
        ),
      );
      const snapInput = element('input');
      snapInput.type = 'checkbox';
      snapInput.checked = snap;
      snapInput.onchange = () => {
        snap = snapInput.checked;
      };
      const snapLabel = element('label');
      snapLabel.className = 'gp-toggle';
      snapLabel.append(snapInput, document.createTextNode(' Snap to 0.05'));
      const pointPicker = select(
        'Guide point',
        state.points.map((_, i) => [i, 'Point ' + (i + 1)]),
        selected,
        (v) => {
          selected = +v;
          render();
        },
      );
      const x = numericField('Point X', state.points[selected].x, -1, 1, 0.001, (v) =>
        pointEdit(selected, v, state.points[selected].y),
      );
      const y = numericField('Point Y', state.points[selected].y, -1, 1, 0.001, (v) =>
        pointEdit(selected, state.points[selected].x, v),
      );
      controls.append(
        group(pointPicker, x, y),
        group(
          button('Insert point', insert, state.points.length >= 32),
          button('Remove point', remove, state.points.length <= (state.closed ? 3 : 2)),
          button('Earlier', () => move(-1), selected === 0),
          button('Later', () => move(1), selected === state.points.length - 1),
          button('Reverse path', () => {
            selected = state.points.length - 1 - selected;
            set('points', [...state.points].reverse());
          }),
        ),
        group(
          select(
            'Editor view',
            [
              [0.5, 'Stage'],
              [1, 'Overscan'],
            ],
            radius,
            (v) => {
              radius = +v;
              render();
            },
          ),
          snapLabel,
        ),
      );
      attachCanvas(
        canvas,
        x.querySelector('input'),
        y.querySelector('input'),
        pointPicker.querySelector('select'),
      );
      traceControls();
      controls.append(traceBox);
      const orient = element('input');
      orient.type = 'checkbox';
      orient.checked = state.orient;
      orient.onchange = () => set('orient', orient.checked);
      const tangent = element('label');
      tangent.className = 'gp-toggle';
      tangent.append(orient, document.createTextNode(' Follow tangent'));
      controls.append(
        element('h4', 'Stamps'),
        group(
          numericField('Stamp count', state.count, 1, 96, 1, (v) => set('count', v)),
          numericField('Stamp size', state.size, 0.01, 1.5, 0.01, (v) => set('size', v)),
          numericField('Taper', state.taper, -1, 1, 0.05, (v) => set('taper', v)),
          numericField('Travel', state.travel, 0, 1, 0.01, (v) => set('travel', v)),
        ),
        group(
          select(
            'Stamp edge',
            [
              ['feather', 'Feathered oval'],
              ['source', 'Source alpha'],
            ],
            state.matte,
            (v) => set('matte', v),
          ),
          tangent,
        ),
      );
      if (state.curve === 'smooth')
        controls.append(
          numericField('Spline tension', state.tension, 0, 1, 0.05, (v) => set('tension', v)),
        );
    }
    body.replaceChildren(controls);
    if (focus) body.querySelector('[data-gp-focus="' + focus + '"]')?.focus({ preventScroll: true });
  }
  function attachCanvas(canvas, xInput, yInput, picker) {
    const c = canvas.getContext('2d'),
      w = canvas.width,
      h = canvas.height,
      view = 0.89 / (radius * 2);
    const pointToCanvas = (p) => ({ x: w / 2 + p.x * w * view, y: h / 2 + p.y * h * view });
    function pointer(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) * w) / rect.width,
        y: ((e.clientY - rect.top) * h) / rect.height,
      };
    }
    const world = (p) => ({ x: (p.x - w / 2) / (w * view), y: (p.y - h / 2) / (h * view) });
    const snapped = (n) => (snap ? Math.round(n * 20) / 20 : n);
    function paint() {
      c.fillStyle = '#101411';
      c.fillRect(0, 0, w, h);
      c.save();
      c.translate(w / 2, h / 2);
      c.scale(view, view);
      c.fillStyle = '#18201b';
      c.fillRect(-w / 2, -h / 2, w, h);
      c.lineWidth = 1 / view;
      c.strokeStyle = '#354139';
      for (let i = -5; i <= 5; i++) {
        c.beginPath();
        c.moveTo((i * w) / 10, -h / 2);
        c.lineTo((i * w) / 10, h / 2);
        c.moveTo(-w / 2, (i * h) / 10);
        c.lineTo(w / 2, (i * h) / 10);
        c.stroke();
      }
      c.strokeStyle = '#697463';
      c.strokeRect(-w / 2, -h / 2, w, h);
      const table = pathTable(state, w, h);
      c.strokeStyle = '#edc082';
      c.lineWidth = 2 / view;
      c.beginPath();
      table.samples.forEach(({ x, y }, i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
      const placements = stamps(state, table);
      for (const { x, y, angle, size } of placements) {
        if (!size) continue;
        c.save();
        c.translate(x, y);
        if (state.orient) c.rotate(angle);
        const sw = w * size * 0.5,
          sh = h * size * 0.5;
        c.strokeStyle = '#7ebf9a80';
        c.lineWidth = 1 / view;
        if (state.matte === 'feather') {
          c.beginPath();
          c.ellipse(0, 0, sw, sh, 0, 0, Math.PI * 2);
          c.stroke();
        } else c.strokeRect(-sw, -sh, 2 * sw, 2 * sh);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(Math.min(14 / view, sw), 0);
        c.stroke();
        c.restore();
      }
      c.restore();
      state.points.forEach((point, i) => {
        const p = pointToCanvas(point);
        c.beginPath();
        c.arc(p.x, p.y, i === selected ? 8 : 6, 0, 2 * Math.PI);
        c.fillStyle = i === selected ? '#fbc578' : '#abcab1';
        c.fill();
        c.lineWidth = 1.5;
        c.strokeStyle = '#20241c';
        c.stroke();
        c.font = 'bold 12px sans-serif';
        c.fillStyle = '#f4eedf';
        c.fillText(String(i + 1), p.x + 10, p.y - 8);
      });
    }
    let drag = null;
    function hit(p) {
      return state.points
        .map((point, i) => {
          const c = pointToCanvas(point);
          return { i, d: Math.hypot(c.x - p.x, c.y - p.y) };
        })
        .sort((a, b) => a.d - b.d)[0];
    }
    canvas.onpointerdown = (e) => {
      const p = pointer(e),
        nearest = hit(p);
      if (nearest.d > 20) return;
      e.preventDefault();
      canvas.focus({ preventScroll: true });
      selected = nearest.i;
      picker.value = String(selected);
      const loc = pointToCanvas(state.points[selected]);
      drag = { id: e.pointerId, dx: loc.x - p.x, dy: loc.y - p.y };
      xInput.value = state.points[selected].x;
      yInput.value = state.points[selected].y;
      canvas.setPointerCapture(e.pointerId);
      paint();
    };
    canvas.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const p = pointer(e),
        pos = world({ x: p.x + drag.dx, y: p.y + drag.dy });
      if (pointEdit(selected, snapped(pos.x), snapped(pos.y), false)) {
        xInput.value = state.points[selected].x;
        yInput.value = state.points[selected].y;
        paint();
      }
    };
    function finish() {
      if (!drag) return;
      drag = null;
      render();
      body.querySelector('canvas')?.focus({ preventScroll: true });
    }
    canvas.onpointerup = finish;
    canvas.onpointercancel = finish;
    canvas.ondblclick = (e) => {
      if (state.points.length >= 32) return;
      const p = pointer(e);
      if (hit(p).d <= 12) return;
      const pos = world(p),
        x = clamp(snapped(pos.x), -1, 1),
        y = clamp(snapped(pos.y), -1, 1);
      const table = pathTable(state, w, h);
      let best = Infinity,
        segment = 0;
      for (let i = 1; i < table.samples.length; i++) {
        const a = table.samples[i - 1],
          b = table.samples[i],
          dx = b.x - a.x,
          dy = b.y - a.y;
        const u = clamp(((pos.x * w - a.x) * dx + (pos.y * h - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
        const d = Math.hypot(a.x + u * dx - pos.x * w, a.y + u * dy - pos.y * h);
        if (d < best) {
          best = d;
          segment = b.segment;
        }
      }
      const points = [...state.points];
      selected = segment + 1;
      points.splice(selected, 0, { x, y });
      set('points', points);
    };
    canvas.onkeydown = (e) => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
        e.key
      ];
      if (!delta) return;
      e.preventDefault();
      const st = e.shiftKey ? 0.05 : 0.005,
        p = state.points[selected];
      if (pointEdit(selected, p.x + delta[0] * st, p.y + delta[1] * st, false)) {
        xInput.value = state.points[selected].x;
        yInput.value = state.points[selected].y;
        paint();
      }
    };
    paint();
  }
  render();
  function dispose() {
    disposed = true;
    traceToken++;
    traceFile = null;
    section.remove();
  }
  dispose.refreshAspect = render;
  return dispose;
}
