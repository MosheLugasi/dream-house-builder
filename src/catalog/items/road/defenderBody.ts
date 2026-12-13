/**
 * The Defender's body shell: a loft of cross-sections along the car (sill cladding, flat body side, a crisp
 * shoulder and the inboard ledge the glasshouse stands on, upright side glass, roof rail and the flat roof),
 * closed by a front face (bumper, grille plane, bonnet lip) and an upright rear face (tailgate with its
 * window). Wheel openings are rounded squares; the black flares that frame them are built in
 * `defenderTrim.ts`. Every vertex passes through `sweep`, which bends the ends in plan and in elevation.
 *
 * One geometry per finish: body paint, gloss black (contrast roof, pillars, C-pillar panel, window frames),
 * textured black cladding, glass and the dark wheel wells / floor, plus the inner lining of the cabin and the
 * driver's door as a separate panel. Pure: no materials here.
 */
import * as THREE from 'three';
import { lerpKeys, type Key } from '../_vehicleBody';
import { ARCH, DOOR, F, SCREEN, SIDE, T, ZF, ZR } from './defenderSpec';

const smooth = THREE.MathUtils.smoothstep;
const mix = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;

export type Finish = 'paint' | 'black' | 'clad' | 'glass' | 'well';
export interface Pt {
  x: number;
  y: number;
}

/* ---------------------------------------------------------------- elevation and plan */

/** bottom edge of the body side (sill, bumpers) */
const UNDER: Key[] = [
  [T, 0.49],
  [T + 0.3, 0.47],
  [ZR - ARCH.a - 0.05, 0.43],
  [ZR, 0.41],
  [ZR + ARCH.a + 0.05, 0.4],
  [ZF - ARCH.a - 0.05, 0.4],
  [ZF, 0.42],
  [ZF + ARCH.a + 0.05, 0.44],
  [F - 0.1, 0.455],
  [F, 0.46],
];
/** the shoulder: top edge of the body side, front wings and bonnet edges */
const BELT: Key[] = [
  [T, 1.185],
  [-1.6, 1.182],
  [-0.6, 1.174],
  [0.4, 1.166],
  [1.0, 1.16],
  [SCREEN[1], 1.155],
  [ZF, 1.145],
  [2.25, 1.133],
  [2.36, 1.126],
  [2.43, 1.115],
  [2.47, 1.1],
  [2.495, 1.083],
  [F, 1.068],
];
/** centre line: bonnet, windscreen (straight, ~59° from horizontal), flat roof, rounded tail edge */
const TOP: Key[] = [
  [T, 1.9],
  [T + 0.03, 1.932],
  [T + 0.08, 1.948],
  [-2.0, 1.955],
  [0.4, 1.955],
  [0.75, 1.95],
  [SCREEN[0], 1.935],
  [0.97, 1.755],
  [1.08, 1.575],
  [1.19, 1.395],
  [SCREEN[1], 1.215],
  [1.37, 1.2],
  [1.7, 1.182],
  [2.1, 1.168],
  [2.3, 1.162],
  [2.39, 1.155],
  [2.44, 1.145],
  [2.475, 1.13],
  [2.497, 1.111],
  [F, 1.088],
];
/** plan-view corner rounding (elliptic): front and rear, along z and across */
export const ROUND = { fz: 0.25, fx: 0.18, rz: 0.13, rx: 0.1 };
/** shoulder radius, ledge width (glass stands inboard of the body side), glass lean, roof rail radius, roof crown */
const RS = 0.035;
const LEDGE = 0.055;
const TUMBLE = 0.12;
const RAIL = 0.05;
const CROWN = 0.016;
/** depth of the wheel wells (inner wall at SIDE - WELL) */
const WELL = 0.36;
/** glazing along the car */
export const WINDOWS: Array<[number, number]> = [
  [-1.07, -0.275],
  [-0.155, 0.95],
];
/** the alpine lights in the roof rail above the C-pillar panels */
export const ALPINE: [number, number] = [-2.0, -1.32];
/** the solid C-pillar panel runs from the rear door's shut line to the tail */
export const C_PANEL = -1.1;
/** rear window on the tailgate: half width, bottom, top */
export const REAR_WINDOW = { bottom: 1.3, top: 1.78, half: 0.62 };

