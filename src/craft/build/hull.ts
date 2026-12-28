/**
 * The skin of a design as geometry: the lofted body with its rounded ends, the opening of the cockpit and the
 * wheel arches, and the glass house on top. Pure geometry (metres; the body's own coordinates of `design.ts`).
 */
import * as THREE from 'three';
import type { BodyDesign, CraftDesign } from '../design';
import { clamp } from '../design';
import { cabinHalf, cabinSpan, cornerOf, sectionAt, sectionRing, sectionZ, tOf, zOf, type Section } from '../shape';

export type V3 = [number, number, number];

/** a wheel that sits inside the body: the hole round it */
export interface Well {
  z: number;
  y: number;
  R: number;
  /** pairs: everything further out than this; a wheel in the middle: everything closer than `half` */
  xin: number;
  half: number;
}

export interface Opening {
  z0: number;
  z1: number;
  /** half width */
  x: number;
}

/** The body's surface: where it is, seen from the side, from above… */
export class Surface {
  readonly n: number;
  constructor(readonly b: BodyDesign) {
    this.n = cornerOf(b.round);
  }
  at(z: number): Section {
    return sectionZ(this.b, z);
  }
  /** half width at a height above the ground (0 = above or below the body) */
  half(z: number, y: number): number {
    if (Math.abs(z) > this.b.len / 2) return 0;
    const s = this.at(z);
    const h = (s.hi - s.lo) / 2;
    const k = Math.abs(y - this.b.y - (s.hi + s.lo) / 2) / h;
    return k >= 1 ? 0 : s.w * (1 - k ** this.n) ** (1 / this.n);
  }
  /** height of the upper / lower skin above the ground at (x, z) */
  deck(z: number, x: number): number {
    return this.edge(z, x, 1);
  }
  belly(z: number, x: number): number {
    return this.edge(z, x, -1);
  }
  private edge(z: number, x: number, up: 1 | -1): number {
    const s = this.at(z);
    const h = (s.hi - s.lo) / 2;
    const k = Math.min(1, Math.abs(x) / s.w);
    return this.b.y + (s.hi + s.lo) / 2 + up * h * (1 - k ** this.n) ** (1 / this.n);
  }
  /** texture place of a point of the upper skin */
  uvTop(z: number, x: number): [number, number] {
    const s = this.at(z);
    const v = Math.min(0.24, Math.abs(x) / Math.max(0.2, sectionRing(s, this.b.round)));
    return [clamp(tOf(this.b, z), 0.002, 0.998), x >= 0 ? v : 1 - v];
  }
  /** the nose and tail are domes: how deep, how round */
  dome(end: 0 | 1): { depth: number; q: number } {
    const s = sectionAt(this.b.st, end);
    const size = Math.min(2 * s.w, s.hi - s.lo);
    return { depth: Math.max(0.012, (0.05 + 0.4 * this.b.round ** 1.6) * size), q: 2 + 12 * (1 - this.b.round) ** 1.6 };
  }
  /** z of the end face at (x, y above the ground) */
  face(end: 0 | 1, x: number, y: number): number {
    const s = sectionAt(this.b.st, end);
    const { depth, q } = this.dome(end);
    const h = (s.hi - s.lo) / 2;
    const r = Math.min(1, ((Math.abs(x) / s.w) ** this.n + (Math.abs(y - this.b.y - (s.hi + s.lo) / 2) / h) ** this.n) ** (1 / this.n));
    return (end ? 1 : -1) * (this.b.len / 2 + depth * (1 - r ** q) ** (1 / q));
  }
}

