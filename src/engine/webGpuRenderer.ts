import type { InkStroke, PaperStyle } from '../types.ts';
import { inkWasmEngine } from './inkWasm.ts';

export interface CameraTransform {
  panX: number;
  panY: number;
  zoom: number;
}

export type GraphicsBackend = 'webgpu' | 'canvas2d';

interface CachedStrokeMesh {
  id: string;
  pointCount: number;
  vertices: Float32Array;
  rgba: [number, number, number, number];
}

// Minimal WebGPU type declarations so TypeScript compiles cleanly across browsers
interface GPUAdapterLike {
  requestDevice(): Promise<GPUDeviceLike>;
}
interface GPUDeviceLike {
  createShaderModule(desc: { code: string }): unknown;
  createRenderPipeline(desc: unknown): unknown;
  createBuffer(desc: { size: number; usage: number }): GPUBufferLike;
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): GPUCommandEncoderLike;
  queue: {
    writeBuffer(buffer: GPUBufferLike, offset: number, data: ArrayBufferView): void;
    submit(cmds: unknown[]): void;
  };
  destroy(): void;
}
interface GPUBufferLike {
  destroy(): void;
}
interface GPUCommandEncoderLike {
  beginRenderPass(desc: unknown): GPURenderPassEncoderLike;
  finish(): unknown;
}
interface GPURenderPassEncoderLike {
  setPipeline(p: unknown): void;
  setBindGroup(index: number, bg: unknown): void;
  setVertexBuffer(slot: number, buf: GPUBufferLike): void;
  draw(vertexCount: number): void;
  end(): void;
}
interface GPUCanvasContextLike {
  configure(desc: { device: GPUDeviceLike; format: string; alphaMode: string }): void;
  getCurrentTexture(): { createView(): unknown };
}

const WGSL_INK_SHADER = /* wgsl */ `
struct Uniforms {
  viewport: vec2<f32>,
  pan: vec2<f32>,
  zoom: f32,
  _pad: f32,
  color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: Uniforms;

@vertex
fn vs_main(@location(0) pos: vec2<f32>) -> @builtin(position) vec4<f32> {
  let screen = (pos * u.zoom) + u.pan;
  let ndc_x = (screen.x / u.viewport.x) * 2.0 - 1.0;
  let ndc_y = 1.0 - (screen.y / u.viewport.y) * 2.0;
  return vec4<f32>(ndc_x, ndc_y, 0.0, 1.0);
}

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return vec4<f32>(u.color.rgb * u.color.a, u.color.a);
}
`;

function hexToRgba(hex: string, opacity: number): [number, number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [r, g, b, opacity];
  }
  return [0.07, 0.09, 0.15, opacity];
}

export class InkSurfaceRenderer {
  private canvas: HTMLCanvasElement;
  private backend: GraphicsBackend = 'canvas2d';
  private gpuDevice: GPUDeviceLike | null = null;
  private gpuContext: GPUCanvasContextLike | null = null;
  private gpuPipeline: unknown = null;
  private gpuBindGroupLayout: unknown = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private meshCache = new Map<string, CachedStrokeMesh>();
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  public getBackend(): GraphicsBackend {
    return this.backend;
  }

  public async initialize(): Promise<GraphicsBackend> {
    await inkWasmEngine.ensureReady();

    // Attempt genuine WebGPU initialization first
    const nav = navigator as unknown as {
      gpu?: {
        requestAdapter(): Promise<GPUAdapterLike | null>;
        getPreferredCanvasFormat(): string;
      };
    };

    if (nav.gpu) {
      try {
        const adapter = await nav.gpu.requestAdapter();
        if (adapter && !this.disposed) {
          const device = await adapter.requestDevice();
          const context = this.canvas.getContext('webgpu') as unknown as GPUCanvasContextLike | null;
          if (context && !this.disposed) {
            const format = nav.gpu.getPreferredCanvasFormat();
            context.configure({
              device,
              format,
              alphaMode: 'premultiplied',
            });

            const shaderModule = device.createShaderModule({ code: WGSL_INK_SHADER });
            const pipeline = device.createRenderPipeline({
              layout: 'auto',
              vertex: {
                module: shaderModule,
                entryPoint: 'vs_main',
                buffers: [
                  {
                    arrayStride: 8, // 2 x f32
                    attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
                  },
                ],
              },
              fragment: {
                module: shaderModule,
                entryPoint: 'fs_main',
                targets: [
                  {
                    format,
                    blend: {
                      color: {
                        srcFactor: 'one',
                        dstFactor: 'one-minus-src-alpha',
                        operation: 'add',
                      },
                      alpha: {
                        srcFactor: 'one',
                        dstFactor: 'one-minus-src-alpha',
                        operation: 'add',
                      },
                    },
                  },
                ],
              },
              primitive: {
                topology: 'triangle-strip',
              },
            }) as { getBindGroupLayout(idx: number): unknown };

            this.gpuDevice = device;
            this.gpuContext = context;
            this.gpuPipeline = pipeline;
            this.gpuBindGroupLayout = pipeline.getBindGroupLayout(0);
            this.backend = 'webgpu';
            return 'webgpu';
          }
        }
      } catch (err) {
        console.warn('WebGPU unavailable, using Canvas2D fallback:', err);
      }
    }

    // Hardware-accelerated Canvas2D fallback (works on all iPhone/iPad/Android/PC browsers)
    this.ctx2d = this.canvas.getContext('2d', { alpha: true });
    this.backend = 'canvas2d';
    return 'canvas2d';
  }

