import { ROAD_CELL, type Site, type Vec2 } from '../types';
import { cellGround } from './cells';
import { buildRoadGeometry, cutLine, laneAt, lineAt, pointInPolygon, projectLane, type EdgeGeom, type JunctionGeom, type Lane, type RoadGeometry, type Sample } from './geometry';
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
/** no bits of barrier or kerb shorter than this between two gaps */
const MIN_PART = 4.5;
/** barriers keep this far off the asphalt of the roads they give way to */
const RAIL_CLEAR = 0.9;
/** a kerbed street gets a parapet where it is higher than this */
export const RAIL_FROM = 0.5;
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
    // two streets that cross without a junction: the asphalt of one runs through the sidewalk of the other
    let top = 0;
    let rank = 0;
    for (const it of list) {
      const h = 'e' in it ? edgeHit(it.e, it.k, x, y) : junctionHit(it.j, x, y);
      if (!h || h.z > GRADE) continue;
      const r = rankOf(h.kind);
      if (r > rank || (r === rank && h.top > top)) {
        rank = r;
        top = h.top;
      }
    }
    return Math.max(g, top);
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
        for (const chunk of chunksOf(e.body, (p) => p.z > 0.12)) decks.push(deckOf(chunk, half + 0.35, e.body));
        for (const pier of piersOf(this, e, half)) piers.push(pier);
      }
      // barriers: bridges and ramps (high parts), highways and ramps (guardrails), the highway median
      const sides: number[] = [];
      if (e.spec.edge !== 'kerb' || e.elevated) sides.push(-(e.spec.left + e.spec.sidewalk + 0.25), e.spec.right + e.spec.sidewalk + 0.25);
      if (e.spec.median?.kind === 'barrier') sides.push(0);
      for (const off of sides) {
        let run: { a: Vec2; b: Vec2; z0: number; z1: number } | null = null;
        const flush = () => {
          if (run) barriers.push({ a: run.a, b: run.b, half: off === 0 ? 0.3 : 0.15, y0: run.z0 + ASPHALT_Y - 0.05, y1: run.z1 + ASPHALT_Y + (off === 0 ? 0.85 : 1.05) });
          run = null;
        };
        // (gaps where another road crosses, leaves or joins: the barrier would stand in its lanes)
        for (const part of this.openParts(e, e.body, off)) {
          for (let k = 0; k < part.length - 1; k++) {
            const p = part[k];
            const q = part[k + 1];
            const needs = e.spec.edge !== 'kerb' || off === 0 || Math.max(p.z, q.z) > RAIL_FROM;
            if (!needs) {
              flush();
              continue;
            }
            const a = { x: p.x - p.ty * off, y: p.y + p.tx * off };
            const b = { x: q.x - q.ty * off, y: q.y + q.tx * off };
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
            const x0 = Math.min(...xs);
            const y0 = Math.min(...ys);
            const x1 = Math.max(...xs);
            const y1 = Math.max(...ys);
            // (nor where another road crosses it)
            const crossed = [0.02, 0.25, 0.5, 0.75, 0.98].some((f) => this.onOtherAsphalt(e, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, 0));
            if (w < e.spec.sidewalk * 1.3 && !crossed) raised.push([x0, y0, x1, y1, SIDEWALK_H]);
            k0 = k;
          }
        }
      }
    }
    // raised junctions, corners, roundabouts and the ends of unfinished bridges
    for (const j of this.geom.junctions) {
      if (j.z <= 0.12 || !j.outer.length) continue;
      decks.push(...junctionDecks(j));
      if (j.z > RAIL_FROM) {
        for (const c of j.corners) {
          for (let k = 0; k < c.outer.length - 1; k++) {
            const a = c.outer[k];
            const b = c.outer[k + 1];
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            if (l < 0.02) continue;
            // (the parapet stands just outside the pavement, like the one along the roads)
            const nx = ((b.y - a.y) / l) * 0.25;
            const ny = (-(b.x - a.x) / l) * 0.25;
            barriers.push({ a: { x: a.x + nx, y: a.y + ny }, b: { x: b.x + nx, y: b.y + ny }, half: 0.15, y0: j.z + ASPHALT_Y - 0.05, y1: j.z + ASPHALT_Y + 1.05 });
          }
        }
      }
      const pier = junctionPier(this, j);
      if (pier) piers.push(pier);
    }
    this.walkData = { decks, barriers, piers, raised };
    return this.walkData;
  }

  /**
   * Is (x, y) on the asphalt of another road at about height z: another street of the network, a
   * junction this one does not lead to, or a grid street?
   */
  onOtherAsphalt(self: EdgeGeom, x: number, y: number, z: number): boolean {
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    if (list) {
      for (const it of list) {
        if ('e' in it) {
          if (it.e === self) continue;
          const h = edgeHit(it.e, it.k, x, y);
          if (h && h.kind === 'asphalt' && Math.abs(h.z - z) <= 0.6) return true;
        } else if (Math.abs(it.j.z - z) <= 0.6 && it.j.id !== self.a && it.j.id !== self.b) {
          if (junctionHit(it.j, x, y)?.kind === 'asphalt') return true;
        }
      }
    }
    if (z > 0.6 || !this.cells.size) return false;
    const g = cellGround(this.cells, this.geom.portalArms, x, y);
    return g > 0 && g < SIDEWALK_H - 1e-3;
  }

  /** Is (x, y) well inside the carriageway of the road itself? */
  private onOwnLanes(e: EdgeGeom, x: number, y: number, z: number): boolean {
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    if (!list) return false;
    for (const it of list) {
      if (!('e' in it) || it.e !== e) continue;
      const h = segProject(e, it.k, x, y);
      if (h && Math.abs(h.z - z) <= 0.6 && h.off > 0.4 - e.spec.left && h.off < e.spec.right - 0.4) return true;
    }
    return false;
  }

  /**
   * The parts of a piece of a road's centre line where nothing crosses it at lateral offset `off`
   * (barriers, medians and kerbs have gaps where another road runs through at the same height).
   */
  openParts(e: EdgeGeom, line: Sample[], off: number): Sample[][] {
    const s0 = line[0].s;
    const s1 = line[line.length - 1].s;
    const n = Math.max(1, Math.ceil((s1 - s0) / 1.5));
    const median = e.spec.median && Math.abs(off) <= e.spec.median.half;
    const rail = off === 0 ? e.spec.median?.kind === 'barrier' : Math.abs(off) > (off < 0 ? e.spec.left : e.spec.right) + e.spec.sidewalk + 0.1;
    const blocked = (s: number) => {
      // (the median starts where the road has widened out of a grid street)
      if (median && (s < e.mouthA || s > e.len - e.mouthB)) return true;
      const p = lineAt(line, s);
      const x = p.x - p.ty * off;
      const y = p.y + p.tx * off;
      if (this.onOtherAsphalt(e, x, y, p.z)) return true;
      if (!rail) return false;
      // (barriers end a little before the other road: its lanes run close to its edge. And where a road
      // bends tighter than it is wide, or curls back, they would fold over onto its own lanes)
      return (
        this.onOtherAsphalt(e, x + RAIL_CLEAR, y, p.z) ||
        this.onOtherAsphalt(e, x - RAIL_CLEAR, y, p.z) ||
        this.onOtherAsphalt(e, x, y + RAIL_CLEAR, p.z) ||
        this.onOtherAsphalt(e, x, y - RAIL_CLEAR, p.z) ||
        (off !== 0 && this.onOwnLanes(e, x, y, p.z))
      );
    };
    const parts: Sample[][] = [];
    let from: number | null = null;
    let any = false;
    let last = s0;
    for (let i = 0; i <= n; i++) {
      // (just inside the ends: the next road begins right there)
      const s = i === 0 ? s0 + 0.05 : i === n ? s1 - 0.05 : s0 + ((s1 - s0) * i) / n;
      const bad = blocked(s);
      if (bad !== (from === null) || i === 0) {
        // the exact place where the other road's edge is
        let a = last;
        let b = s;
        for (let k = 0; k < 5 && i > 0; k++) {
          const m = (a + b) / 2;
          if (blocked(m) === bad) b = m;
          else a = m;
        }
        if (bad) {
          any = true;
          if (from !== null && a - from > MIN_PART) parts.push(cutLine(line, from, a));
          from = null;
        } else from = i === 0 ? s0 : b;
      }
      last = s;
    }
    if (!any) return [line];
    if (from !== null && s1 - from > MIN_PART) parts.push(cutLine(line, from, s1));
    return parts;
  }
}

