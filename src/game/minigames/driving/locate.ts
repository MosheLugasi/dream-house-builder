import { cellGround } from '../../../model/roads/cells';
import { laneAt, projectLane, type EdgeGeom, type JunctionGeom, type Lane } from '../../../model/roads/geometry';
import type { RoadQuery } from '../../../model/roads/query';
import { approaches, SPEED_LIMIT, type Approach } from '../../../model/roads/rules';
import { ASPHALT_Y, SIDEWALK_H } from '../../../model/roads/types';
import { ROAD_CELL } from '../../../model/types';

/**
 * Where a driver is on the roads, in a driver's terms: on the asphalt or the pavement, on which street, how far
 * along it, on the right side or against the traffic, and what waits at its end. Reads the same geometry the
 * streets are drawn from (grid cells and the street network alike). Pure; answers go into a reused `Place`, so
 * asking ten times a second costs nothing worth measuring.
 */

export type Surface = 'asphalt' | 'sidewalk' | 'median' | 'island';

export interface Place {
  /** what the point is on; null = no road here */
  surface: Surface | null;
  /** the street (null in junctions and off the roads) */
  edge: EdgeGeom | null;
  /** lateral place, meters right of the centre line (a → b), and the driver's direction along it (0 = across) */
  off: number;
  dir: -1 | 0 | 1;
  /** which way the street runs here, the driver's way (unit vector; only with an `edge`) */
  hx: number;
  hy: number;
  /** meters along the street since its start / to its end, the way the driver goes */
  since: number;
  left: number;
  junction: JunctionGeom | null;
  /** 0 = on the right side; 1 = over the centre line of a two-way street; 2 = against the traffic of a one-way street or a carriageway */
  against: 0 | 1 | 2;
  /** permitted speed, km/h (0 = not on a street) */
  limit: number;
}

/** the "no entry" where a one-way street comes out, in the set of `sight.ts#unseenSigns` */
export const NO_ENTRY = 'no-entry|';
export const noEntryId = (edge: string, end: 'a' | 'b'): string => `${NO_ENTRY}${edge}|${end}`;

export const newPlace = (): Place => ({ surface: null, edge: null, off: 0, dir: 0, hx: 0, hy: 1, since: 0, left: 0, junction: null, against: 0, limit: 0 });

type Entry = { e: EdgeGeom; k: number; j: null } | { e: null; k: number; j: JunctionGeom };

const BUCKET = 16;
const bucketKey = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
/** a road this far above / below the wheels is another level (a bridge) */
const LEVEL = 1.3;
/** this close to the middle of a lane is in it */
const ON_LANE = 1;
/** the sharpest corner anybody is asked to drive, and how far round a sharper one a car needs, m */
const MIN_RADIUS = 2.6;
const KINK_ROOM = 9;

/** Where a lane has a corner no car can drive round (a street the player bent back on itself). */
export function kinkOf(l: Lane): { x: number; y: number; z: number } | null {
  const a = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  const b = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  for (let s = 0; s < l.len; s += 1) {
    const s0 = Math.max(0, s - 1.5);
    const s1 = Math.min(l.len, s + 1.5);
    laneAt(l, s0, a);
    laneAt(l, s1, b);
    if (s1 - s0 > 2 && Math.acos(Math.max(-1, Math.min(1, a.hx * b.hx + a.hy * b.hy))) > (s1 - s0) / MIN_RADIUS) return { x: b.x, y: b.y, z: b.z };
  }
  return null;
}

/** over the centre line by this much counts as the other side */
const CENTRE = 0.2;

/**
 * Inside a junction's outline, by winding number: outlines of tight junctions cross themselves in the middle,
 * and what is wound round twice is still road.
 */
function inside(poly: ReadonlyArray<{ x: number; y: number }>, x: number, y: number): boolean {
  let w = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    const side = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
    if (a.y <= y) {
      if (b.y > y && side > 0) w++;
    } else if (b.y <= y && side < 0) w--;
  }
  return w !== 0;
}

