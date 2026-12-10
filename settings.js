import { gamepadSettings } from './gamepad.js';

// Studio preferences belong to this computer, not to a show file. They live in
// their own storage slot so show autosave, export and import never touch them.
export const SETTINGS_KEY = 'prism-stage.settings.v1';
const HOST = /^$|^[A-Za-z0-9.-]{1,120}$/;

const fits = [
  ['contain', 'Fit inside (letterbox)'],
  ['cover', 'Fill screen (crop edges)'],
  ['fill', 'Stretch to screen'],
];
const pages = [
  ['remember', 'Last page used'],
  ['stage', 'Live stage'],
  ['presets', 'Preset library'],
  ['workshop', 'Scene workshop'],
  ['cues', 'Cue list'],
  ['mapping', 'Projection'],
];

// Keyboard bindings use KeyboardEvent.code with an optional "Shift+" prefix, so
// they follow key position and work on any keyboard layout.
export const ACTIONS = [
  ['togglePlay', 'Pause or resume animation', 'Space'],
  ['blackout', 'Blackout', 'KeyB'],
  ['fadeBlack', 'Fade to black and back', 'KeyK'],
  ['freeze', 'Freeze frame', 'KeyZ'],
  ['present', 'Present on this screen', 'KeyP'],
  ['openOutput', 'Open projector window', 'KeyO'],
  ['pip', 'Floating preview window', 'KeyI'],
  ['miniMonitor', 'Show or hide mini monitor', 'KeyM'],
  ['nextCue', 'Go to next cue (crossfade)', 'ArrowRight'],
  ['cutCue', 'Cut to next cue', 'Shift+ArrowRight'],
  ['prevCue', 'Back to previous cue', 'ArrowLeft'],
  ['nextScene', 'Next scene in library', 'Period'],
  ['prevScene', 'Previous scene in library', 'Comma'],
  ['randomScene', 'Random scene', 'KeyR'],
  ['speedUp', 'Speed up', 'BracketRight'],
  ['speedDown', 'Slow down', 'BracketLeft'],
  ['speedReset', 'Normal speed', 'Backslash'],
  ['dimUp', 'Master dimmer up', 'Equal'],
  ['dimDown', 'Master dimmer down', 'Minus'],
  ['tap', 'Tap tempo', 'KeyT'],
  ['autopilot', 'Autopilot on or off', 'KeyA'],
  ['strobe', 'Strobe on or off', 'KeyX'],
  ['xfadeAuto', 'Auto crossfade A ↔ B', 'KeyC'],
  ['swapAB', 'Take deck B live', 'Shift+KeyC'],
  ['learn', 'Learn mode for MIDI and keys', 'KeyL'],
  ['textNext', 'Show next text or lyric line', 'KeyN'],
  ['textPrev', 'Show previous text line', 'Shift+KeyN'],
  ['textClear', 'Hide text overlay', 'KeyH'],
  ['fxReset', 'Turn master effects off', 'Shift+KeyX'],
  ['hud', 'Show or hide performance HUD', 'Shift+KeyH'],
  ['still', 'Save program image', 'KeyS'],
  ['record', 'Start or stop recording', 'Shift+KeyR'],
  ['settings', 'Open settings', 'Shift+Comma'],
  ['help', 'Show keyboard shortcuts', 'Shift+Slash'],
];

// What body control (camera pose) can move: a macro or any live control.
const BODY_TARGETS = [
  ['', 'Nothing'],
  ...Array.from({ length: 8 }, (_, i) => ['macro.' + (i + 1), 'Macro ' + (i + 1)]),
  ['control.intensity', 'Intensity'],
  ['control.scale', 'Scale'],
  ['control.motion', 'Motion'],
  ['control.hue', 'Hue shift'],
  ['playback.speed', 'Speed'],
  ['look.dimmer', 'Master dimmer'],
  ['look.hue', 'Hue rotate'],
  ['look.saturation', 'Saturation'],
  ['perf.crossfader', 'A/B crossfader'],
  ['strobe.rate', 'Strobe rate'],
];
// Gestures cannot open windows, go fullscreen or enter Learn (they need a click).
const BODY_BLOCKED = new Set(['present', 'openOutput', 'pip', 'learn', 'settings', 'help', 'record', 'still']);

