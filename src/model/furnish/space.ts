/**
 * The free space of a room, for the automatic furnisher: the faces of its walls with their doors and
 * windows, what already stands in it, and quick checks – does a piece fit here, can one still walk from
 * every door to every door. Pure plan geometry (metres; an item turned by θ has its front along
 * (−sin θ, cos θ)).
 */
import { getFurniture, itemSize } from '../../catalog';
import type { FurnitureDef } from '../../catalog/types';
import { getOpeningDef } from '../../catalog/openings';
import { getGraph, type LevelGraph, type Room } from '../graph';
import { dot, pointInPolygon, sub } from '../geom';
import { liftsArriving, liftRect } from '../liftPlan';
import type { FurnitureItem, Level, Vec2 } from '../types';

/** An oriented rectangle: centre, half sizes, unit axis along its width. */
export interface Rect {
  x: number;
  y: number;
  hw: number;
  hd: number;
  /** direction of the width */
  ux: number;
  uy: number;
}

export function rect(x: number, y: number, w: number, d: number, rotation: number): Rect {
  return { x, y, hw: w / 2, hd: d / 2, ux: Math.cos(rotation), uy: Math.sin(rotation) };
}

/** Do two rectangles overlap by more than `eps`? (separating axes) */
export function overlap(a: Rect, b: Rect, eps = 0.01): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const c = Math.abs(a.ux * b.ux + a.uy * b.uy);
  const s = Math.abs(a.ux * b.uy - a.uy * b.ux);
  if (Math.abs(dx * a.ux + dy * a.uy) >= a.hw + b.hw * c + b.hd * s - eps) return false;
  if (Math.abs(-dx * a.uy + dy * a.ux) >= a.hd + b.hw * s + b.hd * c - eps) return false;
  if (Math.abs(dx * b.ux + dy * b.uy) >= b.hw + a.hw * c + a.hd * s - eps) return false;
  if (Math.abs(-dx * b.uy + dy * b.ux) >= b.hd + a.hw * s + a.hd * c - eps) return false;
  return true;
}

/** An opening in a wall face: from `t0` to `t1` along the segment. */
export interface Gap {
  t0: number;
  t1: number;
  kind: 'door' | 'window';
  sill: number;
  top: number;
  /** a door that leads outdoors */
  outside: boolean;
}

/** One straight stretch of wall as seen from inside the room. */
export interface Seg {
  a: Vec2;
  b: Vec2;
  dir: Vec2;
  /** into the room */
  m: Vec2;
  len: number;
  gaps: Gap[];
  /** the wall is an outer wall */
  outer: boolean;
}

export interface DoorSpot {
  /** a step inside the door */
  p: Vec2;
  outside: boolean;
}