export class RoadLocator {
  readonly approaches: Map<string, Approach>;
  private buckets = new Map<number, Entry[]>();
  private cells = new Map<number, JunctionGeom>();
  /** the ways through each junction */
  private ways: Array<{ j: JunctionGeom; lanes: Lane[]; reach: number }> = [];
  private ends = new Map<EdgeGeom, [Approach | null, Approach | null]>();
  /** every lane with its box and its kink (made for the first question about them) */
  private lanes: Array<{ l: Lane; kink: ReturnType<typeof kinkOf>; x0: number; y0: number; x1: number; y1: number }> | null = null;
  // the last projection (no allocation per question)
  private s = 0;
  private off = 0;
  private past = 0;
  private z = 0;
  private tx = 0;
  private ty = 0;

  constructor(readonly q: RoadQuery) {
    const g = q.geom;
    this.approaches = approaches(g);
    for (const e of g.edges) {
      this.ends.set(e, [this.beyond(e, 'a'), this.beyond(e, 'b')]);
      const w = Math.max(e.spec.left, e.spec.right) + e.spec.sidewalk + 0.5;
      for (let k = 0; k < e.body.length - 1; k++) {
        const a = e.body[k];
        const b = e.body[k + 1];
        this.add({ e, k, j: null }, Math.min(a.x, b.x) - w, Math.min(a.y, b.y) - w, Math.max(a.x, b.x) + w, Math.max(a.y, b.y) + w);
      }
    }
    const through = new Map<string, Lane[]>();
    for (const l of g.lanes) {
      if (l.kind === 'road' || !l.node) continue;
      const list = through.get(l.node);
      if (list) list.push(l);
      else through.set(l.node, [l]);
    }
    for (const j of g.junctions) {
      const lanes = through.get(j.id);
      if (lanes) {
        // (streets that meet at a sliver of an angle make long junctions)
        let reach = 0;
        for (const l of lanes) for (let i = 0; i < l.pts.length; i += 3) reach = Math.max(reach, Math.abs(l.pts[i] - j.x), Math.abs(l.pts[i + 1] - j.y));
        this.ways.push({ j, lanes, reach: reach + 2 });
      }
      if (j.cell) this.cells.set(bucketKey(j.cell[0], j.cell[1]), j);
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
      this.add({ e: null, k: 0, j }, x0, y0, x1, y1);
    }
  }

  /**
   * What the driver meets at this end of a street. Where it runs into the grid right at a junction square, the
   * piece between them has no length: the sign of the square is the one at the end of the street.
   */
  private beyond(e: EdgeGeom, end: 'a' | 'b'): Approach | null {
    const a = this.approaches.get(`${e.id}|${end}`) ?? null;
    if (a?.kind !== 'free' || a.junction.ends.length !== 2) return a;
    const o = a.junction.ends.find((x) => x.edge !== e);
    if (!o) return a;
    const b = o.edge.body;
    if (o.edge.len > 15 || (b.length > 1 && b[b.length - 1].s - b[0].s > 1)) return a;
    return this.approaches.get(`${o.edge.id}|${o.end === 'a' ? 'b' : 'a'}`) ?? a;
  }

  private add(it: Entry, x0: number, y0: number, x1: number, y1: number): void {
    for (let i = Math.floor(x0 / BUCKET); i <= Math.floor(x1 / BUCKET); i++) {
      for (let j = Math.floor(y0 / BUCKET); j <= Math.floor(y1 / BUCKET); j++) {
        const key = bucketKey(i, j);
        const list = this.buckets.get(key);
        if (list) list.push(it);
        else this.buckets.set(key, [it]);
      }
    }
  }

  /** what a driver on this street, going this way, meets at its end */
  approach(e: EdgeGeom, dir: -1 | 0 | 1): Approach | null {
    if (!dir) return null;
    return this.ends.get(e)?.[dir > 0 ? 1 : 0] ?? null;
  }

