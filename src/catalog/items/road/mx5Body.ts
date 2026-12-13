/**
 * The body of the Mazda MX-5 (ND, 2019+) roadster: an analytic skin (a half section swept along the
 * length) with an open cockpit, crisp wheel arches, a moving driver's door and curved nose / tail faces.
 * Pure geometry (no materials): the car module paints it.
 *
 * Frame: +Z = front, +Y = up, +X = the driver's side (left-hand drive), origin on the ground under the
 * middle of the body. Dimensions from Mazda's ND technical data (length 3915, width 1735, wheelbase 2310,
 * track 1495 / 1505 mm, 205/45 R17); the section curves are fitted to side / front / top views.
 *
 * The half section at a station z is parametrised by s ∈ [0, 1]: from the sill (s = 0) up the body side
 * (a squarish quarter superellipse to the widest point at s = S1), over the shoulder (another quarter to the
 * ridge – wing top, door top, rear haunch – at s = S2) and across the top (bonnet / rear deck) to the centre
 * line (s = 1). Every curve has a closed-form inverse, so the projections used by the trim (`frontZ`,
 * `rearZ`, `sideX`, `topY`) are cheap. Near both ends the stations are swept back (`sweep`), which rounds
 * the corners in plan and lays the nose / tail faces back towards the bonnet and the boot lid.
 */
import * as THREE from 'three';
import { lerpKeys, type Key } from '../_vehicleBody';

const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;

export const L = 3.915;
export const ZF = L / 2;
export const ZR = -L / 2;
export const HALF_W = 1.735 / 2;
export const WHEELBASE = 2.31;
/** axle stations (front overhang 795 mm, rear 810 mm) */
export const ZA_F = ZF - 0.795;
export const ZA_R = ZA_F - WHEELBASE;
export const TRACK_F = 1.495;
export const TRACK_R = 1.505;
/** 205/45 R17: 17″ rim + 2 × 92 mm sidewall */
export const TYRE_R = (17 * 0.0254) / 2 + 0.45 * 0.205;
export const ARCH_R = 0.346;
export const ARCH_Y = TYRE_R + 0.004;
/** driver's door: rear / front shut lines and its bottom edge */
export const DOOR: [number, number] = [-0.6, 0.53];
export const DOOR_BOTTOM = 0.285;
/** cockpit opening (plan): front edge (under the windscreen base), rear edge (behind the stowed top), half width */
export const OPEN_F = 0.47;
export const OPEN_R = -1.07;
export const OPEN_W = 0.745;

const S1 = 0.32;
const S2 = 0.64;

