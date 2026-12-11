// src/model/city/fill.ts
import { clampSize, getFurniture } from '../../catalog';
import type { Building, FurnitureItem, SiteArea, Vec2 } from '../types';
import type { CityZone, ZoneKind } from './zones';
import { formHeight } from './forms';
import { parkingLayout } from './parking';
import {
  add,
  axisX,
  axisZ,
  bounds,
  dot,
  hashString,
  len,
  mul,
  norm,
  obbCorners,
  obbInside,
  obbOverlap,
  obbPoint,
  pointInObb,
  pointInPolygon,
  rotationFacing,
  seeded,
  signedArea,
  sub,
  type OBB,
} from './geom';

export interface ZoneContent { buildings: Building[]; props: FurnitureItem[]; areas: SiteArea[] }

/**
 * Fills a city zone (a block between streets, see `zones.ts`) with what stands in it: buildings fronting
 * the streets, and between them paths, gardens, parking, trees and street furniture. City buildings are
 * compact parametric catalog items placed as site props (`city-*`, src/catalog/items/city), so a whole
 * district stays small in the saved project.
 *
 * Deterministic (same zone -> same content). Pure: no DOM, no store. Content must not cross the polygon.
 * Solid things never overlap each other; ground patches (paving, lawns, parking lots) never overlap each
 * other and solid things stay off paths and parking aisles.
 */
export function fillZone(zone: CityZone): ZoneContent {
  const f = new Filler(zone);
  if (f.ok) FILL[zone.kind](f);
  return f.out;
}

// ---------------------------------------------------------------------------------------------------
// the filler: placement with containment / overlap checks

interface Chain {
  pts: Vec2[];
  cum: number[];
  length: number;
}

/** a building proposed for a lot */
type Spec = { id: string; w: number; d: number; h: number; colors?: Record<string, string> };

interface Lot {
  obb: OBB;
  /** inward normal of the street the lot fronts (its front faces -n) */
  n: Vec2;
  /** distance from the street (polygon edge) to the lot's front */
  setback: number;
}

/** finish ids of the ground patches (SiteArea finishes / `city-*` patch items) */
type PatchKind = 'paving' | 'lawn' | 'asphalt';
const PATCH_FINISH: Record<PatchKind, string> = { paving: 'pavers', lawn: 'grass', asphalt: 'asphalt' };
const PATCH_ITEM: Record<PatchKind, string> = { paving: 'city-paving', lawn: 'city-lawn', asphalt: 'city-asphalt' };
const PATCH_H = 0.03;
/** a car park is taller than its asphalt: wheel stops */
const LOT_H = 0.15;

const left = (t: Vec2): Vec2 => ({ x: -t.y, y: t.x });
const round3 = (v: number) => Math.round(v * 1000) / 1000 + 0; // + 0: no -0 (it does not survive JSON)
const quant = (v: number, step: number) => Math.round(v / step) * step;

class Filler {
  readonly zone: CityZone;
  readonly poly: Vec2[];
  readonly frontage: Set<number>;
  readonly rng: () => number;
  readonly out: ZoneContent = { buildings: [], props: [], areas: [] };
  readonly solids: OBB[] = [];
  /** where solid props must not go (paths, plazas, parking aisles) */
  readonly keepOut: OBB[] = [];
  readonly patches: OBB[] = [];
  readonly chains: Chain[];
  readonly area: number;
  readonly center: Vec2;
  /** rotation of the main street: local x runs along it, the front (+Z) faces it */
  readonly frameRot: number;
  readonly ok: boolean;
  private n = 0;

