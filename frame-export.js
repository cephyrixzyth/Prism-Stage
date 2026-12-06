import { frameSize } from './artwork.js';
import { renderMusicVideo, decodeSong, musicVideoSupported } from './music-video.js';
import { SETTINGS_KEY } from './settings.js';
// Store PNGs directly; PNG already contains compressed image data.
const crcTable = Uint32Array.from({ length: 256 }, (_, k) => {
  let c = k;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function record(length) {
  const data = new Uint8Array(length);
  const view = new DataView(data.buffer);
  return { data, u16: (i, n) => view.setUint16(i, n, true), u32: (i, n) => view.setUint32(i, n, true) };
}
export class PngArchive {
  files = [];
  central = [];
  size = 0;
  async add(name, blob) {
    if (this.size + blob.size > 256 * 1024 * 1024)
      throw new Error('Sequence exceeded 256 MiB. Shorten the range or reduce resolution.');
    const bytes = new Uint8Array(await blob.arrayBuffer()),
      file = new TextEncoder().encode(name);
    let crc = 0xffffffff;
    for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
    crc = (crc ^ 0xffffffff) >>> 0;
    const head = record(30),
      central = record(46);
    head.u32(0, 0x04034b50);
    head.u16(4, 20);
    head.u16(12, 33);
    head.u32(14, crc);
    head.u32(18, bytes.length);
    head.u32(22, bytes.length);
    head.u16(26, file.length);
    central.u32(0, 0x02014b50);
    central.u16(4, 20);
    central.u16(6, 20);
    central.u16(14, 33);
    central.u32(16, crc);
    central.u32(20, bytes.length);
    central.u32(24, bytes.length);
    central.u16(28, file.length);
    central.u32(42, this.size);
    this.files.push(head.data, file, blob);
    this.central.push(central.data, file);
    this.size += 30 + file.length + bytes.length;
  }
  finish() {
    const end = record(22),
      count = this.central.length / 2;
    end.u32(0, 0x06054b50);
    end.u16(8, count);
    end.u16(10, count);
    end.u32(
      12,
      this.central.reduce((sum, v) => sum + v.length, 0),
    );
    end.u32(16, this.size);
    return new Blob([...this.files, ...this.central, end.data], { type: 'application/zip' });
  }
}
const noAudio = {
  bass: 0,
  mid: 0,
  treble: 0,
  level: 0,
  waveform: new Uint8Array(1024).fill(128),
  spectrum: new Uint8Array(512),
  sampleRate: 44100,
};
export async function renderSequence({
  prepare,
  makePlayer,
  model,
  width,
  fps,
  from,
  to,
  ratio = 16 / 9,
  name,
  progress,
  cancelled,
  signal,
}) {
  const count = Math.max(1, Math.ceil((to - from) * fps - 1e-9));
  if (count > 3600) throw new Error('A single render job can contain up to 3,600 frames.');
  if (
    !Number.isInteger(fps) ||
    fps <= 0 ||
    fps > 60 ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    from < 0 ||
    to <= from ||
    to > model.duration ||
    ![320, 640, 1280, 1920, 3840].includes(width)
  )
    throw new Error('Check the render interval, resolution and frame rate.');
  const descriptor = await prepare(model),
    c = document.createElement('canvas');
  [c.width, c.height] = frameSize(width, ratio);
  const player = makePlayer(c, descriptor, { offline: true }),
    zip = new PngArchive();
  const showControls = { intensity: 0.65, scale: 0.5, motion: 0.4, hue: 0 };
  try {
    // Evolve every simulation from the beginning. A trimmed clip must include its history.
    let warm = 0;
    for (let t = 0; t < from - 1e-8; t = ++warm / fps) {
      if (cancelled()) throw new Error('Cancelled');
      await player.renderOfflineAt(t, showControls, noAudio, { signal });
      if (warm % 5 === 0) {
        progress(0, count, 'Preparing simulation');
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    for (let i = 0; i < count; i++) {
      if (cancelled()) throw new Error('Cancelled');
      await player.renderOfflineAt(from + i / fps, showControls, noAudio, { signal });
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG encoder unavailable.');
      await zip.add(name + '-' + String(i + 1).padStart(5, '0') + '.png', blob);
      progress(i + 1, count, 'Rendering');
      await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelled()) throw new Error('Cancelled');
    return zip.finish();
  } finally {
    player.dispose();
    c.width = 1;
  }
}
// The live analysis settings, so the render reacts like the stage does.
function analysisOptions() {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return {
      fftSize: Number(v['audio.fftSize']) || 1024,
      smoothing: v['audio.analyserSmoothing'] ?? 0.68,
      edges: [v['audio.lowCut'] || 250, v['audio.highCut'] || 2500, v['audio.topCut'] || 12000],
      hitSensitivity: v['audio.hitSensitivity'] || 1.5,
    };
  } catch {
    return {};
  }
}
export function mountRenderQueue(host, { getDraft, prepare, makePlayer }) {
  host.innerHTML = `<details class="panel ws-export"><summary>Animation render queue</summary><p>Queue a snapshot of the composition as a PNG sequence. Offline renders use the authored animation with silent audio input.</p><div class="ws-fields">
 <label>Long edge (px)<select data-e="width"><option>320</option><option>640</option><option selected>1280</option><option>1920</option><option>3840</option></select></label>
 <label>Frames / second<select data-e="fps"><option>12</option><option selected>24</option><option>30</option><option>60</option></select></label>
 <label>From (s)<input type="number" data-e="from" min="0" step=".01" value="0"></label><label>To (s)<input type="number" data-e="to" min=".01" step=".01" placeholder="End"></label>
 </div><div class="ws-buttons"><button type="button" class="secondary" data-e="queue">Queue PNG sequence</button><span data-e="message" role="status"></span></div>
 <div class="ws-music"><p><b>Music video.</b> Choose a song to render the composition reacting to it, frame by frame, with the sound in one WebM file. From and To count seconds into the song; leave To empty for the whole song.</p>
 <div class="ws-buttons"><label class="secondary ws-file">Choose song…<input type="file" accept="audio/*" data-e="song" hidden></label><span data-e="song-name"></span><button type="button" class="secondary" data-e="music">Queue music video</button></div></div>
 <ul data-e="jobs"></ul></details>`;
  const q = (k) => host.querySelector('[data-e="' + k + '"]');
  let working = false,
    closed = false;
  const jobs = [];
  async function run() {
    if (working || closed) return;
    working = true;
    try {
      while (!closed) {
        const job = jobs.find((j) => j.queued && !j.cancel);
        if (!job) break;
        job.queued = false;
        try {
          const progress = (n, total, p) => (job.info.textContent = p + ' ' + n + ' / ' + total);
          const cancelled = () => closed || job.cancel;
          const signal = job.abort.signal;
          const blob =
            job.kind === 'music'
              ? await renderMusicVideo({ ...job, prepare, makePlayer, analysis: analysisOptions(), progress, cancelled, signal })
              : await renderSequence({ ...job, prepare, makePlayer, progress, cancelled, signal });
          if (closed) break;
          job.url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = job.url;
          link.download = job.name + (job.kind === 'music' ? '.webm' : '.zip');
          link.className = 'secondary';
          link.textContent = job.kind === 'music' ? 'Download video' : 'Download ZIP';
          job.row.append(link);
          job.info.textContent = 'Ready';
        } catch (e) {
          job.info.textContent = e.message;
        }
        job.done = true;
        job.cancelButton.textContent = 'Remove';
      }
    } finally {
      working = false;
    }
  }
  let song = null,
    songName = '';
  q('song').onchange = async () => {
    const file = q('song').files[0];
    q('song').value = '';
    if (!file) return;
    q('song-name').textContent = 'Reading ' + file.name + '…';
    try {
      song = await decodeSong(file);
      songName = file.name.replace(/\.[^.]+$/, '');
      const m = Math.floor(song.duration / 60),
        sec = Math.round(song.duration % 60);
      q('song-name').textContent = file.name + ' · ' + m + ':' + String(sec).padStart(2, '0');
    } catch (e) {
      song = null;
      q('song-name').textContent = e.message;
    }
  };
  if (!musicVideoSupported()) {
    q('music').disabled = true;
    q('music').title = 'Needs a browser with WebCodecs video and audio encoding, such as Chrome or Edge.';
  }
  q('queue').onclick = () => addJob('png');
  q('music').onclick = () => addJob('music');
  function addJob(kind) {
    try {
      if (jobs.length >= 8) throw new Error('Remove a finished job before adding another.');
      if (kind === 'music' && !song) throw new Error('Choose a song for the music video first.');
      const { name, model, ratio } = getDraft(),
        limit = kind === 'music' ? song.duration : model.duration,
        from = q('from').valueAsNumber,
        to = q('to').value === '' ? limit : q('to').valueAsNumber;
      if (
        !Number.isFinite(from) ||
        !Number.isFinite(to) ||
        from < 0 ||
        to <= from ||
        to > limit + 1e-6
      )
        throw new Error(kind === 'music' ? 'Choose a range inside the song.' : 'Choose a range inside the composition.');
      const job = {
        kind,
        song: kind === 'music' ? song : null,
        name: (name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'Artwork') + (kind === 'music' && songName ? ' - ' + songName.replace(/[^\p{L}\p{N} _-]/gu, '') : ''),
        model: structuredClone(model),
        ratio,
        width: +q('width').value,
        fps: +q('fps').value,
        from,
        to,
        queued: true,
        cancel: false,
        abort: new AbortController(),
      };
      job.row = document.createElement('li');
      job.info = document.createElement('span');
      job.info.textContent = 'Queued';
      job.cancelButton = document.createElement('button');
      job.cancelButton.className = 'secondary';
      job.cancelButton.textContent = 'Cancel';
      job.cancelButton.onclick = () => {
        if (job.done || job.queued) {
          if (job.url) URL.revokeObjectURL(job.url);
          jobs.splice(jobs.indexOf(job), 1);
          job.row.remove();
        } else {
          job.cancel = true;
          job.info.textContent = 'Cancelling…';
          job.abort.abort(new Error('Cancelled'));
        }
      };
      job.row.append(
        job.name + ' · ' + job.width + ' px · ' + job.fps + ' fps' + (kind === 'music' ? ' · WebM with sound' : ''),
        job.info,
        job.cancelButton,
      );
      q('jobs').append(job.row);
      jobs.push(job);
      q('message').textContent = '';
      run();
    } catch (e) {
      q('message').textContent = e.message;
    }
  }
  return {
    dispose() {
      closed = true;
      for (const job of jobs) {
        job.cancel = true;
        job.abort.abort(new Error('Cancelled'));
        if (job.url) URL.revokeObjectURL(job.url);
      }
    },
  };
}
