// Drives the studio's render loop. While the studio is visible it follows the
// display (requestAnimationFrame). When the browser hides it (minimized, behind
// another window, or covered by a full-screen projector window on the same
// display), animation frames stop, so a worker timer takes over: projector
// windows, recording and network outputs keep receiving frames.
const WORKER = `let timer=0;onmessage=(e)=>{clearInterval(timer);if(e.data>0)timer=setInterval(()=>postMessage(0),1000/e.data)}`;

export function createFrameClock(tick, { hiddenFps = 60, doc = globalThis.document, enabled = () => true } = {}) {
  let running = false,
    raf = 0,
    worker = null,
    url = '',
    hiddenTicks = 0;
  function onFrame(stamp) {
    raf = 0;
    if (!running) return;
    tick(stamp);
    schedule();
  }
  function schedule() {
    if (running && !raf && !doc.hidden) raf = requestAnimationFrame(onFrame);
  }
  function startWorker() {
    try {
      if (!worker) {
        url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = () => {
          if (!running || !doc.hidden || !enabled()) return;
          hiddenTicks++;
          tick(performance.now());
        };
      }
      worker.postMessage(hiddenFps);
    } catch {
      /* Without workers the loop simply pauses while hidden, as before. */
    }
  }
  function stopWorker() {
    worker?.postMessage(0);
  }
  function sync() {
    if (!running) return;
    if (doc.hidden && enabled()) startWorker();
    else if (doc.hidden) stopWorker();
    else {
      stopWorker();
      schedule();
    }
  }
  doc.addEventListener('visibilitychange', sync);
  return {
    start() {
      running = true;
      sync();
      schedule();
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      raf = 0;
      stopWorker();
    },
    /** Frames delivered by the worker while hidden (for diagnostics and tests). */
    get hiddenTicks() {
      return hiddenTicks;
    },
    dispose() {
      this.stop();
      doc.removeEventListener('visibilitychange', sync);
      worker?.terminate();
      worker = null;
      if (url) URL.revokeObjectURL(url);
    },
  };
}
