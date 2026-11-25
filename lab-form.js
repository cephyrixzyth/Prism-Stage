// Shared form controls for the polygon and distance-field editors.
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const copy = (value) => structuredClone(value);

export function validateOptions(value, defaults, numbers, choices, booleans = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected engine settings.');
  const out = { ...defaults };
  for (const [key, [min, max, step]] of Object.entries(numbers)) {
    const n = value[key] ?? defaults[key];
    if (!Number.isFinite(n) || n < min || n > max || (step === 1 && !Number.isInteger(n)))
      throw new Error(key + ' must be between ' + min + ' and ' + max + '.');
    out[key] = n;
  }
  for (const [key, options] of Object.entries(choices)) {
    out[key] = value[key] ?? defaults[key];
    if (!options.includes(out[key])) throw new Error('Unknown ' + key + '.');
  }
  for (const key of booleans) {
    out[key] = value[key] ?? defaults[key];
    if (typeof out[key] !== 'boolean') throw new Error('Invalid ' + key + ' switch.');
  }
  return out;
}
export function validStops(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 8)
    throw new Error('Use two to eight palette stops.');
  const stops = value.map((stop, i) => {
    if (
      !stop ||
      !Number.isFinite(stop.at) ||
      stop.at < 0 ||
      stop.at > 1 ||
      (i && stop.at <= value[i - 1].at) ||
      !/^#[0-9a-f]{6}$/i.test(stop.color)
    )
      throw new Error('Palette stops need ordered positions and RGB colors.');
    return { at: stop.at, color: stop.color.toLowerCase() };
  });
  if (stops[0].at !== 0 || stops.at(-1).at !== 1)
    throw new Error('Place the first and last stops at 0 and 1.');
  return stops;
}
export function colorAt(stops, t) {
  const i = Math.max(0, stops.findIndex((stop) => stop.at >= t) - 1);
  const a = stops[i],
    b = stops[i + 1],
    f = clamp((t - a.at) / (b.at - a.at), 0, 1);
  return [1, 3, 5].map((k) => {
    const x = parseInt(a.color.slice(k, k + 2), 16),
      y = parseInt(b.color.slice(k, k + 2), 16);
    return Math.round(x + (y - x) * f);
  });
}
export const element = (tag, text) =>
  Object.assign(document.createElement(tag), text == null ? {} : { textContent: text });

export function buildForm(host, initial, validate, onEdit) {
  let state = validate(initial);
  const root = element('div');
  root.className = 'rf-editor';
  const message = element('div');
  message.setAttribute('role', 'status');
  message.className = 'rf-message';
  host.replaceChildren(root, message);
  const bindings = [],
    cleanups = [];
  function sync() {
    for (const update of bindings) update(state);
  }
  function change(patch) {
    try {
      state = validate({ ...state, ...patch });
      message.textContent = '';
      sync();
      onEdit(copy(state));
    } catch (e) {
      message.textContent = e.message;
      sync();
    }
  }
  function group(title) {
    const box = element('fieldset'),
      legend = element('legend', title);
    box.append(legend);
    root.append(box);
    return box;
  }
  function row(box, name, control) {
    const label = element('label');
    label.className = 'rf-row';
    control.setAttribute('aria-label', name);
    label.append(element('span', name), control);
    box.append(label);
    return label;
  }
  function range(box, key, name, limits, suffix = '') {
    const input = element('input'),
      output = element('output');
    input.type = 'range';
    const [min, max, step] = limits;
    Object.assign(input, { min, max, step });
    input.dataset.param = key;
    row(box, name, input).append(output);
    input.oninput = () => change({ [key]: input.valueAsNumber });
    bindings.push((s) => {
      input.value = s[key];
      output.value = Number(s[key].toFixed(3)) + suffix;
    });
    return input;
  }
  function select(box, key, name, values) {
    const input = element('select');
    for (const [v, n] of Object.entries(values)) input.add(new Option(n, v));
    input.dataset.param = key;
    row(box, name, input);
    input.onchange = () => change({ [key]: input.value });
    bindings.push((s) => {
      input.value = s[key];
    });
    return input;
  }
  function check(box, key, name) {
    const input = element('input');
    input.type = 'checkbox';
    input.dataset.param = key;
    row(box, name, input);
    input.onchange = () => change({ [key]: input.checked });
    bindings.push((s) => {
      input.checked = s[key];
    });
  }
  function starters(box, presets) {
    const input = element('select');
    input.add(new Option('Choose a starting design…', ''));
    for (const name of Object.keys(presets)) input.add(new Option(name, name));
    row(box, 'Starter design', input);
    input.onchange = () => {
      if (input.value) change(copy(presets[input.value]));
      input.value = '';
    };
  }
  function palette(box) {
    const list = element('div'),
      add = element('button', 'Add color stop');
    list.className = 'rf-stops';
    add.type = 'button';
    box.append(list, add);
    let seenLength = -1;
    function edit(i, patch) {
      const stops = copy(state.palette);
      Object.assign(stops[i], patch);
      change({ palette: stops });
    }
    add.onclick = () => {
      const stops = copy(state.palette);
      let idx = 1;
      for (let i = 2; i < stops.length; i++)
        if (stops[i].at - stops[i - 1].at > stops[idx].at - stops[idx - 1].at) idx = i;
      const at = (stops[idx].at + stops[idx - 1].at) / 2;
      const color =
        '#' +
        colorAt(stops, at)
          .map((x) => x.toString(16).padStart(2, '0'))
          .join('');
      stops.splice(idx, 0, { at, color });
      change({ palette: stops });
    };
    bindings.push((s) => {
      if (seenLength !== s.palette.length) {
        list.replaceChildren();
        seenLength = s.palette.length;
        s.palette.forEach((stop, i) => {
          const line = element('div'),
            color = element('input'),
            pos = element('input'),
            del = element('button', 'Remove');
          line.className = 'rf-stop';
          color.type = 'color';
          color.setAttribute('aria-label', 'Color stop ' + (i + 1));
          pos.type = 'number';
          pos.setAttribute('aria-label', 'Position of stop ' + (i + 1) + ' in percent');
          pos.step = '0.1';
          pos.disabled = i === 0 || i === s.palette.length - 1;
          del.type = 'button';
          del.disabled = pos.disabled;
          del.setAttribute('aria-label', 'Remove stop ' + (i + 1));
          color.oninput = () => edit(i, { color: color.value });
          pos.onchange = () => edit(i, { at: pos.valueAsNumber / 100 });
          del.onclick = () => change({ palette: state.palette.filter((_, j) => i !== j) });
          line.append(color, pos, element('span', '%'), del);
          list.append(line);
        });
      }
      [...list.children].forEach((line, i) => {
        const [color, pos] = line.querySelectorAll('input');
        color.value = s.palette[i].color;
        pos.value = Number((s.palette[i].at * 100).toFixed(2));
        pos.min = (s.palette[i - 1]?.at ?? 0) * 100 + 0.01;
        pos.max = (s.palette[i + 1]?.at ?? 1) * 100 - 0.01;
      });
      add.disabled = s.palette.length >= 8;
    });
  }
  return {
    root,
    bindings,
    cleanups,
    group,
    row,
    range,
    select,
    check,
    starters,
    palette,
    change,
    sync,
    get: () => state,
    dispose() {
      for (const cleanup of cleanups) cleanup();
      root.remove();
      message.remove();
    },
  };
}

