import { FFT_SIZES, bandRanges, crossovers, createOnsetDetector } from './audio-analysis.js';

// Microphone audio is analyzed locally. Only an explicitly selected track is routed to speakers.
export function createInput(player, onEnded) {
  let context,
    analyser,
    source,
    trackNode,
    stream,
    url,
    mode = 'pulse',
    request = 0;
  let bins = new Uint8Array(512);
  let waveform = new Uint8Array(1024);
  const signal = {
    bass: 0,
    mid: 0,
    treble: 0,
    level: 0,
    hit: 0,
    presence: 0,
    spectrum: bins,
    sampleRate: 44100,
    waveform,
  };
  // Analysis options from Settings; configure() applies them live.
  const options = { fftSize: 1024, smoothing: 0.68, edges: [250, 2500, 12000], hitSensitivity: 1.5 };
  const onset = createOnsetDetector();
  let lastSampleT = NaN;
  function applyAnalyser() {
    if (!analyser) return;
    if (analyser.fftSize !== options.fftSize) analyser.fftSize = options.fftSize;
    analyser.smoothingTimeConstant = options.smoothing;
    // Presets read spectrum/waveform by reference each frame, so swap the arrays in place.
    if (bins.length !== options.fftSize / 2) {
      bins = new Uint8Array(options.fftSize / 2);
      waveform = new Uint8Array(options.fftSize);
      signal.spectrum = bins;
      signal.waveform = waveform;
    }
  }
  function disconnect() {
    if (source) {
      source.disconnect();
      source = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    player.pause();
    player.removeAttribute('src');
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  }
  function set(modeName) {
    request++;
    disconnect();
    mode = modeName;
  }
  async function init() {
    context ||= new (window.AudioContext || window.webkitAudioContext)();
    if (!analyser) {
      analyser = context.createAnalyser();
      applyAnalyser();
    }
    await context.resume();
  }
  // useMic and useTrack resolve true when their source became active, or false when a
  // later selection superseded them while they waited, so callers never announce a stale source.
  async function useMic(deviceId = '') {
    const token = ++request;
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('Microphone input requires localhost or HTTPS and browser permission.');
    let next;
    try {
      await init();
      if (token !== request) return false;
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (deviceId) audio.deviceId = { exact: deviceId };
      try {
        next = await navigator.mediaDevices.getUserMedia({ audio });
      } catch (e) {
        // A remembered device that was unplugged falls back to the default input.
        if (!deviceId || (e?.name !== 'OverconstrainedError' && e?.name !== 'NotFoundError')) throw e;
        delete audio.deviceId;
        next = await navigator.mediaDevices.getUserMedia({ audio });
      }
    } catch (e) {
      if (token !== request) return false;
      throw e;
    }
    return attachStream(next, token, 'mic');
  }
  // Tab or system audio through screen sharing: a music app or a browser tab on
  // this computer drives the visuals without a loopback driver.
  async function useSystem() {
    const token = ++request;
    if (!navigator.mediaDevices?.getDisplayMedia)
      throw new Error('This browser cannot capture tab or system audio. Try Chrome or Edge.');
    let next;
    try {
      await init();
      if (token !== request) return false;
      next = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'include',
        selfBrowserSurface: 'exclude',
      });
    } catch (e) {
      if (token !== request) return false;
      throw e;
    }
    // Only the sound is needed; dropping video stops the "sharing" capture cost.
    next.getVideoTracks().forEach((t) => t.stop());
    if (!next.getAudioTracks().length) {
      next.getTracks().forEach((t) => t.stop());
      if (token !== request) return false;
      throw new Error('No sound was shared. Choose a tab or screen and tick "Share audio".');
    }
    return attachStream(next, token, 'system');
  }
  function attachStream(next, token, kind) {
    if (token !== request) {
      next.getTracks().forEach((t) => t.stop());
      return false;
    }
    disconnect();
    stream = next;
    source = context.createMediaStreamSource(next);
    source.connect(analyser);
    mode = kind;
    next.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (stream === next) {
        set('off');
        onEnded();
      }
    });
    return true;
  }
  async function useTrack(file) {
    const token = ++request;
    try {
      await init();
    } catch (e) {
      if (token !== request) return false;
      throw e;
    }
    if (token !== request) return false;
    disconnect();
    url = URL.createObjectURL(file);
    trackNode ||= context.createMediaElementSource(player);
    source = trackNode;
    source.connect(analyser);
    source.connect(context.destination);
    player.src = url;
    player.loop = true;
    mode = 'track';
    try {
      await player.play();
    } catch (e) {
      // Switching sources pauses the player, which rejects this play() as interrupted.
      if (token !== request) return false;
      set('off');
      throw e;
    }
    return token === request;
  }
  function avg([start, end]) {
    let sum = 0;
    for (let i = start; i < end; i++) sum += bins[i];
    return sum / ((end - start) * 255);
  }
  function sample(t) {
    const live = mode === 'mic' || mode === 'track' || mode === 'system';
    signal.sampleRate = live ? context.sampleRate : 44100;
    const fresh = t !== lastSampleT;
    lastSampleT = t;
    if (mode === 'pulse') {
      const beat = Math.pow(1 - ((t * 1.25) % 1), 3);
      Object.assign(signal, {
        bass: 0.16 + 0.62 * beat,
        mid: 0.22 + 0.17 * Math.sin(t * 1.4),
        treble: 0.08 + 0.11 * (1 + Math.sin(t * 2.7)),
        level: 0.17 + 0.45 * beat,
      });
      // The internal pulse is synthesized at two known frequencies.
      bins.fill(0);
      bins[7] = Math.round(signal.bass * 220);
      bins[21] = Math.round(signal.mid * 150);
      for (let i = 0; i < waveform.length; i++)
        waveform[i] =
          128 +
          Math.round(
            45 * signal.bass * Math.sin(i * 0.043 + t * 2.7) + 26 * signal.mid * Math.sin(i * 0.13 + t),
          );
    } else if (mode === 'off') {
      Object.assign(signal, { bass: 0, mid: 0, treble: 0, level: 0 });
      waveform.fill(128);
      bins.fill(0);
    } else {
      analyser.getByteFrequencyData(bins);
      analyser.getByteTimeDomainData(waveform);
      const ranges = bandRanges(
        crossovers(...options.edges, context.sampleRate / 2),
        analyser.fftSize,
        context.sampleRate,
      );
      signal.bass = avg(ranges.bass);
      signal.mid = avg(ranges.mid);
      signal.treble = avg(ranges.treble);
      let squares = 0;
      for (const x of waveform) squares += ((x - 128) / 128) ** 2;
      signal.level = Math.min(1, 2 * Math.sqrt(squares / waveform.length));
    }
    // Hits follow the bass-weighted level; several readers in one frame share one update.
    if (fresh) {
      const o = onset(Math.max(signal.bass, signal.level), t, { sensitivity: options.hitSensitivity });
      signal.hit = o.hit;
      signal.presence = o.presence;
    }
    return signal;
  }
  return {
    set,
    useMic,
    useSystem,
    useTrack,
    sample,
    // Applies analysis settings: FFT size, analyser smoothing, crossovers, hit sensitivity.
    configure(next = {}) {
      if (FFT_SIZES.includes(Number(next.fftSize))) options.fftSize = Number(next.fftSize);
      if (Number.isFinite(next.smoothing)) options.smoothing = Math.min(0.99, Math.max(0, next.smoothing));
      if (Array.isArray(next.edges) && next.edges.length === 3 && next.edges.every(Number.isFinite))
        options.edges = next.edges.slice();
      if (Number.isFinite(next.hitSensitivity)) options.hitSensitivity = next.hitSensitivity;
      applyAnalyser();
    },
    // Audio inputs the browser can name (labels appear once microphone access was granted).
    async listInputs() {
      if (!navigator.mediaDevices?.enumerateDevices) return [];
      const all = await navigator.mediaDevices.enumerateDevices();
      return all
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ id: d.deviceId, label: d.label || 'Input ' + (i + 1) }));
    },
    get deviceId() {
      return stream?.getAudioTracks()[0]?.getSettings?.().deviceId || '';
    },
    recordTrack() {
      if (!['mic', 'track', 'system'].includes(mode) || !analyser)
        throw new Error('Select a microphone, shared audio or local audio file to record its sound.');
      const destination = context.createMediaStreamDestination();
      analyser.connect(destination);
      const track = destination.stream.getAudioTracks()[0];
      return {
        track,
        release() {
          analyser.disconnect(destination);
          track.stop();
        },
      };
    },
    get mode() {
      return mode;
    },
    dispose() {
      set('off');
      context?.close();
    },
  };
}
