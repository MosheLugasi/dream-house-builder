/**
 * Hair of the realistic characters (`public/assets/people/hair.bin`, built by `tools/people/build-hair.mjs` from
 * CC0 MakeHuman hair proxies): strand cards bound to the vertex pool of `humans.bin`, so they fit every body, build
 * and face (the MakeHuman "mhclo" rule: a weighted sum of three pool vertices plus an offset scaled by the head's
 * size). Pure (no DOM).
 *
 * Layout: "DHBR", u32 header length, JSON header, 4-byte aligned typed arrays.
 */

export type HairProxyName = 'short-m' | 'short-f' | 'buzz' | 'bob' | 'long' | 'ponytail' | 'braid' | 'afro' | 'bun';

interface StyleHeader {
  source: string;
  proxyVerts: number;
  verts: number;
  wStep: number;
  dStep: number;
  /** per axis: two pool vertices and the distance (MakeHuman units) they had when the hair was made */
  scale: [number, number, number][];
  ref: string;
  w: string;
  d: string;
  src: string;
  uv: string;
  lods: string[];
}

interface Header {
  styles: Record<string, StyleHeader>;
  blobs: Record<string, [number, number, string]>;
}

export interface HairProxy {
  name: HairProxyName;
  proxyVerts: number;
  verts: number;
  /** per proxy vertex: three pool vertices, their weights, the offset (MakeHuman units) */
  ref: Uint16Array;
  w: Float32Array;
  d: Float32Array;
  scale: [number, number, number][];
  /** per render vertex: its proxy vertex and texture coordinate (0..65535) */
  src: Uint16Array;
  uv: Uint16Array;
  /** triangle lists: all cards, the larger cards, the main shell */
  lods: Uint16Array[];
}

const CTORS = { i16: Int16Array, i8: Int8Array, u8: Uint8Array, u16: Uint16Array, f32: Float32Array, u32: Uint32Array } as const;

export class HairData {
  readonly styles = new Map<HairProxyName, HairProxy>();
  private bytes: Uint8Array;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'DHBR') throw new Error('not a hair file');
    const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + len))) as Header;
    const base = (8 + len + 3) & ~3;
    // a private, aligned copy (typed arrays need aligned offsets)
    this.bytes = new Uint8Array(bytes.byteLength);
    this.bytes.set(bytes);
    const blob = (name: string) => {
      const [off, n, type] = header.blobs[name];
      const C = CTORS[type as keyof typeof CTORS];
      return new C(this.bytes.buffer as ArrayBuffer, this.bytes.byteOffset + base + off, n);
    };
    for (const [name, s] of Object.entries(header.styles)) {
      const w = blob(s.w) as Int16Array;
      const d = blob(s.d) as Int16Array;
      this.styles.set(name as HairProxyName, {
        name: name as HairProxyName,
        proxyVerts: s.proxyVerts,
        verts: s.verts,
        ref: blob(s.ref) as Uint16Array,
        w: Float32Array.from(w, (x) => x * s.wStep),
        d: Float32Array.from(d, (x) => x * s.dStep),
        scale: s.scale,
        src: blob(s.src) as Uint16Array,
        uv: blob(s.uv) as Uint16Array,
        lods: s.lods.map((l) => blob(l) as Uint16Array),
      });
    }
  }

  /** the file's (unpacked) bytes */
  get raw(): Uint8Array {
    return this.bytes;
  }
}