// Keyboard and number/range controls share the same state as pointer interaction.
export function dragSurface(form, box, name, preview, read, edit, wheel) {
  const pad = element('div'),
    marker = element('span');
  pad.className = 'rf-pad';
  pad.tabIndex = 0;
  pad.setAttribute('aria-label', name);
  pad.title = name;
  pad.append(marker);
  box.append(pad);
  function bind(target, absolute) {
    let start = null;
    const down = (e) => {
      if (e.button !== 0) return;
      start = [e.clientX, e.clientY, ...read(form.get())];
      target.setPointerCapture(e.pointerId);
      move(e);
    };
    const move = (e) => {
      if (!start) return;
      const b = target.getBoundingClientRect(),
        x = (e.clientX - b.left) / b.width,
        y = (e.clientY - b.top) / b.height;
      const xx = absolute ? x : start[2] + (e.clientX - start[0]) / b.width,
        yy = absolute ? y : start[3] + (e.clientY - start[1]) / b.height;
      edit(xx, yy);
    };
    const up = () => {
      start = null;
    };
    const zoom = (e) => {
      if (!wheel) return;
      e.preventDefault();
      wheel(Math.sign(e.deltaY));
    };
    const oldTouch = target.style.touchAction;
    target.style.touchAction = 'none';
    target.addEventListener('pointerdown', down);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    target.addEventListener('lostpointercapture', up);
    if (wheel) target.addEventListener('wheel', zoom, { passive: false });
    form.cleanups.push(() => {
      target.style.touchAction = oldTouch;
      target.removeEventListener('pointerdown', down);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('lostpointercapture', up);
      target.removeEventListener('wheel', zoom);
    });
  }
  bind(pad, true);
  if (preview) bind(preview, false);
  pad.onkeydown = (e) => {
    const step = e.shiftKey ? 0.005 : 0.025,
      [x, y] = read(form.get());
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[e.key];
    if (delta) {
      e.preventDefault();
      edit(x + delta[0], y + delta[1]);
    }
  };
  form.bindings.push((s) => {
    const [x, y] = read(s);
    marker.style.left = clamp(x, 0, 1) * 100 + '%';
    marker.style.top = clamp(y, 0, 1) * 100 + '%';
  });
}
export function targets(keys, limits, defaults) {
  return Object.entries(keys).map(([id, label]) => {
    const [min, max, step] = limits[id];
    return { id, label, min, max, step, default: defaults[id], value: (s) => s[id] };
  });
}
export function withMotion(base, channelList, animated) {
  if (!animated) return base;
  const result = { ...base };
  for (const target of channelList)
    if (Number.isFinite(animated[target.id]))
      result[target.id] = clamp(animated[target.id], target.min, target.max);
  return result;
}