class Mesher {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    const l = Math.hypot(nx, ny, nz) || 1;
    this.pos.push(x, y, z);
    this.nor.push(nx / l, ny / l, nz / l);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

/** A sheet through a grid of points; normals by the grid itself, facing `out`. */
export function sheet(nu: number, nv: number, at: (u: number, v: number) => V3, uv: (p: V3, u: number, v: number) => [number, number] = (_p, u, v) => [u, v], flip = false): THREE.BufferGeometry {
  const m = new Mesher();
  const e = 1e-3;
  const row: number[][] = [];
  const s = flip ? -1 : 1;
  for (let i = 0; i <= nu; i++) {
    row.push([]);
    for (let j = 0; j <= nv; j++) {
      const u = i / nu;
      const v = j / nv;
      const p = at(u, v);
      const a = at(Math.min(1, u + e), v);
      const b = at(Math.max(0, u - e), v);
      const c = at(u, Math.min(1, v + e));
      const d = at(u, Math.max(0, v - e));
      const [ax, ay, az] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const [bx, by, bz] = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      const [t0, t1] = uv(p, u, v);
      row[i].push(m.vert(p[0], p[1], p[2], s * (ay * bz - az * by), s * (az * bx - ax * bz), s * (ax * by - ay * bx), t0, t1));
    }
  }
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const [a, b, c, d] = [row[i][j], row[i + 1][j], row[i][j + 1], row[i + 1][j + 1]];
      if (flip) {
        m.tri(a, c, b);
        m.tri(b, c, d);
      } else {
        m.tri(a, b, c);
        m.tri(b, d, c);
      }
    }
  return m.geometry();
}

const TOP = 6;
const SIDE = 24;
const DENSE = 64;

/** where the cockpit is cut out of the upper skin (null = nowhere) */
export function openingOf(d: CraftDesign, sf: Surface): Opening | null {
  if (d.cabin.kind === 'saddle' || d.cabin.kind === 'none') return null;
  const { z0, z1 } = cabinSpan(d.body, d.cabin);
  let x = cabinHalf(d) * (d.cabin.kind === 'open' ? 0.94 : 0.9);
  for (let i = 0; i <= 4; i++) x = Math.min(x, sf.at(z0 + ((z1 - z0) * i) / 4).w * 0.93);
  // (a board with no depth has no room to sit in)
  const mid = sf.at(d.cabin.z);
  if (mid.hi - mid.lo < 0.24 || x < 0.17) return null;
  const pad = d.cabin.kind === 'open' ? 0 : 0.05;
  return { z0: z0 + pad, z1: z1 - pad, x };
}

/** the holes round the wheels that sit inside the body */
export function wellsOf(d: CraftDesign, sf: Surface): Map<string, Well> {
  const out = new Map<string, Well>();
  for (const w of d.wheels) {
    const s = sf.at(w.z);
    if (Math.abs(w.z) > d.body.len / 2 + w.r * 0.8) continue;
    const top = w.r * 2;
    const R = w.r * (w.tyre === 'offroad' || w.tyre === 'fat' ? 1.2 : 1.13) + 0.025;
    if (d.body.y + s.lo > top + 0.02) continue;
    if (w.x > 0.02) {
      const inner = w.x - w.w / 2;
      let deep = 0;
      for (const k of [0.6, 0.9, 1.2, 1.5, 1.8]) deep = Math.max(deep, sf.half(clamp(w.z, -d.body.len / 2 + 0.02, d.body.len / 2 - 0.02), w.r * k));
      if (deep < inner + 0.01) continue;
      out.set(w.id, { z: w.z, y: w.r, R, xin: Math.max(0.03, inner - 0.05), half: 0 });
    } else out.set(w.id, { z: w.z, y: w.r, R, xin: 0, half: w.w / 2 + 0.04 });
  }
  return out;
}

const inWell = (w: Well, x: number, y: number, z: number) => (w.half ? Math.abs(x) < w.half : Math.abs(x) > w.xin) && Math.hypot(z - w.z, y - w.y) < w.R;

