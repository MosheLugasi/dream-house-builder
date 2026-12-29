import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import type { Bucket, V3 } from './cityGeo';
import { CB, rgb } from './cityFacade';
import { CM } from './cityMaterials';

type Colors = Record<string, string>;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const unit = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

/** A curve through [place, value] points (places going down), soft at the points. */
function curve(keys: ReadonlyArray<readonly [number, number]>, t: number): number {
  if (t >= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [b, vb] = keys[i];
    if (t < b) continue;
    const [a, va] = keys[i - 1];
    const k = (a - t) / (a - b);
    return mix(va, vb, k * k * (3 - 2 * k) * 0.5 + k * 0.5);
  }
  return keys[keys.length - 1][1];
}

/**
 * The three bodies: height of the waist line along the car (place −1 rear … 1 front of half the length, × the
 * height), where the windows start and end (same places), how much narrower the roof is on each side (m).
 */
const BODIES = {
  sedan: {
    waist: [[1, 0.47], [0.95, 0.5], [0.72, 0.575], [0.36, 0.63], [-0.2, 0.645], [-0.62, 0.675], [-0.95, 0.68], [-1, 0.66]],
    glass: { f0: 0.37, f1: 0.03, r1: -0.44, r0: -0.72 },
    roof: 0.27,
    rearPillar: 0.13,
  },
  hatch: {
    waist: [[1, 0.47], [0.94, 0.515], [0.72, 0.585], [0.4, 0.63], [-0.2, 0.645], [-0.8, 0.675], [-1, 0.66]],
    glass: { f0: 0.42, f1: 0.05, r1: -0.72, r0: -0.93 },
    roof: 0.25,
    rearPillar: 0.15,
  },
  suv: {
    waist: [[1, 0.52], [0.95, 0.565], [0.74, 0.62], [0.42, 0.645], [-0.3, 0.645], [-0.85, 0.665], [-1, 0.65]],
    glass: { f0: 0.44, f1: 0.17, r1: -0.82, r0: -0.94 },
    roof: 0.21,
    rearPillar: 0.09,
  },
} as const;

/** straight between the points */
function chord(keys: ReadonlyArray<readonly [number, number]>, t: number): number {
  let i = 1;
  while (i < keys.length - 1 && t < keys[i][0]) i++;
  const [a, va] = keys[i - 1];
  const [b, vb] = keys[i];
  return mix(va, vb, Math.min(1, Math.max(0, (a - t) / (a - b))));
}

/** how far the skin lies inside its widest line, by height (0 sill … 1 waist): along the sides, front, rear */
const SIDE_IN = [[1, 0.1], [0.93, 0.045], [0.8, 0.014], [0.6, 0], [0.35, 0.004], [0.12, 0.022], [0, 0.06]] as const;
const FRONT_IN = [[1, 0.17], [0.93, 0.1], [0.8, 0.05], [0.6, 0.015], [0.35, 0], [0.12, 0.03], [0, 0.1]] as const;
const REAR_IN = [[1, 0.12], [0.93, 0.065], [0.8, 0.04], [0.6, 0.028], [0.35, 0], [0.12, 0.02], [0, 0.08]] as const;
/** the heights the skin is cut at (where those curves bend) */
const ROWS = [0, 0.12, 0.35, 0.6, 0.8, 0.93, 1];

interface Column {
  x: number;
  z: number;
  /** outward direction in plan */
  nx: number;
  nz: number;
  /** where the skin starts (the sill, or the edge of a wheel arch) */
  y: number;
  arch: boolean;
}
interface Skin {
  p: V3;
  n: V3;
}

/**
 * A parked car (`city-car`) for car parks and kerbs: a body lofted round its outline (bumpers, wheel arches,
 * waist line), a glass house with pillars, lamps that follow the skin, wheels with spokes – about 1,900
 * triangles in three materials coloured per vertex, whatever the paint, so a car park full of them costs three
 * draw calls. Far away: the same surfaces with a tenth of the corners, in one. The proportions pick the body:
 * tall = SUV, short = hatchback, else a sedan. Front +Z.
 * (Drivable cars are the vehicle catalog items; the zone filler mixes a few of those in.)
 */
