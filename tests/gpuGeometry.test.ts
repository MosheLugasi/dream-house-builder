import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CulledBatch } from '../src/render3d/render/CulledBatch';
import { StaticBatches } from '../src/render3d/StaticBatches';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Just the buffers of a WebGL 2 context, in memory. */
class FakeGl {
  FLOAT = 5126; UNSIGNED_INT = 5125; INT = 5124; UNSIGNED_SHORT = 5123; SHORT = 5122; UNSIGNED_BYTE = 5121; BYTE = 5120;
  COPY_READ_BUFFER = 1; COPY_WRITE_BUFFER = 2; STATIC_DRAW = 3; ELEMENT_ARRAY_BUFFER = 4; VERTEX_ARRAY_BINDING = 5;
  vao: unknown = 'the renderer’s';
  bound: Record<number, any> = {};
  alive = new Set<any>();
  sent = 0;
  copied = 0;
  createBuffer(): any { const b = { bytes: new Uint8Array(0) }; this.alive.add(b); return b; }
  deleteBuffer(b: any): void { this.alive.delete(b); }
  getParameter(p: number): unknown { return p === this.VERTEX_ARRAY_BINDING ? this.vao : null; }
  bindVertexArray(v: unknown): void { this.vao = v; }
  /** (Chrome's rule: what a buffer is bound as first says whether it can ever be an index) */
  bindBuffer(t: number, b: any): void {
    if (t === this.ELEMENT_ARRAY_BUFFER && this.vao) throw new Error('the renderer’s vertex array object was changed');
    if (b) b.first ??= t;
    this.bound[t] = b;
  }
  bufferData(t: number, n: number): void { this.bound[t].bytes = new Uint8Array(n); }
  bufferSubData(t: number, at: number, a: any, from: number, n: number): void {
    const src = new Uint8Array(a.buffer, a.byteOffset + from * a.BYTES_PER_ELEMENT, n * a.BYTES_PER_ELEMENT);
    if (at + src.length > this.bound[t].bytes.length) throw new Error('INVALID_VALUE');
    this.bound[t].bytes.set(src, at);
    this.sent += src.length;
  }
  copyBufferSubData(r: number, w: number, from: number, to: number, n: number): void {
    const a = this.bound[r].bytes;
    const b = this.bound[w].bytes;
    if (from + n > a.length || to + n > b.length) throw new Error('INVALID_VALUE');
    b.set(a.subarray(from, from + n), to);
    this.copied += n;
  }
}

/** The triangles of a geometry in a batch, as the graphics card would read them. */
function read(b: CulledBatch, id: number, name: string, C: any): number[] {
  const at = (b as any)._geometryInfo[id];
  const ix = b.geometry.index as any;
  const I = ix.elementSize === 4 ? new Uint32Array(ix.buffer.bytes.buffer) : new Uint16Array(ix.buffer.bytes.buffer);
  const a = b.geometry.attributes[name] as any;
  if (ix.buffer.first !== 4 || a.buffer.first === 4) throw new Error('INVALID_OPERATION');
  const V = new C(a.buffer.bytes.buffer);
  const out: number[] = [];
  for (let k = at.start; k < at.start + at.count; k++) for (let c = 0; c < a.itemSize; c++) out.push(V[I[k] * a.itemSize + c]);
  return out;
}
const want = (g: THREE.BufferGeometry, name: string): number[] => {
  const a = g.attributes[name];
  const out: number[] = [];
  const n = g.index ? g.index.count : a.count;
  for (let k = 0; k < n; k++) for (let c = 0; c < a.itemSize; c++) out.push((a.array as Float32Array)[(g.index ? g.index.getX(k) : k) * a.itemSize + c]);
  return out;
};
const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

