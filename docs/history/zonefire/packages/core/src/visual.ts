/** Stable IDs for render backends */
export type EngineId =
  | "flame-webgpu"
  | "flame-jwildfire-sidecar"
  | "shader-milkdrop"
  | "ifs-chaotica";

export type ManipulationMode = "simple" | "graph" | "canvas" | "performance" | "agent";

export interface Vec2 {
  x: number;
  y: number;
}

export interface ColorRGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Audio analysis snapshot consumed by binding evaluators */
export interface AudioBusFrame {
  timestampMs: number;
  rms: number;
  bands: number[];
  beat: number;
  onset: number;
}

export type AudioSignal =
  | "rms"
  | "beat"
  | "onset"
  | `band${number}`;

export interface AudioBinding {
  id: string;
  signal: AudioSignal;
  targetPath: string;
  gain: number;
  offset: number;
  smoothing: number;
}

export interface TransformNode {
  id: string;
  variation: string;
  params: Record<string, number>;
  weight: number;
  color: number;
  opacity: number;
  /** Affine matrix coefficients (Flam3-style) */
  coefs: [number, number, number, number, number, number];
}

export interface VisualGraph {
  id: string;
  engine: EngineId;
  title: string;
  tags: string[];
  sourceFormat?: "native" | "jwildfire" | "milkdrop" | "chaotica";
  transforms: TransformNode[];
  finalCoefs: [number, number, number, number, number, number];
  palette: ColorRGBA[];
  camera: {
    center: Vec2;
    zoom: number;
    rotate: number;
  };
  bindings: AudioBinding[];
  metadata: Record<string, string>;
}

export interface ImportWarning {
  code: string;
  message: string;
  path?: string;
}

export interface ImportResult {
  visual: VisualGraph;
  warnings: ImportWarning[];
}

export function createEmptyVisual(title = "Untitled"): VisualGraph {
  return {
    id: crypto.randomUUID(),
    engine: "flame-webgpu",
    title,
    tags: [],
    sourceFormat: "native",
    transforms: [],
    finalCoefs: [1, 0, 0, 0, 1, 0],
    palette: [
      { r: 0.1, g: 0.05, b: 0.2, a: 1 },
      { r: 0.9, g: 0.4, b: 0.1, a: 1 },
      { r: 0.2, g: 0.7, b: 0.9, a: 1 },
    ],
    camera: { center: { x: 0, y: 0 }, zoom: 1, rotate: 0 },
    bindings: [],
    metadata: {},
  };
}

export function applyAudioBindings(
  visual: VisualGraph,
  frame: AudioBusFrame,
): VisualGraph {
  if (visual.bindings.length === 0) {
    return visual;
  }

  const next = structuredClone(visual);

  for (const binding of next.bindings) {
    const raw = resolveSignal(frame, binding.signal);
    const value = raw * binding.gain + binding.offset;
    setPathNumber(next, binding.targetPath, value, binding.smoothing);
  }

  return next;
}

function resolveSignal(frame: AudioBusFrame, signal: AudioSignal): number {
  if (signal === "rms") {
    return frame.rms;
  }
  if (signal === "beat") {
    return frame.beat;
  }
  if (signal === "onset") {
    return frame.onset;
  }
  if (signal.startsWith("band")) {
    const index = Number(signal.slice(4));
    return frame.bands[index] ?? 0;
  }
  return 0;
}

function setPathNumber(
  visual: VisualGraph,
  path: string,
  value: number,
  smoothing: number,
): void {
  const parts = path.split(".");
  if (parts[0] === "camera" && parts[1] === "zoom") {
    const current = visual.camera.zoom;
    visual.camera.zoom = lerp(current, value, smoothing);
    return;
  }

  if (parts[0] === "transforms" && parts.length >= 3) {
    const index = Number(parts[1]);
    const key = parts[2];
    const node = visual.transforms[index];
    if (!node) {
      return;
    }
    if (key in node.params) {
      const current = node.params[key];
      node.params[key] = lerp(current, value, smoothing);
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return a + (b - a) * clamped;
}