  constructor(zone: CityZone) {
    this.zone = zone;
    this.rng = seeded((zone.seed | 0) ^ hashString(zone.id));
    let poly = (zone.polygon ?? []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p) => ({ x: p.x, y: p.y }));
    const n = poly.length;
    let front = (zone.frontage ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < n);
    // interior on the left of every edge (positive area); edge i of the reversed polygon is edge n-2-i
    if (signedArea(poly) < 0) {
      poly = poly.slice().reverse();
      front = front.map((i) => (((n - 2 - i) % n) + n) % n);
    }
    this.poly = poly;
    this.area = Math.abs(signedArea(poly));
    this.ok = n >= 3 && this.area > 20;
    if (!front.length && n >= 3) {
      // no street given: the longest edge is the front
      let best = 0;
      for (let i = 1; i < n; i++) if (this.edgeLen(i) > this.edgeLen(best)) best = i;
      front = [best];
    }
    this.frontage = new Set(front);
    this.chains = this.ok ? this.buildChains() : [];
    let cx = 0;
    let cy = 0;
    for (const p of poly) {
      cx += p.x;
      cy += p.y;
    }
    this.center = n ? { x: cx / n, y: cy / n } : { x: 0, y: 0 };
    if (!pointInPolygon(this.center, poly) && n) this.center = this.interiorPoint();
    const main = this.chains[0];
    if (main) {
      const t = norm(sub(main.pts[main.pts.length - 1], main.pts[0]));
      this.frameRot = rotationFacing(mul(left(t), -1));
    } else this.frameRot = 0;
  }

  private edgeLen(i: number): number {
    const a = this.poly[i];
    const b = this.poly[(i + 1) % this.poly.length];
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private interiorPoint(): Vec2 {
    const b = bounds(this.poly);
    for (let k = 1; k < 400; k++) {
      const p = { x: b.x0 + (b.x1 - b.x0) * ((k * 0.618) % 1), y: b.y0 + (b.y1 - b.y0) * ((k * 0.414) % 1) };
      if (pointInPolygon(p, this.poly)) return p;
    }
    return this.poly[0];
  }

  /** consecutive frontage edges that turn less than ~40° form one street front (a curved street is many short edges) */
  private buildChains(): Chain[] {
    const n = this.poly.length;
    const isF = (i: number) => this.frontage.has(((i % n) + n) % n);
    const turn = (i: number) => {
      // turn angle at vertex i+1 between edge i and edge i+1
      const a = this.poly[i % n];
      const b = this.poly[(i + 1) % n];
      const c = this.poly[(i + 2) % n];
      const u = norm(sub(b, a));
      const v = norm(sub(c, b));
      return Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
    };
    const joins = (i: number) => isF(i) && isF(i + 1) && turn(i) < 0.7;
    // start chains at frontage edges whose predecessor does not join them
    const chains: Chain[] = [];
    const used = new Set<number>();
    for (let i = 0; i < n; i++) {
      if (!isF(i) || used.has(i)) continue;
      let start = i;
      let guard = 0;
      while (joins(start - 1 + n) && guard++ < n && !used.has((start - 1 + n) % n) && (start - 1 + n) % n !== i) start = (start - 1 + n) % n;
      const pts: Vec2[] = [this.poly[start]];
      let e = start;
      guard = 0;
      do {
        used.add(e % n);
        pts.push(this.poly[(e + 1) % n]);
        if (!joins(e) || used.has((e + 1) % n)) break;
        e = (e + 1) % n;
      } while (guard++ < n);
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + len(sub(pts[k], pts[k - 1])));
      chains.push({ pts, cum, length: cum[cum.length - 1] });
    }
    return chains.sort((a, b) => b.length - a.length);
  }

  rand(a: number, b: number): number {
    return a + (b - a) * this.rng();
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rng() * list.length) % list.length];
  }

  chance(p: number): boolean {
    return this.rng() < p;
  }

  id(prefix: string): string {
    return `${this.zone.id}-${prefix}${(this.n++).toString(36)}`;
  }

  pointAt(c: Chain, s: number): Vec2 {
    const t = Math.max(0, Math.min(c.length, s));
    let k = 1;
    while (k < c.cum.length - 1 && c.cum[k] < t) k++;
    const a = c.pts[k - 1];
    const b = c.pts[k];
    const seg = c.cum[k] - c.cum[k - 1] || 1;
    const u = (t - c.cum[k - 1]) / seg;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  }

  inside(o: OBB, margin = 0.25): boolean {
    return obbInside(o, this.poly, margin);
  }

  free(o: OBB, gap = 0.4, keepOut = true): boolean {
    for (const s of this.solids) if (obbOverlap(o, s, gap)) return false;
    if (keepOut) for (const k of this.keepOut) if (obbOverlap(o, k, 0.1)) return false;
    return true;
  }

  /** Place a catalog item (solid unless told otherwise). Returns the item or null when it does not fit. */
  prop(
    catalogId: string,
    at: Vec2,
    rot: number,
    opts: { size?: { w: number; d: number; h: number }; colors?: Record<string, string>; solid?: boolean; gap?: number; margin?: number; keepOut?: boolean; ground?: boolean } = {},
  ): FurnitureItem | null {
    const def = getFurniture(catalogId);
    if (!def) return null;
    const size = opts.size ?? def.size;
    // only sizes the item accepts (the game would clamp anything else – and then it might not fit)
    if (opts.size) {
      const k = clampSize(def, size);
      if (Math.abs(k.w - size.w) > 1e-6 || Math.abs(k.d - size.d) > 1e-6 || Math.abs(k.h - size.h) > 1e-6) return null;
    }
    const o: OBB = { x: at.x, y: at.y, hw: size.w / 2, hd: size.d / 2, rot };
    const solid = opts.solid ?? !opts.ground;
    if (!this.inside(o, opts.margin ?? 0.25)) return null;
    if (solid && !this.free(o, opts.gap ?? 0.4, opts.keepOut ?? true)) return null;
    if (opts.ground) {
      for (const p of this.patches) if (obbOverlap(o, p, -0.02)) return null;
      this.patches.push(o);
    }
    const item: FurnitureItem = { id: this.id('p'), catalogId, x: round3(at.x), y: round3(at.y), rotation: round3(rot), elevation: 0 };
    if (opts.size) item.size = { w: round3(size.w), d: round3(size.d), h: round3(size.h) };
    if (opts.colors) item.colors = opts.colors;
    this.out.props.push(item);
    if (solid) this.solids.push(o);
    return item;
  }

  /** A ground patch (paving, lawn, asphalt): an axis-aligned one is a site area, a turned one a flat item. */
  patch(kind: PatchKind, o: OBB, keepOut = false): boolean {
    if (o.hw < 0.4 || o.hd < 0.4) return false;
    if (!this.inside(o, 0.02)) return false;
    for (const p of this.patches) if (obbOverlap(o, p, -0.02)) return false;
    const s = Math.sin(2 * o.rot);
    if (Math.abs(s) < 1e-6) {
      const cs = obbCorners(o);
      const b = bounds(cs);
      this.out.areas.push({ id: this.id('a'), x0: round3(b.x0), y0: round3(b.y0), x1: round3(b.x1), y1: round3(b.y1), finish: PATCH_FINISH[kind] });
    } else {
      this.out.props.push({
        id: this.id('g'),
        catalogId: PATCH_ITEM[kind],
        x: round3(o.x),
        y: round3(o.y),
        rotation: round3(o.rot),
        elevation: 0,
        size: { w: round3(o.hw * 2), d: round3(o.hd * 2), h: PATCH_H },
      });
    }
    this.patches.push(o);
    if (keepOut) this.keepOut.push(o);
    return true;
  }

  /**
   * A painted surface parking lot (item) with parked cars in its bays: `cars` drivable ones (full vehicle
   * items, costly: at most one per lot) and light `city-car`s in about `parked` of the other bays.
   */
  parkingLot(o: OBB, cars: number, parked = 0.55): boolean {
    cars = Math.min(cars, 1);
    if (o.hw * 2 < 6 || o.hd * 2 < 11) return false;
    if (!this.inside(o, 0.1)) return false;
    for (const p of this.patches) if (obbOverlap(o, p, -0.02)) return false;
    if (!this.free(o, 0.3)) return false;
    const w = quant(o.hw * 2, 0.5);
    const d = quant(o.hd * 2, 0.5);
    const lot: OBB = { ...o, hw: w / 2, hd: d / 2 };
    if (!this.inside(lot, 0.05)) return false;
    this.out.props.push({ id: this.id('g'), catalogId: 'city-parking-lot', x: round3(o.x), y: round3(o.y), rotation: round3(o.rot), elevation: 0, size: { w, d, h: LOT_H } });
    this.patches.push(lot);
    this.keepOut.push(lot);
    const layout = parkingLayout(w, d);
    const bays = layout.bays.slice();
    // cars: deterministic shuffle; the first one is a full drivable vehicle, the rest light `city-car`s
    for (let i = bays.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [bays[i], bays[j]] = [bays[j], bays[i]];
    }
    let placed = 0;
    for (const b of bays) {
      const drivable = placed < cars;
      if (!drivable && this.rng() >= parked) continue;
      const at = obbPoint(lot, b.x, b.z + b.dir * 0.15);
      // nose in: the car's front points to the closed end of the bay
      const rot = lot.rot + (b.dir > 0 ? 0 : Math.PI);
      const id = drivable ? this.pick(PARKED_CARS) : 'city-car';
      const def = getFurniture(id);
      if (!def) continue;
      const size = drivable ? def.size : this.pick(CITY_CARS);
      const o2: OBB = { x: at.x, y: at.y, hw: size.w / 2, hd: size.d / 2, rot };
      if (!this.inside(o2, 0.05) || !this.free(o2, 0.2, false)) continue;
      const item: FurnitureItem = { id: this.id('c'), catalogId: id, x: round3(at.x), y: round3(at.y), rotation: round3(wrapAngle(rot)), elevation: 0 };
      if (!drivable) item.size = { ...size };
      if (def.colors?.some((c) => c.key === 'body')) item.colors = { body: this.pick(CAR_COLORS) };
      this.out.props.push(item);
      this.solids.push(o2);
      if (drivable) placed++;
    }
    return true;
  }

  /**
   * Lots along every street front: `make(width)` proposes a building (catalog id, size, colours) for a lot
   * of about that width; it is moved back from the street by `setback` and shrunk until it fits.
   */
  alongStreets(opts: {
    width: () => number;
    setback: () => number;
    gap: () => number;
    minWidth: number;
    build: (w: number, lot: { maxDepth: number }) => Spec | null;
    onPlaced?: (lot: Lot, item: FurnitureItem) => void;
    /** keep this much free space around the building (other solids) */
    clearance?: number;
    maxLots?: number;
    /** fronts to line (default: the zone's streets; `lanes()` gives the inner ones) */
    chains?: Chain[];
  }): Lot[] {
    const lots: Lot[] = [];
    for (const c of opts.chains ?? this.chains) {
      let s = 0.3;
      let guard = 0;
      while (s + opts.minWidth <= c.length - 0.3 && guard++ < 200) {
        if (opts.maxLots !== undefined && lots.length >= opts.maxLots) return lots;
        const want = opts.width();
        const w0 = Math.min(want, c.length - 0.3 - s);
        if (w0 < opts.minWidth) break;
        const placed = this.tryLot(c, s, w0, opts);
        if (placed) {
          lots.push(placed.lot);
          opts.onPlaced?.(placed.lot, placed.item);
          s += placed.width + opts.gap();
        } else s += 2;
      }
    }
    return lots;
  }

  private tryLot(
    c: Chain,
    s: number,
    w0: number,
    opts: Parameters<Filler['alongStreets']>[0],
  ): { lot: Lot; item: FurnitureItem; width: number } | null {
    for (const shrink of [1, 0.85, 0.7]) {
      const wTry = w0 * shrink;
      if (wTry < opts.minWidth) break;
      const a = this.pointAt(c, s);
      const b = this.pointAt(c, s + wTry);
      const t = norm(sub(b, a));
      const n = left(t);
      // a street curving into the block: move the lot back behind the curve
      let bulge = 0;
      for (let k = 0; k < c.pts.length; k++) if (c.cum[k] > s && c.cum[k] < s + wTry) bulge = Math.max(bulge, dot(sub(c.pts[k], a), n));
      const setback = opts.setback() + bulge;
      // how deep the block is behind this lot
      let maxDepth = 0;
      for (let dd = 4; dd < 200; dd += 2) {
        const probe = add(add(a, mul(sub(b, a), 0.5)), mul(n, setback + dd));
        if (!pointInPolygon(probe, this.poly)) break;
        maxDepth = dd;
      }
      const spec = opts.build(len(sub(b, a)), { maxDepth: maxDepth - 0.5 });
      if (!spec) return null;
      const mid = add(a, mul(sub(b, a), 0.5));
      const rot = rotationFacing(mul(n, -1));
      for (const dk of [1, 0.9, 0.8]) {
        const d = quant(spec.d * dk, 0.5);
        if (d < spec.d * 0.75) break;
        const center = add(mid, mul(n, setback + d / 2));
        const o: OBB = { x: center.x, y: center.y, hw: spec.w / 2, hd: d / 2, rot };
        if (!this.inside(o, 0.3) || !this.free(o, opts.clearance ?? 0.4)) continue;
        const item = this.prop(spec.id, center, rot, { size: { w: spec.w, d, h: spec.h }, colors: spec.colors, margin: 0.3, gap: opts.clearance ?? 0.4 });
        if (!item) continue;
        return { lot: { obb: o, n, setback }, item, width: spec.w };
      }
    }
    return null;
  }

  /**
   * Lanes through the inside of a deep block, parallel to the main street: the first `first` m behind it,
   * then every `spacing` m. Each lane is a strip of `kind` (`width` wide) laid wherever the ground is free
   * for at least `minLen` m; returned are its two edges as fronts for more lots (`alongStreets({ chains })`):
   * the second row of buildings, the houses of an inner street.
   */
  lanes(o: { first: number; spacing: number; width: number; kind: PatchKind; minLen: number; max?: number }): Chain[] {
    const out: Chain[] = [];
    const ax = axisX(this.frameRot);
    const az = axisZ(this.frameRot);
    const b = bounds(this.poly);
    const c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    let zMax = -Infinity;
    let zMin = Infinity;
    let xMax = 0;
    for (const p of this.poly) {
      const q = sub(p, c);
      zMax = Math.max(zMax, dot(q, az));
      zMin = Math.min(zMin, dot(q, az));
      xMax = Math.max(xMax, Math.abs(dot(q, ax)));
    }
    const at = (x: number, z: number): Vec2 => ({ x: c.x + ax.x * x + az.x * z, y: c.y + ax.y * x + az.y * z });
    const chain = (pts: Vec2[]): Chain => ({ pts, cum: [0, len(sub(pts[1], pts[0]))], length: len(sub(pts[1], pts[0])) });
    let lanes = 0;
    for (let z = zMax - o.first; z > zMin + o.width + 6; z -= o.spacing) {
      // free runs along the line (1 m steps)
      const runs: Array<[number, number]> = [];
      let start: number | null = null;
      for (let x = -xMax - 1; x <= xMax + 1; x += 1) {
        const p = at(x, z);
        const cell: OBB = { x: p.x, y: p.y, hw: 0.5, hd: o.width / 2 + 0.3, rot: this.frameRot };
        const ok = this.inside(cell, 0.1) && this.free(cell, 0.6) && !this.patches.some((q) => obbOverlap(cell, q, 0.05));
        if (ok && start === null) start = x;
        if ((!ok || x + 1 > xMax + 1) && start !== null) {
          runs.push([start, ok ? x : x - 1]);
          start = null;
        }
      }
      for (const [x0r, x1r] of runs) {
        const x0 = x0r - 0.4;
        const x1 = x1r + 0.4;
        if (x1 - x0 < o.minLen) continue;
        const m = at((x0 + x1) / 2, z);
        if (!this.patch(o.kind, { x: m.x, y: m.y, hw: (x1 - x0) / 2, hd: o.width / 2, rot: this.frameRot }, true)) continue;
        out.push(chain([at(x0, z + o.width / 2), at(x1, z + o.width / 2)]));
        out.push(chain([at(x1, z - o.width / 2), at(x0, z - o.width / 2)]));
        if (++lanes >= (o.max ?? 8)) return out;
      }
    }
    return out;
  }

  /**
   * The free boxes left in the zone (in its frame, the biggest sizes first): each one found goes to `use`,
   * which fills it (a car park, a pocket park…), and is kept clear of the later searches. Returns how many.
   */
  gaps(sizes: Array<[number, number]>, max: number, use: (box: OBB, k: number) => void): number {
    let n = 0;
    // (shuffled: the boxes spread over the zone)
    const pts = this.grid(3, 0);
    for (let i = pts.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [pts[i], pts[j]] = [pts[j], pts[i]];
    }
    for (const [w, d] of sizes) {
      for (const p of pts) {
        if (n >= max) return n;
        const o: OBB = { x: p.x, y: p.y, hw: w / 2, hd: d / 2, rot: this.frameRot };
        if (!this.inside(o, 0.4) || !this.free(o, 1.2)) continue;
        if (this.patches.some((q) => obbOverlap(o, q, 0.3))) continue;
        use(o, n++);
        this.keepOut.push(o);
      }
    }
    return n;
  }

  /** Trees on a jittered grid inside a box. */
  treesIn(box: OBB, step: number, kinds: readonly string[], max: number): number {
    let k = 0;
    for (let x = -box.hw + step / 2; x < box.hw; x += step) {
      for (let z = -box.hd + step / 2; z < box.hd; z += step) {
        if (k >= max) return k;
        const p = obbPoint(box, x + (this.rng() - 0.5) * step * 0.5, z + (this.rng() - 0.5) * step * 0.5);
        if (this.prop(this.pick(kinds), p, this.rng() * Math.PI * 2, { gap: 0.6, margin: 0.2 })) k++;
      }
    }
    return k;
  }

  /** Points on a grid in the zone frame (jittered), inside the polygon. */
  grid(step: number, jitter = 0.35): Vec2[] {
    const out: Vec2[] = [];
    const ax = axisX(this.frameRot);
    const az = axisZ(this.frameRot);
    const b = bounds(this.poly);
    const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + step;
    const c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    for (let i = -r; i <= r; i += step) {
      for (let j = -r; j <= r; j += step) {
        const u = i + (this.rng() - 0.5) * 2 * jitter * step;
        const v = j + (this.rng() - 0.5) * 2 * jitter * step;
        const p = { x: c.x + ax.x * u + az.x * v, y: c.y + ax.y * u + az.y * v };
        if (pointInPolygon(p, this.poly)) out.push(p);
      }
    }
    return out;
  }

  /** Trees wherever there is room (on the grass, away from buildings, paths and lots). */
  trees(step: number, kinds: readonly string[], max = 60, gap = 0.6): number {
    let k = 0;
    // (shuffled: a capped number of trees spreads over the whole zone instead of filling one corner)
    const pts = this.grid(step);
    for (let i = pts.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [pts[i], pts[j]] = [pts[j], pts[i]];
    }
    for (const p of pts) {
      if (k >= max) break;
      const id = this.pick(kinds);
      if (this.prop(id, p, this.rng() * Math.PI * 2, { gap, margin: 0.2 })) k++;
    }
    return k;
  }

  /**
   * Cover the zone with ground patches on a grid in the zone frame (rows of cells merged into rectangles):
   * a paved downtown, the asphalt yards of an industrial block.
   */
  cover(kind: PatchKind, cell = 3): void {
    const ax = axisX(this.frameRot);
    const az = axisZ(this.frameRot);
    const b = bounds(this.poly);
    const r = Math.ceil(Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 / cell) + 1;
    const c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    const at = (i: number, j: number) => ({ x: c.x + ax.x * (i + 0.5) * cell + az.x * (j + 0.5) * cell, y: c.y + ax.y * (i + 0.5) * cell + az.y * (j + 0.5) * cell });
    const ok = (i: number, j: number) => {
      const p = at(i, j);
      const o: OBB = { x: p.x, y: p.y, hw: cell / 2, hd: cell / 2, rot: this.frameRot };
      if (!obbInside(o, this.poly, 0.02)) return false;
      for (const q of this.patches) if (obbOverlap(o, q, -0.02)) return false;
      // (nobody sees the ground under a building)
      for (const q of this.solids) if (q.hw > 3 && q.hd > 3 && pointInObb(p, { ...q, hw: q.hw - cell / 2, hd: q.hd - cell / 2 })) return false;
      return true;
    };
    // runs per row, then merge rows with the same run
    const runs = new Map<string, { i0: number; i1: number; j0: number; j1: number }>();
    const done: Array<{ i0: number; i1: number; j0: number; j1: number }> = [];
    for (let j = -r; j <= r; j++) {
      const row: Array<[number, number]> = [];
      let start: number | null = null;
      for (let i = -r; i <= r + 1; i++) {
        const inside = i <= r && ok(i, j);
        if (inside && start === null) start = i;
        if (!inside && start !== null) {
          row.push([start, i - 1]);
          start = null;
        }
      }
      const next = new Map<string, { i0: number; i1: number; j0: number; j1: number }>();
      for (const [i0, i1] of row) {
        const key = `${i0},${i1}`;
        const prev = runs.get(key);
        if (prev && prev.j1 === j - 1) {
          prev.j1 = j;
          next.set(key, prev);
        } else next.set(key, { i0, i1, j0: j, j1: j });
      }
      for (const [key, run] of runs) if (!next.has(key)) done.push(run);
      runs.clear();
      for (const [k2, v] of next) runs.set(k2, v);
    }
    done.push(...runs.values());
    for (const q of done) {
      const ci = ((q.i0 + q.i1 + 1) / 2) * cell;
      const cj = ((q.j0 + q.j1 + 1) / 2) * cell;
      const p = { x: c.x + ax.x * ci + az.x * cj, y: c.y + ax.y * ci + az.y * cj };
      this.patch(kind, { x: p.x, y: p.y, hw: ((q.i1 - q.i0 + 1) * cell) / 2, hd: ((q.j1 - q.j0 + 1) * cell) / 2, rot: this.frameRot });
    }
  }

  /** The path from a building's front door to the street, with something green on both sides. */
  entrance(lot: Lot, opts: { width?: number; offset?: number; plants?: string; bench?: boolean; bikes?: boolean; bins?: boolean } = {}): void {
    const o = lot.obb;
    const w = opts.width ?? 2;
    const reach = lot.setback - 0.05;
    if (reach < 0.8) return;
    const x = opts.offset ?? 0;
    const p = obbPoint(o, x, o.hd + reach / 2);
    const path: OBB = { x: p.x, y: p.y, hw: w / 2, hd: reach / 2, rot: o.rot };
    if (!this.patch('paving', path, true)) return;
    if (reach < 2.5) return;
    const plant = opts.plants ?? 'bush';
    for (const side of [-1, 1]) {
      const q = obbPoint(o, x + side * (w / 2 + 0.9), o.hd + 1.1);
      this.prop(plant, q, o.rot, { gap: 0.2, margin: 0.2 });
    }
    if (opts.bench && reach > 4) this.prop('street-bench', obbPoint(o, x + w / 2 + 1.4, o.hd + reach - 1.3), o.rot + Math.PI / 2, { gap: 0.3, margin: 0.2 });
    if (opts.bikes && reach > 4) this.prop('bike-rack', obbPoint(o, x - w / 2 - 1.6, o.hd + reach - 1.2), o.rot + Math.PI / 2, { gap: 0.3, margin: 0.2 });
    if (opts.bins) this.prop('recycling-bins', obbPoint(o, x - w / 2 - 1.8, o.hd + 0.6), o.rot, { gap: 0.3, margin: 0.2 });
  }

  /** A paved apron in front of a building (plaza, forecourt). */
  forecourt(lot: Lot, kind: PatchKind = 'paving'): void {
    const o = lot.obb;
    const reach = lot.setback - 0.05;
    if (reach < 0.8) return;
    const p = obbPoint(o, 0, o.hd + reach / 2);
    this.patch(kind, { x: p.x, y: p.y, hw: o.hw, hd: reach / 2, rot: o.rot });
  }

  /** A lot behind a building (parking, yard): returns its box if free. */
  behind(lot: Lot, depth: number, gap: number, width?: number): OBB | null {
    const o = lot.obb;
    for (const k of [1, 0.8, 0.6]) {
      const d = depth * k;
      const p = obbPoint(o, 0, -o.hd - gap - d / 2);
      const box: OBB = { x: p.x, y: p.y, hw: (width ?? o.hw * 2) / 2, hd: d / 2, rot: o.rot };
      if (this.inside(box, 0.2) && this.free(box, 0.3)) return box;
    }
    return null;
  }

  /** Benches, bins and lamps along both long sides of a path box, facing the path. */
  furnishPath(path: OBB, every = 14): void {
    const along = path.hd >= path.hw;
    const L = along ? path.hd : path.hw;
    for (let s = -L + every / 2; s < L - 1; s += every) {
      for (const side of [-1, 1]) {
        const lx = along ? side * (path.hw + 0.55) : s;
        const lz = along ? s : side * (path.hd + 0.55);
        const p = obbPoint(path, lx, lz);
        const toPath = along ? mul(axisX(path.rot), -side) : mul(axisZ(path.rot), -side);
        const facing = rotationFacing(toPath);
        const what = this.rng();
        if (what < 0.55) this.prop('street-bench', p, facing, { gap: 0.3, margin: 0.2 });
        else if (what < 0.75) this.prop('trash-bin', p, facing, { gap: 0.3, margin: 0.2 });
        else if (what < 0.9) this.prop('garden-lamp', p, facing, { gap: 0.3, margin: 0.2 });
      }
    }
  }
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------------------------------------------
// palettes

