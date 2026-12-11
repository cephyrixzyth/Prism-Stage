import { buildForm, clamp, copy, element } from './lab-form.js';
import { discardClip, embedImage, prepareClip, storeClip } from './media-assets.js';
import { filesToClip, imageSequenceSupported } from './image-sequence.js';
import {
  cameraStatus,
  enableCamera,
  keepCamera,
  listCameras,
  liveVideoChoice,
  setLiveVideoChoice,
  stopCamera,
} from './media-camera.js';
import { isNdiChoice, listNdiSources, NDI_PREFIX, ndiChoice } from './ndi-input.js';
import { createMediaPlayer, prepareMedia } from './media-player.js';
import { EFFECTS } from './camera-ai.js';
import {
  mediaDefaults,
  mediaLimits,
  mediaTargets,
  spriteShapes,
  validateMedia,
} from './media-model.js';

function spriteEditor(form, box) {
  const svg = element('canvas');
  svg.className = 'media-path';
  svg.width = 270;
  svg.height = 160;
  svg.tabIndex = 0;
  svg.setAttribute(
    'aria-label',
    'Sprite vertices. Drag a handle or use arrow keys to move the selected vertex.',
  );
  const select = element('select');
  form.row(box, 'Starter shape', select);
  select.add(new Option('Choose shape…', ''));
  for (const name of Object.keys(spriteShapes)) select.add(new Option(name, name));
  select.onchange = () => {
    if (select.value) {
      selected = 0;
      form.change({ points: copy(spriteShapes[select.value]) });
      select.value = '';
    }
  };
  const brush = svg.getContext('2d');
  box.append(svg);
  const vertex = element('select');
  form.row(box, 'Selected vertex', vertex);
  let selected = 0,
    dragging = false;
  vertex.onchange = () => {
    selected = Number(vertex.value);
    draw(form.get());
  };
  const buttons = element('div');
  buttons.className = 'rf-actions';
  const add = element('button', 'Insert vertex'),
    remove = element('button', 'Remove vertex');
  add.type = remove.type = 'button';
  buttons.append(add, remove);
  box.append(buttons);
  add.onclick = () => {
    const points = copy(form.get().points),
      a = points[selected],
      b = points[(selected + 1) % points.length];
    selected++;
    points.splice(selected, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    form.change({ points });
  };
  remove.onclick = () => {
    const points = copy(form.get().points);
    points.splice(selected, 1);
    selected = Math.min(selected, points.length - 1);
    form.change({ points });
  };
  function movePoint(x, y) {
    const points = copy(form.get().points);
    points[selected] = [clamp(x, 0, 1), clamp(y, 0, 1)];
    form.change({ points });
  }
  function coordinates(e) {
    const rect = svg.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  }
  svg.onpointerdown = (e) => {
    const [x, y] = coordinates(e);
    let nearest = 0,
      best = Infinity;
    form.get().points.forEach(([a, b], i) => {
      const d = (a - x) ** 2 + (b - y) ** 2;
      if (d < best) {
        best = d;
        nearest = i;
      }
    });
    selected = nearest;
    svg.setPointerCapture(e.pointerId);
    dragging = true;
    movePoint(x, y);
  };
  svg.onpointermove = (e) => {
    if (dragging) movePoint(...coordinates(e));
  };
  svg.onpointerup =
    svg.onpointercancel =
    svg.onlostpointercapture =
      () => {
        dragging = false;
      };
  svg.onkeydown = (e) => {
    const [x, y] = form.get().points[selected],
      d = e.shiftKey ? 0.005 : 0.025,
      delta = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (delta) {
      e.preventDefault();
      movePoint(x + delta[0], y + delta[1]);
    }
  };
  function draw(s) {
    selected = Math.min(selected, s.points.length - 1);
    if (vertex.options.length !== s.points.length) {
      vertex.replaceChildren();
      s.points.forEach((_, i) => vertex.add(new Option(String(i + 1), String(i))));
    }
    vertex.value = selected;
    const w = svg.width,
      h = svg.height;
    brush.clearRect(0, 0, w, h);
    brush.fillStyle = '#0c130f';
    brush.fillRect(0, 0, w, h);
    brush.beginPath();
    s.points.forEach(([x, y], i) => {
      if (i) brush.lineTo(x * w, y * h);
      else brush.moveTo(x * w, y * h);
    });
    brush.closePath();
    brush.fillStyle = s.fill;
    brush.fill();
    brush.strokeStyle = s.stroke;
    brush.stroke();
    s.points.forEach(([x, y], i) => {
      brush.fillStyle = i === selected ? '#ffe5a4' : '#172321';
      brush.fillRect(x * w - 4, y * h - 4, 8, 8);
      brush.strokeStyle = '#f2efe3';
      brush.strokeRect(x * w - 4, y * h - 4, 8, 8);
    });
    add.disabled = s.points.length >= 32;
    remove.disabled = s.points.length <= 3;
  }
  form.bindings.push(draw);
}
function mountEditor(host, settings, onEdit) {
  const form = buildForm(host, settings, validateMedia, onEdit),
    source = form.group('Layer source');
  form.select(source, 'source', 'Media source', {
    sprite: 'Vector sprite',
    text: 'Text sprite',
    image: 'Embedded image',
    video: 'Local video',
    camera: 'Live camera or screen',
  });
  const shape = form.group('Sprite shape');
  spriteEditor(form, shape);
  const text = form.group('Text');
  const words = element('textarea');
  words.rows = 3;
  words.maxLength = 256;
  form.row(text, 'Sprite text', words);
  words.oninput = () => form.change({ text: words.value });
  form.bindings.push((s) => {
    words.value = s.text;
  });
  form.select(text, 'font', 'Typeface', {
    'sans-serif': 'Sans serif',
    serif: 'Serif',
    monospace: 'Monospace',
  });
  form.range(text, 'fontWeight', 'Font weight', mediaLimits.fontWeight);
  const ink = form.group('Ink');
  function color(box, key, name) {
    const input = element('input');
    input.type = 'color';
    form.row(box, name, input);
    input.oninput = () => form.change({ [key]: input.value });
    form.bindings.push((s) => {
      input.value = s[key];
    });
  }
  color(ink, 'fill', 'Fill color');
  color(ink, 'stroke', 'Outline color');
  form.range(ink, 'strokeWidth', 'Outline width', mediaLimits.strokeWidth);
  const images = form.group('Embedded image'),
    videos = form.group('Local video'),
    cam = form.group('Camera input');
  const imageHint = element('small'),
    videoHint = element('small'),
    cameraHint = element('small');
  let disposed = false,
    sequence = 0,
    shownClip = '',
    releaseCamera = null,
    lastSource = '';
  function fileButton(box, name, accept, action) {
    const button = element('button', name),
      input = element('input');
    button.type = 'button';
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    input.setAttribute('aria-label', name);
    button.onclick = () => input.click();
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (file) action(file);
    };
    box.append(button, input);
    return button;
  }
  fileButton(
    images,
    'Choose image',
    'image/png,image/jpeg,image/webp,image/bmp,image/gif,image/avif',
    async (file) => {
      const n = ++sequence;
      imageHint.textContent = 'Decoding and embedding image…';
      try {
        const image = await embedImage(file);
        if (!disposed && n === sequence) {
          form.change({ image });
          imageHint.textContent =
            image.name + ' · ' + image.width + ' × ' + image.height + ' · embedded';
        }
      } catch (error) {
        if (!disposed && n === sequence) imageHint.textContent = error.message;
      }
    },
  );
  images.append(imageHint);
  async function uploadVideo(file, relink) {
    const n = ++sequence;
    videoHint.textContent = 'Checking and saving local clip…';
    try {
      let created = false;
      const previous = form.get(),
        clip = await storeClip(file, relink ? previous.clip?.hash : null, {
          onCreated: (value) => (created = value),
        });
      if (disposed || n !== sequence) {
        // The editor closed or another action superseded this upload. Remove
        // the clip it stored unless something else already uses that clip.
        if (created) discardClip(clip.hash).catch(() => {});
        return;
      }
      form.change({
        clip,
        trimIn: relink ? previous.trimIn : 0,
        trimOut: relink ? previous.trimOut : 0,
        mediaRevision: (previous.mediaRevision + 1) % 2147483647,
      });
      videoHint.textContent =
        clip.name + ' · ' + clip.duration.toFixed(2) + ' s · stored on this computer.';
    } catch (error) {
      if (!disposed && n === sequence) videoHint.textContent = error.message;
    }
  }
  fileButton(videos, 'Choose or replace clip', 'video/*', (file) => uploadVideo(file, false));
  const relink = fileButton(videos, 'Relink original file', 'video/*', (file) =>
    uploadVideo(file, true),
  );
  // Animated images and numbered stills become a WebM clip on this computer.
  const seqBox = element('div');
  seqBox.className = 'media-sequence';
  const seqButton = element('button', 'Animated GIF or image sequence');
  seqButton.type = 'button';
  seqButton.title = 'One animated GIF, WebP or PNG, or several numbered stills (choose them all at once)';
  const seqInput = element('input');
  Object.assign(seqInput, { type: 'file', multiple: true, hidden: true, accept: 'image/gif,image/webp,image/png,image/apng,image/jpeg,image/avif,image/bmp' });
  seqInput.setAttribute('aria-label', 'Animated image or image sequence');
  const seqFps = element('input');
  Object.assign(seqFps, { type: 'number', min: 1, max: 60, step: 1, value: 24 });
  seqFps.setAttribute('aria-label', 'Sequence frames per second');
  const seqLabel = element('label', 'Stills per second ');
  seqLabel.append(seqFps);
  let converted = null;
  const keepConverted = element('a', 'Download converted clip');
  keepConverted.className = 'secondary';
  keepConverted.hidden = true;
  seqButton.onclick = () => seqInput.click();
  if (!imageSequenceSupported()) {
    seqButton.disabled = true;
    seqButton.title = 'Needs WebCodecs video encoding (Chrome or Edge).';
  }
  seqInput.onchange = async () => {
    const files = [...seqInput.files];
    seqInput.value = '';
    if (!files.length) return;
    const fps = Math.min(60, Math.max(1, Math.round(seqFps.valueAsNumber) || 24));
    videoHint.textContent = 'Converting ' + (files.length === 1 ? files[0].name : files.length + ' images') + ' to a clip…';
    try {
      const out = await filesToClip(files, fps, (n) => (videoHint.textContent = 'Converting frame ' + n + '…'));
      if (disposed) return;
      if (converted) URL.revokeObjectURL(converted);
      converted = URL.createObjectURL(out.file);
      keepConverted.href = converted;
      keepConverted.download = out.file.name;
      keepConverted.hidden = false;
      await uploadVideo(out.file, false);
    } catch (error) {
      if (!disposed) videoHint.textContent = error.message;
    }
  };
  seqBox.append(seqButton, seqInput, seqLabel, keepConverted);
  videos.append(seqBox);
  videos.append(videoHint);
  for (const [key, title] of [
    ['trimIn', 'Clip in (seconds)'],
    ['trimOut', 'Clip out (0 = end)'],
  ]) {
    const input = element('input');
    input.type = 'number';
    input.min = 0;
    input.step = '.01';
    form.row(videos, title, input);
    input.onchange = () => form.change({ [key]: input.valueAsNumber });
    form.bindings.push((s) => {
      input.value = s[key];
      input.max = s.clip?.duration ?? 86400;
    });
  }
  form.range(videos, 'speed', 'Clip speed', mediaLimits.speed, '×');
  form.check(videos, 'loop', 'Loop trimmed range');
  const enable = element('button', 'Enable camera'),
    disable = element('button', 'Stop camera');
  enable.type = disable.type = 'button';
  // Camera picker, plus screen, window or tab capture as a live source.
  const pick = document.createElement('select');
  pick.setAttribute('aria-label', 'Live video source');
  async function fillPick() {
    let cams = [];
    try {
      cams = await listCameras();
    } catch {
      /* optional */
    }
    const choice = liveVideoChoice();
    pick.replaceChildren(new Option('Default camera', ''));
    for (const c of cams) pick.append(new Option(c.label, c.id));
    pick.append(new Option('Screen, window or tab…', 'screen'));
    // NDI sources on the network, received by the launcher.
    const ndi = await listNdiSources();
    const remembered = isNdiChoice(choice) ? choice.slice(NDI_PREFIX.length) : '';
    if (remembered && !ndi.includes(remembered)) ndi.push(remembered);
    for (const name of ndi) pick.append(new Option('NDI: ' + name, ndiChoice(name)));
    pick.value = [...pick.options].some((o) => o.value === choice) ? choice : '';
  }
  const enableLabel = () =>
    pick.value === 'screen' ? 'Start screen capture' : isNdiChoice(pick.value) ? 'Start NDI input' : 'Enable camera';
  pick.onchange = () => {
    setLiveVideoChoice(pick.value);
    enable.textContent = enableLabel();
    // Switching sources restarts the shared live video.
    if (cameraStatus().stream) {
      stopCamera();
      enable.click();
    }
  };
  fillPick().then(() => {
    enable.textContent = enableLabel();
  });
  cam.append(pick, enable, disable, cameraHint);
  enable.onclick = async () => {
    try {
      await enableCamera(pick.value);
      fillPick();
    } catch (error) {
      if (!disposed) cameraHint.textContent = error.message;
    }
  };
  disable.onclick = stopCamera;
  const placement = form.group('Appearance');
  form.select(placement, 'fit', 'Image fit', {
    contain: 'Contain',
    cover: 'Cover',
    stretch: 'Stretch',
  });
  for (const [k, n, u] of [
    ['zoom', 'Media size', '×'],
    ['turn', 'Angle', '°'],
    ['spin', 'Rotation rate', '°/s'],
    ['opacity', 'Alpha', ''],
  ])
    form.range(placement, k, n, mediaLimits[k], u);
  form.check(placement, 'mirror', 'Mirror horizontally');
  const people = form.group('Person effects');
  form.select(people, 'effect', 'Effect', Object.fromEntries(EFFECTS));
  form.range(people, 'effectSoftness', 'Edge softness', mediaLimits.effectSoftness);
  const peopleHint = element(
    'p',
    'Finds the person in a camera or video layer on this computer, with no internet needed. Silhouette uses the fill colour; glow, outline and trails use the outline colour and width.',
  );
  peopleHint.className = 'hint';
  people.append(peopleHint);
  const key = form.group('Chroma key');
  form.check(key, 'chroma', 'Enable chroma key');
  color(key, 'keyColor', 'Key color');
  form.range(key, 'keyTolerance', 'Tolerance', mediaLimits.keyTolerance);
  form.range(key, 'keySoftness', 'Edge softness', mediaLimits.keySoftness);
  form.bindings.push((s) => {
    shape.hidden = s.source !== 'sprite';
    text.hidden = s.source !== 'text';
    const personEffect = (s.source === 'camera' || s.source === 'video') && s.effect !== 'none';
    ink.hidden = shape.hidden && text.hidden && !personEffect;
    people.hidden = s.source !== 'camera' && s.source !== 'video';
    images.hidden = s.source !== 'image';
    videos.hidden = s.source !== 'video';
    cam.hidden = s.source !== 'camera';
    if (lastSource !== s.source) {
      sequence++;
      lastSource = s.source;
    }
    if (s.source === 'camera' && !releaseCamera)
      releaseCamera = keepCamera((stream) => {
        const requesting = cameraStatus().requesting;
        enable.disabled = Boolean(stream) || requesting;
        disable.disabled = !stream && !requesting;
        cameraHint.textContent = stream
          ? 'Camera is on for this studio.'
          : requesting
            ? 'Waiting for browser camera access…'
            : 'Camera is off. Enable it for this browser session.';
      });
    if (s.source !== 'camera' && releaseCamera) {
      releaseCamera();
      releaseCamera = null;
    }
    if (s.source === 'image' && !imageHint.textContent)
      imageHint.textContent = s.image
        ? s.image.name + ' · embedded'
        : 'Images travel inside the saved artwork.';
    if (s.source === 'video' && shownClip !== (s.clip?.hash ?? 'absent')) {
      shownClip = s.clip?.hash ?? 'absent';
      const hash = shownClip;
      if (!s.clip) videoHint.textContent = 'Choose a video from this computer.';
      else
        prepareClip(s.clip)
          .then((found) => {
            if (!disposed && shownClip === hash)
              videoHint.textContent = found
                ? s.clip.name + ' · ' + s.clip.duration.toFixed(2) + ' s · stored locally.'
                : 'Missing ' + s.clip.name + '. Relink the original video on this computer.';
          })
          .catch((e) => {
            if (!disposed && shownClip === hash) videoHint.textContent = e.message;
          });
    }
    relink.disabled = !s.clip;
  });
  form.cleanups.push(() => {
    disposed = true;
    sequence++;
    releaseCamera?.();
  });
  form.sync();
  return () => form.dispose();
}
export const mediaLab = {
  id: 'media',
  title: 'Media & sprites',
  defaults: () => copy(mediaDefaults),
  validate: validateMedia,
  prepare: prepareMedia,
  createPlayer: createMediaPlayer,
  mountEditor,
  motionTargets: mediaTargets,
};
