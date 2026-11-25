const label = document.querySelector('#output-name');
const note = document.querySelector('#output-note');
const full = document.querySelector('#fullscreen');
const index = Number(new URL(location.href).searchParams.get('output'));
if (Number.isInteger(index) && index >= 1 && index <= 16)
  label.textContent = 'Output ' + String(index).padStart(2, '0');
document.title = label.textContent + ' · Prism Stage';
let timer;
function showControls() {
  clearTimeout(timer);
  document.body.classList.remove('idle');
  timer = setTimeout(() => document.body.classList.add('idle'), 2600);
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
document.querySelector('canvas').addEventListener('dblclick', fullscreen);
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