  /** project a point on one piece of a street's body: false = not beside it */
  private project(e: EdgeGeom, k: number, x: number, y: number): boolean {
    const p = e.body[k];
    const q = e.body[k + 1];
    const ux = q.x - p.x;
    const uy = q.y - p.y;
    const l2 = ux * ux + uy * uy;
    if (l2 < 1e-9) return false;
    const raw = ((x - p.x) * ux + (y - p.y) * uy) / l2;
    // (past a piece's end: its neighbour has the point, except at the ends of the street)
    if (raw < 0 && (k === 0 || raw < -0.4)) return false;
    if (raw > 1 && (k === e.body.length - 2 || raw > 1.4)) return false;
    const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    this.past = Math.abs(raw - t) * Math.sqrt(l2);
    const cx = p.x + ux * t;
    const cy = p.y + uy * t;
    let tx = p.tx + (q.tx - p.tx) * t;
    let ty = p.ty + (q.ty - p.ty) * t;
    const l = Math.hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    this.s = p.s + (q.s - p.s) * t;
    this.off = (x - cx) * -ty + (y - cy) * tx;
    this.z = p.z + (q.z - p.z) * t;
    this.tx = tx;
    this.ty = ty;
    return true;
  }

  /** What is under a point at about height `h` (asphalt wins where streets overlap). */
  surfaceAt(x: number, y: number, h: number): Surface | null {
    let best: Surface | null = null;
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    if (list) {
      for (const it of list) {
        const s = this.surfaceOf(it, x, y, h);
        if (s === 'asphalt') return s;
        if (s && best !== 'island') best = s;
      }
    }
    if (best === 'island') return best;
    if (h < LEVEL && this.q.cells.size) {
      const g = cellGround(this.q.cells, this.q.geom.portalArms, x, y);
      if (g >= SIDEWALK_H - 1e-3) best ??= 'sidewalk';
      else if (g > 0) return 'asphalt';
    }
    return best;
  }

  /** the way the traffic itself takes through a junction runs here (over a clipped corner of a tight one) */
  private onWay(x: number, y: number, h: number): boolean {
    for (const w of this.ways) {
      if (Math.abs(w.j.x - x) > w.reach || Math.abs(w.j.y - y) > w.reach || Math.abs(w.j.z - h) > LEVEL) continue;
      for (const l of w.lanes) if (projectLane(l, x, y).d < 2) return true;
    }
    return false;
  }

