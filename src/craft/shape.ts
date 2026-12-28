/**
 * The shape of a body as numbers: smooth cross-sections between the stations the player set, their areas and
 * circumferences. Shared by the physics (`model.ts`) and the 3D model (`build/`), so what is seen is what is weighed.
 */
import type { BodyDesign, CabinDesign, CraftDesign, Station, WingDesign } from './design';
import { areaOf, clamp } from './design';

export interface Section {
  /** half width, top and bottom edge (from the middle line) */
  w: number;
  hi: number;
  lo: number;
}

/** monotone cubic through the stations (Fritsch–Carlson): smooth, and never bulges past what was drawn */
function ease(ts: number[], vs: number[], t: number): number {
  const n = ts.length;
  if (t <= ts[0]) return vs[0];
  if (t >= ts[n - 1]) return vs[n - 1];
  let i = 0;
  while (t > ts[i + 1]) i++;
  const slope = (k: number) => (vs[k + 1] - vs[k]) / (ts[k + 1] - ts[k]);
  const tangent = (k: number) => {
    if (k === 0) return slope(0);
    if (k === n - 1) return slope(n - 2);
    const a = slope(k - 1);
    const b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = ts[i + 1] - ts[i];
  const x = (t - ts[i]) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  return (2 * x3 - 3 * x2 + 1) * vs[i] + (x3 - 2 * x2 + x) * h * tangent(i) + (3 * x2 - 2 * x3) * vs[i + 1] + (x3 - x2) * h * tangent(i + 1);
}

export function sectionAt(st: readonly Station[], t: number): Section {
  const ts = st.map((s) => s.t);
  return {
    w: ease(ts, st.map((s) => s.w), t),
    hi: ease(ts, st.map((s) => s.hi), t),
    lo: ease(ts, st.map((s) => s.lo), t),
  };
}

/** place along the body (m from its middle, + = forward) ↔ share of the length */
export const tOf = (b: Pick<BodyDesign, 'len'>, z: number): number => clamp(z / b.len + 0.5, 0, 1);
export const zOf = (b: Pick<BodyDesign, 'len'>, t: number): number => (t - 0.5) * b.len;

export function sectionZ(b: BodyDesign, z: number): Section {
  return sectionAt(b.st, tOf(b, z));
}

/** exponent of the superellipse a section is: 2 = an ellipse, large = a box */
export const cornerOf = (round: number): number => 2 + 14 * (1 - clamp(round, 0, 1)) ** 2.2;

/** a point of a section's outline; `a` = angle from straight up, going to +x (the left side) */
export function outline(s: Section, round: number, a: number): [x: number, y: number] {
  const n = 2 / cornerOf(round);
  const sn = Math.sin(a);
  const cs = Math.cos(a);
  const h = (s.hi - s.lo) / 2;
  const mid = (s.hi + s.lo) / 2;
  return [Math.sign(sn) * Math.abs(sn) ** n * s.w, mid + Math.sign(cs) * Math.abs(cs) ** n * h];
}

export function sectionArea(s: Section, round: number): number {
  // superellipse area / its box: 0.785 (ellipse) … ~0.99
  const n = cornerOf(round);
  const k = 1 - 0.2146 * (2 / n) ** 1.6;
  return 2 * s.w * (s.hi - s.lo) * k;
}

export function sectionRing(s: Section, round: number): number {
  const a = s.w;
  const b = (s.hi - s.lo) / 2;
  const e = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  const box = 4 * (a + b);
  return e + (box - e) * (1 - clamp(round, 0, 1)) ** 0.8;
}

export interface BodySlice extends Section {
  z: number;
  dz: number;
  area: number;
  ring: number;
}

export const SLICES = 16;

export function slices(b: BodyDesign, n = SLICES): BodySlice[] {
  const out: BodySlice[] = [];
  const dz = b.len / n;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const s = sectionAt(b.st, t);
    out.push({ ...s, z: zOf(b, t), dz, area: sectionArea(s, b.round), ring: sectionRing(s, b.round) });
  }
  return out;
}

/** half the cabin's width */
export function cabinHalf(d: Pick<CraftDesign, 'body' | 'cabin'>): number {
  return Math.max(0.24, sectionZ(d.body, d.cabin.z).w * d.cabin.w);
}

/** the cabin's ends, kept on the body */
export function cabinSpan(b: BodyDesign, c: CabinDesign): { z0: number; z1: number } {
  const half = Math.min(c.len, b.len * 0.96) / 2;
  const z = clamp(c.z, -b.len / 2 + half + 0.02, b.len / 2 - half - 0.02);
  return { z0: z - half, z1: z + half };
}

/** where the driver sits: hips (seat surface) above the ground, and how */
export interface SeatPlace {
  y: number;
  z: number;
  floor: number;
  pose: 'sit' | 'moto';
}

