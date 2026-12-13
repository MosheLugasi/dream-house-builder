import { ROAD_CELL, type Site, type Vec2 } from '../types';
import { cellGround } from './cells';
import { buildRoadGeometry, laneAt, pointInPolygon, projectLane, type EdgeGeom, type JunctionGeom, type Lane, type RoadGeometry } from './geometry';
import { ASPHALT_Y, ISLAND_H, SIDEWALK_H, type StreetNetwork } from './types';
import { makeTerrainField, type TerrainField } from '../terrain';

/**
 * One place to ask about the roads (grid streets + street network), used by everything that cares:
 * the 3D ground height, walk mode (bridges, barriers, piers), the traffic and the neighbours on the
 * sidewalks, vehicle spawn spots, mini-games and the editor.
 *
 *  - `groundAt(x, y)`: height of the walkable ground at grade (asphalt, raised sidewalks, medians,
 *    roundabout islands; 0 elsewhere). Bridges and ramps are not "ground": walk mode gets them as
 *    standable surfaces (`walk().decks`), so one can walk and drive both on and under them.
 *  - `kindAt` / `onAsphalt` / `onRoad`: what is at a point (at grade).
 *  - `levelsAt`: every road surface above a point (bridges included).
 *  - `nearestLane`, `headingAt`: the traffic lanes (route graph `geom.lanes`).
 */

export type RoadSurfaceKind = 'asphalt' | 'sidewalk' | 'median' | 'island';

export interface RoadHit {
  kind: RoadSurfaceKind;
  /** height of the road (centre line / junction) here */
  z: number;
  /** height of the top of what is here (sidewalks and islands are raised) */
  top: number;
  edge?: EdgeGeom;
  junction?: JunctionGeom;
  /** arc length / lateral offset on the edge (+ right of a→b) */
  s?: number;
  off?: number;
}

/** A standable deck of a bridge / ramp (same shape as walk mode's `WalkSurface`). */
export interface RoadDeck {
  x: number;
  y: number;
  rotation: number;
  hw: number;
  hd: number;
  y0: number;
  profileZ: Array<[number, number]>;
  tag: 'road';
}
export interface RoadBarrier {
  a: Vec2;
  b: Vec2;
  half: number;
  y0: number;
  y1: number;
}
export interface RoadPier {
  x: number;
  y: number;
  hw: number;
  hd: number;
  rotation: number;
  y0: number;
  y1: number;
}
export interface RoadWalkData {
  decks: RoadDeck[];
  barriers: RoadBarrier[];
  piers: RoadPier[];
  /** raised sidewalks as rectangles [x0, y0, x1, y1, top] (props rest on them) */
  raised: Array<[number, number, number, number, number]>;
}

/** at or below this height a road is "ground" (higher: a deck) */
const GRADE = 0.2;
/** decks lower than this are solid embankments (retaining walls), higher ones stand on piers */
export const SOLID_DECK = 2.2;
export const DECK_THICKNESS = 0.95;
const BUCKET = 16;

type Item = { e: EdgeGeom; k: number } | { j: JunctionGeom };

export class RoadQuery {
  readonly geom: RoadGeometry;
  readonly cells: Set<string>;
  private buckets = new Map<number, Item[]>();
  private laneBuckets = new Map<number, Array<[number, number]>>();
  private walkData: RoadWalkData | null = null;
  /**
   * The site's terrain (hills, lakes…): `groundAt` includes its height. Set by `roadQuery(site)` from
   * the site it is asked for (kept per terrain / areas / size identity), null on a flat site.
   */
  terrain: TerrainField | null = null;
  private terrainKey: unknown[] = [];

