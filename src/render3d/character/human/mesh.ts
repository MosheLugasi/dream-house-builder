/**
 * Mesh toolkit for the realistic characters: a growable skinned triangle mesh with several levels of detail
 * that share their vertices (`WMesh`), cutting a mesh along an iso-line of a scalar field (marching
 * triangles: clean hems and necklines), hem rims, and conversion into three.js geometries whose LODs share
 * one set of attributes (switching the level only swaps the index).
 */
import * as THREE from 'three';

export type V3 = [number, number, number];

/** A vertex during assembly. `key` identifies the source point: equal keys share one smoothed normal. */
export interface WVert {
  p: V3;
  n: V3;
  uv: [number, number];
  /** bone, weight × 4 */
  si: [number, number, number, number];
  sw: [number, number, number, number];
  key: number;
}

export class WMesh {
  readonly v: WVert[] = [];
  /** triangle lists per level of detail */
  readonly lods: number[][];
  /** triangle list → material group (per level, parallel to `lods`, one entry per triangle) */
  readonly grp: number[][];

  constructor(levels = 3) {
    this.lods = Array.from({ length: levels }, () => []);
    this.grp = Array.from({ length: levels }, () => []);
  }

  add(v: WVert): number {
    this.v.push(v);
    return this.v.length - 1;
  }

  tri(level: number, a: number, b: number, c: number, group = 0): void {
    this.lods[level].push(a, b, c);
    this.grp[level].push(group);
  }

  /** Recompute normals from the finest level; vertices with equal keys share the averaged normal. */
  computeNormals(level = 0, keepRim = false): void {
    const acc = new Map<number, V3>();
    const t = this.lods[level];
    for (let i = 0; i < t.length; i += 3) {
      const a = this.v[t[i]].p;
      const b = this.v[t[i + 1]].p;
      const c = this.v[t[i + 2]].p;
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      for (const k of [t[i], t[i + 1], t[i + 2]]) {
        const key = this.v[k].key;
        const s = acc.get(key);
        if (s) {
          s[0] += n[0];
          s[1] += n[1];
          s[2] += n[2];
        } else acc.set(key, [n[0], n[1], n[2]]);
      }
    }
    for (const v of this.v) {
      if (keepRim && v.key < 0) continue;
      const s = acc.get(v.key);
      if (!s) continue;
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      v.n = [s[0] / l, s[1] / l, s[2] / l];
    }
  }
}

/** Weighted blend of two skin weight sets (keeps the 4 strongest). */
export function mixWeights(a: WVert, b: WVert, t: number): Pick<WVert, 'si' | 'sw'> {
  const m = new Map<number, number>();
  for (let k = 0; k < 4; k++) {
    if (a.sw[k] > 0) m.set(a.si[k], (m.get(a.si[k]) ?? 0) + a.sw[k] * (1 - t));
    if (b.sw[k] > 0) m.set(b.si[k], (m.get(b.si[k]) ?? 0) + b.sw[k] * t);
  }
  const list = [...m].sort((x, y) => y[1] - x[1]).slice(0, 4);
  const sum = list.reduce((s, e) => s + e[1], 0) || 1;
  const si: [number, number, number, number] = [0, 0, 0, 0];
  const sw: [number, number, number, number] = [0, 0, 0, 0];
  list.forEach(([bone, w], i) => {
    si[i] = bone;
    sw[i] = w / sum;
  });
  return { si, sw };
}

function lerpVert(a: WVert, b: WVert, t: number, key: number): WVert {
  const L = (x: number, y: number) => x + (y - x) * t;
  const n: V3 = [L(a.n[0], b.n[0]), L(a.n[1], b.n[1]), L(a.n[2], b.n[2])];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return {
    p: [L(a.p[0], b.p[0]), L(a.p[1], b.p[1]), L(a.p[2], b.p[2])],
    n: [n[0] / l, n[1] / l, n[2] / l],
    uv: [L(a.uv[0], b.uv[0]), L(a.uv[1], b.uv[1])],
    ...mixWeights(a, b, t),
    key,
  };
}

/**
 * Keep the part of a mesh where `field > 0`, cutting triangles exactly along the zero line.
 * `src` vertices + triangle lists per level → a new `WMesh` (vertices shared between the levels).
 */
export function cutMesh(src: WVert[], lods: ArrayLike<number>[], field: (i: number) => number, group?: (a: number, b: number, c: number) => number): WMesh {
  const out = new WMesh(lods.length);
  const f = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) f[i] = field(i);
  const map = new Int32Array(src.length).fill(-1);
  const keep = (i: number) => {
    if (map[i] < 0) map[i] = out.add({ ...src[i] });
    return map[i];
  };
  const edges = new Map<number, number>();
  const cut = (i: number, j: number) => {
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const k = lo * 1048576 + hi;
    let v = edges.get(k);
    if (v === undefined) {
      const t = f[lo] / (f[lo] - f[hi]);
      // a key of its own, shared by every triangle that meets this edge (negative: never equal to a source key)
      v = out.add(lerpVert(src[lo], src[hi], t, -1 - (src[lo].key * 7919 + src[hi].key)));
      edges.set(k, v);
    }
    return v;
  };
  lods.forEach((tris, level) => {
    for (let i = 0; i < tris.length; i += 3) {
      const ids = [tris[i], tris[i + 1], tris[i + 2]];
      const inside = ids.map((k) => f[k] > 0);
      const n = inside.filter(Boolean).length;
      if (n === 0) continue;
      const g = group ? group(ids[0], ids[1], ids[2]) : 0;
      if (n === 3) {
        out.tri(level, keep(ids[0]), keep(ids[1]), keep(ids[2]), g);
        continue;
      }
      // rotate so that the odd one out is first
      let r = 0;
      if (n === 1) r = inside.indexOf(true);
      else r = inside.indexOf(false);
      const a = ids[r];
      const b = ids[(r + 1) % 3];
      const c = ids[(r + 2) % 3];
      if (n === 1) {
        // a inside, b and c outside
        out.tri(level, keep(a), cut(a, b), cut(a, c), g);
      } else {
        // a outside, b and c inside
        const ab = cut(a, b);
        const ac = cut(a, c);
        out.tri(level, ab, keep(b), keep(c), g);
        out.tri(level, ab, keep(c), ac, g);
      }
    }
  });
  return out;
}

