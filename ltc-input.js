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
    decoder = null,
    lastAt = 0,
    timer = 0;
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
    clearInterval(timer);
    node?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    context?.close();
    context = stream = node = decoder = null;
  }
  async function start() {
    stop();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Audio input needs localhost or HTTPS.');
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (q('device').value) audio.deviceId = { exact: q('device').value };
    stream = await navigator.mediaDevices.getUserMedia({ audio });
    context = new AudioContext();
    await context.audioWorklet.addModule(new URL('./ltc-worklet.js', import.meta.url));
    const source = context.createMediaStreamSource(stream);
    node = new AudioWorkletNode(context, 'prism-ltc-tap', { numberOfInputs: 1, numberOfOutputs: 0 });
    source.connect(node);
    decoder = createLtcDecoder(context.sampleRate);
    node.port.onmessage = (e) => {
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
  }
  q('on').onchange = async () => {
    if (!q('on').checked) {
      stop();
      q('status').textContent = '';
      return;
    }
    arm();
    try {
      await start();
    } catch (e) {
      q('on').checked = false;
      stop();
      notify('LTC input: ' + e.message);
      q('status').textContent = '';
    }
  };
  q('device').onchange = () => {
    if (q('on').checked) start().catch((e) => notify('LTC input: ' + e.message));
  };
  devices();
  return { stop };
}