  constructor(site: Pick<Site, 'roads'> & { streets?: StreetNetwork }) {
    this.geom = buildRoadGeometry(site);
    this.cells = new Set((site.roads ?? []).map(([i, j]) => `${i},${j}`));
    for (const e of this.geom.edges) {
      if (e.cell) continue;
      const w = Math.max(e.spec.left, e.spec.right) + e.spec.sidewalk + 0.5;
      for (let k = 0; k < e.body.length - 1; k++) {
        const p = e.body[k];
        const q = e.body[k + 1];
        this.addBox({ e, k }, Math.min(p.x, q.x) - w, Math.min(p.y, q.y) - w, Math.max(p.x, q.x) + w, Math.max(p.y, q.y) + w);
      }
    }
    for (const j of this.geom.junctions) {
      if (!j.outer.length) continue;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of j.outer) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
      this.addBox({ j }, x0, y0, x1, y1);
    }
    this.geom.lanes.forEach((l) => {
      for (let k = 0; k < l.pts.length / 3 - 1; k++) {
        const ax = l.pts[k * 3];
        const ay = l.pts[k * 3 + 1];
        const bx = l.pts[k * 3 + 3];
        const by = l.pts[k * 3 + 4];
        this.eachBucket(Math.min(ax, bx) - 2, Math.min(ay, by) - 2, Math.max(ax, bx) + 2, Math.max(ay, by) + 2, (key) => {
          let list = this.laneBuckets.get(key);
          if (!list) this.laneBuckets.set(key, (list = []));
          list.push([l.id, k]);
        });
      }
    });
  }

  private eachBucket(x0: number, y0: number, x1: number, y1: number, fn: (key: number) => void): void {
    const i0 = Math.floor(x0 / BUCKET);
    const i1 = Math.floor(x1 / BUCKET);
    const j0 = Math.floor(y0 / BUCKET);
    const j1 = Math.floor(y1 / BUCKET);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) fn(bucketKey(i, j));
  }

  private addBox(item: Item, x0: number, y0: number, x1: number, y1: number): void {
    this.eachBucket(x0, y0, x1, y1, (key) => {
      let list = this.buckets.get(key);
      if (!list) this.buckets.set(key, (list = []));
      list.push(item);
    });
  }

  /** Every road surface of the street network at a plan point (every level), unsorted. */
  hits(x: number, y: number): RoadHit[] {
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    const out: RoadHit[] = [];
    if (!list) return out;
    for (const it of list) {
      if ('e' in it) {
        const h = edgeHit(it.e, it.k, x, y);
        if (h) out.push(h);
      } else {
        const h = junctionHit(it.j, x, y);
        if (h) out.push(h);
      }
    }
    return out;
  }

  /** What is at a point at grade (grid cells included); null = not a road. */
  kindAt(x: number, y: number): RoadSurfaceKind | null {
    let best: RoadHit | null = null;
    for (const h of this.hits(x, y)) {
      if (h.z > GRADE) continue;
      if (!best || rankOf(h.kind) > rankOf(best.kind)) best = h;
    }
    if (best) return best.kind;
    const g = cellGround(this.cells, this.geom.portalArms, x, y);
    if (g >= SIDEWALK_H - 1e-3) return 'sidewalk';
    if (g > 0) return 'asphalt';
    return null;
  }

  onAsphalt(x: number, y: number): boolean {
    return this.kindAt(x, y) === 'asphalt';
  }

  onRoad(x: number, y: number): boolean {
    return this.kindAt(x, y) !== null;
  }

  /** Keep `terrain` in step with a (full) site. */
  setTerrain(site: Pick<Site, 'roads' | 'areas' | 'size' | 'terrain'>): void {
    const key = [site.terrain, site.areas, site.size];
    if (key.every((v, i) => v === this.terrainKey[i])) return;
    this.terrainKey = key;
    // (the same field back when nothing outside the city's level ground changed: makeTerrainField)
    this.terrain = makeTerrainField(site, this.geom);
  }

  /** Height of the terrain alone (0 on a flat site and on all flat ground: roads, areas, the city). */
  terrainAt(x: number, y: number): number {
    return this.terrain ? this.terrain.heightAt(x, y) : 0;
  }

  /** Height of the walkable ground at grade (sidewalks are raised; bridges are not ground; hills are). */
  groundAt(x: number, y: number): number {
    let g = this.cells.size ? cellGround(this.cells, this.geom.portalArms, x, y) : 0;
    if (this.terrain) g += this.terrain.heightAt(x, y);
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    if (!list) return g;
    for (const it of list) {
      const h = 'e' in it ? edgeHit(it.e, it.k, x, y) : junctionHit(it.j, x, y);
      if (h && h.z <= GRADE) {
        if (h.kind === 'asphalt' && g > 0 && g < h.top) g = h.top;
        else g = Math.max(g, h.top);
      }
    }
    return g;
  }

  /** Heights of every road surface over a point (ground level and bridges), ascending. */
  levelsAt(x: number, y: number): number[] {
    const out = this.hits(x, y).map((h) => h.top);
    const g = cellGround(this.cells, this.geom.portalArms, x, y);
    if (g > 0) out.push(g);
    return out.sort((a, b) => a - b);
  }

  /** The traffic lane nearest to a point (within `maxD`), at about height `z` when given. */
  nearestLane(x: number, y: number, z?: number, maxD = 12, filter?: (l: Lane) => boolean): { lane: Lane; s: number; d: number } | null {
    let best: { lane: Lane; s: number; d: number } | null = null;
    const seen = new Set<number>();
    const r = Math.ceil(maxD / BUCKET);
    const bi = Math.floor(x / BUCKET);
    const bj = Math.floor(y / BUCKET);
    for (let i = bi - r; i <= bi + r; i++) {
      for (let j = bj - r; j <= bj + r; j++) {
        for (const [id, k] of this.laneBuckets.get(bucketKey(i, j)) ?? []) {
          const key = id * 100000 + k;
          if (seen.has(key)) continue;
          seen.add(key);
          const lane = this.geom.lanes[id];
          if (filter && !filter(lane)) continue;
          const pr = projectLane(lane, x, y, k, k + 1);
          if (pr.d > maxD) continue;
          let d = pr.d;
          if (z !== undefined) {
            const lz = lane.pts[k * 3 + 2];
            if (Math.abs(lz - z) > 2.5) continue;
            d += Math.abs(lz - z) * 2;
          }
          // links (turns) only when nothing else is near
          if (lane.kind === 'link') d += 1.5;
          if (!best || d < best.d) best = { lane, s: pr.s, d };
        }
      }
    }
    return best;
  }

  /** Driving heading (plan, `atan2(dx, dy)`) of the road at a point, or null off the roads. */
  headingAt(x: number, y: number, z?: number): number | null {
    const near = this.nearestLane(x, y, z, 6, (l) => l.kind !== 'link');
    if (near) {
      const p = laneAt(near.lane, near.s);
      return Math.atan2(p.hx, p.hy);
    }
    // grid streets: along the longer run of cells
    const i = Math.floor(x / ROAD_CELL);
    const j = Math.floor(y / ROAD_CELL);
    if (!this.cells.has(`${i},${j}`)) return null;
    const has = (a: number, b: number) => this.cells.has(`${a},${b}`);
    const ew = (has(i - 1, j) ? 1 : 0) + (has(i + 1, j) ? 1 : 0);
    const ns = (has(i, j - 1) ? 1 : 0) + (has(i, j + 1) ? 1 : 0);
    if (ew > ns) return Math.PI / 2;
    if (ns > ew) return 0;
    return null;
  }

  /** Name of the street nearest to a point (named network streets only), or null. */
  streetNameAt(x: number, y: number, maxD = 25): { name: string; d: number; side: number } | null {
    let best: { name: string; d: number; side: number } | null = null;
    for (const e of this.geom.edges) {
      if (!e.name || e.cell) continue;
      for (let k = 0; k < e.body.length - 1; k++) {
        const h = segProject(e, k, x, y);
        if (!h) continue;
        const d = Math.abs(h.off);
        if (d <= maxD && (!best || d < best.d)) best = { name: e.name, d, side: h.off > 0 ? 1 : 0 };
      }
    }
    return best;
  }

  /** Bridges and ramps for walk mode: standable decks, barriers along them and piers under them. */
  walk(): RoadWalkData {
    if (this.walkData) return this.walkData;
    const decks: RoadDeck[] = [];
    const barriers: RoadBarrier[] = [];
    const piers: RoadPier[] = [];
    const raised: RoadWalkData['raised'] = [];
    for (const e of this.geom.edges) {
      if (e.cell || e.body.length < 2) continue;
      const half = Math.max(e.spec.left, e.spec.right) + e.spec.sidewalk;
      if (e.elevated) {
        for (const chunk of chunksOf(e.body, (p) => p.z > 0.12)) decks.push(deckOf(chunk, half + 0.35));
        for (const pier of piersOf(this, e, half)) piers.push(pier);
      }
      // barriers: bridges and ramps (high parts), highways and ramps (guardrails), the highway median
      const sides: number[] = [];
      if (e.spec.edge !== 'kerb' || e.elevated) sides.push(-(e.spec.left + e.spec.sidewalk + 0.25), e.spec.right + e.spec.sidewalk + 0.25);
      if (e.spec.median?.kind === 'barrier' || (e.spec.median && e.elevated)) sides.push(0);
      for (const off of sides) {
        let run: { a: Vec2; b: Vec2; z0: number; z1: number } | null = null;
        const flush = () => {
          if (run) barriers.push({ a: run.a, b: run.b, half: off === 0 ? 0.3 : 0.15, y0: run.z0 + ASPHALT_Y - 0.05, y1: run.z1 + ASPHALT_Y + (off === 0 ? 0.85 : 1.05) });
          run = null;
        };
        for (let k = 0; k < e.body.length - 1; k++) {
          const p = e.body[k];
          const q = e.body[k + 1];
          const needs = e.spec.edge !== 'kerb' || off === 0 || Math.max(p.z, q.z) > 0.5;
          const a = { x: p.x - p.ty * off, y: p.y + p.tx * off };
          const b = { x: q.x - q.ty * off, y: q.y + q.tx * off };
          // (gaps where a ramp leaves / joins: the barrier would cut across it)
          const gap = off !== 0 && this.onOtherAsphalt(e, (a.x + b.x) / 2, (a.y + b.y) / 2, Math.min(p.z, q.z));
          if (!needs || gap) {
            flush();
            continue;
          }
          const z0 = Math.min(p.z, q.z);
          const z1 = Math.max(p.z, q.z);
          if (run) {
            const r: { a: Vec2; b: Vec2; z0: number; z1: number } = run;
            const dx0 = r.b.x - r.a.x;
            const dy0 = r.b.y - r.a.y;
            const dx1 = b.x - a.x;
            const dy1 = b.y - a.y;
            const cos = (dx0 * dx1 + dy0 * dy1) / ((Math.hypot(dx0, dy0) || 1) * (Math.hypot(dx1, dy1) || 1));
            if (cos > 0.9995 && Math.max(r.z1, z1) - Math.min(r.z0, z0) < 0.7 && Math.hypot(b.x - r.a.x, b.y - r.a.y) < 30) {
              r.b = b;
              r.z0 = Math.min(r.z0, z0);
              r.z1 = Math.max(r.z1, z1);
              continue;
            }
            flush();
          }
          run = { a, b, z0, z1 };
        }
        flush();
      }
      // sidewalks at grade: rectangles for the props that rest on them (a few meters each)
      if (e.spec.sidewalk > 0 && !e.elevated) {
        for (const side of [-1, 1]) {
          const o0 = side * (side < 0 ? e.spec.left : e.spec.right);
          const o1 = o0 + side * e.spec.sidewalk;
          let k0 = 0;
          for (let k = 1; k < e.body.length; k++) {
            const p0 = e.body[k0];
            const p = e.body[k];
            if (p.s - p0.s < 6 && k < e.body.length - 1) continue;
            const xs = [p0.x - p0.ty * o0, p0.x - p0.ty * o1, p.x - p.ty * o0, p.x - p.ty * o1];
            const ys = [p0.y + p0.tx * o0, p0.y + p0.tx * o1, p.y + p.tx * o0, p.y + p.tx * o1];
            // (only reasonably axis-aligned pieces: a diagonal one's box would cover the road)
            const w = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
            if (w < e.spec.sidewalk * 1.3) raised.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), SIDEWALK_H]);
            k0 = k;
          }
        }
      }
    }
    this.walkData = { decks, barriers, piers, raised };
    return this.walkData;
  }

  /** Is (x, y) on the asphalt of another (non-grid) road at about height z? */
  onOtherAsphalt(self: EdgeGeom, x: number, y: number, z: number): boolean {
    for (const h of this.hits(x, y)) {
      if (h.edge === self || Math.abs(h.z - z) > 0.6) continue;
      if (h.kind === 'asphalt' && h.edge) return true;
    }
    return false;
  }
}