const PARKED_CARS = ['car-compact', 'car-family', 'car-family', 'car-compact', 'car-jeep', 'car-pickup'] as const;
/** light parked cars (`city-car`): sedan, hatchback, SUV */
const CITY_CARS = [
  { w: 1.8, d: 4.5, h: 1.45 },
  { w: 1.72, d: 3.95, h: 1.48 },
  { w: 1.88, d: 4.65, h: 1.72 },
] as const;
const CAR_COLORS = ['#e8e8e6', '#1d1f22', '#8c9196', '#5d6670', '#a8323a', '#2f4f7a', '#c9c3b6', '#ffffff', '#3d5a45'];
/** white and off-white plaster, pale greys and a few warm tints */
const PLASTER = ['#efe9dc', '#e9e1cf', '#f2ece2', '#ded6c6', '#ebe0cc', '#f0e6d6', '#e4ddd3', '#f3f1eb', '#e6e4df', '#d9d6cf', '#eadfca', '#ecdcd0', '#dfe2dc'];
/** Jerusalem stone: cream, honey, pinkish and greyish shades */
const STONE = ['#efe3cb', '#e8dbc0', '#f2e8d4', '#e2d3b8', '#e9dfc8', '#e3d2ae', '#efe7d6', '#dcc9a6', '#e6d6c3', '#d8d0c0'];
/** accents, terracotta and brick among them */
const ACCENT = ['#c96f4a', '#6f8fa8', '#8b9a6b', '#b59b6e', '#7d7f82', '#a85a4a', '#d0a24c', '#4f6d7a', '#b5653f', '#9c4a32'];
const RAIL = ['#2b2d30', '#e9e9e4', '#6c7176', '#3f4a52'];
const GLASS = ['#6f93a8', '#5f8b8a', '#7b8a99', '#8a7a64', '#5a7690'];
const OFFICE = ['#d9d6cf', '#b9bcbf', '#e6e1d6', '#9ea4aa', '#cfc6b6', '#c4c2bd', '#a9aaa7', '#e3dccd'];
const AWNING = ['#b8433a', '#2f6b4f', '#2c5a8a', '#d08a2e', '#6b3f73', '#3a3a3a', '#a33f66'];
const METAL = ['#b9bec2', '#8f9aa3', '#c7c1b4', '#6f8796', '#a3a8a0', '#d6d2c8'];
const HOUSE_ROOF = ['#b05a3c', '#9a4b33', '#7a4a3a', '#5d5f62'];