export const SECTIONS = [
  {
    id: 'present',
    title: 'Present on this computer',
    description:
      'Run the show on the screen you are using, with no second computer or projector window. Press the present key or the Present button; Escape returns to the studio.',
    items: [
      { key: 'present.fullscreen', label: 'Use fullscreen', type: 'bool', default: true,
        help: 'Off fills the browser window instead, which is handy beside other apps.' },
      { key: 'present.fit', label: 'Picture fit', type: 'select', options: fits, default: 'contain' },
      { key: 'present.source', label: 'Image', type: 'select', default: 'program',
        options: [['program', 'Program canvas'], ['mapped', 'Selected projection output (corners, crop, blends)']] },
      { key: 'present.hideCursor', label: 'Hide the pointer when idle', type: 'bool', default: true },
      { key: 'present.hudSeconds', label: 'Hide on-screen controls after', type: 'number', unit: 's',
        min: 0, max: 60, step: 0.5, default: 2.5, help: '0 keeps the controls visible.' },
      { key: 'present.showInfo', label: 'Show scene and cue in the controls', type: 'bool', default: true },
      { key: 'present.background', label: 'Letterbox colour', type: 'color', default: '#000000' },
    ],
  },
  {
    id: 'output',
    title: 'Projector windows',
    description: 'Windows opened from Projection or the Open output button.',
    items: [
      { key: 'output.display', label: 'Open on display', type: 'display', default: 'auto',
        help: 'Choose Detect displays to list every screen attached to this computer (Chrome and Edge).' },
      { key: 'output.coverDisplay', label: 'Size the window to cover that display', type: 'bool', default: true },
      { key: 'output.width', label: 'Window width', type: 'number', unit: 'px', min: 320, max: 7680, step: 1, default: 960 },
      { key: 'output.height', label: 'Window height', type: 'number', unit: 'px', min: 180, max: 4320, step: 1, default: 540 },
      { key: 'output.clickFullscreen', label: 'Single click enters fullscreen', type: 'bool', default: false },
      { key: 'output.hideCursor', label: 'Hide the pointer when idle', type: 'bool', default: true },
      { key: 'output.hudSeconds', label: 'Hide the window label after', type: 'number', unit: 's',
        min: 0.5, max: 60, step: 0.5, default: 2.6 },
      { key: 'output.background', label: 'Background colour', type: 'color', default: '#000000' },
    ],
  },
  {
    id: 'playback',
    title: 'Playback',
    description: 'How the program animates. Speed and dimmer are also on the Live stage.',
    items: [
      { key: 'playback.speed', label: 'Animation speed', type: 'range', min: 0.1, max: 4, step: 0.05, default: 1, unit: '×' },
      { key: 'fx.crt', label: 'CRT screen', type: 'range', min: 0, max: 1, step: 0.01, default: 0, unit: '%' },
      { key: 'playback.fpsCap', label: 'Frame rate limit', type: 'select', default: '0',
        options: [['0', 'Display rate'], ['60', '60 fps'], ['50', '50 fps'], ['30', '30 fps'], ['25', '25 fps'], ['24', '24 fps'], ['15', '15 fps (low power)']] },
      { key: 'quality.preset', label: 'Quality preset', type: 'select', default: 'custom',
        options: [['custom', 'Custom'], ['low', 'Low (50% scale, 30 fps)'], ['medium', 'Medium (75%, 30 fps)'], ['high', 'High (100%, display rate)'], ['show', 'Show (100%, steady 60 fps)']],
        help: 'Sets render scale and frame rate limit together.' },
      { key: 'quality.renderScale', label: 'Render scale', type: 'range', min: 0.25, max: 2, step: 0.05, default: 1, unit: '%',
        help: 'Renders scenes smaller (faster) or larger (sharper) than the program size. Applies from the next scene change.' },
      { key: 'quality.adaptive', label: 'Lower the scale when frames run long', type: 'bool', default: false,
        help: 'Steps down by 10% (to 50% at most) and back up when there is headroom. Applies from the next scene change.' },
      { key: 'quality.batterySaver', label: 'Battery saver (30 fps while unplugged)', type: 'bool', default: false },
      { key: 'playback.fadeBlackSeconds', label: 'Fade to black time', type: 'number', unit: 's', min: 0, max: 30, step: 0.1, default: 2 },
      { key: 'playback.speedStep', label: 'Speed key step', type: 'number', unit: '×', min: 0.01, max: 1, step: 0.01, default: 0.1 },
      { key: 'playback.dimStep', label: 'Dimmer key step', type: 'number', unit: '%', min: 1, max: 50, step: 1, default: 10 },
      { key: 'playback.prewarm', label: 'Load the next cue early', type: 'bool', default: true,
        help: 'While a cue holds, prepare the next one so Go starts without a stall. Uses a little more graphics memory.' },
      { key: 'playback.keepRendering', label: 'Keep rendering when this window is hidden', type: 'bool', default: true,
        help: 'Projector windows, recordings and network outputs keep moving when the studio is minimised or covered.' },
    ],
  },
  {
    id: 'look',
    title: 'Master look',
    description:
      'Final adjustments applied to the program before it reaches the monitor, projector windows, network receivers and recordings. Saved on this computer, not in the show.',
    items: [
      { key: 'look.dimmer', label: 'Master dimmer', type: 'range', min: 0, max: 1, step: 0.01, default: 1, unit: '%' },
      { key: 'look.brightness', label: 'Brightness', type: 'range', min: 0, max: 2, step: 0.01, default: 1, unit: '%' },
      { key: 'look.contrast', label: 'Contrast', type: 'range', min: 0, max: 2, step: 0.01, default: 1, unit: '%' },
      { key: 'look.saturation', label: 'Saturation', type: 'range', min: 0, max: 3, step: 0.01, default: 1, unit: '%' },
      { key: 'look.hue', label: 'Hue rotate', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'look.blur', label: 'Soften', type: 'range', min: 0, max: 12, step: 0.5, default: 0, unit: 'px' },
      { key: 'look.invert', label: 'Invert colours', type: 'bool', default: false },
      { key: 'look.grayscale', label: 'Monochrome', type: 'bool', default: false },
      { key: 'look.flipH', label: 'Mirror left to right (rear projection)', type: 'bool', default: false },
      { key: 'look.flipV', label: 'Flip upside down (ceiling mount)', type: 'bool', default: false },
    ],
  },
  {
    id: 'fx',
    title: 'Master effects',
    description:
      'Effects on the finished program, before the master look. They reach the monitor, projector windows, network receivers and recordings.',
    items: [
      { key: 'fx.mirror', label: 'Mirror', type: 'select', default: 'off',
        options: [['off', 'Off'], ['horizontal', 'Left half mirrored'], ['vertical', 'Top half mirrored'], ['quad', 'Four-way']] },
      { key: 'fx.kaleido', label: 'Kaleidoscope segments', type: 'range', min: 0, max: 16, step: 1, default: 0, unit: '',
        help: '0 or 1 is off.' },
      { key: 'fx.kaleidoSpin', label: 'Kaleidoscope spin', type: 'range', min: -2, max: 2, step: 0.05, default: 0.1, unit: '' },
      { key: 'fx.split', label: 'RGB split', type: 'range', min: 0, max: 1, step: 0.01, default: 0, unit: '%' },
      { key: 'fx.splitAudio', label: 'RGB split on bass', type: 'range', min: 0, max: 1, step: 0.01, default: 0, unit: '%' },
      { key: 'fx.pixel', label: 'Pixelate', type: 'range', min: 1, max: 64, step: 1, default: 1, unit: 'px' },
      { key: 'fx.trails', label: 'Trails', type: 'range', min: 0, max: 0.97, step: 0.01, default: 0, unit: '%' },
      { key: 'fx.zoom', label: 'Zoom', type: 'range', min: 0.5, max: 3, step: 0.01, default: 1, unit: '×' },
    ],
  },
  {
    id: 'text',
    title: 'Text and lyrics overlay',
    description: 'Type a line or paste lyrics on the Live stage, then show them line by line over the program.',
    items: [
      { key: 'text.font', label: 'Typeface', type: 'select', default: 'system-ui, sans-serif',
        options: [['system-ui, sans-serif', 'Sans serif'], ['Georgia, serif', 'Serif'], ['ui-monospace, monospace', 'Monospace'], ['Impact, Haettenschweiler, sans-serif', 'Condensed bold']] },
      { key: 'text.size', label: 'Text size', type: 'range', min: 0.03, max: 0.3, step: 0.005, default: 0.08, unit: '%',
        help: 'As a share of the picture height.' },
      { key: 'text.bold', label: 'Bold', type: 'bool', default: true },
      { key: 'text.color', label: 'Colour', type: 'color', default: '#ffffff' },
      { key: 'text.position', label: 'Position', type: 'select', default: 'bottom',
        options: [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']] },
      { key: 'text.align', label: 'Alignment', type: 'select', default: 'center',
        options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
      { key: 'text.box', label: 'Dark band behind text', type: 'bool', default: false },
      { key: 'text.fade', label: 'Fade in and out', type: 'number', unit: 's', min: 0, max: 5, step: 0.1, default: 0.3 },
    ],
  },
  {
    id: 'audio',
    title: 'Audio response',
    description: 'Shapes how strongly the live input drives the visuals.',
    items: [
      { key: 'audio.gain', label: 'Input sensitivity', type: 'range', min: 0, max: 4, step: 0.05, default: 1, unit: '×' },
      { key: 'audio.gate', label: 'Noise gate', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0, unit: '%',
        help: 'Ignore levels below this, so room noise does not move the picture.' },
      { key: 'audio.bass', label: 'Bass weight', type: 'range', min: 0, max: 3, step: 0.05, default: 1, unit: '×' },
      { key: 'audio.mid', label: 'Mid weight', type: 'range', min: 0, max: 3, step: 0.05, default: 1, unit: '×' },
      { key: 'audio.treble', label: 'Treble weight', type: 'range', min: 0, max: 3, step: 0.05, default: 1, unit: '×' },
      { key: 'audio.smoothing', label: 'Smoothing', type: 'range', min: 0, max: 0.95, step: 0.01, default: 0, unit: '%',
        help: 'Higher values make the picture follow the music more gently.' },
      { key: 'audio.attack', label: 'Attack (rise)', type: 'range', min: 0, max: 0.95, step: 0.01, default: 0, unit: '%',
        help: 'Slows how fast bands rise. 0 reacts instantly.' },
      { key: 'audio.release', label: 'Release (fall)', type: 'range', min: 0, max: 0.98, step: 0.01, default: 0, unit: '%',
        help: 'Slows how fast bands fall back, for a longer glow after each hit.' },
      { key: 'audio.hitSensitivity', label: 'Hit detection threshold', type: 'range', min: 1.1, max: 3, step: 0.05, default: 1.5, unit: '×',
        help: 'How far above the recent average a sound must jump to count as a hit. Lower catches more hits.' },
    ],
  },
  {
    id: 'analysis',
    title: 'Audio analysis',
    description:
      'How the input is split into bass, mid and treble. The defaults match earlier versions. A larger FFT resolves low notes better but reacts a little later.',
    items: [
      { key: 'audio.fftSize', label: 'FFT size', type: 'select', default: '1024',
        options: [['512', '512 (fastest)'], ['1024', '1024'], ['2048', '2048'], ['4096', '4096'], ['8192', '8192 (most detail)']] },
      { key: 'audio.analyserSmoothing', label: 'Analyser smoothing', type: 'range', min: 0, max: 0.95, step: 0.01, default: 0.68, unit: '%' },
      { key: 'audio.lowCut', label: 'Bass / mid crossover', type: 'number', unit: 'Hz', min: 40, max: 1000, step: 5, default: 250 },
      { key: 'audio.highCut', label: 'Mid / treble crossover', type: 'number', unit: 'Hz', min: 500, max: 8000, step: 50, default: 2500 },
      { key: 'audio.topCut', label: 'Treble upper limit', type: 'number', unit: 'Hz', min: 4000, max: 20000, step: 100, default: 12000 },
      { key: 'audio.device', label: 'Microphone or line input', type: 'hidden', default: '' },
    ],
  },
  {
    id: 'tempo',
    title: 'Tempo and autopilot',
    description:
      'Tap the tempo on the Live stage (or with the tap key) and let the studio change scenes on the beat. Useful when one person runs music and visuals.',
    items: [
      { key: 'tempo.bpm', label: 'Tempo', type: 'number', unit: 'BPM', min: 20, max: 300, step: 0.1, default: 120 },
      { key: 'tempo.source', label: 'Tempo source', type: 'select', default: 'tap',
        options: [['tap', 'Tap or typed tempo'], ['midi', 'MIDI clock from the selected MIDI input'], ['link', 'Ableton Link (DJ apps, Live, Bitwig)'], ['djlink', 'Pioneer Pro DJ Link (CDJ and XDJ players)']],
        help: 'MIDI clock follows a drum machine, DAW or DJ app that sends clock to the MIDI input chosen under MIDI controls. Ableton Link joins rekordbox, Serato, Traktor, djay, VirtualDJ, Engine DJ, Live and Bitwig on this network. Pro DJ Link follows Pioneer players on the same network. Link and Pro DJ Link need launch.py.' },
      { key: 'tempo.djPlayer', label: 'Follow player', type: 'select', default: '0',
        options: [['0', 'The tempo master, or whichever player is playing'], ['1', 'Player 1'], ['2', 'Player 2'], ['3', 'Player 3'], ['4', 'Player 4'], ['5', 'Player 5'], ['6', 'Player 6']],
        help: 'For Pro DJ Link. Automatic follows the deck marked tempo master when the players report it to this computer, otherwise the deck that started first. With several decks playing, choosing the deck is the surest.' },
      { key: 'tempo.linkLead', label: 'Send my tempo changes to Link', type: 'bool', default: true,
        help: 'Tapping or typing a tempo changes it for every app in the Link session.' },
      { key: 'tempo.detect', label: 'Follow the audio tempo automatically', type: 'bool', default: false,
        help: 'Listens to the audio input when Tap or typed tempo is selected. External clocks take precedence. Tapping a tempo turns detection off.' },
      { key: 'tempo.beatsPerBar', label: 'Beats per bar', type: 'number', min: 2, max: 12, step: 1, default: 4 },
      { key: 'tempo.autopilot', label: 'Autopilot changes scenes on the beat', type: 'bool', default: false },
      { key: 'tempo.beats', label: 'Change every', type: 'select', default: '32',
        options: [['4', '4 beats (1 bar)'], ['8', '8 beats (2 bars)'], ['16', '16 beats (4 bars)'], ['32', '32 beats (8 bars)'], ['64', '64 beats (16 bars)']] },
      { key: 'tempo.mode', label: 'Autopilot picks', type: 'select', default: 'next',
        options: [['next', 'Next scene in the library'], ['random', 'A random scene'], ['cue', 'The next cue']] },
      { key: 'tempo.pool', label: 'Autopilot and random choose from', type: 'select', default: 'all',
        options: [['all', 'Every scene not marked "never auto-pick"'], ['rated', 'Scenes rated 3 stars or more'], ['top', '5-star scenes'], ['playlist', 'The playlist chosen on the Live stage']],
        help: 'Mark scenes with the stars, labels and playlist buttons under the program monitor.' },
      { key: 'tempo.fade', label: 'Autopilot crossfade', type: 'select', default: 'show',
        options: [['show', 'Show crossfade'], ['0', 'Cut'], ['beat', 'One beat'], ['bar', 'One bar']] },
    ],
  },
  {
    id: 'strobe',
    title: 'Strobe, flash safety and crossfader',
    description:
      'The flash limiter is on by default. It caps the strobe and softens any sudden full-picture brightness swings so the output stays at or under the chosen number of flashes per second, following photosensitive-epilepsy guidance (three per second). It is an aid, not a guarantee: check content before showing it to an audience.',
    items: [
      { key: 'safety.limiter', label: 'Flash limiter', type: 'bool', default: true,
        help: 'Softens rapid full-screen brightness flashes. It measures overall brightness, so it reduces risk but cannot guarantee safety: small flashing areas and saturated red flashes can still get through.' },
      { key: 'safety.maxFlashes', label: 'Maximum flashes per second', type: 'number', unit: '/s', min: 1, max: 3, step: 1, default: 3 },
      { key: 'safety.threshold', label: 'Brightness change counted as a flash', type: 'range', min: 0.05, max: 0.5, step: 0.01, default: 0.1, unit: '%' },
      { key: 'strobe.mode', label: 'Strobe style', type: 'select', default: 'white',
        options: [['white', 'White flashes'], ['black', 'Black gaps'], ['color', 'Colour flashes'], ['invert', 'Invert flashes']] },
      { key: 'strobe.color', label: 'Strobe colour', type: 'color', default: '#ffffff' },
      { key: 'strobe.sync', label: 'Strobe timing', type: 'select', default: '0',
        options: [['0', 'Free rate'], ['1', 'Every beat'], ['0.5', 'Eighth notes'], ['0.25', 'Sixteenth notes'], ['2', 'Every other beat']] },
      { key: 'strobe.rate', label: 'Strobe rate', type: 'range', min: 0.5, max: 20, step: 0.5, default: 3, unit: ' Hz' },
      { key: 'strobe.duty', label: 'Flash length', type: 'range', min: 0.05, max: 0.9, step: 0.05, default: 0.3, unit: '%' },
      { key: 'xfade.seconds', label: 'Auto crossfade time', type: 'number', unit: 's', min: 0.1, max: 60, step: 0.1, default: 3 },
    ],
  },
  {
    id: 'cues',
    title: 'Cues',
    description:
      'Each cue can also have its own fade time, curve, transition, pre-wait and notes: use the gear button on its row in the Cue list.',
    items: [
      { key: 'cues.quantize', label: 'Go waits for', type: 'select', default: 'off',
        options: [['off', 'Nothing (take immediately)'], ['beat', 'The next beat'], ['bar', 'The next bar']],
        help: 'Lines manual Go presses up with the tempo on the Live stage.' },
    ],
  },
  {
    id: 'startup',
    title: 'Startup',
    description: 'What the studio does when it opens. Your saved show always reopens.',
    items: [
      { key: 'startup.page', label: 'Open on', type: 'select', options: pages, default: 'remember' },
      { key: 'startup.paused', label: 'Start paused', type: 'bool', default: false },
      { key: 'startup.blackout', label: 'Start in blackout', type: 'bool', default: false },
      { key: 'startup.resume', label: 'Resume the show after a crash', type: 'bool', default: true,
        help: 'If the studio closes unexpectedly mid-show, reopening it goes back to the same cue, time, play and blackout state.' },
      { key: 'startup.lastPage', label: 'Last page', type: 'hidden', default: 'stage' },
    ],
  },
  {
    id: 'interface',
    title: 'Interface',
    items: [
      { key: 'ui.accent', label: 'Accent colour', type: 'color', default: '#e8ba7c' },
      { key: 'ui.noticeSeconds', label: 'Keep messages on screen for', type: 'number', unit: 's', min: 1, max: 60, step: 0.5, default: 5.2 },
      { key: 'ui.showFps', label: 'Show frame rate', type: 'bool', default: true },
      { key: 'ui.hud', label: 'Performance HUD on the program monitor', type: 'bool', default: false,
        help: 'Frame time graph, program size, render scale, slow frames and graphics card.' },
      { key: 'ui.miniMonitor', label: 'Mini monitor on other pages', type: 'bool', default: false,
        help: 'A small live view of the program while you work in the library, workshop or projection pages.' },
      { key: 'ui.miniCorner', label: 'Mini monitor position', type: 'select', default: 'bottom-right',
        options: [['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-right', 'Top right'], ['top-left', 'Top left']] },
      { key: 'ui.miniSize', label: 'Mini monitor width', type: 'number', unit: 'px', min: 160, max: 640, step: 10, default: 280 },
      { key: 'ui.reduceMotion', label: 'Reduce interface animation', type: 'bool', default: false },
    ],
  },
  {
    id: 'capture',
    title: 'Stills and recording',
    items: [
      { key: 'capture.stillFormat', label: 'Still image format', type: 'select', default: 'png',
        options: [['png', 'PNG (lossless)'], ['jpeg', 'JPEG'], ['webp', 'WebP']] },
      { key: 'capture.stillQuality', label: 'JPEG / WebP quality', type: 'range', min: 0.3, max: 1, step: 0.01, default: 0.92, unit: '%' },
      { key: 'capture.recordFormat', label: 'Recording format', type: 'select', default: 'auto',
        options: [['auto', 'Automatic (WebM VP8)'], ['vp9', 'WebM VP9'], ['av1', 'AV1 (newer browsers)'], ['h264', 'MP4 H.264 (where the browser supports it)']],
        help: 'Falls back to the automatic format when this browser cannot encode the choice.' },
      { key: 'capture.recordSize', label: 'Recording size', type: 'select', default: 'program',
        options: [['program', 'Same as the program'], ['half', 'Half size'], ['720', '720p height'], ['1080', '1080p height'], ['2160', '2160p height']] },
      { key: 'capture.filename', label: 'File name pattern', type: 'select', default: 'show',
        options: [['show', 'Show name'], ['show-date', 'Show name and date-time'], ['date', 'Date-time only']] },
      { key: 'capture.recordFps', label: 'Recording frame rate', type: 'select', default: '30',
        options: [['24', '24 fps'], ['25', '25 fps'], ['30', '30 fps'], ['50', '50 fps'], ['60', '60 fps']] },
      { key: 'capture.recordBitrate', label: 'Recording quality', type: 'select', default: '0',
        options: [['0', 'Browser default'], ['4', '4 Mbit/s'], ['8', '8 Mbit/s'], ['16', '16 Mbit/s'], ['32', '32 Mbit/s'], ['64', '64 Mbit/s']] },
    ],
  },
  {
    id: 'gamepad',
    title: 'Gamepad',
    description:
      'A game controller works as a pocket control surface. Buttons run any shortcut action; sticks and triggers move sliders. Uses the standard layout of Xbox and PlayStation pads.',
    items: gamepadSettings(ACTIONS),
  },
  {
    id: 'keys',
    title: 'Keyboard shortcuts',
    description:
      'Click a shortcut and press the new key. Shortcuts are ignored while you type in a field. Backspace clears a shortcut.',
    items: [
      { key: 'keys.enabled', label: 'Enable keyboard shortcuts', type: 'bool', default: true },
      { key: 'midi.feedback', label: 'Light controller pads', type: 'bool', default: true,
        help: 'Pads mapped with Learn to buttons and switches light up while they are on (for controllers that accept it).' },
      { key: 'keys.cueNumbers', label: 'Number keys 1 to 9 take that cue', type: 'bool', default: true },
      ...ACTIONS.map(([id, label, key]) => ({ key: 'keys.' + id, label, type: 'key', default: key })),
    ],
  },
  {
    id: 'connections',
    title: 'Remote control and OSC',
    description:
      'Drive the show from TouchOSC, a lighting desk, a DAW, Stream Deck (through Bitfocus Companion) or a phone. These need the studio to be running from launch.py on this computer.',
    items: [
      { key: 'bridge.oscEnabled', label: 'Listen for OSC', type: 'bool', default: false,
        help: 'Addresses start with /prism, for example /prism/go, /prism/macro/1 0.5 or /prism/set/look.dimmer 0.8.' },
      { key: 'bridge.oscPort', label: 'OSC input port', type: 'number', min: 1024, max: 65535, step: 1, default: 9000 },
      { key: 'bridge.oscOutHost', label: 'Send OSC feedback to', type: 'text', default: '', max: 120, pattern: HOST,
        placeholder: 'IP address, blank for none', invalid: 'Enter an IP address or host name.',
        help: 'Scene, cue, tempo, dimmer and macro values are sent here when they change.' },
      { key: 'bridge.oscOutPort', label: 'OSC feedback port', type: 'number', min: 1, max: 65535, step: 1, default: 9001 },
      { key: 'bridge.remoteEnabled', label: 'Phone and tablet remote', type: 'bool', default: false,
        help: 'Opens a control page for devices on the same network. Anyone on the network who knows the PIN can run the show.' },
      { key: 'bridge.remotePort', label: 'Remote port', type: 'number', min: 1024, max: 65535, step: 1, default: 4864 },
      { key: 'bridge.pin', label: 'Remote PIN', type: 'text', default: '', max: 12, pattern: /^(\d{4,12})?$/,
        placeholder: 'Blank uses a new PIN each launch', invalid: 'Use 4 to 12 digits.' },
      { key: 'bridge.previewFps', label: 'Picture on the remote', type: 'select', default: '2',
        options: [['0', 'Off'], ['1', '1 frame a second'], ['2', '2 frames a second'], ['5', '5 frames a second']] },
    ],
  },
  {
    id: 'video',
    title: 'Video sharing (NDI, Spout, Syphon)',
    description:
      'Send the program to Resolume, TouchDesigner, OBS, vMix, MadMapper and other video software, on this computer (Spout on Windows, Syphon on macOS) or across the network (NDI). Needs launch.py, plus NDI Tools for NDI, the SpoutGL module for Spout or the syphon-python module for Syphon.',
    items: [
      { key: 'video.ndi', label: 'Share over NDI', type: 'bool', default: false },
      { key: 'video.spout', label: 'Share over Spout (Windows)', type: 'bool', default: false },
      { key: 'video.syphon', label: 'Share over Syphon (macOS)', type: 'bool', default: false },
      { key: 'video.name', label: 'Source name', type: 'text', default: 'Prism Stage', max: 63,
        help: 'The name other apps list for this picture.' },
      { key: 'video.size', label: 'Picture size', type: 'select', default: '1280',
        options: [['640', '640 × 360'], ['960', '960 × 540'], ['1280', '1280 × 720'], ['1920', '1920 × 1080']],
        help: 'Larger pictures cost more processor time. The height follows the program shape.' },
      { key: 'video.fps', label: 'Frames per second', type: 'select', default: '30',
        options: [['15', '15'], ['24', '24'], ['30', '30'], ['60', '60']] },
    ],
  },
  {
    id: 'body',
    title: 'Camera effects and body control',
    description:
      'Person detection runs on this computer, in the browser, with no internet connection. Add a camera layer to a media scene and choose a person effect there, or let your movements drive the show here.',
    items: [
      { key: 'body.enabled', label: 'Body control', type: 'bool', default: false,
        help: 'Watches the default camera and moves the controls below as you move. The camera light stays on while this is on.' },
      { key: 'body.leftHand', label: 'Left hand height moves', type: 'select', default: 'macro.1', options: BODY_TARGETS },
      { key: 'body.rightHand', label: 'Right hand height moves', type: 'select', default: 'macro.2', options: BODY_TARGETS },
      { key: 'body.spread', label: 'Hands apart moves', type: 'select', default: '', options: BODY_TARGETS },
      { key: 'body.position', label: 'Left–right position moves', type: 'select', default: '', options: BODY_TARGETS },
      { key: 'body.energy', label: 'Movement energy moves', type: 'select', default: '', options: BODY_TARGETS },
      { key: 'body.gesture', label: 'Both hands up for half a second', type: 'select', default: '',
        options: [['', 'Does nothing'], ...ACTIONS.filter(([id]) => !BODY_BLOCKED.has(id)).map(([id, label]) => [id, label])] },
      { key: 'body.smoothing', label: 'Smoothing', type: 'range', min: 0, max: 0.95, step: 0.01, default: 0.6, unit: '%' },
      { key: 'body.mirror', label: 'Mirror (camera faces you)', type: 'bool', default: true },
    ],
  },
  {
    id: 'lights',
    title: 'Lights (DMX)',
    description:
      'Send colours from the picture to DMX lights and LED strips over Art-Net or sACN. Add fixtures below and choose where on the picture each one takes its colour from.',
    items: [
      { key: 'dmx.enabled', label: 'Send to lights', type: 'bool', default: false },
      { key: 'dmx.protocol', label: 'Protocol', type: 'select', default: 'artnet',
        options: [['artnet', 'Art-Net'], ['sacn', 'sACN (E1.31)']] },
      { key: 'dmx.host', label: 'Send to address', type: 'text', default: '', max: 120, pattern: HOST,
        placeholder: 'Blank: broadcast (Art-Net) or multicast (sACN)', invalid: 'Enter an IP address or host name.' },
      { key: 'dmx.adapter', label: 'Network adapter', type: 'text', default: '', max: 15, pattern: /^$|^\d{1,3}(\.\d{1,3}){3}$/,
        placeholder: 'Blank: let the computer choose', invalid: 'Enter one of this computer\'s IP addresses.',
        help: 'With Wi-Fi and a wired lighting network at once, type the address this computer has on the lighting network (the Light fixtures panel lists them). Art-Net broadcasts and sACN multicast then go out on that network only.' },
      { key: 'dmx.fps', label: 'Updates per second', type: 'number', min: 1, max: 44, step: 1, default: 30 },
      { key: 'dmx.master', label: 'Lights master level', type: 'range', min: 0, max: 1, step: 0.01, default: 1, unit: '%' },
      { key: 'dmx.smoothing', label: 'Colour smoothing', type: 'range', min: 0, max: 0.95, step: 0.01, default: 0.3, unit: '%',
        help: 'Softens fast flicker on lights. The flash limiter still applies to the picture they sample.' },
    ],
  },
];

export const ITEMS = new Map(SECTIONS.flatMap((s) => s.items.map((item) => [item.key, { ...item, section: s.id }])));

export function defaults() {
  return Object.fromEntries([...ITEMS.values()].map((item) => [item.key, item.default]));
}

const COLOR = /^#[0-9a-f]{6}$/i;
const KEY = /^(Shift\+)?[A-Za-z][A-Za-z0-9]{0,24}$/;

// Returns a clean value for one setting, or undefined when the input is unusable.
export function coerce(key, value) {
  const item = ITEMS.get(key);
  if (!item) return undefined;
  switch (item.type) {
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'number':
    case 'range': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
      return Math.min(item.max, Math.max(item.min, n));
    }
    case 'select':
      return item.options.some(([v]) => v === String(value)) ? String(value) : undefined;
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : undefined;
    case 'key':
      return value === '' || (typeof value === 'string' && KEY.test(value)) ? value : undefined;
    case 'text':
      return typeof value === 'string' && value.length <= (item.max || 160) && (!item.pattern || item.pattern.test(value.trim()))
        ? value.trim()
        : undefined;
    case 'display':
    case 'hidden':
      return typeof value === 'string' && value.length <= 160 ? value : undefined;
    default:
      return undefined;
  }
}

export function sanitize(raw) {
  const clean = defaults();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  for (const [key, value] of Object.entries(raw)) {
    const v = coerce(key, value);
    if (v !== undefined) clean[key] = v;
  }
  return clean;
}

export function keyLabel(code) {
  if (!code) return 'None';
  const shift = code.startsWith('Shift+');
  const base = shift ? code.slice(6) : code;
  const names = {
    Space: 'Space', Period: '.', Comma: ',', Slash: '/', Backslash: '\\', BracketLeft: '[',
    BracketRight: ']', Equal: '=', Minus: '−', Semicolon: ';', Quote: "'", Backquote: '`',
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: 'Enter', Escape: 'Esc',
  };
  const label =
    names[base] ||
    (base.startsWith('Key') ? base.slice(3) : base.startsWith('Digit') ? base.slice(5) : base);
  return (shift ? 'Shift ' : '') + label;
}

export function eventCode(e) {
  return (e.shiftKey ? 'Shift+' : '') + e.code;
}

// Two actions sharing a key would both fire; report the clash so the page can refuse it.
export function keyConflict(values, key, code) {
  if (!code) return null;
  for (const [id, label] of ACTIONS)
    if ('keys.' + id !== key && values['keys.' + id] === code) return label;
  if (values['keys.cueNumbers'] && /^Digit[1-9]$/.test(code)) return 'Take cue by number';
  return null;
}

export function readSettingsImport(text) {
  const data = JSON.parse(text);
  if (data?.format !== 'prism-stage-settings' || !data.settings ||
      typeof data.settings !== 'object' || Array.isArray(data.settings))
    throw new Error('This is not a Prism Stage settings file.');
  return data;
}

export function createSettings(storage = globalThis.localStorage) {
  let values = defaults();
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    if (raw) values = sanitize(JSON.parse(raw));
  } catch {
    /* Unreadable preferences fall back to defaults. */
  }
  const listeners = new Set();
  let timer = 0,
    pending = false;
  function save() {
    clearTimeout(timer);
    pending = false;
    try {
      if (!storage) return false;
      storage.setItem(SETTINGS_KEY, JSON.stringify(values));
      return true;
    } catch {
      /* Preferences are a convenience; the show keeps working without them. */
      return false;
    }
  }
  function emit(changed) {
    for (const fn of listeners) fn(changed, values);
  }
  function set(key, value) {
    const v = coerce(key, value);
    if (v === undefined || values[key] === v) return values[key];
    values = { ...values, [key]: v };
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(save, 200);
    emit([key]);
    return v;
  }
  function replace(next) {
    const old = values;
    values = sanitize(next);
    const saved = save();
    emit(Object.keys(values).filter((k) => old[k] !== values[k]));
    return saved;
  }
  return {
    get: (key) => values[key],
    // Live, read-only view for per-frame code; use set() to change a value.
    values: () => values,
    all: () => ({ ...values }),
    set,
    replace,
    reset(section) {
      if (!section) return replace({});
      const next = { ...values };
      for (const item of ITEMS.values()) if (item.section === section) next[item.key] = item.default;
      replace(next);
    },
    // Writes a pending change now; never overwrites storage with unchanged values.
    flush() {
      if (pending) save();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // Takes on values another studio tab saved, without writing them back.
    adopt(text) {
      try {
        const old = values;
        values = sanitize(JSON.parse(text));
        emit(Object.keys(values).filter((k) => old[k] !== values[k]));
      } catch {
        /* Ignore a partial or foreign write. */
      }
    },
    exportJSON: () => JSON.stringify({ format: 'prism-stage-settings', version: 1, settings: values }, null, 2),
    importJSON(text) {
      const data = readSettingsImport(text);
      return replace({ ...values, ...data.settings });
    },
  };
}

// Canvas filter string for the master look, or '' when no filter is needed.
export function lookFilter(v) {
  const parts = [];
  const dim = v['look.dimmer'] * v['look.brightness'];
  if (dim !== 1) parts.push('brightness(' + dim.toFixed(3) + ')');
  if (v['look.contrast'] !== 1) parts.push('contrast(' + v['look.contrast'] + ')');
  if (v['look.saturation'] !== 1) parts.push('saturate(' + v['look.saturation'] + ')');
  if (v['look.hue']) parts.push('hue-rotate(' + v['look.hue'] + 'deg)');
  if (v['look.grayscale']) parts.push('grayscale(1)');
  if (v['look.invert']) parts.push('invert(1)');
  if (v['look.blur']) parts.push('blur(' + v['look.blur'] + 'px)');
  return parts.join(' ');
}

const BANDS = ['bass', 'mid', 'treble', 'level'];
// Returns a function that scales an analysed audio frame in place. Spectrum and
// waveform stay raw so presets that read them see the true input. Smoothing
// advances once per distinct time value, however many readers sample a frame.
export function createAudioShaper() {
  const held = { bass: 0, mid: 0, treble: 0, level: 0 };
  const shaped = { bass: 0, mid: 0, treble: 0, level: 0 };
  let lastT = NaN;
  return function shapeAudio(signal, v, t) {
    const gain = v['audio.gain'],
      gate = v['audio.gate'],
      smooth = v['audio.smoothing'],
      rise = Math.max(smooth, v['audio.attack'] || 0),
      fall = Math.max(smooth, v['audio.release'] || 0);
    const weight = { bass: v['audio.bass'], mid: v['audio.mid'], treble: v['audio.treble'], level: 1 };
    if (gain === 1 && !gate && !rise && !fall && weight.bass === 1 && weight.mid === 1 && weight.treble === 1) {
      lastT = NaN;
      return signal;
    }
    const fresh = t !== lastT;
    lastT = t;
    for (const band of BANDS) {
      if (fresh) {
        const x = signal[band];
        const g = x <= gate ? 0 : gate ? (x - gate) / (1 - gate) : x;
        const target = Math.min(1, Math.max(0, g * gain * weight[band]));
        const k = target > held[band] ? rise : fall;
        held[band] = k ? held[band] * k + target * (1 - k) : target;
        shaped[band] = held[band];
      }
      signal[band] = shaped[band];
    }
    return signal;
  };
}

// Tap tempo: averages the gaps between recent taps; a long pause starts over.
export function tapTempo(taps, now) {
  const recent = taps.filter((t) => now - t < 2500).slice(-7);
  recent.push(now);
  if (recent.length < 2) return { taps: recent, bpm: null };
  const gaps = recent.slice(1).map((t, i) => t - recent[i]);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const bpm = Math.round((60000 / avg) * 10) / 10;
  return { taps: recent, bpm: bpm >= 20 && bpm <= 300 ? bpm : null };
}

// Keyboard focus rules shared by shortcuts and Learn.
export const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
// True for fields where keys type text or choose options, so shortcuts stay out of the way.
export function typingTarget(t) {
  if (t?.closest?.('textarea,select,[contenteditable]:not([contenteditable="false"])')) return true;
  const input = t?.closest?.('input');
  return !!input && !['range', 'checkbox', 'radio', 'button', 'color', 'file', 'submit', 'reset'].includes(input.type);
}
