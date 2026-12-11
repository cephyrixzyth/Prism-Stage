import { studioId } from './studio-id.js';
import { sceneToArtwork, validateArtworkDocument } from './artwork.js';
import { createRecording } from './recording.js';
import { createWorkshop } from './workshop.js';
import { createEditor } from './editor.js';
import { createProjection } from './projection.js';
import { createInput } from './audio.js';
import { makeDeck, createMixer } from './deck.js';
import {
  BUILTINS as PRESETS,
  DEFAULTS,
  FORMATS,
  FADES,
  MAX_SHOW,
  MAX_FILE,
  imported,
  packAsset,
  readShow,
} from './project.js';
import { icon, mountIcons } from './icons.js';
import { mountShowClock, locateCue } from './show-clock.js';
import { mountCueTimeline } from './cue-timeline.js';
import { nextNavigation, startNavigation } from './cue-navigation.js';
import { defaultNetworkSettings } from './network-stream.js';
import {
  addClipReferences,
  collectHashes,
  getClipRecord,
  scheduleClipGarbageCollection,
  snapshotStore,
  storeClip,
} from './media-assets.js';
import { isZip, packShow, unpackShow } from './show-package.js';
import { armPersistence } from './storage-health.js';
import { onFrameRequest } from './frame-request.js';
import { createAutosave } from './autosave.js';
import { createSettings, createAudioShaper, SETTINGS_KEY } from './settings.js';
import { createLocalStage } from './local-stage.js';
import { mountSettingsPage, applyPendingRig, addSettingsPanel } from './settings-page.js';
import { createBridge, routeCommand } from './bridge-client.js';
import { createVideoShare } from './video-share.js';
import { createBodyControl } from './body-control.js';
import { mountBridgeStatus, mountLights, mountProjectors } from './connections-ui.js';
import { TARGET as PERF_TARGET } from './performance-model.js';
import { createPerformance } from './performance.js';
import { createTabPresence } from './tab-presence.js';
import { createFrameClock } from './frame-clock.js';
import { createTempoDetector } from './tempo-detect.js';
import { mountAudioControls } from './audio-controls.js';
import { audioTempoActive, createMidiClock } from './tempo-clock.js';
import { cueFade, createTakeScheduler, shouldAdvance } from './cue-timing.js';
import { cueOptionsEditor } from './cue-options.js';
import { MARKS_KEY, autoPool, createSceneMarks } from './scene-marks.js';
import { mountSceneMarks } from './scene-marks-ui.js';
import { createMasterFx } from './master-fx.js';
import { mountTextOverlay } from './text-overlay-ui.js';
import { createPerfHud, scaledSize } from './perf-hud.js';
import { mountLtcInput } from './ltc-input.js';
import { createGamepad } from './gamepad.js';
import { ACTIONS as KEY_ACTIONS, typingTarget } from './settings.js';
import { createCueHistory } from './cue-history.js';

const $ = (id) => document.getElementById(id);
const storageKey = 'prism-stage.show.v1';
const autosave = createAutosave(storageKey, {
  overflow: snapshotStore,
  describe(raw) {
    try {
      const name = JSON.parse(raw)?.name;
      return typeof name === 'string' && name.trim() ? name.trim().slice(0, 72) : '';
    } catch {
      return '';
    }
  },
});
const blankCue = (scene, seconds = 20) => ({ scene, controls: { ...DEFAULTS }, seconds });
const state = {
  assets: [],
  scene: PRESETS[0].id,
  controls: { ...DEFAULTS },
  resolution: 'hd',
  fade: 1.5,
  cueOrder: 'ordered',
  clockOrigin: '00:00:00:00',
  network: defaultNetworkSettings(),
  cues: [blankCue(PRESETS[0].id), blankCue('orbital-loom'), blankCue('solar-fern')],
  blackout: false,
  playing: true,
};
const preview = $('program'),
  mixer = createMixer(preview);
const rigImport = applyPendingRig();
const settings = createSettings();
const presence = createTabPresence();
// Keeps rendering (and feeding projector windows) while the studio window is hidden.
const frameClock = createFrameClock((stamp) => animate(stamp), {
  enabled: () => settings.get('playback.keepRendering'),
});
let ltcInput;
const PAGE_KEY = 'prism-stage.page';
const tempoDetector = createTempoDetector();
let tempoCheck = 0;
// Crash-safe resume: the live position, written every couple of seconds.
const LIVE_KEY = 'prism-stage.live.v1';
let liveSavedAt = 0;
const signal = createInput($('audio-player'), () => {
  syncInput();
  notify('Audio input disconnected.');
});
// Sensitivity, gate and band weights from Settings apply to every consumer of the input.
const rawSample = signal.sample,
  shapeAudio = createAudioShaper();
signal.sample = (t) => {
  const shaped = shapeAudio(rawSample(t), perf ? perf.values() : settings.values(), t);
  // Tempo position for scenes and shaders (prismBeat): beat and bar phase, BPM.
  if (local) {
    const b = local.beatInfo();
    shaped.bpm = b.bpm;
    shaped.beat = b.beats;
    shaped.beatPhase = b.beatPhase;
    shaped.bar = b.bar;
    shaped.barPhase = b.barPhase;
  }
  return shaped;
};
const midiClock = createMidiClock();
let midiTempoAt = 0;
// MIDI clock in: follow tempo and beat position when Settings › Tempo source is MIDI clock.
function receiveMidiRealtime(status, now) {
  const r = midiClock.receive(status, now);
  if (!r || r.type !== 'pulse' || settings.get('tempo.source') !== 'midi' || !local) return;
  if (r.bpm && Math.abs(r.bpm - settings.get('tempo.bpm')) >= 0.1 && now - midiTempoAt > 500) {
    midiTempoAt = now;
    settings.set('tempo.bpm', r.bpm);
  }
  if (r.downbeat) local.syncBeat(now, r.beat);
}
// Ableton Link and Pioneer Pro DJ Link, reported by the launcher bridge when
// Settings › Tempo source picks them. Tempo changes made here go back to Link.
let externalBpm = NaN;
function receiveExternalTempo(msg) {
  if (!local || msg.source !== settings.get('tempo.source')) return;
  const now = performance.now() - Math.min(500, Math.max(0, Number(msg.ageMs) || 0));
  if (Number.isFinite(msg.bpm) && msg.bpm >= 20 && msg.bpm <= 300 && Math.abs(msg.bpm - settings.get('tempo.bpm')) >= 0.01) {
    externalBpm = msg.bpm;
    settings.set('tempo.bpm', msg.bpm);
  }
  if (Number.isFinite(msg.beat)) local.followBeat(now, msg.beat);
}
function sendTempoToLink(keys) {
  if (!keys.includes('tempo.bpm') || settings.get('tempo.source') !== 'link' || !settings.get('tempo.linkLead')) return;
  const bpm = settings.get('tempo.bpm');
  if (Math.abs(bpm - externalBpm) < 0.01) return;
  externalBpm = bpm;
  bridge?.sendTempo(bpm);
}
// OSC /prism/beat: line the beat count up so beat `inBar` (0 = downbeat) of a bar falls now.
function markBeat(inBar) {
  if (!local) return;
  const now = performance.now(),
    per = settings.get('tempo.beatsPerBar') || 4,
    at = inBar == null ? 0 : ((inBar % per) + per) % per,
    beats = local.beatInfo(now).beats;
  local.syncBeat(now, Math.round((beats - at) / per) * per + at);
}
const catalog = () => [...PRESETS, ...state.assets];
let factoryScenes = new Map();
const sceneById = (id) => factoryScenes.get(id) || catalog().find((item) => item.id === id);
// Factory scenes no cue uses any more are kept aside for a while, so an undo can bring
// back a removed cue that used one.
const retiredScenes = new Map();
function keepUsedFactoryScenes() {
  const used = new Set([state.scene, ...state.cues.map((c) => c.scene)]);
  for (const [key, scene] of factoryScenes)
    if (!used.has(key)) {
      factoryScenes.delete(key);
      retiredScenes.delete(key);
      retiredScenes.set(key, scene);
      if (retiredScenes.size > 64) retiredScenes.delete(retiredScenes.keys().next().value);
    }
}
const cueHistory = createCueHistory();
function syncUndo() {
  $('cue-undo').disabled = !cueHistory.canUndo;
  $('cue-redo').disabled = !cueHistory.canRedo;
}
function stepCueHistory(direction) {
  const cues = direction < 0 ? cueHistory.undo() : cueHistory.redo();
  if (!cues) return;
  for (const c of cues)
    if (!sceneById(c.scene) && retiredScenes.has(c.scene)) factoryScenes.set(c.scene, retiredScenes.get(c.scene));
  stopSequence();
  state.cues = cues.filter((c) => sceneById(c.scene));
  keepUsedFactoryScenes();
  renderCues();
  changed();
  syncUndo();
  notify(direction < 0 ? 'Undid the last cue list change.' : 'Redid the cue list change.');
}
let time = 0,
  dirty = true,
  cueIndex = -1,
  cueElapsed = 0,
  cueHeld = false,
  cueNavigation = startNavigation(),
  showRevision = 0,
  saveTimer = 0,
  noticeTimer = 0,
  storageWarning = false,
  savedElsewhereNoted = false;