  /**
   * In a lane and going its way: whoever drives where the traffic itself drives does nothing wrong, whatever else
   * the player has laid across the place (streets that overlap, a roundabout over an old road). Round a kink nobody
   * can stay in the lane.
   */
  onLane(x: number, y: number, h: number, dx: number, dy: number): boolean {
    this.lanes ??= this.q.geom.lanes.map((l) => {
      const b = { l, kink: kinkOf(l), x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      const w = b.kink ? KINK_ROOM : ON_LANE;
      for (let i = 0; i < l.pts.length; i += 3) {
        b.x0 = Math.min(b.x0, l.pts[i] - w);
        b.x1 = Math.max(b.x1, l.pts[i] + w);
        b.y0 = Math.min(b.y0, l.pts[i + 1] - w);
        b.y1 = Math.max(b.y1, l.pts[i + 1] + w);
      }
      return b;
    });
    for (const b of this.lanes) {
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
      const near = projectLane(b.l, x, y);
      if (near.d > (b.kink ? KINK_ROOM : ON_LANE)) continue;
      if (b.kink && Math.hypot(x - b.kink.x, y - b.kink.y) < KINK_ROOM && Math.abs(b.kink.z + ASPHALT_Y - h) < LEVEL) return true;
      if (near.d > ON_LANE) continue;
      const p = laneAt(b.l, near.s);
      if (p.hx * dx + p.hy * dy > 0.7 && Math.abs(p.z + ASPHALT_Y - h) < LEVEL) return true;
    }
    return false;
  }

  private surfaceOf(it: Entry, x: number, y: number, h: number): Surface | null {
    if (it.e) {
      const sp = it.e.spec;
      // (grid streets are answered by the cells)
      if (it.e.cell || !this.project(it.e, it.k, x, y) || Math.abs(this.z + ASPHALT_Y - h) > LEVEL) return null;
      const off = this.off;
      if (off < -sp.left - sp.sidewalk || off > sp.right + sp.sidewalk) return null;
      if (sp.median && Math.abs(off) <= sp.median.half) return 'median';
      return off >= -sp.left && off <= sp.right ? 'asphalt' : 'sidewalk';
    }
    const j = it.j;
    if (Math.abs(j.z + ASPHALT_Y - h) > LEVEL) return null;
    if (j.ring && Math.hypot(x - j.x, y - j.y) < j.ring.island) return 'island';
    if (inside(j.asphalt, x, y)) return 'asphalt';
    return inside(j.outer, x, y) ? 'sidewalk' : null;
  }

  /**
   * Where a driver at (x, y), height `h`, going in the direction (dx, dy) is. Where streets overlap (a ramp on
   * the highway it leaves) the reading that puts the driver in the right counts.
   */
  at(x: number, y: number, h: number, dx: number, dy: number, out: Place): Place {
    out.edge = null;
    out.junction = null;
    out.off = out.since = out.left = out.limit = 0;
    out.dir = out.against = 0;
    out.surface = this.surfaceAt(x, y, h);
    if (out.surface !== 'asphalt' && this.onWay(x, y, h)) out.surface = 'asphalt';
    const list = this.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
    let rank = -Infinity;
    if (list) {
      for (const it of list) {
        if (!it.e) {
          const j = it.j;
          if (Math.abs(j.z + ASPHALT_Y - h) < LEVEL && (j.ring ? Math.hypot(x - j.x, y - j.y) < j.ring.outer : inside(j.outer, x, y))) out.junction = j;
          continue;
        }
        const e = it.e;
        const sp = e.spec;
        if (!this.project(e, it.k, x, y) || Math.abs(this.z + ASPHALT_Y - h) > LEVEL) continue;
        const off = this.off;
        if (off < -sp.left - sp.sidewalk || off > sp.right + sp.sidewalk) continue;
        const dot = dx * this.tx + dy * this.ty;
        const dir = dot > 0.5 ? 1 : dot < -0.5 ? -1 : 0;
        const against = !dir ? 0 : sp.oneWay ? (dir < 0 ? 2 : 0) : off * dir >= -(sp.median ? 0 : CENTRE) ? 0 : sp.median ? 2 : 1;
        // the best reading: on its asphalt, on the right side, along it, near its middle (and beside the piece, not past its end)
        const over = Math.max(0, -sp.left - off, off - sp.right);
        const r = -against * 100 - over * 10 - this.past * 20 + Math.abs(dot) * 8 - Math.abs(off) * 0.1;
        if (r <= rank) {
          // (the faster street's limit where two lawful readings overlap)
          if (against === 0 && over === 0 && out.edge && out.against === 0) out.limit = Math.max(out.limit, SPEED_LIMIT[e.kind]);
          continue;
        }
        rank = r;
        const b = e.body;
        const s0 = b[0].s;
        const s1 = b[b.length - 1].s;
        const limit = SPEED_LIMIT[e.kind];
        out.limit = against === 0 && over === 0 && out.edge && out.against === 0 ? Math.max(out.limit, limit) : limit;
        out.edge = e;
        out.off = off;
        out.dir = dir;
        out.hx = dir < 0 ? -this.tx : this.tx;
        out.hy = dir < 0 ? -this.ty : this.ty;
        out.against = against;
        out.since = dir < 0 ? s1 - this.s : this.s - s0;
        out.left = dir < 0 ? this.s - s0 : s1 - this.s;
      }
    }
    if (!out.edge && !out.junction && h < LEVEL) out.junction = this.cells.get(bucketKey(Math.floor(x / ROAD_CELL), Math.floor(y / ROAD_CELL))) ?? null;
    return out;
  }
}

const cache = new WeakMap<RoadQuery, RoadLocator>();

/** The locator of a road query (made once per road layout). */
export function roadLocator(q: RoadQuery): RoadLocator {
  let l = cache.get(q);
  if (!l) cache.set(q, (l = new RoadLocator(q)));
  return l;
}