describe('geometry on the graphics card only', () => {
  it('holds every geometry through adding, dropping, growing and tidying up', () => {
    const gl = new FakeGl();
    const b = new CulledBatch(16, 1024, 2048, new THREE.MeshStandardMaterial());
    b.useGpu(gl as unknown as WebGL2RenderingContext);
    const held = new Map<number, THREE.BufferGeometry>();
    let r = 11;
    const rnd = (n: number): number => (r = (r * 16807) % 2147483647) % n;
    const check = (): void => {
      b.flush();
      for (const [id, g] of held) for (const n of ['position', 'normal', 'uv']) expect(same(read(b, id, n, Float32Array), want(g, n))).toBe(true);
    };
    const add = (g: THREE.BufferGeometry): void => {
      const [nv, ni] = [g.attributes.position.count, g.index!.count];
      if (b.unusedVertexCount < nv || b.unusedIndexCount < ni) b.optimize();
      if (b.unusedVertexCount < nv || b.unusedIndexCount < ni) b.setGeometrySize(((b as any)._nextVertexStart + nv) * 2, ((b as any)._nextIndexStart + ni) * 2);
      held.set(b.addGeometry(g), g);
    };
    for (let round = 0; round < 25; round++) {
      for (let k = 0; k < 6; k++) add(new THREE.SphereGeometry(1 + rnd(9), 3 + rnd(30), 3 + rnd(20)));
      if (round % 3 === 2) {
        for (const id of [...held.keys()].filter(() => rnd(3) > 0)) {
          b.deleteGeometry(id);
          held.delete(id);
        }
      }
      check();
    }
    // (past 65 535 vertices: 32-bit indices)
    add(new THREE.PlaneGeometry(1, 1, 299, 299));
    check();
    expect((b.geometry.index as any).elementSize).toBe(4);
    // most of it gone: the room is given back
    const full = b.gpuBytes.held;
    for (const id of [...held.keys()].slice(1)) {
      b.deleteGeometry(id);
      held.delete(id);
    }
    b.tidy();
    check();
    expect(b.gpuBytes.held).toBeLessThan(full / 4);
    // nothing new: nothing sent
    const sent = gl.sent;
    b.flush();
    expect(gl.sent).toBe(sent);
    // a lost context: everything is sent again
    for (const x of gl.alive) x.bytes = new Uint8Array(0);
    gl.alive.clear();
    b.forget();
    check();
    b.dispose();
    b.geometry.dispose();
    expect(gl.alive.size).toBe(0);
  });

  it('new neighbours go together, what is there already is not sent again when the buffers grow', () => {
    const gl = new FakeGl();
    const b = new CulledBatch(16, 1e5, 1e5, new THREE.MeshStandardMaterial());
    b.useGpu(gl as unknown as WebGL2RenderingContext);
    const g = new THREE.SphereGeometry(1, 20, 20);
    for (let i = 0; i < 8; i++) b.addGeometry(g);
    b.flush();
    const size = g.attributes.position.count * 32;
    expect(gl.sent).toBe(8 * (size + g.index!.count * 2));
    gl.sent = 0;
    const old = b.geometry;
    for (let i = 0; i < 4; i++) b.addGeometry(g);
    b.flush();
    expect(b.geometry).not.toBe(old);
    expect(gl.copied).toBe(8 * size);
    expect(gl.sent).toBe(4 * size + 12 * g.index!.count * 2);
    // (every buffer of the old size is gone)
    expect(gl.alive.size).toBe(4);
  });

  it('the static batches draw items without an index, with interleaved data and with small numbers', () => {
    const gl = new FakeGl();
    const scene = new THREE.Scene();
    const s = new StaticBatches();
    s.gl = gl as unknown as WebGL2RenderingContext;
    scene.add(s.group);
    const mat = new THREE.MeshStandardMaterial();
    const loose = new THREE.BoxGeometry().toNonIndexed();
    const data = new THREE.InterleavedBuffer(new Float32Array([0, 0, 0, 9, 1, 0, 0, 9, 0, 1, 0, 9]), 4);
    const mixed = new THREE.BufferGeometry();
    mixed.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
    mixed.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]), 3, true));
    mixed.setIndex([0, 1, 2]);
    const cam = new THREE.PerspectiveCamera();
    [loose, mixed].forEach((g, i) => {
      const m = new THREE.Mesh(g, mat);
      scene.add(m);
      s.add(`i${i}`, m);
    });
    scene.updateMatrixWorld();
    s.sync(cam);
    const [a, b] = s.group.children as unknown as CulledBatch[];
    expect(same(read(a, 0, 'position', Float32Array), want(loose, 'position'))).toBe(true);
    expect(read(b, 0, 'position', Float32Array)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(read(b, 0, 'normal', Int8Array)).toEqual([0, 0, 127, 0, 0, 127, 0, 0, 127]);
    expect(b.geometry.attributes.normal.normalized).toBe(true);
    s.dispose();
    expect(gl.alive.size).toBe(0);
  });
});
