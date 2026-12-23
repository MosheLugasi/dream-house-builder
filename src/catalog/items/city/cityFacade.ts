import * as THREE from 'three';
import { hashString, seeded } from '../../../model/city/geom';
import { CityMesh, sidePoint, type Bucket, type LodLevel, type Side, type V3 } from './cityGeo';
import { CM, facadeMat, farMat, signUV, windowMat, winStyle, type FacadeSet, type SignName } from './cityMaterials';

/**
 * Building blocks shared by the city buildings: facades with recessed windows, balconies, shop fronts,
 * signs, awnings, roofs crowded with solar water heaters, air conditioners, and the far level of detail.
 * A `CB` wraps one building's geometry buffers (see cityGeo.ts) and its seeded randomness: the same item
 * at the same size and colours always comes out the same.
 */

/** linear RGB of a CSS colour (vertex colours are linear) */
export function rgb(hex: string): number[] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

/** mix two CSS colours (t = 0 → a) */
export function mixHex(a: string, b: string, t: number): string {
  return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
}

/** An opening in a wall: x along the side, y absolute. */
export interface Opening {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** `winStyle(...)` */
  style: number;
  /** depth of the recess (default 0.18) */
  reveal?: number;
  /** a stone sill under it */
  sill?: boolean;
  /** and a stone lintel over it (Jerusalem stone facades) */
  lintel?: boolean;
  /** the glass stands for this many panels side by side / floors one above the other */
  panels?: number;
  rows?: number;
}

/** Room left round a building's body for what stands out of it: sides, front (+z) and back. */
export interface Margins {
  x: number;
  f: number;
  b: number;
}

/** The body inside a footprint with these margins: its size and how far to move it along z. */
export function body(s: { w: number; d: number }, m: Margins): { w: number; d: number; dz: number } {
  return { w: s.w - 2 * m.x, d: s.d - m.f - m.b, dz: (m.b - m.f) / 2 };
}

export interface Bays {
  n: number;
  w: number;
}

/** Split a length into `n` equal bays close to `target` wide. */
export function bays(length: number, target: number, odd = false): Bays {
  let n = Math.max(1, Math.round(length / target));
  if (odd && n % 2 === 0) n = length / (n + 1) >= target * 0.72 ? n + 1 : Math.max(1, n - 1);
  return { n, w: length / n };
}

export class CB {
  readonly m = new CityMesh();
  readonly rnd: () => number;
  private seedN = 0;

  constructor(key: string) {
    this.rnd = seeded(hashString(key));
  }