const STREET_TREES = ['tree', 'olive-tree', 'tree', 'palm-tree', 'tree-cypress'] as const;
const PARK_TREES = ['tree', 'tree', 'olive-tree', 'palm-tree', 'tree-fruit', 'tree-cypress'] as const;

// ---------------------------------------------------------------------------------------------------
// recipes per zone kind

const FILL: Record<ZoneKind, (f: Filler) => void> = {
  downtown(f) {
    // a street wall: buildings side by side close to the sidewalk, a gap now and then for a plaza
    const build = (w: number, lot: { maxDepth: number }): Spec | null => {
        const r = f.rng();
        if (r < 0.45 && w >= 20 && lot.maxDepth >= 18) {
          const ww = Math.min(quant(w, 2), 36);
          return { id: 'city-office-tower', w: ww, d: Math.min(quant(f.rand(20, 28), 2), quant(lot.maxDepth, 2)), h: formHeight('city-office-tower', Math.round(f.rand(10, 24))), colors: { glass: f.pick(GLASS), frame: f.pick(['#2b2e33', '#9aa0a6', '#c9ccce']) } };
        }
        if (r < 0.8) {
          return { id: 'city-office-block', w: Math.min(quant(w, 2), 40), d: Math.min(quant(f.rand(14, 20), 2), quant(lot.maxDepth, 2)), h: formHeight('city-office-block', Math.round(f.rand(5, 11))), colors: { wall: f.pick(OFFICE), glass: f.pick(GLASS) } };
        }
        return { id: 'city-mixed', w: Math.min(quant(w, 2), 24), d: Math.min(14, quant(lot.maxDepth, 1)), h: formHeight('city-mixed', f.pick([3, 4, 5])), colors: { wall: f.pick(STONE), awning: f.pick(AWNING) } };
    };
    const lots = f.alongStreets({
      width: () => f.pick([22, 26, 30, 34]),
      setback: () => f.pick([0.5, 1, 2, 3]),
      gap: () => (f.chance(0.2) ? 7 : f.pick([0.4, 0.8])),
      minWidth: 14,
      clearance: 0.3,
      build,
      onPlaced: (lot) => plazaFront(f, lot),
    });
    // the middle of the block: a multi-storey car park
    const mid = interiorBox(f, 30, 26);
    if (mid && f.chance(0.6)) f.prop('city-parking-garage', mid, f.frameRot, { size: { w: quant(mid.hw * 2, 2), d: quant(mid.hd * 2, 2), h: f.pick([9, 12, 15]) }, colors: { wall: f.pick(OFFICE) }, gap: 2 });
    // deep blocks: service lanes with a second row of buildings
    const inner = f.lanes({ first: 30, spacing: 46, width: 7, kind: 'asphalt', minLen: 24 });
    lots.push(...f.alongStreets({ chains: inner, width: () => f.pick([20, 24, 28]), setback: () => 1, gap: () => f.pick([0.5, 1, 6]), minWidth: 12, clearance: 0.3, build }));
    // what is left: plazas with trees and benches, a car park now and then
    f.gaps([[30, 24], [22, 18], [16, 14]], 6, (box, k) => (k % 3 === 2 ? f.parkingLot(box, 1, 0.4) : plaza(f, box)));
    plazaFeatures(f, lots);
    f.trees(9, ['olive-tree', 'tree', 'palm-tree'], 12, 1);
    f.cover('paving');
  },

  commercial(f) {
    // a big shop on the longest street, with its car park in front
    const big = f.area > 2600 && f.chance(0.75);
    if (big) {
      const mall = f.area > 6000 && f.chance(0.5);
      f.alongStreets({
        width: () => (mall ? f.pick([56, 64, 70]) : f.pick([34, 38, 42])),
        setback: () => (mall ? 20 : 18),
        gap: () => 8,
        minWidth: mall ? 44 : 28,
        clearance: 2,
        maxLots: 1,
        build: (w, lot): Spec =>
          mall
            ? { id: 'city-mall', w: Math.min(quant(w, 2), 70), d: Math.min(quant(f.rand(32, 44), 2), quant(lot.maxDepth, 2)), h: f.pick([12, 14]), colors: { wall: f.pick(['#e9e4da', '#d8d2c6', '#efece6']), accent: f.pick(ACCENT) } }
            : { id: 'city-supermarket', w: Math.min(quant(w, 2), 44), d: Math.min(quant(f.rand(24, 32), 2), quant(lot.maxDepth, 2)), h: f.pick([7, 8]), colors: { wall: f.pick(['#ece8df', '#e2ddd3', '#f1ede6']), brand: f.pick(['#c8312b', '#1f6f43', '#e07b22', '#2457a6']) } },
        onPlaced: (lot) => {
          const o = lot.obb;
          const depth = lot.setback - 1.5;
          const p = obbPoint(o, 0, o.hd + 0.8 + depth / 2);
          f.parkingLot({ x: p.x, y: p.y, hw: Math.min(o.hw, 30), hd: depth / 2, rot: o.rot }, 3, 0.65);
        },
      });
    }
    // gas station on a corner of the block now and then
    if (f.chance(0.35)) gasStation(f);
    const shop = (w: number, lot: { maxDepth: number }): Spec => ({ id: 'city-mixed', w: quant(Math.min(w, 22), 2), d: Math.min(quant(f.rand(12, 15), 1), quant(lot.maxDepth, 1)), h: formHeight('city-mixed', f.pick([2, 3, 3, 4])), colors: { wall: f.pick(f.chance(0.5) ? PLASTER : STONE), awning: f.pick(AWNING) } });
    const lots = f.alongStreets({
      width: () => f.pick([10, 12, 14, 16, 18, 20]),
      setback: () => 0.5,
      gap: () => (f.chance(0.15) ? 3 : 0.2),
      minWidth: 8,
      clearance: 0.1,
      build: shop,
    });
    // kiosk and billboard
    kioskAndBillboard(f);
    // service yard / parking behind the shops
    for (const lot of lots) {
      if (!f.chance(0.3)) continue;
      const box = f.behind(lot, 16, 2);
      if (box) f.parkingLot(box, 1, 0.4);
    }
    // deep blocks: an inner shopping lane
    const inner = f.lanes({ first: 26, spacing: 40, width: 6, kind: 'paving', minLen: 20 });
    f.alongStreets({ chains: inner, width: () => f.pick([10, 12, 14, 16]), setback: () => 0.6, gap: () => (f.chance(0.2) ? 3 : 0.3), minWidth: 8, clearance: 0.1, build: shop });
    f.gaps([[30, 20], [20, 16]], 4, (box, k) => (k % 2 ? plaza(f, box) : f.parkingLot(box, 1, 0.4)));
    f.trees(8, ['olive-tree', 'tree', 'palm-tree'], 12, 0.8);
    f.cover('paving');
  },

  apartments(f) {
    const style = f.chance(0.5) ? 'city-apartments' : 'city-apartments-stone';
    const build = (w: number, lot: { maxDepth: number }): Spec | null => {
        if (lot.maxDepth < 10) return null;
        const id = f.chance(0.75) ? style : style === 'city-apartments' ? 'city-apartments-stone' : 'city-apartments';
        const stone = id === 'city-apartments-stone';
        return {
          id,
          w: quant(Math.min(w, 36), 4),
          d: Math.min(f.pick([12, 13, 14]), quant(lot.maxDepth, 1)),
          h: formHeight(id, Math.round(f.rand(4, 9))),
          colors: { wall: f.pick(stone ? STONE : PLASTER), accent: f.pick(ACCENT), rail: f.pick(RAIL) },
        };
    };
    const entrance = (lot: Lot) => f.entrance(lot, { plants: f.pick(['bush', 'planter', 'flower-bed']), bench: f.chance(0.6), bikes: f.chance(0.5), bins: f.chance(0.7) });
    const lots = f.alongStreets({
      width: () => f.pick([20, 24, 24, 28, 32]),
      setback: () => f.pick([2.5, 3, 4]),
      gap: () => f.pick([3, 4, 6]),
      minWidth: 16,
      clearance: 2.5,
      build,
      onPlaced: entrance,
    });
    // a small playground in the courtyard
    const yard = interiorBox(f, 14, 12);
    if (yard) playground(f, yard, false);
    // deep blocks: an inner street with more blocks along it
    const inner = f.lanes({ first: 30, spacing: 44, width: 6.5, kind: 'asphalt', minLen: 22 });
    lots.push(...f.alongStreets({ chains: inner, width: () => f.pick([20, 24, 28]), setback: () => f.pick([3, 4]), gap: () => f.pick([4, 6, 8]), minWidth: 16, clearance: 2.5, build, onPlaced: entrance }));
    // parking behind some of the blocks
    for (const lot of lots) {
      if (!f.chance(0.4)) continue;
      const box = f.behind(lot, 16, 3);
      if (box) f.parkingLot(box, 1, 0.4);
    }
    // what is left: gardens with trees and benches, a playground, a car park
    f.gaps([[26, 20], [18, 14]], 6, (box, k) => (k % 3 === 1 ? f.parkingLot(box, 1, 0.4) : pocketPark(f, box, k % 3 === 0)));
    f.trees(7, STREET_TREES, 24, 0.8);
    gardenBits(f, 10);
  },

  residential(f) {
    // house lots side by side along the street, gardens behind; inner streets in deep blocks
    const build = (w: number, lot: { maxDepth: number }): Spec | null => {
        if (lot.maxDepth < 8) return null;
        if (w >= 15 && f.chance(0.6)) return { id: 'city-walkup', w: 16, d: Math.min(12, quant(lot.maxDepth, 1)), h: formHeight('city-walkup', f.pick([3, 4])), colors: { wall: f.pick(f.chance(0.5) ? PLASTER : STONE), accent: f.pick(ACCENT) } };
        return { id: 'city-house', w: quant(Math.min(w, 12), 1), d: Math.min(f.pick([9, 10, 11]), quant(lot.maxDepth, 1)), h: formHeight('city-house', f.pick([1, 2, 2])), colors: { wall: f.pick(f.chance(0.6) ? PLASTER : STONE), roof: f.pick(HOUSE_ROOF) } };
    };
    const onPlaced = (lot: Lot, item: FurnitureItem) => {
        f.entrance(lot, { width: 1.2, offset: -1.5, plants: f.pick(['bush', 'flower-bed']) });
        // a driveway with the family car
        if (item.catalogId === 'city-house' && f.chance(0.45)) {
          const o = lot.obb;
          const x = o.hw + 1.6;
          const p = obbPoint(o, x, o.hd - 2.2 + (lot.setback + 0.0) / 2);
          const drive: OBB = { x: p.x, y: p.y, hw: 1.4, hd: (lot.setback + 4.4) / 2, rot: o.rot };
          if (f.free(drive, 0.2) && f.patch('paving', drive)) {
            // a drivable car in about one driveway in four, a light one in the others
            const drivable = f.chance(0.25);
            const car = drivable ? f.pick(PARKED_CARS) : 'city-car';
            const def = getFurniture(car);
            if (def) {
              const size = drivable ? def.size : f.pick(CITY_CARS);
              const at = obbPoint(drive, 0, 0);
              const o2: OBB = { x: at.x, y: at.y, hw: size.w / 2, hd: size.d / 2, rot: o.rot };
              if (f.inside(o2, 0.05) && f.free(o2, 0.1, false)) {
                const item: FurnitureItem = { id: f.id('c'), catalogId: car, x: round3(at.x), y: round3(at.y), rotation: round3(wrapAngle(o.rot + Math.PI)), elevation: 0, colors: { body: f.pick(CAR_COLORS) } };
                if (!drivable) item.size = { ...size };
                f.out.props.push(item);
                f.solids.push(o2);
              }
            }
          }
        }
    };
    f.alongStreets({ width: () => f.pick([10, 11, 12, 12, 16]), setback: () => f.pick([3, 4]), gap: () => f.pick([1.5, 2, 3]), minWidth: 8, clearance: 1.4, build, onPlaced });
    const inner = f.lanes({ first: 24, spacing: 44, width: 6, kind: 'asphalt', minLen: 20 });
    f.alongStreets({ chains: inner, width: () => f.pick([10, 11, 12, 12, 16]), setback: () => f.pick([3, 4]), gap: () => f.pick([1.5, 2, 3]), minWidth: 8, clearance: 1.4, build, onPlaced });
    // what is left: small parks with a playground
    f.gaps([[28, 22], [20, 16]], 4, (box, k) => pocketPark(f, box, k % 2 === 0));
    f.trees(6, ['tree', 'tree-fruit', 'olive-tree', 'palm-tree', 'tree-cypress'], 28, 0.6);
    gardenBits(f, 8);
  },

  industrial(f) {
    if (f.chance(0.4)) gasStation(f);
    f.alongStreets({
      width: () => f.pick([16, 24, 30, 36, 44]),
      setback: () => f.pick([7, 9, 11]),
      gap: () => f.pick([6, 8]),
      minWidth: 12,
      clearance: 3,
      build: (w, lot): Spec | null => {
        if (lot.maxDepth < 10) return null;
        if (w < 22) return { id: 'city-workshop', w: quant(Math.min(w, 22), 2), d: Math.min(quant(f.rand(10, 16), 2), quant(lot.maxDepth, 2)), h: f.pick([5, 6, 7]), colors: { wall: f.pick(METAL), door: f.pick(['#c9ccce', '#3d6f9e', '#b5402f', '#e0b12f']) } };
        return { id: 'city-warehouse', w: quant(Math.min(w, 56), 2), d: Math.min(quant(f.rand(20, 36), 2), quant(lot.maxDepth, 2)), h: f.pick([7, 8, 9, 10]), colors: { wall: f.pick(METAL), door: f.pick(['#c9ccce', '#3d6f9e', '#b5402f', '#e0b12f']) } };
      },
      onPlaced: (lot) => {
        // parked cars of the workers in the yard
        const o = lot.obb;
        const p = obbPoint(o, 0, o.hd + lot.setback / 2);
        if (lot.setback >= 9) f.parkingLot({ x: p.x, y: p.y, hw: Math.min(o.hw, 15), hd: Math.min(5.5, (lot.setback - 1.5) / 2), rot: o.rot + Math.PI }, f.pick([1, 2]));
      },
    });
    // deep blocks: an inner yard road with more workshops / warehouses
    const inner = f.lanes({ first: 34, spacing: 50, width: 8, kind: 'asphalt', minLen: 24 });
    f.alongStreets({
      chains: inner,
      width: () => f.pick([16, 20, 24, 30]),
      setback: () => f.pick([2, 3, 4]),
      gap: () => f.pick([3, 4, 6]),
      minWidth: 12,
      clearance: 2,
      build: (w, lot): Spec | null => {
        if (lot.maxDepth < 10) return null;
        if (w < 22) return { id: 'city-workshop', w: quant(Math.min(w, 22), 2), d: Math.min(quant(f.rand(10, 16), 2), quant(lot.maxDepth, 2)), h: f.pick([5, 6, 7]), colors: { wall: f.pick(METAL), door: f.pick(['#c9ccce', '#3d6f9e', '#b5402f', '#e0b12f']) } };
        return { id: 'city-warehouse', w: quant(Math.min(w, 40), 2), d: Math.min(quant(f.rand(18, 28), 2), quant(lot.maxDepth, 2)), h: f.pick([7, 8, 9]), colors: { wall: f.pick(METAL), door: f.pick(['#c9ccce', '#3d6f9e', '#b5402f', '#e0b12f']) } };
      },
    });
    f.gaps([[24, 16]], 2, (box) => f.parkingLot(box, 1, 0.35));
    f.trees(10, ['tree', 'tree-cypress', 'olive-tree'], 12, 1);
    f.cover('asphalt', 4);
  },

  civic(f) {
    // the big buildings first, then the smaller ones where room is left
    const wanted: string[] = [];
    if (f.area > 4000) wanted.push('city-school');
    wanted.push(f.pick(['city-clinic', 'city-police', 'city-fire-station']));
    if (f.area > 2500) wanted.push(f.pick(['city-fire-station', 'city-police', 'city-clinic', 'city-hospital']));
    if (f.area > 6000) wanted.push(f.pick(['city-hospital', 'city-clinic', 'city-police']));
    const placed = new Set<string>();
    for (const id of wanted) {
      if (placed.has(id)) continue;
      const lots = f.alongStreets({
        width: () => civicWidth(f, id),
        setback: () => (id === 'city-fire-station' ? 11 : id === 'city-school' ? 8 : 6),
        gap: () => 8,
        minWidth: civicWidth(f, id) * 0.75,
        clearance: 4,
        maxLots: 1,
        build: (w, lot) => civicSpec(f, id, w, lot.maxDepth),
        onPlaced: (lot) => {
          if (id === 'city-fire-station') f.forecourt(lot, 'asphalt');
          else f.entrance(lot, { width: 3, plants: 'planter', bench: true, bikes: id === 'city-school', bins: true });
          if (id === 'city-school') schoolYard(f, lot);
        },
      });
      if (lots.length) placed.add(id);
    }
    // parking for visitors
    const box = interiorBox(f, 24, 16);
    if (box) f.parkingLot(box, 1, 0.45);
    // clinics and municipal offices on the rest of the street front and along an inner lane
    const inner = f.lanes({ first: 34, spacing: 46, width: 7, kind: 'asphalt', minLen: 24, max: 2 });
    for (const chains of [f.chains, inner]) {
      f.alongStreets({
      chains,
      width: () => f.pick([18, 22, 26]),
      setback: () => f.pick([4, 5]),
      gap: () => f.pick([4, 6]),
      minWidth: 14,
      clearance: 3,
      maxLots: 4,
      build: (w, lot): Spec | null =>
        f.chance(0.5)
          ? civicSpec(f, 'city-clinic', w, lot.maxDepth)
          : lot.maxDepth < 14
            ? null
            : { id: 'city-office-block', w: Math.min(quant(w, 2), 26), d: Math.min(14, quant(lot.maxDepth, 2)), h: formHeight('city-office-block', f.pick([3, 4, 5])), colors: { wall: f.pick(STONE), glass: f.pick(GLASS) } },
      onPlaced: (lot) => f.entrance(lot, { width: 3, plants: 'planter', bench: true, bins: true }),
      });
    }
    // what is left: a sports court, gardens
    f.gaps([[30, 18], [20, 16]], 4, (box2, k) => (k === 0 ? sportsCourt(f, box2) : pocketPark(f, box2, false)));
    f.trees(8, STREET_TREES, 24, 0.8);
    gardenBits(f, 6);
  },

  park(f) {
    // paths from every street into a round plaza with a fountain
    const c = f.center;
    const plaza: OBB = { x: c.x, y: c.y, hw: 7, hd: 7, rot: f.frameRot };
    const hasPlaza = f.patch('paving', plaza, false);
    if (hasPlaza) {
      f.keepOut.push({ ...plaza, hw: 2.2, hd: 2.2 });
      f.prop('fountain', c, f.frameRot, { keepOut: false, gap: 0.5 });
      for (const k of [0, 1, 2, 3]) {
        const a = f.frameRot + (k * Math.PI) / 2;
        const p = add(c, mul(axisZ(a), 5.2));
        f.prop('street-bench', p, a + Math.PI, { keepOut: false, gap: 0.3 });
      }
      for (const k of [0, 1, 2, 3]) {
        const a = f.frameRot + Math.PI / 4 + (k * Math.PI) / 2;
        f.prop(k % 2 ? 'flower-bed' : 'planter', add(c, mul(axisZ(a), 6.2)), a, { keepOut: false, gap: 0.2 });
      }
    }
    // four paths along the zone's axes, from the plaza out to the streets
    const paths: OBB[] = [];
    const r0 = hasPlaza ? 7 : 0;
    for (const k of [0, 1, 2, 3]) {
      const dir = k < 2 ? mul(axisZ(f.frameRot), k ? -1 : 1) : mul(axisX(f.frameRot), k === 2 ? -1 : 1);
      let L = r0;
      while (L < 300 && pointInPolygon(add(c, mul(dir, L + 0.5)), f.poly)) L += 0.5;
      L -= 0.15;
      if (L - r0 < 3) continue;
      const p = add(c, mul(dir, (r0 + L) / 2));
      const path: OBB = { x: p.x, y: p.y, hw: 1.4, hd: (L - r0) / 2, rot: rotationFacing(dir) };
      // (a path along the frame's x axis is a box turned by 90°: still axis-aligned in the frame)
      if (f.patch('paving', path, true)) paths.push(path);
      else {
        const shorter: OBB = { ...path, hd: path.hd - 1, x: p.x - dir.x, y: p.y - dir.y };
        if (f.patch('paving', shorter, true)) paths.push(shorter);
      }
    }
    for (const p of paths) f.furnishPath(p, 12);
    // the playground beside the plaza
    const yard = interiorBox(f, 15, 13);
    if (yard) playground(f, yard, true);
    // big parks: sports courts, playgrounds and groves in the open lawn
    f.gaps([[34, 22], [24, 18]], Math.min(6, Math.floor(f.area / 7000)), (box, k) => (k % 3 === 0 ? sportsCourt(f, box) : pocketPark(f, box, k % 3 === 1)));
    // picnic corner, kiosk, drinking fountain
    for (const p of f.grid(16, 0.3).slice(0, 4)) f.prop('picnic-table', p, f.rng() * Math.PI, { gap: 1 });
    const kp = f.grid(20, 0.2)[0];
    if (kp && f.chance(0.5)) f.prop('kiosk', kp, f.frameRot, { gap: 1.5 });
    f.trees(6.5, PARK_TREES, 48, 0.9);
    gardenBits(f, 12);
  },

  parking(f) {
    // one or two big lots aligned with the main street; a multi-storey car park in big zones
    const garage = f.area > 3500 && f.chance(0.35);
    if (garage) {
      f.alongStreets({
        width: () => f.pick([36, 40, 48]),
        setback: () => 3,
        gap: () => 6,
        minWidth: 28,
        clearance: 3,
        maxLots: 1,
        build: (w, lot) => ({ id: 'city-parking-garage', w: quant(Math.min(w, 56), 2), d: Math.min(quant(f.rand(30, 40), 2), quant(lot.maxDepth, 2)), h: f.pick([9, 12, 15]), colors: { wall: f.pick(OFFICE) } }),
      });
    }
    for (let k = 0; k < 4; k++) {
      const box = interiorBox(f, 22, 16, 80, 60);
      if (!box || !f.parkingLot(box, 3, 0.7)) break;
    }
    f.trees(7, ['tree', 'olive-tree', 'palm-tree'], 18, 0.6);
    kioskAndBillboard(f);
  },
};

