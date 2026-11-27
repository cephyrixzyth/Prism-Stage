// Audio input device picker and live analysis settings for the stage panel.
export function mountAudioControls({ signal, settings, notify, row, select, onChange }) {
  const KEYS = ['audio.fftSize', 'audio.analyserSmoothing', 'audio.lowCut', 'audio.highCut', 'audio.topCut', 'audio.hitSensitivity'];
  function configure() {
    const v = settings.values();
    signal.configure({
      fftSize: Number(v['audio.fftSize']),
      smoothing: v['audio.analyserSmoothing'],
      edges: [v['audio.lowCut'], v['audio.highCut'], v['audio.topCut']],
      hitSensitivity: v['audio.hitSensitivity'],
    });
  }
  async function fill() {
    let inputs = [];
    try {
      inputs = await signal.listInputs();
    } catch {
      /* Device listing is optional. */
    }
    const current = signal.deviceId || settings.get('audio.device');
    select.replaceChildren(new Option('Default input', ''));
    for (const d of inputs) if (d.id && d.id !== 'default') select.append(new Option(d.label, d.id));
    select.value = [...select.options].some((o) => o.value === current) ? current : '';
  }
  select.addEventListener('change', async () => {
    settings.set('audio.device', select.value);
    try {
      await signal.useMic(select.value);
    } catch (e) {
      notify('Audio input: ' + e.message);
    }
    onChange();
  });
  settings.subscribe((changed) => {
    if (changed.some((k) => KEYS.includes(k))) configure();
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => {
    if (!row.hidden) fill();
  });
  configure();
  return {
    sync() {
      row.hidden = signal.mode !== 'mic';
      if (!row.hidden) fill();
    },
  };
}