  private getOrBuildMesh(stroke: InkStroke, forceRebuild = false): CachedStrokeMesh {
    const cached = this.meshCache.get(stroke.id);
    if (!forceRebuild && cached && cached.pointCount === stroke.points.length) {
      return cached;
    }
    const vertices = inkWasmEngine.tessellateStroke(stroke.points, stroke.size, stroke.tool);
    const mesh: CachedStrokeMesh = {
      id: stroke.id,
      pointCount: stroke.points.length,
      vertices,
      rgba: hexToRgba(stroke.color, stroke.opacity),
    };
    this.meshCache.set(stroke.id, mesh);
    return mesh;
  }

  public pruneCache(activeIds: Set<string>): void {
    for (const key of this.meshCache.keys()) {
      if (!activeIds.has(key)) this.meshCache.delete(key);
    }
  }

  public render(opts: {
    width: number;
    height: number;
    dpr: number;
    camera: CameraTransform;
    paperStyle: PaperStyle;
    darkMode: boolean;
    strokes: InkStroke[];
    activeStroke: InkStroke | null;
    remotePreviews: InkStroke[];
    selectedStrokeIds: Set<string>;
    lassoPath: { x: number; y: number }[] | null;
  }): void {
    if (this.disposed) return;

    const pixelW = Math.max(1, Math.floor(opts.width * opts.dpr));
    const pixelH = Math.max(1, Math.floor(opts.height * opts.dpr));
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }

    const allStrokes: { stroke: InkStroke; live: boolean }[] = opts.strokes.map((s) => ({
      stroke: s,
      live: false,
    }));
    for (const rp of opts.remotePreviews) {
      allStrokes.push({ stroke: rp, live: true });
    }
    if (opts.activeStroke) {
      allStrokes.push({ stroke: opts.activeStroke, live: true });
    }

