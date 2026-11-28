// Body control: the default camera watches the performer and their hands,
// position and movement move macros or live controls. Pose detection runs on
// this computer (camera-ai.js) and only while Settings › Body control is on.
import { createBodyTracker } from './camera-ai.js';
import { cameraStatus, enableCamera, keepCamera } from './media-camera.js';

export const BODY_INPUTS = [
  ['leftHand', 'left', 'Left hand'],
  ['rightHand', 'right', 'Right hand'],
  ['spread', 'spread', 'Hands apart'],
  ['position', 'position', 'Position'],
  ['energy', 'energy', 'Energy'],
];

// Applies one frame of measures. Returns the smoothed values it applied.
export function applyBody(m, smoothed, values, { targets, setMacro, applyTarget }) {
  const ease = Math.min(0.95, Math.max(0, values['body.smoothing'] ?? 0.6));
  const out = {};
  for (const [key, measure] of BODY_INPUTS) {
    const raw = m[measure];
    if (raw == null) continue;
    const v = smoothed[key] == null ? raw : smoothed[key] * ease + raw * (1 - ease);
    smoothed[key] = v;
    out[key] = v;
    const target = values['body.' + key];
    if (!target) continue;
    const macro = /^macro\.(\d)$/.exec(target);
    if (macro) setMacro(Number(macro[1]) - 1, v);
    else {
      const t = targets.get(target);
      if (t) applyTarget(target, t.min + (t.max - t.min) * v);
    }
  }
  return out;
}

export function createBodyControl({ settings, targets, setMacro, applyTarget, run, notify = () => {} }) {
  let video = null,
    release = null,
    tracker = null,
    smoothed = {},
    measures = {},
    lost = true,
    handsUpSince = 0,
    gestureArmed = true,
    statusText = '';
  const listeners = new Set();

  function start() {
    if (video) return;
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    tracker ||= createBodyTracker();
    release = keepCamera((stream) => {
      if (!video) return;
      video.srcObject = stream;
      if (stream) video.play().catch(() => {});
    });
  }
  function stop() {
    if (!video) return;
    video.pause();
    video.srcObject = null;
    video = null;
    release?.();
    release = null;
    tracker?.dispose();
    tracker = null;
    lost = true;
    smoothed = {};
    measures = {};
  }
  function sync() {
    if (settings.get('body.enabled')) start();
    else stop();
  }
  settings.subscribe((keys) => {
    if (keys.includes('body.enabled')) sync();
  });
  sync();

  function tick(now) {
    if (!video) return;
    const values = settings.values();
    const m = tracker.update(video, now, values['body.mirror']);
    if (!m) return;
    if (m.lost) {
      lost = true;
      handsUpSince = 0;
      return;
    }
    lost = false;
    measures = applyBody(m, smoothed, values, { targets, setMacro, applyTarget });
    const action = values['body.gesture'];
    if (m.handsUp) {
      handsUpSince ||= now;
      if (action && gestureArmed && now - handsUpSince > 500) {
        gestureArmed = false;
        run(action);
      }
    } else {
      handsUpSince = 0;
      gestureArmed = true;
    }
  }

  function status() {
    if (!settings.get('body.enabled')) return { state: 'off', text: 'Body control is off.' };
    const cam = cameraStatus();
    if (!cam.stream)
      return { state: 'camera', text: cam.requesting ? 'Waiting for camera access…' : 'The camera is off. Enable it to start tracking.' };
    const t = tracker?.status;
    if (t === 'loading') return { state: 'loading', text: 'Loading body tracking…' };
    if (t && t !== 'ready') return { state: 'error', text: t };
    if (lost) return { state: 'lost', text: 'Step into the camera picture: shoulders and hands need to be visible.' };
    return { state: 'tracking', text: 'Tracking.', measures };
  }

  // Settings panel: camera button and live meters.
  function mount(content) {
    const line = document.createElement('p');
    line.className = 'cx-status';
    const enable = document.createElement('button');
    enable.type = 'button';
    enable.className = 'secondary';
    enable.textContent = 'Enable camera';
    enable.id = 'body-camera';
    enable.onclick = () => enableCamera().catch((e) => notify(e.message));
    const meters = document.createElement('div');
    meters.className = 'body-meters';
    const bars = new Map();
    for (const [key, , label] of BODY_INPUTS) {
      const row = document.createElement('label');
      const meter = document.createElement('meter');
      meter.min = 0;
      meter.max = 1;
      meter.dataset.input = key;
      row.append(label, meter);
      meters.append(row);
      bars.set(key, meter);
    }
    content.append(line, enable, meters);
    const paint = () => {
      const s = status();
      if (statusText !== s.text) statusText = s.text;
      line.textContent = s.text;
      line.dataset.tone = s.state === 'tracking' ? 'ok' : s.state === 'off' ? '' : 'warn';
      enable.hidden = s.state !== 'camera';
      meters.hidden = s.state !== 'tracking';
      for (const [key, meter] of bars) meter.value = s.measures?.[key] ?? 0;
    };
    paint();
    const timer = setInterval(paint, 250);
    listeners.add(() => clearInterval(timer));
  }

  return {
    tick,
    status,
    mount,
    get active() {
      return Boolean(video);
    },
    dispose() {
      stop();
      listeners.forEach((fn) => fn());
    },
  };
}