/**
 * Boundary edges (used by one triangle) of a level, as directed edges in triangle order.
 */
export function boundaryEdges(tris: number[]): [number, number][] {
  const count = new Map<number, number>();
  const dir = new Map<number, [number, number]>();
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[i + e];
      const b = tris[i + ((e + 1) % 3)];
      const k = Math.min(a, b) * 1048576 + Math.max(a, b);
      count.set(k, (count.get(k) ?? 0) + 1);
      dir.set(k, [a, b]);
    }
  }
  const out: [number, number][] = [];
  for (const [k, c] of count) if (c === 1) out.push(dir.get(k)!);
  return out;
}

/**
 * Give the open edges of a garment a thickness: a strip folding inwards (towards -normal) by `depth`.
 * Uses the boundary of level 0 for every level whose triangles reach those vertices.
 */
export function addRims(m: WMesh, depth: number, group = 0): void {
  const at = (i: number) => m.v[i].p.map((x) => Math.round(x * 1e5)).join(',');
  for (let level = 0; level < m.lods.length; level++) {
    // open edges of uv seams (the same edge, the other way round, on the other side) are not edges of the fabric
    const all = boundaryEdges(m.lods[level]);
    const seen = new Set(all.map(([a, b]) => `${at(a)}|${at(b)}`));
    const edges = all.filter(([a, b]) => !seen.has(`${at(b)}|${at(a)}`));
    const inner = new Map<number, number>();
    const innerOf = (i: number) => {
      let j = inner.get(i);
      if (j === undefined) {
        const v = m.v[i];
        j = m.add({ ...v, p: [v.p[0] - v.n[0] * depth, v.p[1] - v.n[1] * depth, v.p[2] - v.n[2] * depth], key: -2_000_000 - i });
        inner.set(i, j);
      }
      return j;
    };
    for (const [a, b] of edges) {
      // the strip continues the surface's winding: (b, a) on the outside edge → inner copies
      const ai = innerOf(a);
      const bi = innerOf(b);
      m.tri(level, b, a, ai, group);
      m.tri(level, b, ai, bi, group);
    }
  }
}

/** Groups of a part: material key per group index. */
export interface PartGeometry {
  /** one geometry per level of detail (null = nothing to draw at that level) */
  lods: (THREE.BufferGeometry | null)[];
  /** material key of every group (geometry.groups[i].materialIndex = i) */
  mats: string[];
  triangles: number[];
}

/**
 * Convert to geometries (one per level) sharing their attributes. Triangles are sorted by group; `mats` names the
 * material of each group index used.
 */
export function toGeometry(m: WMesh, mats: string[]): PartGeometry {
  const n = m.v.length;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const si = new Uint8Array(n * 4);
  const sw = new Uint8Array(n * 4);
  m.v.forEach((v, i) => {
    pos.set(v.p, i * 3);
    nrm.set(v.n, i * 3);
    uv.set(v.uv, i * 2);
    let acc = 0;
    for (let k = 0; k < 4; k++) {
      si[i * 4 + k] = v.si[k];
      const q = k === 3 ? Math.max(0, 255 - acc) : Math.round(v.sw[k] * 255);
      sw[i * 4 + k] = q;
      acc += q;
    }
  });
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nrm, 3),
    uv: new THREE.BufferAttribute(uv, 2),
    skinIndex: new THREE.BufferAttribute(si, 4),
    skinWeight: new THREE.BufferAttribute(sw, 4, true),
  };
  const lods: (THREE.BufferGeometry | null)[] = [];
  const triangles: number[] = [];
  for (let level = 0; level < m.lods.length; level++) {
    const t = m.lods[level];
    const g = m.grp[level];
    if (!t.length) {
      lods.push(null);
      triangles.push(0);
      continue;
    }
    const geo = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(attrs)) geo.setAttribute(k, a);
    const order: number[][] = mats.map(() => []);
    for (let i = 0; i < g.length; i++) order[Math.min(g[i], mats.length - 1)].push(t[i * 3], t[i * 3 + 1], t[i * 3 + 2]);
    const index: number[] = [];
    order.forEach((list, gi) => {
      if (!list.length) return;
      geo.addGroup(index.length, list.length, gi);
      for (const x of list) index.push(x);
    });
    geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
    lods.push(geo);
    triangles.push(index.length / 3);
  }
  return { lods, mats, triangles };
}