/** Where stands what: solids block, `keep` areas must stay free (door swings, steps of a staircase). */
export interface RoomSpace {
  graph: LevelGraph;
  room: Room;
  segs: Seg[];
  doors: DoorSpot[];
  keep: Rect[];
  /** things that stay where they are */
  solids: Rect[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
  center: Vec2;
  /** direction of the longest wall */
  axis: number;
  height: number;
}

/** Depth of the area a door needs free inside the room. */
function doorDepth(style: string, width: number): number {
  if (style === 'opening-passage') return 0.8;
  if (style === 'door-sliding-glass') return 0.7;
  return Math.min(1.05, Math.max(0.85, style === 'door-double' || style === 'door-french' ? width / 2 : width));
}

/** Items of the level that stand in this room (by their centre). */
export function itemsInRoom(level: Level, room: Room): FurnitureItem[] {
  return level.furniture.filter((f) => pointInPolygon(f, room.polygon) && !room.holes.some((h) => pointInPolygon(f, h)));
}

/** Structure stays whatever happens to the furniture: stairs, lifts, vehicles, pets. */
export function isFixture(def: FurnitureDef | undefined): boolean {
  return !def || !!def.stair || !!def.lift || !!def.vehicle || !!def.pet || !!def.actions?.some((a) => a.kind === 'pet');
}

/** The footprint a piece blocks for walking, or null when one walks over / under it. */
export function solidRect(f: Pick<FurnitureItem, 'catalogId' | 'x' | 'y' | 'rotation' | 'elevation' | 'size'>): Rect | null {
  const def = getFurniture(f.catalogId);
  if (!def || def.walkable || def.mount === 'ceiling' || def.pet) return null;
  const s = itemSize(def, f);
  if (def.mount === 'wall' && (f.elevation > 1.2 || s.d < 0.2)) return null;
  if (f.elevation > 1.9 || s.h < 0.05) return null;
  return rect(f.x, f.y, s.w, s.d, f.rotation);
}

export function roomSpace(levels: readonly Level[], levelIndex: number, room: Room, kept: readonly FurnitureItem[]): RoomSpace {
  const level = levels[levelIndex];
  const graph = getGraph(level.walls);
  const segs: Seg[] = [];
  const doors: DoorSpot[] = [];
  const keep: Rect[] = [];
  const wallOf = new Map(level.walls.map((w) => [w.id, w]));
  for (const { edge, side } of room.sides) {
    const e = graph.edges[edge];
    const a = side === 'pos' ? e.aPos : e.aNeg;
    const b = side === 'pos' ? e.bPos : e.bNeg;
    const len = dot(sub(b, a), e.dir);
    if (len < 0.02) continue;
    const s = side === 'pos' ? 1 : -1;
    const m = { x: e.n.x * s, y: e.n.y * s };
    const other = side === 'pos' ? e.negRoom : e.posRoom;
    const seg: Seg = { a, b, dir: e.dir, m, len, gaps: [], outer: other < 0 };
    const w = wallOf.get(e.wallId);
    for (const o of w ? level.openings : []) {
      if (o.wallId !== e.wallId || o.offset < e.u0 - 0.01 || o.offset > e.u1 + 0.01) continue;
      const L = Math.hypot(w!.b.x - w!.a.x, w!.b.y - w!.a.y) || 1;
      const c = { x: w!.a.x + ((w!.b.x - w!.a.x) * o.offset) / L, y: w!.a.y + ((w!.b.y - w!.a.y) * o.offset) / L };
      const t = dot(sub(c, a), e.dir);
      const passable = getOpeningDef(o.style)?.passable ?? o.type === 'door';
      seg.gaps.push({ t0: t - o.width / 2, t1: t + o.width / 2, kind: passable ? 'door' : 'window', sill: o.sill, top: o.sill + o.height, outside: other < 0 });
      if (passable) {
        const depth = doorDepth(o.style, o.width);
        const at = (k: number): Vec2 => ({ x: a.x + e.dir.x * t + m.x * k, y: a.y + e.dir.y * t + m.y * k });
        const c0 = at(depth / 2);
        keep.push({ x: c0.x, y: c0.y, hw: o.width / 2 + 0.05, hd: depth / 2, ux: e.dir.x, uy: e.dir.y });
        doors.push({ p: at(0.42), outside: other < 0 });
      }
    }
    segs.push(seg);
  }
  const merged = mergeSegs(segs);

  const solids: Rect[] = [];
  for (const f of kept) {
    const r = solidRect(f);
    if (r) solids.push(r);
    const def = getFurniture(f.catalogId);
    if (def?.stair) {
      // room to step on (and, on the straight flight, nothing at the far end needs to stay free down here)
      const front = { x: f.x + Math.sin(f.rotation) * (def.size.d / 2 + 0.45), y: f.y - Math.cos(f.rotation) * (def.size.d / 2 + 0.45) };
      keep.push(rect(front.x, front.y, def.size.w, 0.9, f.rotation));
      doors.push({ p: front, outside: false });
    } else if (def?.lift) {
      const front = { x: f.x - Math.sin(f.rotation) * (def.size.d / 2 + 0.5), y: f.y + Math.cos(f.rotation) * (def.size.d / 2 + 0.5) };
      keep.push(rect(front.x, front.y, def.size.w, 1, f.rotation));
      doors.push({ p: front, outside: false });
    }
  }
  // the holes in the floor: stairs that arrive from below, and the lifts passing through
  for (const f of levelIndex > 0 ? levels[levelIndex - 1].furniture : []) {
    const def = getFurniture(f.catalogId);
    if (!def?.stair || !pointInPolygon(f, room.polygon)) continue;
    solids.push(rect(f.x, f.y, def.size.w + 0.1, def.size.d + 0.1, f.rotation));
    // where one steps off: the far end of a straight flight, the upper half of the entry side of a U
    const straight = def.stair.type === 'straight';
    const lx = straight ? 0 : def.size.w / 4;
    const lz = straight ? def.size.d / 2 + 0.5 : -def.size.d / 2 - 0.5;
    const c = Math.cos(f.rotation);
    const s = Math.sin(f.rotation);
    const p = { x: f.x + lx * c - lz * s, y: f.y + lx * s + lz * c };
    keep.push(rect(p.x, p.y, straight ? def.size.w : def.size.w / 2, 0.95, f.rotation));
    doors.push({ p, outside: false });
  }
  for (const l of liftsArriving(levels, levelIndex)) {
    const r = liftRect(l.item, l.def);
    if (!pointInPolygon(r, room.polygon)) continue;
    solids.push({ x: r.x, y: r.y, hw: r.hw, hd: r.hd, ux: Math.cos(r.rotation), uy: Math.sin(r.rotation) });
    const front = { x: r.x - Math.sin(r.rotation) * (r.hd + 0.5), y: r.y + Math.cos(r.rotation) * (r.hd + 0.5) };
    keep.push(rect(front.x, front.y, r.hw * 2, 1, r.rotation));
    doors.push({ p: front, outside: false });
  }

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of merged) {
    for (const p of [s.a, s.b]) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  const longest = merged.reduce((l, s) => (s.len > l.len ? s : l), merged[0]);
  return {
    graph,
    room,
    segs: merged,
    doors,
    keep,
    solids,
    bounds: { x0, y0, x1, y1 },
    center: room.labelPoint,
    axis: longest ? Math.atan2(longest.dir.y, longest.dir.x) : 0,
    height: level.height,
  };
}

/** Join the stretches of one straight wall that T-junctions of other walls (on their far side) had split. */
function mergeSegs(segs: Seg[]): Seg[] {
  const out = segs.slice();
  let again = true;
  while (again) {
    again = false;
    for (let i = 0; i < out.length && !again; i++) {
      for (let j = 0; j < out.length && !again; j++) {
        const p = out[i];
        const q = out[j];
        if (i === j || dot(p.dir, q.dir) < 0.9999 || dot(p.m, q.m) < 0.9999) continue;
        if (Math.hypot(p.b.x - q.a.x, p.b.y - q.a.y) > 0.02) continue;
        const gaps = [...p.gaps, ...q.gaps.map((g) => ({ ...g, t0: g.t0 + p.len, t1: g.t1 + p.len }))];
        out[i] = { ...p, b: q.b, len: p.len + q.len, gaps, outer: p.outer && q.outer };
        out.splice(j, 1);
        again = true;
      }
    }
  }
  return out;
}

/** Is the rectangle inside the room, clear of its wall faces? */
export function insideRoom(sp: RoomSpace, r: Rect, eps = 0.012): boolean {
  if (!pointInPolygon(r, sp.room.polygon) || sp.room.holes.some((h) => pointInPolygon(r, h))) return false;
  for (const s of sp.segs) {
    // the face crosses the rectangle?
    const ax = (s.a.x - r.x) * r.ux + (s.a.y - r.y) * r.uy;
    const ay = -(s.a.x - r.x) * r.uy + (s.a.y - r.y) * r.ux;
    const bx = (s.b.x - r.x) * r.ux + (s.b.y - r.y) * r.uy;
    const by = -(s.b.x - r.x) * r.uy + (s.b.y - r.y) * r.ux;
    if (segmentInBox(ax, ay, bx, by, r.hw - eps, r.hd - eps)) return false;
  }
  return true;
}

/** Does the segment pass through the box [-hw, hw] × [-hd, hd]? */
function segmentInBox(ax: number, ay: number, bx: number, by: number, hw: number, hd: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, d, h] of [
    [ax, dx, hw],
    [ay, dy, hd],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) >= h) return false;
      continue;
    }
    let a = (-h - p) / d;
    let b = (h - p) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 >= t1) return false;
  }
  return true;
}