const bucketKey = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
const rankOf = (k: RoadSurfaceKind) => (k === 'asphalt' ? 1 : k === 'median' ? 2 : k === 'island' ? 2 : 3);

function segProject(e: EdgeGeom, k: number, x: number, y: number): { s: number; off: number; z: number } | null {
  const p = e.body[k];
  const q = e.body[k + 1];
  const ux = q.x - p.x;
  const uy = q.y - p.y;
  const l2 = ux * ux + uy * uy;
  if (l2 < 1e-9) return null;
  const tr = ((x - p.x) * ux + (y - p.y) * uy) / l2;
  // (just past the ends: the neighbouring segment covers it, except at the body's own ends)
  const first = k === 0;
  const last = k === e.body.length - 2;
  if ((tr < 0 && (first || tr < -0.35)) || (tr > 1 && (last || tr > 1.35))) return null;
  const t = Math.max(0, Math.min(1, tr));
  const cx = p.x + ux * t;
  const cy = p.y + uy * t;
  let tx = p.tx + (q.tx - p.tx) * t;
  let ty = p.ty + (q.ty - p.ty) * t;
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  // the bit along the tangent must be small (a point beyond a bend is not "on" this segment)
  const along = (x - cx) * tx + (y - cy) * ty;
  if (Math.abs(along) > 0.6 && (tr < 0 || tr > 1)) return null;
  const off = (x - cx) * -ty + (y - cy) * tx;
  return { s: p.s + (q.s - p.s) * t, off, z: p.z + (q.z - p.z) * t };
}