export function buildParkedCar(id: string, s: ItemSize, c: Colors): THREE.Group {
  const { w, d, h } = s;
  // (the door mirrors reach the edge of the place, the body stays a little inside it)
  const hw = w / 2 - 0.05;
  const hl = d / 2;
  const suv = h >= 1.62;
  const B = suv ? BODIES.suv : d < 4.2 ? BODIES.hatch : BODIES.sedan;
  const cb = new CB(`${id}|${w}|${d}|${h}|${c.body}`);
  const m = cb.m;
  const color = (hex: string): { color: number[] } => ({ color: rgb(hex) });
  const paint = m.bucket(CM.paint(), { attrs: { color: 3 }, fill: color(c.body), tag: 'car' });
  const parts = m.bucket(CM.carParts(), { attrs: { color: 3 }, fill: color('#1b1c1e'), tag: 'car', cast: false });
  const glass = cb.mat(CM.carGlass());
  const far = m.bucket(CM.paint(), { attrs: { color: 3 }, fill: color(c.body), tag: 'car-far', lod: 'far' });
  const RUBBER = color('#141414');
  const DARK = color('#1b1c1e');

  const r = Math.min(0.37, h * 0.215);
  const sill = r * 0.62;
  const ax = hl - Math.min(0.94, d * 0.2);
  const archR = r + 0.045;
  const waist = (z: number): number => h * curve(B.waist, z / hl);
  /** half width of the body at its widest line */
  const side = (z: number): number => hw * (1 - 0.1 * (z / hl) ** 4);

  // ---- the outline of the right half, from the middle of the front round to the middle of the rear ----
  const outline = (coarse: boolean): Column[] => {
    const cols: Column[] = [];
    const add = (x: number, z: number, y = sill, arch = false): void => void cols.push({ x, z, y, arch, nx: 0, nz: 0 });
    const end = hl - ax - archR - 0.03;
    const corner = (sz: 1 | -1): Array<[number, number]> => {
      const k = Math.min(1, end / 0.5);
      const list: Array<[number, number]> = coarse
        ? [[0, hl], [hw * 0.72, hl - 0.09 * k], [side(hl - end), hl - end]]
        : [[0, hl], [hw * 0.36, hl - 0.018 * k], [hw * 0.64, hl - 0.065 * k], [hw * 0.82, hl - 0.16 * k], [hw * 0.91, hl - 0.3 * k], [side(hl - end), hl - end]];
      return list.map(([x, z]) => [x, sz * z]);
    };
    const arch = (sz: 1 | -1): void => {
      const N = coarse ? 0 : 8;
      if (!N) return;
      add(side(sz * ax + archR), sz * ax + archR);
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI;
        const z = sz * ax + Math.cos(a) * archR;
        add(side(z), z, r + Math.sin(a) * archR, true);
      }
      add(side(sz * ax - archR), sz * ax - archR);
    };
    for (const [x, z] of corner(1)) add(x, z);
    arch(1);
    for (const t of coarse ? [0] : [0.33, 0, -0.33]) add(side(t * (ax - archR)), t * (ax - archR));
    arch(-1);
    for (const [x, z] of corner(-1).reverse()) add(x, z);
    // plan normals: across the neighbours that lie apart
    const n = cols.length;
    for (let i = 0; i < n; i++) {
      let a = i - 1;
      let b = i + 1;
      while (a > 0 && Math.hypot(cols[a].x - cols[i].x, cols[a].z - cols[i].z) < 1e-4) a--;
      while (b < n - 1 && Math.hypot(cols[b].x - cols[i].x, cols[b].z - cols[i].z) < 1e-4) b++;
      const p = a < 0 ? { x: -cols[1].x, z: cols[1].z } : cols[a];
      const q = b >= n ? { x: -cols[n - 2].x, z: cols[n - 2].z } : cols[b];
      const nn = unit(p.z - q.z, 0, q.x - p.x);
      cols[i].nx = nn[0];
      cols[i].nz = nn[2];
    }
    return cols;
  };

  /** the skin at a (whole or broken) column and height, on the right (sx 1) or left, `lift` m outside of it */
  const skin = (cols: Column[], sx: number, at: number, g: number, lift = 0, cut = true): Skin => {
    const i = Math.min(cols.length - 1, Math.floor(at));
    const a = cols[i];
    const b = cols[Math.min(cols.length - 1, i + 1)];
    const t = at - i;
    const x = mix(a.x, b.x, t);
    const z = mix(a.z, b.z, t);
    const nn = unit(mix(a.nx, b.nx, t), 0, mix(a.nz, b.nz, t));
    const top = waist(z);
    const low = cut ? mix(a.y, b.y, t) : sill;
    const y = Math.max(low, mix(sill, top, g));
    const gg = (y - sill) / (top - sill);
    const ends = Math.min(1, Math.abs(nn[2]) * 1.15);
    const ins = (q: number): number => mix(chord(SIDE_IN, q), chord(nn[2] > 0 ? FRONT_IN : REAR_IN, q), ends);
    const o = lift - ins(gg) + (a.arch && cut && y <= low + 1e-6 ? 0.014 : 0);
    // the way the skin leans, from the height profile
    const e = 0.07;
    const lean = (ins(Math.min(1, gg + e)) - ins(Math.max(0, gg - e))) / ((Math.min(1, gg + e) - Math.max(0, gg - e)) * (top - sill));
    return { p: [sx * (x + nn[0] * o), y, z + nn[2] * o], n: unit(sx * nn[0], lean, nn[2]) };
  };

  // ---- the glass house ----
  const G = B.glass;
  const zf0 = G.f0 * hl;
  const zf1 = G.f1 * hl;
  const zr1 = G.r1 * hl;
  const zr0 = G.r0 * hl;
  const roofHalf = hw - B.roof;
  const rail = (u: number): number => h - 0.045 - 0.055 * ((u - 0.5) / 0.5) ** 2;
  const foot = (z: number): number => side(z) - 0.1;
  const bulge = (v: number): number => 0.09 * v * (1 - v);
  /** side windows: u 0 rear … 1 front, v 0 waist … 1 roof */
  const sideWin = (sx: number) => (u: number, v: number): V3 => {
    const z = mix(zr0, zf0, u);
    return [sx * (mix(foot(z), roofHalf, v) + bulge(v)), mix(waist(z), rail(u), v), mix(z, mix(zr1, zf1, u), v)];
  };
  /** windscreen (front) and rear window: t −1 left … 1 right, v up */
  const screen = (front: boolean) => (t: number, v: number): V3 => {
    const bow = 1 - t * t;
    const z0 = front ? zf0 + 0.15 * bow : zr0 - 0.07 * bow;
    const z1 = front ? zf1 + 0.06 * bow : zr1 - 0.04 * bow;
    const y0 = waist(front ? zf0 : zr0) + 0.012 * bow;
    return [t * (mix(foot(front ? zf0 : zr0), roofHalf, v) + bulge(v)), mix(y0, rail(front ? 1 : 0) + 0.045 * bow, v), mix(z0, z1, v)];
  };
  const roof = (t: number, u: number): V3 => {
    const bow = 1 - t * t;
    return [t * roofHalf, rail(u) + 0.045 * bow, mix(zr1, zf1, u) + (u - 0.5) * 2 * (u > 0.5 ? 0.06 : 0.04) * bow];
  };
  const mid: V3 = [0, h * 0.55, (zf1 + zr1) / 2];
  /** a piece of a surface given as a function, as a sheet: normals measured, turned away from the car's middle */
  const surface = (b: Bucket, f: (u: number, v: number) => V3, us: readonly number[], vs: readonly number[], lift = 0, extra?: { color: number[] }): void =>
    m.sheet(
      b,
      us.length - 1,
      vs.length - 1,
      (i, j) => {
        const u = us[i];
        const v = vs[j];
        const p = f(u, v);
        const e = 1e-3;
        const [a, a2, q, q2] = [f(u + e, v), f(u - e, v), f(u, v + e), f(u, v - e)];
        const du = [a[0] - a2[0], a[1] - a2[1], a[2] - a2[2]];
        const dv = [q[0] - q2[0], q[1] - q2[1], q[2] - q2[2]];
        let n = unit(du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]);
        if (n[0] * (p[0] - mid[0]) + n[1] * (p[1] - mid[1]) + n[2] * (p[2] - mid[2]) < 0) n = [-n[0], -n[1], -n[2]];
        return { p: [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift], n };
      },
      extra,
    );

  /** bonnet and boot: from the outline's edge to the foot of a window */
  const deck = (b: Bucket, cols: Column[], front: boolean, steps: number): void => {
    const zi = front ? zf0 - 0.03 : zr0 + 0.03;
    const list = cols.filter((q) => (front ? q.z >= zi : q.z <= zi)).filter((q, i, all) => !i || Math.hypot(q.x - all[i - 1].x, q.z - all[i - 1].z) > 1e-4);
    if (list.length < 2) return;
    const height = (x: number, z: number): number => waist(z) + 0.055 * Math.max(0, 1 - (x / (side(z) - 0.1)) ** 2) * Math.min(1, (hl - Math.abs(z)) / 0.4 + 0.25);
    for (const sx of [-1, 1]) {
      m.sheet(b, list.length - 1, steps, (i, j) => {
        const k = cols.indexOf(list[i]);
        const e = skin(cols, sx, k, 1).p;
        const t = j / steps;
        const along = front ? i / (list.length - 1) : 1 - i / (list.length - 1);
        const x = mix(e[0], sx * foot(zi) * along, t);
        const z = mix(e[2], zi, t);
        const q = 0.02;
        return { p: [x, j ? height(x, z) : e[1], z], n: unit((height(x - q, z) - height(x + q, z)) / (2 * q), 1, (height(x, z - q) - height(x, z + q)) / (2 * q)) };
      });
    }
  };

  // ---- near ----
  const cols = outline(false);
  const n = cols.length - 1;
  /** the column at a place along the side */
  const colAt = (z: number): number => {
    for (let i = 5; i < n - 5; i++) if (cols[i].z >= z && cols[i + 1].z < z) return i + (cols[i].z - z) / (cols[i].z - cols[i + 1].z);
    return n / 2;
  };
  const span = (a: number, b: number, k: number): number[] => Array.from({ length: k + 1 }, (_, i) => mix(a, b, i / k));
  /** a piece laid on the skin (lamps, grille): cut where the skin itself is, so that it lies on it everywhere */
  const patch = (b: Bucket, sx: number, from: number, to: number, g0: number, g1: number, extra?: { color: number[] }, lift = 0.006): void => {
    const us = [from, ...cols.keys(), to].filter((q) => q >= from && q <= to).sort((x, y) => x - y);
    const vs = [g0, ...ROWS.filter((q) => q > g0 && q < g1), g1];
    m.sheet(b, us.length - 1, vs.length - 1, (i, j) => skin(cols, sx, us[i], vs[j], lift, false), extra);
  };
  const lampTop = suv ? 0.84 : 0.86;
  for (const sx of [-1, 1]) {
    m.sheet(paint, n, ROWS.length - 1, (i, j) => skin(cols, sx, i, ROWS[j]));
    // grille, air intake, lamps, bumper insert, dark sills
    patch(parts, sx, 0, 1.75, 0.62, 0.82, DARK);
    patch(parts, sx, 0, 2.3, 0.1, 0.33, DARK);
    patch(parts, sx, 2.05, 4.1, lampTop - 0.2, lampTop, color('#dfe5e8'));
    patch(parts, sx, 2.5, 3.2, lampTop - 0.17, lampTop - 0.04, color('#8d969c'), 0.01);
    if (suv) patch(parts, sx, n - 3.6, n - 2.2, 0.5, 0.93, color('#8f120f'));
    else patch(parts, sx, n - 4.3, n - 1.7, 0.68, 0.88, color('#8f120f'));
    patch(parts, sx, n - 2.6, n, 0.06, 0.24, DARK);
    const s0 = colAt(ax - archR - 0.02);
    const s1 = colAt(-ax + archR + 0.02);
    patch(parts, sx, s0, s1, 0, suv ? 0.13 : 0.06, DARK);
    // doors: shut lines and handles
    const zb = mix(zr0, zf0, 0.48);
    for (const z of [zf0 - 0.08, zb, -ax + archR * 0.7]) {
      const k = colAt(z);
      m.sheet(parts, 1, 5, (i, j) => skin(cols, sx, k + (i - 0.5) * 0.012, mix(z < zb ? 0.62 : 0.1, 1, j / 5), 0.004), color('#0b0b0c'));
    }
    for (const z of [zb + 0.16, zb - 0.62]) {
      const { p } = skin(cols, sx, colAt(z), 0.83);
      m.box(paint, p[0] - 0.004 * sx, p[1] - 0.013, p[2] - 0.08, p[0] + 0.022 * sx, p[1] + 0.013, p[2] + 0.08);
    }
    // wheel arches: the lining, and a wall behind the wheel
    for (const sz of [1, -1]) {
      const inside = side(sz * ax) - 0.27;
      m.sheet(
        parts,
        8,
        1,
        (i, j) => {
          const a = (i / 8) * Math.PI;
          const z = sz * ax + Math.cos(a) * archR;
          return { p: [sx * (j ? inside : side(z) - 0.01), r + Math.sin(a) * archR, z], n: [0, -Math.sin(a), -Math.cos(a)] };
        },
        color('#0c0c0d'),
      );
      m.quad(parts, [sx * inside, sill, sz * ax - archR], [sx * inside, sill, sz * ax + archR], [sx * inside, r + archR, sz * ax + archR], [sx * inside, r + archR, sz * ax - archR], [sx, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], color('#0c0c0d'));
    }
    // side windows, pillars, the frame above and a bright line below them
    const S = sideWin(sx);
    surface(glass, S, span(0, 1, 5), [0, 0.35, 0.7, 1]);
    const V = [0, 0.35, 0.7, 1];
    surface(paint, S, [0.925, 1], V, 0.007);
    surface(paint, S, [0, B.rearPillar], V, 0.007);
    surface(parts, S, [0.465, 0.505], V, 0.005, DARK);
    if (suv) surface(parts, S, [0.24, 0.275], V, 0.005, DARK);
    surface(paint, S, span(0, 1, 4), [0.93, 1], 0.008);
    surface(parts, S, span(0.02, 0.98, 3), [0, 0.045], 0.009, suv ? DARK : color('#b9bdc1'));
    for (const front of [true, false]) surface(paint, screen(front), sx > 0 ? [0.94, 1] : [-1, -0.94], V, 0.006);
    // a door mirror on its foot
    const { p } = skin(cols, sx, colAt(zf0 - 0.3), 1);
    const mx = sx * (w / 2 - 0.085);
    m.sheet(
      paint,
      8,
      4,
      (i, j) => {
        const a = (i / 8) * Math.PI * 2;
        const q = (j / 4 - 0.5) * Math.PI;
        const nn: V3 = [Math.cos(q) * Math.cos(a), Math.sin(q), Math.cos(q) * Math.sin(a)];
        return { p: [mx + nn[0] * 0.085, p[1] + 0.09 + nn[1] * 0.068, p[2] + nn[2] * 0.055], n: nn };
      },
    );
    m.box(parts, Math.min(p[0] - sx * 0.03, mx), p[1] + 0.02, p[2] - 0.02, Math.max(p[0] - sx * 0.03, mx), p[1] + 0.05, p[2] + 0.02);
  }
  for (const front of [true, false]) {
    deck(paint, cols, front, 3);
    surface(glass, screen(front), span(-1, 1, 6), [0, 0.35, 0.7, 1]);
    // number plates
    const { p } = skin(cols, 1, front ? 0 : n, front ? 0.4 : suv ? 0.52 : 0.46);
    const sz = front ? 1 : -1;
    const tinted = parts.pos.length / 3;
    m.box(parts, -0.26, p[1] - 0.055, Math.min(p[2], p[2] + sz * 0.012), 0.26, p[1] + 0.055, Math.max(p[2], p[2] + sz * 0.012));
    const at = parts.extra.get('color')!.data;
    const yellow = rgb('#dcae1c');
    for (let i = tinted; i < at.length / 3; i++) for (let k = 0; k < 3; k++) at.a[i * 3 + k] = yellow[k];
  }
  surface(paint, roof, span(-1, 1, 6), span(0, 1, 5));
  if (suv) for (const sx of [-1, 1]) surface(parts, (t, u) => ((p) => [p[0], p[1] + 0.035, p[2]] as V3)(roof(t, u)), sx > 0 ? [0.84, 0.92] : [-0.92, -0.84], span(0.08, 0.94, 4), 0, DARK);

  // wheels: a tyre with round shoulders, a dark dish, five double spokes and a rim
  const TYRE: ReadonlyArray<readonly [number, number, number, number]> = [
    // (across from the middle, radius × r, normal across, normal out)
    [-0.1, 0.72, -1, 0],
    [-0.1, 0.93, -0.8, 0.6],
    [-0.075, 1, -0.2, 1],
    [0.075, 1, 0.2, 1],
    [0.1, 0.93, 0.8, 0.6],
    [0.104, 0.7, 1, 0],
  ];
  const RIM = color('#b4b8bc');
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = side(sz * ax) - 0.115;
      const cz = sz * ax;
      const turn = cb.rand(0, 1.2);
      const ring = (a: number, rr: number, x: number): V3 => [sx * (cx + x), r + Math.sin(a) * rr, cz + Math.cos(a) * rr];
      m.sheet(parts, 16, 5, (i, j) => {
        const a = (i / 16) * Math.PI * 2;
        const [x, q, nx, no] = TYRE[j];
        return { p: ring(a, q * r, x), n: unit(sx * nx, no * Math.sin(a), no * Math.cos(a)) };
      }, RUBBER);
      m.sheet(parts, 12, 1, (i, j) => ({ p: ring((i / 12) * Math.PI * 2, j ? 0.68 * r : 0, 0.045), n: [sx, 0, 0] }), color('#26282b'));
      m.sheet(paint, 16, 1, (i, j) => {
        const a = (i / 16) * Math.PI * 2;
        return { p: ring(a, (j ? 0.72 : 0.63) * r, j ? 0.103 : 0.085), n: unit(sx, -0.3 * Math.sin(a), -0.3 * Math.cos(a)) };
      }, RIM);
      for (let k = 0; k < 5; k++) {
        const a = turn + (k / 5) * Math.PI * 2;
        for (const q of [-1, 1]) {
          const a0 = a + q * 0.13;
          m.quad(paint, ring(a0 - 0.3, 0.1 * r, 0.078), ring(a0 + 0.3, 0.1 * r, 0.078), ring(a0 + 0.075, 0.65 * r, 0.09), ring(a0 - 0.075, 0.65 * r, 0.09), [sx, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], RIM);
        }
      }
      m.sheet(paint, 8, 1, (i, j) => ({ p: ring((i / 8) * Math.PI * 2, j ? 0.17 * r : 0, 0.082), n: [sx, 0, 0] }), RIM);
    }
  }

  // ---- far: the same surfaces with few corners, all in one material ----
  const few = outline(true);
  const GLASS = color('#161c22');
  for (const sx of [-1, 1]) {
    m.sheet(far, few.length - 1, 3, (i, j) => skin(few, sx, i, [0, 0.3, 0.75, 1][j]));
    surface(far, sideWin(sx), [0, 1], [0, 0.88], 0, GLASS);
    surface(far, sideWin(sx), [0, 1], [0.88, 1]);
    surface(far, sideWin(sx), [0, B.rearPillar], [0, 1], 0.012);
    for (const sz of [-1, 1]) {
      const x = side(sz * ax) + 0.005;
      m.sheet(far, 8, 1, (i, j) => ({ p: [sx * x, r + Math.sin((i / 8) * Math.PI * 2) * (j ? r : 0), sz * ax + Math.cos((i / 8) * Math.PI * 2) * (j ? r : 0)], n: [sx, 0, 0] }), color('#1a1b1c'));
      m.sheet(far, 6, 1, (i, j) => ({ p: [sx * (x + 0.006), r + Math.sin((i / 6) * Math.PI * 2) * (j ? r * 0.62 : 0), sz * ax + Math.cos((i / 6) * Math.PI * 2) * (j ? r * 0.62 : 0)], n: [sx, 0, 0] }), color('#84888c'));
    }
  }
  for (const front of [true, false]) {
    deck(far, few, front, 1);
    surface(far, screen(front), [-1, 0, 1], [0, 1], 0, GLASS);
  }
  surface(far, roof, [-1, 0, 1], [0, 0.5, 1]);
  return cb.toObject('city-car', 60);
}

/** The car seen from above. */
export function drawParkedCar(ctx: CanvasRenderingContext2D, s: ItemSize, c: Colors): void {
  const { w, d } = s;
  const suv = s.h >= 1.62;
  ctx.fillStyle = c.body;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 0.04;
  ctx.fillRect(-w / 2, -d / 2, w, d);
  ctx.strokeRect(-w / 2, -d / 2, w, d);
  ctx.fillStyle = 'rgba(25, 32, 40, 0.75)';
  // the cabin (plan y is local z: the front is at +y)
  const zf = suv ? d * 0.25 : d * 0.18;
  const zr = suv ? -d * 0.46 : d < 4.2 ? -d * 0.42 : -d * 0.3;
  ctx.fillRect(-w / 2 + 0.18, zr, w - 0.36, zf - zr);
}