/** The skin itself. */
export function hullGeometry(sf: Surface, open: Opening | null, wells: readonly Well[]): THREE.BufferGeometry {
  const { b, n } = sf;
  const m = new Mesher();
  // ---- where the rings go: evenly, at the stations, at the edges of the cockpit and closely round the wheels
  const zs = new Set<number>();
  const add = (z: number) => {
    if (z > -b.len / 2 && z < b.len / 2) zs.add(Math.round(z * 1e3) / 1e3);
  };
  const N = Math.round(clamp(b.len * 9, 22, 60));
  for (let i = 0; i <= N; i++) zs.add(Math.round(zOf(b, i / N) * 1e3) / 1e3);
  if (open) {
    add(open.z0);
    add(open.z1);
  }
  for (const w of wells) for (let i = 0; i <= 12; i++) add(w.z - w.R * Math.cos((i / 12) * Math.PI));
  let rings = [...zs].sort((p, q) => p - q);
  const must = (z: number) => Math.abs(Math.abs(z) - b.len / 2) < 1e-6 || (open && (Math.abs(z - open.z0) < 6e-4 || Math.abs(z - open.z1) < 6e-4));
  rings = rings.filter((z, i) => must(z) || (z - rings[i - 1] > 0.018 && !(i + 1 < rings.length && must(rings[i + 1]) && rings[i + 1] - z < 0.018)));

  const K = TOP + SIDE;
  // first vertex of every ring's left and right half
  const start: Array<[number, number]> = [];
  const dead: boolean[] = [];
  for (const z of rings) {
    const t = tOf(b, z);
    const s = sectionAt(b.st, t);
    const e = 0.004;
    const s1 = sectionAt(b.st, Math.min(1, t + e));
    const s0 = sectionAt(b.st, Math.max(0, t - e));
    const dz = (Math.min(1, t + e) - Math.max(0, t - e)) * b.len;
    const h = (s.hi - s.lo) / 2;
    const mid = (s.hi + s.lo) / 2;
    const dw = (s1.w - s0.w) / dz;
    const dh = (s1.hi - s1.lo - s0.hi + s0.lo) / 2 / dz;
    const dm = (s1.hi + s1.lo - s0.hi - s0.lo) / 2 / dz;
    // the half outline, evenly by length
    const px: number[] = [];
    const py: number[] = [];
    const len: number[] = [0];
    for (let i = 0; i <= DENSE; i++) {
      const a = (i / DENSE) * Math.PI;
      const sn = Math.sin(a);
      const cs = Math.cos(a);
      px.push(sn ** (2 / n) * s.w * (i === DENSE ? 0 : 1));
      py.push(mid + Math.sign(cs) * Math.abs(cs) ** (2 / n) * h);
      if (i) len.push(len[i - 1] + Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]));
    }
    const total = len[DENSE];
    const xe = Math.min(open ? open.x : s.w * 0.55, s.w * 0.96);
    let k = 0;
    while (k < DENSE / 2 && px[k + 1] < xe) k++;
    const edge = len[k] + ((xe - px[k]) / Math.max(1e-6, px[k + 1] - px[k])) * (len[k + 1] - len[k]);
    const half = (side: 1 | -1) => {
      const first = m.pos.length / 3;
      let c = 0;
      for (let j = 0; j <= K; j++) {
        const at = j <= TOP ? (edge * j) / TOP : edge + ((total - edge) * (j - TOP)) / SIDE;
        while (c < DENSE - 1 && len[c + 1] < at) c++;
        const f = clamp((at - len[c]) / Math.max(1e-9, len[c + 1] - len[c]), 0, 1);
        let x = px[c] + (px[c + 1] - px[c]) * f;
        let y = py[c] + (py[c + 1] - py[c]) * f;
        let zz = z;
        // the edge of a wheel arch follows its circle
        const Y = y + b.y;
        const w = wells.find((o) => inWell(o, x, Y, z));
        // (a wheel in the middle pushes the belly up over itself)
        const over = w?.half ? w.y + Math.sqrt(Math.max(0, w.R ** 2 - (z - w.z) ** 2)) : 0;
        const dent = !!w?.half && over < sf.deck(z, x) - 0.015;
        if (dent) y = over - b.y;
        dead.push(!!w && !dent);
        if (w && !w.half) {
          const r = Math.hypot(z - w.z, Y - w.y) || 1e-3;
          const nz = w.z + ((z - w.z) / r) * w.R;
          const ny = w.y + ((Y - w.y) / r) * w.R;
          const nx = sf.half(nz, ny);
          if (nx > 0) {
            x = nx;
            y = ny - b.y;
            zz = nz;
          } else zz = nz;
        }
        const kx = Math.min(1, x / s.w);
        const ky = Math.min(1, Math.abs(y - mid) / h);
        const nx = kx ** (n - 1) / s.w;
        const sy = y >= mid ? 1 : -1;
        const nny = (ky ** (n - 1) / h) * sy;
        const nzz = -(kx ** n * dw) / s.w - (ky ** (n - 1) * (sy * dm)) / h - (ky ** n * dh) / h;
        const v = (at / total) * 0.5;
        m.vert(side * x, y + b.y, zz, side * nx, nny, nzz, clamp(tOf(b, zz), 0.002, 0.998), side > 0 ? v : 1 - v);
      }
      return first;
    };
    start.push([half(1), half(-1)]);
  }
  for (let i = 0; i + 1 < rings.length; i++) {
    const z = (rings[i] + rings[i + 1]) / 2;
    const gap = open && z > open.z0 && z < open.z1;
    for (const h of [0, 1] as const)
      for (let j = gap ? TOP : 0; j < K; j++) {
        const a = start[i][h] + j;
        const c = start[i + 1][h] + j;
        if (dead[a] && dead[a + 1] && dead[c] && dead[c + 1]) continue;
        if (h === 0) {
          m.tri(a, c, a + 1);
          m.tri(c, c + 1, a + 1);
        } else {
          m.tri(a, a + 1, c);
          m.tri(c, a + 1, c + 1);
        }
      }
  }
  // ---- the ends
  for (const end of [0, 1] as const) {
    const s = sectionAt(b.st, end);
    const { depth, q } = sf.dome(end);
    const dir = end ? 1 : -1;
    const ring = start[end ? rings.length - 1 : 0];
    const h = (s.hi - s.lo) / 2;
    const mid = b.y + (s.hi + s.lo) / 2;
    const steps = [1, 0.985, 0.94, 0.84, 0.66, 0.38, 0.0];
    const rows: Array<[number[], number[]]> = [];
    for (const k of steps) {
      const row: [number[], number[]] = [[], []];
      for (const side of [0, 1] as const)
        for (let j = 0; j <= K; j++) {
          const p = (ring[side] + j) * 3;
          const x = m.pos[p] * k;
          const y = mid + (m.pos[p + 1] - mid) * k;
          const g = (1 - k ** q) ** (1 / q);
          const kx = Math.min(1, Math.abs(m.pos[p]) / s.w);
          const ky = Math.min(1, Math.abs(m.pos[p + 1] - mid) / h);
          const f = k ** (q - 1);
          row[side].push(
            m.vert(x, y, dir * (b.len / 2 + depth * g), (Math.sign(m.pos[p]) * kx ** (n - 1) * f) / s.w, (Math.sign(m.pos[p + 1] - mid) * ky ** (n - 1) * f) / h, (dir * g ** (q - 1)) / depth, m.uv[(ring[side] + j) * 2], m.uv[(ring[side] + j) * 2 + 1]),
          );
        }
      rows.push(row);
    }
    for (let r = 0; r + 1 < rows.length; r++)
      for (const side of [0, 1] as const)
        for (let j = 0; j < K; j++) {
          const [a, a1] = [rows[r][side][j], rows[r][side][j + 1]];
          const [c, c1] = [rows[r + 1][side][j], rows[r + 1][side][j + 1]];
          if ((side === 0) === (end === 1)) {
            m.tri(a, c, a1);
            m.tri(c, c1, a1);
          } else {
            m.tri(a, a1, c);
            m.tri(c, a1, c1);
          }
        }
  }
  return m.geometry();
}