const K: Record<string, Key[]> = {
  /** underbody / sill bottom */
  yu: [
    [ZR, 0.275],
    [-1.75, 0.25],
    [-1.45, 0.216],
    [ZA_R, 0.2],
    [-0.6, 0.18],
    [0, 0.175],
    [0.6, 0.18],
    [ZA_F, 0.2],
    [1.6, 0.212],
    [ZF, 0.228],
  ],
  /** widest point of the section (before the plan rounding at the ends) */
  W: [
    [ZR, 0.81],
    [-1.75, 0.846],
    [-1.45, 0.857],
    // (the hip's lip over the rear wheel makes up the full width)
    [ZA_R, HALF_W - 0.0095],
    [-0.8, 0.85],
    [-0.45, 0.846],
    [0, 0.843],
    [0.45, 0.848],
    [0.85, 0.862],
    [ZA_F, HALF_W],
    [1.5, 0.862],
    [1.8, 0.84],
    [ZF, 0.8],
  ],
  /** height of the widest point: high over the wheels, dipping through the door (the ND's flowing side) */
  yw: [
    [ZR, 0.56],
    [-1.7, 0.6],
    [ZA_R, 0.62],
    [-0.75, 0.56],
    [-0.35, 0.5],
    [0.2, 0.49],
    [0.7, 0.55],
    [ZA_F, 0.6],
    [1.65, 0.57],
    [ZF, 0.5],
  ],
  /** ridge: wing top, door top, rear haunch */
  yr: [
    [ZR, 0.852],
    [-1.85, 0.893],
    [-1.65, 0.908],
    [-1.4, 0.925],
    [ZA_R, 0.932],
    [-0.85, 0.906],
    [-0.6, 0.874],
    [-0.35, 0.856],
    [0, 0.845],
    [0.45, 0.832],
    [0.8, 0.808],
    [ZA_F, 0.782],
    [1.5, 0.76],
    [1.72, 0.733],
    [ZF, 0.652],
  ],
  xr: [
    [ZR, 0.62],
    [-1.7, 0.665],
    [ZA_R, 0.69],
    [-0.8, 0.76],
    [-0.6, 0.79],
    [0, 0.795],
    [0.5, 0.79],
    [0.75, 0.735],
    [ZA_F, 0.69],
    [1.6, 0.66],
    [ZF, 0.6],
  ],
  /** centre line: bonnet (low between the wing tops, a beak at the nose), rear deck */
  yc: [
    [ZR, 0.854],
    [-1.85, 0.89],
    [-1.5, 0.893],
    [-1.1, 0.886],
    [-0.7, 0.868],
    [0, 0.83],
    [OPEN_F, 0.81],
    [0.8, 0.774],
    [ZA_F, 0.704],
    [1.5, 0.648],
    [1.75, 0.6],
    [ZF, 0.55],
  ],
  nUp: [
    [ZR, 2.2],
    [-1.2, 2.8],
    [-0.6, 2.4],
    [0.6, 2.4],
    [1.2, 2.5],
    [ZF, 2.1],
  ],
  tuck: [
    [ZR, 0.2],
    [-1.75, 0.11],
    [-1.5, 0.06],
    [-1.2, 0.05],
    [-0.6, 0.078],
    [0.6, 0.078],
    [ZA_F, 0.05],
    [1.5, 0.07],
    [1.75, 0.14],
    [ZF, 0.24],
  ],
  nLo: [
    [ZR, 2.2],
    [-1.6, 3.0],
    [-1.2, 3.2],
    [1.2, 3.2],
    [1.6, 3.0],
    [ZF, 2.2],
  ],
  /** how far in from the ridge the top has fallen to the bonnet / deck (share of the ridge's x) and the dome */
  tau: [
    [ZR, 0.75],
    [-1.6, 0.62],
    [-1.1, 0.62],
    [0.6, 0.56],
    [ZA_F, 0.38],
    [1.6, 0.38],
    [ZF, 0.52],
  ],
  dome: [
    [ZR, 0.004],
    [-1.6, 0.012],
    [-1.1, 0.012],
    [0.6, 0.008],
    [ZA_F, 0.016],
    [ZF, 0.01],
  ],
};
const ROUND_F = { rz: 0.5, rx: 0.26 };
const ROUND_R = { rz: 0.34, rx: 0.15 };

export interface Section {
  z: number;
  W: number;
  yw: number;
  xr: number;
  yr: number;
  yc: number;
  yu: number;
  xs: number;
  nUp: number;
  nLo: number;
  tau: number;
  dome: number;
}

const FIELDS = ['W', 'yw', 'xr', 'yr', 'yc', 'yu', 'xs', 'nUp', 'nLo', 'tau', 'dome'] as const;
const STEP = 0.002;
let table: Float64Array | null = null;
/** The half section at station z (before the sweep), from a fine table of `exactSection`. */
export function sec(z: number): Section {
  if (!table) {
    const n = Math.ceil(L / STEP) + 1;
    table = new Float64Array(n * FIELDS.length);
    for (let i = 0; i < n; i++) {
      const c = exactSection(ZR + i * STEP);
      FIELDS.forEach((f, j) => (table![i * FIELDS.length + j] = c[f]));
    }
  }
  const u = clamp((z - ZR) / STEP, 0, table.length / FIELDS.length - 1.000001);
  const i = Math.floor(u),
    t = u - i;
  const out = { z } as Section;
  FIELDS.forEach((f, j) => (out[f] = table![i * FIELDS.length + j] * (1 - t) + table![(i + 1) * FIELDS.length + j] * t));
  return out;
}

