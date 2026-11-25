import { copy, element } from './lab-form.js';
export const fieldNames = {
  bulb: 'Mandelbulb',
  mandelbox: 'Mandelbox',
  menger: 'Menger sponge',
  sphere: 'Sphere',
  box: 'Box',
  torus: 'Torus',
  custom: 'Formula',
};
export const operationNames = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };
export function validateObjects(objects) {
  if (!Array.isArray(objects) || objects.length > 4)
    throw new Error('A field supports up to four construction steps.');
  return objects.map((o) => {
    if (!o || !Object.hasOwn(fieldNames, o.shape) || !Object.hasOwn(operationNames, o.operation))
      throw new Error('Unknown construction shape or operation.');
    const result = { shape: o.shape, operation: o.operation };
    for (const key of ['x', 'y', 'z', 'scale']) {
      const low = key === 'scale' ? 0.1 : -2,
        high = key === 'scale' ? 2.5 : 2;
      if (!Number.isFinite(o[key]) || o[key] < low || o[key] > high)
        throw new Error('Invalid construction ' + key + '.');
      result[key] = o[key];
    }
    return result;
  });
}
export function objectEditor(form, box) {
  const list = element('div'),
    add = element('button', 'Add construction step');
  add.type = 'button';
  box.append(list, add);
  let count = -1;
  add.onclick = () =>
    form.change({
      objects: [
        ...form.get().objects,
        { shape: 'sphere', operation: 'subtract', x: 0.54, y: 0, z: 0.46, scale: 0.8 },
      ],
    });
  function set(i, patch) {
    const objects = copy(form.get().objects);
    Object.assign(objects[i], patch);
    form.change({ objects });
  }
  function move(i, j) {
    const o = copy(form.get().objects);
    [o[i], o[j]] = [o[j], o[i]];
    form.change({ objects: o });
  }
  form.bindings.push((s) => {
    if (count !== s.objects.length) {
      count = s.objects.length;
      list.replaceChildren();
      s.objects.forEach((_, i) => {
        const row = element('div');
        row.className = 'rf-object';
        row.append(element('strong', 'Step ' + (i + 1)));
        for (const [key, title, items] of [
          ['operation', 'Operation', operationNames],
          ['shape', 'Operand shape', fieldNames],
        ]) {
          const select = element('select');
          select.dataset.key = key;
          for (const [value, name] of Object.entries(items)) select.add(new Option(name, value));
          form.row(row, title + ' ' + (i + 1), select);
          select.onchange = () => set(i, { [key]: select.value });
        }
        for (const key of ['x', 'y', 'z', 'scale']) {
          const input = element('input');
          input.type = 'number';
          input.dataset.key = key;
          input.min = key === 'scale' ? 0.1 : -2;
          input.max = key === 'scale' ? 2.5 : 2;
          input.step = '.02';
          form.row(
            row,
            (key === 'scale' ? 'Scale' : 'Offset ' + key.toUpperCase()) + ' ' + (i + 1),
            input,
          );
          input.onchange = () => set(i, { [key]: input.valueAsNumber });
        }
        const buttons = element('div');
        buttons.className = 'rf-actions';
        row.append(buttons);
        for (const [label, action, disabled] of [
          ['Earlier', () => move(i, i - 1), i === 0],
          ['Later', () => move(i, i + 1), i === count - 1],
          [
            'Remove',
            () => form.change({ objects: form.get().objects.filter((_, j) => i !== j) }),
            false,
          ],
        ]) {
          const button = element('button', label);
          button.type = 'button';
          button.disabled = disabled;
          button.onclick = action;
          buttons.append(button);
        }
        list.append(row);
      });
    }
    for (const [i, row] of [...list.children].entries())
      for (const control of row.querySelectorAll('[data-key]'))
        control.value = s.objects[i][control.dataset.key];
    add.disabled = count >= 4;
  });
}
