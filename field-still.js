import { element } from './lab-form.js';

export function startFieldStill(settings, options = {}) {
  const {
    width = 320,
    height = 180,
    samples = 4,
    bounces = 2,
    seed = 4709,
    time = 0,
    onTile = () => {},
  } = options;
  for (const [label, x, min, max] of [
    ['width', width, 16, 960],
    ['height', height, 16, 960],
    ['samples', samples, 1, 64],
    ['bounces', bounces, 1, 5],
    ['seed', seed, 1, 2147483647],
  ]) {
    if (!Number.isInteger(x) || x < min || x > max) throw new Error('Invalid still ' + label + '.');
  }
  if (width * height > 540000 || !Number.isFinite(time) || time < 0 || time > 36000)
    throw new Error('Invalid still size or scene time.');
  const worker = new Worker(new URL('./field-path-worker.js', import.meta.url), { type: 'module' });
  let finished = false,
    complete,
    fail;
  const done = new Promise((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  function stop(error, result) {
    if (finished) return;
    finished = true;
    worker.terminate();
    if (error) fail(error);
    else complete(result);
  }
  worker.onmessage = ({ data }) => {
    if (data.type === 'tile') {
      try {
        onTile(data);
      } catch (error) {
        stop(error);
      }
    } else if (data.type === 'done') stop(null, { cancelled: false, samples });
    else if (data.type === 'error') stop(new Error(data.message));
  };
  worker.onerror = (event) => {
    event.preventDefault();
    stop(new Error(event.message || 'The still renderer stopped.'));
  };
  worker.postMessage({ settings, width, height, samples, bounces, seed, time });
  return { done, cancel: () => stop(null, { cancelled: true, samples: 0 }) };
}

export function mountStill(form, box) {
  const options = { width: 320, samples: 4, bounces: 2, seed: 4709, time: 0 };
  for (const [key, label, min, max] of [
    ['width', 'Image width', 32, 960],
    ['samples', 'Samples per pixel', 1, 64],
    ['bounces', 'Surface bounces', 1, 5],
    ['seed', 'Sampling seed', 1, 2147483647],
    ['time', 'Scene time (s)', 0, 36000],
  ]) {
    const input = element('input');
    input.type = 'number';
    Object.assign(input, { min, max, step: key === 'time' ? 0.01 : 1, value: options[key] });
    form.row(box, label, input);
    input.onchange = () => {
      options[key] = input.valueAsNumber;
    };
  }
  const actions = element('div');
  actions.className = 'rf-actions';
  const render = element('button', 'Trace still'),
    cancel = element('button', 'Cancel'),
    download = element('button', 'Save PNG');
  for (const b of [render, cancel, download]) {
    b.type = 'button';
    actions.append(b);
  }
  cancel.disabled = true;
  download.disabled = true;
  const canvas = element('canvas');
  canvas.className = 'rf-still';
  canvas.hidden = true;
  const status = element('small');
  status.setAttribute('role', 'status');
  status.textContent = 'Traces a 16:9 still at the authored camera and scene time.';
  box.append(actions, status, canvas);
  let running = null,
    snapshot = '',
    hasFrame = false,
    removed = false;
  function stop() {
    if (running) running.cancel();
  }
  form.bindings.push((s) => {
    const next = JSON.stringify(s);
    if (snapshot && snapshot !== next) {
      stop();
      if (hasFrame) status.textContent = 'Previous image. Trace again to update.';
    }
    snapshot = next;
  });
  render.onclick = async () => {
    try {
      const jobOptions = { ...options };
      const height = Math.max(16, Math.round((jobOptions.width * 9) / 16));
      const job = startFieldStill(form.get(), {
        ...jobOptions,
        height,
        onTile(tile) {
          if (removed || running !== job) return;
          canvas
            .getContext('2d')
            .putImageData(
              new ImageData(new Uint8ClampedArray(tile.pixels), tile.width, tile.height),
              0,
              tile.y,
            );
          status.textContent =
            'Sample ' +
            tile.sample +
            ' of ' +
            jobOptions.samples +
            ' · ' +
            Math.round(tile.progress * 100) +
            '%';
        },
      });
      running = job;
      render.disabled = true;
      cancel.disabled = false;
      download.disabled = true;
      hasFrame = false;
      canvas.width = jobOptions.width;
      canvas.height = height;
      canvas.hidden = false;
      status.textContent = 'Starting path tracer…';
      const result = await job.done;
      if (removed || running !== job) return;
      hasFrame = !result.cancelled;
      download.disabled = !hasFrame;
      status.textContent = result.cancelled
        ? 'Render cancelled.'
        : result.samples + ' samples per pixel · finished.';
    } catch (error) {
      if (!removed) status.textContent = error.message;
    } finally {
      if (!removed) {
        running = null;
        render.disabled = false;
        cancel.disabled = true;
      }
    }
  };
  cancel.onclick = stop;
  download.onclick = () =>
    canvas.toBlob((blob) => {
      if (!blob || removed) return;
      const url = URL.createObjectURL(blob),
        a = element('a');
      a.href = url;
      a.download = 'prism-field-still.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/png');
  form.cleanups.push(() => {
    removed = true;
    stop();
  });
}