// ---------------------------------------------------------------------------------------------------
// shared pieces

/** A plaza in front of a downtown building: planters with trees, benches, bike racks. */
function plazaFront(f: Filler, lot: Lot): void {
  const o = lot.obb;
  if (lot.setback < 2.5) return;
  const z = o.hd + lot.setback * 0.55;
  for (const x of [-o.hw + 2, o.hw - 2]) {
    f.prop(f.chance(0.5) ? 'planter' : 'olive-tree', obbPoint(o, x, z), o.rot, { gap: 0.4, margin: 0.2 });
  }
  if (f.chance(0.6)) f.prop('street-bench', obbPoint(o, o.hw * 0.45, z), o.rot, { gap: 0.4, margin: 0.2 });
  if (f.chance(0.5)) f.prop('bike-rack', obbPoint(o, -o.hw * 0.45, z), o.rot, { gap: 0.4, margin: 0.2 });
  if (f.chance(0.4)) f.prop('bollard', obbPoint(o, 0, o.hd + lot.setback - 0.6), o.rot, { gap: 0.4, margin: 0.2 });
}

function plazaFeatures(f: Filler, lots: Lot[]): void {
  // a fountain in the widest gap between towers, trash bins near the street
  for (const p of f.grid(14, 0.2)) {
    if (f.prop('fountain', p, f.frameRot, { gap: 3 })) break;
  }
  let bins = 0;
  for (const lot of lots) {
    if (bins > 4) break;
    if (f.prop('trash-bin', obbPoint(lot.obb, lot.obb.hw + 1.2, lot.obb.hd + lot.setback - 0.8), lot.obb.rot, { gap: 0.3, margin: 0.2 })) bins++;
  }
}

