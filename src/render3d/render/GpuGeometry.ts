import * as THREE from 'three';

/**
 * The geometry of a batch, on the graphics card only. The owner says where each geometry goes (`Piece`) and
 * adds, drops and moves them as it likes; nothing is sent until `flush`, once before a render, which
 *  - makes room when there is too little: new buffers of the right size, what is already on the card copied
 *    over there, without coming back to memory,
 *  - sends the new geometries from their sources, neighbours together.
 * The sources stay referenced (they are the items' own geometries): a lost context is filled again from them.
 */

/** where a geometry is in the buffers (an entry of three's `BatchedMesh._geometryInfo`) */
export interface Piece {
  vertexStart: number;
  vertexCount: number;
  reservedVertexCount: number;
  indexStart: number;
  indexCount: number;
  reservedIndexCount: number;
  start: number;
  count: number;
  active: boolean;
  boundingBox: THREE.Box3 | null;
  boundingSphere: THREE.Sphere | null;
}

type Data = Float32Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array | Int8Array | Uint8ClampedArray;
type DataType = { new (buffer: ArrayBuffer, offset: number, length: number): Data; BYTES_PER_ELEMENT: number };

interface Stream {
  name: string;
  size: number;
  normalized: boolean;
  data: DataType;
  type: number;
  buffer: WebGLBuffer | null;
}

/** new geometries are gathered here and sent together */
const SCRATCH = 1 << 20;
let scratch: ArrayBuffer | null = null;
/** room to grow when new buffers are made */
const SPARE = 1.2;

const glType = (gl: WebGL2RenderingContext, a: ArrayLike<number>): number =>
  a instanceof Float32Array ? gl.FLOAT : a instanceof Uint32Array ? gl.UNSIGNED_INT : a instanceof Int32Array ? gl.INT : a instanceof Uint16Array ? gl.UNSIGNED_SHORT : a instanceof Int16Array ? gl.SHORT : a instanceof Uint8Array || a instanceof Uint8ClampedArray ? gl.UNSIGNED_BYTE : a instanceof Int8Array ? gl.BYTE : 0;

/** An index that just counts (for geometries without one): no array. */
export class CountingIndex extends THREE.BufferAttribute {
  constructor(n: number) {
    super(new Uint16Array(0), 1);
    (this as { count: number }).count = n;
  }
  override getX(i: number): number {
    return i;
  }
}

/** Copy an attribute as it is stored (interleaved or not) to `out` from `at`. */
function gather(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, out: Data, at: number): void {
  const n = a.count * a.itemSize;
  if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
    const src = (a as THREE.BufferAttribute).array;
    out.set(src.length === n ? src : src.subarray(0, n), at);
    return;
  }
  const { data, offset, itemSize } = a as THREE.InterleavedBufferAttribute;
  const src = data.array;
  for (let i = 0, k = at, j = offset; i < a.count; i++, j += data.stride) for (let c = 0; c < itemSize; c++) out[k++] = src[j + c];
}

export class GpuGeometry {
  private streams: Stream[] = [];
  private index: WebGLBuffer | null = null;
  private wide = false;
  /** room in the buffers */
  private vcap = 0;
  private icap = 0;
  /** geometry id → its source */
  private sources: (THREE.BufferGeometry | null)[] = [];
  /** geometry id → where its vertices are on the card (-1: not yet) */
  private at: number[] = [];
  private fresh = new Set<number>();
  /** something was added or moved since the last flush */
  changed = false;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** The first geometry: which attributes there are. False: something it cannot store. */
  start(ref: THREE.BufferGeometry, out: THREE.BufferGeometry): boolean {
    const gl = this.gl;
    const streams: Stream[] = [];
    for (const name of Object.keys(ref.attributes)) {
      const a = ref.attributes[name] as THREE.BufferAttribute;
      const type = a.array ? glType(gl, a.array) : 0;
      if (!type || !ref.index) return false;
      streams.push({ name, size: a.itemSize, normalized: a.normalized, data: a.array.constructor as unknown as DataType, type, buffer: null });
    }
    this.streams = streams;
    this.dress(out);
    return true;
  }

  put(id: number, source: THREE.BufferGeometry): void {
    this.sources[id] = source;
    this.at[id] = -1;
    this.fresh.add(id);
    this.changed = true;
  }

  drop(id: number): void {
    this.sources[id] = null;
    this.at[id] = -1;
    this.fresh.delete(id);
  }

