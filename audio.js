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
  const bins = new Uint8Array(512);
  const waveform = new Uint8Array(1024);
  const signal = { bass: 0, mid: 0, treble: 0, level: 0, spectrum: bins, sampleRate: 44100, waveform };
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
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.68;
    }
    await context.resume();
  }
  // useMic and useTrack resolve true when their source became active, or false when a
  // later selection superseded them while they waited, so callers never announce a stale source.
  async function useMic() {
    const token = ++request;
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('Microphone input requires localhost or HTTPS and browser permission.');
    let next;
    try {
      await init();
      if (token !== request) return false;
      next = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      if (token !== request) return false;
      throw e;
    }
    if (token !== request) {
      next.getTracks().forEach((t) => t.stop());
      return false;
    }
    disconnect();
    stream = next;
    source = context.createMediaStreamSource(next);
    source.connect(analyser);
    mode = 'mic';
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
  function avg(start, end) {
    let sum = 0;
    for (let i = start; i < end; i++) sum += bins[i];
    return sum / ((end - start) * 255);
  }
  function sample(t) {
    signal.sampleRate = mode === 'mic' || mode === 'track' ? context.sampleRate : 44100;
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
      const binAt = (hz) =>
        Math.min(
          bins.length - 1,
          Math.max(1, Math.round((hz * analyser.fftSize) / context.sampleRate)),
        );
      signal.bass = avg(1, Math.max(2, binAt(250)));
      signal.mid = avg(binAt(250), binAt(2500));
      signal.treble = avg(binAt(2500), Math.max(binAt(2500) + 1, binAt(12000)));
      let squares = 0;
      for (const x of waveform) squares += ((x - 128) / 128) ** 2;
      signal.level = Math.min(1, 2 * Math.sqrt(squares / waveform.length));
    }
    return signal;
  }
  return {
    set,
    useMic,
    useTrack,
    sample,
    recordTrack() {
      if (!['mic', 'track'].includes(mode) || !analyser)
        throw new Error('Select a microphone or local audio file to record its sound.');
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
