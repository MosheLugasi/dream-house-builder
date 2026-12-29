import * as THREE from 'three';

/**
 * Geometry for the city buildings: primitives are written straight into one buffer per material and
 * level of detail (no Mesh per box, no merging pass), so a 20-storey building with a few thousand pieces
 * builds in a few milliseconds and ends up as a handful of meshes – one draw call per material, and the
 * static batches (render3d/StaticBatches.ts) then draw every building of the city with the same material
 * together.
 *
 * Coordinates are the catalog item's: origin at the centre of the footprint on the ground, front +Z.
 * UVs are in meters (textures repeat at their real-world size): on a wall u runs along it as seen from
 * outside and v is the height; on a roof u = x, v = -z.
 *
 * Two groups: `lod-near` (the detailed building) and `lod-far` (a textured box with painted windows). The
 * built object's `userData.lodDistance` tells the static batches where to switch.
 */
export type V3 = [number, number, number];

export type LodLevel = 'near' | 'far' | 'both';

/** A list of numbers that grows in place (thousands of pieces per building: plain arrays were half of their building time). */
export class Numbers {
  a = new Float64Array(384);
  length = 0;

  /** Make room for `n` more and return where they go. */
  take(n: number): number {
    const at = this.length;
    this.length += n;
    if (this.length > this.a.length) {
      const more = new Float64Array(Math.max(this.length, this.a.length * 2));
      more.set(this.a);
      this.a = more;
    }
    return at;
  }

  push3(x: number, y: number, z: number): void {
    const i = this.take(3);
    this.a[i] = x;
    this.a[i + 1] = y;
    this.a[i + 2] = z;
  }

  get used(): Float64Array {
    return this.a.subarray(0, this.length);
  }
}

export interface Bucket {
  key: string;
  mat: THREE.Material;
  cast: boolean;
  lod: LodLevel;
  pos: Numbers;
  nrm: Numbers;
  uv: Numbers;
  idx: Numbers;
  /** extra per-vertex attributes (name → item size, data) */
  extra: Map<string, { size: number; data: Numbers }>;
  /** values of the extra attributes for vertices that do not give their own */
  fill: Record<string, number[]>;
}

export interface BucketOpts {
  cast?: boolean;
  lod?: LodLevel;
  /** names and sizes of extra vertex attributes this bucket carries (e.g. `{ cityWin: 4 }`) */
  attrs?: Record<string, number>;
  /** default values of those attributes (e.g. the wall colour) */
  fill?: Record<string, number[]>;
  /** buckets of the same material with different defaults need different tags */
  tag?: string;
}

const UP: V3 = [0, 1, 0];
const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vcross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vnorm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** One wall face of a building, seen from outside: x runs to the right along `along`, y up. */
export interface Side {
  /** the face's bottom-left corner (as seen from outside) at y = 0 */
  origin: V3;
  /** unit vector to the right (as seen from outside) */
  along: V3;
  /** outward normal */
  n: V3;
  length: number;
  /** u offset of the texture (so that the stone courses continue around corners) */
  u0: number;
}

/** The four faces of a w × d box centred at (cx, cz), counter-clockwise from the front (+Z). */
export function boxSides(w: number, d: number, cx = 0, cz = 0): Side[] {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const z0 = cz - d / 2;
  const z1 = cz + d / 2;
  return [
    { origin: [x0, 0, z1], along: [1, 0, 0], n: [0, 0, 1], length: w, u0: 0 },
    { origin: [x1, 0, z1], along: [0, 0, -1], n: [1, 0, 0], length: d, u0: w },
    { origin: [x1, 0, z0], along: [-1, 0, 0], n: [0, 0, -1], length: w, u0: w + d },
    { origin: [x0, 0, z0], along: [0, 0, 1], n: [-1, 0, 0], length: d, u0: 2 * w + d },
  ];
}

/** A point on a side: `x` along it, height `y`, `depth` out of the face (negative = into the wall). */
export function sidePoint(s: Side, x: number, y: number, depth = 0): V3 {
  return [s.origin[0] + s.along[0] * x + s.n[0] * depth, y, s.origin[2] + s.along[2] * x + s.n[2] * depth];
}

