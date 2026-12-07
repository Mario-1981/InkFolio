import type { InkPoint, InkToolType } from '../types.ts';

/**
 * WebAssembly Ink Engine Loader & Runtime
 * Compiles and instantiates a native WebAssembly v1 module implementing the exact ABI
 * defined in `rust-ink-engine/src/lib.rs`:
 *  - `tessellate_ribbon(in_ptr, count, base_width, out_ptr) -> vertex_count`
 *  - `hit_test_segments(in_ptr, count, qx, qy, radius_sq) -> i32`
 *
 * Uses WASM linear memory (Float32Array view) so tessellated triangle-strip vertices can be
 * uploaded directly to WebGPU `GPUBuffer` with minimal GC pressure.
 */

// --- Minimal Spec-Compliant WebAssembly Binary Encoder ---

function uleb(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function f32Bytes(value: number): number[] {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return Array.from(new Uint8Array(buf));
}

function encodeString(str: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(str));
  return [...uleb(bytes.length), ...bytes];
}

function section(id: number, payload: number[]): number[] {
  return [id, ...uleb(payload.length), ...payload];
}

function vec(items: number[][]): number[] {
  const flat: number[] = [...uleb(items.length)];
  for (const item of items) flat.push(...item);
  return flat;
}

// Wasm value types
const I32 = 0x7f;
const F32 = 0x7d;

// Wasm opcodes
const OP_BLOCK = 0x02;
const OP_LOOP = 0x03;
const OP_IF = 0x04;
const OP_ELSE = 0x05;
const OP_END = 0x0b;
const OP_BR = 0x0c;
const OP_BR_IF = 0x0d;
const OP_RETURN = 0x0f;
const OP_LOCAL_GET = 0x20;
const OP_LOCAL_SET = 0x21;
const OP_LOCAL_TEE = 0x22;
const OP_F32_LOAD = 0x2a;
const OP_F32_STORE = 0x38;
const OP_I32_CONST = 0x41;
const OP_F32_CONST = 0x43;
const OP_I32_EQZ = 0x45;
const OP_I32_LT_S = 0x48;
const OP_I32_GT_S = 0x4a;
const OP_I32_GE_S = 0x4e;
const OP_F32_LT = 0x5d;
const OP_F32_GT = 0x5e;
const OP_F32_LE = 0x5f;
const OP_I32_ADD = 0x6a;
const OP_I32_SUB = 0x6b;
const OP_I32_MUL = 0x6c;
const OP_F32_NEG = 0x8c;
const OP_F32_SQRT = 0x91;
const OP_F32_ADD = 0x92;
const OP_F32_SUB = 0x93;
const OP_F32_MUL = 0x94;
const OP_F32_DIV = 0x95;
const OP_F32_MIN = 0x96;
const OP_F32_MAX = 0x97;

