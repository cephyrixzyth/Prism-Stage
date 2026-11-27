// Gamepad as a control surface: buttons run shortcut actions, sticks and
// triggers drive any slider by id (macros, crossfader, dimmer, effects).
// Standard-mapping button names (W3C Gamepad "standard" layout).
export const BUTTONS = [
  'A / Cross', 'B / Circle', 'X / Square', 'Y / Triangle', 'Left bumper', 'Right bumper',
  'Left trigger', 'Right trigger', 'Back / Share', 'Start / Options', 'Left stick press',
  'Right stick press', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right',
];
export const BUTTON_DEFAULTS = [
  'tap', 'blackout', 'strobe', 'randomScene', 'prevScene', 'nextScene', '', '', 'fadeBlack', 'togglePlay',
  '', '', 'dimUp', 'dimDown', 'prevCue', 'nextCue',
];
export const AXES = [
  ['leftX', 'Left stick left/right', 0],
  ['leftY', 'Left stick up/down', 1],
  ['rightX', 'Right stick left/right', 2],
  ['rightY', 'Right stick up/down', 3],
  ['lt', 'Left trigger', 'b6'],
  ['rt', 'Right trigger', 'b7'],
];
export const AXIS_TARGETS = [
  ['', 'Nothing'],
  ['crossfader', 'A/B crossfader'],
  ['master-dimmer', 'Master dimmer'],
  ...Array.from({ length: 8 }, (_, i) => ['macro-' + (i + 1), 'Macro ' + (i + 1)]),
  ['lfo-1-depth', 'LFO 1 depth'],
  ['strobe-rate', 'Strobe rate'],
];
const AXIS_DEFAULTS = { leftX: 'crossfader', rightY: 'macro-1', rt: '', lt: '' };

export function gamepadSettings(ACTIONS) {
  const actions = [['', 'Nothing'], ...ACTIONS.map(([id, label]) => [id, label])];
  return [
    { key: 'gamepad.enabled', label: 'Use a connected gamepad', type: 'bool', default: false,
      help: 'Press any button on the controller once so the browser shares it.' },
    { key: 'gamepad.deadzone', label: 'Stick dead zone', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0.15, unit: '%' },
    ...BUTTONS.map((name, i) => ({ key: 'gamepad.b' + i, label: name, type: 'select', options: actions, default: BUTTON_DEFAULTS[i] })),
    ...AXES.map(([id, name]) => ({ key: 'gamepad.' + id, label: name + ' moves', type: 'select', options: AXIS_TARGETS, default: AXIS_DEFAULTS[id] || '' })),
  ];
}

// Maps a stick (-1..1) or trigger (0..1) to 0..1 with a dead zone.
export function axisValue(raw, isTrigger, deadzone) {
  if (isTrigger) return raw < deadzone ? 0 : (raw - deadzone) / (1 - deadzone);
  const mag = Math.abs(raw);
  const v = mag < deadzone ? 0 : (Math.sign(raw) * (mag - deadzone)) / (1 - deadzone);
  return (v + 1) / 2;
}

export function createGamepad({ settings, run, notify }) {
  let previous = [],
    lastAxis = {},
    announced = '';
  function drive(id, value) {
    const input = document.getElementById(id);
    if (!input || input.type !== 'range') return;
    const min = Number(input.min || 0),
      max = Number(input.max || 1);
    const next = min + value * (max - min);
    if (Math.abs(Number(input.value) - next) < (max - min) / 400) return;
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return {
    poll() {
      if (!settings.get('gamepad.enabled') || !navigator.getGamepads) return;
      const pad = [...navigator.getGamepads()].find(Boolean);
      if (!pad) return;
      if (pad.id !== announced) {
        announced = pad.id;
        notify('Gamepad connected: ' + pad.id.slice(0, 60));
      }
      const dz = settings.get('gamepad.deadzone');
      pad.buttons.forEach((b, i) => {
        const down = b.pressed;
        if (down && !previous[i] && i < BUTTONS.length) {
          const action = settings.get('gamepad.b' + i);
          if (action) run(action);
        }
        previous[i] = down;
      });
      for (const [id, , source] of AXES) {
        const target = settings.get('gamepad.' + id);
        if (!target) continue;
        const trigger = typeof source === 'string';
        const raw = trigger ? pad.buttons[Number(source.slice(1))]?.value ?? 0 : pad.axes[source] ?? 0;
        // Only send changes, so the on-screen slider stays usable when the stick rests.
        const v = axisValue(id.endsWith('Y') ? -raw : raw, trigger, dz);
        if (lastAxis[id] !== undefined && Math.abs(lastAxis[id] - v) < 0.004) continue;
        const first = lastAxis[id] === undefined;
        lastAxis[id] = v;
        if (!first) drive(target, v);
      }
    },
  };
}