/** Some benches, bins and flower beds wherever there is room (gardens, courtyards). */
function gardenBits(f: Filler, step: number): void {
  let k = 0;
  for (const p of f.grid(step, 0.4)) {
    if (k > 10) break;
    const r = f.rng();
    const id = r < 0.3 ? 'garden-bench' : r < 0.5 ? 'flower-bed' : r < 0.65 ? 'bush' : r < 0.75 ? 'trash-bin' : null;
    if (id && f.prop(id, p, f.frameRot + Math.floor(f.rng() * 4) * (Math.PI / 2), { gap: 1.2, margin: 0.4 })) k++;
  }
}

/** The largest free box (in the zone frame) near the middle of the zone, at least `w` × `d`, at most `maxW` × `maxD`. */
function interiorBox(f: Filler, w: number, d: number, maxW = w, maxD = d): OBB | null {
  const cands = f.grid(4, 0).sort((a, b) => len(sub(a, f.center)) - len(sub(b, f.center)));
  for (const scale of [1.6, 1.3, 1]) {
    const ww = Math.min(maxW, w * scale);
    const dd = Math.min(maxD, d * scale);
    for (const p of cands) {
      const o: OBB = { x: p.x, y: p.y, hw: ww / 2, hd: dd / 2, rot: f.frameRot };
      if (!f.inside(o, 0.4) || !f.free(o, 1)) continue;
      let clash = false;
      for (const q of f.patches) if (obbOverlap(o, q, 0.2)) clash = true;
      if (!clash) return o;
    }
  }
  return null;
}