let projection, remote, editor, workshop, recording, midi, presetBrowser, browserTask, local, settingsPage, perf;
let modulated = false;
let audioControls;
const takes = createTakeScheduler();
const marks = createSceneMarks();
let marksUi, masterFx, textUi, hud, gamepad, bridge, videoShare, body, lights;
let cueFadeSeconds = 0;
// Media that finishes loading or seeking while paused needs one more program frame.
onFrameRequest(() => {
  dirty = true;
});
const showClock = mountShowClock({
  node: $,
  cues: () => state.cues,
  getOrigin: () => state.clockOrigin,
  setOrigin(value) {
    state.clockOrigin = value;
    changed();
  },
  locate(hit, fromClock) {
    if (cueIndex !== hit.index || !fromClock)
      takeCue(hit.index, 0, startNavigation(hit.index), fromClock);
    mixer.active.locate(time, hit.elapsed);
    dirty = true;
    cueHeld = false;
    cueElapsed = hit.elapsed;
    updateCountdown();
  },
});
// Timeline on the Cue list page: locate, take and change holds by pointer.
function mountTimeline() {
  mountCueTimeline($('cue-timeline'), {
    cues: () => state.cues,
    position: () => ({ index: cueIndex, elapsed: cueElapsed }),
    cueName: (i) => state.cues[i]?.label || sceneById(state.cues[i]?.scene)?.name || '',
    locate(seconds) {
      const hit = locateCue(state.cues, seconds);
      if (!hit) return;
      try {
        if (!state.playing) togglePlay();
        if (cueIndex !== hit.index) takeCue(hit.index, 0, startNavigation(hit.index));
        mixer.active.locate(time, hit.elapsed);
        dirty = true;
        cueElapsed = hit.elapsed;
        updateCountdown();
      } catch (e) {
        notify(e.message);
      }
    },
    take(i) {
      try {
        if (!state.playing) togglePlay();
        takeCue(i);
      } catch (e) {
        notify(e.message);
      }
    },
    setSeconds(i, seconds, done) {
      const c = state.cues[i];
      if (!c) return;
      c.seconds = seconds;
      if (done) {
        renderCues();
        changed();
      }
    },
    notify,
  });
}
const thumbCache = new Map();
$('notice').addEventListener('click', () => {
  clearTimeout(noticeTimer);
  $('notice').hidden = true;
});
function notify(message) {
  const el = $('notice');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    el.hidden = true;
  }, settings.get('ui.noticeSeconds') * 1000);
}
function showObject() {
  return {
    format: 'prism-stage',
    version: 1,
    name: $('show-name').value.trim() || 'Studio session',
    resolution: state.resolution,
    fade: state.fade,
    cueOrder: state.cueOrder,
    clockOrigin: state.clockOrigin,
    scene: state.scene,
    controls: { ...state.controls },
    cues: state.cues,
    assets: state.assets.map(packAsset),
    projection: projection.serialize(),
    network: { ...state.network },
  };
}
// Writes only when this tab has its own edits, so an untouched or stale tab
// never replaces newer work saved from another tab.
function persist(options, { quiet = false } = {}) {
  clearTimeout(saveTimer);
  if (!projection) return 'failed';
  const failed = () => {
    if (!quiet && !storageWarning) {
      notify('Local storage is full or unavailable. Export the show to keep these changes.');
      storageWarning = true;
    }
    syncRecovery();
    return 'failed';
  };
  const finish = (result) => {
    if (result === 'failed') return failed();
    if (result === 'stale') return result;
    storageWarning = false;
    if (result === 'saved-kept' && !quiet) {
      notify('The previous saved version was kept. Use Restore previous to switch back.');
    }
    if (result !== 'clean') {
      savedElsewhereNoted = false;
      syncRecovery();
    }
    return result;
  };
  try {
    const result = autosave.save(JSON.stringify(showObject()), options);
    return typeof result === 'string' ? finish(result) : result.then(finish, failed);
  } catch {
    return failed();
  }
}
// Live moves (sliders, macros, MIDI) save after a longer pause, in idle time, so
// a large show is not rewritten mid-gesture. Leaving the page still saves at once.
function changed({ live = false } = {}) {
  if (cueHistory.track(state.cues)) syncUndo();
  autosave.touch();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(
    () => (live && window.requestIdleCallback ? requestIdleCallback(() => persist(), { timeout: 2000 }) : persist()),
    live ? 1500 : 350,
  );
}
function syncRecovery() {
  const button = $('recover'),
    copy = autosave.recovery();
  button.hidden = !copy;
  if (!copy) return;
  const when = copy.savedAt
    ? new Date(copy.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : '';
  button.title =
    'Restore ' +
    (copy.name ? '\u201c' + copy.name + '\u201d' : 'the previous show') +
    (when ? ', kept ' + when : '') +
    '. The current show is kept in its place.';
}
// Opens a show from an example, a file, or the recovery copy. The saved show is
// only replaced after the new one parses, and the displaced one is kept for recovery.
async function openShow(raw, rev, recovery = null) {
  if (rev !== showRevision) return false;
  const show = await readShow(raw);
  const recovering = recovery != null;
  let kept = 'stale', previous;
  while (rev === showRevision && kept === 'stale') {
    previous = $('show-name').value.trim() || 'Studio session';
    const current = JSON.stringify(showObject());
    const isCurrent = () => rev === showRevision && current === JSON.stringify(showObject());
    try {
      const result = autosave.keep(recovering ? 'restored' : 'replaced', {
        always: recovering,
        current,
        isCurrent,
      });
      kept = typeof result === 'string' ? result : await result;
    } catch {
      kept = 'failed';
    }
    if (rev !== showRevision) return false;
    // Read live state again if it changed during the overflow transaction.
    if (!isCurrent()) kept = 'stale';
    else if (kept === 'stale') {
      notify('Browser storage changed while opening the show. Open it again to continue.');
      return false;
    }
  }
  if (rev !== showRevision) return false;
  if (kept === 'failed' || kept === 'conflict') {
    const reason = kept === 'conflict'
      ? 'A different saved show needs the recovery slot. Your unsaved edits to '
      : 'Browser storage could not keep a recovery copy of ';
    const name = '\u201c' + previous + '\u201d';
    const message = kept === 'conflict'
      ? reason + name + ' would be discarded.'
      : reason + name + '.';
    if (!confirm(message + ' Replace it anyway? Choose Cancel, then Export show, to keep it.'))
      return false;
  }
  applyShow(show);
  autosave.touch();
  const result = persist(
    { force: true, edited: recovering, isCurrent: () => rev === showRevision },
    { quiet: true },
  );
  const saved = typeof result === 'string' ? result : await result;
  if (rev !== showRevision || saved === 'stale') return false;
  if (recovering && kept === 'skipped' && saved === 'saved') autosave.discardRecovery(recovery);
  syncRecovery();
  notify(
    (recovering ? 'Restored ' : 'Opened ') +
      $('show-name').value +
      '.' +
      (saved === 'failed'
        ? ' It could not be saved in browser storage. Export the show to keep it.'
        : kept === 'kept' && !recovering
        ? ' \u201c' + previous + '\u201d was kept: use Restore previous to switch back.'
        : saved === 'saved-kept' && !recovering
        ? ' The previous saved version was kept. Use Restore previous to switch back.'
        : ''),
  );
  return saved !== 'failed';
}
// Export: a show that uses local video clips is saved as a package with the
// clips inside, so it opens elsewhere without relinking. Others stay plain JSON.
async function exportShow({ media = 'auto' } = {}) {
  persist();
  const text = JSON.stringify(showObject());
  const hashes = [...collectHashes([text])];
  if (media === 'never' || !hashes.length) {
    if (media === 'always') notify('This show uses no local video clips, so it was exported as a plain show file.');
    download(new Blob([text], { type: 'application/json' }), filename() + '.prism.json');
    return;
  }
  notify('Packaging the show with its video clips…');
  const { blob, clips, missing } = await packShow(text, hashes, getClipRecord);
  if (!clips) {
    download(new Blob([text], { type: 'application/json' }), filename() + '.prism.json');
    return notify('Exported the show. Its video clips are not stored in this browser, so they were not included.');
  }
  download(blob, filename() + '.prismshow.zip');
  notify(
    'Exported the show with ' + clips + (clips === 1 ? ' video clip.' : ' video clips.') +
      (missing.length ? ' ' + missing.length + ' referenced clip(s) are not stored here and were left out.' : ''),
  );
}
async function openPackage(file, rev) {
  notify('Opening the show package…');
  const isCurrent = () => rev === showRevision;
  const result = await unpackShow(file, (clip, hash) => storeClip(clip, hash, { isCurrent }), {
    acceptShow: (text) => openShow(text, rev),
    isCurrent,
  });
  if (result && isCurrent()) {
    const { clips, failed } = result;
    notify(
      'Opened ' + $('show-name').value + ' with ' + clips + (clips === 1 ? ' video clip.' : ' video clips.') +
        (failed.length ? ' Could not store: ' + failed.join('; ') : ''),
    );
  }
}
function syncName() {
  $('show-name').style.width = Math.max(5, Math.min(30, $('show-name').value.length + 1)) + 'ch';
}
function outputSummary() {
  const { open } = projection.getSummary();
  const network = remote?.getConnectedCount() || 0;
  const label =
    open +
    ' local output' +
    (open === 1 ? '' : 's') +
    ' open' +
    (network ? ' · ' + network + ' network' : '');
  const counter = $('output-count');
  if (counter.textContent !== label) counter.textContent = label;
  counter.parentElement.dataset.open = open + network > 0;
}
const mappingControls = document.createElement('div'),
  remoteControls = document.createElement('div');
remoteControls.id = 'remote-mapping';
// Undo and redo for projection mapping: the same history as the cue list, kept
// over the mapping without the selected output, so picking an output is not a step.
const mappingHistory = createCueHistory();
const mappingTools = document.createElement('div');
mappingTools.className = 'mapping-history';
mappingTools.innerHTML =
  '<button id="mapping-undo" class="secondary" title="Undo the last mapping change (Ctrl+Z)" disabled>Undo</button>' +
  '<button id="mapping-redo" class="secondary" title="Redo (Ctrl+Shift+Z)" disabled>Redo</button>';
$('mapping-page').append(mappingTools, mappingControls, remoteControls);
const mappingState = (conf) => ({ ...conf, selected: 0 });
function syncMappingUndo() {
  $('mapping-undo').disabled = !mappingHistory.canUndo;
  $('mapping-redo').disabled = !mappingHistory.canRedo;
}
function stepMappingHistory(direction) {
  const next = direction < 0 ? mappingHistory.undo() : mappingHistory.redo();
  if (!next) return;
  const selected = projection.serialize().selected;
  projection.restore({ ...next, selected: Math.min(selected, next.outputs.length - 1) });
  mappingHistory.track(mappingState(projection.serialize()));
  outputSummary();
  changed();
  syncMappingUndo();
  notify(direction < 0 ? 'Undid the last mapping change.' : 'Redid the mapping change.');
}
$('mapping-undo').onclick = () => stepMappingHistory(-1);
$('mapping-redo').onclick = () => stepMappingHistory(1);
projection = createProjection({
  container: mappingControls,
  getFrame: () => preview,
  isBlackout: () => state.blackout,
  onStatus: notify,
  windowFeatures: () => local?.windowFeatures() || 'popup,width=960,height=540',
  onChange: (conf) => {
    if (mappingHistory.track(mappingState(conf))) syncMappingUndo();
    outputSummary();
    changed();
  },
});
mappingHistory.reset(mappingState(projection.serialize()));
outputSummary();
import('./remote.js')
  .then(({ createRemote }) => {
    remote = createRemote({
      container: remoteControls,
      settings: state.network,
      onSettingsChange(settings) {
        state.network = { ...settings };
        changed();
      },
      getFrame: () => preview,
      getMapping: () => projection.serialize(),
      isBlackout: () => state.blackout,
      onStatus: notify,
    });
  })
  .catch(() => {
    remoteControls.textContent = 'Network outputs are unavailable in this installation.';
  });
function download(blob, filename) {
  const link = document.createElement('a'),
    url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
// Recordings and stills follow Settings › Stills and recording › File name pattern.
function captureName() {
  const pattern = settings.get('capture.filename');
  const d = new Date(),
    pad = (n) => String(n).padStart(2, '0');
  const stamp =
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  if (pattern === 'date') return stamp;
  if (pattern === 'show-date') return filename() + ' ' + stamp;
  return filename();
}
function filename() {
  return (
    $('show-name')
      .value.trim()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .slice(0, 72) || 'Studio session'
  );
}
function create(scene, size, c) {
  const deck = makeDeck(scene, scaledSize(FORMATS[size], hud ? hud.scale : 1), c);
  try {
    deck.render(time, signal.sample(time));
    return deck;
  } catch (e) {
    deck.dispose();
    throw e;
  }
}
// ── Next-cue warm-up ────────────────────────────────────────────────────
// Building a deck creates a WebGL context and compiles shaders, which can stall
// the program (and every output) for a few hundred milliseconds. While a cue
// holds, the next cue's deck is built in idle time so that Go is instant.
let prepared = null,
  prepareTask = 0;
const deckKey = (scene, controls) =>
  scene.id + '|' + state.resolution + '|' + JSON.stringify(controls || DEFAULTS);
function dropPrepared() {
  prepared?.deck.dispose();
  prepared = null;
  $('next-up').hidden = true;
}
function takePrepared(scene, controls) {
  if (!prepared) return null;
  const match = prepared.key === deckKey(scene, controls) ? prepared.deck : null;
  if (match) prepared = null;
  else dropPrepared();
  $('next-up').hidden = true;
  return match;
}
function warmNextCue() {
  if (prepareTask || cueIndex < 0 || !state.playing || !settings.get('playback.prewarm')) return;
  const cue = state.cues[cueIndex];
  if (!cue || cueElapsed < 1.5 || (!cueHeld && cue.seconds - cueElapsed < 0.4)) return;
  if (prepared?.from === cueNavigation) return;
  const proposal = nextNavigation(cueNavigation, state.cues.length, state.cueOrder, 1);
  const nextCue = proposal && state.cues[proposal.current],
    scene = nextCue && sceneById(nextCue.scene);
  if (!scene) return;
  const key = deckKey(scene, nextCue.controls);
  const from = cueNavigation;
  const run = () => {
    prepareTask = 0;
    if (from !== cueNavigation || cueIndex < 0) return;
    dropPrepared();
    try {
      prepared = { key, deck: create(scene, state.resolution, nextCue.controls), from, navigation: proposal };
    } catch {
      return; // The take will report the error.
    }
    const frame = $('next-up-frame');
    frame.getContext('2d').drawImage(prepared.deck.canvas, 0, 0, frame.width, frame.height);
    $('next-up-name').textContent = 'Cue ' + (proposal.current + 1) + ' · ' + scene.name;
    $('next-up').hidden = false;
  };
  prepareTask = window.requestIdleCallback
    ? requestIdleCallback(run, { timeout: 1500 })
    : setTimeout(run, 50);
}
function selectScene(scene, controls = DEFAULTS, fade = state.fade, style, ready = null) {
  const deck = ready || takePrepared(scene, controls) || create(scene, state.resolution, controls);
  mixer.take(deck, state.playing ? fade : 0, style);
  if (scene.factory) factoryScenes.set(scene.id, scene);
  state.scene = scene.id;
  keepUsedFactoryScenes();
  state.controls = { ...controls };
  dirty = true;
  $('scene-family').textContent = scene.family;
  $('scene-name').textContent = scene.name;
  syncParameters();
  highlight();
  editor?.refresh();
  workshop?.refresh();
  perf?.sync();
  marksUi?.sync();
  changed();
}
function stopSequence() {
  dropPrepared();
  takes.cancel();
  showClock.disarm();
  cueIndex = -1;
  cueElapsed = 0;
  cueHeld = false;
  cueNavigation = startNavigation();
  syncSequence();
}
function takeCue(index, fade = state.fade, navigation = startNavigation(index), fromClock = false) {
  if (!fromClock) showClock.disarm();
  const cue = state.cues[index],
    scene = sceneById(cue.scene);
  takes.cancel();
  fade = cueFade(cue, fade, state.fade);
  selectScene(scene, cue.controls, fade, cue);
  cueNavigation = navigation;
  cueIndex = index;
  cueElapsed = 0;
  cueFadeSeconds = state.playing ? fade : 0;
  syncSequence();
}
// Manual Go waits for the next beat or bar when Settings › Cues quantises Go;
// a cue's pre-wait delays its take however it was triggered.
function stepCue(direction, fade = state.fade, { manual = false, immediate = false } = {}) {
  // Use the warmed-up proposal so a shuffled show plays the cue that was prepared.
  const next =
    direction > 0 && prepared?.from === cueNavigation && prepared.navigation
      ? prepared.navigation
      : nextNavigation(cueNavigation, state.cues.length, state.cueOrder, direction);
  if (!next) return;
  const cue = state.cues[next.current];
  const take = () => takeCue(next.current, fade, next);
  if (immediate) return take();
  takes.scheduleCue(take, {
    preWaitMs: direction > 0 ? (cue.preWait || 0) * 1000 : 0,
    quantize: manual && direction > 0 ? settings.get('cues.quantize') : 'off',
    getBeat: (stamp) => local?.beatInfo(stamp),
    beatsPerBar: settings.get('tempo.beatsPerBar'),
  }, 'Cue ' + (next.current + 1));
  if (takes.pending) updateCountdown();
}
function syncSequence() {
  $('sequence').innerHTML =
    icon(cueIndex < 0 ? 'play' : 'stop') + (cueIndex < 0 ? 'Run sequence' : 'Stop sequence');
  $('sequence').disabled = !state.cues.length;
  $('cue-next').disabled = $('cue-cut').disabled = !state.cues.length;
  $('cue-back').disabled = !cueNavigation.past.length;
  $('cue-hold').disabled = cueIndex < 0;
  $('cue-hold').setAttribute('aria-pressed', String(cueHeld));
  $('cue-hold').textContent = cueHeld ? 'Resume timer' : 'Hold cue';
  $('cue-list')
    .querySelectorAll('.cue-row')
    .forEach((row, i) => row.classList.toggle('active', i === cueIndex));
  updateCountdown();
}
function updateCountdown() {
  const cue = state.cues[cueIndex];
  const status = cue
    ? 'Cue ' +
      (cueIndex + 1) +
      ' of ' +
      state.cues.length +
      ' · ' +
      Math.max(0, Math.ceil(cue.seconds - cueElapsed)) +
      (showClock.following ? ' s remaining · timecode' : cueHeld ? ' s remaining · held' : ' s remaining')
    : '';
  const waiting = takes.status();
  const full = waiting
    ? (status ? status + ' · ' : '') + waiting
    : cue?.advance === 'manual'
      ? status.replace(/\d+ s remaining( · held)?/, 'waiting for Go')
      : cue?.advance === 'follow'
        ? status.replace(/\d+ s remaining/, 'auto-follow')
        : status;
  if ($('cue-status').textContent !== full) $('cue-status').textContent = full;
  const note = cue?.notes || '';
  if ($('cue-note').textContent !== note) {
    $('cue-note').textContent = note;
    $('cue-note').hidden = !note;
  }
}
function node(tag, cls, txt) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (txt !== undefined) el.textContent = txt;
  return el;
}
function actionButton(label, ico, fn) {
  const b = node('button', 'icon-button');
  b.innerHTML = icon(ico);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', fn);
  return b;
}
function renderCues() {
  $('cue-badge').textContent = state.cues.length;
  $('cue-empty').hidden = state.cues.length > 0;
  const rows = state.cues.map((c, i) => {
    const row = node('li', 'cue-row'),
      name = sceneById(c.scene).name;
    const identity = node('div', 'cue-name');
    const label = node('input', 'cue-label');
    label.type = 'text';
    label.maxLength = 72;
    label.placeholder = name;
    label.value = c.label || '';
    label.title = 'Name this cue look';
    label.setAttribute('aria-label', 'Cue ' + (i + 1) + ' look name');
    const look = node('small');
    const describeLook = () => {
      const percent = (v) => Math.round(v * 100) + '%';
      const { intensity, scale, motion, hue } = c.controls;
      look.textContent = (c.label ? name + ' · ' : '') + 'Intensity ' + percent(intensity) +
        ' · Scale ' + percent(scale) + ' · Motion ' + percent(motion) +
        ' · Hue ' + Math.round(hue * 360) + '°';
    };
    describeLook();
    label.onchange = () => {
      label.value = label.value.trim();
      if (label.value) c.label = label.value;
      else delete c.label;
      describeLook();
      changed();
    };
    identity.append(label, look);
    const play = actionButton('Run from ' + name, 'play', () => {
      try {
        if (!state.playing) togglePlay();
        takeCue(i);
      } catch (e) {
        notify(e.message);
      }
    });
    const hold = node('label', null, 'Hold '),
      sec = node('input');
    sec.type = 'number';
    sec.min = 1;
    sec.max = 3600;
    sec.value = c.seconds;
    sec.setAttribute('aria-label', 'Cue ' + (i + 1) + ' duration in seconds');
    sec.onchange = () => {
      const n = Number(sec.value);
      if (Number.isInteger(n) && n >= 1 && n <= 3600) {
        c.seconds = n;
        changed();
      } else sec.value = c.seconds;
    };
    hold.append(sec, ' s');
    const move = (direction) => {
      stopSequence();
      [state.cues[i], state.cues[i + direction]] = [state.cues[i + direction], state.cues[i]];
      renderCues();
      changed();
    };
    const up = actionButton('Move ' + name + ' earlier', 'up', () => move(-1)),
      down = actionButton('Move ' + name + ' later', 'down', () => move(1));
    const capture = actionButton('Capture current live look into cue ' + (i + 1), 'edit', () => {
      const current = sceneById(state.scene);
      c.scene = current.id;
      c.controls = { ...state.controls };
      keepUsedFactoryScenes();
      renderCues();
      changed();
      notify('Captured ' + current.name + ' and its live controls into cue ' + (i + 1) + '.');
    });
    up.disabled = i === 0;
    down.disabled = i === state.cues.length - 1;
    const options = cueOptionsEditor(c, i, {
      showFade: () => state.fade,
      onChange: () => {
        changed();
        updateCountdown();
      },
    });
    row.append(
      node('span', null, String(i + 1).padStart(2, '0')),
      play,
      identity,
      hold,
      options.button,
      capture,
      up,
      down,
      actionButton('Remove ' + name, 'trash', () => {
        stopSequence();
        state.cues.splice(i, 1);
        keepUsedFactoryScenes();
        renderCues();
        changed();
      }),
      options.panel,
    );
    return row;
  });
  $('cue-list').replaceChildren(...rows);
  syncSequence();
}
const params = [
  ['intensity', 'Intensity'],
  ['scale', 'Scale'],
  ['motion', 'Motion'],
  ['hue', 'Hue shift'],
];
function initParams() {
  for (const [key, label] of params) {
    const box = node('div', 'parameter'),
      title = node('label', null, label),
      value = node('output'),
      range = node('input');
    range.type = 'range';
    range.min = 0;
    range.max = 100;
    range.step = 1;
    range.id = 'param-' + key;
    title.htmlFor = range.id;
    value.id = 'value-' + key;
    value.setAttribute('for', range.id);
    title.append(value);
    range.oninput = () => {
      state.controls[key] = Number(range.value) / 100;
      mixer.active.controls = { ...state.controls };
      dirty = true;
      syncParameters();
      changed({ live: true });
    };
    box.append(title, range);
    $('parameters').append(box);
  }
}
function syncParameters() {
  for (const [key] of params) {
    const v = Math.round(100 * state.controls[key]),
      input = $('param-' + key);
    input.value = v;
    input.style.setProperty('--value', v + '%');
    $('value-' + key).textContent = key === 'hue' ? Math.round(3.6 * v) + '°' : v + '%';
  }
}
function highlight() {
  document.querySelectorAll('.scene-card').forEach((b) => {
    const chosen = b.dataset.scene === state.scene;
    b.classList.toggle('selected', chosen);
    b.setAttribute('aria-pressed', String(chosen));
  });
}
function sceneThumb(scene) {
  if (!scene.kind) return 'thumbs/' + scene.id + '.webp';
  if (!thumbCache.has(scene.id)) {
    const deck = makeDeck(scene, [280, 145], DEFAULTS);
    try {
      for (let n = 0; n < 12; n++) deck.render(n / 24, signal.sample(n / 24));
      thumbCache.set(scene.id, deck.canvas.toDataURL('image/webp', 0.78));
    } finally {
      deck.dispose();
    }
  }
  return thumbCache.get(scene.id);
}
const galleryObserver = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    galleryObserver.unobserve(target);
    requestAnimationFrame(() => {
      if (!target.isConnected) return;
      const scene = sceneById(target.dataset.thumbnail);
      if (!scene) return;
      try {
        target.src = sceneThumb(scene);
      } catch {
        target.hidden = true;
      }
    });
  }
});
function renderGallery() {
  galleryObserver.disconnect();
  const all = catalog(),
    filter = $('family').value,
    query = $('search').value.trim().toLowerCase();
  const filtered = all.filter(
    (p) =>
      (!filter || p.family === filter) &&
      (!query || (p.name + ' ' + p.family).toLowerCase().includes(query)) &&
      (!marksUi || marksUi.accepts(p)),
  );
  $('scene-count').textContent = String(all.length);
  $('empty-search').hidden = filtered.length > 0;
  const cards = filtered.map((p) => {
    const b = node('button', 'scene-card'),
      art = node('div', 'art'),
      img = node('img'),
      chosen = node('span', 'chosen');
    b.dataset.scene = p.id;
    b.title = p.description;
    b.setAttribute('aria-label', p.name + ' · ' + p.family);
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    art.style.background = 'linear-gradient(135deg,#183e39,#b18152)';
    art.append(img);
    if (!p.kind || thumbCache.has(p.id)) img.src = sceneThumb(p);
    else {
      img.dataset.thumbnail = p.id;
      galleryObserver.observe(img);
    }
    chosen.innerHTML = icon('check') + 'Selected';
    art.append(chosen);
    const copy = node('span', 'card-copy');
    copy.append(node('strong', null, p.name), node('small', null, p.family));
    b.append(art, copy);
    b.onclick = () => {
      try {
        selectScene(p);
        stopSequence();
      } catch (e) {
        notify('Cannot play ' + p.name + '. ' + e.message);
      }
    };
    return b;
  });
  $('gallery').replaceChildren(...cards);
  marksUi?.decorate($('gallery'));
  highlight();
}
function refreshFamilies() {
  const current = $('family').value;
  $('family').replaceChildren(
    new Option('All engines', ''),
    ...[...new Set(catalog().map((p) => p.family))].sort().map((f) => new Option(f, f)),
  );
  $('family').value = [...$('family').options].some((o) => o.value === current) ? current : '';
}
function syncPlay() {
  $('play').innerHTML = icon(state.playing ? 'pause' : 'play');
  const label = state.playing ? 'Pause animation' : 'Resume animation';
  $('play').setAttribute('aria-label', label);
  $('play').title = label + ' (Space)';
  const word = state.blackout ? 'Blackout' : state.playing ? 'Running' : 'Paused';
  $('run-state').innerHTML = '<b></b> ' + word;
  $('run-state').dataset.held = !state.playing || state.blackout;
  $('blackout').setAttribute('aria-pressed', String(state.blackout));
}
function togglePlay() {
  state.playing = !state.playing;
  syncPlay();
  local?.sync();
}
function blackout() {
  state.blackout = !state.blackout;
  mixer.display(state.blackout);
  // Redraw on the next frame so the master look applies even while paused.
  dirty = true;
  projection.renderFrame();
  remote?.renderFrame();
  syncPlay();
  local?.sync();
}
function setControl(name, value) {
  if (!Object.hasOwn(DEFAULTS, name)) return;
  state.controls[name] = Math.min(1, Math.max(0, value));
  mixer.active.controls = { ...state.controls };
  dirty = true;
  syncParameters();
  changed({ live: true });
}
function cueAction(direction, fade, immediate = false) {
  if (!state.cues.length) return notify('Add cues in the Cue list first.');
  if (!state.playing) togglePlay();
  stepCue(direction, fade, { manual: true, immediate });
}
// Steps through the scene library in gallery order, wrapping at either end.
// Autopilot passes its own fade; it then skips scenes marked "never auto-pick"
// and follows Settings › Tempo › Autopilot pool.
function stepScene(direction, fade) {
  const auto = fade !== undefined;
  if (!auto) fade = state.fade;
  const all = auto ? autoPool(catalog(), marks, settings.get('tempo.pool')) : catalog();
  if (!all.length) return;
  const at = all.findIndex((p) => p.id === state.scene);
  const next = all[(at < 0 ? 0 : at + direction + all.length) % all.length];
  selectScene(next, DEFAULTS, fade);
  stopSequence();
}
function syncInput() {
  $('audio-source').value = signal.mode;
  $('track-tools').hidden = signal.mode !== 'track';
  audioControls?.sync();
}
async function visitPresetLibrary() {
  try {
    if (!browserTask)
      browserTask = import('./preset-browser.js').then(({ mountPresetBrowser }) => {
        presetBrowser = mountPresetBrowser($('presets-page'), {
          sample: (t) => signal.sample(t),
          notify,
          download,
          take(scene) {
            selectScene(scene);
            stopSequence();
          },
          addCue(scene) {
            if (state.cues.length >= 256) throw new Error('The cue list holds up to 256 entries.');
            factoryScenes.set(scene.id, scene);
            state.cues.push(blankCue(scene.id, scene.descriptor.model.duration));
            renderCues();
            changed();
          },
          async edit(scene) {
            location.hash = 'workshop';
            await workshop.openFactory(scene);
          },
        });
      });
    await browserTask;
    if (location.hash === '#presets') presetBrowser.visit();
  } catch (e) {
    browserTask = null;
    const status = $('presets-page').querySelector('.pb-load-status');
    if (status) status.textContent = 'Could not load the preset library. Reload the studio to try again.';
    notify('Could not open the preset library. ' + e.message);
  }
}
function navigate() {
  const names = {
    presets: ['Preset library', 'Audition a look, edit its layers, or send it to the stage.'],
    workshop: [
      'Scene workshop',
      'Build visuals from layers, edit their engines, and animate them over time.',
    ],
    editor: [
      'Preset editor',
      'Build a flame or classic MilkDrop preset and preview it before taking it live.',
    ],
    stage: ['Live stage', 'Shape a scene and send it to your displays.'],
    cues: ['Cue list', 'Sequence scenes, set hold times, and run a continuous show.'],
    mapping: ['Projection', 'Map the program canvas to your installation.'],
    settings: ['Settings', 'Preferences for this computer: presenting, outputs, look, audio, keys and more.'],
  };
  let tab = location.hash.slice(1);
  if (!Object.hasOwn(names, tab)) tab = 'stage';
  settings.set('startup.lastPage', tab);
  try {
    sessionStorage.setItem(PAGE_KEY, tab);
  } catch {}
  if (tab === 'settings') settingsPage?.visit();
  for (const key of Object.keys(names)) $(key + '-page').hidden = tab !== key;
  for (const a of document.querySelectorAll('a[data-page]')) {
    a.classList.toggle('active', a.dataset.page === tab);
    if (a.dataset.page === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('page-title').textContent = $('page-crumb').textContent = names[tab][0];
  $('mobile-workspace').textContent = names[tab][0];
  $('page-description').textContent = names[tab][1];
  if (projection && tab === 'mapping') projection.renderFrame();
  if (tab === 'presets') visitPresetLibrary();
  else presetBrowser?.leave();
  if (tab === 'editor') editor?.visit();
  if (tab === 'workshop') workshop?.visit();
  else workshop?.leave();
}
async function restore(raw, rev) {
  const show = await readShow(raw);
  if (rev !== showRevision) return false;
  applyShow(show);
  return true;
}
function applyShow(show) {
  const preset =
    show.factoryScenes.get(show.scene) || [...PRESETS, ...show.assets].find((p) => p.id === show.scene);
  const deck = create(preset, show.resolution, show.controls);
  projection.restore(show.projection);
  mappingHistory.reset(mappingState(projection.serialize()));
  syncMappingUndo();
  factoryScenes = show.factoryScenes;
  mixer.take(deck, 0);
  thumbCache.clear();
  editor?.reset();
  workshop?.reconcile(show.assets);
  Object.assign(state, {
    assets: show.assets,
    cues: show.cues,
    scene: show.scene,
    controls: show.controls,
    resolution: show.resolution,
    fade: show.fade,
    cueOrder: show.cueOrder,
    clockOrigin: show.clockOrigin,
    network: show.network,
  });
  cueHistory.reset(state.cues);
  syncUndo();
  $('show-name').value = show.name;
  showClock.restore();
  remote?.restore(show.network);
  syncName();
  $('scene-family').textContent = preset.family;
  $('scene-name').textContent = preset.name;
  $('resolution').value = state.resolution;
  workshop?.resize();
  $('fade').value = state.fade;
  $('cue-order').value = state.cueOrder;
  $('search').value = '';
  $('family').value = '';
  dirty = true;
  stopSequence();
  syncParameters();
  refreshFamilies();
  renderGallery();
  renderCues();
  outputSummary();
  perf?.sync();
  navigate();
}
async function loadPreset(file, rev) {
  const ext = file.name.split('.').pop().toLowerCase();
  const kind = {
    milk: 'milk',
    milk2: 'milk2',
    flame: 'flame',
    xml: 'flame',
    fs: 'shader',
    frag: 'shader',
    json: 'artwork',
    prismart: 'artwork',
  }[ext];
  if (!kind) throw new Error('Choose a Prism artwork, MilkDrop, flame XML, or ISF fragment file.');
  const sizeLimit =
    kind === 'artwork' ? MAX_SHOW * 2 : kind === 'milk2' ? MAX_FILE * 2 + 32000 : MAX_FILE;
  if (file.size > sizeLimit) throw new Error('Preset exceeds the source size limit.');
  if (state.assets.length >= 64) throw new Error('A show can contain up to 64 imported scenes.');
  const raw = await file.text(),
    asset = {
      kind,
      source: raw,
      id: 'user-' + studioId(),
      name: file.name.replace(/\.[^.]+$/, '').slice(0, 96) || 'Imported preset',
    };
  let entry;
  const asArtwork = async (model) =>
    imported({ ...asset, kind: 'artwork', source: JSON.stringify(model) });
  const relink = async (doc) => {
    if (rev !== showRevision) return;
    const opened = await workshop.relinkDocument(doc, () => rev === showRevision);
    if (opened && rev === showRevision) {
      location.hash = 'workshop';
      notify('Opened ' + doc.name + ' in the Workshop. Relink its shader images to preview or take live.');
    }
  };
  if (kind === 'artwork') {
    const doc = validateArtworkDocument(JSON.parse(raw));
    try {
      entry = await imported({ ...asset, name: doc.name, source: JSON.stringify(doc.model) });
    } catch (e) {
      if (e.code !== 'PRISM_MISSING_MILK_TEXTURES') throw e;
      return relink(doc);
    }
  } else if (kind === 'milk' || kind === 'milk2') {
    const { namedTextureRefs } = await import('./milk-textures.js');
    const model =
      kind === 'milk2' || namedTextureRefs(raw).length ? await sceneToArtwork(asset) : null;
    if (model && model.layers[0].settings.decks.some((d) => namedTextureRefs(d.source).length))
      return relink({ format: 'prism-artwork', version: 1, name: asset.name, model });
    entry = model ? await asArtwork(model) : await imported(asset);
  } else if (kind === 'shader' || (kind === 'flame' && /<jwf-flame[\s>]/i.test(raw)))
    entry = await asArtwork(await sceneToArtwork(asset));
  else entry = await imported(asset);
  if (rev !== showRevision) return;
  commitAsset(entry);
  notify(
    'Imported ' +
      entry.name +
      '.' +
      (entry.descriptor.warnings?.length ? ' ' + entry.descriptor.warnings.join(' ') : ''),
  );
}
function commitAsset(entry, { live = true, thumbnail } = {}) {
  if (entry.source.length > (entry.kind === 'artwork' ? MAX_SHOW : MAX_FILE))
    throw new Error('Scene exceeds its file size limit.');
  const index = state.assets.findIndex((s) => s.id === entry.id);
  if (index < 0 && state.assets.length >= 64)
    throw new Error('A show can contain up to 64 imported scenes.');
  const updated = [...state.assets];
  if (index < 0) updated.push(entry);
  else updated[index] = entry;
  const packed = showObject();
  packed.assets = updated.map(packAsset);
  if (new Blob([JSON.stringify(packed)]).size > MAX_SHOW)
    throw new Error('Adding this preset would exceed the 8 MiB show limit.');
  if (live) selectScene(entry);
  state.assets = updated;
  if (thumbnail) thumbCache.set(entry.id, thumbnail);
  else thumbCache.delete(entry.id);
  if (live) stopSequence();
  changed();
  $('search').value = '';
  $('family').value = '';
  refreshFamilies();
  renderGallery();
  renderCues();
  editor?.refresh();
  workshop?.refresh();
}
function bindFile(input, fn) {
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const rev = ++showRevision;
    try {
      await fn(file, rev);
    } catch (e) {
      if (rev === showRevision) notify(e.message);
    }
  });
}
function clockString(t) {
  const n = Math.floor(t);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
}
const meters = $('meter').getContext('2d');
function levelMeter(level) {
  meters.clearRect(0, 0, 88, 16);
  for (let i = 0; i < 18; i++) {
    meters.fillStyle = i / 18 < level ? (i > 14 ? '#e6b579' : '#a2bc94') : '#343d34';
    meters.fillRect(i * 5, 4, 3, 8);
  }
}
function bind() {
  $('show-name').oninput = () => {
    syncName();
    changed();
  };
  $('show-name').onblur = () => {
    if (!$('show-name').value.trim()) $('show-name').value = 'Studio session';
    syncName();
    changed();
  };
  $('play').onclick = togglePlay;
  $('blackout').onclick = blackout;
  $('open-output').onclick = () => projection.openSelected();
  $('reset-controls').onclick = () => {
    state.controls = { ...DEFAULTS };
    mixer.active.controls = { ...DEFAULTS };
    dirty = true;
    syncParameters();
    changed();
  };
  $('still').onclick = () => {
    const format = settings.get('capture.stillFormat');
    preview.toBlob(
      (b) => {
        if (b)
          download(
            b,
            captureName() + ' - ' + clockString(time).replace(/:/g, '-') + '.' + (format === 'jpeg' ? 'jpg' : format),
          );
      },
      'image/' + format,
      settings.get('capture.stillQuality'),
    );
  };
  $('search').oninput = renderGallery;
  $('family').onchange = renderGallery;
  $('resolution').onchange = () => {
    const next = $('resolution').value;
    try {
      const deck = create(sceneById(state.scene), next, state.controls);
      mixer.take(deck, 0);
      state.resolution = next;
      workshop?.resize();
      dirty = true;
      changed();
    } catch (e) {
      $('resolution').value = state.resolution;
      workshop?.resize();
      notify(e.message);
    }
  };
  $('cue-undo').onclick = () => stepCueHistory(-1);
  $('cue-redo').onclick = () => stepCueHistory(1);
  // Ctrl+Z / Ctrl+Shift+Z (Cmd on a Mac) on the Cue list page, outside text fields.
  window.addEventListener('keydown', (e) => {
    const page = !$('cues-page').hidden ? stepCueHistory : !$('mapping-page').hidden ? stepMappingHistory : null;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !page || typingTarget(e.target)) return;
    const redo = (e.code === 'KeyZ' && e.shiftKey) || (e.code === 'KeyY' && !e.shiftKey);
    if (!redo && !(e.code === 'KeyZ' && !e.shiftKey)) return;
    e.preventDefault();
    page(redo ? 1 : -1);
  });
  $('add-cue').onclick = () => {
    if (state.cues.length >= 256) return notify('The cue list holds up to 256 entries.');
    state.cues.push({ scene: state.scene, seconds: 20, controls: { ...state.controls } });
    renderCues();
    changed();
  };
  $('sequence').onclick = () => {
    try {
      if (cueIndex >= 0) stopSequence();
      else if (state.cues.length) {
        if (!state.playing) togglePlay();
        stepCue(1, state.fade, { manual: true });
      }
    } catch (e) {
      notify(e.message);
    }
  };
  for (const [id, direction] of [['cue-next', 1], ['cue-cut', 1], ['cue-back', -1]]) {
    $(id).onclick = () => {
      try {
        if (!state.playing) togglePlay();
        stepCue(direction, id === 'cue-cut' ? 0 : state.fade, { manual: true, immediate: id === 'cue-cut' });
      } catch (e) {
        notify(e.message);
      }
    };
  }
  $('cue-hold').onclick = () => {
    showClock.disarm();
    cueHeld = !cueHeld;
    syncSequence();
  };
  $('cue-order').onchange = () => {
    state.cueOrder = $('cue-order').value;
    cueNavigation = startNavigation(cueIndex);
    syncSequence();
    changed();
  };
  $('fade').onchange = () => {
    const value = Number($('fade').value);
    if (FADES.includes(value)) {
      state.fade = value;
      changed();
    }
  };
  $('import').onclick = () => $('preset-file').click();
  bindFile($('preset-file'), loadPreset);
  $('save').onclick = () => exportShow().catch((e) => notify('Export failed. ' + e.message));
  $('cue-example').onchange = async () => {
    const field = $('cue-example'), id = field.value;
    if (!id) return;
    field.value = '';
    const rev = ++showRevision;
    try {
      const response = await fetch('examples/' + encodeURIComponent(id) + '.prism.json');
      if (!response.ok) throw Error('The example show could not be loaded.');
      await openShow(await response.text(), rev);
    } catch (e) {
      if (rev === showRevision) notify(e.message);
    }
  };
  $('open').onclick = () => $('show-file').click();
  bindFile($('show-file'), async (file, rev) => {
    if (await isZip(file)) return openPackage(file, rev);
    if (file.size > MAX_SHOW) throw new Error('Maximum show file size is 8 MiB.');
    await openShow(await file.text(), rev);
  });
  $('recover').onclick = async () => {
    const copy = autosave.recovery();
    if (!copy) return syncRecovery();
    const rev = ++showRevision;
    try {
      const raw = copy.raw ?? (await autosave.recoveryText(copy));
      if (raw == null) throw new Error('The copy is no longer in browser storage.');
      await openShow(raw, rev, copy);
    } catch (e) {
      if (rev === showRevision) notify('The previous show could not be opened. ' + e.message);
    }
  };
  $('audio-source').onchange = async () => {
    const next = $('audio-source').value;
    if (next === 'track') {
      syncInput();
      $('audio-file').click();
      return;
    }
    try {
      if (next === 'mic') await signal.useMic(settings.get('audio.device'));
      else if (next === 'system') {
        if (await signal.useSystem()) notify('Listening to shared audio.');
      } else signal.set(next);
    } catch (e) {
      notify('Audio input: ' + e.message);
    }
    syncInput();
    dirty = true;
  };
  $('replace-track').onclick = () => $('audio-file').click();
  $('audio-file').onchange = async () => {
    const f = $('audio-file').files[0];
    $('audio-file').value = '';
    if (!f) return;
    try {
      // A later source choice supersedes this file; only announce the track still selected.
      if (await signal.useTrack(f)) notify('Playing ' + f.name + '.');
    } catch (e) {
      notify('Audio file: ' + e.message);
    }
    syncInput();
    dirty = true;
  };
  // Keyboard shortcuts are configurable and handled in local-stage.js.
  window.addEventListener('hashchange', navigate);
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key.startsWith(storageKey + ':')) syncRecovery();
    if (
      (e.key === null || e.key === storageKey + ':meta') &&
      !savedElsewhereNoted &&
      autosave.changedElsewhere()
    ) {
      savedElsewhereNoted = true;
      notify('This show was saved from another tab. Reload to see those changes here.');
    }
    if (e.key === SETTINGS_KEY && e.newValue) settings.adopt(e.newValue);
    if (e.key === MARKS_KEY && e.newValue) marks.adopt(e.newValue);
  });
  window.addEventListener('pagehide', (e) => {
    saveLive(true);
    if (!e.persisted) {
      persist();
      ltcInput?.stop();
      signal.dispose();
      mixer.dispose();
      remote?.dispose();
      workshop?.dispose();
      recording?.dispose();
      presetBrowser?.dispose();
      midi?.dispose();
      local?.dispose();
      perf?.dispose();
      settings.flush();
      presence.stop();
      frameClock.dispose();
    }
  });
}
let last = 0,
  meterAge = 0,
  frameAge = 0,
  frameCount = 0;
