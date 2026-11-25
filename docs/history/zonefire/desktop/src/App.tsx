import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyAudioBindings,
  type AudioBinding,
  type VisualGraph,
} from "@zonefire/core";
import { createAudioAnalyzer } from "@zonefire/engine-audio";
import { createFlameEngine, type FlameEngine } from "@zonefire/engine-flame";
import { importJWildfireFlame } from "@zonefire/presets";

const DEMO_FLAME = `<flame name="ZoneFire Demo">
  <transform>
    <variation>spherical</variation>
    <weight>0.8</weight>
    <coefs>0.8 0.1 -0.2 0.1 0.8 0.0</coefs>
  </transform>
  <transform>
    <variation>julian</variation>
    <weight>0.5</weight>
    <coefs>0.5 -0.4 0.0 0.4 0.5 0.0</coefs>
    <power>4</power>
  </transform>
</flame>`;

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<FlameEngine | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const [visual, setVisual] = useState<VisualGraph>(() => importJWildfireFlame(DEMO_FLAME, "ZoneFire Demo").visual);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [webgpu, setWebgpu] = useState<boolean | null>(null);
  const [audioOn, setAudioOn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const visualRef = useRef(visual);
  const zoomRef = useRef(zoom);

  useEffect(() => {
    visualRef.current = visual;
  }, [visual]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let raf = 0;
    let disposed = false;

    const boot = async (): Promise<void> => {
      const engine = await createFlameEngine({ canvas });
      if (disposed) {
        engine.dispose();
        return;
      }
      engineRef.current = engine;
      setWebgpu(engine.supported);
      engine.load(visualRef.current);
      engine.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720);

      const loop = (): void => {
        const analyzer = (canvas as HTMLCanvasElement & { __zfAnalyzer?: ReturnType<typeof createAudioAnalyzer> })
          .__zfAnalyzer;
        let frameVisual = visualRef.current;
        if (analyzer) {
          frameVisual = applyAudioBindings(frameVisual, analyzer.getFrame());
        }
        engine.load({
          ...frameVisual,
          camera: { ...frameVisual.camera, zoom: zoomRef.current },
        });
        engine.render();
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    };

    void boot();

    const onResize = (): void => {
      const el = canvasRef.current;
      const engine = engineRef.current;
      if (!el || !engine) {
        return;
      }
      engine.resize(el.clientWidth, el.clientHeight);
    };

    window.addEventListener("resize", onResize);
    onResize();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.load({ ...visual, camera: { ...visual.camera, zoom } });
  }, [visual, zoom]);

  const onImportFile = useCallback(async (file: File) => {
    const text = await file.text();
    const result = importJWildfireFlame(text, file.name);
    setVisual(result.visual);
    setWarnings(result.warnings.map((w) => w.message));
    setZoom(result.visual.camera.zoom);
  }, []);

  const toggleAudio = useCallback(async () => {
    if (audioOn) {
      await audioContextRef.current?.close();
      audioContextRef.current = null;
      setAudioOn(false);
      return;
    }

    const context = new AudioContext();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const source = context.createMediaStreamSource(stream);
    const analyzer = createAudioAnalyzer(context);
    analyzer.connectSource(source);
    (canvasRef.current as HTMLCanvasElement & { __zfAnalyzer?: ReturnType<typeof createAudioAnalyzer> }).__zfAnalyzer =
      analyzer;
    audioContextRef.current = context;

    const binding: AudioBinding = {
      id: "bass-zoom",
      signal: "band2",
      targetPath: "camera.zoom",
      gain: 2.5,
      offset: 0.8,
      smoothing: 0.15,
    };
    setVisual((v) => ({ ...v, bindings: [binding] }));
    setAudioOn(true);
  }, [audioOn]);

  const exportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const link = document.createElement("a");
    link.download = `${visual.title.replace(/\s+/g, "-").toLowerCase()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }, [visual.title]);

  return (
    <div className="shell">
      <aside className="panel">
        <header>
          <h1>ZoneFire</h1>
          <p className="tag">Phase 1 — flames + audio</p>
        </header>

        <section>
          <label className="field">
            <span>Import .flame</span>
            <input
              type="file"
              accept=".flame,.xml,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void onImportFile(file);
                }
              }}
            />
          </label>
        </section>

        <section>
          <label className="field">
            <span>Camera zoom</span>
            <input
              type="range"
              min={0.2}
              max={4}
              step={0.01}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
          </label>
        </section>

        <section className="actions">
          <button type="button" onClick={() => void toggleAudio()}>
            {audioOn ? "Stop mic reactive" : "Start mic reactive"}
          </button>
          <button type="button" onClick={exportPng}>
            Export PNG
          </button>
        </section>

        <section className="meta">
          <p>
            Engine: <strong>{webgpu === null ? "…" : webgpu ? "WebGPU" : "Fallback 2D"}</strong>
          </p>
          <p>Transforms: {visual.transforms.length}</p>
          {warnings.length > 0 && (
            <ul className="warnings">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </section>
      </aside>

      <main className="stage">
        <canvas ref={canvasRef} />
      </main>
    </div>
  );
}