function exactSection(z: number): Section {
  const W0 = lerpKeys(K.W, z);
  let W = W0;
  const df = z - (ZF - ROUND_F.rz);
  if (df > 0) W -= ROUND_F.rx * (1 - Math.sqrt(Math.max(0, 1 - (df / ROUND_F.rz) ** 2)));
  const dr = ZR + ROUND_R.rz - z;
  if (dr > 0) W -= ROUND_R.rx * (1 - Math.sqrt(Math.max(0, 1 - (dr / ROUND_R.rz) ** 2)));
  const k = W / W0;
  const s: Section = {
    z,
    W,
    yw: lerpKeys(K.yw, z),
    xr: lerpKeys(K.xr, z) * k,
    yr: lerpKeys(K.yr, z),
    yc: lerpKeys(K.yc, z),
    yu: lerpKeys(K.yu, z),
    xs: (W0 - lerpKeys(K.tuck, z)) * k,
    nUp: lerpKeys(K.nUp, z),
    nLo: lerpKeys(K.nLo, z),
    tau: lerpKeys(K.tau, z),
    dome: lerpKeys(K.dome, z),
  };
  return s;
}

/**
 * Sculpting of the body side (m, outwards) at station z and height y: the ND's character line rises from behind the
 * front wheel into the hip over the rear wheel, with a crisp lip above it and the door hollowed out below it.
 */
export function sculpt(z: number, y: number): number {
  const mid = smooth(z, -1.75, -1.35) * (1 - smooth(z, 1.45, 1.8));
  const lineY = THREE.MathUtils.lerp(0.71, 0.53, smooth(z, -0.85, 0.75));
  const d = y - lineY;
  // where the line runs: from the front arch's trailing edge back over the rear wheel
  const run = smooth(z, -1.5, -1.15) * (1 - smooth(z, 0.6, 0.85));
  // above: a narrow lip that makes the edge, and the hip's volume swelling rearwards
  const lip = d > 0 ? 0.0075 * (1 - Math.exp(-d / 0.01)) * Math.exp(-((d / 0.06) ** 2)) : 0;
  const hip = d > 0 ? 0.011 * (1 - Math.exp(-d / 0.02)) * Math.exp(-((d / 0.13) ** 2)) * smooth(z, -1.45, -1.1) * (1 - smooth(z, -0.45, 0.1)) : 0;
  // below: the door hollow, deepest a little under the line, filled again at the sill and towards both arches
  const t = -d;
  const hollow =
    t > 0 ? -0.03 * (1 - Math.exp(-t / 0.014)) * Math.exp(-(((t - 0.06) / 0.12) ** 2)) * smooth(z, -0.95, -0.55) * (1 - smooth(z, 0.35, 0.8)) : 0;
  return mid * (run * (lip + hip) + hollow);
}

const sp = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

/** [x, y] of the half section at parameter s (no sweep). */
export function sectionPoint(c: Section, s: number): [number, number] {
  if (s <= S1) {
    const phi = (Math.PI / 2) * (1 - s / S1);
    const a = c.W - c.xs;
    const y = c.yw - (c.yw - c.yu) * sp(Math.sin(phi), 2 / c.nLo);
    return [c.W - a + a * sp(Math.cos(phi), 2 / c.nLo) + sculpt(c.z, y), y];
  }
  if (s <= S2) {
    const th = ((Math.PI / 2) * (s - S1)) / (S2 - S1);
    const y = c.yw + (c.yr - c.yw) * sp(Math.sin(th), 2 / c.nUp);
    return [c.xr + (c.W - c.xr) * sp(Math.cos(th), 2 / c.nUp) + sculpt(c.z, y), y];
  }
  const t = (s - S2) / (1 - S2);
  return [c.xr * (1 - t), topProfile(c, t)];
}

