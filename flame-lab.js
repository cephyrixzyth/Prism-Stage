import { CAMERA_FIELDS, defaultBinding } from './flame-spatial.js';
import { defaultExpression, expressionParams, validateExpression } from './flame-lab-expression.js';
import { FLAME_VARIATIONS } from './flame-import.js';
import {
  IDENTITY,
  PALETTES,
  RECIPE_NAMES,
  changeTransformOrder,
  exportFlameXml,
  gradient,
  hasFlameExpressions,
  importFlameXml,
  mutateFlame,
  newTransform,
  starter,
  validateFlameLab,
} from './flame-lab-model.js';
import { createLabPlayer, motionTargets, renderFlameStill } from './flame-lab-render.js';

export { exportFlameXml, importFlameXml, renderFlameStill };
const clone = (value) => structuredClone(value);
function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function field(title, input) {
  const label = el('label');
  label.className = 'fl-field';
  label.append(el('span', title), input);
  input.setAttribute('aria-label', title);
  return label;
}
function button(text, fn, disabled = false) {
  const b = el('button', text);
  b.type = 'button';
  b.disabled = disabled;
  b.onclick = fn;
  return b;
}
function row(...children) {
  const b = el('div');
  b.className = 'fl-row';
  b.append(...children);
  return b;
}
function choice(title, entries, selected, fn) {
  const select = el('select');
  for (const [v, t] of entries) {
    const option = el('option', t);
    option.value = v;
    select.append(option);
  }
  select.value = String(selected);
  select.onchange = () => fn(select.value);
  return field(title, select);
}
function editable(title, value, callback, opts = {}) {
  const input = el('input');
  input.type = opts.type ?? 'number';
  input.value = value;
  if (input.type === 'number') {
    input.step = opts.step ?? 'any';
    if (opts.min !== undefined) input.min = opts.min;
    if (opts.max !== undefined) input.max = opts.max;
  }
  if (input.type === 'text') input.maxLength = 120;
  input.onchange = () => callback(input.type === 'number' ? input.valueAsNumber : input.value);
  input.dataset.flFocus = title;
  return field(title, input);
}
function download(blob, filename) {
  const anchor = el('a'),
    url = URL.createObjectURL(blob);
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const shortFile = (name) => name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) || 'flame';
function css() {
  if (document.head.querySelector('link[data-flame-lab]')) return;
  const link = el('link');
  link.rel = 'stylesheet';
  link.href = new URL('./flame-lab.css', import.meta.url);
  link.dataset.flameLab = '';
  document.head.append(link);
}
function mountEditor(host, settings, onEdit) {
  css();
  let state = validateFlameLab(settings),
    li = 0,
    xi = 0,
    si = 0,
    affine = 'coefs',
    bindingPoint = 0,
    finalSelected = false,
    disposed = false;
  let mutationSeed = 1234,
    mutationStrength = 0.45,
    batchIndex = -1,
    mutationEpoch = 0,
    buildingBatch = false;
  const batches = [];
  let history = [],
    future = [],
    pane = 0,
    worldRadius = 2,
    stillBusy = false,
    stillToken = 0;
  const root = el('div');
  root.className = 'fl-editor';
  host.replaceChildren(root);
  const body = el('div'),
    status = el('div');
  status.className = 'fl-status';
  status.setAttribute('role', 'status');
  root.append(body, status);
  function note(message) {
    status.textContent = message;
  }
  function selection() {
    li = Math.min(li, state.layers.length - 1);
    const l = state.layers[li];
    xi = Math.min(xi, l.transforms.length - 1);
    si = Math.min(si, l.gradient.length - 1);
    if (!l.final) finalSelected = false;
    return { layer: l, form: finalSelected ? l.final : l.transforms[xi], stop: l.gradient[si] };
  }
  const formIn = (s) => (finalSelected ? s.layers[li].final : s.layers[li].transforms[xi]);
  function record(old) {
    history.push(old);
    if (history.length > 40) history.shift();
    future = [];
  }
  function apply(next, remember = true, redraw = true) {
    const old = state;
    try {
      next = validateFlameLab(next);
      onEdit(clone(next));
    } catch (e) {
      note(e.message);
      if (redraw) draw();
      return false;
    }
    if (remember) record(old);
    // Finished batches are snapshots and can be revisited after a draft edit.
    // An in-flight render should never replace the gallery after the source changes.
    mutationEpoch++;
    buildingBatch = false;
    state = next;
    selection();
    note('');
    if (redraw) draw();
    return true;
  }
  function edit(fn) {
    const next = clone(state);
    try {
      fn(next);
    } catch (e) {
      note(e.message);
      draw();
      return;
    }
    apply(next);
  }
  function rewind(from, to) {
    if (!from.length) return;
    const next = from[from.length - 1],
      old = state;
    if (apply(next, false, false)) {
      from.pop();
      to.push(old);
      draw();
    }
  }
  function addLayer(duplicate) {
    if (state.layers.length >= 8) return;
    const next = clone(state),
      l = duplicate ? clone(next.layers[li]) : starter((li + 1) % 3).layers[0];
    l.name = duplicate ? l.name.slice(0, 105) + ' copy' : 'Layer ' + (next.layers.length + 1);
    next.layers.splice(li + 1, 0, l);
    li++;
    xi = si = 0;
    finalSelected = false;
    apply(next);
  }
  function transformOp(kind) {
    const next = clone(state),
      l = next.layers[li],
      n = l.transforms.length;
    const order = l.transforms.map((_, i) => i);
    if (kind === 'add' || kind === 'duplicate') {
      order.splice(xi + 1, 0, kind === 'add' ? null : xi);
      xi++;
    }
    if (kind === 'remove') {
      order.splice(xi, 1);
      xi = Math.min(xi, n - 2);
    }
    if (kind === 'up' || kind === 'down') {
      const dest = xi + (kind === 'up' ? -1 : 1);
      [order[xi], order[dest]] = [order[dest], order[xi]];
      xi = dest;
    }
    changeTransformOrder(l, order);
    if (kind === 'duplicate') l.transforms[xi].name = l.transforms[xi].name.slice(0, 105) + ' copy';
    finalSelected = false;
    apply(next);
  }
  function section(name) {
    const h = el('h4', name);
    h.className = 'fl-heading';
    return h;
  }
  function mutationAt(batch, index) {
    return mutateFlame(batch.source, (batch.seed + 104729 * index) >>> 0, batch.strength);
  }
  function mutationImage(settings) {
    const thumb = document.createElement('canvas');
    thumb.width = 230;
    thumb.height = 132;
    const player = createLabPlayer(thumb, settings);
    try {
      for (let frame = 0; frame < 4; frame++) {
        player.render(0, { scale: 0.5, intensity: 0.5, motion: 0 }, {});
      }
      return thumb.toDataURL('image/webp', 0.84);
    } finally {
      player.dispose();
    }
  }
  function visitBatch(index) {
    batchIndex = index;
    mutationSeed = batches[index].seed;
    mutationStrength = batches[index].strength;
    note('');
    draw();
  }
  async function generateBatch(source, sourceLabel) {
    const token = ++mutationEpoch;
    const batch = {
      source: clone(source),
      sourceLabel,
      seed: mutationSeed,
      strength: mutationStrength,
      reference: '',
      thumbnails: [],
      selected: 0,
    };
    batch.source.morph = { amount: 0, endLayers: null };
    buildingBatch = true;
    draw();
    note('Rendering mutation previews…');
    try {
      // One flame at a time, including the parent. Recalling a batch reuses these pixels.
      for (let i = -1; i < 6; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (disposed || token !== mutationEpoch) return;
        if (i < 0) batch.reference = mutationImage(batch.source);
        else batch.thumbnails.push(mutationImage(mutationAt(batch, i)));
      }
      batches.splice(batchIndex + 1, batches.length, batch);
      if (batches.length > 8) batches.shift();
      batchIndex = batches.length - 1;
    } catch (error) {
      note('Could not render this batch. ' + error.message);
      return;
    } finally {
      if (!disposed && token === mutationEpoch) {
        buildingBatch = false;
        draw();
      }
    }
    note('Six variations ready.');
  }
  function comparisonImage(src, caption) {
    const figure = el('figure'),
      img = el('img');
    img.src = src;
    img.alt = caption;
    figure.append(img, el('figcaption', caption));
    return figure;
  }
  function draw() {
    if (disposed) return;
    const focus = document.activeElement?.dataset.flFocus;
    const { layer, form, stop } = selection();
    const contents = el('div');
    const nav = el('div');
    nav.className = 'fl-tabs';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Flame tools');
    ['Transforms', 'Layers & color', 'Camera & file', 'Morph & mutate'].forEach((s, i) => {
      const b = button(s, () => {
        pane = i;
        draw();
      });
      b.setAttribute('aria-pressed', String(pane === i));
      nav.append(b);
    });
    contents.append(nav);
    const historyRow = row(
      button('Undo', () => rewind(history, future), !history.length),
      button('Redo', () => rewind(future, history), !future.length),
    );
    historyRow.classList.add('fl-history');
    if (pane === 0) {
      const selected = choice(
        'Layer',
        state.layers.map((l, i) => [i, l.name]),
        li,
        (v) => {
          li = +v;
          xi = si = 0;
          finalSelected = false;
          draw();
        },
      );
      const entries = layer.transforms.map((f, j) => [
        String(j),
        String(j + 1).padStart(2, '0') + ' · ' + f.name,
      ]);
      if (layer.final) entries.push(['final', 'Final · ' + layer.final.name]);
      const picker = choice('Transform', entries, finalSelected ? 'final' : String(xi), (v) => {
        finalSelected = v === 'final';
        if (!finalSelected) xi = +v;
        draw();
      });
      contents.append(
        row(selected, picker),
        row(
          button('Add transform', () => transformOp('add'), layer.transforms.length >= 64),
          button(
            'Duplicate',
            () => transformOp('duplicate'),
            finalSelected || layer.transforms.length >= 64,
          ),
          button('Move up', () => transformOp('up'), finalSelected || xi === 0),
          button(
            'Move down',
            () => transformOp('down'),
            finalSelected || xi === layer.transforms.length - 1,
          ),
          button('Remove', () => transformOp('remove'), finalSelected || layer.transforms.length === 1),
        ),
      );
      contents.append(
        row(
          editable('Transform name', form.name, (v) => edit((s) => (formIn(s).name = v)), {
            type: 'text',
          }),
          ...(!finalSelected
            ? [
                editable('Selection weight', form.weight, (v) => edit((s) => (formIn(s).weight = v)), {
                  min: 0,
                  step: 0.05,
                }),
              ]
            : []),
          editable('Color index', form.color, (v) => edit((s) => (formIn(s).color = v)), {
            min: 0,
            max: 1,
            step: 0.01,
          }),
          editable('Color speed', form.speed, (v) => edit((s) => (formIn(s).speed = v)), {
            min: 0,
            max: 1,
            step: 0.01,
          }),
        ),
      );
      const stage = choice(
        'Affine stage',
        [
          ['coefs', 'Pre-affine'],
          ['post', 'Post-affine'],
          ['yzCoefs', 'YZ pre-affine'],
          ['yzPost', 'YZ post-affine'],
          ['zxCoefs', 'XZ pre-affine'],
          ['zxPost', 'XZ post-affine'],
        ],
        affine,
        (v) => {
          affine = v;
          draw();
        },
      );
      const zoom = choice(
        'Grid radius',
        [
          [0.5, '±0.5'],
          [1, '±1'],
          [2, '±2'],
          [4, '±4'],
          [8, '±8'],
          [16, '±16'],
        ],
        worldRadius,
        (v) => {
          worldRadius = +v;
          draw();
        },
      );
      contents.append(
        section('Affine triangle'),
        row(
          stage,
          zoom,
          button('Reset affine', () => edit((s) => (formIn(s)[affine] = [...IDENTITY]))),
        ),
      );
      const canvas = el('canvas');
      canvas.width = 640;
      canvas.height = 320;
      canvas.className = 'fl-triangle';
      canvas.setAttribute(
        'aria-label',
        'Affine triangle. Drag the origin or either basis handle. Edit the six numbers below for keyboard input.',
      );
      const nums = row();
      nums.classList.add('fl-matrix');
      const [axisA, axisB] = planeAxes();
      [
        axisA + ' axis ' + axisA,
        axisA + ' axis ' + axisB,
        axisB + ' axis ' + axisA,
        axisB + ' axis ' + axisB,
        'Origin ' + axisA,
        'Origin ' + axisB,
      ].forEach((key, i) =>
        nums.append(
          editable(
            key,
            (form[affine] ?? IDENTITY)[i],
            (v) => edit((s) => ((formIn(s)[affine] ??= [...IDENTITY])[i] = v)),
            {
              step: 0.001,
            },
          ),
        ),
      );
      contents.append(
        canvas,
        el('p', 'Drag O to move the triangle. Drag either axis to scale, rotate or shear it.'),
        nums,
      );
      attachTriangle(canvas, nums);
      showOrbitGuide(contents, form);
      contents.append(section('Variation mix'));
      form.variations.forEach(([key, v, params], i) => {
        const names = FLAME_VARIATIONS.filter(
          (n) => n === key || !form.variations.some((pair) => pair[0] === n),
        ).map((n) => [n, n]);
        contents.append(
          row(
            choice('Variation ' + (i + 1), names, key, (newKey) =>
              edit((s) => (formIn(s).variations[i] = [newKey, v])),
            ),
            editable(
              'Variation weight ' + (i + 1),
              v,
              (n) => edit((s) => (formIn(s).variations[i][1] = n)),
              { step: 0.05 },
            ),
            button(
              'Remove variation',
              () => edit((s) => formIn(s).variations.splice(i, 1)),
              form.variations.length === 1 && !form.expression?.weight,
            ),
          ),
        );
        if (params)
          contents.append(
            row(
              ...Object.entries(params).map(([name, current]) =>
                editable(
                  key + ' ' + name,
                  current,
                  (value) => edit((s) => (formIn(s).variations[i][2][name] = value)),
                  { step: name === 'power' ? 1 : 0.05 },
                ),
              ),
            ),
          );
      });
      contents.append(
        row(
          button(
            'Add variation',
            () =>
              edit((s) => {
                const xf = formIn(s),
                  name = FLAME_VARIATIONS.find((n) => !xf.variations.some((p) => p[0] === n));
                xf.variations.push([name, 0.25]);
              }),
            form.variations.length === FLAME_VARIATIONS.length,
          ),
          button(layer.final ? 'Remove final transform' : 'Add final transform', () => {
            const next = clone(state),
              l = next.layers[li];
            l.final = l.final
              ? null
              : { ...newTransform(0), name: 'Final transform', coefs: [...IDENTITY], speed: 0 };
            finalSelected = !!l.final;
            apply(next);
          }),
        ),
      );
      contents.append(section('Custom variation'));
      if (!form.expression) {
        contents.append(
          button('Add variation expression', () =>
            edit((s) => {
              formIn(s).expression = defaultExpression();
            }),
          ),
        );
      } else {
        const draft = clone(form.expression);
        const message = el('p');
        message.setAttribute('role', 'status');
        const applyExpression = button('Apply expression', () => {
          if (inspect())
            edit((s) => {
              formIn(s).expression = draft;
            });
        });
        function inspect() {
          try {
            validateExpression(draft);
          } catch (error) {
            message.textContent = error.message;
            applyExpression.disabled = true;
            return false;
          }
          const changed = JSON.stringify(draft) !== JSON.stringify(form.expression);
          message.textContent = changed ? 'Ready to apply.' : '';
          applyExpression.disabled = !changed;
          return true;
        }
        contents.append(
          el(
            'p',
            'Write X and Y from the incoming x, y and z. Add a Z expression for depth, or leave it blank for zero contribution. Each axis also accepts r, r2, theta, pi and local parameters a–d.',
          ),
        );
        for (const axis of ['x', 'y', 'z']) {
          const input = el('textarea');
          input.value = draft[axis] ?? '';
          if (axis === 'z') input.placeholder = 'Optional · zero contribution';
          input.rows = 2;
          input.maxLength = 480;
          input.spellcheck = false;
          input.oninput = () => {
            if (axis === 'z' && !input.value.trim()) delete draft.z;
            else draft[axis] = input.value;
            inspect();
          };
          contents.append(field(axis.toUpperCase() + ' expression', input));
        }
        function programNumber(label, key, object) {
          const input = el('input');
          input.type = 'number';
          input.min = '-1000';
          input.max = '1000';
          input.step = 'any';
          input.value = object[key];
          input.oninput = () => {
            object[key] = input.valueAsNumber;
            inspect();
          };
          return field(label, input);
        }
        contents.append(
          programNumber('Expression weight', 'weight', draft),
          row(...expressionParams.map((k) => programNumber('Parameter ' + k, k, draft.params))),
          row(
            applyExpression,
            button('Remove expression', () =>
              edit((s) => {
                const xf = formIn(s);
                if (!xf.variations.some((pair) => pair[1] !== 0)) {
                  const linear = xf.variations.find((pair) => pair[0] === 'linear');
                  if (linear) linear[1] = 1;
                  else xf.variations.push(['linear', 1]);
                }
                delete xf.expression;
              }),
            ),
          ),
          message,
        );
        const help = el('details');
        help.append(
          el('summary', 'Expression syntax'),
          el(
            'p',
            'Use +, − (typed as -), *, /, parentheses, sin, cos, atan, atan2, abs, sqrt, floor, fract, min, max and hypot. Angles are radians. Each axis allows 480 characters and 128 tokens. Apply edits before changing transforms.',
          ),
        );
        contents.append(help);
        inspect();
      }
      if (!finalSelected) {
        const details = el('details'),
          summary = el('summary', 'Next-transform weights');
        details.append(
          summary,
          el(
            'p',
            'Multiply each destination weight after this transform. A value of 0 excludes that destination.',
          ),
        );
        layer.transforms.forEach((f, j) =>
          details.append(
            editable(
              'To ' + (j + 1) + ' · ' + f.name,
              form.chaos?.[j] ?? 1,
              (v) =>
                edit((s) => {
                  const xf = formIn(s);
                  xf.chaos ??= s.layers[li].transforms.map(() => 1);
                  xf.chaos[j] = v;
                }),
              { min: 0, step: 0.05 },
            ),
          ),
        );
        details.dataset.flDetail = 'chaos';
        contents.append(details);
      }
    } else if (pane === 1) {
      contents.append(
        section('Layer stack'),
        choice(
          'Layer',
          state.layers.map((l, i) => [i, (l.visible ? '' : 'Hidden · ') + l.name]),
          li,
          (v) => {
            li = +v;
            xi = si = 0;
            finalSelected = false;
            draw();
          },
        ),
      );
      const nextLayer = (delta) => {
        const next = clone(state);
        [next.layers[li], next.layers[li + delta]] = [next.layers[li + delta], next.layers[li]];
        li += delta;
        apply(next);
      };
      contents.append(
        row(
          button('Add layer', () => addLayer(false), state.layers.length >= 8),
          button('Duplicate layer', () => addLayer(true), state.layers.length >= 8),
          button('Move layer up', () => nextLayer(-1), li === 0),
          button('Move layer down', () => nextLayer(1), li === state.layers.length - 1),
          button(
            'Remove layer',
            () => {
              const next = clone(state);
              next.layers.splice(li, 1);
              li = Math.max(0, li - 1);
              xi = si = 0;
              finalSelected = false;
              apply(next);
            },
            state.layers.length === 1,
          ),
        ),
      );
      contents.append(
        row(
          editable('Layer name', layer.name, (v) => edit((s) => (s.layers[li].name = v)), {
            type: 'text',
          }),
          editable('Opacity', layer.opacity, (v) => edit((s) => (s.layers[li].opacity = v)), {
            min: 0,
            max: 1,
            step: 0.05,
          }),
          button(layer.visible ? 'Hide layer' : 'Show layer', () =>
            edit((s) => (s.layers[li].visible = !s.layers[li].visible)),
          ),
        ),
      );
      contents.append(section('Gradient'));
      const strip = el('div');
      strip.className = 'fl-ramp';
      const stops = layer.gradient.map((s) => s.color + ' ' + s.position * 100 + '%');
      strip.style.background =
        stops.length > 1 ? 'linear-gradient(90deg,' + stops.join(',') + ')' : layer.gradient[0].color;
      contents.append(
        strip,
        choice(
          'Gradient stop',
          layer.gradient.map((p, i) => [
            i,
            String(i + 1) + ' · ' + Math.round(p.position * 100) + '% · ' + p.color,
          ]),
          si,
          (v) => {
            si = +v;
            draw();
          },
        ),
      );
      contents.append(
        row(
          editable(
            'Stop color',
            stop.color,
            (v) => edit((s) => (s.layers[li].gradient[si].color = v)),
            { type: 'color' },
          ),
          editable(
            'Stop position',
            stop.position,
            (v) => {
              const next = clone(state);
              next.layers[li].gradient[si].position = v;
              if (apply(next, true, false))
                si = state.layers[li].gradient.findIndex((s) => s.position === v);
              draw();
            },
            { min: 0, max: 1, step: 0.001 },
          ),
          button(
            'Add stop',
            () => {
              const next = clone(state),
                stops = next.layers[li].gradient;
              const gaps = [0, ...stops.map((s) => s.position), 1];
              let j = 0;
              for (let i = 1; i < gaps.length - 1; i++)
                if (gaps[i + 1] - gaps[i] > gaps[j + 1] - gaps[j]) j = i;
              const position = (gaps[j] + gaps[j + 1]) / 2;
              stops.push({ position, color: stop.color });
              if (apply(next, true, false))
                si = state.layers[li].gradient.findIndex((s) => s.position === position);
              draw();
            },
            layer.gradient.length >= 256,
          ),
          button(
            'Remove stop',
            () => edit((s) => s.layers[li].gradient.splice(si, 1)),
            layer.gradient.length === 1,
          ),
        ),
      );
      contents.append(
        row(
          choice(
            'Replace gradient',
            [['', 'Choose palette…'], ...Object.keys(PALETTES).map((n) => [n, n])],
            '',
            (v) => {
              if (v) {
                si = 0;
                edit((s) => (s.layers[li].gradient = gradient(PALETTES[v])));
              }
            },
          ),
          button('Reverse gradient', () => {
            si = layer.gradient.length - 1 - si;
            edit(
              (s) =>
                (s.layers[li].gradient = s.layers[li].gradient.map((p) => ({
                  ...p,
                  position: 1 - p.position,
                }))),
            );
          }),
        ),
      );
    } else if (pane === 2) {
      contents.append(
        section('Flame and camera'),
        editable('Flame name', state.name, (v) => edit((s) => (s.name = v)), { type: 'text' }),
        row(
          ...[
            ['x', 'Camera X'],
            ['y', 'Camera Y'],
            ['zoom', 'Camera zoom'],
            ['rotation', 'Camera rotation °'],
            ...CAMERA_FIELDS.map(([k, title]) => [k, title]),
          ].map(([key, title]) =>
            editable(title, state.camera[key] ?? 0, (v) => edit((s) => (s.camera[key] = v)), {
              step: key === 'rotation' ? 1 : 0.01,
            }),
          ),
        ),
        choice(
          'Planar variation depth',
          [
            ['off', 'Discard input Z'],
            ['on', 'Preserve input Z'],
          ],
          state.preserveZ ? 'on' : 'off',
          (v) =>
            edit((s) => {
              s.preserveZ = v === 'on';
            }),
        ),
      );
      contents.append(
        section('Tone'),
        row(
          editable('Gamma', state.tone.gamma, (v) => edit((s) => (s.tone.gamma = v)), {
            min: 0.01,
            max: 25,
            step: 0.05,
          }),
          editable('Brightness', state.tone.brightness, (v) => edit((s) => (s.tone.brightness = v)), {
            min: 0,
            step: 0.05,
          }),
          editable('Background', state.tone.background, (v) => edit((s) => (s.tone.background = v)), {
            type: 'color',
          }),
          editable('Random seed', state.seed, (v) => edit((s) => (s.seed = v)), {
            min: 0,
            max: 4294967295,
            step: 1,
          }),
        ),
      );
      contents.append(
        section('Recipes and exchange'),
        choice(
          'Load starter',
          [['', 'Choose a recipe…'], ...RECIPE_NAMES.map((n, i) => [i, n])],
          '',
          (v) => {
            if (v !== '') {
              li = xi = si = 0;
              finalSelected = false;
              apply(starter(+v));
            }
          },
        ),
      );
      const picker = el('input');
      picker.type = 'file';
      picker.accept = '.flame,.xml';
      picker.hidden = true;
      picker.onchange = async () => {
        const file = picker.files[0];
        if (!file) return;
        try {
          if (file.size > 1048576) throw Error('File exceeds 1 MiB.');
          const parsed = importFlameXml(await file.text());
          if (disposed) return;
          li = xi = si = 0;
          finalSelected = false;
          apply(parsed);
          note('Imported ' + file.name + '.');
        } catch (e) {
          note(e.message);
        }
      };
      contents.append(
        row(
          button('Import flame XML', () => picker.click()),
          button('Export flame XML', () => {
            try {
              download(
                new Blob([exportFlameXml(state)], { type: 'application/xml' }),
                shortFile(state.name) + '.flame',
              );
            } catch (error) {
              note(error.message);
            }
          }),
          ...(hasFlameExpressions(state)
            ? [
                button('Export Prism expression XML', () => {
                  try {
                    download(
                      new Blob([exportFlameXml(state, { prismExpressions: true })], {
                        type: 'application/xml',
                      }),
                      shortFile(state.name) + '.prism.flame',
                    );
                    note('Exported editable expressions for Prism.');
                  } catch (error) {
                    note(error.message);
                  }
                }),
              ]
            : []),
          picker,
        ),
      );
      contents.append(section('Still render'));
      const dim = el('select');
      for (const width of [960, 1920, 2560]) {
        const op = el('option', width + ' px');
        op.value = width;
        dim.append(op);
      }
      dim.value = '1920';
      const samples = el('select');
      for (const [v, title] of [
        [12, 'Draft · 12 samples/pixel'],
        [48, 'Fine · 48 samples/pixel'],
        [128, 'Print · 128 samples/pixel'],
      ]) {
        const op = el('option', title);
        op.value = v;
        samples.append(op);
      }
      samples.value = '48';
      const stillButton = button(
        'Render PNG',
        async () => {
          if (stillBusy) return;
          const token = ++stillToken,
            snap = clone(state),
            w = Number(dim.value),
            h = Math.max(16, Math.round((w * snap.size[1]) / snap.size[0]));
          stillBusy = true;
          draw();
          note('Sampling still…');
          try {
            const canvas = await renderFlameStill(
              snap,
              w,
              h,
              (p) => {
                if (!disposed && token === stillToken)
                  note('Sampling still · ' + Math.round(100 * p) + '%');
              },
              () => disposed || token !== stillToken,
              Number(samples.value),
            );
            const blob = await new Promise((resolve, reject) =>
              canvas.toBlob(
                (b) => (b ? resolve(b) : reject(Error('PNG encoding failed.'))),
                'image/png',
              ),
            );
            if (!disposed && token === stillToken) {
              download(blob, shortFile(snap.name) + '.png');
              note('PNG ready.');
            }
          } catch (e) {
            if (!disposed) note(e.message);
          } finally {
            if (token === stillToken) {
              stillBusy = false;
              if (!disposed) draw();
            }
          }
        },
        stillBusy,
      );
      contents.append(
        row(
          field('Still width', dim),
          field('Sampling quality', samples),
          stillButton,
          button(
            'Cancel still',
            () => {
              stillToken++;
              stillBusy = false;
              note('Still render canceled.');
              draw();
            },
            !stillBusy,
          ),
        ),
      );
    } else {
      const end = state.morph.endLayers,
        amount = state.morph.amount;
      contents.append(
        section('Start and end poses'),
        el(
          'p',
          'Capture the current transforms as an end pose, then edit the start. Swap poses to edit the captured endpoint. Add a Morph position track to animate the transition.',
        ),
      );
      const range = el('input');
      range.type = 'range';
      range.min = 0;
      range.max = 1;
      range.step = 0.005;
      range.value = amount;
      range.disabled = !end;
      const readout = el('output', Math.round(amount * 100) + '%');
      let before = null;
      range.oninput = () => {
        before ??= clone(state);
        const next = clone(state);
        next.morph.amount = Number(range.value);
        if (apply(next, false, false)) readout.textContent = Math.round(next.morph.amount * 100) + '%';
      };
      range.onchange = () => {
        if (before) {
          record(before);
          before = null;
          draw();
        }
      };
      contents.append(
        row(field('Morph position', range), readout),
        row(
          button(end ? 'Replace end with start' : 'Capture end pose', () =>
            edit((s) => {
              s.morph = { amount: 0, endLayers: clone(s.layers) };
            }),
          ),
          button(
            'Swap start and end',
            () =>
              edit((s) => {
                [s.layers, s.morph.endLayers] = [s.morph.endLayers, s.layers];
                s.morph.amount = 1 - s.morph.amount;
              }),
            !end,
          ),
          button('Clear end pose', () => edit((s) => (s.morph = { amount: 0, endLayers: null })), !end),
        ),
      );
      contents.append(
        section('Mutation gallery'),
        el(
          'p',
          'Compare the start pose with six seeded variations. Select one to refine it, apply it to the working flame, or save it as a separate file.',
        ),
      );
      contents.append(
        row(
          editable(
            'Mutation seed',
            mutationSeed,
            (v) => {
              if (Number.isInteger(v) && v >= 0 && v <= 4294967295) mutationSeed = v;
              draw();
            },
            { min: 0, max: 4294967295, step: 1 },
          ),
          editable(
            'Mutation strength',
            mutationStrength,
            (v) => {
              if (Number.isFinite(v)) mutationStrength = Math.max(0.01, Math.min(1, v));
              draw();
            },
            { min: 0.01, max: 1, step: 0.05 },
          ),
          button(
            'Generate variations',
            () => generateBatch(state, 'Start at generation'),
            buildingBatch,
          ),
        ),
      );
      const batch = batches[batchIndex];
      if (batch) {
        const navigation = row(
          button('Previous batch', () => visitBatch(batchIndex - 1), buildingBatch || batchIndex === 0),
          el('span', 'Batch ' + (batchIndex + 1) + ' of ' + batches.length),
          button(
            'Next batch',
            () => visitBatch(batchIndex + 1),
            buildingBatch || batchIndex === batches.length - 1,
          ),
        );
        navigation.classList.add('fl-batch-navigation');
        const gallery = el('div');
        gallery.className = 'fl-gallery';
        batch.thumbnails.forEach((src, j) => {
          const btn = button(
            '',
            () => {
              batch.selected = j;
              draw();
            },
            buildingBatch,
          );
          btn.setAttribute('aria-label', 'Audition mutation ' + (j + 1));
          btn.setAttribute('aria-pressed', String(j === batch.selected));
          const img = el('img');
          img.alt = '';
          img.src = src;
          btn.append(img, el('span', 'Variation ' + (j + 1)));
          gallery.append(btn);
        });
        const compare = el('div');
        compare.className = 'fl-compare';
        const name = 'Variation ' + (batch.selected + 1);
        compare.append(
          comparisonImage(batch.reference, batch.sourceLabel),
          comparisonImage(batch.thumbnails[batch.selected], name),
        );
        const selected = () => mutationAt(batch, batch.selected);
        contents.append(
          navigation,
          gallery,
          compare,
          row(
            button('Vary selected', () => generateBatch(selected(), name + ' parent'), buildingBatch),
            button(
              hasFlameExpressions(selected()) ? 'Export selected Prism XML' : 'Export selected .flame',
              () => {
                const candidate = selected();
                const suffix = '-s' + batch.seed + '-v' + (batch.selected + 1);
                const custom = hasFlameExpressions(candidate);
                try {
                  download(
                    new Blob([exportFlameXml(candidate, { prismExpressions: custom })], {
                      type: 'application/xml',
                    }),
                    shortFile(candidate.name) + suffix + (custom ? '.prism.flame' : '.flame'),
                  );
                } catch (error) {
                  note(error.message);
                }
              },
              buildingBatch,
            ),
          ),
          row(
            button(
              'Apply mutation to start',
              () =>
                edit((s) => {
                  s.layers = selected().layers;
                  s.morph.amount = 0;
                }),
              buildingBatch,
            ),
            button(
              'Use mutation as end pose',
              () => edit((s) => (s.morph = { amount: 0, endLayers: selected().layers })),
              buildingBatch,
            ),
          ),
        );
      }
    }
    const open = body.querySelector('details[data-fl-detail="chaos"]')?.open;
    contents.append(historyRow);
    body.replaceChildren(contents);
    if (open && body.querySelector('details')) body.querySelector('details').open = true;
    if (focus) {
      const prior = [...body.querySelectorAll('[data-fl-focus]')].find(
        (n) => n.dataset.flFocus === focus,
      );
      prior?.focus({ preventScroll: true });
    }
  }

  function planeAxes() {
    return affine.startsWith('yz') ? ['Y', 'Z'] : affine.startsWith('zx') ? ['X', 'Z'] : ['X', 'Y'];
  }
  function showOrbitGuide(contents, form) {
    const binding = form.binding;
    contents.append(
      section('Orbit guide'),
      button(binding ? 'Remove orbit guide' : 'Add orbit guide', () => {
        bindingPoint = 0;
        edit((s) => {
          if (binding) delete formIn(s).binding;
          else formIn(s).binding = defaultBinding();
        });
      }),
    );
    if (!binding) return;
    const change = (fn) => edit((s) => fn(formIn(s).binding));
    bindingPoint = Math.min(bindingPoint, binding.points.length - 1);
    contents.append(
      el(
        'p',
        'The orbit samples this path after the post-affine. Its coordinates offset the selected axes before the next transform. A final-transform guide changes only plotted points.',
      ),
      row(
        choice(
          'Guide sample coordinate',
          [
            ['color', 'Color index'],
            ['x', 'Orbit X'],
            ['y', 'Orbit Y'],
            ['z', 'Orbit Z'],
          ],
          binding.driver,
          (v) => change((b) => (b.driver = v)),
        ),
        choice(
          'Guide output axes',
          [
            ['xyz', 'XYZ'],
            ['x', 'X only'],
            ['y', 'Y only'],
            ['z', 'Z only'],
          ],
          binding.target,
          (v) => change((b) => (b.target = v)),
        ),
        editable('Guide displacement', binding.strength, (v) => change((b) => (b.strength = v)), {
          min: -8,
          max: 8,
          step: 0.05,
        }),
        editable('Guide phase', binding.phase, (v) => change((b) => (b.phase = v)), {
          min: -1,
          max: 1,
          step: 0.01,
        }),
        choice(
          'Orbit guide path',
          [
            ['open', 'Open'],
            ['closed', 'Closed'],
          ],
          binding.closed ? 'closed' : 'open',
          (v) => change((b) => (b.closed = v === 'closed')),
        ),
      ),
    );
    const c = el('canvas');
    c.width = 560;
    c.height = 180;
    c.className = 'fl-orbit-guide';
    c.setAttribute('aria-label', 'Orbit guide XY control points');
    const ctx = c.getContext('2d'),
      radius = Math.max(1, ...binding.points.flatMap((p) => [Math.abs(p[0]), Math.abs(p[1])])) * 1.14;
    const unit = c.height / (2 * radius),
      points = clone(binding.points);
    const toPixel = (p) => [c.width / 2 + p[0] * unit, c.height / 2 - p[1] * unit];
    function paint() {
      ctx.fillStyle = '#111915';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = '#334237';
      ctx.beginPath();
      ctx.moveTo(0, c.height / 2);
      ctx.lineTo(c.width, c.height / 2);
      ctx.moveTo(c.width / 2, 0);
      ctx.lineTo(c.width / 2, c.height);
      ctx.stroke();
      ctx.strokeStyle = '#e3b66e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((p, i) => {
        const v = toPixel(p);
        if (i) ctx.lineTo(...v);
        else ctx.moveTo(...v);
      });
      if (binding.closed) ctx.closePath();
      ctx.stroke();
      points.forEach((p, i) => {
        const v = toPixel(p);
        ctx.fillStyle = i === bindingPoint ? '#ffdf9b' : '#8abfa6';
        ctx.beginPath();
        ctx.arc(...v, 5, 0, 2 * Math.PI);
        ctx.fill();
      });
    }
    const loc = (e) => {
      const r = c.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
    };
    let drag = null;
    c.onpointerdown = (e) => {
      const [px, py] = loc(e);
      let best = 15,
        id = -1;
      points.forEach((p, i) => {
        const [x, y] = toPixel(p);
        const d = Math.hypot(x - px, y - py);
        if (d < best) {
          id = i;
          best = d;
        }
      });
      if (id < 0) return;
      bindingPoint = id;
      drag = e.pointerId;
      c.setPointerCapture(drag);
      paint();
    };
    c.onpointermove = (e) => {
      if (e.pointerId !== drag) return;
      const [x, y] = loc(e);
      points[bindingPoint][0] = Math.max(-16, Math.min(16, (x - c.width / 2) / unit));
      points[bindingPoint][1] = Math.max(-16, Math.min(16, (c.height / 2 - y) / unit));
      paint();
    };
    c.onpointerup = (e) => {
      if (e.pointerId !== drag) return;
      drag = null;
      if (points[bindingPoint].some((v, k) => v !== binding.points[bindingPoint][k]))
        change((b) => (b.points = points));
      else draw();
    };
    c.onpointercancel = () => {
      drag = null;
      draw();
    };
    paint();
    contents.append(
      c,
      row(
        choice(
          'Orbit guide point',
          points.map((_, i) => [String(i), 'Point ' + (i + 1)]),
          String(bindingPoint),
          (v) => {
            bindingPoint = Number(v);
            draw();
          },
        ),
        ...['X', 'Y', 'Z'].map((axis, k) =>
          editable(
            'Guide ' + axis,
            points[bindingPoint][k],
            (v) => change((b) => (b.points[bindingPoint][k] = v)),
            { min: -16, max: 16, step: 0.01 },
          ),
        ),
      ),
      row(
        button(
          'Insert guide point',
          () =>
            change((b) => {
              const i =
                !b.closed && bindingPoint === b.points.length - 1 ? bindingPoint - 1 : bindingPoint;
              const a = b.points[i],
                z = b.points[(i + 1) % b.points.length];
              b.points.splice(
                i + 1,
                0,
                a.map((v, k) => (v + z[k]) / 2),
              );
              bindingPoint = i + 1;
            }),
          points.length >= 24,
        ),
        button(
          'Remove guide point',
          () => change((b) => b.points.splice(bindingPoint, 1)),
          points.length <= (binding.closed ? 3 : 2),
        ),
      ),
    );
  }

  function attachTriangle(canvas, nums) {
    const ctx = canvas.getContext('2d'),
      w = canvas.width,
      h = canvas.height,
      unit = h / (2 * worldRadius);
    const px = (x, y) => [w / 2 + x * unit, h / 2 - y * unit];
    function handles(form) {
      const [a, b, c, d, e, f] = form[affine] ?? IDENTITY;
      return [px(e, f), px(a + e, b + f), px(c + e, d + f)];
    }
    function outline(points, color, fill) {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      ctx.lineTo(...points[1]);
      ctx.lineTo(...points[2]);
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    function paint() {
      ctx.fillStyle = '#111815';
      ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = 1;
      for (let j = -12; j <= 12; j++) {
        const step = (unit * worldRadius) / 4,
          xx = w / 2 + j * step,
          yy = h / 2 + j * step;
        ctx.strokeStyle = j ? '#29352e' : '#586c59';
        ctx.beginPath();
        ctx.moveTo(xx, 0);
        ctx.lineTo(xx, h);
        ctx.moveTo(0, yy);
        ctx.lineTo(w, yy);
        ctx.stroke();
      }
      const { layer, form } = selection();
      for (const other of layer.transforms)
        if (other !== form) outline(handles(other), '#53675e', null);
      const pts = handles(form);
      ctx.lineWidth = 2;
      outline(pts, '#e4b66f', '#b9985c22');
      ['O', ...planeAxes()].forEach((label, i) => {
        const [x, y] = pts[i];
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, 2 * Math.PI);
        ctx.fillStyle = i ? '#94d2ae' : '#ffd291';
        ctx.fill();
        ctx.fillStyle = '#e7eae0';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(label, x + 10, y - 9);
      });
    }
    paint();
    let drag = null;
    function coords(e) {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height];
    }
    canvas.onpointerdown = (e) => {
      const p = coords(e),
        pts = handles(selection().form);
      const nearest = pts
        .map(([x, y], i) => ({ i, d: Math.hypot(p[0] - x, p[1] - y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (nearest.d > 22) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      drag = {
        point: nearest.i,
        before: clone(state),
        offset: [pts[nearest.i][0] - p[0], pts[nearest.i][1] - p[1]],
        changed: false,
      };
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const [u, v] = coords(e),
        x = (u + drag.offset[0] - w / 2) / unit,
        y = (h / 2 - v - drag.offset[1]) / unit;
      const next = clone(state),
        matrix = (formIn(next)[affine] ??= [...IDENTITY]),
        j = drag.point === 0 ? 4 : drag.point === 1 ? 0 : 2;
      matrix[j] = Number((j === 4 ? x : x - matrix[4]).toFixed(5));
      matrix[j + 1] = Number((j === 4 ? y : y - matrix[5]).toFixed(5));
      if (apply(next, false, false)) {
        drag.changed = true;
        paint();
        [...nums.querySelectorAll('input')].forEach((n, k) => (n.value = matrix[k]));
      }
    };
    const end = () => {
      if (!drag) return;
      if (drag.changed) record(drag.before);
      drag = null;
      draw();
    };
    canvas.onpointerup = end;
    canvas.onpointercancel = end;
  }
  draw();
  return () => {
    disposed = true;
    stillToken++;
    root.remove();
  };
}

export const flameLab = {
  id: 'flame',
  title: 'Flame fractals',
  defaults: () => starter(),
  validate: validateFlameLab,
  mountEditor,
  createPlayer: createLabPlayer,
  motionTargets,
};