  /** Everything on the card is gone. */
  forget(): void {
    this.vcap = this.icap = 0;
    this.index = null;
    for (const s of this.streams) s.buffer = null;
    this.sources.forEach((g, id) => {
      this.at[id] = -1;
      if (g) this.fresh.add(id);
    });
    this.changed = true;
  }

  private get stride(): number {
    return this.streams.reduce((n, s) => n + s.size * s.data.BYTES_PER_ELEMENT, 0);
  }

  private static reach(pieces: readonly Piece[]): { v: number; i: number; live: number } {
    let v = 0;
    let i = 0;
    let live = 0;
    for (const p of pieces) {
      if (!p.active) continue;
      v = Math.max(v, p.vertexStart + p.reservedVertexCount);
      i = Math.max(i, p.indexStart + p.reservedIndexCount);
      live += p.reservedVertexCount;
    }
    return { v, i, live };
  }

  bytes(pieces: readonly Piece[]): { held: number; used: number } {
    let used = 0;
    const w = this.wide ? 4 : 2;
    for (const p of pieces) if (p.active) used += p.vertexCount * this.stride + p.indexCount * w;
    return { held: this.vcap * this.stride + this.icap * w, used };
  }

  /** Much more room held than needed? */
  loose(pieces: readonly Piece[]): boolean {
    if (this.changed || this.vcap * this.stride < 200_000) return false;
    return GpuGeometry.reach(pieces).live * 1.5 < this.vcap;
  }

  /** The attributes as three takes them (buffers of our own). */
  private dress(g: THREE.BufferGeometry): void {
    for (const s of this.streams) g.setAttribute(s.name, new THREE.GLBufferAttribute(s.buffer as WebGLBuffer, s.type, s.size, s.data.BYTES_PER_ELEMENT as 1 | 2 | 4, this.vcap, s.normalized) as unknown as THREE.BufferAttribute);
    g.index = new THREE.GLBufferAttribute(this.index as WebGLBuffer, this.wide ? this.gl.UNSIGNED_INT : this.gl.UNSIGNED_SHORT, 1, this.wide ? 4 : 2, this.icap) as unknown as THREE.BufferAttribute;
  }

  /** Bring the card up to date. Returns the geometry to draw from now on when the buffers are new ones. */
  flush(pieces: readonly Piece[], old: THREE.BufferGeometry): THREE.BufferGeometry | null {
    if (!this.changed) return null;
    this.changed = false;
    const { v, i, live } = GpuGeometry.reach(pieces);
    let anew = v > this.vcap || i > this.icap || (live * 1.5 < this.vcap && this.vcap * this.stride >= 200_000);
    for (let id = 0; id < pieces.length && !anew; id++) anew = pieces[id].active && this.at[id] >= 0 && this.at[id] !== pieces[id].vertexStart;
    const inOrder = (a: number, b: number): number => pieces[a].vertexStart - pieces[b].vertexStart;
    let vertices = [...this.fresh].sort(inOrder);
    let indices = vertices;
    let out: THREE.BufferGeometry | null = null;
    if (anew) {
      const ids: number[] = [];
      for (let id = 0; id < pieces.length; id++) if (pieces[id].active && this.sources[id]) ids.push(id);
      ids.sort(inOrder);
      const gone = this.streams.map((s) => s.buffer).concat(this.index);
      this.move(pieces, ids, Math.ceil(v * SPARE) + 64);
      vertices = ids.filter((id) => this.at[id] < 0);
      // (indices count from the start of the buffer: all written afresh)
      indices = ids;
      this.icap = Math.ceil(i * SPARE) + 192;
      // (65535 is the restart mark of 16-bit indices)
      this.wide = this.vcap > 65535;
      this.index = this.buffer(this.icap * (this.wide ? 4 : 2), true);
      out = new THREE.BufferGeometry();
      this.dress(out);
      old.dispose();
      for (const b of gone) if (b) this.gl.deleteBuffer(b);
      for (const id of ids) this.at[id] = pieces[id].vertexStart;
    }
    for (const s of this.streams) this.writeVertices(s, pieces, vertices);
    this.writeIndices(pieces, indices);
    for (const id of vertices) this.at[id] = pieces[id].vertexStart;
    this.fresh.clear();
    this.gl.bindBuffer(this.gl.COPY_WRITE_BUFFER, null);
    return out;
  }