  rand(a: number, b: number): number {
    return a + (b - a) * this.rnd();
  }
  chance(p: number): boolean {
    return this.rnd() < p;
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rnd() * list.length) % list.length];
  }
  /** a window's own random seed */
  seed(): number {
    return (++this.seedN * 13.37 + this.rnd() * 97) % 997;
  }

  // ---- buckets ----

  wall(set: FacadeSet, color: string, cast = true, lod: LodLevel = 'near'): Bucket {
    // (cityDirt: the height of the window sill above a wall piece – streaks run down from it; 0 = none)
    return this.m.bucket(facadeMat(set), { attrs: { color: 3, cityDirt: 1 }, fill: { color: rgb(color), cityDirt: [0] }, tag: color, cast, lod });
  }
  win(): Bucket {
    // (cityWin2: panels and floors of the opening, depth of its reveal – 0 when unknown)
    return this.m.bucket(windowMat(), { attrs: { cityWin: 4, cityWin2: 4 } });
  }
  mat(m: THREE.Material, cast = true, lod: LodLevel = 'near'): Bucket {
    return this.m.bucket(m, { cast, lod });
  }
  far(color: string): Bucket {
    return this.m.bucket(farMat(), { lod: 'far', attrs: { color: 3, cityFar: 4 }, fill: { color: rgb(color) }, tag: color });
  }

  // ---- walls and windows ----

  /**
   * The wall of one band (a floor) of a side from xa to xb, y0 to y1, with openings cut out of it. Openings
   * must lie inside the band and must not overlap along x.
   */
  band(side: Side, xa: number, xb: number, y0: number, y1: number, wall: Bucket, openings: Opening[] = [], jamb?: Bucket, sill?: Bucket): void {
    const m = this.m;
    const list = openings.slice().sort((a, b) => a.x0 - b.x0);
    let cur = xa;
    for (const o of list) {
      m.sideRect(wall, side, cur, o.x0, y0, y1);
      // (dirt streaks run down from a window sill)
      m.sideRect(wall, side, o.x0, o.x1, y0, o.y0, 0, undefined, o.y0 - y0 > 0.3 ? { cityDirt: [o.y0] } : undefined);
      m.sideRect(wall, side, o.x0, o.x1, o.y1, y1);
      cur = o.x1;
      this.opening(side, o, jamb ?? wall, sill);
    }
    m.sideRect(wall, side, cur, xb, y0, y1);
  }

  /** The glass of an opening, its reveals and sill (the hole itself is left by `band`). */
  opening(side: Side, o: Opening, jamb: Bucket, sill?: Bucket): void {
    const m = this.m;
    const r = o.reveal ?? 0.18;
    const P = (x: number, y: number, d: number) => sidePoint(side, x, y, d);
    const a = side.along;
    if (r > 0) {
      const depthUv = (x: number): [number, number][] => [[x, o.y0], [x + r, o.y0], [x + r, o.y1], [x, o.y1]];
      m.quad(jamb, P(o.x0, o.y0, 0), P(o.x0, o.y0, -r), P(o.x0, o.y1, -r), P(o.x0, o.y1, 0), a, depthUv(0));
      m.quad(jamb, P(o.x1, o.y0, -r), P(o.x1, o.y0, 0), P(o.x1, o.y1, 0), P(o.x1, o.y1, -r), [-a[0], -a[1], -a[2]], depthUv(0));
      m.quad(jamb, P(o.x0, o.y1, 0), P(o.x1, o.y1, 0), P(o.x1, o.y1, -r), P(o.x0, o.y1, -r), [0, -1, 0], [[o.x0, 0], [o.x1, 0], [o.x1, r], [o.x0, r]]);
      if (!(sill && o.sill)) m.quad(jamb, P(o.x0, o.y0, -r), P(o.x1, o.y0, -r), P(o.x1, o.y0, 0), P(o.x0, o.y0, 0), [0, 1, 0], [[o.x0, 0], [o.x1, 0], [o.x1, r], [o.x0, r]]);
    }
    if (sill && o.sill) m.sideBox(sill, side, o.x0 - 0.06, o.x1 + 0.06, o.y0 - 0.07, o.y0, -r, 0.05);
    if (sill && o.lintel) m.sideBox(sill, side, o.x0 - 0.1, o.x1 + 0.1, o.y1, o.y1 + 0.16, 0, 0.035);
    const panels = o.panels ?? 1;
    const rows = o.rows ?? 1;
    m.sideRect(this.win(), side, o.x0, o.x1, o.y0, o.y1, -r, [0, 0, panels, rows], { cityWin: [this.seed(), (o.x1 - o.x0) / panels, (o.y1 - o.y0) / rows, o.style], cityWin2: [panels, rows, r, 0] });
  }

  /** Slab edges: a thin band standing out of every side at each floor line (`ys`). */
  slabEdges(sides: Side[], ys: number[], b: Bucket, h = 0.2, out = 0.035): void {
    for (const side of sides) for (const y of ys) this.m.sideBox(b, side, -out, side.length + out, y - h / 2, y + h / 2, 0, out);
  }

  /** A plain box of wall (string courses, pilasters, parapets) standing on a side. */
  sideBox(b: Bucket, side: Side, x0: number, x1: number, y0: number, y1: number, d0: number, d1: number): void {
    this.m.sideBox(b, side, x0, x1, y0, y1, d0, d1);
  }

  // ---- facade furniture ----

  /** An air-conditioning unit hung on the wall (bottom at y, centred at x). */
  ac(side: Side, x: number, y: number, depth = 0): void {
    const body = this.mat(CM.matte('#e4e3de', 0.6), false);
    const w = 0.82;
    const h = 0.56;
    const t = 0.3;
    this.m.sideBox(body, side, x - w / 2, x + w / 2, y, y + h, depth, depth + t);
    this.m.sideRect(this.mat(CM.acFront(), false), side, x - w / 2 + 0.01, x + w / 2 - 0.01, y + 0.01, y + h - 0.01, depth + t + 0.004, [0, 0, 1, 1]);
    // the bracket
    this.m.sideBox(this.mat(CM.metal('#5d6063'), false), side, x - w / 2 + 0.05, x - w / 2 + 0.09, y - 0.08, y, depth, depth + t);
    this.m.sideBox(this.mat(CM.metal('#5d6063'), false), side, x + w / 2 - 0.09, x + w / 2 - 0.05, y - 0.08, y, depth, depth + t);
  }

  /**
   * A balcony on a side: slab from `x0` to `x1` at floor height `y`, `depth` out of the wall, with a railing
   * ('glass' panels, 'metal' rails or a 'solid' plastered parapet).
   */
  balcony(side: Side, x0: number, x1: number, y: number, depth: number, rail: 'glass' | 'metal' | 'solid', slab: Bucket, railColor: string, parapet?: Bucket): void {
    const m = this.m;
    m.sideBox(slab, side, x0, x1, y - 0.22, y + 0.04, 0, depth);
    const top = y + 1.05;
    const metal = this.mat(CM.metal(railColor), false);
    if (rail === 'solid') {
      const p = parapet ?? slab;
      m.sideBox(p, side, x0, x1, y + 0.04, top, depth - 0.14, depth);
      m.sideBox(p, side, x0, x0 + 0.14, y + 0.04, top, 0, depth - 0.14);
      m.sideBox(p, side, x1 - 0.14, x1, y + 0.04, top, 0, depth - 0.14);
      return;
    }
    if (rail === 'glass') {
      const g = this.mat(CM.railGlass(), false);
      m.sideBox(g, side, x0 + 0.04, x1 - 0.04, y + 0.12, top - 0.05, depth - 0.09, depth - 0.07);
      m.sideBox(g, side, x0 + 0.04, x0 + 0.06, y + 0.12, top - 0.05, 0.02, depth - 0.09);
      m.sideBox(g, side, x1 - 0.06, x1 - 0.04, y + 0.12, top - 0.05, 0.02, depth - 0.09);
    } else {
      for (const k of [0.35, 0.62]) {
        const yy = y + k;
        m.sideBox(metal, side, x0 + 0.03, x1 - 0.03, yy, yy + 0.03, depth - 0.07, depth - 0.04);
        m.sideBox(metal, side, x0 + 0.03, x0 + 0.06, yy, yy + 0.03, 0.02, depth - 0.07);
        m.sideBox(metal, side, x1 - 0.06, x1 - 0.03, yy, yy + 0.03, 0.02, depth - 0.07);
      }
      // posts
      const n = Math.max(1, Math.round((x1 - x0) / 1.3));
      for (let i = 0; i <= n; i++) {
        const x = x0 + 0.05 + ((x1 - x0 - 0.1) * i) / n;
        m.sideBox(metal, side, x - 0.02, x + 0.02, y + 0.04, top, depth - 0.08, depth - 0.04);
      }
      m.sideBox(metal, side, x0 + 0.03, x0 + 0.07, y + 0.04, top, 0.02, 0.06);
      m.sideBox(metal, side, x1 - 0.07, x1 - 0.03, y + 0.04, top, 0.02, 0.06);
    }
    // the handrail
    m.sideBox(metal, side, x0 + 0.02, x1 - 0.02, top - 0.05, top, depth - 0.1, depth - 0.02);
    m.sideBox(metal, side, x0 + 0.02, x0 + 0.08, top - 0.05, top, 0.02, depth - 0.1);
    m.sideBox(metal, side, x1 - 0.08, x1 - 0.02, top - 0.05, top, 0.02, depth - 0.1);
  }

  /** A shop sign (Hebrew name from the atlas) on a box standing out of the wall. */
  sign(side: Side, x0: number, x1: number, y0: number, y1: number, name: SignName | number, out = 0.14, back = '#2c2d30'): void {
    this.m.sideBox(this.mat(CM.matte(back, 0.6), false), side, x0, x1, y0, y1, 0, out);
    this.m.sideRect(this.mat(CM.signs(), false), side, x0 + 0.03, x1 - 0.03, y0 + 0.03, y1 - 0.03, out + 0.004, signUV(name));
  }

  /** A billboard ad face on a side (the ad is picked by the billboard's position, see `CM.ads`). */
  ad(side: Side, x0: number, x1: number, y0: number, y1: number, depth: number): void {
    this.m.sideRect(this.mat(CM.ads(), false), side, x0, x1, y0, y1, depth, [0, 0, 1, 1]);
  }

  /** A sloping fabric awning over a shop window, from the wall at `top` out by `out`, dropping `drop`. */
  awning(side: Side, x0: number, x1: number, top: number, out: number, drop: number, color: string, striped: boolean): void {
    const b = this.mat(CM.awning(color, striped), true);
    const P = (x: number, y: number, d: number) => sidePoint(side, x, y, d);
    const n = side.n;
    const slope = Math.hypot(out, drop);
    const nn: V3 = [n[0] * drop / slope, out / slope, n[2] * drop / slope];
    this.m.quad(b, P(x0, top - drop, out), P(x1, top - drop, out), P(x1, top, 0), P(x0, top, 0), nn, [[x0, 0], [x1, 0], [x1, slope], [x0, slope]]);
    // valance
    this.m.quad(b, P(x0, top - drop - 0.22, out), P(x1, top - drop - 0.22, out), P(x1, top - drop, out), P(x0, top - drop, out), n, [[x0, 0], [x1, 0], [x1, 0.22], [x0, 0.22]]);
  }

  // ---- roofs ----

  /** Parapet walls around a w × d roof at y (outer faces flush with the facade). */
  parapet(b: Bucket, w: number, d: number, y: number, h: number, t = 0.22, cx = 0, cz = 0, cap?: Bucket): void {
    const m = this.m;
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    m.box(b, x0, y, z1 - t, x1, y + h, z1);
    m.box(b, x0, y, z0, x1, y + h, z0 + t);
    m.box(b, x0, y, z0 + t, x0 + t, y + h, z1 - t);
    m.box(b, x1 - t, y, z0 + t, x1, y + h, z1 - t);
    if (cap) {
      // a coping that overhangs: its shadow line finishes the facade
      const c = 0.07;
      const ch = 0.1;
      m.box(cap, x0 - c, y + h, z1 - t - c, x1 + c, y + h + ch, z1 + c);
      m.box(cap, x0 - c, y + h, z0 - c, x1 + c, y + h + ch, z0 + t + c);
      m.box(cap, x0 - c, y + h, z0 + t + c, x0 + t + c, y + h + ch, z1 - t - c);
      m.box(cap, x1 - t - c, y + h, z0 + t + c, x1 + c, y + h + ch, z1 - t - c);
    }
  }

  /** The roof surface (gravel / bitumen) over x0..x1 × z0..z1 at y. */
  roofDeck(x0: number, x1: number, z0: number, z1: number, y: number, color = '#b9b6ae'): void {
    // (a hair inside the walls: its edge in their plane flickers)
    const i = 0.015;
    this.m.box(this.mat(CM.roof(color), false), x0 + i, y - 0.05, z0 + i, x1 - i, y, z1 - i, 'bottom');
  }

  /**
   * Solar water heaters (a collector and a tank on a frame, one per flat – the Israeli roof) in rows in
   * the region; skips the `avoid` boxes. Returns how many were placed.
   */
  solarHeaters(x0: number, x1: number, z0: number, z1: number, y: number, count: number, avoid: Array<[number, number, number, number]> = []): number {
    const m = this.m;
    const panel = this.mat(CM.solar(), true);
    const tank = this.mat(CM.metal('#dcdcd6', 0.35, 0.5), true);
    const frame = this.mat(CM.metal('#6c6f72', 0.5, 0.6), false);
    const pitch = 1.25;
    const rowD = 2.5;
    let placed = 0;
    for (let z = z1 - 0.3; z - 2.0 >= z0 && placed < count; z -= rowD) {
      for (let x = x0 + pitch / 2; x + pitch / 2 <= x1 && placed < count; x += pitch) {
        const zb = z - 2.0;
        if (avoid.some(([ax0, ax1, az0, az1]) => x + 0.6 > ax0 && x - 0.6 < ax1 && z > az0 && zb < az1)) continue;
        // collector tilted towards +z, its low edge at z
        m.tiltedPanel(panel, x, y + 0.25, z - 0.1, 0.95, 1.75, 0.62, 0.05);
        // the tank lies across the top of the collector
        m.cylX(tank, x, y + 1.42, zb + 0.32, 0.27, 1.05, 8);
        m.box(frame, x - 0.5, y, zb + 0.2, x - 0.46, y + 1.2, zb + 0.24);
        m.box(frame, x + 0.46, y, zb + 0.2, x + 0.5, y + 1.2, zb + 0.24);
        placed++;
      }
    }
    return placed;
  }

  /** Round water tanks on a roof (top of the stair room). */
  tanks(cx: number, y: number, cz: number, n: number, r = 0.45, h = 0.75): void {
    const b = this.mat(CM.matte('#e8e6df', 0.55), true);
    for (let i = 0; i < n; i++) this.m.cylY(b, cx + (i - (n - 1) / 2) * (r * 2 + 0.25), y, cz, r, h, 10);
  }

  /** A rooftop box (stair / lift room, plant room) with a door on its front. */
  roofRoom(b: Bucket, cx: number, cz: number, w: number, d: number, y: number, h: number, door = true): void {
    this.m.box(b, cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, 'bottom');
    if (door) {
      const side: Side = { origin: [cx - w / 2, 0, cz + d / 2], along: [1, 0, 0], n: [0, 0, 1], length: w, u0: 0 };
      this.m.sideRect(this.win(), side, w / 2 - 0.45, w / 2 + 0.45, y, y + 2.0, 0.012, [0, 0, 1, 1], { cityWin: [this.seed(), 0.9, 2.0, winStyle('door', { tint: 0 })] });
    }
  }

  /** Air-conditioning condensers / chillers in a row on a roof. */
  roofUnits(x0: number, x1: number, z: number, y: number, n: number, big = false): void {
    const body = this.mat(CM.metal('#cfd1cf', 0.5, 0.3), true);
    const grille = this.mat(CM.metal('#3c3f42', 0.6, 0.4), false);
    const w = big ? 2.2 : 1.0;
    const h = big ? 1.6 : 0.8;
    const d = big ? 1.4 : 0.5;
    const step = (x1 - x0) / n;
    for (let i = 0; i < n; i++) {
      const cx = x0 + step * (i + 0.5);
      if (step < w + 0.2) continue;
      this.m.box(body, cx - w / 2, y, z - d / 2, cx + w / 2, y + h, z + d / 2, 'bottom');
      if (big) this.m.cylY(grille, cx - w / 4, y + h, z, 0.35, 0.05, 10);
      if (big) this.m.cylY(grille, cx + w / 4, y + h, z, 0.35, 0.05, 10);
    }
  }

  /** A thin antenna mast. */
  antenna(x: number, y: number, z: number, h: number): void {
    const b = this.mat(CM.metal('#8a8d90', 0.4, 0.7), false);
    this.m.box(b, x - 0.03, y, z - 0.03, x + 0.03, y + h, z + 0.03);
    this.m.box(b, x - 0.5, y + h * 0.75, z - 0.02, x + 0.5, y + h * 0.75 + 0.03, z + 0.02);
    this.m.box(b, x - 0.35, y + h * 0.9, z - 0.02, x + 0.35, y + h * 0.9 + 0.03, z + 0.02);
  }

  // ---- far level of detail ----

  /**
   * One side of the far box: a painted window grid of `cols` × `rows` cells over y0..y1 (`frac` = window
   * width, height and sill as fractions of a cell; `style` see FAR).
   */
  farSide(side: Side, x0: number, x1: number, y0: number, y1: number, cols: number, rows: number, frac: [number, number, number], style: number, color: string): void {
    this.m.sideRect(this.far(color), side, x0, x1, y0, y1, 0, [0, 0, cols, rows], { cityFar: [frac[0], frac[1], frac[2], style] });
  }

  /** The far roof / blank box tops. */
  farBox(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, color: string, style = 4, skip = 'bottom'): void {
    const b = this.far(color);
    const start = b.extra.get('cityFar')!.data.length / 4;
    this.m.box(b, x0, y0, z0, x1, y1, z1, skip);
    // (box() writes default attribute values: set the style of what was just added)
    const at = b.extra.get('cityFar')!.data;
    for (let i = start; i < at.length / 4; i++) at.a[i * 4 + 3] = style;
  }

  /**
   * The finished object. Builders make the body smaller than the item's footprint by what stands out of it
   * (balconies, canopies, signs) and put it back in place here: `dz` moves it along z.
   */
  toObject(name: string, lodDistance: number, dz = 0): THREE.Group {
    this.m.shift(0, dz);
    const g = this.m.toObject(name);
    g.userData.anchors = { boxes: this.m.boxes.map((b) => ({ ...b })) };
    g.userData.lodDistance = lodDistance;
    return g;
  }
}