/** How far the room reaches from `p` along `dir` before the next wall face. */
export function reach(sp: RoomSpace, p: Vec2, dir: Vec2): number {
  let best = Infinity;
  for (const s of sp.segs) {
    const den = dir.x * s.dir.y - dir.y * s.dir.x;
    if (Math.abs(den) < 1e-9) continue;
    const qx = s.a.x - p.x;
    const qy = s.a.y - p.y;
    const t = (qx * s.dir.y - qy * s.dir.x) / den;
    const u = (qx * dir.y - qy * dir.x) / den;
    if (t > 0.01 && u >= -1e-6 && u <= s.len + 1e-6) best = Math.min(best, t);
  }
  return best;
}

const CELL = 0.12;
/** half the width a person needs to pass */
const BODY = 0.27;

/** Which parts of a room one can walk to: a grid flooded from the first door. */
export class WalkGrid {
  private readonly nx: number;
  private readonly ny: number;
  private readonly base: Uint8Array;
  private readonly cells: Uint8Array;
  private readonly queue: Int32Array;

  constructor(private readonly sp: RoomSpace) {
    const b = sp.bounds;
    this.nx = Math.max(1, Math.ceil((b.x1 - b.x0) / CELL));
    this.ny = Math.max(1, Math.ceil((b.y1 - b.y0) / CELL));
    this.base = new Uint8Array(this.nx * this.ny);
    this.cells = new Uint8Array(this.nx * this.ny);
    this.queue = new Int32Array(this.nx * this.ny);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const p = { x: b.x0 + (i + 0.5) * CELL, y: b.y0 + (j + 0.5) * CELL };
        let free = pointInPolygon(p, sp.room.polygon) && !sp.room.holes.some((h) => pointInPolygon(p, h));
        for (const s of free ? sp.segs : []) {
          const dx = p.x - s.a.x;
          const dy = p.y - s.a.y;
          const t = Math.max(0, Math.min(s.len, dx * s.dir.x + dy * s.dir.y));
          if (Math.hypot(dx - s.dir.x * t, dy - s.dir.y * t) < BODY - 0.05) {
            free = false;
            break;
          }
        }
        this.base[j * this.nx + i] = free ? 1 : 0;
      }
    }
  }

  private index(p: Vec2): number {
    const b = this.sp.bounds;
    const i = Math.max(0, Math.min(this.nx - 1, Math.floor((p.x - b.x0) / CELL)));
    const j = Math.max(0, Math.min(this.ny - 1, Math.floor((p.y - b.y0) / CELL)));
    return j * this.nx + i;
  }

  /** Can one get from the first door to all the others and to every `target`, round these solids? */
  connected(solids: readonly Rect[], targets: readonly Vec2[] = []): boolean {
    const { nx, ny, cells, queue } = this;
    const b = this.sp.bounds;
    cells.set(this.base);
    for (const r of solids) {
      const ex = r.hw * Math.abs(r.ux) + r.hd * Math.abs(r.uy) + BODY;
      const ey = r.hw * Math.abs(r.uy) + r.hd * Math.abs(r.ux) + BODY;
      const i0 = Math.max(0, Math.floor((r.x - ex - b.x0) / CELL));
      const i1 = Math.min(nx - 1, Math.ceil((r.x + ex - b.x0) / CELL));
      const j0 = Math.max(0, Math.floor((r.y - ey - b.y0) / CELL));
      const j1 = Math.min(ny - 1, Math.ceil((r.y + ey - b.y0) / CELL));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = b.x0 + (i + 0.5) * CELL - r.x;
          const dy = b.y0 + (j + 0.5) * CELL - r.y;
          const lx = Math.max(0, Math.abs(dx * r.ux + dy * r.uy) - r.hw);
          const ly = Math.max(0, Math.abs(-dx * r.uy + dy * r.ux) - r.hd);
          if (lx * lx + ly * ly < BODY * BODY) cells[j * nx + i] = 0;
        }
      }
    }
    const doors = this.sp.doors;
    if (!doors.length) return true;
    const start = this.nearFree(this.index(doors[0].p));
    if (start < 0) return false;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    cells[start] = 2;
    while (head < tail) {
      const k = queue[head++];
      const i = k % nx;
      const j = (k - i) / nx;
      if (i > 0 && cells[k - 1] === 1) cells[(queue[tail++] = k - 1)] = 2;
      if (i < nx - 1 && cells[k + 1] === 1) cells[(queue[tail++] = k + 1)] = 2;
      if (j > 0 && cells[k - nx] === 1) cells[(queue[tail++] = k - nx)] = 2;
      if (j < ny - 1 && cells[k + nx] === 1) cells[(queue[tail++] = k + nx)] = 2;
    }
    for (let d = 1; d < doors.length; d++) if (!this.reached(this.index(doors[d].p))) return false;
    for (const t of targets) if (!this.reached(this.index(t))) return false;
    return true;
  }

  /** the cell itself or one right next to it, still free */
  private nearFree(k: number): number {
    const { nx, ny, cells } = this;
    if (cells[k]) return k;
    const i = k % nx;
    const j = (k - i) / nx;
    for (let r = 1; r <= 3; r++) {
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          const a = i + di;
          const c = j + dj;
          if (a >= 0 && c >= 0 && a < nx && c < ny && cells[c * nx + a]) return c * nx + a;
        }
      }
    }
    return -1;
  }

  private reached(k: number): boolean {
    const { nx, ny, cells } = this;
    const i = k % nx;
    const j = (k - i) / nx;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const a = i + di;
        const c = j + dj;
        if (a >= 0 && c >= 0 && a < nx && c < ny && cells[c * nx + a] === 2) return true;
      }
    }
    return false;
  }
}