export const beltAt = (z: number) => lerpKeys(BELT, z);
export const topAt = (z: number) => Math.max(lerpKeys(TOP, z), beltAt(z) + 0.012);
export const underAt = (z: number) => lerpKeys(UNDER, z);

export function halfWidth(z: number): number {
  let w = SIDE;
  const df = z - (F - ROUND.fz);
  if (df > 0) w -= ROUND.fx * (1 - Math.sqrt(Math.max(0, 1 - (df / ROUND.fz) ** 2)));
  const dr = T + ROUND.rz - z;
  if (dr > 0) w -= ROUND.rx * (1 - Math.sqrt(Math.max(0, 1 - (dr / ROUND.rz) ** 2)));
  return w;
}

/** top of the black cladding: sill between the arches, deeper on the bumpers */
export function cladTop(z: number): number {
  const front = smooth(z, ZF + ARCH.a - 0.02, ZF + ARCH.a + 0.08);
  const rear = 1 - smooth(z, ZR - ARCH.a - 0.08, ZR - ARCH.a + 0.02);
  return 0.5 + 0.08 * front + 0.06 * rear;
}

/** height of the wheel opening's edge at z (rounded-square superellipse), or `floor` outside it */
export function archAt(z: number, floor: number): number {
  let y = floor;
  for (const axle of [ZF, ZR]) {
    const u = Math.abs(z - axle) / ARCH.a;
    if (u < 1) y = Math.max(y, floor + (ARCH.top - floor) * Math.pow(1 - Math.pow(u, ARCH.p), 1 / ARCH.p));
  }
  return y;
}

/** the arch edge as a curve: point i of n (i = 0 at the rear end, n at the front end) */
export function archPoint(axle: number, i: number, n: number, grow = 0, p = ARCH.p, floor?: number): Pt & { z: number } {
  const th = Math.PI * (1 - i / n);
  const c = Math.cos(th),
    s = Math.sin(th);
  const a = ARCH.a + grow;
  const z = axle + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
  const base = floor ?? underAt(z);
  const top = ARCH.top + grow * 0.8;
  return { z, x: 0, y: base + (top - base) * Math.pow(Math.abs(s), 2 / p) };
}

/**
 * Bend the ends: plan-view corners (more on the bumpers than higher up), the bumper standing proud of the
 * grille / lamp plane, the chin and the tail's lower edge swept back for the approach / departure angles.
 */
export function sweep(x: number, y: number, z: number): number {
  const u = Math.min(1, Math.abs(x) / 0.95);
  if (z > 0) {
    const t = Math.max(0, (z - (F - 0.45)) / 0.45);
    if (!t) return z;
    const bumper = 1 - smooth(y, 0.8, 0.86);
    const corner = mix(0.022 * u * u + 0.045 * u ** 6, 0.066 * u * u + 0.11 * u ** 6, bumper);
    // chin swept back, the grille / lamp plane set back from the bumper, the nose rolling into the bonnet
    const profile = 0.1 * (1 - smooth(y, 0.45, 0.57)) + 0.045 * smooth(y, 0.8, 0.86) + 0.03 * smooth(y, 1.03, 1.1);
    return z - (corner + profile) * t ** 1.4;
  }
  const t = Math.max(0, (T + 0.4 - z) / 0.4);
  if (!t) return z;
  const bumper = 1 - smooth(y, 0.66, 0.72);
  const corner = mix(0.012 * u * u + 0.02 * u ** 6, 0.065 * u * u + 0.11 * u ** 6, bumper);
  const profile = 0.07 * (1 - smooth(y, 0.47, 0.56)) + 0.025 * smooth(y, 0.66, 0.72);
  return z + (corner + profile) * t ** 1.4;
}

/* ---------------------------------------------------------------- the cross-section */

/** body side rows above the cladding: fractions up to the start of the shoulder radius */
const UPPER = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.78, 0.86, 0.92, 0.965, 1];
const N_SIDE = 6 + UPPER.length;
/** point indices of the skin section */
export const P = {
  shoulder: N_SIDE - 1,
  /** the seal rising from the ledge to the glass */
  ledge: N_SIDE + 3,
  /** first glass-band point (segments glass … glass + 3: seal row, glass, glass, frame) */
  glass: N_SIDE + 4,
  /** first rail-arc point after the glass top */
  rail: N_SIDE + 9,
  /** roof edge point (first roof segment) */
  roof: N_SIDE + 11,
  count: N_SIDE + 22,
};
const ROOF_N = 10;