/**
 * A wing over a wheel that stands higher or further out than the body does there: a painted bulge that grows out of
 * the body in front of the wheel and goes back into it behind.
 * @param xo how far out it has to reach to cover the wheel
 */
export function fenderGeometry(sf: Surface, w: Well, xo: number, side: 1 | -1): { shell: THREE.BufferGeometry; under: THREE.BufferGeometry; edge: V3[] } | null {
  const body = (a: number) => sf.half(w.z + Math.cos(a) * w.R, w.y + Math.sin(a) * w.R);
  let a0 = Infinity;
  let a1 = -Infinity;
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI;
    if (body(a) < xo - 0.004) {
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
    }
  }
  if (a1 - a0 < 0.12) return null;
  a0 = Math.max(0.02, a0 - 0.14);
  a1 = Math.min(Math.PI - 0.02, a1 + 0.14);
  // (its ends run into the body)
  const out = (u: number) => {
    const a = a0 + (a1 - a0) * u;
    const k = clamp(Math.min(u, 1 - u) * 5, 0, 1);
    const near = Math.max(w.xin + 0.02, Math.min(xo, body(a) - 0.01));
    return near + (xo - near) * Math.sin((k * Math.PI) / 2);
  };
  const T = 0.05;
  // the section: up from the body, over the tyre, round and down its outer side
  const place = (u: number, v: number): V3 => {
    const a = a0 + (a1 - a0) * u;
    const x1 = out(u);
    const flat = Math.min(v / 0.6, 1);
    const turn = clamp((v - 0.6) / 0.25, 0, 1) * (Math.PI / 2);
    const drop = clamp((v - 0.85) / 0.15, 0, 1) * 0.045;
    const x = w.xin - 0.04 + (x1 - T - w.xin + 0.04) * flat + Math.sin(turn) * T;
    const r = w.R + 0.004 + T * Math.cos(turn) - drop;
    return [side * x, w.y + Math.sin(a) * r, w.z + Math.cos(a) * r];
  };
  const uv = (p: V3): [number, number] => sf.uvTop(clamp(p[2], -sf.b.len / 2, sf.b.len / 2), p[0]);
  const shell = sheet(22, 14, place, uv, side > 0);
  const under = sheet(16, 1, (u, v) => {
    const a = a0 + (a1 - a0) * u;
    const r = w.R - 0.002;
    return [side * (w.xin + (out(u) - 0.003 - w.xin) * v), w.y + Math.sin(a) * r, w.z + Math.cos(a) * r];
  }, undefined, side < 0);
  const edge: V3[] = [];
  for (let i = 0; i <= 20; i++) edge.push(place(i / 20, 1));
  return { shell, under, edge };
}