export { boxSides } from './cityGeo';

/** Draw a flat roof plan: fill, outline and a few rectangles (x, z centre; w, d; colour). */
export function planRoof(ctx: CanvasRenderingContext2D, w: number, d: number, fill: string, details: Array<[number, number, number, number, string]> = [], outline = '#4a4a4a'): void {
  ctx.fillStyle = fill;
  ctx.fillRect(-w / 2, -d / 2, w, d);
  for (const [x, z, dw, dd, c] of details) {
    const x0 = Math.max(-w / 2, x - dw / 2);
    const z0 = Math.max(-d / 2, z - dd / 2);
    const x1 = Math.min(w / 2, x + dw / 2);
    const z1 = Math.min(d / 2, z + dd / 2);
    if (x1 <= x0 || z1 <= z0) continue;
    ctx.fillStyle = c;
    ctx.fillRect(x0, z0, x1 - x0, z1 - z0);
  }
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(0.12, Math.min(w, d) * 0.012);
  const lw = ctx.lineWidth / 2;
  ctx.strokeRect(-w / 2 + lw, -d / 2 + lw, w - 2 * lw, d - 2 * lw);
  // the front (street side) is marked with a thicker line
  ctx.beginPath();
  ctx.moveTo(-w / 2 + lw, d / 2 - lw * 2);
  ctx.lineTo(w / 2 - lw, d / 2 - lw * 2);
  ctx.lineWidth = lw * 4;
  ctx.stroke();
}