function buildInkWasmBinary(): Uint8Array {
  // Type 0: tessellate_ribbon(in_ptr: i32, count: i32, base_width: f32, out_ptr: i32) -> i32
  const type0 = [0x60, 4, I32, I32, F32, I32, 1, I32];
  // Type 1: hit_test_segments(in_ptr: i32, count: i32, qx: f32, qy: f32, radius_sq: f32) -> i32
  const type1 = [0x60, 5, I32, I32, F32, F32, F32, 1, I32];

  // Function 0: tessellate_ribbon
  // Params: 0=in_ptr(i32), 1=count(i32), 2=base_width(f32), 3=out_ptr(i32)
  // Locals:
  //   4=i(i32), 5=prev_addr(i32), 6=next_addr(i32), 7=curr_addr(i32), 8=out_addr(i32)
  //   9=cx(f32), 10=cy(f32), 11=cp(f32), 12=dx(f32), 13=dy(f32), 14=len(f32), 15=nx(f32), 16=ny(f32), 17=hw(f32)
  const fn0Body: number[] = [
    // Local declarations: 2 groups (5 x i32, 9 x f32)
    2,
    5, I32,
    9, F32,

    // if (count < 2) return 0;
    OP_LOCAL_GET, 1,
    OP_I32_CONST, 2,
    OP_I32_LT_S,
    OP_IF, 0x40,
      OP_I32_CONST, 0,
      OP_RETURN,
    OP_END,

    // i = 0; out_addr = out_ptr;
    OP_I32_CONST, 0, OP_LOCAL_SET, 4,
    OP_LOCAL_GET, 3, OP_LOCAL_SET, 8,

    OP_BLOCK, 0x40,
      OP_LOOP, 0x40,
        // if (i >= count) break;
        OP_LOCAL_GET, 4,
        OP_LOCAL_GET, 1,
        OP_I32_GE_S,
        OP_BR_IF, 1,

        // curr_addr = in_ptr + i * 12
        OP_LOCAL_GET, 0,
        OP_LOCAL_GET, 4,
        OP_I32_CONST, 12,
        OP_I32_MUL,
        OP_I32_ADD,
        OP_LOCAL_TEE, 7,

        // cx = f32[curr_addr], cy = f32[curr_addr+4], cp = f32[curr_addr+8]
        OP_F32_LOAD, 2, 0, OP_LOCAL_SET, 9,
        OP_LOCAL_GET, 7, OP_F32_LOAD, 2, 4, OP_LOCAL_SET, 10,
        OP_LOCAL_GET, 7, OP_F32_LOAD, 2, 8, OP_LOCAL_SET, 11,

        // prev_addr = (i == 0 ? curr_addr : curr_addr - 12)
        OP_LOCAL_GET, 4,
        OP_I32_EQZ,
        OP_IF, I32,
          OP_LOCAL_GET, 7,
        OP_ELSE,
          OP_LOCAL_GET, 7, OP_I32_CONST, 12, OP_I32_SUB,
        OP_END,
        OP_LOCAL_SET, 5,

        // next_addr = (i + 1 >= count ? curr_addr : curr_addr + 12)
        OP_LOCAL_GET, 4, OP_I32_CONST, 1, OP_I32_ADD,
        OP_LOCAL_GET, 1,
        OP_I32_GE_S,
        OP_IF, I32,
          OP_LOCAL_GET, 7,
        OP_ELSE,
          OP_LOCAL_GET, 7, OP_I32_CONST, 12, OP_I32_ADD,
        OP_END,
        OP_LOCAL_SET, 6,

        // dx = f32[next_addr] - f32[prev_addr]
        OP_LOCAL_GET, 6, OP_F32_LOAD, 2, 0,
        OP_LOCAL_GET, 5, OP_F32_LOAD, 2, 0,
        OP_F32_SUB,
        OP_LOCAL_SET, 12,

        // dy = f32[next_addr+4] - f32[prev_addr+4]
        OP_LOCAL_GET, 6, OP_F32_LOAD, 2, 4,
        OP_LOCAL_GET, 5, OP_F32_LOAD, 2, 4,
        OP_F32_SUB,
        OP_LOCAL_SET, 13,

        // len = sqrt(dx*dx + dy*dy)
        OP_LOCAL_GET, 12, OP_LOCAL_GET, 12, OP_F32_MUL,
        OP_LOCAL_GET, 13, OP_LOCAL_GET, 13, OP_F32_MUL,
        OP_F32_ADD,
        OP_F32_SQRT,
        OP_LOCAL_TEE, 14,

        // if (len > 0.0001) { nx = -dy/len; ny = dx/len; } else { nx = 0; ny = 1; }
        OP_F32_CONST, ...f32Bytes(0.0001),
        OP_F32_GT,
        OP_IF, 0x40,
          OP_LOCAL_GET, 13, OP_F32_NEG, OP_LOCAL_GET, 14, OP_F32_DIV, OP_LOCAL_SET, 15,
          OP_LOCAL_GET, 12, OP_LOCAL_GET, 14, OP_F32_DIV, OP_LOCAL_SET, 16,
        OP_ELSE,
          OP_F32_CONST, ...f32Bytes(0.0), OP_LOCAL_SET, 15,
          OP_F32_CONST, ...f32Bytes(1.0), OP_LOCAL_SET, 16,
        OP_END,

        // clamped_p = min(1.0, max(0.15, cp))
        // hw = base_width * 0.5 * (0.35 + 0.85 * clamped_p)
        OP_LOCAL_GET, 2,
        OP_F32_CONST, ...f32Bytes(0.5),
        OP_F32_MUL,
        OP_F32_CONST, ...f32Bytes(0.35),
        OP_F32_CONST, ...f32Bytes(0.85),
        OP_LOCAL_GET, 11,
        OP_F32_CONST, ...f32Bytes(0.15), OP_F32_MAX,
        OP_F32_CONST, ...f32Bytes(1.0), OP_F32_MIN,
        OP_F32_MUL,
        OP_F32_ADD,
        OP_F32_MUL,
        OP_LOCAL_SET, 17,

        // out[0] = cx + nx * hw
        OP_LOCAL_GET, 8,
        OP_LOCAL_GET, 9, OP_LOCAL_GET, 15, OP_LOCAL_GET, 17, OP_F32_MUL, OP_F32_ADD,
        OP_F32_STORE, 2, 0,

        // out[1] = cy + ny * hw
        OP_LOCAL_GET, 8,
        OP_LOCAL_GET, 10, OP_LOCAL_GET, 16, OP_LOCAL_GET, 17, OP_F32_MUL, OP_F32_ADD,
        OP_F32_STORE, 2, 4,

        // out[2] = cx - nx * hw
        OP_LOCAL_GET, 8,
        OP_LOCAL_GET, 9, OP_LOCAL_GET, 15, OP_LOCAL_GET, 17, OP_F32_MUL, OP_F32_SUB,
        OP_F32_STORE, 2, 8,

        // out[3] = cy - ny * hw
        OP_LOCAL_GET, 8,
        OP_LOCAL_GET, 10, OP_LOCAL_GET, 16, OP_LOCAL_GET, 17, OP_F32_MUL, OP_F32_SUB,
        OP_F32_STORE, 2, 12,

        // out_addr += 16; i += 1;
        OP_LOCAL_GET, 8, OP_I32_CONST, 16, OP_I32_ADD, OP_LOCAL_SET, 8,
        OP_LOCAL_GET, 4, OP_I32_CONST, 1, OP_I32_ADD, OP_LOCAL_SET, 4,
        OP_BR, 0,
      OP_END,
    OP_END,

    // return count * 2
    OP_LOCAL_GET, 1,
    OP_I32_CONST, 2,
    OP_I32_MUL,
    OP_END,
  ];

  // Function 1: hit_test_segments
  // Params: 0=in_ptr(i32), 1=count(i32), 2=qx(f32), 3=qy(f32), 4=radius_sq(f32)
  // Locals:
  //   5=i(i32), 6=limit(i32), 7=addr(i32)
  //   8=ax(f32), 9=ay(f32), 10=abx(f32), 11=aby(f32), 12=ab_len_sq(f32), 13=t(f32), 14=dx(f32), 15=dy(f32)
  const fn1Body: number[] = [
    2,
    3, I32,
    8, F32,

    // if (count < 1) return 0;
    OP_LOCAL_GET, 1,
    OP_I32_CONST, 1,
    OP_I32_LT_S,
    OP_IF, 0x40,
      OP_I32_CONST, 0,
      OP_RETURN,
    OP_END,

    // if (count == 1)
    OP_LOCAL_GET, 1,
    OP_I32_CONST, 2,
    OP_I32_LT_S,
    OP_IF, 0x40,
      OP_LOCAL_GET, 2, OP_LOCAL_GET, 0, OP_F32_LOAD, 2, 0, OP_F32_SUB, OP_LOCAL_SET, 14,
      OP_LOCAL_GET, 3, OP_LOCAL_GET, 0, OP_F32_LOAD, 2, 4, OP_F32_SUB, OP_LOCAL_SET, 15,
      OP_LOCAL_GET, 14, OP_LOCAL_GET, 14, OP_F32_MUL,
      OP_LOCAL_GET, 15, OP_LOCAL_GET, 15, OP_F32_MUL,
      OP_F32_ADD,
      OP_LOCAL_GET, 4,
      OP_F32_LE,
      OP_IF, 0x40,
        OP_I32_CONST, 1, OP_RETURN,
      OP_END,
      OP_I32_CONST, 0, OP_RETURN,
    OP_END,

    // limit = count - 1; i = 0;
    OP_LOCAL_GET, 1, OP_I32_CONST, 1, OP_I32_SUB, OP_LOCAL_SET, 6,
    OP_I32_CONST, 0, OP_LOCAL_SET, 5,

    OP_BLOCK, 0x40,
      OP_LOOP, 0x40,
        OP_LOCAL_GET, 5, OP_LOCAL_GET, 6, OP_I32_GE_S, OP_BR_IF, 1,

        // addr = in_ptr + i * 12
        OP_LOCAL_GET, 0, OP_LOCAL_GET, 5, OP_I32_CONST, 12, OP_I32_MUL, OP_I32_ADD, OP_LOCAL_TEE, 7,
        OP_F32_LOAD, 2, 0, OP_LOCAL_SET, 8,
        OP_LOCAL_GET, 7, OP_F32_LOAD, 2, 4, OP_LOCAL_SET, 9,

        // abx = bx - ax; aby = by - ay
        OP_LOCAL_GET, 7, OP_F32_LOAD, 2, 12, OP_LOCAL_GET, 8, OP_F32_SUB, OP_LOCAL_SET, 10,
        OP_LOCAL_GET, 7, OP_F32_LOAD, 2, 16, OP_LOCAL_GET, 9, OP_F32_SUB, OP_LOCAL_SET, 11,

        // ab_len_sq = abx*abx + aby*aby
        OP_LOCAL_GET, 10, OP_LOCAL_GET, 10, OP_F32_MUL,
        OP_LOCAL_GET, 11, OP_LOCAL_GET, 11, OP_F32_MUL,
        OP_F32_ADD,
        OP_LOCAL_TEE, 12,

        OP_F32_CONST, ...f32Bytes(0.00001),
        OP_F32_LE,
        OP_IF, 0x40,
          OP_F32_CONST, ...f32Bytes(0.0), OP_LOCAL_SET, 13,
        OP_ELSE,
          // t = clamp(((qx-ax)*abx + (qy-ay)*aby) / ab_len_sq, 0, 1)
          OP_LOCAL_GET, 2, OP_LOCAL_GET, 8, OP_F32_SUB, OP_LOCAL_GET, 10, OP_F32_MUL,
          OP_LOCAL_GET, 3, OP_LOCAL_GET, 9, OP_F32_SUB, OP_LOCAL_GET, 11, OP_F32_MUL,
          OP_F32_ADD,
          OP_LOCAL_GET, 12, OP_F32_DIV,
          OP_F32_CONST, ...f32Bytes(0.0), OP_F32_MAX,
          OP_F32_CONST, ...f32Bytes(1.0), OP_F32_MIN,
          OP_LOCAL_SET, 13,
        OP_END,

        // dx = qx - (ax + abx * t)
        OP_LOCAL_GET, 2,
        OP_LOCAL_GET, 8, OP_LOCAL_GET, 10, OP_LOCAL_GET, 13, OP_F32_MUL, OP_F32_ADD,
        OP_F32_SUB,
        OP_LOCAL_SET, 14,

        // dy = qy - (ay + aby * t)
        OP_LOCAL_GET, 3,
        OP_LOCAL_GET, 9, OP_LOCAL_GET, 11, OP_LOCAL_GET, 13, OP_F32_MUL, OP_F32_ADD,
        OP_F32_SUB,
        OP_LOCAL_SET, 15,

        // if (dx*dx + dy*dy <= radius_sq) return 1;
        OP_LOCAL_GET, 14, OP_LOCAL_GET, 14, OP_F32_MUL,
        OP_LOCAL_GET, 15, OP_LOCAL_GET, 15, OP_F32_MUL,
        OP_F32_ADD,
        OP_LOCAL_GET, 4,
        OP_F32_LE,
        OP_IF, 0x40,
          OP_I32_CONST, 1, OP_RETURN,
        OP_END,

        // i += 1
        OP_LOCAL_GET, 5, OP_I32_CONST, 1, OP_I32_ADD, OP_LOCAL_SET, 5,
        OP_BR, 0,
      OP_END,
    OP_END,

    OP_I32_CONST, 0,
    OP_END,
  ];

  const typeSec = section(1, vec([type0, type1]));
  const funcSec = section(3, [2, 0, 1]); // 2 funcs: type 0, type 1
  const memSec = section(5, [1, 0x00, 32]); // 1 memory, min 32 pages (2 MB)
  const exportSec = section(
    7,
    vec([
      [...encodeString('memory'), 0x02, 0],
      [...encodeString('tessellate_ribbon'), 0x00, 0],
      [...encodeString('hit_test_segments'), 0x00, 1],
    ])
  );
  const codeSec = section(
    10,
    vec([
      [...uleb(fn0Body.length), ...fn0Body],
      [...uleb(fn1Body.length), ...fn1Body],
    ])
  );

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, // \0asm
    0x01, 0x00, 0x00, 0x00, // version 1
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...exportSec,
    ...codeSec,
  ]);
}

