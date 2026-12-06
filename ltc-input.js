// "Follow LTC" for the show clock: listens to an audio input of its own (so it
// never fights the visuals' audio input) and chases cues from SMPTE LTC.
import { createLtcDecoder } from './ltc.js';
import { clockFromAddress, clockLabel } from './show-clock.js';

export function mountLtcInput(host, { receive, arm, notify }) {
  const row = document.createElement('div');
  row.className = 'cue-settings ltc-row';
  row.innerHTML =
    '<label><input type="checkbox" data-l="on"> Follow LTC timecode from an audio input</label>' +
    '<label>LTC input<select data-l="device"><option value="">Default input</option></select></label>' +
    '<span data-l="status" class="ltc-status" role="status"></span>';
  host.append(row);
  const q = (k) => row.querySelector('[data-l="' + k + '"]');
  let context = null,
    stream = null,
    node = null,
    lastAt = 0,
    timer = 0,
    generation = 0;
  async function devices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const old = q('device').value;
      q('device').replaceChildren(new Option('Default input', ''));
      all
        .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
        .forEach((d, i) => q('device').append(new Option(d.label || 'Input ' + (i + 1), d.deviceId)));
      q('device').value = old;
    } catch {
      /* optional */
    }
  }
  function stop() {
    generation++;
    clearInterval(timer);
    lastAt = 0;
    if (node) {
      node.port.onmessage = null;
      node.disconnect();
    }
    stream?.getTracks().forEach((track) => track.stop());
    context?.close().catch(() => {});
    context = stream = node = null;
    q('status').textContent = '';
  }
  async function start() {
    stop();
    const attempt = generation;
    q('status').textContent = 'Connecting to LTC input…';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Audio input needs localhost or HTTPS.');
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (q('device').value) audio.deviceId = { exact: q('device').value };
      const input = await navigator.mediaDevices.getUserMedia({ audio });
      if (attempt !== generation) {
        input.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = input;
      const owner = (context = new AudioContext());
      await owner.audioWorklet.addModule(new URL('./ltc-worklet.js', import.meta.url));
      if (attempt !== generation) return;

      const source = owner.createMediaStreamSource(input);
      node = new AudioWorkletNode(owner, 'prism-ltc-tap', { numberOfInputs: 1, numberOfOutputs: 0 });
      source.connect(node);
      const decoder = createLtcDecoder(owner.sampleRate);
      node.port.onmessage = (e) => {
        if (attempt !== generation) return;
        for (const f of decoder.push(e.data)) {
          const clock = clockFromAddress(f, f.fps);
          if (!clock) continue;
          lastAt = performance.now();
          q('status').textContent = 'LTC ' + clockLabel(clock) + ' · ' + Math.round(f.fps * 100) / 100 + ' fps';
          receive(clock);
        }
      };
      q('status').textContent = 'Listening for LTC…';
      timer = setInterval(() => {
        if (lastAt && performance.now() - lastAt > 700) {
          q('status').textContent = 'LTC stopped · holding cue position.';
          lastAt = 0;
        }
      }, 300);
      devices();
    } catch (e) {
      if (attempt !== generation) return;
      q('on').checked = false;
      stop();
      notify('LTC input: ' + e.message);
    }
  }
  q('on').onchange = () => {
    if (!q('on').checked) return stop();
    arm();
    return start();
  };
  q('device').onchange = () => {
    if (q('on').checked) return start();
  };
  devices();
  return { stop };
}