function edgeHit(e: EdgeGeom, k: number, x: number, y: number): RoadHit | null {
  const h = segProject(e, k, x, y);
  if (!h) return null;
  const sp = e.spec;
  const off = h.off;
  if (off < -sp.left - sp.sidewalk || off > sp.right + sp.sidewalk) return null;
  let kind: RoadSurfaceKind;
  let top: number;
  if (sp.median && Math.abs(off) <= sp.median.half) {
    kind = 'median';
    top = h.z + (sp.median.kind === 'grass' ? ISLAND_H : ASPHALT_Y);
  } else if (off >= -sp.left && off <= sp.right) {
    kind = 'asphalt';
    top = h.z + ASPHALT_Y;
  } else {
    kind = 'sidewalk';
    top = h.z + SIDEWALK_H;
  }
  return { kind, z: h.z, top, edge: e, s: h.s, off };
}

function junctionHit(j: JunctionGeom, x: number, y: number): RoadHit | null {
  if (j.ring) {
    const r = Math.hypot(x - j.x, y - j.y);
    if (r < j.ring.island) return { kind: 'island', z: j.z, top: j.z + ISLAND_H, junction: j };
  }
  if (pointInPolygon(j.asphalt, x, y)) return { kind: 'asphalt', z: j.z, top: j.z + ASPHALT_Y, junction: j };
  if (pointInPolygon(j.outer, x, y)) {
    // (barrier roads have no sidewalk: their "outer" outline is the asphalt's)
    return { kind: 'sidewalk', z: j.z, top: j.z + SIDEWALK_H, junction: j };
  }
  return null;
}