/** the top from the ridge (t = 0) to the centre line (t = 1): the wing top rolls down into a flat, slightly domed bonnet */
function topProfile(c: Section, t: number): number {
  const valley = c.yc - c.dome;
  const fall = (1 + Math.cos(Math.PI * Math.min(1, t / c.tau))) / 2;
  return valley + (c.yr - valley) * fall + c.dome * smooth(t, c.tau * 0.6, 1);
}

/** s on the body side where the section reaches height y (clamped to the sill / the ridge). */
export function sAtY(c: Section, y: number): number {
  if (y <= c.yu) return 0;
  if (y >= c.yr) return S2;
  if (y <= c.yw) {
    const phi = Math.asin(clamp(((c.yw - y) / (c.yw - c.yu)) ** (c.nLo / 2), 0, 1));
    return S1 * (1 - phi / (Math.PI / 2));
  }
  const th = Math.asin(clamp(((y - c.yw) / (c.yr - c.yw)) ** (c.nUp / 2), 0, 1));
  return S1 + ((S2 - S1) * th) / (Math.PI / 2);
}

/** s on the shoulder / top where the section reaches lateral position x (x ≤ W). */
export function sAtX(c: Section, x: number): number {
  if (x <= c.xr) return S2 + (1 - S2) * (1 - Math.max(0, x) / c.xr);
  const th = Math.acos(clamp(((x - c.xr) / (c.W - c.xr)) ** (c.nUp / 2), 0, 1));
  return S1 + ((S2 - S1) * th) / (Math.PI / 2);
}

/** height of the section's upper outline at lateral position x (−∞ outside the body) */
export function topAtX(c: Section, x: number): number {
  const q = Math.abs(x);
  if (q > c.W) return -Infinity;
  return sectionPoint(c, sAtX(c, q))[1];
}

/** half width of the body side at height y (−∞ below the sill or above the ridge) */
export function sideAtY(c: Section, y: number): number {
  if (y < c.yu - 1e-9 || y > c.yr + 1e-9) return -Infinity;
  return sectionPoint(c, sAtY(c, y))[0];
}

/** Lay both ends back: rounded corners in plan, the nose face leaning back to the bonnet, the tail to the deck. */
export function sweep(x: number, y: number, z: number): number {
  const front = z > 0;
  const band = front ? 0.56 : 0.46;
  const end = front ? ZF : -ZR;
  const t = clamp((Math.abs(z) - (end - band)) / band, 0, 1);
  if (t <= 0) return z;
  const u = Math.min(1.1, Math.abs(x) / HALF_W);
  const cheek = front ? 0.055 * u ** 3 * smooth(y, 0.3, 0.46) * (1 - smooth(y, 0.56, 0.68)) : 0;
  const corner = (front ? 0.11 * u * u : 0.07 * u * u) + cheek;
  const depth = front
    ? 0.13 * smooth(y, 0.5, 0.68) + 0.06 * (1 - smooth(y, 0.2, 0.4))
    : 0.05 * smooth(y, 0.7, 0.88) + 0.06 * (1 - smooth(y, 0.26, 0.44));
  return z - Math.sign(z) * (corner + depth) * t ** 1.35;
}

/** Surface point at station z, parameter s, side ±1 (swept). */
export function skinPoint(z: number, s: number, side = 1): THREE.Vector3 {
  const [x, y] = sectionPoint(sec(z), s);
  return new THREE.Vector3(side * x, y, sweep(x, y, z));
}

/** The cockpit opening's half width at station z (0 outside it). */
export function openingAt(z: number): number {
  const zc = (OPEN_F + OPEN_R) / 2,
    lh = (OPEN_F - OPEN_R) / 2;
  const d = (z - zc) / lh;
  if (Math.abs(d) >= 1) return 0;
  const n = d > 0 ? 9 : 3.6;
  return OPEN_W * (1 - Math.abs(d) ** n) ** (1 / n);
}

/** wheel arch top at station z (the sill height outside the arches) */
export function archAt(z: number): number {
  let y = -Infinity;
  for (const za of [ZA_F, ZA_R]) {
    const dz = z - za;
    if (Math.abs(dz) <= ARCH_R + 1e-6) y = Math.max(y, ARCH_Y + Math.sqrt(Math.max(0, ARCH_R * ARCH_R - dz * dz)));
  }
  return y;
}

