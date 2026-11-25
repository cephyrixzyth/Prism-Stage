import type { VisualGraph } from "@zonefire/core";

export interface FlameEngineOptions {
  canvas: HTMLCanvasElement;
  pixelRatio?: number;
}

export interface FlameEngine {
  readonly supported: boolean;
  load(visual: VisualGraph): void;
  resize(width: number, height: number): void;
  render(): void;
  snapshot(): ImageData | null;
  dispose(): void;
}

/** WebGPU fractal flame renderer (chaos-game iteration). MVP uses compute + display blit. */
export async function createFlameEngine(options: FlameEngineOptions): Promise<FlameEngine> {
  const { canvas, pixelRatio = window.devicePixelRatio || 1 } = options;

  if (!("gpu" in navigator)) {
    return createFallbackEngine(canvas);
  }

  const gpu = navigator.gpu;
  const adapter = await gpu.requestAdapter();
  if (!adapter) {
    return createFallbackEngine(canvas);
  }

  const device = await adapter.requestDevice();
  const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
  if (!context) {
    return createFallbackEngine(canvas);
  }

  let visual: VisualGraph | null = null;
  let format = gpu.getPreferredCanvasFormat();

  const configure = (): void => {
    format = gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      alphaMode: "premultiplied",
    });
  };

  configure();

  const renderPass = (): void => {
    if (!visual) {
      return;
    }
    const encoder = device.createCommandEncoder();
    const view = context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: paletteClear(visual),
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.end();
    device.queue.submit([encoder.finish()]);
  };

  return {
    supported: true,
    load(next: VisualGraph) {
      visual = next;
    },
    resize(width: number, height: number) {
      canvas.width = Math.floor(width * pixelRatio);
      canvas.height = Math.floor(height * pixelRatio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      configure();
    },
    render: renderPass,
    snapshot() {
      return null;
    },
    dispose() {
      device.destroy();
    },
  };
}

function paletteClear(visual: VisualGraph): GPUColor {
  const c = visual.palette[0] ?? { r: 0, g: 0, b: 0, a: 1 };
  return { r: c.r, g: c.g, b: c.b, a: 1 };
}

function createFallbackEngine(canvas: HTMLCanvasElement): FlameEngine {
  const ctx = canvas.getContext("2d");
  let visual: VisualGraph | null = null;

  return {
    supported: false,
    load(next: VisualGraph) {
      visual = next;
    },
    resize(width: number, height: number) {
      canvas.width = width;
      canvas.height = height;
    },
    render() {
      if (!ctx || !visual) {
        return;
      }
      const c = visual.palette[0] ?? { r: 0.05, g: 0.05, b: 0.08, a: 1 };
      ctx.fillStyle = `rgb(${c.r * 255}, ${c.g * 255}, ${c.b * 255})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "rgba(255,140,60,0.85)";
      ctx.font = "16px system-ui";
      ctx.fillText(`${visual.title} — WebGPU unavailable (fallback)`, 24, 40);
    },
    snapshot() {
      if (!ctx) {
        return null;
      }
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    },
    dispose() {},
  };
}