/** Playground: rubber surfacing with equipment, benches for the parents. */
function playground(f: Filler, yard: OBB, big: boolean): void {
  // rubber mats under the equipment (walkable), equipment on them
  const kit = big ? ['slide', 'swing-set', 'carousel', 'climbing-frame', 'seesaw', 'spring-rider', 'spring-rider', 'sandbox'] : ['slide', 'swing-set', 'spring-rider', 'sandbox', 'seesaw'];
  const cols = big ? 4 : 3;
  const cw = (yard.hw * 2) / cols;
  const rows = 2;
  const rh = (yard.hd * 2) / rows;
  let n = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const id = kit[n++ % kit.length];
      const p = obbPoint(yard, -yard.hw + cw * (i + 0.5), -yard.hd + rh * (j + 0.5));
      f.prop('rubber-mat', p, yard.rot, { ground: true, size: { w: Math.min(4, cw - 0.2), d: Math.min(4, rh - 0.2), h: 0.04 } });
      f.prop(id, p, yard.rot + (j ? Math.PI : 0), { gap: 0.6, margin: 0.3 });
    }
  }
  for (const side of [-1, 1]) f.prop('garden-bench', obbPoint(yard, side * (yard.hw + 1.1), 0), yard.rot + side * (Math.PI / 2), { gap: 0.3, margin: 0.2 });
  f.prop('drinking-fountain', obbPoint(yard, yard.hw + 1, yard.hd - 0.5), yard.rot, { gap: 0.3, margin: 0.2 });
  f.prop('trash-bin', obbPoint(yard, -yard.hw - 0.9, yard.hd - 0.6), yard.rot, { gap: 0.3, margin: 0.2 });
}