export interface Ring {
  z: number;
  W: number;
  yu: number;
  ysb: number;
  yb: number;
  yt: number;
  clad: number;
  xin: number;
  /** skin: bottom of the body side, around the shoulder, up the glass and across the roof to the centre */
  pts: Pt[];
  /** outer edge of the roof / screen (x) */
  xr: number;
}

function sideX(W: number, yu: number, top: number, clad: number, y: number): number {
  const u = clamp((y - yu) / Math.max(0.05, top - yu), 0, 1);
  return W - 0.02 * (1 - u) ** 3 - 0.004 * u ** 4 + 0.011 * (1 - smooth(y, clad - 0.014, clad + 0.001));
}

/** glass-band row fractions: seal, glass, frame; at the tail they line up with the rear window */
function bandRows(z: number, y0: number, y1: number): number[] {
  const h = Math.max(1e-4, y1 - y0);
  const k = 1 - smooth(z, -1.75, -1.35);
  const lo = clamp((REAR_WINDOW.bottom - y0) / h, 0.06, 0.4);
  const hi = clamp((REAR_WINDOW.top - y0) / h, 0.6, 0.97);
  return [0, 0.035, mix(0.5, lo, k), mix(0.965, hi, k), 1];
}

export function ring(z: number): Ring {
  const W = halfWidth(z);
  const yu = underAt(z);
  const yb = beltAt(z);
  const yt = topAt(z);
  const ysb = Math.min(archAt(z, yu), yb - 0.1);
  const clad = cladTop(z);
  const top = yb - RS;
  const rows = [yu, yu + 0.035, clad - 0.03, clad - 0.012, clad, clad + 0.012, ...UPPER.map((f) => mix(clad + 0.012, top, f))];
  const pts: Pt[] = [];
  let prev = -Infinity;
  rows.forEach((y0, j) => {
    let y = j === 0 ? ysb : Math.max(y0, prev + (ysb > yu + 0.01 ? 0.003 : 0.004));
    y = Math.min(y, top - (rows.length - 1 - j) * 0.002);
    prev = y;
    pts.push({ x: sideX(W, yu, top, clad, y), y });
  });
  // shoulder radius, then the ledge the glasshouse stands on
  const cx = pts[pts.length - 1].x - RS;
  for (const deg of [30, 60, 90]) {
    const a = (deg * Math.PI) / 180;
    pts.push({ x: cx + RS * Math.cos(a), y: top + RS * Math.sin(a) });
  }
  const xg0 = cx - LEDGE;
  pts.push({ x: xg0, y: yb + 0.003 });
  const yg0 = yb + 0.012;
  const hG = Math.max(0, yt - yg0);
  const c = Math.min(CROWN, hG * 0.3);
  const rr = Math.min(RAIL, hG * 0.45);
  const hs = Math.max(0, hG - c - rr);
  const xg1 = xg0 - TUMBLE * hs;
  const yg1 = yg0 + hs;
  for (const f of bandRows(z, yg0, yg1)) pts.push({ x: mix(xg0, xg1, f), y: mix(yg0, yg1, f) });
  for (const deg of [30, 60, 90]) {
    const a = (deg * Math.PI) / 180;
    pts.push({ x: xg1 - rr + rr * Math.cos(a), y: yg1 + rr * Math.sin(a) });
  }
  const xr = Math.max(0.01, xg1 - rr);
  for (let k = 1; k <= ROOF_N; k++) {
    const x = xr * (1 - k / ROOF_N);
    pts.push({ x, y: yt - c * (x / xr) ** 2 });
  }
  return { z, W, yu, ysb, yb, yt, clad, xin: Math.max(0.05, W - WELL), pts, xr };
}

/** outer skin x on the +X side at (z, y) (before the end sweep) */
export function skinX(z: number, y: number): number {
  const r = ring(z);
  const pts = r.pts;
  if (y <= pts[0].y) return pts[0].x;
  for (let i = 1; i <= P.rail; i++) {
    const a = pts[i - 1],
      b = pts[i];
    if (y <= b.y && b.y > a.y) return mix(a.x, b.x, (y - a.y) / (b.y - a.y));
  }
  return pts[P.rail].x;
}

