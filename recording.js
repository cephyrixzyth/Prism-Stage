export function createRecording({ getCanvas, input, download, name, notify, getOptions = () => ({}) }) {
  const button = document.getElementById('record-program'),
    withAudio = document.getElementById('record-audio');
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('2d', { alpha: false });
  let recorder = null,
    tracks = [],
    release = null,
    chunks = [],
    count = 0,
    closed = false,
    title = '',
    lastUrl = '';
  const saved = document.createElement('a');
  saved.className = 'secondary';
  saved.hidden = true;
  saved.textContent = 'Download last recording';
  button.after(saved);
  function releaseTracks() {
    for (const t of tracks) t.stop();
    tracks = [];
    try {
      release?.();
    } catch {
      /* Closing the audio context may already have removed its connection. */
    }
    release = null;
    button.disabled = false;
    button.textContent = 'Record program';
    button.setAttribute('aria-pressed', 'false');
    withAudio.disabled = false;
  }
  function draw() {
    const frame = getCanvas();
    if (!frame.width) return;
    const k = Math.min(canvas.width / frame.width, canvas.height / frame.height);
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      frame,
      (canvas.width - frame.width * k) / 2,
      (canvas.height - frame.height * k) / 2,
      frame.width * k,
      frame.height * k,
    );
  }
  const supported = typeof MediaRecorder !== 'undefined' && typeof canvas.captureStream === 'function';
  if (!supported) {
    button.disabled = true;
    button.title = 'Video recording is unavailable in this browser.';
  }
  button.onclick = () => {
    if (recorder) {
      if (recorder.state !== 'inactive') {
        button.disabled = true;
        button.textContent = 'Saving recording…';
        recorder.stop();
      }
      return;
    }
    try {
      const frame = getCanvas();
      canvas.width = frame.width;
      canvas.height = frame.height;
      draw();
      title = name();
      const { fps = 30, bitrate = 0 } = getOptions();
      const stream = canvas.captureStream(fps);
      tracks = stream.getTracks();
      if (withAudio.checked) {
        const audio = input.recordTrack();
        release = audio.release;
        stream.addTrack(audio.track);
      }
      const type = [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm',
        'video/mp4',
      ].find((t) => MediaRecorder.isTypeSupported(t));
      const options = {};
      if (type) options.mimeType = type;
      if (bitrate > 0) options.videoBitsPerSecond = bitrate;
      recorder = new MediaRecorder(stream, options);
      chunks = [];
      count = 0;
      recorder.ondataavailable = (e) => {
        if (e.data.size) {
          chunks.push(e.data);
          count += e.data.size;
        }
        if (count >= 512 * 1024 * 1024 && recorder?.state === 'recording') {
          recorder.stop();
          notify('Saving the capture at the 512 MiB recording limit.');
        }
      };
      recorder.onerror = (e) => notify(e.error?.message || 'The recorder reported an error.');
      recorder.onstop = () => {
        const mime = recorder.mimeType || type || 'video/webm';
        recorder = null;
        releaseTracks();
        if (!closed && chunks.length) {
          const blob = new Blob(chunks, { type: mime }),
            filename = title + ' - program.' + (mime.includes('mp4') ? 'mp4' : 'webm');
          if (lastUrl) URL.revokeObjectURL(lastUrl);
          lastUrl = URL.createObjectURL(blob);
          saved.href = lastUrl;
          saved.download = filename;
          saved.hidden = false;
          download(blob, filename);
        } else if (!closed) {
          notify(
            'The encoder returned an empty capture. Start another recording and check that the program clock is moving.',
          );
        }
        chunks = [];
      };
      recorder.start(500);
      button.textContent = 'Stop and save';
      button.setAttribute('aria-pressed', 'true');
      withAudio.disabled = true;
    } catch (e) {
      recorder = null;
      releaseTracks();
      notify(e.message);
    }
  };
  return {
    render() {
      if (recorder?.state === 'recording') draw();
    },
    dispose() {
      closed = true;
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      if (recorder?.state === 'recording') recorder.stop();
      else releaseTracks();
    },
  };
}