  private buffer(bytes: number, index = false): WebGLBuffer {
    // (the "copy" binding points are nobody else's: three's state stays as it is)
    const gl = this.gl;
    const b = gl.createBuffer()!;
    if (index) {
      // (a browser takes a buffer for an index only if it was bound as one first; that binding belongs to
      // the vertex array object in use, so it is made without one)
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      gl.bindVertexArray(vao);
    }
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, b);
    gl.bufferData(gl.COPY_WRITE_BUFFER, bytes, gl.STATIC_DRAW);
    return b;
  }

  /** New vertex buffers with room for `vcap`, what is on the card copied to its new places. */
  private move(pieces: readonly Piece[], ids: readonly number[], vcap: number): void {
    const gl = this.gl;
    for (const s of this.streams) {
      const bytes = s.size * s.data.BYTES_PER_ELEMENT;
      const next = this.buffer(vcap * bytes);
      if (s.buffer) {
        gl.bindBuffer(gl.COPY_READ_BUFFER, s.buffer);
        for (let k = 0; k < ids.length; ) {
          const from = this.at[ids[k]];
          const to = pieces[ids[k]].vertexStart;
          let end = to + pieces[ids[k]].reservedVertexCount;
          k++;
          if (from < 0) continue;
          // (neighbours that stay neighbours go together)
          for (; k < ids.length; k++) {
            const p = pieces[ids[k]];
            if (this.at[ids[k]] < 0 || p.vertexStart !== end || this.at[ids[k]] - from !== end - to) break;
            end += p.reservedVertexCount;
          }
          gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, from * bytes, to * bytes, (end - to) * bytes);
        }
        gl.bindBuffer(gl.COPY_READ_BUFFER, null);
      }
      s.buffer = next;
    }
    this.vcap = vcap;
  }

  private writeVertices(s: Stream, pieces: readonly Piece[], ids: readonly number[]): void {
    if (!ids.length) return;
    const gl = this.gl;
    const bytes = s.size * s.data.BYTES_PER_ELEMENT;
    const room = Math.floor(SCRATCH / bytes);
    scratch ??= new ArrayBuffer(SCRATCH);
    const out = new s.data(scratch, 0, room * s.size);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, s.buffer);
    let from = 0;
    let n = 0;
    const send = (): void => {
      if (n) gl.bufferSubData(gl.COPY_WRITE_BUFFER, from * bytes, out, 0, n * s.size);
      n = 0;
    };
    for (const id of ids) {
      const p = pieces[id];
      const a = this.sources[id]!.attributes[s.name];
      if (n && (p.vertexStart !== from + n || n + p.vertexCount > room)) send();
      if (p.vertexCount > room) {
        // (a big one by itself)
        const whole = new s.data(new ArrayBuffer(p.vertexCount * bytes), 0, p.vertexCount * s.size);
        gather(a, whole, 0);
        gl.bufferSubData(gl.COPY_WRITE_BUFFER, p.vertexStart * bytes, whole, 0, whole.length);
        continue;
      }
      if (!n) from = p.vertexStart;
      gather(a, out, n * s.size);
      n += p.vertexCount;
    }
    send();
  }

  private writeIndices(pieces: readonly Piece[], ids: readonly number[]): void {
    if (!ids.length) return;
    const gl = this.gl;
    const w = this.wide ? 4 : 2;
    scratch ??= new ArrayBuffer(SCRATCH);
    const out = this.wide ? new Uint32Array(scratch) : new Uint16Array(scratch);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, this.index);
    let from = 0;
    let n = 0;
    const send = (): void => {
      if (n) gl.bufferSubData(gl.COPY_WRITE_BUFFER, from * w, out, 0, n);
      from += n;
      n = 0;
    };
    for (const id of ids) {
      const p = pieces[id];
      if (p.indexStart !== from + n) {
        send();
        from = p.indexStart;
      }
      const index = this.sources[id]!.index!;
      const src = index instanceof CountingIndex ? null : index.array;
      const base = p.vertexStart;
      for (let k = 0; k < p.indexCount; k++) {
        if (n === out.length) send();
        out[n++] = base + (src ? src[k] : k);
      }
    }
    send();
  }

  dispose(): void {
    for (const s of this.streams) if (s.buffer) this.gl.deleteBuffer(s.buffer);
    if (this.index) this.gl.deleteBuffer(this.index);
    this.sources = [];
    this.fresh.clear();
  }
}