/** the glass band at z: bottom (x0, y0) and top (x1, y1) of the side glass, roof edge xr and top yt */
export function band(z: number) {
  const r = ring(z);
  const a = r.pts[P.glass],
    b = r.pts[P.glass + 4];
  return { x0: a.x, y0: a.y, x1: b.x, y1: b.y, xr: r.xr, yt: r.yt };
}

/* ---------------------------------------------------------------- classification */

const inside = (ranges: Array<[number, number]>, z: number) => ranges.some(([a, b]) => z > a && z < b);
export const windowAt = (z: number) => inside(WINDOWS, z);

function skinFinish(s: number, zm: number, y1: number, clad: number): Finish {
  if (s < P.shoulder) return y1 <= clad + 1e-4 ? 'clad' : 'paint';
  if (s < P.ledge) return 'paint';
  if (zm > SCREEN[1]) return 'paint';
  // the C-pillar panel: one body-coloured panel from the shoulder up to the black roof rail
  if (zm < C_PANEL && s < P.glass + 4) return 'paint';
  if (s === P.ledge) return 'black';
  if (s < P.glass + 4) {
    const g = s - P.glass;
    if (g === 0 || g === 3) return 'black';
    return windowAt(zm) ? 'glass' : 'black';
  }
  if (s < P.roof) return inside([ALPINE], zm) ? 'glass' : 'black';
  if (zm > SCREEN[0]) return s === P.roof ? 'black' : 'glass';
  return 'black';
}

/* ---------------------------------------------------------------- the loft */

export interface DefenderShell {
  paint: THREE.BufferGeometry;
  black: THREE.BufferGeometry;
  clad: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** rear doors, alpine lights and the tailgate window */
  privacy: THREE.BufferGeometry;
  /** inside faces of the panels where the cabin has no lining (drawn back-side, dark) */
  inner: THREE.BufferGeometry;
  well: THREE.BufferGeometry;
  liner: THREE.BufferGeometry;
  door: {
    paint: THREE.BufferGeometry;
    black: THREE.BufferGeometry;
    glass: THREE.BufferGeometry;
    inner: THREE.BufferGeometry;
    lining: THREE.BufferGeometry;
  };
  /** rings at the stations (for trim that follows the body) */
  rings: Ring[];
}

function stations(): number[] {
  const keep: number[] = [T, F, ...DOOR, -0.22, -0.24, -1.1, ...SCREEN, 0.97, 1.08, 1.19, ...ALPINE, ...WINDOWS.flat()];
  keep.push(-1.75, -1.35);
  const zs: number[] = [];
  for (let z = T; z < F; z += 0.034) zs.push(z);
  for (let z = F - 0.5; z < F; z += 0.017) zs.push(z);
  for (let z = T; z < T + 0.4; z += 0.017) zs.push(z);
  for (const t of [0.04, 0.1, 0.18, 0.28, 0.4, 0.55, 0.72, 0.88]) {
    zs.push(F - ROUND.fz * (1 - t), T + ROUND.rz * (1 - t));
  }
  const arch: number[] = [];
  for (const axle of [ZF, ZR]) {
    for (let i = 0; i <= 30; i++) arch.push(archPoint(axle, i, 30).z);
    arch.push(axle - ARCH.a - 0.004, axle + ARCH.a + 0.004);
  }
  const fixed = new Set([...keep, ...arch]);
  const all = [...zs, ...keep, ...arch].filter((z) => z >= T - 1e-9 && z <= F + 1e-9).sort((a, b) => a - b);
  const out: number[] = [];
  for (const z of all) {
    const last = out[out.length - 1];
    if (last !== undefined && z - last < 0.006) {
      if (fixed.has(z) && !fixed.has(last)) out[out.length - 1] = z;
      continue;
    }
    out.push(z);
  }
  return out;
}

