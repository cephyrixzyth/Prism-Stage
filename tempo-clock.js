// Tempo helpers shared by the studio: beat/bar position for scenes and shaders,
// and a MIDI clock (24 pulses per quarter note) follower.

export function audioTempoActive(source, enabled) {
  return source === 'tap' && enabled === true;
}

// Beat position at `now` (ms) for a tempo whose beat 0 started at `anchor` (ms).
export function beatInfo(bpm, anchor, now, beatsPerBar = 4) {
  const beatMs = 60000 / Math.max(1, bpm);
  const beats = (now - anchor) / beatMs;
  const beat = Math.floor(beats);
  const bars = beats / beatsPerBar;
  return {
    bpm,
    beats,
    beat,
    beatPhase: beats - beat,
    bar: Math.floor(bars),
    barPhase: bars - Math.floor(bars),
    beatInBar: ((beat % beatsPerBar) + beatsPerBar) % beatsPerBar,
  };
}

// Follows MIDI realtime messages. Feed it every 0xF8/0xFA/0xFB/0xFC byte with a
// millisecond timestamp; it reports tempo once enough pulses have arrived.
export function createMidiClock({ window = 48 } = {}) {
  let stamps = [],
    pulses = 0,
    running = false;
  return {
    receive(status, now) {
      if (status === 0xfa) {
        // Start: the next pulse is beat 0.
        running = true;
        pulses = 0;
        stamps = [];
        return { type: 'start' };
      }
      if (status === 0xfb) {
        running = true;
        return { type: 'continue' };
      }
      if (status === 0xfc) {
        running = false;
        return { type: 'stop' };
      }
      if (status !== 0xf8) return null;
      stamps.push(now);
      if (stamps.length > window + 1) stamps.shift();
      // A gap longer than a second means the clock stopped and restarted.
      if (stamps.length > 1 && now - stamps[stamps.length - 2] > 1000) stamps = [now];
      const beat = pulses / 24;
      pulses++;
      let bpm = null;
      if (stamps.length >= 13) {
        const span = stamps[stamps.length - 1] - stamps[0];
        const perPulse = span / (stamps.length - 1);
        if (perPulse > 0) bpm = Math.round((60000 / (perPulse * 24)) * 10) / 10;
        if (bpm < 20 || bpm > 300) bpm = null;
      }
      return { type: 'pulse', bpm, running, downbeat: Number.isInteger(beat), beat };
    },
    get running() {
      return running;
    },
  };
}
