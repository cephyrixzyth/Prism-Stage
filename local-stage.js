// Single-computer performance: present the program on this screen, float a
// preview, place projector windows on a chosen display, apply a master look,
// and drive everything from configurable keyboard shortcuts.
import { createMappedOutput } from './projection.js';
import { icon } from './icons.js';
import { ACTIONS, eventCode, keyLabel, lookFilter, tapTempo, typingTarget, SLIDER_KEYS } from './settings.js';
import { audioTempoActive, beatInfo } from './tempo-clock.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
function button(label, ico, onClick, cls = 'icon-button') {
  const b = el('button', cls);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = icon(ico);
  b.addEventListener('click', onClick);
  return b;
}

// Draw rectangle for a source inside a destination under a CSS-like fit rule.
export function fitRect(sw, sh, dw, dh, fit) {
  if (fit === 'fill' || !sw || !sh) return [0, 0, dw, dh];
  const k = fit === 'cover' ? Math.max(dw / sw, dh / sh) : Math.min(dw / sw, dh / sh);
  const w = sw * k,
    h = sh * k;
  return [(dw - w) / 2, (dh - h) / 2, w, h];
}

export function createLocalStage({
  settings,
  program,
  actions,
  getInfo,
  getMapping,
  invalidate,
  notify,
  showFade = () => 1.5,
  values = settings.values,
  extraHandlers = {},
}) {
  // values() may include live LFO modulation on top of the saved settings.
  const v = values;
  const disposers = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    disposers.push(() => target.removeEventListener(type, fn, opts));
  };

  // ── Master look ────────────────────────────────────────────────────────
  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d', { alpha: false });
  const programCtx = program.getContext('2d', { alpha: false });
  let fade = { level: 1, from: 1, to: 1, start: 0, seconds: 0 };
  let frozen = false;
  function fadeLevel(now = performance.now()) {
    if (fade.level === fade.to) return fade.level;
    const p = fade.seconds ? Math.min(1, (now - fade.start) / (fade.seconds * 1000)) : 1;
    fade.level = fade.from + (fade.to - fade.from) * p;
    if (p >= 1) fade.level = fade.to;
    invalidate();
    return fade.level;
  }
  // Called after each program composite. Blackout stays pure black.
  function postProcess(black) {
    if (black) return;
    const values = v();
    const level = fadeLevel();
    let filter = lookFilter(values);
    if (level !== 1) filter = 'brightness(' + level.toFixed(3) + ') ' + filter;
    const flipH = values['look.flipH'],
      flipV = values['look.flipV'];
    if (!filter && !flipH && !flipV) return;
    const { width, height } = program;
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width;
      scratch.height = height;
    }
    scratchCtx.drawImage(program, 0, 0);
    programCtx.save();
    programCtx.fillStyle = '#000';
    programCtx.fillRect(0, 0, width, height);
    programCtx.filter = filter || 'none';
    programCtx.translate(flipH ? width : 0, flipV ? height : 0);
    programCtx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    programCtx.drawImage(scratch, 0, 0);
    programCtx.restore();
  }
  function toggleFadeBlack() {
    const target = fade.to > 0.5 ? 0 : 1;
    fade = { level: fadeLevel(), from: fadeLevel(), to: target, start: performance.now(), seconds: v()['playback.fadeBlackSeconds'] };
    invalidate();
    sync();
    notify(target ? 'Fading up.' : 'Fading to black.');
  }
  function toggleFreeze() {
    frozen = !frozen;
    invalidate();
    sync();
  }
  let lastRender = 0;
  function shouldRender(stamp) {
    const cap = Number(v()['playback.fpsCap']);
    if (!cap) return true;
    if (stamp - lastRender < 1000 / cap - 2) return false;
    lastRender = stamp;
    return true;
  }

  // ── Transport, header and master strip on the Live stage ───────────────
  const fadeBtn = button('Fade to black', 'fade', toggleFadeBlack);
  const freezeBtn = button('Freeze frame', 'freeze', toggleFreeze);
  const pipBtn = button('Floating preview window', 'pip', () => togglePip());
  const presentBtn = button('Present on this screen', 'present', () => present());
  for (const b of [presentBtn, pipBtn, freezeBtn, fadeBtn]) b.classList.add('ls-transport');
  // Ids make these controls available to MIDI and keyboard Learn.
  presentBtn.id = 'present-transport';
  pipBtn.id = 'pip-toggle';
  freezeBtn.id = 'freeze-toggle';
  fadeBtn.id = 'fade-black';
  const blackoutBtn = document.getElementById('blackout');
  blackoutBtn?.before(presentBtn, pipBtn, freezeBtn, fadeBtn);

  const headerPresent = el('button', 'secondary ls-present-header');
  headerPresent.type = 'button';
  headerPresent.id = 'present-here';
  headerPresent.innerHTML = icon('present') + ' Present here';
  headerPresent.title = 'Show the program full screen on this computer';
  headerPresent.addEventListener('click', () => present());
  const miniToggle = button('Mini monitor: keep a live view while working on other pages', 'monitor', () =>
    settings.set('ui.miniMonitor', !v()['ui.miniMonitor']),
  );
  miniToggle.id = 'mini-toggle';
  miniToggle.classList.add('ls-transport');
  const openOut = document.getElementById('open-output');
  if (openOut) {
    const group = el('div', 'ls-header-actions');
    openOut.replaceWith(group);
    group.append(miniToggle, headerPresent, openOut);
  }

  const strip = el('div', 'ls-master');
  strip.id = 'master-strip';
  const speedRow = el('div', 'parameter');
  const speedLabel = el('label', null, 'Speed');
  const speedOut = el('output');
  const speed = el('input');
  Object.assign(speed, { type: 'range', min: 0.1, max: 4, step: 0.05, id: 'master-speed' });
  speedLabel.htmlFor = speed.id;
  speedLabel.append(speedOut);
  speedRow.append(speedLabel, speed);
  const dimRow = el('div', 'parameter');
  const dimLabel = el('label', null, 'Master dimmer');
  const dimOut = el('output');
  const dim = el('input');
  Object.assign(dim, { type: 'range', min: 0, max: 100, step: 1, id: 'master-dimmer' });
  dimLabel.htmlFor = dim.id;
  dimLabel.append(dimOut);
  dimRow.append(dimLabel, dim);
  speed.addEventListener('input', () => settings.set('playback.speed', speed.valueAsNumber));
  speed.addEventListener('dblclick', () => settings.set('playback.speed', 1));
  dim.addEventListener('input', () => settings.set('look.dimmer', dim.valueAsNumber / 100));
  dim.addEventListener('dblclick', () => settings.set('look.dimmer', 1));
  // Tempo: tap button, BPM readout, beat light and autopilot switch.
  let taps = [],
    anchor = performance.now(),
    lastBeat = -1;
  const tempoRow = el('div', 'ls-tempo');
  const tapBtn = el('button', 'secondary ls-tap', 'Tap');
  tapBtn.type = 'button';
  tapBtn.id = 'tap-tempo';
  const bpmOut = el('output', 'ls-bpm');
  bpmOut.id = 'tempo-bpm';
  const beatLight = el('span', 'ls-beat');
  const autoBtn = el('button', 'secondary ls-auto', 'Autopilot');
  autoBtn.type = 'button';
  autoBtn.id = 'autopilot';
  tapBtn.addEventListener('click', () => run('tap'));
  autoBtn.addEventListener('click', () => run('autopilot'));
  const detectBtn = el('button', 'secondary ls-detect', 'Auto');
  detectBtn.type = 'button';
  detectBtn.id = 'tempo-detect';
  detectBtn.title = 'Follow the tempo of the audio input';
  detectBtn.addEventListener('click', () => {
    const next = !v()['tempo.detect'];
    settings.set('tempo.detect', next);
    notify(next ? 'Auto tempo on: following the audio input. Tap to override.' : 'Auto tempo off.');
    sync();
  });
  tempoRow.append(tapBtn, bpmOut, detectBtn, beatLight, autoBtn);
  function tap() {
    const now = performance.now();
    const result = tapTempo(taps, now);
    taps = result.taps;
    anchor = now;
    lastBeat = 0;
    if (result.bpm) {
      settings.set('tempo.bpm', result.bpm);
      // A tapped tempo is a deliberate override of automatic detection.
      if (v()['tempo.detect']) settings.set('tempo.detect', false);
    }
  }
  // Automatic tempo: line the beat light and autopilot up with a detected beat.
  function alignBeat(beatAtMs) {
    if (!Number.isFinite(beatAtMs)) return;
    const beatMs = 60000 / v()['tempo.bpm'];
    const shift = (((beatAtMs - anchor) % beatMs) + beatMs) % beatMs;
    // Nudge gently so the beat count never jumps backwards.
    anchor += shift > beatMs / 2 ? shift - beatMs : shift;
  }
  function autopilotFade(beatMs) {
    const f = v()['tempo.fade'];
    if (f === 'show') return showFade();
    if (f === 'beat') return beatMs / 1000;
    if (f === 'bar') return (beatMs * 4) / 1000;
    return 0;
  }
  function tickTempo(now) {
    const values = v();
    const beatMs = 60000 / values['tempo.bpm'];
    const beat = Math.floor((now - anchor) / beatMs);
    const phase = ((now - anchor) % beatMs) / beatMs;
    beatLight.classList.toggle('on', phase < 0.18);
    if (beat === lastBeat) return;
    lastBeat = beat;
    const every = Number(values['tempo.beats']);
    if (!values['tempo.autopilot'] || beat <= 0 || beat % every || !getInfo().playing) return;
    const fade = autopilotFade(beatMs);
    try {
      const mode = values['tempo.mode'];
      if (mode === 'cue') actions.nextCue(fade);
      else if (mode === 'random') actions.randomScene(fade);
      else actions.stepScene(1, fade);
    } catch (e) {
      notify('Autopilot: ' + e.message);
    }
  }
  const sceneRow = el('div', 'ls-scene-buttons');
  const sceneButton = (id, label, ico, action) => {
    const b = button(label, ico, () => run(action));
    b.id = id;
    return b;
  };
  sceneRow.append(
    sceneButton('scene-prev', 'Previous scene', 'prev', 'prevScene'),
    sceneButton('scene-random', 'Random scene', 'shuffle', 'randomScene'),
    sceneButton('scene-next', 'Next scene', 'next', 'nextScene'),
    button('Keyboard shortcuts', 'keyboard', () => showHelp()),
    button('Settings', 'gear', () => (location.hash = 'settings')),
  );
  const stripHead = el('div', 'audio-heading');
  const stripTitle = el('label');
  stripTitle.innerHTML = icon('controls') + ' Master';
  stripHead.append(stripTitle, sceneRow);
  strip.append(stripHead, speedRow, dimRow, tempoRow);
  document.querySelector('.inspector')?.append(strip);

  // ── Present on this screen ─────────────────────────────────────────────
  const layer = el('div', 'ls-present');
  layer.id = 'present-layer';
  layer.hidden = true;
  layer.tabIndex = -1;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-label', 'Presenting the program');
  const presentCanvas = el('canvas', 'ls-present-canvas');
  const mappedHost = el('div', 'ls-present-mapped');
  const mappedCanvas = el('canvas');
  mappedHost.append(mappedCanvas);
  let mapped = null;
  const hud = el('div', 'ls-hud');
  const info = el('div', 'ls-hud-info');
  const infoName = el('strong');
  const infoCue = el('span');
  info.append(infoName, infoCue);
  const hudPlay = button('Pause or resume', 'pause', () => run('togglePlay'));
  const hudBlack = button('Blackout', 'black', () => run('blackout'));
  const hudFade = button('Fade to black', 'fade', () => run('fadeBlack'));
  const hudFreeze = button('Freeze frame', 'freeze', () => run('freeze'));
  const hudSpeed = el('output', 'ls-hud-speed');
  const hudControls = el('div', 'ls-hud-buttons');
  hudControls.append(
    button('Back to previous cue', 'prev', () => run('prevCue')),
    button('Go: next cue', 'play', () => run('nextCue')),
    button('Cut to next cue', 'next', () => run('cutCue')),
    el('span', 'ls-hud-sep'),
    button('Previous scene', 'up', () => run('prevScene')),
    button('Random scene', 'shuffle', () => run('randomScene')),
    button('Next scene', 'down', () => run('nextScene')),
    el('span', 'ls-hud-sep'),
    hudPlay,
    hudFreeze,
    hudFade,
    hudBlack,
    el('span', 'ls-hud-sep'),
    button('Slower', 'minus', () => run('speedDown')),
    hudSpeed,
    button('Faster', 'plus', () => run('speedUp')),
    el('span', 'ls-hud-sep'),
    button('Keyboard shortcuts', 'keyboard', () => showHelp()),
    button('Stop presenting (Esc)', 'close', () => stopPresent()),
  );
  hud.append(info, hudControls);
  layer.append(presentCanvas, mappedHost, hud);
  document.body.append(layer);
  let presenting = false,
    idleTimer = 0;
  function wake() {
    layer.classList.remove('ls-idle');
    clearTimeout(idleTimer);
    const s = v()['present.hudSeconds'];
    if (s > 0) idleTimer = setTimeout(() => layer.classList.add('ls-idle'), s * 1000);
  }
  on(layer, 'pointermove', wake);
  on(layer, 'pointerdown', wake);
  on(layer, 'dblclick', (e) => {
    if (e.target === presentCanvas || e.target.closest('.ls-present-mapped')) stopPresent();
  });
  async function present() {
    if (presenting) return stopPresent();
    presenting = true;
    layer.hidden = false;
    document.documentElement.classList.add('ls-presenting');
    layer.classList.toggle('ls-hide-cursor', v()['present.hideCursor']);
    layer.focus({ preventScroll: true });
    wake();
    sync();
    if (v()['present.fullscreen'] && document.fullscreenEnabled !== false) {
      try {
        await layer.requestFullscreen({ navigationUI: 'hide' });
        // Escape may have ended the presentation before fullscreen finished entering.
        if (!presenting && document.fullscreenElement === layer) document.exitFullscreen().catch(() => {});
      } catch {
        notify('Fullscreen was refused, so the program fills this window. Press Esc to return.');
      }
    }
    renderPresent();
  }
  function stopPresent() {
    if (!presenting) return;
    presenting = false;
    layer.hidden = true;
    document.documentElement.classList.remove('ls-presenting');
    clearTimeout(idleTimer);
    if (document.fullscreenElement === layer) document.exitFullscreen().catch(() => {});
    mapped?.dispose();
    mapped = null;
  }
  on(document, 'fullscreenchange', () => {
    if (presenting && v()['present.fullscreen'] && document.fullscreenElement !== layer) stopPresent();
  });
  let mapCache = null,
    mapAge = 0;
  function mapping() {
    const now = performance.now();
    if (!mapCache || now - mapAge > 400) {
      mapCache = getMapping();
      mapAge = now;
    }
    return mapCache;
  }
  const presentCtx = presentCanvas.getContext('2d', { alpha: false });
  function renderPresent() {
    if (!presenting) return;
    const values = v();
    const width = layer.clientWidth,
      height = layer.clientHeight,
      dpr = window.devicePixelRatio || 1;
    if (!width || !height || !program.width) return;
    const useMap = values['present.source'] === 'mapped';
    presentCanvas.hidden = useMap;
    mappedHost.hidden = !useMap;
    layer.style.background = values['present.background'];
    if (useMap) {
      const conf = mapping();
      const out = conf?.outputs?.[conf.selected];
      if (!out) return;
      mapped ||= createMappedOutput(mappedCanvas);
      mapped.render(program, out, { width, height, dpr, grid: conf.grid, blackout: getInfo().blackout });
      return;
    }
    const pw = Math.round(width * dpr),
      ph = Math.round(height * dpr);
    if (presentCanvas.width !== pw || presentCanvas.height !== ph) {
      presentCanvas.width = pw;
      presentCanvas.height = ph;
    }
    presentCtx.fillStyle = values['present.background'];
    presentCtx.fillRect(0, 0, pw, ph);
    const [x, y, w, h] = fitRect(program.width, program.height, pw, ph, values['present.fit']);
    presentCtx.drawImage(program, x, y, w, h);
  }

  // ── Floating preview (picture in picture) ──────────────────────────────
  let pip = null;
  async function togglePip() {
    if (pip) return closePip();
    try {
      if (window.documentPictureInPicture) {
        const win = await window.documentPictureInPicture.requestWindow({ width: 480, height: 270 });
        const canvas = win.document.createElement('canvas');
        win.document.title = 'Prism Stage preview';
        win.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
        canvas.style.cssText = 'width:100vw;height:100vh;display:block;object-fit:contain';
        win.document.body.append(canvas);
        pip = { win, canvas, ctx: canvas.getContext('2d', { alpha: false }), last: 0 };
        win.addEventListener('pagehide', () => {
          if (pip?.win === win) pip = null;
          sync();
        });
      } else {
        const video = el('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = program.captureStream(30);
        await video.play();
        await video.requestPictureInPicture();
        pip = { video };
        video.addEventListener('leavepictureinpicture', () => {
          video.srcObject?.getTracks().forEach((t) => t.stop());
          if (pip?.video === video) pip = null;
          sync();
        });
      }
    } catch (e) {
      pip = null;
      notify('Floating preview is unavailable here. ' + (e?.message || ''));
    }
    sync();
  }
  function closePip() {
    if (pip?.win) pip.win.close();
    if (pip?.video) document.exitPictureInPicture?.().catch(() => {});
    pip = null;
    sync();
  }
  function renderPip(now) {
    if (!pip?.win || now - pip.last < 33) return;
    pip.last = now;
    const { canvas, ctx } = pip;
    if (canvas.width !== program.width || canvas.height !== program.height) {
      canvas.width = program.width;
      canvas.height = program.height;
    }
    ctx.drawImage(program, 0, 0);
  }

  // ── Mini monitor on other pages ────────────────────────────────────────
  const mini = el('div', 'ls-mini');
  mini.id = 'mini-monitor';
  mini.hidden = true;
  const miniCanvas = el('canvas');
  const miniCtx = miniCanvas.getContext('2d', { alpha: false });
  const miniBar = el('div', 'ls-mini-bar');
  const miniName = el('span');
  miniBar.append(
    miniName,
    button('Go to Live stage', 'stage', () => (location.hash = 'stage')),
    button('Present on this screen', 'present', () => present()),
    button('Hide mini monitor', 'close', () => settings.set('ui.miniMonitor', false)),
  );
  mini.append(miniCanvas, miniBar);
  document.body.append(mini);
  let miniLast = 0;
  function miniVisible() {
    const page = location.hash.slice(1) || 'stage';
    return v()['ui.miniMonitor'] && !presenting && page !== 'stage' && page !== 'settings';
  }
  function renderMini(now) {
    const show = miniVisible();
    if (mini.hidden === show) mini.hidden = !show;
    if (!show || now - miniLast < 50 || !program.width) return;
    miniLast = now;
    const w = v()['ui.miniSize'],
      h = Math.round((w * program.height) / program.width);
    if (miniCanvas.width !== w || miniCanvas.height !== h) {
      miniCanvas.width = w;
      miniCanvas.height = h;
    }
    miniCtx.drawImage(program, 0, 0, w, h);
    const name = getInfo().scene;
    if (miniName.textContent !== name) miniName.textContent = name;
  }

  // ── Projector window placement ─────────────────────────────────────────
  let screens = null;
  async function detectDisplays(prompt = true) {
    if (!('getScreenDetails' in window)) {
      if (prompt) notify('This browser cannot list displays. Drag the output window to the projector instead.');
      return [];
    }
    try {
      if (!prompt) {
        const state = await navigator.permissions.query({ name: 'window-management' });
        if (state.state !== 'granted') return [];
      }
      screens = await window.getScreenDetails();
      screens.addEventListener?.('screenschange', () => settingsPageRefresh?.());
      return listDisplays();
    } catch (e) {
      if (prompt) notify('Display access was not granted. ' + (e?.message || ''));
      return [];
    }
  }
  const displayId = (s) => [s.label || 'Display', s.left, s.top, s.width, s.height].join('|');
  function listDisplays() {
    return (screens?.screens || []).map((s, i) => ({
      id: displayId(s),
      label:
        (s.label || 'Display ' + (i + 1)) +
        ' · ' + s.width + ' × ' + s.height +
        (s.isPrimary ? ' · primary' : '') +
        (s === screens.currentScreen ? ' · this screen' : ''),
    }));
  }
  function windowFeatures() {
    const values = v();
    let w = values['output.width'],
      h = values['output.height'],
      pos = '';
    const target = screens?.screens.find((s) => displayId(s) === values['output.display']);
    if (target) {
      if (values['output.coverDisplay']) {
        w = target.availWidth;
        h = target.availHeight;
      }
      pos = ',left=' + target.availLeft + ',top=' + target.availTop;
    }
    return 'popup,width=' + Math.round(w) + ',height=' + Math.round(h) + pos;
  }
  detectDisplays(false);
  let settingsPageRefresh = null;

  // ── Keyboard ───────────────────────────────────────────────────────────
  const handlers = {
    togglePlay: actions.togglePlay,
    blackout: actions.blackout,
    fadeBlack: toggleFadeBlack,
    freeze: toggleFreeze,
    present: () => present(),
    openOutput: actions.openOutput,
    pip: () => togglePip(),
    miniMonitor: () => settings.set('ui.miniMonitor', !v()['ui.miniMonitor']),
    nextCue: actions.nextCue,
    cutCue: actions.cutCue,
    prevCue: actions.prevCue,
    nextScene: () => actions.stepScene(1),
    prevScene: () => actions.stepScene(-1),
    randomScene: actions.randomScene,
    speedUp: () => settings.set('playback.speed', Math.round((v()['playback.speed'] + v()['playback.speedStep']) * 100) / 100),
    speedDown: () => settings.set('playback.speed', Math.round((v()['playback.speed'] - v()['playback.speedStep']) * 100) / 100),
    speedReset: () => settings.set('playback.speed', 1),
    dimUp: () => settings.set('look.dimmer', Math.round(v()['look.dimmer'] * 100 + v()['playback.dimStep']) / 100),
    dimDown: () => settings.set('look.dimmer', Math.round(v()['look.dimmer'] * 100 - v()['playback.dimStep']) / 100),
    tap,
    autopilot: () => {
      const next = !v()['tempo.autopilot'];
      settings.set('tempo.autopilot', next);
      if (next) {
        anchor = performance.now();
        lastBeat = 0;
      }
      notify(next ? 'Autopilot on: changing every ' + v()['tempo.beats'] + ' beats.' : 'Autopilot off.');
    },
    still: actions.still,
    record: actions.record,
    settings: () => (location.hash = 'settings'),
    help: () => showHelp(),
    ...extraHandlers,
  };
  function run(id) {
    try {
      handlers[id]?.();
    } catch (e) {
      notify(e.message);
    }
    sync();
    if (presenting) wake();
  }
  on(window, 'keydown', (e) => {
    if (e.key === 'Escape') {
      if (!help.hidden) return hideHelp();
      if (presenting) return stopPresent();
      // Esc hands the keyboard back to the shortcuts from a focused control.
      if (e.target?.closest?.('input[type=range],input[type=checkbox],button,select')) e.target.blur();
    }
    const values = v();
    if (!values['keys.enabled'] || e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (typingTarget(t)) return;
    // Sliders, switches and buttons keep the keys they use themselves; every other
    // shortcut (blackout included) still works while one of them has focus.
    if (t.closest?.('input[type=range]') && SLIDER_KEYS.has(e.code)) return;
    if (t.closest?.('button,a,summary,input[type=checkbox],input[type=radio]') && (e.code === 'Space' || e.code === 'Enter'))
      return;
    const code = eventCode(e);
    if (values['keys.cueNumbers'] && /^Digit[1-9]$/.test(code)) {
      e.preventDefault();
      try {
        actions.takeCue(Number(code.slice(5)) - 1);
      } catch (err) {
        notify(err.message);
      }
      if (presenting) wake();
      return;
    }
    const match = ACTIONS.find(([id]) => values['keys.' + id] === code);
    if (!match) return;
    e.preventDefault();
    run(match[0]);
  });

  // ── Shortcut help ──────────────────────────────────────────────────────
  const help = el('div', 'ls-help');
  help.hidden = true;
  help.setAttribute('role', 'dialog');
  help.setAttribute('aria-label', 'Keyboard shortcuts');
  function showHelp() {
    const values = v();
    const box = el('div', 'ls-help-box');
    const head = el('div', 'ls-help-head');
    head.append(el('h2', null, 'Keyboard shortcuts'), button('Close', 'close', hideHelp));
    const list = el('dl');
    for (const [id, label] of ACTIONS) {
      if (!values['keys.' + id]) continue;
      list.append(el('dt', null, keyLabel(values['keys.' + id])), el('dd', null, label));
    }
    if (values['keys.cueNumbers']) list.append(el('dt', null, '1 – 9'), el('dd', null, 'Take that cue'));
    list.append(el('dt', null, 'Esc'), el('dd', null, 'Stop presenting'));
    const edit = el('button', 'secondary', 'Change shortcuts');
    edit.type = 'button';
    edit.onclick = () => {
      hideHelp();
      stopPresent();
      location.hash = 'settings';
      requestAnimationFrame(() => document.getElementById('settings-keys')?.scrollIntoView());
    };
    box.append(head, list, edit);
    help.replaceChildren(box);
    help.hidden = false;
    (presenting ? layer : document.body).append(help);
    box.querySelector('button')?.focus();
  }
  function hideHelp() {
    help.hidden = true;
  }
  on(help, 'click', (e) => {
    if (e.target === help) hideHelp();
  });

  // ── State reflection ───────────────────────────────────────────────────
  function shortcutFor(id) {
    const values = v();
    const code = values['keys.' + id];
    return values['keys.enabled'] && code ? ' (' + keyLabel(code) + ')' : '';
  }
  function sync() {
    const values = v();
    const s = values['playback.speed'];
    const speedText = (Math.round(s * 100) / 100).toFixed(2).replace(/0$/, '') + '×';
    speed.value = s;
    speed.style.setProperty('--value', ((s - 0.1) / 3.9) * 100 + '%');
    speedOut.textContent = hudSpeed.textContent = speedText;
    bpmOut.textContent = (Math.round(values['tempo.bpm'] * 10) / 10) + ' BPM';
    autoBtn.setAttribute('aria-pressed', String(values['tempo.autopilot']));
    detectBtn.disabled = !audioTempoActive(values['tempo.source'], true);
    detectBtn.setAttribute('aria-pressed', String(audioTempoActive(values['tempo.source'], values['tempo.detect'])));
    tapBtn.title = 'Tap tempo' + shortcutFor('tap');
    autoBtn.title = 'Change scenes on the beat' + shortcutFor('autopilot');
    const d = Math.round(values['look.dimmer'] * 100);
    dim.value = d;
    dim.style.setProperty('--value', d + '%');
    dimOut.textContent = d + '%';
    const fading = fade.to === 0;
    for (const b of [fadeBtn, hudFade]) {
      b.setAttribute('aria-pressed', String(fading));
      b.title = fading ? 'Fade back up' : 'Fade to black';
    }
    for (const b of [freezeBtn, hudFreeze]) b.setAttribute('aria-pressed', String(frozen));
    pipBtn.setAttribute('aria-pressed', String(!!pip));
    miniToggle.setAttribute('aria-pressed', String(values['ui.miniMonitor']));
    const state = getInfo();
    hudPlay.innerHTML = icon(state.playing ? 'pause' : 'play');
    hudBlack.setAttribute('aria-pressed', String(state.blackout));
    info.hidden = !values['present.showInfo'];
    infoName.textContent = state.scene;
    infoCue.textContent = state.cue;
    layer.classList.toggle('ls-hide-cursor', values['present.hideCursor']);
    document.documentElement.style.setProperty('--accent', values['ui.accent']);
    document.documentElement.classList.toggle('reduce-motion', values['ui.reduceMotion']);
    mini.dataset.corner = values['ui.miniCorner'];
    mini.style.width = values['ui.miniSize'] + 'px';
    const shortcut = shortcutFor;
    presentBtn.title = 'Present on this screen' + shortcut('present');
    pipBtn.title = 'Floating preview window' + shortcut('pip');
    freezeBtn.title = (frozen ? 'Unfreeze' : 'Freeze frame') + shortcut('freeze');
    fadeBtn.title = (fading ? 'Fade back up' : 'Fade to black') + shortcut('fadeBlack');
  }
  disposers.push(
    settings.subscribe((keys) => {
      if (keys.some((k) => k.startsWith('look.') || k.startsWith('present.'))) invalidate();
      sync();
      if (presenting && keys.includes('present.hudSeconds')) wake();
    }),
  );
  let infoAge = 0;
  sync();

  return {
    postProcess,
    shouldRender,
    renderOutputs(now = performance.now()) {
      tickTempo(now);
      renderPresent();
      renderPip(now);
      renderMini(now);
      if (presenting && now - infoAge > 250) {
        infoAge = now;
        const state = getInfo();
        if (infoName.textContent !== state.scene) infoName.textContent = state.scene;
        if (infoCue.textContent !== state.cue) infoCue.textContent = state.cue;
      }
    },
    speed: () => v()['playback.speed'],
    // Runs a shortcut action by id (gamepad and other control surfaces).
    run,
    // Beat position for scenes, shaders and quantised cues.
    beatInfo: (now = performance.now()) => beatInfo(v()['tempo.bpm'], anchor, now, v()['tempo.beatsPerBar'] || 4),
    // External clocks (MIDI clock) place beat `beats` at `now` without resetting the count.
    syncBeat(now, beats) {
      anchor = now - beats * (60000 / v()['tempo.bpm']);
    },
    // Link and Pro DJ Link report the beat many times a second: small differences
    // are eased out so the beat light and LFOs do not jitter, large ones snap.
    followBeat(now, beats) {
      const target = now - beats * (60000 / v()['tempo.bpm']),
        diff = target - anchor;
      anchor += Math.abs(diff) > 40 ? diff : diff * 0.3;
    },
    get frozen() {
      return frozen;
    },
    get presenting() {
      return presenting;
    },
    get fading() {
      return fade.level !== fade.to;
    },
    alignBeat,
    present,
    stopPresent,
    togglePip,
    toggleFreeze,
    toggleFadeBlack,
    sync,
    windowFeatures,
    detectDisplays,
    listDisplays,
    onDisplaysChanged(fn) {
      settingsPageRefresh = fn;
    },
    showHelp,
    dispose() {
      stopPresent();
      closePip();
      for (const d of disposers) d();
      layer.remove();
      mini.remove();
      help.remove();
    },
  };
}