/** consecutive runs of samples that satisfy `keep` (with one sample of margin on both sides) */
function chunksOf<T extends { tx: number; ty: number; s: number }>(body: T[], keep: (p: T) => boolean): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  const flush = () => {
    if (cur.length >= 2) out.push(cur);
    cur = [];
  };
  for (let k = 0; k < body.length; k++) {
    const on = keep(body[k]) || (k > 0 && keep(body[k - 1])) || (k < body.length - 1 && keep(body[k + 1]));
    if (!on) {
      flush();
      continue;
    }
    const p = body[k];
    if (cur.length) {
      const first = cur[0];
      const dev = Math.abs(Math.atan2(first.tx * p.ty - first.ty * p.tx, first.tx * p.tx + first.ty * p.ty));
      if (dev > 0.07 || p.s - first.s > 26) {
        const last = cur[cur.length - 1];
        flush();
        cur.push(last);
      }
    }
    cur.push(p);
  }
  flush();
  return out;
}

function deckOf(chunk: Array<{ x: number; y: number; z: number; tx: number; ty: number }>, hw: number): RoadDeck {
  const a = chunk[0];
  const b = chunk[chunk.length - 1];
  let ux = b.x - a.x;
  let uy = b.y - a.y;
  const l = Math.hypot(ux, uy);
  if (l < 0.3) {
    ux = a.tx;
    uy = a.ty;
  } else {
    ux /= l;
    uy /= l;
  }
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  let zMax = -Infinity;
  let zMin = Infinity;
  let bulge = 0;
  for (const p of chunk) {
    zMax = Math.max(zMax, p.z);
    zMin = Math.min(zMin, p.z);
    bulge = Math.max(bulge, Math.abs((p.x - cx) * -uy + (p.y - cy) * ux));
  }
  const y0 = zMax < SOLID_DECK ? 0 : Math.max(0, zMin - DECK_THICKNESS);
  const profile: Array<[number, number]> = [];
  for (const p of chunk) {
    const lz = (p.x - cx) * ux + (p.y - cy) * uy;
    const h = p.z + ASPHALT_Y - y0;
    if (profile.length && lz <= profile[profile.length - 1][0] + 1e-4) continue;
    profile.push([lz, h]);
  }
  if (profile.length === 1) profile.push([profile[0][0] + 0.01, profile[0][1]]);
  return { x: cx, y: cy, rotation: Math.atan2(-ux, uy), hw: hw + bulge, hd: l / 2 + 0.45, y0, profileZ: profile, tag: 'road' };
}