/** visible s range of the ring at station z: from the sill (or the arch) to the centre (or the cockpit edge) */
export function sRange(z: number): [number, number, number] {
  const c = sec(z);
  const arch = archAt(z);
  const s0 = arch > c.yu ? sAtY(c, Math.min(arch, c.yr - 0.02)) : 0;
  const o = openingAt(z);
  const s1 = o > 0 ? sAtX(c, o) : 1;
  const sill = Math.max(s0, sAtY(c, DOOR_BOTTOM));
  return [s0, sill, s1];
}

/* ------------------------------------------------------------------ projections used by the trim */

function bisect(f: (v: number) => boolean, lo: number, hi: number, n = 34): number {
  // f(lo) = true, f(hi) = false
  for (let i = 0; i < n; i++) {
    const m = (lo + hi) / 2;
    if (f(m)) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

function inside(z: number, x: number, y: number): boolean {
  const c = sec(z);
  if (y < c.yu) return false;
  const q = Math.abs(x);
  if (y > topAtX(c, q)) return false;
  if (y >= c.yr) return q <= c.xr || y <= topAtX(c, q);
  return q <= sideAtY(c, y);
}

/** z of the nose (front face, bonnet front, wing fronts) seen from straight ahead at (x, y) */
export function frontZ(x: number, y: number): number {
  if (inside(ZF, x, y)) return sweep(x, y, ZF);
  const zs = bisect((z) => inside(z, x, y), ZF - 0.9, ZF);
  return sweep(x, y, zs);
}

/** z of the tail seen from straight behind at (x, y) */
export function rearZ(x: number, y: number): number {
  if (inside(ZR, x, y)) return sweep(x, y, ZR);
  const zs = bisect((z) => inside(z, x, y), ZR + 0.8, ZR);
  return sweep(x, y, zs);
}

/** station whose swept point at (x, y) lands at z */
function stationFor(x: number, y: number, z: number): number {
  if (Math.abs(z) < 1.3) return z;
  let zs = z;
  for (let i = 0; i < 14; i++) zs += z - sweep(x, y, zs);
  return zs;
}

/** x of the body side (+X half) at final z and height y */
export function sideX(z: number, y: number): number {
  let zs = z,
    x = 0;
  for (let i = 0; i < 6; i++) {
    x = sideAtY(sec(zs), y);
    if (!Number.isFinite(x)) return x;
    zs = stationFor(x, y, z);
  }
  return x;
}

/** height of the top surface (bonnet, wing tops, door tops, deck) at (x, final z) */
export function topY(x: number, z: number): number {
  let zs = z,
    y = 0;
  for (let i = 0; i < 6; i++) {
    y = topAtX(sec(zs), x);
    if (!Number.isFinite(y)) return y;
    zs = stationFor(x, y, z);
  }
  return y;
}

/** Is the point (x, y, final z) inside the closed body (cockpit opening ignored)? */
export function inside3D(x: number, y: number, z: number): boolean {
  if (z > ZF + 0.001 || z < ZR - 0.001) return false;
  const zs = stationFor(x, y, z);
  if (zs > ZF + 1e-6 || zs < ZR - 1e-6) return false;
  return inside(zs, x, y);
}

/** First point of the skin along the ray o + t·d (unit d), or null within `far` metres. */
export function castOnto(o: THREE.Vector3, d: THREE.Vector3, far = 1.6, step = 0.012): THREE.Vector3 | null {
  let prev = 0;
  if (inside3D(o.x, o.y, o.z)) return o.clone();
  for (let t = step; t <= far; t += step) {
    if (inside3D(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t)) {
      let a = prev,
        b = t;
      for (let i = 0; i < 22; i++) {
        const m = (a + b) / 2;
        if (inside3D(o.x + d.x * m, o.y + d.y * m, o.z + d.z * m)) b = m;
        else a = m;
      }
      return o.clone().addScaledVector(d, (a + b) / 2);
    }
    prev = t;
  }
  return null;
}

/* ------------------------------------------------------------------ geometry */

export interface Mx5Skin {
  paint: THREE.BufferGeometry;
  door: { paint: THREE.BufferGeometry; lining: THREE.BufferGeometry };
  /** underbody */
  under: THREE.BufferGeometry;
  /** wheel well liners */
  wells: THREE.BufferGeometry;
  /** the inside face of the panels round the cockpit (the rest of the skin is never seen from inside) */
  inner: THREE.BufferGeometry;
  /** ring vertices of the cockpit edge (+X half, static side) for the inner lip */
  stations: number[];
}

function stationList(res: Res): number[] {
  const zs: number[] = [];
  const push = (z: number) => {
    if (z >= ZR - 1e-9 && z <= ZF + 1e-9) zs.push(z);
  };
  for (let z = ZR; z <= ZF + 1e-9; z += res.dz) push(z);
  // the ends: dense (the sweep packs the stations into the nose / tail faces)
  for (let i = 0; i <= res.ends; i++) {
    const t = i / res.ends;
    push(ZF - 0.6 * (1 - t) ** 1.6);
    push(ZR + 0.5 * (1 - t) ** 1.6);
  }
  for (const za of [ZA_F, ZA_R]) {
    const n = res.arch;
    for (let i = 0; i <= n; i++) push(za + ARCH_R * Math.cos((i / n) * Math.PI));
    push(za - ARCH_R - 0.003);
    push(za + ARCH_R + 0.003);
  }
  for (const z of DOOR) push(z);
  // cockpit opening ends: its outline changes fast there
  for (const [end, dir] of [
    [OPEN_F, -1],
    [OPEN_R, 1],
  ] as const) {
    push(end);
    for (const d of [0.0004, 0.002, 0.006, 0.014, 0.026, 0.045, 0.07, 0.1]) push(end + dir * d);
  }
  zs.sort((a, b) => a - b);
  const out: number[] = [];
  for (const z of zs) if (!out.length || z - out[out.length - 1] > 0.00025) out.push(z);
  if (out[out.length - 1] < ZF - 1e-9) out.push(ZF);
  return out;
}

/** ring columns: rocker (below the door), side up to the ridge, top / door top to the centre or the cockpit edge */
const N_ROCK = 4;
/** tessellation: station spacing (m), stations in each end and round each arch, side and top columns */
interface Res {
  dz: number;
  ends: number;
  arch: number;
  side: number;
  top: number;
}
const RES: Record<'game' | 'studio', Res> = {
  game: { dz: 0.05, ends: 24, arch: 20, side: 22, top: 15 },
  studio: { dz: 0.03, ends: 40, arch: 32, side: 32, top: 24 },
};

function ringParams(z: number, res: Res): number[] {
  const N_SIDE = res.side,
    N_TOP = res.top;
  const [s0, sill, s1] = sRange(z);
  const out: number[] = [];
  const ridge = Math.max(sill, Math.min(S2, s1));
  for (let i = 0; i < N_ROCK; i++) out.push(s0 + ((sill - s0) * i) / N_ROCK);
  for (let i = 0; i < N_SIDE; i++) out.push(sill + ((ridge - sill) * i) / N_SIDE);
  for (let i = 0; i <= N_TOP; i++) out.push(ridge + ((s1 - ridge) * i) / N_TOP);
  return out;
}

function geometry(pos: number[], nrm: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Sub-mesh of the shared skin (normals from the whole skin), optionally offset inwards and flipped. */
function subMesh(all: { pos: number[]; nrm: Float32Array }, tris: number[], offset = 0, flip = false) {
  const map = new Map<number, number>();
  const p: number[] = [],
    n: number[] = [],
    out: number[] = [];
  for (const v of tris) {
    let k = map.get(v);
    if (k === undefined) {
      k = p.length / 3;
      map.set(v, k);
      const nx = all.nrm[v * 3],
        ny = all.nrm[v * 3 + 1],
        nz = all.nrm[v * 3 + 2];
      p.push(all.pos[v * 3] - nx * offset, all.pos[v * 3 + 1] - ny * offset, all.pos[v * 3 + 2] - nz * offset);
      if (flip) n.push(-nx, -ny, -nz);
      else n.push(nx, ny, nz);
    }
    out.push(k);
  }
  if (flip)
    for (let i = 0; i < out.length; i += 3) {
      const t = out[i + 1];
      out[i + 1] = out[i + 2];
      out[i + 2] = t;
    }
  return geometry(p, n, out);
}

export function buildSkin(studio = false): Mx5Skin {
  const res = RES[studio ? 'studio' : 'game'];
  const RING = N_ROCK + res.side + res.top + 1;
  const st = stationList(res);
  const nS = st.length;
  const pos: number[] = [];
  // vid[i][j] = +X vertex of station i, column j; the −X twin is +1
  const vid: number[][] = [];
  const sOf: number[][] = [];
  for (let i = 0; i < nS; i++) {
    const c = sec(st[i]);
    const params = ringParams(st[i], res);
    sOf.push(params);
    const row: number[] = [];
    for (const s of params) {
      const [x, y] = sectionPoint(c, s);
      const z = sweep(x, y, st[i]);
      row.push(pos.length / 3);
      pos.push(x, y, z, -x, y, z);
    }
    vid.push(row);
  }
  const statics: number[] = [];
  const doorTris: number[] = [];
  for (let i = 0; i < nS - 1; i++) {
    const zm = (st[i] + st[i + 1]) / 2;
    const inDoor = zm > DOOR[0] && zm < DOOR[1];
    for (let j = 0; j < RING - 1; j++) {
      const A = vid[i][j],
        B = vid[i + 1][j],
        C = vid[i + 1][j + 1],
        D = vid[i][j + 1];
      (inDoor && j >= N_ROCK ? doorTris : statics).push(A, D, C, A, C, B);
      statics.push(A + 1, C + 1, D + 1, A + 1, B + 1, C + 1);
    }
  }
  // nose and tail faces: concentric copies of the end ring shrinking to a point, laid on the sweep
  for (const [i, front] of [
    [nS - 1, true],
    [0, false],
  ] as Array<[number, boolean]>) {
    const z = st[i];
    const c = sec(z);
    const ring: number[] = [];
    // bottom centre → sill → up the side → centre top (+X), then back down the −X side
    const bottom = pos.length / 3;
    pos.push(0, c.yu, sweep(0, c.yu, z));
    ring.push(bottom, ...vid[i]);
    const back = [...vid[i]].reverse().map((v) => v + 1);
    ring.push(...back.slice(1));
    const cy = (c.yu + c.yc) / 2 - 0.02;
    const K2 = 9;
    let prev = ring;
    for (let k = 1; k <= K2; k++) {
      const f = 1 - k / K2;
      const cur: number[] = [];
      if (k === K2) {
        const centre = pos.length / 3;
        pos.push(0, cy, sweep(0, cy, z));
        for (let j = 0; j < ring.length; j++) cur.push(centre);
      } else
        for (const v of ring) {
          const x = pos[v * 3] * f,
            y = cy + (pos[v * 3 + 1] - cy) * f;
          cur.push(pos.length / 3);
          pos.push(x, y, sweep(x, y, z));
        }
      for (let j = 0; j < ring.length; j++) {
        const a = prev[j],
          b = prev[(j + 1) % ring.length],
          cc = cur[(j + 1) % ring.length],
          d = cur[j];
        if (front) statics.push(a, cc, d, a, b, cc);
        else statics.push(a, d, cc, a, cc, b);
      }
      prev = cur;
    }
  }
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  all.setIndex([...statics, ...doorTris]);
  all.computeVertexNormals();
  const nrm = all.getAttribute('normal').array as Float32Array;
  const shared = { pos, nrm };

  return {
    paint: subMesh(shared, statics),
    inner: subMesh(shared, cockpitSide(pos, statics), 0.003, true),
    door: { paint: subMesh(shared, doorTris), lining: subMesh(shared, doorTris, 0.022, true) },
    under: underbody(st),
    wells: wells(),
    stations: st,
  };
}

/** the triangles whose centre lies round the cockpit, above the sills */
function cockpitSide(pos: number[], tris: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    let y = 0,
      z = 0;
    for (let j = 0; j < 3; j++) {
      y += pos[tris[i + j] * 3 + 1] / 3;
      z += pos[tris[i + j] * 3 + 2] / 3;
    }
    if (z > OPEN_R - 0.1 && z < OPEN_F + 0.3 && y > 0.25) out.push(tris[i], tris[i + 1], tris[i + 2]);
  }
  return out;
}

function underbody(st: number[]): THREE.BufferGeometry {
  const p: number[] = [],
    n: number[] = [],
    idx: number[] = [];
  st.forEach((z, i) => {
    const c = sec(z);
    const arch = archAt(z) > c.yu;
    const x = arch ? c.W - 0.3 : c.xs;
    p.push(x, c.yu, sweep(x, c.yu, z), -x, c.yu, sweep(x, c.yu, z));
    n.push(0, -1, 0, 0, -1, 0);
    if (i) idx.push(2 * i - 2, 2 * i + 1, 2 * i - 1, 2 * i - 2, 2 * i, 2 * i + 1);
  });
  return geometry(p, n, idx);
}

/** Wheel well liners: a half cylinder around each wheel from the skin inwards, closed by an inner wall. */
function wells(): THREE.BufferGeometry {
  const p: number[] = [],
    n: number[] = [],
    idx: number[] = [];
  for (const za of [ZA_F, ZA_R]) {
    for (const side of [1, -1]) {
      const base = p.length / 3;
      const N = 30;
      const pts: Array<[number, number]> = [[za - ARCH_R, sec(za - ARCH_R).yu]];
      for (let i = 0; i <= N; i++) {
        const a = Math.PI * (1 - i / N);
        pts.push([za + ARCH_R * Math.cos(a), ARCH_Y + ARCH_R * Math.sin(a)]);
      }
      pts.push([za + ARCH_R, sec(za + ARCH_R).yu]);
      for (const [z, y] of pts) {
        const c = sec(z);
        const xo = Math.max(c.xs, sideAtY(c, Math.min(y, c.yr - 0.02))) - 0.003;
        const xi = c.W - 0.31;
        for (const x of [xo, xi]) {
          p.push(side * x, y, sweep(x, y, z));
          // normal towards the wheel axis
          const dz = za - z,
            dy = ARCH_Y - y,
            l = Math.hypot(dz, dy) || 1;
          n.push(0, dy / l, dz / l);
        }
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = base + i * 2;
        if (side > 0) idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
        else idx.push(a, a + 3, a + 2, a, a + 1, a + 3);
      }
      // inner wall (half disc) at the inboard edge
      const wall = p.length / 3;
      const xi = sec(za).W - 0.31;
      p.push(side * xi, ARCH_Y - 0.1, za);
      n.push(side, 0, 0);
      for (let i = 0; i < pts.length; i++) {
        const [z, y] = pts[i];
        p.push(side * xi, y, z);
        n.push(side, 0, 0);
        if (i) {
          if (side > 0) idx.push(wall, wall + i, wall + i + 1);
          else idx.push(wall, wall + i + 1, wall + i);
        }
      }
    }
  }
  return geometry(p, n, idx);
}

/* ------------------------------------------------------------------ helpers for the trim */

/** Outward unit normal of the skin at station z, parameter s (+X half), by finite differences. */
export function skinNormal(z: number, s: number): THREE.Vector3 {
  const e = 0.0015;
  const a = skinPoint(z, Math.min(1, s + e)),
    b = skinPoint(z, Math.max(0, s - e));
  const c = skinPoint(z + e, s),
    d = skinPoint(z - e, s);
  const ds = a.sub(b),
    dz = c.sub(d);
  return ds.cross(dz).normalize();
}

export const SPLIT = { S1, S2 };