export function buildShell(): DefenderShell {
  const st = stations();
  const rings = st.map(ring);
  const pos: number[] = [];
  const add = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    return pos.length / 3 - 1;
  };
  // ids[i][p] = [+X vertex, −X vertex] (one shared vertex on the centre line)
  const skin: Array<Array<[number, number]>> = [];
  const under: Array<Array<[number, number]>> = [];
  for (const r of rings) {
    skin.push(
      r.pts.map((p) => {
        const a = add(p.x, p.y, r.z);
        return [a, p.x === 0 ? a : add(-p.x, p.y, r.z)];
      }),
    );
    const sx = r.pts[0].x;
    const u: Pt[] = [
      { x: 0, y: r.yu },
      { x: r.xin, y: r.yu },
      { x: r.xin, y: r.yu },
      { x: r.xin, y: r.ysb },
      { x: r.xin, y: r.ysb },
      { x: sx, y: r.ysb },
    ];
    under.push(
      u.map((p) => {
        const a = add(p.x, p.y, r.z);
        return [a, p.x === 0 ? a : add(-p.x, p.y, r.z)];
      }),
    );
  }

  const tris: Record<Finish | 'privacy' | 'inner' | 'doorInner' | 'liner' | 'doorPaint' | 'doorBlack' | 'doorGlass' | 'lining', number[]> = {
    paint: [],
    black: [],
    clad: [],
    glass: [],
    privacy: [],
    inner: [],
    doorInner: [],
    well: [],
    liner: [],
    doorPaint: [],
    doorBlack: [],
    doorGlass: [],
    lining: [],
  };
  const quad = (list: number[], a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) list.push(a, c, d, a, b, c);
    else list.push(a, d, c, a, c, b);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    const zm = (st[i] + st[i + 1]) / 2;
    const lined = zm > T + 0.02 && zm < 1.2;
    const clad = cladTop(zm);
    for (let s = 0; s < P.count - 1; s++) {
      const y1 = Math.max(rings[i].pts[s + 1].y, rings[i + 1].pts[s + 1].y);
      const y0 = Math.min(rings[i].pts[s].y, rings[i + 1].pts[s].y);
      const f = skinFinish(s, zm, y1, clad);
      for (const side of [0, 1] as const) {
        const A = skin[i][s][side],
          B = skin[i + 1][s][side],
          C = skin[i + 1][s + 1][side],
          D = skin[i][s + 1][side];
        if (A === D && B === C) continue;
        const door = side === 0 && zm > DOOR[0] && zm < DOOR[1] && s < P.glass + 4 && f !== 'clad';
        // behind the B-pillar (rear doors, alpine lights) the glass is the dark privacy glass
        const list = door
          ? f === 'glass'
            ? tris.doorGlass
            : f === 'black'
              ? tris.doorBlack
              : tris.doorPaint
          : f === 'glass' && zm < DOOR[0]
            ? tris.privacy
            : tris[f];
        quad(list, A, B, C, D, side === 1);
        if (f === 'glass') continue;
        // the cabin side is either lined (offset inwards) or shows the dark inside face of the panel
        if (lined && y0 > 0.58) quad(door ? tris.lining : tris.liner, A, B, C, D, side === 1);
        else quad(door ? tris.doorInner : tris.inner, A, B, C, D, side === 1);
      }
    }
    for (let g = 0; g < 5; g += 2) {
      for (const side of [0, 1] as const) {
        const A = under[i][g][side],
          B = under[i + 1][g][side],
          C = under[i + 1][g + 1][side],
          D = under[i][g + 1][side];
        quad(tris.well, A, B, C, D, side === 1);
      }
    }
  }

  // ---- end faces: rows at the section's heights, columns at the roof's divisions (+3 to the edge)
  for (const end of [0, rings.length - 1]) {
    const r = rings[end];
    const front = end > 0;
    const cols = (p: number): Array<[number, number]> => {
      const row: Array<[number, number]> = [];
      if (p >= P.rail + 2) {
        for (let c = 0; c <= ROOF_N; c++) row.push(skin[end][P.count - 1 - c]);
        for (let e = 0; e < 3; e++) row.push(skin[end][P.rail + 2]);
        return row;
      }
      const { x: X, y } = r.pts[p];
      for (let c = 0; c <= ROOF_N; c++) {
        const x = (r.xr * c) / ROOF_N;
        const a = add(x, y, r.z);
        row.push([a, x === 0 ? a : add(-x, y, r.z)]);
      }
      for (let e = 1; e < 3; e++) {
        const x = r.xr + ((X - r.xr) * e) / 3;
        const a = add(x, y, r.z);
        row.push([a, add(-x, y, r.z)]);
      }
      row.push(skin[end][p]);
      return row;
    };
    let below = cols(0);
    for (let p = 1; p <= P.rail + 2; p++) {
      const above = cols(p);
      const y0 = r.pts[p - 1].y,
        y1 = p === P.rail + 2 ? r.yt : r.pts[p].y;
      for (let c = 0; c < below.length - 1; c++) {
        const x0 = c <= ROOF_N ? (r.xr * c) / ROOF_N : r.xr;
        const x1 = c + 1 <= ROOF_N ? (r.xr * (c + 1)) / ROOF_N : r.pts[p - 1].x;
        const f = endFinish(front, p - 1, (x0 + x1) / 2, y1, r.clad, r.xr);
        for (const side of [0, 1] as const) {
          const a = below[c][side],
            b = below[c + 1][side],
            cc = above[c + 1][side],
            d = above[c][side];
          if (a === b && d === cc) continue;
          const flip = (side === 1) === front;
          // (a, b, cc, d) runs outward then up: +z facing for the +X half of the front face
          const list = f === 'glass' ? tris.privacy : tris[f];
          if (flip) list.push(a, cc, b, a, d, cc);
          else list.push(a, b, cc, a, cc, d);
          if (f !== 'glass') {
            const back = !front && y0 > 0.62 ? tris.liner : tris.inner;
            if (flip) back.push(a, cc, b, a, d, cc);
            else back.push(a, b, cc, a, cc, d);
          }
        }
      }
      below = above;
    }
  }

  for (let i = 0; i < pos.length; i += 3) pos[i + 2] = sweep(pos[i], pos[i + 1], pos[i + 2]);
  // one smooth normal field for the offsets of the lining, a separate one per finish for shading
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  all.setIndex([...tris.paint, ...tris.black, ...tris.clad, ...tris.glass, ...tris.privacy, ...tris.doorPaint, ...tris.doorBlack, ...tris.doorGlass]);
  all.computeVertexNormals();
  const smoothN = all.getAttribute('normal') as THREE.BufferAttribute;

  const part = (list: number[], offset = 0, flip = false): THREE.BufferGeometry => {
    const map = new Map<number, number>();
    const p: number[] = [];
    const idx: number[] = [];
    for (const v of list) {
      let k = map.get(v);
      if (k === undefined) {
        k = p.length / 3;
        map.set(v, k);
        p.push(
          pos[v * 3] - smoothN.getX(v) * offset,
          pos[v * 3 + 1] - smoothN.getY(v) * offset,
          pos[v * 3 + 2] - smoothN.getZ(v) * offset,
        );
      }
      idx.push(k);
    }
    if (flip)
      for (let i = 0; i < idx.length; i += 3) {
        const t = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = t;
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((p.length / 3) * 2), 2));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  };
  return {
    paint: part(tris.paint),
    black: part(tris.black),
    clad: part(tris.clad),
    glass: part(tris.glass),
    privacy: part(tris.privacy),
    inner: part(tris.inner),
    well: part(tris.well),
    liner: part(tris.liner, 0.02, true),
    door: {
      paint: part(tris.doorPaint),
      black: part(tris.doorBlack),
      glass: part(tris.doorGlass),
      inner: part(tris.doorInner),
      lining: part(tris.lining, 0.024, true),
    },
    rings,
  };
}

/** finish of a quad of an end face (row = the section segment below its top edge) */
function endFinish(front: boolean, s: number, x: number, y1: number, clad: number, xr: number): Finish {
  if (s < P.shoulder) return y1 <= clad + 1e-4 ? 'clad' : 'paint';
  if (s < P.ledge || front) return 'paint';
  const tailgate = x < 0.8 * xr + 1e-4;
  // black roof edge; the rounded body corners stay body colour up to it
  if (s > P.glass + 3) return 'black';
  if (!tailgate) return 'paint';
  if (s === P.glass + 3) return 'black';
  // the rear window with its black ceramic border; the tailgate below it is painted
  if (s === P.glass + 2) return x < REAR_WINDOW.half * xr + 1e-4 ? 'glass' : 'black';
  return 'paint';
}