/** Piers under the high parts of an elevated edge, never on another road. */
function piersOf(q: RoadQuery, e: EdgeGeom, half: number): RoadPier[] {
  const out: RoadPier[] = [];
  const SPAN = 24;
  const body = e.body;
  if (body.length < 2) return out;
  const s0 = body[0].s;
  const s1 = body[body.length - 1].s;
  const hw = Math.min(3.4, half * 0.42);
  for (let s = s0 + SPAN / 2; s < s1 - 4; s += SPAN) {
    for (const shift of [0, 3, -3, 6, -6, 9, -9]) {
      const p = sampleAt(body, s + shift);
      if (p.z < SOLID_DECK + 0.3) break;
      const rx = -p.ty;
      const ry = p.tx;
      // the column's footprint must be off every road at grade (medians are fine)
      let free = true;
      for (const f of [-1, -0.5, 0, 0.5, 1]) {
        for (const g of [-1, 1]) {
          const x = p.x + rx * hw * f + p.tx * 0.8 * g;
          const y = p.y + ry * hw * f + p.ty * 0.8 * g;
          for (const h of q.hits(x, y)) if (h.z <= GRADE && h.kind !== 'median' && h.kind !== 'island') free = false;
          if (q.cells.size && cellGround(q.cells, q.geom.portalArms, x, y) > 0) free = false;
        }
      }
      if (!free) continue;
      out.push({ x: p.x, y: p.y, hw, hd: 0.65, rotation: Math.atan2(ry, rx), y0: 0, y1: p.z - DECK_THICKNESS + 0.05 });
      break;
    }
  }
  return out;
}

function sampleAt(body: Array<{ x: number; y: number; z: number; tx: number; ty: number; s: number }>, s: number) {
  if (s <= body[0].s) return body[0];
  for (let k = 1; k < body.length; k++) {
    if (s <= body[k].s) {
      const p = body[k - 1];
      const q = body[k];
      const f = (s - p.s) / (q.s - p.s || 1);
      return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z + (q.z - p.z) * f, tx: p.tx, ty: p.ty, s };
    }
  }
  return body[body.length - 1];
}

// ---- memoised per site --------------------------------------------------------------------------

const cache: Array<{ roads: unknown; streets: unknown; q: RoadQuery }> = [];

/** The road query of a site (cached by the identity of its roads and street network). */
export function roadQuery(site: Pick<Site, 'roads'> & { streets?: StreetNetwork }): RoadQuery {
  let q = cache.find((c) => c.roads === site.roads && c.streets === site.streets)?.q;
  if (!q) {
    q = new RoadQuery(site);
    cache.unshift({ roads: site.roads, streets: site.streets, q });
    if (cache.length > 4) cache.pop();
  }
  // a whole site (not just its roads): its terrain joins the ground
  if ('areas' in site) q.setTerrain(site as Site);
  return q;
}
