// MIDI Time Code transmits eight quarter frames for each complete SMPTE address.
const rates = [
  { nominal: 24, fps: 24 },
  { nominal: 25, fps: 25 },
  { nominal: 30, fps: 30000 / 1001, drop: true },
  { nominal: 30, fps: 30 },
];
export function readClockOrigin(value = '00:00:00:00') {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d[:;][0-2]\d$/.test(value))
    throw Error('Use a show start time from 00:00:00:00 to 23:59:59:29.');
  return value;
}
function frameNumber(hours, minutes, seconds, frame, rate) {
  if (
    hours > 23 ||
    minutes > 59 ||
    seconds > 59 ||
    frame >= rate.nominal ||
    (rate.drop && minutes % 10 !== 0 && seconds === 0 && frame < 2)
  )
    return null;
  const totalMinutes = hours * 60 + minutes;
  const skipped = rate.drop ? 2 * (totalMinutes - Math.floor(totalMinutes / 10)) : 0;
  return (totalMinutes * 60 + seconds) * rate.nominal + frame - skipped;
}
const dayFrames = (rate) => rate.nominal * 86400 - (rate.drop ? 2592 : 0);
export function elapsedFromClock(clock, origin) {
  const { rate, frame } = clock;
  const parts = readClockOrigin(origin).split(/[:;]/).map(Number);
  const start = frameNumber(...parts, rate);
  if (start === null) throw Error('The show start address is invalid at the incoming frame rate.');
  return ((frame - start + dayFrames(rate)) % dayFrames(rate)) / rate.fps;
}
export function clockLabel({ frame, rate }) {
  let nominal = frame;
  if (rate.drop) {
    const rest = frame % 17982;
    nominal += 18 * Math.floor(frame / 17982) + 2 * Math.max(0, Math.floor((rest - 2) / 1798));
  }
  const frames = nominal % rate.nominal,
    whole = Math.floor(nominal / rate.nominal);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map(pad).join(':') +
    (rate.drop ? ';' : ':') +
    pad(frames)
  );
}
export function createQuarterFrameDecoder() {
  const parts = new Uint8Array(8);
  let direction = 0,
    count = 0,
    next = -1;
  function reset() {
    direction = 0;
    count = 0;
    next = -1;
  }
  return {
    reset,
    read(bytes) {
      if (
        bytes?.length !== 2 ||
        bytes[0] !== 0xf1 ||
        !Number.isInteger(bytes[1]) ||
        bytes[1] < 0 ||
        bytes[1] > 127
      )
        return null;
      const type = bytes[1] >> 4;
      if (!count || type !== next) {
        reset();
        if (type !== 0 && type !== 7) return null;
        direction = type === 0 ? 1 : -1;
      }
      parts[type] = bytes[1] & 15;
      count++;
      next = type + direction;
      if (count < 8) return null;
      const shift = direction * 2;
      reset();
      if (parts[1] > 1 || parts[3] > 3 || parts[5] > 3 || parts[7] > 7) return null;
      const rate = rates[parts[7] >> 1];
      const frame = frameNumber(
        parts[6] + 16 * (parts[7] & 1),
        parts[4] + 16 * parts[5],
        parts[2] + 16 * parts[3],
        parts[0] + 16 * parts[1],
        rate,
      );
      if (frame === null) return null;
      return { frame: (frame + shift + dayFrames(rate)) % dayFrames(rate), rate };
    },
  };
}
export function locateCue(cues, seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  let start = 0;
  for (const [index, cue] of cues.entries()) {
    if (seconds < start + cue.seconds) return { index, elapsed: seconds - start };
    start += cue.seconds;
  }
  return null;
}
export function mountShowClock({ node, cues, locate, getOrigin, setOrigin }) {
  const position = node('cue-position'),
    start = node('cue-clock-origin'),
    follow = node('cue-chase'),
    status = node('cue-clock-state');
  let last = 0;
  function disarm() {
    follow.checked = false;
    last = 0;
    status.textContent = '';
  }
  function takeAt(seconds, fromClock) {
    const hit = locateCue(cues(), seconds);
    if (!hit) return false;
    locate(hit, fromClock);
    return true;
  }
  node('cue-locate').onclick = () => {
    disarm();
    try {
      if (!takeAt(position.valueAsNumber, false))
        throw Error('Enter an elapsed time inside the cue list.');
      status.textContent = 'Located at ' + position.value + ' s.';
    } catch (e) {
      status.textContent = e.message;
    }
  };
  start.onchange = () => {
    try {
      setOrigin(readClockOrigin(start.value.trim()));
      status.textContent = follow.checked ? 'Waiting for MIDI timecode.' : '';
    } catch (e) {
      status.textContent = e.message;
      start.value = getOrigin();
    }
  };
  follow.onchange = () => {
    last = 0;
    status.textContent = follow.checked ? 'Waiting for MIDI timecode from the selected input.' : '';
  };
  return {
    get following() {
      return follow.checked;
    },
    disarm,
    restore() {
      disarm();
      start.value = getOrigin();
    },
    portChanged() {
      if (follow.checked) {
        last = 0;
        status.textContent = 'Waiting for MIDI timecode from the selected input.';
      }
    },
    receive(clock) {
      if (!follow.checked || !clock) return;
      last = performance.now();
      try {
        const seconds = elapsedFromClock(clock, getOrigin()),
          label = clockLabel(clock);
        if (takeAt(seconds, true)) status.textContent = label + ' · cue chase';
        else status.textContent = label + ' · outside the cue list';
      } catch (e) {
        status.textContent = e.message;
      }
    },
    tick(now) {
      if (follow.checked && last && now - last > 650) {
        status.textContent = 'Timecode stopped · holding cue position.';
        last = 0;
      }
    },
  };
}

// Converts a decoded LTC address and measured frame rate into the clock shape
// that receive() takes, so LTC can chase cues exactly like MIDI timecode.
export function clockFromAddress({ hours, minutes, seconds, frames, drop }, fps) {
  const rate = drop ? rates[2] : Math.abs(fps - 24) < 0.6 ? rates[0] : Math.abs(fps - 25) < 0.6 ? rates[1] : rates[3];
  const frame = frameNumber(hours, minutes, seconds, frames, rate);
  return frame === null ? null : { frame, rate };
}
