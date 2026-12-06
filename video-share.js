// Video sharing: sends the program picture to launch.py, which hands it to NDI,
// Spout or Syphon (video_out.py). One frame is in flight at a time, so a slow
// computer drops frames instead of building a queue.
//
// Reading back pixels and posting several megabytes a frame is slow, so in
// browsers that can, the studio only takes a scaled snapshot (createImageBitmap)
// and a worker reads the pixels and posts them. Otherwise it falls back to
// doing it all here.

// Worker: draws the snapshot, reads its pixels and posts them to the launcher.
const WORKER = `let c=null,g=null;
onmessage=async(e)=>{const{bitmap,width,height,fps,url}=e.data;let ok=false,error='';
try{if(!c){c=new OffscreenCanvas(width,height);g=c.getContext('2d',{willReadFrequently:true,alpha:false});}
if(c.width!==width||c.height!==height){c.width=width;c.height=height;}
g.drawImage(bitmap,0,0,width,height);bitmap.close();
const px=g.getImageData(0,0,width,height).data;
const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Prism-Bridge':'1','X-Frame-Width':String(width),'X-Frame-Height':String(height),'X-Frame-Rate':String(fps)},body:px});
ok=r.ok;if(!ok)error='The launcher refused a frame ('+r.status+').';}catch(x){error=String(x&&x.message||x);}
postMessage({ok,error});};`;

function canUseWorker(fetchImpl) {
  return (
    fetchImpl === globalThis.fetch &&
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    typeof createImageBitmap === 'function' &&
    typeof location !== 'undefined'
  );
}

export const SHARE_KEYS = ['video.ndi', 'video.spout', 'video.syphon'];

export function shareSize(width, height, wanted) {
  const w = Math.max(16, Math.min(Number(wanted) || 1280, 3840)) & ~1;
  const ratio = width > 0 && height > 0 ? height / width : 9 / 16;
  const h = Math.max(16, Math.min(2160, Math.round((w * ratio) / 2) * 2));
  return { width: w, height: h };
}

export function createVideoShare({ settings, bridge, program, fetchImpl = globalThis.fetch }) {
  let canvas = null,
    ctx = null,
    busy = false,
    last = 0,
    sent = 0,
    failed = 0,
    lastError = '',
    worker = null,
    workerUrl = '',
    useWorker = canUseWorker(fetchImpl);
  const enabled = () => bridge.available && bridge.lead === true && SHARE_KEYS.some((k) => settings.get(k));

  function frame(now = performance.now()) {
    if (busy || !program?.width || !enabled()) return false;
    const fps = Number(settings.get('video.fps')) || 30;
    if (now - last < 1000 / fps - 2) return false;
    last = now;
    const { width, height } = shareSize(program.width, program.height, settings.get('video.size'));
    if (useWorker && sendFromWorker(width, height, fps)) return true;
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.drawImage(program, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    busy = true;
    fetchImpl('/api/frame', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Prism-Bridge': '1',
        'X-Frame-Width': String(width),
        'X-Frame-Height': String(height),
        'X-Frame-Rate': String(fps),
      },
      body: pixels,
    })
      .then((r) => {
        if (r.ok) sent++;
        else {
          failed++;
          lastError = 'The launcher refused a frame (' + r.status + ').';
        }
      })
      .catch((e) => {
        failed++;
        lastError = e.message;
      })
      .finally(() => {
        busy = false;
      });
    return true;
  }

  function startWorker() {
    try {
      workerUrl = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
      worker.onmessage = (e) => {
        busy = false;
        if (e.data.ok) sent++;
        else {
          failed++;
          lastError = e.data.error;
        }
      };
      worker.onerror = (e) => {
        // The worker cannot run here (a strict policy, an old browser): fall back.
        e.preventDefault?.();
        stopWorker();
        useWorker = false;
        busy = false;
      };
      return true;
    } catch {
      useWorker = false;
      return false;
    }
  }
  function stopWorker() {
    worker?.terminate();
    worker = null;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = '';
  }
  function sendFromWorker(width, height, fps) {
    if (!worker && !startWorker()) return false;
    busy = true;
    createImageBitmap(program, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' })
      .then((bitmap) => {
        if (!worker || !enabled()) {
          bitmap.close();
          busy = false;
          return;
        }
        worker.postMessage({ bitmap, width, height, fps, url: new URL('/api/frame', location.href).href }, [bitmap]);
      })
      .catch((e) => {
        failed++;
        lastError = e.message;
        busy = false;
      });
    return true;
  }

  return {
    frame,
    stats: () => ({ sent, failed, lastError, active: enabled(), worker: Boolean(worker) }),
    dispose() {
      stopWorker();
      if (canvas) canvas.width = canvas.height = 1;
    },
  };
}
