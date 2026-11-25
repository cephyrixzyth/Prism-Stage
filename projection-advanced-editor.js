import {
  patterns,
  regularMesh,
  validMesh,
  validPolygon,
  neutralColor,
  meshActive,
  meshDimensions,
  meshLines,
  resampleMesh,
  MIN_MESH_NODES,
  MAX_MESH_NODES,
} from './projection-advanced.js';

const asPercent = (x) => Math.round(x * 1000) / 10;
function options(select, names) {
  select.replaceChildren(...names.map(([value, label]) => new Option(label, value)));
}
export function advancedEditor(root, stage, output, changed, onStatus, cornerMatrix) {
  const section = document.createElement('section');
  section.className = 'mp-panel mp-advanced';
  section.innerHTML = `<h3>Surface calibration</h3>
    <div class="mp-adv-options"><label>Edit on preview<select data-extra="tool"><option value="perspective">Perspective corners</option><option value="mesh">Mesh warp</option><option value="mask">Polygon masks</option></select></label>
    <label>Output test pattern<select data-extra="pattern"></select></label></div>
    <div class="mp-extra-sub" data-extra="mesh-tools"><label class="mp-check"><input type="checkbox" data-extra="use-mesh">Enable mesh</label>
    <label>Horizontal nodes<select data-extra="mesh-columns"></select></label><label>Vertical nodes<select data-extra="mesh-rows"></select></label>
    <button data-extra="resize-mesh" type="button">Resize mesh</button><button data-extra="reset-mesh" type="button">Reset mesh</button></div>
    <div class="mp-extra-sub" data-extra="mask-tools"><label>Mask<select data-extra="mask"></select></label><label>Mode<select data-extra="type"><option value="exclude">Exclude area</option><option value="include">Include area</option></select></label>
    <button type="button" data-extra="new-mask">Add mask</button><button type="button" data-extra="delete-mask">Remove mask</button></div>
    <div class="mp-extra-sub" data-extra="point-tools"><label>Point<select data-extra="point"></select></label><label>X %<input data-extra="x" type="number" step=".1" min="0" max="100"></label><label>Y %<input data-extra="y" type="number" step=".1" min="0" max="100"></label>
    <button type="button" data-extra="insert">Insert point</button><button type="button" data-extra="remove">Remove point</button></div>
    <details><summary>Output color</summary><div class="mp-tone"></div><button type="button" data-extra="reset-tone">Reset color</button></details>`;
  root.append(section);
  const get = (k) => section.querySelector('[data-extra="' + k + '"]'),
    tool = get('tool');
  const overlay = document.createElement('div');
  overlay.className = 'mp-extra-overlay';
  stage.append(overlay);
  const lines = document.createElement('canvas');
  overlay.append(lines);
  const lineCtx = lines.getContext('2d');
  const handles = document.createElement('div');
  overlay.append(handles);
  options(get('pattern'), Object.entries(patterns));
  const counts = Array.from({ length: MAX_MESH_NODES - MIN_MESH_NODES + 1 }, (_, i) => {
    const n = i + MIN_MESH_NODES;
    return [n, String(n)];
  });
  const columnsInput = get('mesh-columns'),
    rowsInput = get('mesh-rows');
  options(columnsInput, counts);
  options(rowsInput, counts);
  const tone = section.querySelector('.mp-tone');
  for (const [key, title] of Object.entries({
    brightness: 'Brightness',
    gamma: 'Gamma',
    red: 'Red gain',
    green: 'Green gain',
    blue: 'Blue gain',
  })) {
    const label = document.createElement('label'),
      caption = document.createElement('span'),
      value = document.createElement('output'),
      range = document.createElement('input');
    range.type = 'range';
    range.min = key === 'gamma' ? 0.25 : 0;
    range.max = key === 'gamma' ? 4 : 2;
    range.step = 0.01;
    range.dataset.tone = key;
    range.setAttribute('aria-label', title);
    caption.textContent = title;
    label.append(caption, range, value);
    tone.append(label);
    range.oninput = () => {
      output().tone[key] = range.valueAsNumber;
      value.value = range.value;
      changed();
    };
  }
  let maskIndex = 0,
    pointIndex = 0,
    drag = null;
  function points() {
    const o = output();
    if (tool.value === 'mesh' && meshActive(o)) return o.mesh;
    if (tool.value === 'mask') return o.masks[maskIndex]?.points;
    return null;
  }
  const m = () => cornerMatrix(output().corners, 1, 1);
  function screen([u, v], h) {
    const z = h[3] * u + h[7] * v + 1;
    return [(h[0] * u + h[4] * v + h[12]) / z, (h[1] * u + h[5] * v + h[13]) / z];
  }
  function undo(x, y) {
    const h = m(),
      a = h[0] - x * h[3],
      b = h[4] - x * h[7],
      c = h[1] - y * h[3],
      d = h[5] - y * h[7];
    const x0 = x - h[12],
      y0 = y - h[13],
      det = a * d - b * c;
    return [(d * x0 - b * y0) / det, (a * y0 - c * x0) / det].map((v) => Math.min(1, Math.max(0, v)));
  }
  function draw() {
    const p = points() || [];
    overlay.hidden = tool.value === 'perspective';
    stage.querySelectorAll('[data-pin]').forEach((pin) => {
      pin.hidden = tool.value !== 'perspective';
    });
    if (overlay.hidden) return;
    const rect = stage.getBoundingClientRect(),
      w = Math.max(1, Math.round(rect.width)),
      h = Math.max(1, Math.round(rect.height));
    if (lines.width !== w || lines.height !== h) {
      lines.width = w;
      lines.height = h;
    }
    const matrix = m(),
      s = p.map((point) => screen(point, matrix));
    lineCtx.clearRect(0, 0, w, h);
    lineCtx.strokeStyle = '#efbd7d';
    lineCtx.lineWidth = 1.35;
    lineCtx.setLineDash([5, 3]);
    const drawLine = (indices) => {
      lineCtx.beginPath();
      indices.forEach((i, n) => {
        if (n) lineCtx.lineTo(s[i][0] * w, s[i][1] * h);
        else lineCtx.moveTo(s[i][0] * w, s[i][1] * h);
      });
      lineCtx.stroke();
    };
    if (s.length && tool.value === 'mesh')
      for (const line of meshLines(...meshDimensions(output()))) drawLine(line);
    else if (s.length) drawLine([...s.keys(), 0]);
    if (handles.childElementCount !== p.length) {
      handles.replaceChildren(
        ...p.map((_, i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.vertex = i;
          b.setAttribute('aria-label', 'Move calibration point ' + (i + 1));
          return b;
        }),
      );
    }
    [...handles.children].forEach((b, i) => {
      b.style.left = s[i][0] * 100 + '%';
      b.style.top = s[i][1] * 100 + '%';
      b.setAttribute('aria-pressed', String(i === pointIndex));
    });
    if (p[pointIndex]) {
      get('x').value = asPercent(p[pointIndex][0]);
      get('y').value = asPercent(p[pointIndex][1]);
      get('point').value = pointIndex;
    }
  }
  function sync() {
    const o = output();
    const [columns, rows] = meshDimensions(o);
    maskIndex = Math.min(Math.max(0, maskIndex), Math.max(0, o.masks.length - 1));
    const p = points() || [];
    pointIndex = Math.min(pointIndex, Math.max(0, p.length - 1));
    get('pattern').value = o.pattern;
    get('use-mesh').checked = meshActive(o);
    columnsInput.value = columns;
    rowsInput.value = rows;
    columnsInput.disabled = rowsInput.disabled = get('reset-mesh').disabled = !meshActive(o);
    syncResizeButton();
    get('mesh-tools').hidden = tool.value !== 'mesh';
    get('mask-tools').hidden = tool.value !== 'mask';
    get('point-tools').hidden = tool.value === 'perspective' || !p.length;
    options(
      get('mask'),
      o.masks.length ? o.masks.map((m, i) => [i, 'Mask ' + (i + 1)]) : [['', 'No masks']],
    );
    get('mask').value = o.masks.length ? maskIndex : '';
    get('mask').disabled = !o.masks.length;
    get('type').disabled = !o.masks.length;
    get('delete-mask').disabled = !o.masks.length;
    get('new-mask').disabled = o.masks.length >= 4;
    if (o.masks.length) get('type').value = o.masks[maskIndex].type;
    options(
      get('point'),
      p.map((_, i) => [
        i,
        tool.value === 'mesh'
          ? 'Row ' + (Math.floor(i / columns) + 1) + ' · column ' + ((i % columns) + 1)
          : 'Vertex ' + (i + 1),
      ]),
    );
    get('insert').hidden = get('remove').hidden = tool.value !== 'mask';
    get('insert').disabled = p.length >= 12;
    get('remove').disabled = p.length <= 3;
    tone.querySelectorAll('[data-tone]').forEach((input) => {
      input.value = o.tone[input.dataset.tone];
      input.nextElementSibling.value = input.value;
    });
    const caption = root.querySelector('.mp-caption > :last-child');
    caption.textContent =
      tool.value === 'mesh'
        ? meshActive(o)
          ? 'Drag a vertex or select its row and column below.'
          : 'Enable the mesh to shape this output.'
        : tool.value === 'mask'
          ? 'Drag a polygon vertex to change the mask.'
          : 'Drag a corner to align the image.';
    draw();
  }
  function move(i, p) {
    const pts = points();
    if (!pts || !p.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) return false;
    const next = pts.map((q) => [...q]);
    next[i] = p;
    if (tool.value === 'mesh') {
      if (!validMesh(next, ...meshDimensions(output()))) return false;
      output().mesh = next;
    } else {
      if (!validPolygon(next)) return false;
      output().masks[maskIndex].points = next;
    }
    pointIndex = i;
    draw();
    changed();
    return true;
  }
  tool.onchange = () => {
    pointIndex = 0;
    sync();
  };
  get('pattern').onchange = (e) => {
    output().pattern = e.target.value;
    changed();
  };
  get('use-mesh').onchange = (e) => {
    const o = output(),
      size = meshDimensions(o);
    if (e.target.checked) {
      o.mesh ??= regularMesh(...size);
      delete o.meshBypassed;
    } else o.meshBypassed = true;
    pointIndex = centerNode(size);
    sync();
    changed();
  };
  function centerNode([columns, rows]) {
    return Math.floor(rows / 2) * columns + Math.floor(columns / 2);
  }
  function syncResizeButton() {
    const o = output(),
      [columns, rows] = meshDimensions(o);
    get('resize-mesh').disabled =
      !meshActive(o) || (+columnsInput.value === columns && +rowsInput.value === rows);
  }
  columnsInput.onchange = rowsInput.onchange = syncResizeButton;
  get('resize-mesh').onclick = () => {
    const o = output(),
      from = meshDimensions(o),
      to = [+columnsInput.value, +rowsInput.value];
    try {
      o.mesh = resampleMesh(o.mesh, from, to);
    } catch (error) {
      onStatus(error.message);
      return;
    }
    o.meshSize = to;
    const x = (pointIndex % from[0]) / (from[0] - 1),
      y = Math.floor(pointIndex / from[0]) / (from[1] - 1);
    pointIndex = Math.round(y * (to[1] - 1)) * to[0] + Math.round(x * (to[0] - 1));
    sync();
    changed();
  };
  get('reset-mesh').onclick = () => {
    const o = output(),
      size = meshDimensions(o);
    o.mesh = regularMesh(...size);
    pointIndex = centerNode(size);
    sync();
    changed();
  };
  get('mask').onchange = (e) => {
    maskIndex = +e.target.value;
    pointIndex = 0;
    sync();
  };
  get('type').onchange = (e) => {
    output().masks[maskIndex].type = e.target.value;
    changed();
  };
  get('new-mask').onclick = () => {
    output().masks.push({
      type: 'exclude',
      points: [
        [0.28, 0.28],
        [0.72, 0.28],
        [0.72, 0.72],
        [0.28, 0.72],
      ],
    });
    maskIndex = output().masks.length - 1;
    pointIndex = 0;
    sync();
    changed();
  };
  get('delete-mask').onclick = () => {
    output().masks.splice(maskIndex, 1);
    pointIndex = 0;
    sync();
    changed();
  };
  get('insert').onclick = () => {
    const v = points(),
      a = v[pointIndex],
      b = v[(pointIndex + 1) % v.length];
    const next = [...v];
    next.splice(pointIndex + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    if (validPolygon(next)) {
      output().masks[maskIndex].points = next;
      pointIndex++;
      sync();
      changed();
    }
  };
  get('remove').onclick = () => {
    const v = points().filter((_, i) => i !== pointIndex);
    if (validPolygon(v)) {
      output().masks[maskIndex].points = v;
      pointIndex = 0;
      sync();
      changed();
    } else onStatus('Removing this point would cross the polygon edges.');
  };
  get('point').onchange = (e) => {
    pointIndex = +e.target.value;
    draw();
  };
  get('x').onchange = get('y').onchange = (e) => {
    const next = [...points()[pointIndex]];
    next[e.target === get('x') ? 0 : 1] = e.target.valueAsNumber / 100;
    if (!move(pointIndex, next)) {
      draw();
      onStatus('Keep mesh cells and polygon edges from crossing.');
    }
  };
  get('reset-tone').onclick = () => {
    output().tone = neutralColor();
    sync();
    changed();
  };
  handles.onpointerdown = (e) => {
    const b = e.target.closest('[data-vertex]');
    if (!b) return;
    e.preventDefault();
    pointIndex = +b.dataset.vertex;
    b.focus();
    drag = { i: pointIndex, id: e.pointerId };
    handles.setPointerCapture(e.pointerId);
    draw();
  };
  handles.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const rect = stage.getBoundingClientRect();
    move(drag.i, undo((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height));
  };
  handles.onpointerup = handles.onpointercancel = () => {
    drag = null;
  };
  handles.onkeydown = (e) => {
    const b = e.target.closest('[data-vertex]'),
      dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!b || !dir) return;
    e.preventDefault();
    const i = +b.dataset.vertex,
      step = e.shiftKey ? 0.001 : 0.01;
    move(
      i,
      points()[i].map((x, j) => Math.max(0, Math.min(1, x + step * dir[j]))),
    );
  };
  const observer = new ResizeObserver(draw);
  observer.observe(stage);
  return {
    sync,
    draw,
    dispose: () => {
      observer.disconnect();
      overlay.remove();
      section.remove();
    },
  };
}
