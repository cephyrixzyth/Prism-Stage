const label = document.querySelector('#output-name');
const note = document.querySelector('#output-note');
const full = document.querySelector('#fullscreen');
const index = Number(new URL(location.href).searchParams.get('output'));
if (Number.isInteger(index) && index >= 1 && index <= 16)
  label.textContent = 'Output ' + String(index).padStart(2, '0');
document.title = label.textContent + ' · Prism Stage';
// Window preferences come from the studio's Settings page on this computer.
const prefs = { hud: 2.6, hideCursor: true, clickFullscreen: false, background: '#000000' };
function readPrefs() {
  let raw = {};
  try {
    raw = JSON.parse(localStorage.getItem('prism-stage.settings.v1') || '{}') || {};
  } catch {
    /* Defaults apply. */
  }
  const num = raw['output.hudSeconds'];
  prefs.hud = Number.isFinite(num) ? Math.min(60, Math.max(0.5, num)) : 2.6;
  prefs.hideCursor = raw['output.hideCursor'] !== false;
  prefs.clickFullscreen = raw['output.clickFullscreen'] === true;
  prefs.background = /^#[0-9a-f]{6}$/i.test(raw['output.background'] || '') ? raw['output.background'] : '#000000';
  document.body.classList.toggle('keep-cursor', !prefs.hideCursor);
  document.documentElement.style.background = document.body.style.background = prefs.background;
}
readPrefs();
window.addEventListener('storage', (e) => {
  if (e.key === 'prism-stage.settings.v1') readPrefs();
});
let timer;
function showControls() {
  clearTimeout(timer);
  document.body.classList.remove('idle');
  timer = setTimeout(() => document.body.classList.add('idle'), prefs.hud * 1000);
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    note.textContent = 'Use the browser fullscreen command on this display.';
    showControls();
  }
}
full.addEventListener('click', fullscreen);
const canvas = document.querySelector('#mapped-frame');
canvas.addEventListener('dblclick', () => {
  if (!prefs.clickFullscreen) fullscreen();
});
canvas.addEventListener('click', () => {
  if (prefs.clickFullscreen && !document.fullscreenElement) fullscreen();
});
window.addEventListener('pointermove', showControls);
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'f') {
    e.preventDefault();
    fullscreen();
  } else showControls();
});
if (window.opener) showControls();
else {
  note.textContent = 'Open this output from Projection in Prism Stage.';
  full.hidden = true;
}

// Stall notice: the studio paints this window every frame. If that stops (the
// studio tab closed, crashed, or was paused by the browser), say so on screen
// instead of silently holding the last image.
const stall = document.createElement('div');
stall.id = 'output-stall';
stall.setAttribute('role', 'status');
stall.hidden = true;
stall.style.cssText =
  'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:10px 16px;border-radius:8px;' +
  'background:rgba(20,20,20,.88);color:#f3d7ae;font:14px/1.4 system-ui,sans-serif;max-width:80vw;text-align:center;z-index:5';
document.body.append(stall);
setInterval(() => {
  if (!window.opener && !window.prismFrameAt) return;
  let message = '';
  if (!window.opener || window.opener.closed) message = 'The Prism Stage studio window was closed. This output is holding its last frame.';
  else if (window.prismFrameAt && Date.now() - window.prismFrameAt > 3000)
    message = 'The studio stopped sending frames. Bring the Prism Stage studio window back to resume.';
  stall.textContent = message;
  stall.hidden = !message;
}, 1000);
