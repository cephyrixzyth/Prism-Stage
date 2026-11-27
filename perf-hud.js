// Performance HUD over the program monitor, quality presets, render scale,
// adaptive resolution and a battery saver for laptops.

export const QUALITY = {
  low: { 'quality.renderScale': 0.5, 'playback.fpsCap': '30' },
  medium: { 'quality.renderScale': 0.75, 'playback.fpsCap': '30' },
  high: { 'quality.renderScale': 1, 'playback.fpsCap': '0' },
  show: { 'quality.renderScale': 1, 'playback.fpsCap': '60' },
};

// Program size for a format after render scale, rounded to even pixels.
export function scaledSize([w, h], scale) {
  const k = Math.min(2, Math.max(0.25, scale || 1));
  const even = (n) => Math.max(2, Math.round((n * k) / 2) * 2);
  return [even(w), even(h)];
}

// Adaptive resolution: given recent frame times, propose the next scale.
export function adaptScale(current, target, avgMs, budgetMs, min = 0.5) {
  if (avgMs > budgetMs * 1.35 && current > min) return Math.max(min, Math.round((current - 0.1) * 100) / 100);
  if (avgMs < budgetMs * 0.6 && current < target) return Math.min(target, Math.round((current + 0.1) * 100) / 100);
  return current;
}

function rendererName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!gl) return 'No WebGL';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return String(name).replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 80);
  } catch {
    return 'Unknown';
  }
}

export function createPerfHud({ settings, host, program, notify }) {
  const hud = document.createElement('div');
  hud.className = 'perf-hud';
  hud.setAttribute('aria-live', 'off');
  const text = document.createElement('pre');
  const graph = document.createElement('canvas');
  graph.width = 180;
  graph.height = 40;
  hud.append(text, graph);
  host.append(hud);
  const g = graph.getContext('2d');
  const work = new Float32Array(180);
  const gaps = new Float32Array(180);
  let at = 0,
    last = 0,
    shownAt = 0,
    adaptAt = 0,
    slow = 0,
    renderer = '',
    effectiveScale = settings.get('quality.renderScale');
  function visible() {
    return settings.get('ui.hud');
  }
  function sync() {
    hud.hidden = !visible();
    if (!hud.hidden && !renderer) renderer = rendererName();
  }
  settings.subscribe((keys) => {
    if (keys.includes('ui.hud')) sync();
    if (keys.includes('quality.preset')) {
      const preset = QUALITY[settings.get('quality.preset')];
      if (preset) for (const [k, v] of Object.entries(preset)) settings.set(k, v);
    }
    if (keys.includes('quality.renderScale')) effectiveScale = settings.get('quality.renderScale');
    if (keys.includes('quality.batterySaver')) battery();
  });
  // Battery saver: cap to 30 fps while unplugged, restore when charging.
  let batteryRef = null,
    savedCap = null;
  async function battery() {
    try {
      batteryRef ||= await navigator.getBattery?.();
    } catch {
      batteryRef = null;
    }
    if (!batteryRef) return;
    const apply = () => {
      const saving = settings.get('quality.batterySaver') && !batteryRef.charging;
      if (saving && savedCap === null) {
        savedCap = settings.get('playback.fpsCap');
        settings.set('playback.fpsCap', '30');
        notify('Battery saver: running at 30 fps while unplugged.');
      } else if (!saving && savedCap !== null) {
        settings.set('playback.fpsCap', savedCap);
        savedCap = null;
      }
    };
    batteryRef.onchargingchange = apply;
    apply();
  }
  battery();
  sync();
  return {
    // Called once per animation frame with the time spent rendering it.
    frame(stamp, workMs) {
      const gap = last ? stamp - last : 0;
      last = stamp;
      work[at] = workMs;
      gaps[at] = gap;
      at = (at + 1) % work.length;
      // Adaptive resolution looks at the last second of work, every 3 s.
      if (settings.get('quality.adaptive') && stamp - adaptAt > 3000) {
        adaptAt = stamp;
        let sum = 0;
        for (let i = 1; i <= 60; i++) sum += work[(at - i + work.length) % work.length];
        const cap = Number(settings.get('playback.fpsCap')) || 60;
        const next = adaptScale(effectiveScale, settings.get('quality.renderScale'), sum / 60, 1000 / cap);
        if (next !== effectiveScale) {
          slow++;
          effectiveScale = next;
        }
      }
      if (!visible() || stamp - shownAt < 250) return;
      shownAt = stamp;
      let sumW = 0,
        maxW = 0,
        sumG = 0,
        n = 0,
        drops = 0;
      for (let i = 0; i < work.length; i++) {
        if (!gaps[i]) continue;
        n++;
        sumW += work[i];
        maxW = Math.max(maxW, work[i]);
        sumG += gaps[i];
        if (gaps[i] > 40) drops++;
      }
      const fps = n && sumG ? (1000 * n) / sumG : 0;
      const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB' : '—';
      text.textContent =
        fps.toFixed(0).padStart(3) + ' fps   work ' + (sumW / Math.max(1, n)).toFixed(1) + ' ms (max ' + maxW.toFixed(0) + ')\n' +
        'program ' + program.width + '×' + program.height + '   scale ' + Math.round(effectiveScale * 100) + '%' +
        (settings.get('quality.adaptive') ? ' auto' : '') + '\n' +
        'slow frames ' + drops + '/' + n + '   heap ' + mem + '\n' + renderer;
      g.clearRect(0, 0, graph.width, graph.height);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(0, graph.height - (16.7 / 50) * graph.height, graph.width, 1);
      for (let i = 0; i < work.length; i++) {
        const v = work[(at + i) % work.length];
        const hgt = Math.min(graph.height, (v / 50) * graph.height);
        g.fillStyle = v > 16.7 ? '#e0574f' : '#8fd18f';
        g.fillRect(i, graph.height - hgt, 1, hgt);
      }
    },
    // Render scale for the next deck that is built.
    get scale() {
      return effectiveScale;
    },
    get stepsDown() {
      return slow;
    },
    sync,
  };
}
