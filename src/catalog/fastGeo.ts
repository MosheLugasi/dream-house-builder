import * as THREE from 'three';
import { markSolid } from './flush';

/**
 * The three things every catalog item is made of – boxes, boxes with rounded edges and the merging of an
 * item's meshes – written straight into their arrays. They give the very triangles three's `BoxGeometry` and
 * `RoundedBoxGeometry` and a clone / `applyMatrix4` / `mergeGeometries` chain give (tests/fastGeo.test.ts),
 * but a neighborhood is a hundred thousand of them, built while the player waits at the door: the detour over
 * plain arrays, `Vector3` objects and copies of copies was a third of the time to get in on a slow computer.
 */

type Arr = Float32Array<ArrayBuffer>;

const floats = (g: THREE.BufferGeometry, name: string, a: Arr, size: number): void => void g.setAttribute(name, new THREE.BufferAttribute(a, size));

/* ------------------------------------------------------------------ boxes */

let unit: { p: Arr; n: Arr; uv: Arr; i: Uint16Array<ArrayBuffer> } | null = null;

/** `new THREE.BoxGeometry(w, h, d)` */
export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  if (!unit) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const of = (k: string): Arr => g.attributes[k].array as Arr;
    unit = { p: of('position'), n: of('normal'), uv: of('uv'), i: g.index!.array as Uint16Array<ArrayBuffer> };
  }
  const p = new Float32Array(72);
  for (let i = 0; i < 72; i += 3) {
    p[i] = unit.p[i] * w;
    p[i + 1] = unit.p[i + 1] * h;
    p[i + 2] = unit.p[i + 2] * d;
  }
  const g = new THREE.BufferGeometry();
  floats(g, 'position', p, 3);
  floats(g, 'normal', unit.n.slice(), 3);
  floats(g, 'uv', unit.uv.slice(), 2);
  g.setIndex(new THREE.BufferAttribute(unit.i.slice(), 1));
  // (its half sizes, for `flush.ts`: known here, a loop over the vertices later)
  markSolid(g, w / 2, h / 2, d / 2);
  return g;
}

/**
 * What a rounded box of any size has in common with the others of its number of segments: per vertex the
 * direction it lies in from its corner's centre, the corner, and for u and v how far along its edge's arc it
 * is (a: share of the arc's room in the texture, b: 1 beyond the flat middle, c, k: `c + k * …`).
 */
interface Rounded {
  n: Float64Array;
  corner: Int8Array;
  arc: Float64Array;
  far: Uint8Array;
}
const rounded = new Map<number, Rounded>();

/** per side: the axis facing out, then for u and v the axis along, the axis across it and whether it runs backwards */
const SIDES: ReadonlyArray<[number, number, [number, number, boolean], [number, number, boolean]]> = [
  [0, 1, [2, 1, false], [1, 2, true]],
  [0, -1, [2, 1, true], [1, 2, true]],
  [1, 1, [0, 2, true], [2, 0, false]],
  [1, -1, [0, 2, true], [2, 0, true]],
  [2, 1, [0, 1, true], [1, 0, true]],
  [2, -1, [0, 1, false], [1, 0, true]],
];

function roundedTemplate(seg: number): Rounded {
  let t = rounded.get(seg);
  if (t) return t;
  const total = seg * 2 + 1;
  const g = new THREE.BoxGeometry(1, 1, 1, total, total, total).toNonIndexed();
  const p = g.attributes.position.array;
  const count = p.length / 3;
  t = { n: new Float64Array(p.length), corner: new Int8Array(p.length), arc: new Float64Array(count * 2), far: new Uint8Array(count * 2) };
  const half = 0.5 / total;
  const v = new THREE.Vector3();
  const out = new THREE.Vector3();
  const flat = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromArray(p, i * 3);
    for (let c = 0; c < 3; c++) t.corner[i * 3 + c] = Math.sign(v.getComponent(c));
    v.set(v.x - Math.sign(v.x) * half, v.y - Math.sign(v.y) * half, v.z - Math.sign(v.z) * half).normalize();
    v.toArray(t.n, i * 3);
    const [axis, dir, ...uv] = SIDES[Math.floor((i * 6) / count)];
    out.set(0, 0, 0).setComponent(axis, dir);
    for (let k = 0; k < 2; k++) {
      const [along, across] = uv[k as 0 | 1] as [number, number, boolean];
      flat.copy(v).setComponent(across, 0).normalize();
      t.arc[i * 2 + k] = 1 - flat.angleTo(out) / (Math.PI / 4);
      t.far[i * 2 + k] = Math.sign(flat.getComponent(along)) === 1 ? 0 : 1;
    }
  }
  rounded.set(seg, t);
  return t;
}