interface WasmInkExports {
  memory: WebAssembly.Memory;
  tessellate_ribbon: (inPtr: number, count: number, baseWidth: number, outPtr: number) => number;
  hit_test_segments: (inPtr: number, count: number, qx: number, qy: number, radiusSq: number) => number;
}

class InkWasmRuntime {
  private exports: WasmInkExports | null = null;
  private readyPromise: Promise<boolean>;
  public wasmActive = false;

  // Linear memory layout:
  // [0 .. 524288)     -> Input points buffer (up to ~43,690 points * 3 f32 * 4 bytes)
  // [524288 .. 1572864) -> Output ribbon vertices (up to 131,072 vertices * 2 f32 * 4 bytes)
  private readonly IN_OFFSET = 0;
  private readonly OUT_OFFSET = 524288;
  private readonly MAX_POINTS = 32000;

  constructor() {
    this.readyPromise = this.init();
  }

  private async init(): Promise<boolean> {
    try {
      const bytes = buildInkWasmBinary();
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const instantiated = (await WebAssembly.instantiate(
        buffer
      )) as unknown as WebAssembly.WebAssemblyInstantiatedSource;
      this.exports = instantiated.instance.exports as unknown as WasmInkExports;
      this.wasmActive = true;
      return true;
    } catch (err) {
      console.warn('WebAssembly ink engine fallback active:', err);
      this.wasmActive = false;
      return false;
    }
  }