const bucketKey = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
/** (where two roads cross without a junction, both carriageways run through the other's kerbs) */
const rankOf = (k: RoadSurfaceKind) => (k === 'island' ? 4 : k === 'asphalt' ? 3 : k === 'sidewalk' ? 2 : 1);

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
  if (sp.median && Math.abs(off) <= sp.median.half && h.s >= e.mouthA && h.s <= e.len - e.mouthB) {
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
function chunksOf(body: Sample[], keep: (p: Sample) => boolean): Sample[][] {
  const out: Sample[][] = [];
  let cur: Sample[] = [];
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
      const last = cur[cur.length - 1];
      const high = Math.max(first.z, p.z) >= SOLID_DECK;
      // (an open deck's underside is level: short pieces on a slope, or its low end hangs over what passes under)
      if (dev > 0.07 || p.s - first.s > 26 || (high && Math.abs(p.z - first.z) > 0.9) || (p.z >= SOLID_DECK && last.z < SOLID_DECK)) {
        flush();
        cur.push(last);
      }
      cur.push(p);
      if (p.z < SOLID_DECK && last.z >= SOLID_DECK) {
        flush();
        cur.push(p);
      }
    } else cur.push(p);
  }
  flush();
  return out;
}

/** A piece of road cut where the solid ramp turns into an open deck (at the last solid sample). */
export function splitSolid(run: Sample[]): Sample[][] {
  const out: Sample[][] = [];
  let from = 0;
  for (let k = 0; k < run.length - 1; k++) {
    const open = run[k].z >= SOLID_DECK;
    if (open === run[k + 1].z >= SOLID_DECK) continue;
    const at = open ? k + 1 : k;
    if (at > from) out.push(run.slice(from, at + 1));
    from = at;
  }
  if (from < run.length - 1) out.push(from ? run.slice(from) : run);
  return out;
}