/** A small paved plaza: trees, benches, a fountain in a big one. */
function plaza(f: Filler, box: OBB): void {
  if (!f.patch('paving', box, false)) return;
  if (box.hw >= 9 && box.hd >= 8 && f.chance(0.5)) f.prop('fountain', box, box.rot, { gap: 1.5 });
  f.treesIn(box, 7, ['olive-tree', 'tree', 'palm-tree'], 4);
  for (let k = 0; k < 4; k++) {
    const p = obbPoint(box, (f.rng() - 0.5) * (box.hw * 2 - 2), (f.rng() - 0.5) * (box.hd * 2 - 2));
    f.prop(f.chance(0.75) ? 'street-bench' : 'trash-bin', p, box.rot + Math.floor(f.rng() * 4) * (Math.PI / 2), { gap: 0.8, margin: 0.2 });
  }
}

/** An asphalt sports court with goals or hoops, benches along a side. */
function sportsCourt(f: Filler, box: OBB): void {
  const court: OBB = { ...box, hw: Math.min(box.hw, 14), hd: Math.min(box.hd, 8) };
  if (!f.patch('asphalt', court, false)) return;
  const ball = f.chance(0.5) ? 'football-goal' : 'basketball-hoop';
  f.prop(ball, obbPoint(court, -court.hw + 1.2, 0), court.rot - Math.PI / 2, { gap: 0.3, margin: 0.2 });
  f.prop(ball, obbPoint(court, court.hw - 1.2, 0), court.rot + Math.PI / 2, { gap: 0.3, margin: 0.2 });
  for (const x of [-5, 0, 5]) f.prop('garden-bench', obbPoint(court, x, -court.hd + 0.6), court.rot, { gap: 0.3, margin: 0.2 });
}

/** A pocket park in a leftover corner: a path with benches across, trees, a playground in half of it. */
function pocketPark(f: Filler, box: OBB, play: boolean): void {
  const path: OBB = { ...box, hd: 1.1 };
  if (f.patch('paving', path, true)) f.furnishPath(path, 9);
  if (play && box.hw >= 8 && box.hd >= 7) {
    const c = obbPoint(box, 0, box.hd / 2 + 0.7);
    playground(f, { x: c.x, y: c.y, hw: Math.min(box.hw - 2, 7), hd: Math.max(2.5, box.hd / 2 - 2.2), rot: box.rot }, false);
  }
  f.treesIn(box, 6.5, PARK_TREES, 6);
}

function gasStation(f: Filler): void {
  // at the end of a street front (a corner of the block)
  for (const ch of f.chains) {
    if (ch.length < 30) continue;
    for (const s of [0.5, ch.length - 30.5]) {
      const a = f.pointAt(ch, s);
      const b = f.pointAt(ch, s + 28);
      const t = norm(sub(b, a));
      const n = left(t);
      const w = 26;
      const d = 20;
      const center = add(add(a, mul(sub(b, a), 0.5)), mul(n, 1 + d / 2));
      const rot = rotationFacing(mul(n, -1));
      if (f.prop('city-gas-station', center, rot, { size: { w, d, h: 6.5 }, colors: { canopy: f.pick(['#d23a2c', '#1f6f43', '#2457a6', '#e0a321']), wall: '#ecebe6' }, gap: 1, margin: 0.3 })) {
        f.patch('asphalt', { x: center.x, y: center.y, hw: w / 2, hd: d / 2 + 0.5, rot });
        return;
      }
    }
  }
}

function kioskAndBillboard(f: Filler): void {
  const ch = f.chains[0];
  if (!ch) return;
  for (const s of [ch.length * 0.25, ch.length * 0.75, ch.length * 0.5]) {
    const a = f.pointAt(ch, s);
    const b = f.pointAt(ch, s + 1);
    const n = left(norm(sub(b, a)));
    const rot = rotationFacing(mul(n, -1));
    if (f.prop('city-kiosk', add(a, mul(n, 2)), rot, { gap: 0.8, margin: 0.2 })) break;
  }
  if (f.chance(0.7)) {
    const s = f.chance(0.5) ? 2 : ch.length - 8;
    const a = f.pointAt(ch, s);
    const b = f.pointAt(ch, s + 6);
    const n = left(norm(sub(b, a)));
    const rot = rotationFacing(mul(n, -1));
    f.prop('city-billboard', add(add(a, mul(sub(b, a), 0.5)), mul(n, 1.2)), rot, { size: { w: 6, d: 0.8, h: 7 }, gap: 0.6, margin: 0.2 });
  }
}

function civicWidth(f: Filler, id: string): number {
  switch (id) {
    case 'city-school':
      return f.pick([44, 52]);
    case 'city-hospital':
      return f.pick([44, 52]);
    case 'city-fire-station':
      return f.pick([24, 28]);
    case 'city-police':
      return f.pick([22, 26]);
    default:
      return f.pick([20, 24, 28]);
  }
}

function civicSpec(f: Filler, id: string, w: number, maxDepth: number): { id: string; w: number; d: number; h: number; colors: Record<string, string> } | null {
  const D = (a: number, b: number) => Math.min(quant(f.rand(a, b), 2), quant(maxDepth, 2));
  switch (id) {
    case 'city-school':
      if (maxDepth < 30) return null;
      return { id, w: quant(Math.min(w, 60), 4), d: D(14, 16), h: formHeight(id, f.pick([2, 3])), colors: { wall: f.pick(['#efe6d4', '#e8e2d6', '#f2ece0']), accent: f.pick(['#e2783a', '#3f8fc0', '#5aa05a', '#d6a12a']) } };
    case 'city-hospital':
      return { id, w: quant(Math.min(w, 60), 4), d: D(22, 28), h: formHeight(id, f.pick([4, 5, 6])), colors: { wall: '#f1f0ec', accent: f.pick(['#4f8fbf', '#5d9a7a']) } };
    case 'city-fire-station':
      return { id, w: quant(Math.min(w, 32), 2), d: D(16, 20), h: 10, colors: { wall: f.pick(['#e9e1d2', '#d9cbb4', '#ece8e0']), door: '#b8261c' } };
    case 'city-police':
      return { id, w: quant(Math.min(w, 30), 2), d: D(13, 16), h: formHeight(id, f.pick([2, 3])), colors: { wall: f.pick(STONE) } };
    default:
      return { id: 'city-clinic', w: quant(Math.min(w, 30), 2), d: D(13, 17), h: formHeight('city-clinic', f.pick([2, 3])), colors: { wall: '#f3f2ee', accent: f.pick(['#4f8fbf', '#5d9a7a', '#c95f4f']) } };
  }
}

function schoolYard(f: Filler, lot: Lot): void {
  const box = f.behind(lot, 24, 3, Math.min(lot.obb.hw * 2, 34));
  if (!box) return;
  if (!f.patch('asphalt', box, false)) return;
  // a basketball court: two hoops facing each other, benches along the side
  f.prop('basketball-hoop', obbPoint(box, -box.hw + 1.2, 0), box.rot - Math.PI / 2, { gap: 0.3, margin: 0.2 });
  f.prop('basketball-hoop', obbPoint(box, box.hw - 1.2, 0), box.rot + Math.PI / 2, { gap: 0.3, margin: 0.2 });
  for (const x of [-4, 0, 4]) f.prop('garden-bench', obbPoint(box, x, -box.hd + 0.6), box.rot, { gap: 0.3, margin: 0.2 });
  f.prop('flagpole', obbPoint(box, box.hw - 1, -box.hd + 1), box.rot, { gap: 0.3, margin: 0.2 });
}