/** `new RoundedBoxGeometry(w, h, d, seg, r)` (without an index, as that one) */
export function roundedBox(w: number, h: number, d: number, seg: number, r: number): THREE.BufferGeometry {
  r = Math.min(w / 2, h / 2, d / 2, r);
  if (seg < 1) return boxGeo(1, 1, 1);
  const t = roundedTemplate(seg);
  const size = [w, h, d];
  const inner = [w / 2 - r, h / 2 - r, d / 2 - r];
  const count = t.n.length / 3;
  const p = new Float32Array(count * 3);
  const n = new Float32Array(t.n);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < p.length; i += 3) {
    p[i] = inner[0] * t.corner[i] + t.n[i] * r;
    p[i + 1] = inner[1] * t.corner[i + 1] + t.n[i + 1] * r;
    p[i + 2] = inner[2] * t.corner[i + 2] + t.n[i + 2] * r;
  }
  // the texture runs over the arc, the flat middle and the other arc, in proportion to their lengths
  const arc = (2 * Math.PI * r) / 4;
  const per = count / 6;
  for (let s = 0; s < 6; s++) {
    for (let k = 0; k < 2; k++) {
      const [along, , back] = SIDES[s][2 + k] as [number, number, boolean];
      const mid = Math.max(size[along] - 2 * r, 0);
      const share = (0.5 * arc) / (arc + mid);
      const lead = mid / (arc + mid) + share;
      for (let j = (s * per) * 2 + k, end = ((s + 1) * per) * 2; j < end; j += 2) {
        const at = t.far[j] ? lead + share * (1 - t.arc[j]) : t.arc[j] * share;
        uv[j] = back ? 1 - at : at;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  floats(g, 'position', p, 3);
  floats(g, 'normal', n, 3);
  floats(g, 'uv', uv, 2);
  markSolid(g, w / 2, h / 2, d / 2);
  return g;
}

/* ------------------------------------------------------------------ merging */

/** a mesh to merge: its geometry and where it stands */
export interface Placed {
  geo: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

const plain = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, size: number): boolean =>
  !!a && !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && (a as THREE.BufferAttribute).array instanceof Float32Array && a.itemSize === size;

/** Can `mergePlaced` take it (ordinary float attributes; no uv is fine)? */
export function mergeable(g: THREE.BufferGeometry): boolean {
  return plain(g.attributes.position as THREE.BufferAttribute, 3) && plain(g.attributes.normal as THREE.BufferAttribute, 3) && (!g.attributes.uv || plain(g.attributes.uv as THREE.BufferAttribute, 2));
}

const normalMatrix = new THREE.Matrix3();

/** One geometry (position, normal, uv; no index) of them all, in place; mirrored ones keep facing out. With its bounds. */
export function mergePlaced(list: readonly Placed[]): THREE.BufferGeometry {
  let count = 0;
  for (const { geo } of list) count += geo.index ? geo.index.count : geo.attributes.position.count;
  const P = new Float32Array(count * 3);
  const N = new Float32Array(count * 3);
  const T = new Float32Array(count * 2);
  let at = 0;
  for (const { geo, matrix } of list) {
    const p = geo.attributes.position.array;
    const n = geo.attributes.normal.array;
    const uv = geo.attributes.uv?.array;
    const index = geo.index?.array;
    const m = geo.index ? geo.index.count : geo.attributes.position.count;
    const e = matrix.elements;
    const r = normalMatrix.getNormalMatrix(matrix).elements;
    const flip = matrix.determinant() < 0;
    for (let k = 0; k < m; k++) {
      // (mirrored: the triangle's second and third corner change places)
      const c = flip && k - (k % 3) + 2 < m ? (k % 3 === 1 ? k + 1 : k % 3 === 2 ? k - 1 : k) : k;
      const i = index ? index[c] : c;
      const o = (at + k) * 3;
      const x = p[i * 3];
      const y = p[i * 3 + 1];
      const z = p[i * 3 + 2];
      P[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const a = n[i * 3];
      const b = n[i * 3 + 1];
      const d = n[i * 3 + 2];
      const nx = r[0] * a + r[3] * b + r[6] * d;
      const ny = r[1] * a + r[4] * b + r[7] * d;
      const nz = r[2] * a + r[5] * b + r[8] * d;
      const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      N[o] = nx * l;
      N[o + 1] = ny * l;
      N[o + 2] = nz * l;
      if (uv) {
        T[(at + k) * 2] = uv[i * 2];
        T[(at + k) * 2 + 1] = uv[i * 2 + 1];
      }
    }
    at += m;
  }
  const g = new THREE.BufferGeometry();
  floats(g, 'position', P, 3);
  floats(g, 'normal', N, 3);
  floats(g, 'uv', T, 2);
  bounds(g);
  return g;
}

/** `computeBoundingBox` + `computeBoundingSphere` for plain positions */
export function bounds(g: THREE.BufferGeometry): void {
  const p = g.attributes.position.array;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const c = box.getCenter(new THREE.Vector3());
  let most = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - c.x;
    const y = p[i + 1] - c.y;
    const z = p[i + 2] - c.z;
    const q = x * x + y * y + z * z;
    if (q > most) most = q;
  }
  g.boundingBox = box;
  g.boundingSphere = new THREE.Sphere(c, Math.sqrt(most));
}