/** (`body`: the road the chunk is a part of – its neighbours' heights carry the overlap at both ends) */
function deckOf(chunk: Sample[], hw: number, body: Sample[]): RoadDeck {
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
  // the pieces of a curve overlap a little (they point different ways): the overlap follows the road's
  // own height there, or the seam would be a step that catches the belly of a car
  profile.unshift([profile[0][0] - DECK_LAP, lineAt(body, a.s - DECK_LAP).z + ASPHALT_Y - y0]);
  profile.push([profile[profile.length - 1][0] + DECK_LAP, lineAt(body, b.s + DECK_LAP).z + ASPHALT_Y - y0]);
  return { x: cx, y: cy, rotation: Math.atan2(-ux, uy), hw: hw + bulge, hd: l / 2 + DECK_LAP, y0, profileZ: profile, tag: 'road' };
}

/** how far the decks of neighbouring pieces of a road overlap */
const DECK_LAP = 0.45;

/** A raised junction as level decks: strips along its first road that cover its outline (and its island). */
function junctionDecks(j: JunctionGeom): RoadDeck[] {
  const y0 = j.z < SOLID_DECK ? 0 : j.z - DECK_THICKNESS;
  const out = levelDecks(j, j.outer, 0.35, y0, j.z + ASPHALT_Y - y0);
  if (j.ring) {
    const r = j.ring.island;
    const disc = Array.from({ length: 16 }, (_, k) => ({ x: j.x + Math.cos((k * Math.PI) / 8) * r, y: j.y + Math.sin((k * Math.PI) / 8) * r }));
    out.push(...levelDecks(j, disc, 0, j.z, ISLAND_H));
  }
  return out;
}

