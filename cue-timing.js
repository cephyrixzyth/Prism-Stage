// Per-cue timing options (QLab-style): own fade time and curve, transition,
// how the cue advances, pre-wait, and operator notes. Plus a small scheduler
// for takes that wait for pre-wait or the next beat/bar.

export const CURVES = [
  ['linear', 'Linear'],
  ['smooth', 'Smooth (S-curve)'],
  ['in', 'Slow start'],
  ['out', 'Slow end'],
];
export const TRANSITIONS = [
  ['fade', 'Crossfade'],
  ['dip-black', 'Dip to black'],
  ['dip-white', 'Dip to white'],
  ['wipe-left', 'Wipe left'],
  ['wipe-right', 'Wipe right'],
  ['wipe-down', 'Wipe down'],
  ['iris', 'Iris open'],
  ['slide', 'Push left'],
];
export const ADVANCE = [
  ['timer', 'After the hold time'],
  ['follow', 'Straight after its fade (auto-follow)'],
  ['manual', 'Wait for Go'],
];
const ok = (list, v) => list.some(([id]) => id === v);

// Validates the optional timing fields of a stored cue and returns only the
// ones that differ from defaults, so old show files stay byte-identical.
export function readCueOptions(c) {
  const out = {};
  if (c.fade !== undefined) {
    if (typeof c.fade !== 'number' || !Number.isFinite(c.fade) || c.fade < 0 || c.fade > 60)
      throw new Error('Invalid cue fade time.');
    out.fade = Math.round(c.fade * 100) / 100;
  }
  if (c.curve !== undefined) {
    if (!ok(CURVES, c.curve)) throw new Error('Invalid cue fade curve.');
    if (c.curve !== 'linear') out.curve = c.curve;
  }
  if (c.transition !== undefined) {
    if (!ok(TRANSITIONS, c.transition)) throw new Error('Invalid cue transition.');
    if (c.transition !== 'fade') out.transition = c.transition;
  }
  if (c.advance !== undefined) {
    if (!ok(ADVANCE, c.advance)) throw new Error('Invalid cue advance mode.');
    if (c.advance !== 'timer') out.advance = c.advance;
  }
  if (c.preWait !== undefined) {
    if (typeof c.preWait !== 'number' || !Number.isFinite(c.preWait) || c.preWait < 0 || c.preWait > 600)
      throw new Error('Invalid cue pre-wait.');
    if (c.preWait) out.preWait = Math.round(c.preWait * 100) / 100;
  }
  if (c.notes !== undefined) {
    if (typeof c.notes !== 'string' || c.notes.length > 500) throw new Error('Invalid cue notes.');
    if (c.notes.trim()) out.notes = c.notes.trim();
  }
  return out;
}

// Fade for a take: an explicit cut stays a cut; otherwise the cue's own time wins.
export function cueFade(cue, requested, showFade) {
  if (requested === 0) return 0;
  if (cue?.fade !== undefined && requested === showFade) return cue.fade;
  return requested;
}

// Whether the running cue should move on now.
export function shouldAdvance(cue, elapsed, fadeSeconds) {
  const mode = cue?.advance || 'timer';
  if (mode === 'manual') return false;
  if (mode === 'follow') return elapsed >= Math.max(0.05, fadeSeconds);
  return elapsed >= cue.seconds;
}

// Milliseconds until the next beat or bar boundary from a beatInfo() result.
export function quantizeDelay(info, mode, beatsPerBar = 4) {
  if (!info || mode === 'off' || !mode) return 0;
  const beatMs = 60000 / info.bpm;
  if (mode === 'beat') return info.beatPhase < 0.02 ? 0 : (1 - info.beatPhase) * beatMs;
  const remaining = (1 - info.barPhase) * beatsPerBar * beatMs;
  return info.barPhase < 0.005 ? 0 : remaining;
}

export function curveAt(curve, p) {
  const x = Math.min(1, Math.max(0, p));
  if (curve === 'smooth') return x * x * (3 - 2 * x);
  if (curve === 'in') return x * x;
  if (curve === 'out') return 1 - (1 - x) * (1 - x);
  return x;
}

// One pending take at a time; a newer Go replaces it.
export function createTakeScheduler() {
  let pending = null;
  function schedule(run, delayMs, label, now = performance.now()) {
    pending = { run, at: now + delayMs, label };
  }
  return {
    schedule,
    scheduleCue(run, { preWaitMs = 0, quantize = 'off', getBeat, beatsPerBar = 4 }, label, now = performance.now()) {
      pending = null;
      function align(stamp) {
        const delay = quantize === 'off' ? 0 : quantizeDelay(getBeat?.(stamp), quantize, beatsPerBar);
        if (delay > 1) schedule(run, delay, label, stamp);
        else run();
      }
      // Read the clock after pre-wait so tempo changes during the wait are respected.
      if (preWaitMs > 1) schedule(align, preWaitMs, label, now);
      else align(now);
    },
    tick(now = performance.now()) {
      if (!pending || now < pending.at) return false;
      const { run } = pending;
      pending = null;
      run(now);
      return true;
    },
    cancel() {
      pending = null;
    },
    status(now = performance.now()) {
      if (!pending) return '';
      return pending.label + ' in ' + Math.max(0, (pending.at - now) / 1000).toFixed(1) + ' s';
    },
    get pending() {
      return !!pending;
    },
  };
}