export class CityMesh {
  readonly buckets = new Map<string, Bucket>();
  /** solid footprint boxes (catalog `ItemAnchors.boxes`) */
  readonly boxes: Array<{ x: number; z: number; w: number; d: number; h: number }> = [];

  bucket(mat: THREE.Material, opts: BucketOpts = {}): Bucket {
    const lod = opts.lod ?? 'near';
    const cast = opts.cast ?? true;
    const key = `${mat.uuid}|${lod}|${cast ? 1 : 0}|${opts.tag ?? ''}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { key, mat, cast, lod, pos: new Numbers(), nrm: new Numbers(), uv: new Numbers(), idx: new Numbers(), extra: new Map(), fill: opts.fill ?? {} };
      for (const [name, size] of Object.entries(opts.attrs ?? {})) b.extra.set(name, { size, data: new Numbers() });
      this.buckets.set(key, b);
    }
    return b;
  }

  private vert(b: Bucket, x: number, y: number, z: number, n: V3, u: number, v: number, extra?: Record<string, number[]>): number {
    const i = b.pos.length / 3;
    b.pos.push3(x, y, z);
    b.nrm.push3(n[0], n[1], n[2]);
    const t = b.uv.take(2);
    b.uv.a[t] = u;
    b.uv.a[t + 1] = v;
    for (const [name, at] of b.extra) {
      const val = extra?.[name] ?? b.fill[name];
      const o = at.data.take(at.size);
      if (val) for (let k = 0; k < at.size; k++) at.data.a[o + k] = val[k] ?? 0;
    }
    return i;
  }

  /**
   * A flat quad a-b-c-d (any order around it) facing `n`; uvs per corner. The winding is fixed up so
   * that the front side faces `n`.
   */
  quad(b: Bucket, a: V3, bb: V3, c: V3, d: V3, n: V3, uvs: [number, number][], extra?: Record<string, number[]>): void {
    // (n · (bb − a) × (c − a))
    const x1 = bb[0] - a[0];
    const y1 = bb[1] - a[1];
    const z1 = bb[2] - a[2];
    const x2 = c[0] - a[0];
    const y2 = c[1] - a[1];
    const z2 = c[2] - a[2];
    const flip = (y1 * z2 - z1 * y2) * n[0] + (z1 * x2 - x1 * z2) * n[1] + (x1 * y2 - y1 * x2) * n[2] < 0;
    const i = this.vert(b, a[0], a[1], a[2], n, uvs[0][0], uvs[0][1], extra);
    this.vert(b, bb[0], bb[1], bb[2], n, uvs[1][0], uvs[1][1], extra);
    this.vert(b, c[0], c[1], c[2], n, uvs[2][0], uvs[2][1], extra);
    this.vert(b, d[0], d[1], d[2], n, uvs[3][0], uvs[3][1], extra);
    this.corners(b, i, flip);
  }

  /** the two triangles of the quad whose corners start at `i` */
  private corners(b: Bucket, i: number, flip: boolean): void {
    const [p, q] = flip ? [2, 1] : [1, 2];
    b.idx.push3(i, i + p, i + q);
    if (flip) b.idx.push3(i, i + 3, i + 2);
    else b.idx.push3(i, i + 2, i + 3);
  }

  /**
   * A curved sheet: `at(i, j)` gives point and outward normal of a grid of (cols + 1) × (rows + 1) corners.
   * Quads that shrink to nothing are left out; the winding follows the normals. UVs in meters (z, y).
   */
  sheet(b: Bucket, cols: number, rows: number, at: (i: number, j: number) => { p: V3; n: V3 }, extra?: Record<string, number[]>): void {
    const first = b.pos.length / 3;
    const pts: V3[] = [];
    const nrm: V3[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const { p, n } = at(i, j);
        pts.push(p);
        nrm.push(n);
        this.vert(b, p[0], p[1], p[2], n, p[2], p[1], extra);
      }
    }
    const tri = (i: number, j: number, k: number): void => {
      const f = vcross(vsub(pts[j], pts[i]), vsub(pts[k], pts[i]));
      if (vdot(f, f) < 1e-12) return;
      const out = vdot(f, nrm[i]) + vdot(f, nrm[j]) + vdot(f, nrm[k]);
      if (out >= 0) b.idx.push3(first + i, first + j, first + k);
      else b.idx.push3(first + i, first + k, first + j);
    };
    const w = cols + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * w + i;
        tri(k, k + 1, k + w + 1);
        tri(k, k + w + 1, k + w);
      }
    }
  }

  /** A rectangle on a side's plane: x0..x1 along it, y0..y1 up, `depth` out of the face. UVs in meters. */
  sideRect(b: Bucket, s: Side, x0: number, x1: number, y0: number, y1: number, depth = 0, uv?: [number, number, number, number], extra?: Record<string, number[]>): void {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
    const [u0, v0, u1, v1] = uv ?? [s.u0 + x0, y0, s.u0 + x1, y1];
    this.quad(b, sidePoint(s, x0, y0, depth), sidePoint(s, x1, y0, depth), sidePoint(s, x1, y1, depth), sidePoint(s, x0, y1, depth), s.n, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], extra);
  }

  /**
   * An axis-aligned box from (x0, y0, z0) to (x1, y1, z1). `skip` leaves faces out ('top', 'bottom',
   * '+x', '-x', '+z', '-z'). UVs in meters (box projection).
   */
  box(b: Bucket, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = ''): void {
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (z1 < z0) [z0, z1] = [z1, z0];
    if (!skip.includes('+z')) this.quad(b, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    if (!skip.includes('-z')) this.quad(b, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [[-x1, y0], [-x0, y0], [-x0, y1], [-x1, y1]]);
    if (!skip.includes('+x')) this.quad(b, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [[-z1, y0], [-z0, y0], [-z0, y1], [-z1, y1]]);
    if (!skip.includes('-x')) this.quad(b, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
    if (!skip.includes('top')) this.quad(b, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [[x0, -z1], [x1, -z1], [x1, -z0], [x0, -z0]]);
    if (!skip.includes('bottom')) this.quad(b, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
  }

  /** A box given by its centre x/z, bottom y and sizes. */
  boxAt(b: Bucket, cx: number, y: number, cz: number, w: number, h: number, d: number, skip = ''): void {
    this.box(b, cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, skip);
  }

  /** A box standing on a side: x0..x1 along it, y0..y1, from `d0` to `d1` out of the face. */
  sideBox(b: Bucket, s: Side, x0: number, x1: number, y0: number, y1: number, d0: number, d1: number, skip = ''): void {
    const p0 = sidePoint(s, x0, y0, d0);
    const p1 = sidePoint(s, x1, y1, d1);
    this.box(b, Math.min(p0[0], p1[0]), y0, Math.min(p0[2], p1[2]), Math.max(p0[0], p1[0]), y1, Math.max(p0[2], p1[2]), skip);
  }

  /** Vertical cylinder (prism with `seg` sides), bottom at y. */
  cylY(b: Bucket, cx: number, y: number, cz: number, r: number, h: number, seg = 8, caps = true, rTop = r): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const n: V3 = [Math.cos(am), 0, Math.sin(am)];
      const c = Math.PI * 2 * r;
      this.quad(
        b,
        [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r],
        [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r],
        [cx + Math.cos(a1) * rTop, y + h, cz + Math.sin(a1) * rTop],
        [cx + Math.cos(a0) * rTop, y + h, cz + Math.sin(a0) * rTop],
        n,
        [[(i / seg) * c, y], [((i + 1) / seg) * c, y], [((i + 1) / seg) * c, y + h], [(i / seg) * c, y + h]],
      );
    }
    if (caps) {
      for (const [yy, ny, rr] of [[y + h, 1, rTop], [y, -1, r]] as const) {
        if (rr <= 0) continue;
        const center = this.vert(b, cx, yy, cz, [0, ny, 0], cx, -cz);
        const ring: number[] = [];
        for (let i = 0; i < seg; i++) {
          const a = (i / seg) * Math.PI * 2;
          const px = cx + Math.cos(a) * rr;
          const pz = cz + Math.sin(a) * rr;
          ring.push(this.vert(b, px, yy, pz, [0, ny, 0], px, -pz));
        }
        for (let i = 0; i < seg; i++) {
          const a = ring[i];
          const c = ring[(i + 1) % seg];
          if (ny > 0) b.idx.push3(center, c, a);
          else b.idx.push3(center, a, c);
        }
      }
    }
  }

  /** Horizontal cylinder along X (water heater tanks, pipes), centred at (cx, cy, cz). */
  cylX(b: Bucket, cx: number, cy: number, cz: number, r: number, length: number, seg = 8): void {
    const x0 = cx - length / 2;
    const x1 = cx + length / 2;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const p = (a: number, x: number): V3 => [x, cy + Math.cos(a) * r, cz + Math.sin(a) * r];
      this.quad(b, p(a0, x0), p(a1, x0), p(a1, x1), p(a0, x1), [0, Math.cos(am), Math.sin(am)], [[x0, a0 * r], [x0, a1 * r], [x1, a1 * r], [x1, a0 * r]]);
    }
    for (const [x, nx] of [[x0, -1], [x1, 1]] as const) {
      const c = this.vert(b, x, cy, cz, [nx, 0, 0], cz, cy);
      const ring: number[] = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        ring.push(this.vert(b, x, cy + Math.cos(a) * r, cz + Math.sin(a) * r, [nx, 0, 0], cz + Math.sin(a) * r, cy + Math.cos(a) * r));
      }
      for (let i = 0; i < seg; i++) {
        const a = ring[i];
        const d = ring[(i + 1) % seg];
        if (nx > 0) b.idx.push3(c, a, d);
        else b.idx.push3(c, d, a);
      }
    }
  }

  /** A sloped flat panel: a rectangle w (along x) × l, tilted `tilt` radians up towards -z, bottom edge centred at (cx, y, cz). Two-sided box of thickness t. */
  tiltedPanel(b: Bucket, cx: number, y: number, cz: number, w: number, l: number, tilt: number, t = 0.05): void {
    const up = Math.sin(tilt) * l;
    const back = Math.cos(tilt) * l;
    const n: V3 = vnorm([0, Math.cos(tilt), Math.sin(tilt)]);
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const a: V3 = [x0, y + t, cz];
    const bb: V3 = [x1, y + t, cz];
    const c: V3 = [x1, y + up + t, cz - back];
    const d: V3 = [x0, y + up + t, cz - back];
    this.quad(b, a, bb, c, d, n, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const m = (p: V3): V3 => [p[0], p[1] - t, p[2]];
    this.quad(b, m(a), m(d), m(c), m(bb), [-n[0], -n[1], -n[2]], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  }

  /** A gable prism (pitched roof): ridge along x, eaves at y, ridge at y + rise, over x0..x1 × z0..z1. */
  gable(b: Bucket, x0: number, x1: number, z0: number, z1: number, y: number, rise: number, gableMat?: Bucket): void {
    const zm = (z0 + z1) / 2;
    const half = (z1 - z0) / 2;
    const slope = Math.hypot(half, rise);
    const nf = vnorm([0, half, rise]);
    const nb = vnorm([0, half, -rise]);
    this.quad(b, [x0, y, z1], [x1, y, z1], [x1, y + rise, zm], [x0, y + rise, zm], nf, [[x0, 0], [x1, 0], [x1, slope], [x0, slope]]);
    this.quad(b, [x1, y, z0], [x0, y, z0], [x0, y + rise, zm], [x1, y + rise, zm], nb, [[-x1, 0], [-x0, 0], [-x0, slope], [-x1, slope]]);
    const g = gableMat ?? b;
    for (const [x, nx] of [[x0, -1], [x1, 1]] as const) {
      const i0 = this.vert(g, x, y, z0, [nx, 0, 0], nx > 0 ? -z0 : z0, y);
      const i1 = this.vert(g, x, y, z1, [nx, 0, 0], nx > 0 ? -z1 : z1, y);
      const i2 = this.vert(g, x, y + rise, zm, [nx, 0, 0], nx > 0 ? -zm : zm, y + rise);
      if (nx > 0) g.idx.push3(i0, i2, i1);
      else g.idx.push3(i0, i1, i2);
    }
  }

  /** A hip roof over x0..x1 × z0..z1 (all four sides slope), eaves at y. */
  hip(b: Bucket, x0: number, x1: number, z0: number, z1: number, y: number, rise: number): void {
    const w = x1 - x0;
    const d = z1 - z0;
    const inset = Math.min(w, d) / 2;
    const r0 = x0 + inset;
    const r1 = x1 - inset;
    const zm = (z0 + z1) / 2;
    const top = y + rise;
    const ridge0: V3 = [Math.min(r0, (x0 + x1) / 2), top, zm];
    const ridge1: V3 = [Math.max(r1, (x0 + x1) / 2), top, zm];
    const sl = Math.hypot(inset, rise);
    // front / back trapezoids
    this.quad(b, [x0, y, z1], [x1, y, z1], ridge1, ridge0, vnorm([0, inset, rise]), [[x0, 0], [x1, 0], [ridge1[0], sl], [ridge0[0], sl]]);
    this.quad(b, [x1, y, z0], [x0, y, z0], ridge0, ridge1, vnorm([0, inset, -rise]), [[-x1, 0], [-x0, 0], [-ridge0[0], sl], [-ridge1[0], sl]]);
    // side triangles
    const tri = (a: V3, c: V3, e: V3, n: V3) => {
      const i0 = this.vert(b, a[0], a[1], a[2], n, a[2], 0);
      const i1 = this.vert(b, c[0], c[1], c[2], n, c[2], 0);
      const i2 = this.vert(b, e[0], e[1], e[2], n, e[2], sl);
      const fn = vcross(vsub(c, a), vsub(e, a));
      if (vdot(fn, n) >= 0) b.idx.push3(i0, i1, i2);
      else b.idx.push3(i0, i2, i1);
    };
    tri([x0, y, z0], [x0, y, z1], ridge0, vnorm([-rise, inset, 0]));
    tri([x1, y, z1], [x1, y, z0], ridge1, vnorm([rise, inset, 0]));
  }

  /** Move everything built so far (and the anchor boxes) by (dx, dz). */
  shift(dx: number, dz: number): void {
    if (!dx && !dz) return;
    for (const b of this.buckets.values()) {
      for (let i = 0; i < b.pos.length; i += 3) {
        b.pos.a[i] += dx;
        b.pos.a[i + 2] += dz;
      }
    }
    for (const bx of this.boxes) {
      bx.x += dx;
      bx.z += dz;
    }
  }

  /** Turn the buffers into meshes: `lod-near` and `lod-far` groups under one root. */
  toObject(name: string): THREE.Group {
    const root = new THREE.Group();
    root.name = name;
    const near = new THREE.Group();
    near.name = 'lod-near';
    const far = new THREE.Group();
    far.name = 'lod-far';
    far.visible = false;
    root.add(near, far);
    for (const b of this.buckets.values()) {
      if (!b.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos.used, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm.used, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv.used, 2));
      for (const [name, at] of b.extra) g.setAttribute(name, new THREE.Float32BufferAttribute(at.data.used, at.size));
      const n = b.pos.length / 3;
      g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(b.idx.used, 1) : new THREE.Uint16BufferAttribute(b.idx.used, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const mk = (parent: THREE.Group) => {
        const m = new THREE.Mesh(g, b.mat);
        m.castShadow = b.cast && !b.mat.transparent;
        m.receiveShadow = true;
        parent.add(m);
      };
      if (b.lod === 'near' || b.lod === 'both') mk(near);
      if (b.lod === 'far' || b.lod === 'both') mk(far);
    }
    return root;
  }
}

export { UP, vcross, vnorm, vsub, vdot };

// ---- templates ------------------------------------------------------------------------------------

const MAX_TEMPLATES = 400;
const templates = new Map<string, THREE.Group>();

/**
 * Build (once per key) and hand out a cheap clone that shares geometry and materials. City buildings
 * are `noBake` catalog items: they make their own few meshes (with extra vertex attributes the shared
 * bake would drop) and keep every size they were built at – a filled district uses a limited set of
 * sizes over and over.
 */
export function cityTemplate(key: string, make: () => THREE.Group): THREE.Group {
  let t = templates.get(key);
  if (!t) {
    t = make();
    if (templates.size >= MAX_TEMPLATES) {
      const first = templates.keys().next().value;
      if (first !== undefined) templates.delete(first);
    }
    templates.set(key, t);
  } else {
    // most recently used last
    templates.delete(key);
    templates.set(key, t);
  }
  return t.clone(true);
}