    if (this.backend === 'webgpu' && this.gpuDevice && this.gpuContext && this.gpuPipeline) {
      this.renderWebGpu(opts.width, opts.height, opts.camera, allStrokes, opts.selectedStrokeIds);
    } else if (this.ctx2d) {
      this.renderCanvas2D(
        opts.width,
        opts.height,
        opts.dpr,
        opts.camera,
        allStrokes,
        opts.selectedStrokeIds,
        opts.lassoPath
      );
    }
  }

  private renderWebGpu(
    cssW: number,
    cssH: number,
    camera: CameraTransform,
    items: { stroke: InkStroke; live: boolean }[],
    selectedStrokeIds: Set<string>
  ): void {
    const device = this.gpuDevice!;
    const context = this.gpuContext!;
    const encoder = device.createCommandEncoder();
    const view = context.getCurrentTexture().createView();

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });

    pass.setPipeline(this.gpuPipeline);

    const GPUBufferUsage_VERTEX = 0x0020;
    const GPUBufferUsage_UNIFORM = 0x0040;
    const GPUBufferUsage_COPY_DST = 0x0008;

    const tempBuffers: GPUBufferLike[] = [];

    for (const { stroke, live } of items) {
      const mesh = this.getOrBuildMesh(stroke, live);
      const vertexCount = mesh.vertices.length / 2;
      if (vertexCount < 3) continue;

      const vBuf = device.createBuffer({
        size: Math.max(16, mesh.vertices.byteLength),
        usage: GPUBufferUsage_VERTEX | GPUBufferUsage_COPY_DST,
      });
      device.queue.writeBuffer(vBuf, 0, mesh.vertices);
      tempBuffers.push(vBuf);

      const isSelected = selectedStrokeIds.has(stroke.id);
      const [r, g, b, a] = isSelected ? [0.42, 0.13, 0.66, 0.9] : mesh.rgba;

      // Uniform layout: vec2 viewport (8), vec2 pan (8), f32 zoom (4), f32 pad (4), pad to 16-byte align (8) -> color vec4 at offset 32 (total 48 bytes)
      const uniformData = new Float32Array(12);
      uniformData[0] = cssW;
      uniformData[1] = cssH;
      uniformData[2] = camera.panX;
      uniformData[3] = camera.panY;
      uniformData[4] = camera.zoom;
      uniformData[5] = 0;
      uniformData[6] = 0;
      uniformData[7] = 0;
      uniformData[8] = r;
      uniformData[9] = g;
      uniformData[10] = b;
      uniformData[11] = a;

      const uBuf = device.createBuffer({
        size: 48,
        usage: GPUBufferUsage_UNIFORM | GPUBufferUsage_COPY_DST,
      });
      device.queue.writeBuffer(uBuf, 0, uniformData);
      tempBuffers.push(uBuf);

      const bindGroup = device.createBindGroup({
        layout: this.gpuBindGroupLayout,
        entries: [{ binding: 0, resource: { buffer: uBuf } }],
      });

      pass.setBindGroup(0, bindGroup);
      pass.setVertexBuffer(0, vBuf);
      pass.draw(vertexCount);
    }

    pass.end();
    device.queue.submit([encoder.finish()]);

    for (const buf of tempBuffers) {
      buf.destroy();
    }
  }

  private renderCanvas2D(
    cssW: number,
    cssH: number,
    dpr: number,
    camera: CameraTransform,
    items: { stroke: InkStroke; live: boolean }[],
    selectedStrokeIds: Set<string>,
    lassoPath: { x: number; y: number }[] | null
  ): void {
    const ctx = this.ctx2d!;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    ctx.translate(camera.panX, camera.panY);
    ctx.scale(camera.zoom, camera.zoom);

    for (const { stroke, live } of items) {
      const mesh = this.getOrBuildMesh(stroke, live);
      const verts = mesh.vertices;
      const vCount = verts.length / 2;
      if (vCount < 4) continue;

      const isSelected = selectedStrokeIds.has(stroke.id);
      ctx.save();
      ctx.globalAlpha = stroke.opacity;
      if (stroke.tool === 'highlighter') {
        ctx.globalCompositeOperation = 'multiply';
      }
      ctx.fillStyle = isSelected ? '#6B21A8' : stroke.color;

      // Render WASM-tessellated triangle strip as a single closed outline polygon
      // Left edge: even vertices (0, 2, 4, ...), Right edge reversed: odd vertices (n-1, n-3, ...)
      ctx.beginPath();
      ctx.moveTo(verts[0], verts[1]);
      for (let i = 2; i < vCount; i += 2) {
        ctx.lineTo(verts[i * 2], verts[i * 2 + 1]);
      }
      for (let i = vCount - 1; i >= 1; i -= 2) {
        ctx.lineTo(verts[i * 2], verts[i * 2 + 1]);
      }
      ctx.closePath();
      ctx.fill();

      // Round endcaps for open freehand/line strokes (skip bounding-box closed shapes)
      if (
        (stroke.tool === 'pen' ||
          stroke.tool === 'fountain' ||
          stroke.tool === 'line' ||
          stroke.tool === 'arrow' ||
          stroke.tool === 'double_arrow') &&
        stroke.points.length >= 1
      ) {
        const startPt = stroke.points[0];
        const endPt = stroke.points[stroke.points.length - 1];
        const rStart = Math.max(0.6, stroke.size * 0.5 * (0.35 + 0.85 * Math.max(0.15, startPt.p)));
        const rEnd = Math.max(0.6, stroke.size * 0.5 * (0.35 + 0.85 * Math.max(0.15, endPt.p)));
        ctx.beginPath();
        ctx.arc(startPt.x, startPt.y, rStart, 0, Math.PI * 2);
        ctx.arc(endPt.x, endPt.y, rEnd, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (lassoPath && lassoPath.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#6B21A8';
      ctx.fillStyle = 'rgba(107, 33, 168, 0.08)';
      ctx.lineWidth = 1.5 / camera.zoom;
      ctx.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
      ctx.beginPath();
      ctx.moveTo(lassoPath[0].x, lassoPath[0].y);
      for (let i = 1; i < lassoPath.length; i++) {
        ctx.lineTo(lassoPath[i].x, lassoPath[i].y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  public dispose(): void {
    this.disposed = true;
    this.meshCache.clear();
    if (this.gpuDevice) {
      this.gpuDevice.destroy();
      this.gpuDevice = null;
    }
  }
}