// Auto tempo: feed the audio energy every frame, re-estimate once a second.
function followTempo(stamp, a) {
  if (!audioTempoActive(settings.get('tempo.source'), settings.get('tempo.detect')) || !state.playing) {
    if (tempoCheck) {
      tempoDetector.reset();
      tempoCheck = 0;
    }
    return;
  }
  tempoDetector.push(stamp / 1000, a);
  if (stamp - tempoCheck < 1000) return;
  tempoCheck = stamp;
  const r = tempoDetector.estimate();
  if (!r.bpm || r.confidence < 0.35) return;
  if (Math.abs(r.bpm - settings.get('tempo.bpm')) >= 0.5) settings.set('tempo.bpm', Math.round(r.bpm * 2) / 2);
  local.alignBeat(r.beatAt * 1000);
  local.sync();
}
function saveLive(clean = false) {
  try {
    localStorage.setItem(
      LIVE_KEY,
      JSON.stringify({
        clean,
        at: Date.now(),
        show: $('show-name').value,
        scene: state.scene,
        cueIndex,
        cueElapsed,
        cueHeld,
        playing: state.playing,
        blackout: state.blackout,
      }),
    );
  } catch {}
}
// After a crash (no clean exit within the last 15 minutes) go back on air where
// the show was: same cue and time in it, same play and blackout state.
function resumeAfterCrash() {
  let live;
  try {
    live = JSON.parse(localStorage.getItem(LIVE_KEY) || 'null');
  } catch {}
  if (!live || live.clean || Date.now() - live.at > 15 * 60 * 1000) return;
  if (live.show !== $('show-name').value || !settings.get('startup.resume') || presence.others()) return;
  try {
    if (Number.isInteger(live.cueIndex) && live.cueIndex >= 0 && state.cues[live.cueIndex]) {
      takeCue(live.cueIndex, 0);
      cueElapsed = Math.max(0, Math.min(Number(live.cueElapsed) || 0, state.cues[live.cueIndex].seconds - 0.5));
      cueHeld = !!live.cueHeld;
      syncSequence();
    } else {
      const scene = sceneById(live.scene);
      if (scene && scene.id !== state.scene) selectScene(scene, state.controls, 0);
    }
    if (!!live.blackout !== state.blackout) blackout();
    if (!!live.playing !== state.playing) togglePlay();
    notify('Prism Stage closed unexpectedly. Resumed ' + (live.cueIndex >= 0 ? 'cue ' + (live.cueIndex + 1) : 'the live scene') + ' where it was.');
  } catch (e) {
    notify('Could not resume after the unexpected close. ' + e.message);
  }
}
function animate(stamp) {
  const rawDelta = last ? Math.max(0, (stamp - last) / 1000) : 0;
  last = stamp;
  // A hidden/throttled control window resumes the active cue instead of skipping the show.
  const dt = state.playing ? Math.min(document.hidden ? 0.25 : 5, rawDelta) : 0;
  // Speed changes how fast visuals evolve; cue hold times and crossfades stay in real seconds.
  perf.tick(stamp);
  time += dt * local.speed();
  meterAge += rawDelta;
  frameAge += rawDelta;
  frameCount++;
  if (frameAge >= 1) {
    outputSummary();
    $('fps').textContent =
      state.playing && settings.get('ui.showFps') ? Math.round(frameCount / frameAge) + ' fps' : '';
    frameAge = 0;
    frameCount = 0;
  }
  try {
    if (cueIndex >= 0 && state.playing && !cueHeld && !showClock.following) {
      cueElapsed += dt;
      if (!takes.pending && shouldAdvance(state.cues[cueIndex], cueElapsed, cueFadeSeconds)) stepCue(1);
    }
    const workStart = performance.now();
    if (state.playing) takes.tick(stamp);
    const a = signal.sample(time);
    perf.hear(a);
    followTempo(stamp, a);
    if ((state.playing || dirty) && local.shouldRender(stamp)) {
      // Freeze holds the last composite; blackout and the master look still apply to it.
      // LFOs modulate the live deck's controls without changing the saved values.
      const live = perf.controls(state.controls);
      if (live) {
        mixer.active.controls = live;
        modulated = true;
      } else if (modulated) {
        mixer.active.controls = { ...state.controls };
        modulated = false;
      }
      if (local.frozen) mixer.display(state.blackout);
      else mixer.render(time, dt, a, state.blackout);
      perf.composite(time, a, state.blackout, local.frozen, stamp);
      masterFx?.apply(state.blackout, time, a);
      local.postProcess(state.blackout);
      perf.limit(state.blackout, stamp);
      dirty = false;
    }
    hud?.frame(stamp, performance.now() - workStart);
    gamepad?.poll();
    local.renderOutputs(stamp);
    projection.renderFrame();
    remote?.renderFrame();
    recording?.render();
    videoShare?.frame(stamp);
    lights?.frame(performance.now());
    body?.tick(stamp);
    if (meterAge > 0.12) {
      warmNextCue();
      if (stamp - liveSavedAt > 2000) {
        liveSavedAt = stamp;
        saveLive();
      }
      showClock.tick(stamp);
      levelMeter(a.level);
      $('clock').textContent = clockString(time);
      updateCountdown();
      meterAge = 0;
    }
  } catch (e) {
    state.playing = false;
    dirty = false;
    stopSequence();
    syncPlay();
    notify('Playback paused. ' + e.message);
  }
}
async function start() {
  let stored = null;
  try {
    stored = autosave.load();
  } catch {}
  editor = createEditor({ selected: () => sceneById(state.scene), take: commitAsset, download });
  workshop = createWorkshop({
    host: $('workshop-page'),
    findAsset: sceneById,
    getOutputSize: () => FORMATS[state.resolution],
    selected: () => sceneById(state.scene),
    saveAsset: commitAsset,
    download,
    sample: (t) => signal.sample(t),
    notify,
  });
  import('./midi.js')
    .then(({ mountMidi }) => {
      const jump = (step) => {
        if (!state.cues.length) return;
        try {
          if (step < 0 && !cueNavigation.past.length) {
            const count = state.cues.length;
            takeCue(cueIndex < 0 ? count - 1 : (cueIndex + count - 1) % count);
          } else stepCue(step);
        } catch (e) {
          notify(e.message);
        }
      };
      midi = mountMidi($('performance-midi'), {
        onTimecode: (clock) => showClock.receive(clock),
        onClockPortChange: () => showClock.portChanged(),
        onRealtime: receiveMidiRealtime,
        setControl,
        nextCue: () => jump(1),
        previousCue: () => jump(-1),
        toggleBlackout: blackout,
        togglePlay,
        notify,
      });
    })
    .catch(() => {
      $('performance-midi').textContent = 'MIDI controls unavailable.';
    });
  recording = createRecording({
    getCanvas: () => preview,
    input: signal,
    download,
    name: captureName,
    notify,
    getOptions: () => ({
      fps: Number(settings.get('capture.recordFps')),
      bitrate: Number(settings.get('capture.recordBitrate')) * 1e6,
      format: settings.get('capture.recordFormat'),
      size: settings.get('capture.recordSize'),
    }),
  });
  perf = createPerformance({
    settings,
    program: preview,
    host: $('performance-host'),
    notify,
    invalidate: () => {
      dirty = true;
    },
    catalog,
    makeDeck: (id, controls) => create(sceneById(id), state.resolution, controls || DEFAULTS),
    // Deck B goes live as it is: the running deck is handed over, not rebuilt.
    takeScene(id, deck = null, controls = DEFAULTS) {
      const scene = sceneById(id);
      if (!scene) throw new Error('That scene is no longer in this show.');
      const fits = deck && deck.canvas.width === FORMATS[state.resolution][0] && deck.canvas.height === FORMATS[state.resolution][1];
      if (deck && !fits) deck.dispose();
      selectScene(scene, controls, 0, undefined, fits ? deck : null);
      stopSequence();
    },
    currentScene: () => state.scene,
    currentControls: () => ({ ...state.controls }),
    sceneName: (id) => sceneById(id)?.name || '',
    setControl,
  });
  local = createLocalStage({
    settings,
    values: perf.values,
    extraHandlers: {
      ...perf.handlers,
      textNext: () => textUi?.next(),
      textPrev: () => textUi?.prev(),
      textClear: () => textUi?.clear(),
      fxReset: () => {
        for (const [k, v] of Object.entries({ 'fx.mirror': 'off', 'fx.kaleido': 0, 'fx.split': 0, 'fx.splitAudio': 0, 'fx.pixel': 1, 'fx.trails': 0, 'fx.zoom': 1, 'fx.crt': 0 }))
          settings.set(k, v);
        notify('Master effects off.');
      },
      hud: () => settings.set('ui.hud', !settings.get('ui.hud')),
    },
    program: preview,
    notify,
    invalidate: () => {
      dirty = true;
    },
    getMapping: () => projection.serialize(),
    showFade: () => state.fade,
    getInfo: () => ({
      scene: sceneById(state.scene)?.name || '',
      cue: $('cue-status').textContent,
      playing: state.playing,
      blackout: state.blackout,
    }),
    actions: {
      togglePlay,
      blackout,
      openOutput: () => projection.openSelected(),
      nextCue: (fade = state.fade) => cueAction(1, fade),
      cutCue: () => cueAction(1, 0, true),
      prevCue: () => cueAction(-1, state.fade),
      takeCue(index) {
        if (index >= state.cues.length) return;
        if (!state.playing) togglePlay();
        takeCue(index);
      },
      stepScene,
      randomScene(fade = state.fade) {
        const all = autoPool(catalog(), marks, settings.get('tempo.pool')).filter((p) => p.id !== state.scene);
        if (!all.length) return;
        selectScene(all[Math.floor(Math.random() * all.length)], DEFAULTS, fade);
        stopSequence();
      },
      still: () => $('still').click(),
      record: () => $('record-program').click(),
    },
  });
  masterFx = createMasterFx({
    program: preview,
    values: () => (perf ? perf.values() : settings.values()),
    invalidate: () => {
      dirty = true;
    },
  });
  textUi = mountTextOverlay($('text-overlay-host'), {
    fx: masterFx,
    notify,
  });
  ltcInput = mountLtcInput($('cue-clock-state').parentElement, {
    receive: (clock) => showClock.receive(clock),
    arm() {
      const chase = $('cue-chase');
      if (!chase.checked) {
        chase.checked = true;
        chase.dispatchEvent(new Event('change'));
      }
    },
    notify,
  });
  gamepad = createGamepad({ settings, run: (id) => local.run(id), notify });
  hud = createPerfHud({ settings, host: $('monitor-screen'), program: preview, notify });
  marksUi = mountSceneMarks({
    marks,
    settings,
    host: $('scene-marks-host'),
    filterHost: $('family'),
    currentScene: () => state.scene,
    currentControls: () => ({ ...state.controls }),
    notify,
    refreshGallery: () => renderGallery(),
    takeScene(id) {
      const scene = sceneById(id);
      if (!scene) throw new Error('That scene is not in this show.');
      if (!state.playing) togglePlay();
      selectScene(scene, DEFAULTS, state.fade);
      stopSequence();
    },
    renderVariant(controls, target) {
      const deck = makeDeck(sceneById(state.scene), [target.width, target.height], controls);
      try {
        for (let n = 0; n < 6; n++) deck.render(time + n / 30, signal.sample(time));
        target.getContext('2d').drawImage(deck.canvas, 0, 0, target.width, target.height);
      } finally {
        deck.dispose();
      }
    },
    takeVariant(controls) {
      selectScene(sceneById(state.scene), controls, state.fade);
      stopSequence();
    },
    addVariantCue(controls) {
      if (state.cues.length >= 256) throw new Error('The cue list holds up to 256 entries.');
      state.cues.push({ scene: state.scene, seconds: 20, controls: { ...controls } });
      renderCues();
      changed();
    },
  });
  audioControls = mountAudioControls({
    signal,
    settings,
    notify,
    row: $('audio-device-row'),
    select: $('audio-device'),
    onChange: () => {
      syncInput();
      dirty = true;
    },
  });
  settingsPage = mountSettingsPage($('settings-page'), {
    settings,
    local,
    notify,
    download,
    exportShow: () => exportShow({ media: 'always' }),
    clearRecovery() {
      autosave.discardRecovery();
      syncRecovery();
    },
  });
  mountConnections();
  mountTimeline();
  armPersistence();
  if (!location.hash.slice(1)) {
    // A reloaded tab returns to its own page. A new tab only reopens the last page
    // when no other studio tab is open, so two tabs never land in the same draft.
    let own = null;
    try {
      own = sessionStorage.getItem(PAGE_KEY);
    } catch {}
    const page = settings.get('startup.page');
    const target =
      own || (page === 'remember' ? (presence.others() ? 'stage' : settings.get('startup.lastPage')) : page);
    if (target && target !== 'stage') history.replaceState(null, '', '#' + target);
  }
  presence.start();
  if (settings.get('startup.paused')) state.playing = false;
  if (settings.get('startup.blackout')) state.blackout = true;
  mountIcons();
  initParams();
  syncPlay();
  syncName();
  syncInput();
  $('fade').value = state.fade;
  selectScene(PRESETS[0], DEFAULTS, 0);
  // Leave the last saved copy intact until parsing and initializing it finishes.
  clearTimeout(saveTimer);
  refreshFamilies();
  renderGallery();
  renderCues();
  navigate();
  if (stored) {
    try {
      await restore(stored, ++showRevision);
    } catch (e) {
      // Keep the unreadable record: it is only replaced once there are real edits
      // here, and then it moves to the recovery slot instead of being lost.
      autosave.reject();
      notify(
        'Saved show could not be opened. ' +
          e.message +
          ' It is still stored, and is kept as the previous show if you start editing here.',
      );
    }
  }
  clearTimeout(saveTimer);
  autosave.settle(JSON.stringify(showObject()));
  syncRecovery();
  bind();
  resumeAfterCrash();
  // Keep clips used by this tab's unsaved show, then sweep clips that nothing
  // has referenced for the grace period.
  addClipReferences(() => (projection ? showObject() : null));
  scheduleClipGarbageCollection();
  frameClock.start();
  if (rigImport === 'applied') notify('Rig file applied.');
  else if (rigImport === 'failed') notify('Could not apply the rig file. Check browser storage and try importing again.');
  else if (rigImport === 'partial') notify('Rig import failed and some previous settings could not be restored. Check the rig before going live.');
  // Tests and automation wait for this instead of guessing from the DOM.
  document.documentElement.dataset.studio = 'ready';
}
// Remote control (OSC, REST, phone), DMX lights and projectors, all through launch.py.
function remoteScenes() {
  const all = catalog();
  let list = marks.active ? marks.playlist(marks.active).map(sceneById).filter(Boolean) : [];
  if (!list.length) list = all.filter((p) => (marks.get(p.id).rating || 0) >= 3);
  if (!list.length) list = state.cues.map((c) => sceneById(c.scene)).filter(Boolean);
  const seen = new Set();
  return list
    .filter((p) => !seen.has(p.id) && seen.add(p.id))
    .slice(0, 48)
    .map((p) => ({ id: p.id, name: p.name }));
}
function bridgeState() {
  const v = perf.values();
  return {
    show: $('show-name').value,
    scene: sceneById(state.scene)?.name || '',
    sceneId: state.scene,
    cue: $('cue-status').textContent,
    cueIndex,
    cues: state.cues.slice(0, 99).map((c, i) => c.label || sceneById(c.scene)?.name || 'Cue ' + (i + 1)),
    playing: state.playing,
    blackout: state.blackout,
    frozen: local.frozen,
    bpm: Math.round(v['tempo.bpm'] * 10) / 10,
    autopilot: v['tempo.autopilot'],
    strobe: perf.strobing(),
    dimmer: Math.round(v['look.dimmer'] * 1000) / 1000,
    speed: v['playback.speed'],
    crossfader: Math.round(perf.crossfader() * 1000) / 1000,
    macros: perf.macros(),
    scenes: remoteScenes(),
    actions: KEY_ACTIONS.map(([id, label]) => ({ id, label })),
  };
}
function mountConnections() {
  const host = $('settings-page');
  const api = {
    actions: KEY_ACTIONS.map(([id]) => id),
    run: (id) => local.run(id),
    takeCue(index) {
      if (!Number.isInteger(index) || index < 0 || index >= state.cues.length) return false;
      if (!state.playing) togglePlay();
      takeCue(index);
      return true;
    },
    takeScene(id) {
      const scene = sceneById(id);
      if (!scene) return false;
      if (!state.playing) togglePlay();
      selectScene(scene, DEFAULTS, state.fade);
      stopSequence();
      return true;
    },
    setMacro: (i, value) => perf.setMacro(i, value),
    targets: PERF_TARGET,
    applyTarget: (t, value) => perf.applyTarget(t, value),
    showText: (text) => masterFx.setText(text),
    setTempo(bpm) {
      settings.set('tempo.bpm', bpm);
      if (settings.get('tempo.detect')) settings.set('tempo.detect', false);
    },
    beat: markBeat,
  };
  bridge = createBridge({
    settings,
    program: preview,
    notify,
    getState: bridgeState,
    onCommand: (cmd) => routeCommand(cmd, api),
    onTempo: receiveExternalTempo,
  });
  settings.subscribe(sendTempoToLink);
  videoShare = createVideoShare({ settings, bridge, program: preview });
  const status = addSettingsPanel(host, {
    id: 'bridge-status',
    title: 'Connection status',
    description: 'What the control bridge is doing right now, and the address for your phone.',
    before: 'connections',
  });
  mountBridgeStatus(status.content, { bridge, settings, notify });
  const lightsPanel = addSettingsPanel(host, {
    id: 'fixtures',
    title: 'Light fixtures',
    description:
      'Each light takes the average colour of its square on the picture. A strip takes evenly spaced pixels between its two ends. Universe numbers are sent as entered (Art-Net usually starts at 0, sACN at 1).',
    before: 'lights',
  });
  lights = mountLights(lightsPanel.content, { settings, bridge, program: preview, notify });
  const pj = addSettingsPanel(host, {
    id: 'projectors',
    title: 'Projectors (PJ-Link)',
    description:
      'Turn network projectors on and off and close their shutters from here. Passwords are kept on this computer and are included when you export a rig file.',
    before: 'fixtures',
  });
  mountProjectors(pj.content, { bridge, notify });
  body = createBodyControl({
    settings,
    targets: PERF_TARGET,
    setMacro: api.setMacro,
    applyTarget: api.applyTarget,
    run: (id) => local.run(id),
    notify,
  });
  const bodyPanel = addSettingsPanel(host, {
    id: 'body-status',
    title: 'Body tracking',
    description: 'What the camera sees right now. The bars move as you raise your hands, spread your arms, step sideways and move.',
    before: 'body',
  });
  body.mount(bodyPanel.content);
}
start().catch((e) => {
  document.documentElement.dataset.studio = 'failed';
  notify('Studio startup failed. ' + e.message);
});