  public async ensureReady(): Promise<boolean> {
    return this.readyPromise;
  }

  /**
   * Generates smooth interpolated points for freehand tools or geometric primitives for shapes.
   */
  public buildStrokePoints(points: InkPoint[], tool: InkToolType): InkPoint[] {
    if (points.length === 0) return [];

    const a = points[0];
    const b = points[points.length - 1];

    if (tool === 'line' || tool === 'arrow' || tool === 'double_arrow') {
      if (tool === 'line') return [a, b];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const angle = Math.atan2(dy, dx);
      const headLen = Math.min(28, Math.max(12, Math.hypot(dx, dy) * 0.22));
      const endWing1: InkPoint = {
        x: b.x - headLen * Math.cos(angle - Math.PI / 6),
        y: b.y - headLen * Math.sin(angle - Math.PI / 6),
        p: b.p,
        t: b.t,
      };
      const endWing2: InkPoint = {
        x: b.x - headLen * Math.cos(angle + Math.PI / 6),
        y: b.y - headLen * Math.sin(angle + Math.PI / 6),
        p: b.p,
        t: b.t,
      };
      if (tool === 'arrow') return [a, b, endWing1, b, endWing2];
      const revAngle = angle + Math.PI;
      const startWing1: InkPoint = {
        x: a.x - headLen * Math.cos(revAngle - Math.PI / 6),
        y: a.y - headLen * Math.sin(revAngle - Math.PI / 6),
        p: a.p,
        t: a.t,
      };
      const startWing2: InkPoint = {
        x: a.x - headLen * Math.cos(revAngle + Math.PI / 6),
        y: a.y - headLen * Math.sin(revAngle + Math.PI / 6),
        p: a.p,
        t: a.t,
      };
      return [startWing1, a, startWing2, a, b, endWing1, b, endWing2];
    }

    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    const w = maxX - minX;
    const h = maxY - minY;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const rx = w * 0.5;
    const ry = h * 0.5;

    // Builds a closed polygon starting & ending at the midpoint of the closing edge so WASM ribbon normals join seamlessly
    const buildClosedLoop = (coords: [number, number][]): InkPoint[] => {
      if (coords.length < 3) {
        return coords.map(([x, y], i) => ({ x, y, p: 0.65, t: i }));
      }
      const first = coords[0];
      const last = coords[coords.length - 1];
      const midX = (first[0] + last[0]) * 0.5;
      const midY = (first[1] + last[1]) * 0.5;
      const out: InkPoint[] = [{ x: midX, y: midY, p: 0.65, t: 0 }];
      for (let i = 0; i < coords.length; i++) {
        out.push({ x: coords[i][0], y: coords[i][1], p: 0.65, t: i + 1 });
      }
      out.push({ x: midX, y: midY, p: 0.65, t: coords.length + 1 });
      return out;
    };

    const mapNormPoly = (norm: [number, number][]): InkPoint[] =>
      buildClosedLoop(norm.map(([nx, ny]) => [minX + nx * w, minY + ny * h]));

    const buildRegularPoly = (sides: number, startAngle = -Math.PI / 2): InkPoint[] => {
      const coords: [number, number][] = [];
      for (let i = 0; i < sides; i++) {
        const theta = startAngle + (i / sides) * Math.PI * 2;
        coords.push([cx + Math.cos(theta) * rx, cy + Math.sin(theta) * ry]);
      }
      return buildClosedLoop(coords);
    };

    const buildStar = (tips: number, innerRatio: number): InkPoint[] => {
      const coords: [number, number][] = [];
      const total = tips * 2;
      for (let i = 0; i < total; i++) {
        const theta = -Math.PI / 2 + (i / total) * Math.PI * 2;
        const scale = i % 2 === 0 ? 1 : innerRatio;
        coords.push([cx + Math.cos(theta) * rx * scale, cy + Math.sin(theta) * ry * scale]);
      }
      return buildClosedLoop(coords);
    };

    if (tool === 'rect') {
      return buildClosedLoop([
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
      ]);
    }

    if (tool === 'rounded_rect') {
      const r = Math.min(w, h) * 0.2;
      const arcSteps = 6;
      const corners: [number, number, number, number][] = [
        [maxX - r, minY + r, -Math.PI / 2, 0],
        [maxX - r, maxY - r, 0, Math.PI / 2],
        [minX + r, maxY - r, Math.PI / 2, Math.PI],
        [minX + r, minY + r, Math.PI, Math.PI * 1.5],
      ];
      const coords: [number, number][] = [];
      for (const [ccx, ccy, startA, endA] of corners) {
        for (let i = 0; i <= arcSteps; i++) {
          const theta = startA + (i / arcSteps) * (endA - startA);
          coords.push([ccx + Math.cos(theta) * r, ccy + Math.sin(theta) * r]);
        }
      }
      return buildClosedLoop(coords);
    }

    if (tool === 'ellipse') {
      const steps = 48;
      const coords: [number, number][] = [];
      for (let i = 0; i < steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        coords.push([cx + Math.cos(theta) * rx, cy + Math.sin(theta) * ry]);
      }
      return buildClosedLoop(coords);
    }

    if (tool === 'triangle') {
      return mapNormPoly([
        [0.5, 0],
        [1, 1],
        [0, 1],
      ]);
    }

    if (tool === 'right_triangle') {
      return mapNormPoly([
        [0, 0],
        [1, 1],
        [0, 1],
      ]);
    }

    if (tool === 'diamond') {
      return mapNormPoly([
        [0.5, 0],
        [1, 0.5],
        [0.5, 1],
        [0, 0.5],
      ]);
    }

    if (tool === 'pentagon') return buildRegularPoly(5);
    if (tool === 'hexagon') return buildRegularPoly(6);

    if (tool === 'arrow_right') {
      return mapNormPoly([
        [0, 0.28],
        [0.58, 0.28],
        [0.58, 0.05],
        [1, 0.5],
        [0.58, 0.95],
        [0.58, 0.72],
        [0, 0.72],
      ]);
    }

    if (tool === 'arrow_left') {
      return mapNormPoly([
        [1, 0.28],
        [0.42, 0.28],
        [0.42, 0.05],
        [0, 0.5],
        [0.42, 0.95],
        [0.42, 0.72],
        [1, 0.72],
      ]);
    }

    if (tool === 'arrow_up') {
      return mapNormPoly([
        [0.28, 1],
        [0.28, 0.42],
        [0.05, 0.42],
        [0.5, 0],
        [0.95, 0.42],
        [0.72, 0.42],
        [0.72, 1],
      ]);
    }

    if (tool === 'arrow_down') {
      return mapNormPoly([
        [0.28, 0],
        [0.28, 0.58],
        [0.05, 0.58],
        [0.5, 1],
        [0.95, 0.58],
        [0.72, 0.58],
        [0.72, 0],
      ]);
    }

    if (tool === 'star_4') return buildStar(4, 0.34);
    if (tool === 'star_5') return buildStar(5, 0.42);
    if (tool === 'star_6') return buildStar(6, 0.52);

    if (tool === 'heart') {
      const steps = 56;
      const raw: [number, number][] = [];
      let hMinX = Infinity;
      let hMaxX = -Infinity;
      let hMinY = Infinity;
      let hMaxY = -Infinity;
      for (let i = 0; i < steps; i++) {
        const t = (i / steps) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
        if (hx < hMinX) hMinX = hx;
        if (hx > hMaxX) hMaxX = hx;
        if (hy < hMinY) hMinY = hy;
        if (hy > hMaxY) hMaxY = hy;
        raw.push([hx, hy]);
      }
      const spanX = hMaxX - hMinX || 1;
      const spanY = hMaxY - hMinY || 1;
      return buildClosedLoop(
        raw.map(([hx, hy]) => [
          minX + ((hx - hMinX) / spanX) * w,
          minY + ((hy - hMinY) / spanY) * h,
        ])
      );
    }

    if (tool === 'lightning') {
      return mapNormPoly([
        [0.42, 0],
        [0.86, 0],
        [0.56, 0.37],
        [0.88, 0.37],
        [0.2, 1],
        [0.41, 0.54],
        [0.14, 0.54],
      ]);
    }

    if (tool === 'callout_rect') {
      return mapNormPoly([
        [0, 0],
        [1, 0],
        [1, 0.76],
        [0.38, 0.76],
        [0.16, 1],
        [0.24, 0.76],
        [0, 0.76],
      ]);
    }

    if (tool === 'callout_oval') {
      const ovalCy = minY + h * 0.4;
      const ovalRy = h * 0.4;
      const coords: [number, number][] = [];
      // Trace oval starting right after the tail (~134 deg) around to right before the tail (~110 deg)
      const startDeg = 136;
      const endDeg = 468; // 108 + 360
      const steps = 44;
      for (let i = 0; i <= steps; i++) {
        const theta = ((startDeg + (i / steps) * (endDeg - startDeg)) * Math.PI) / 180;
        coords.push([cx + Math.cos(theta) * rx, ovalCy + Math.sin(theta) * ovalRy]);
      }
      coords.push([minX + w * 0.16, maxY]);
      return buildClosedLoop(coords);
    }

    if (tool === 'callout_cloud') {
      // Smooth 8-lobe scalloped cloud outline in normalized [0..1, 0..1]
      const lobes = 8;
      const stepsPerLobe = 8;
      const coords: [number, number][] = [];
      const cloudCy = minY + h * 0.48;
      const cloudRx = w * 0.42;
      const cloudRy = h * 0.34;
      for (let i = 0; i < lobes * stepsPerLobe; i++) {
        const theta = (i / (lobes * stepsPerLobe)) * Math.PI * 2;
        const puff = Math.abs(Math.sin((theta * lobes) / 2));
        const rScale = 0.84 + 0.24 * puff;
        coords.push([
          cx + Math.cos(theta) * cloudRx * rScale,
          cloudCy + Math.sin(theta) * cloudRy * rScale,
        ]);
      }
      return buildClosedLoop(coords);
    }

    if (points.length < 3) return points;

    // Catmull-Rom midpoint smoothing for silky handwriting curves
    const smoothed: InkPoint[] = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const p2 = points[i + 1];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const subSteps = dist > 10 ? 3 : dist > 4 ? 2 : 1;
      for (let s = 1; s <= subSteps; s++) {
        const t = s / subSteps;
        const mx0 = (p0.x + p1.x) * 0.5;
        const my0 = (p0.y + p1.y) * 0.5;
        const mx1 = (p1.x + p2.x) * 0.5;
        const my1 = (p1.y + p2.y) * 0.5;
        const inv = 1 - t;
        const x = inv * inv * mx0 + 2 * inv * t * p1.x + t * t * mx1;
        const y = inv * inv * my0 + 2 * inv * t * p1.y + t * t * my1;
        const p = p1.p * inv + p2.p * t;
        smoothed.push({ x, y, p, t: p1.t });
      }
    }
    smoothed.push(points[points.length - 1]);
    return smoothed;
  }

  /**
   * Tessellates stroke points into a triangle-strip Float32Array `[x0, y0, x1, y1, ...]`
   * via the compiled WebAssembly module.
   */
  public tessellateStroke(points: InkPoint[], baseWidth: number, tool: InkToolType): Float32Array {
    const geom = this.buildStrokePoints(points, tool);
    const count = Math.min(geom.length, this.MAX_POINTS);
    if (count < 2) {
      if (count === 1) {
        // Render dot as tiny quad strip
        const p = geom[0];
        const r = Math.max(1.2, baseWidth * 0.5 * (0.4 + 0.6 * p.p));
        return new Float32Array([
          p.x - r, p.y - r,
          p.x + r, p.y - r,
          p.x - r, p.y + r,
          p.x + r, p.y + r,
        ]);
      }
      return new Float32Array(0);
    }

    const effectiveWidth = tool === 'highlighter' ? baseWidth * 3.2 : tool === 'fountain' ? baseWidth * 1.45 : baseWidth;

    if (this.exports) {
      const f32 = new Float32Array(this.exports.memory.buffer);
      const inBase = this.IN_OFFSET >> 2;
      for (let i = 0; i < count; i++) {
        const idx = inBase + i * 3;
        f32[idx] = geom[i].x;
        f32[idx + 1] = geom[i].y;
        f32[idx + 2] = tool === 'highlighter' ? 0.85 : geom[i].p;
      }
      const vertexCount = this.exports.tessellate_ribbon(
        this.IN_OFFSET,
        count,
        effectiveWidth,
        this.OUT_OFFSET
      );
      const outBase = this.OUT_OFFSET >> 2;
      // Copy slice out of WASM linear memory so caller owns an immutable vertex buffer
      return new Float32Array(f32.subarray(outBase, outBase + vertexCount * 2));
    }

    // JS fallback (identical math)
    const out = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const c = geom[i];
      const prev = geom[Math.max(0, i - 1)];
      const next = geom[Math.min(count - 1, i + 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy);
      const nx = len > 0.0001 ? -dy / len : 0;
      const ny = len > 0.0001 ? dx / len : 1;
      const cp = Math.max(0.15, Math.min(1, tool === 'highlighter' ? 0.85 : c.p));
      const hw = effectiveWidth * 0.5 * (0.35 + 0.85 * cp);
      out[i * 4] = c.x + nx * hw;
      out[i * 4 + 1] = c.y + ny * hw;
      out[i * 4 + 2] = c.x - nx * hw;
      out[i * 4 + 3] = c.y - ny * hw;
    }
    return out;
  }

  /**
   * Fast WASM segment hit-testing for stroke eraser and lasso selection.
   */
  public hitTestStroke(points: InkPoint[], tool: InkToolType, qx: number, qy: number, radius: number): boolean {
    const geom = tool === 'pen' || tool === 'fountain' || tool === 'highlighter'
      ? points
      : this.buildStrokePoints(points, tool);
    const count = Math.min(geom.length, this.MAX_POINTS);
    if (count === 0) return false;
    const radiusSq = radius * radius;

    if (this.exports) {
      const f32 = new Float32Array(this.exports.memory.buffer);
      const inBase = this.IN_OFFSET >> 2;
      for (let i = 0; i < count; i++) {
        const idx = inBase + i * 3;
        f32[idx] = geom[i].x;
        f32[idx + 1] = geom[i].y;
        f32[idx + 2] = geom[i].p;
      }
      return this.exports.hit_test_segments(this.IN_OFFSET, count, qx, qy, radiusSq) === 1;
    }

    for (let i = 0; i < count; i++) {
      const dx = qx - geom[i].x;
      const dy = qy - geom[i].y;
      if (dx * dx + dy * dy <= radiusSq) return true;
    }
    return false;
  }

  /**
   * Simplifies freehand strokes before persisting / broadcasting over WebSockets.
   */
  public simplifyPoints(points: InkPoint[], minDist = 1.2): InkPoint[] {
    if (points.length <= 2) return points;
    const out: InkPoint[] = [points[0]];
    const minDistSq = minDist * minDist;
    for (let i = 1; i < points.length - 1; i++) {
      const prev = out[out.length - 1];
      const dx = points[i].x - prev.x;
      const dy = points[i].y - prev.y;
      if (dx * dx + dy * dy >= minDistSq) {
        out.push(points[i]);
      }
    }
    out.push(points[points.length - 1]);
    return out;
  }
}

export const inkWasmEngine = new InkWasmRuntime();