/** Strips that cover a polygon around a junction, `out` meters wider on both sides, their top `h` above `y0`. */
function levelDecks(j: JunctionGeom, poly: Vec2[], out: number, y0: number, h: number): RoadDeck[] {
  const ux = j.ends[0]?.dx ?? 0;
  const uy = j.ends[0]?.dy ?? 1;
  // the outline in the strips' frame: u along the road, v across it (to its right)
  const pts = poly.map((p) => ({ u: (p.x - j.x) * ux + (p.y - j.y) * uy, v: -(p.x - j.x) * uy + (p.y - j.y) * ux }));
  const u0 = Math.min(...pts.map((p) => p.u));
  const u1 = Math.max(...pts.map((p) => p.u));
  const n = Math.max(1, Math.ceil((u1 - u0) / 1.2));
  const du = (u1 - u0) / n;
  const strips: Array<{ a: number; b: number; lo: number; hi: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = u0 + du * i;
    const b = a + du;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const q = pts[(k + 1) % pts.length];
      if (Math.max(p.u, q.u) < a || Math.min(p.u, q.u) > b) continue;
      const flat = Math.abs(q.u - p.u) < 1e-9;
      for (const t of [flat ? 0 : (a - p.u) / (q.u - p.u), flat ? 1 : (b - p.u) / (q.u - p.u)]) {
        const v = p.v + (q.v - p.v) * Math.max(0, Math.min(1, t));
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    if (!(hi > lo)) continue;
    const last = strips[strips.length - 1];
    if (last && Math.abs(last.lo - lo) < 0.35 && Math.abs(last.hi - hi) < 0.35) {
      last.b = b;
      last.lo = Math.min(last.lo, lo);
      last.hi = Math.max(last.hi, hi);
    } else strips.push({ a, b, lo, hi });
  }
  return strips.map((s) => {
    const u = (s.a + s.b) / 2;
    const v = (s.lo + s.hi) / 2;
    const hd = (s.b - s.a) / 2 + 0.05;
    return { x: j.x + ux * u - uy * v, y: j.y + uy * u + ux * v, rotation: Math.atan2(-ux, uy), hw: (s.hi - s.lo) / 2 + out, hd, y0, profileZ: [[-hd, h], [hd, h]], tag: 'road' };
  });
}

/** The pier under the middle of a high junction (never on another road). */
function junctionPier(q: RoadQuery, j: JunctionGeom): RoadPier | null {
  if (j.z < SOLID_DECK + 0.3 || !j.ends.length) return null;
  const e = j.ends[0];
  const hw = Math.min(3, (e.aL + e.aR) * 0.25);
  for (const f of [-1, 0, 1]) {
    for (const g of [-1, 1]) {
      const x = j.x - e.dy * hw * f + e.dx * 0.8 * g;
      const y = j.y + e.dx * hw * f + e.dy * 0.8 * g;
      const kind = q.kindAt(x, y);
      if (kind && kind !== 'median') return null;
    }
  }
  return { x: j.x, y: j.y, hw, hd: 0.65, rotation: Math.atan2(e.dx, -e.dy), y0: 0, y1: j.z - DECK_THICKNESS + 0.05 };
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

/**
 * How far the neighbourhood reaches from its middle: its own size, or further where the player's streets
 * lead out of it (nothing stops anyone from drawing a road out into the open).
 */
export function siteReach(site: Pick<Site, 'roads' | 'size'> & { streets?: StreetNetwork }): number {
  const b = roadQuery(site).geom.bounds;
  return Math.max(site.size ?? 150, b ? Math.ceil(Math.max(-b.minX, -b.minY, b.maxX, b.maxY)) : 0);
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
