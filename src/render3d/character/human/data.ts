/**
 * The realistic human bodies (`public/assets/people/humans.bin`, built by `tools/people/build-humans.mjs` from
 * the CC0 MakeHuman base mesh): parsing and per-variant vertex positions. Pure (no DOM): the file's bytes come
 * from `asset.ts` in the browser and from the file system in tests.
 *
 * Layout: "DHBH", u32 header length, JSON header, 4-byte aligned typed arrays (named "blobs").
 */
import type { BodyBuildStyle, BodyType } from '../../characterTypes';
import type { HairData } from './hairData';

export type BuildName = BodyBuildStyle;
export type PartName = 'body' | 'eyes' | 'lashes' | 'skirt' | 'hair';

/** Measurements of a variant (meters), the fields the animator reads from a `Spec` plus a few more. */
export interface MeasuredSpec {
  H: number;
  child: boolean;
  female: boolean;
  sole: number;
  ankleY: number;
  kneeY: number;
  hipY: number;
  hipX: number;
  spineY: number;
  chestY: number;
  neckY: number;
  headY: number;
  chinY: number;
  headH: number;
  shoulderY: number;
  shoulderX: number;
  upperArm: number;
  foreArm: number;
  hand: number;
  footLen: number;
  footW: number;
  heelZ: number;
  r: Record<'thighTop' | 'thighMid' | 'knee' | 'calf' | 'ankle' | 'delt' | 'bicep' | 'elbow' | 'fore' | 'wrist' | 'neck', number>;
  torso: number[][];
  eyeY: number;
  eyeZ: number;
}

interface Header {
  bodies: Record<
    BodyType,
    {
      pos: string;
      builds: Record<BuildName, { joints: number[]; spec: MeasuredSpec; delta?: string; step?: number }>;
      faces: { delta: string; step: number }[];
    }
  >;
  builds: BuildName[];
  faces: number;
  bones: string[];
  parents: number[];
  posUnit: number;
  pool: number;
  parts: Record<PartName, { verts: number; pool: string; uv: string; lods: string[] }>;
  blobs: Record<string, [number, number, string]>;
}

type Typed = Int16Array | Int8Array | Uint8Array | Uint16Array | Float32Array | Uint32Array;
const CTORS = { i16: Int16Array, i8: Int8Array, u8: Uint8Array, u16: Uint16Array, f32: Float32Array, u32: Uint32Array } as const;

export interface HumanPart {
  verts: number;
  /** pool vertex of every part vertex */
  pool: Uint16Array;
  /** 0..65535 per component */
  uv: Uint16Array;
  /** triangle lists, finest first (the body has a fourth one: a smooth mid-resolution surface for the clothes) */
  lods: Uint16Array[];
}

export class HumanData {
  readonly poolSize: number;
  readonly faces: number;
  readonly skinIndex: Uint8Array;
  readonly skinWeight: Uint8Array;
  readonly parts: Record<PartName, HumanPart>;
  /** the hair cards (`hair.bin`), when loaded (else the procedural hair is used) */
  hair: HairData | null = null;
  private header: Header;
  private bytes: Uint8Array;
  private base: number;
  private positions = new Map<string, Float32Array>();

  constructor(buffer: ArrayBuffer | Uint8Array) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'DHBH') throw new Error('not a humans file');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const len = view.getUint32(4, true);
    this.header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + len))) as Header;
    // a private, aligned copy (typed arrays need aligned offsets)
    this.base = (8 + len + 3) & ~3;
    this.bytes = new Uint8Array(bytes.byteLength);
    this.bytes.set(bytes);
    this.poolSize = this.header.pool;
    this.faces = this.header.faces;
    this.skinIndex = this.blob('skinIndex') as Uint8Array;
    this.skinWeight = this.blob('skinWeight') as Uint8Array;
    const parts = {} as Record<PartName, HumanPart>;
    for (const [name, p] of Object.entries(this.header.parts) as [PartName, Header['parts'][PartName]][]) {
      parts[name] = { verts: p.verts, pool: this.blob(p.pool) as Uint16Array, uv: this.blob(p.uv) as Uint16Array, lods: p.lods.map((l) => this.blob(l) as Uint16Array) };
    }
    this.parts = parts;
  }

  private blob(name: string): Typed {
    const b = this.header.blobs[name];
    if (!b) throw new Error('missing ' + name);
    const [off, len, type] = b;
    const C = CTORS[type as keyof typeof CTORS];
    return new C(this.bytes.buffer as ArrayBuffer, this.bytes.byteOffset + this.base + off, len);
  }

  /** the file's (unpacked) bytes */
  get raw(): Uint8Array {
    return this.bytes;
  }

  get parents(): number[] {
    return this.header.parents;
  }

  /** Rest joints (character space, meters) of a body type + build. */
  joints(body: BodyType, build: BuildName): number[] {
    return this.header.bodies[body].builds[build].joints;
  }

  spec(body: BodyType, build: BuildName): MeasuredSpec {
    return this.header.bodies[body].builds[build].spec;
  }

  /** Rest positions of the whole vertex pool (meters), cached per variant. */
  pool(body: BodyType, build: BuildName, face: number): Float32Array {
    const f = Math.max(0, Math.min(this.faces - 1, Math.floor(face) || 0));
    const key = `${body}|${build}|${f}`;
    let p = this.positions.get(key);
    if (p) return p;
    const entry = this.header.bodies[body];
    const q = this.blob(entry.pos) as Int16Array;
    const unit = this.header.posUnit;
    p = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) p[i] = q[i] * unit;
    const b = entry.builds[build];
    if (b.delta && b.step) {
      const d = this.blob(b.delta) as Int8Array;
      for (let i = 0; i < p.length; i++) p[i] += d[i] * b.step;
    }
    if (f > 0) {
      const fe = entry.faces[f - 1];
      const d = this.blob(fe.delta) as Int8Array;
      for (let i = 0; i < p.length; i++) p[i] += d[i] * fe.step;
    }
    this.positions.set(key, p);
    return p;
  }
}