/** The inside of a wheel arch (dark) and its lip. */
export function wellGeometry(sf: Surface, w: Well, side: 1 | -1): { liner: THREE.BufferGeometry; lip: V3[] } {
  const N = 18;
  const pts: Array<{ a: number; x: number; y: number; z: number }> = [];
  for (let i = 0; i <= N; i++) {
    const a = -0.35 + ((Math.PI + 0.7) * i) / N;
    const z = w.z + Math.cos(a) * w.R;
    const y = w.y + Math.sin(a) * w.R;
    const x = sf.half(z, y);
    if (x > w.xin + 0.01) pts.push({ a, x, y, z });
  }
  const m = new Mesher();
  let last: [number, number, number] | null = null;
  for (const p of pts) {
    const ny = -Math.sin(p.a);
    const nz = -Math.cos(p.a);
    const o = m.vert(side * (p.x - 0.004), p.y, p.z, 0, ny, nz, 0, 0);
    const i = m.vert(side * w.xin, p.y, p.z, 0, ny, nz, 0, 0);
    // the wall behind the wheel
    const e = m.vert(side * w.xin, p.y, p.z, side, 0, 0, 0, 0);
    if (last) {
      const c = m.vert(side * w.xin, w.y, w.z, side, 0, 0, 0, 0);
      if (side > 0) {
        m.tri(last[0], last[1], o);
        m.tri(o, last[1], i);
        m.tri(c, e, last[2]);
      } else {
        m.tri(last[0], o, last[1]);
        m.tri(o, i, last[1]);
        m.tri(c, last[2], e);
      }
    }
    last = [o, i, e];
  }
  return { liner: m.geometry(), lip: pts.map((p) => [side * (p.x + 0.002), p.y, p.z] as V3) };
}

// ---- the glass house -----------------------------------------------------------------------------------

export interface House {
  z0: number;
  z1: number;
  /** roof edges */
  r0: number;
  r1: number;
  /** half width at the bottom and at the roof */
  wb: number;
  wr: number;
  top: number;
}

export function houseOf(d: CraftDesign): House {
  const { z0, z1 } = cabinSpan(d.body, d.cabin);
  const L = z1 - z0;
  let r1 = z1 - d.cabin.front * L;
  let r0 = z0 + d.cabin.rear * L;
  if (r1 - r0 < 0.24) {
    const c = (r0 + r1) / 2;
    r0 = c - 0.12;
    r1 = c + 0.12;
  }
  const wb = cabinHalf(d);
  const s = (z: number) => sectionZ(d.body, z).hi;
  return { z0, z1, r0, r1, wb, wr: wb * (0.94 - 0.16 * d.body.round), top: d.body.y + Math.max(s(z0), s(z1), s(d.cabin.z)) + d.cabin.h };
}