export function seatPlace(d: Pick<CraftDesign, 'body' | 'cabin'>): SeatPlace {
  const { body, cabin } = d;
  const { z0, z1 } = cabinSpan(body, cabin);
  if (cabin.kind === 'saddle') {
    const s = sectionZ(body, cabin.z);
    return { y: body.y + s.hi + 0.06, z: cabin.z, floor: body.y + s.lo, pose: 'moto' };
  }
  // the front seat: behind the windscreen, in the front row
  const row = cabin.seats > 2 ? 0.62 : 0.5;
  const z = z0 + (z1 - z0) * row;
  const s = sectionZ(body, z);
  const top = body.y + s.hi;
  const floor = body.y + s.lo + 0.05;
  if (cabin.kind === 'none') return { y: top + 0.08, z, floor: top, pose: 'sit' };
  // as low as the body is deep, head under the roof
  const roof = cabin.kind === 'closed' || cabin.kind === 'bubble' ? top + cabin.h : Infinity;
  const y = Math.max(floor + 0.14, Math.min(top - 0.12, roof - 0.92, floor + 0.38));
  return { y, z, floor, pose: 'sit' };
}

// ---- wings -----------------------------------------------------------------------------------------

export interface WingGeo {
  area: number;
  /** aspect ratio */
  ar: number;
  /** length of one half (fins: the whole height) */
  half: number;
  /** mean chord */
  mac: number;
}

export function wingGeo(w: WingDesign): WingGeo {
  const area = areaOf(w);
  const one = w.up && w.x > 0.02 ? area / 2 : area;
  return { area, ar: (w.span * w.span) / Math.max(1e-3, one), half: w.up ? w.span : w.span / 2, mac: one / w.span };
}

/** The chord and the middle of the chord at a share `s` (0 root … 1 tip) of a wing's half, on side `side` (+1 = left). */
export function wingAt(w: WingDesign, s: number, side: 1 | -1): { x: number; y: number; z: number; chord: number } {
  const g = wingGeo(w);
  const chord = w.chord * (1 - (1 - w.taper) * s);
  const out = g.half * s;
  const back = Math.tan((w.sweep * Math.PI) / 180) * out;
  const di = (w.dihedral * Math.PI) / 180;
  // (the quarter-chord line is what is swept)
  const z = w.z + w.chord / 4 - back - chord / 4;
  if (w.up) return { x: side * (w.x + Math.sin(di) * out), y: w.y + Math.cos(di) * out, z, chord };
  return { x: side * Math.cos(di) * out, y: w.y + Math.sin(di) * out, z, chord };
}

/** the whole vehicle's box: half width, height, front and back end */
export function boundsOf(d: CraftDesign): { w: number; h: number; z0: number; z1: number; bodyW: number; bodyH: number } {
  let half = 0.2;
  let top = 0.3;
  let z0 = -d.body.len / 2;
  let z1 = d.body.len / 2;
  for (const s of slices(d.body)) {
    half = Math.max(half, s.w);
    top = Math.max(top, d.body.y + s.hi);
  }
  const { z0: c0, z1: c1 } = cabinSpan(d.body, d.cabin);
  if (d.cabin.kind === 'closed' || d.cabin.kind === 'bubble' || d.cabin.kind === 'open')
    top = Math.max(top, d.body.y + Math.max(sectionZ(d.body, c0).hi, sectionZ(d.body, c1).hi, sectionZ(d.body, d.cabin.z).hi) + d.cabin.h);
  for (const w of d.wheels) {
    half = Math.max(half, w.x + w.w / 2);
    top = Math.max(top, w.r * 2);
    z0 = Math.min(z0, w.z - w.r);
    z1 = Math.max(z1, w.z + w.r);
  }
  // (what traffic and walls bump into: the body and its wheels, not the wing tips)
  const bodyW = half * 2;
  const bodyH = top;
  for (const w of d.wings)
    for (const s of [0, 1]) {
      const p = wingAt(w, s, 1);
      half = Math.max(half, Math.abs(p.x));
      top = Math.max(top, p.y + 0.05);
      z0 = Math.min(z0, p.z - p.chord / 2);
      z1 = Math.max(z1, p.z + p.chord / 2);
    }
  for (const e of d.engines) {
    half = Math.max(half, e.x + (e.out === 'prop' || e.out === 'rotor' ? e.d / 2 : 0.2));
    top = Math.max(top, e.out === 'rotor' ? e.y + e.shaft + 0.1 : e.y + (e.out === 'prop' ? e.d / 2 : 0.2));
  }
  for (const x of d.extras) {
    if (x.kind === 'floats' || x.kind === 'skids') {
      half = Math.max(half, x.x + 0.35);
      z0 = Math.min(z0, x.z - x.size / 2);
      z1 = Math.max(z1, x.z + x.size / 2);
    }
    if (x.kind === 'balloon') top = Math.max(top, x.y + balloonAxes(x.size).r);
    if (x.kind === 'sail') top = Math.max(top, x.y + sailSize(x.size).h);
  }
  return { w: half * 2, h: top, z0, z1, bodyW, bodyH };
}

/** a balloon of `vol` m³: a fat cigar, 2.6 times as long as it is wide */
export function balloonAxes(vol: number): { r: number; l: number } {
  const r = Math.cbrt((3 * vol) / (4 * Math.PI * 2.6));
  return { r, l: r * 2.6 };
}

/** a pair of floats of a length: their radius */
export const floatRadius = (len: number): number => 0.045 * len + 0.12;

export function sailSize(area: number): { h: number; foot: number } {
  const h = Math.sqrt(area * 2 * 2.1);
  return { h: h + 0.6, foot: (2 * area) / h };
}
