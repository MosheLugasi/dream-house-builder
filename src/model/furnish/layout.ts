/**
 * The furnisher's drawing board: puts groups of pieces (a bed with its night stands, a table with its
 * chairs) where they fit best in a `RoomSpace` and still leaves room to walk. Every placement is a
 * search over poses with a score; a little noise in the score is what makes two attempts differ.
 */
import { clampSize, getFurniture } from '../../catalog';
import type { FurnitureDef, ItemSize } from '../../catalog/types';
import { dot, sub } from '../geom';
import { newId, type FurnitureItem, type Vec2 } from '../types';
import { insideRoom, overlap, reach, rect, solidRect, WalkGrid, type Rect, type RoomSpace, type Seg } from './space';
import { pool, type FurnishStyle, type Pick, type Role } from './styles';

/** gap between a piece and the wall behind it */
export const WALL_GAP = 0.008;

/** One piece of a group, in the group's frame: x along the wall, z into the room (0 = the wall's face). */
export interface Piece {
  def: FurnitureDef;
  colors?: Record<string, string>;
  size?: ItemSize;
  x: number;
  z: number;
  /** turned relative to the group (0 = back to the wall) */
  rot?: number;
  elevation?: number;
  /** left out when it does not fit, instead of giving up the whole group */
  optional?: boolean;
  /** stands in the open corner of an L-shaped piece of its group: not checked against it */
  tucked?: boolean;
}

export interface Group {
  pieces: Piece[];
  /** areas that must stay clear of solid pieces: [x, z, w, d] in the group's frame */
  zones?: Array<[number, number, number, number]>;
  /** places one must be able to walk to */
  targets?: Array<[number, number]>;
}

/** Where a group's frame sits in the plan. */
export interface Pose {
  p: Vec2;
  rot: number;
  /** the wall it backs onto, and where along it (wall poses) */
  seg?: Seg;
  t?: number;
}

export interface Placed {
  pose: Pose;
  score: number;
  items: FurnitureItem[];
}

export const pieceSize = (p: Pick2): ItemSize => p.size ?? p.def.size;
type Pick2 = { def: FurnitureDef; size?: ItemSize };

/** A small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const front = (rot: number): Vec2 => ({ x: -Math.sin(rot), y: Math.cos(rot) });

export class Layout {
  readonly items: FurnitureItem[] = [];
  /** solid pieces (what stood there before included) */
  readonly solids: Rect[];
  /** clearances the pieces placed so far need */
  readonly zones: Rect[] = [];
  readonly targets: Vec2[] = [];
  total = 0;
  private readonly grid: WalkGrid;

  constructor(
    readonly sp: RoomSpace,
    readonly style: FurnishStyle,
    readonly rnd: () => number,
    grid: WalkGrid,
    /** how far the choice may stray from the best score */
    private readonly noise = 0.35,
  ) {
    this.solids = sp.solids.slice();
    this.grid = grid;
  }

  /** The style's candidates for a role, in a random order that favours the first ones. */
  picks(role: Role): Array<{ def: FurnitureDef; colors?: Record<string, string> }> {
    const list = pool(this.style, role);
    return list
      .map((p: Pick, i) => ({ p, k: i * 0.45 + this.rnd() * 1.4 }))
      .sort((a, b) => a.k - b.k)
      .flatMap(({ p }) => {
        const [id, colors] = typeof p === 'string' ? [p, undefined] : p;
        const def = getFurniture(id);
        return def ? [{ def, ...(colors ? { colors } : {}) }] : [];
      });
  }

  pick(role: Role): { def: FurnitureDef; colors?: Record<string, string> } {
    return this.picks(role)[0];
  }

  /** The candidates that do not look oversized in this room (a palm in a box room). */
  picksFor(role: Role, share = 0.055): Array<{ def: FurnitureDef; colors?: Record<string, string> }> {
    const list = this.picks(role);
    const fit = list.filter((p) => p.def.size.w * p.def.size.d <= this.sp.room.area * share);
    return fit.length ? fit : list.slice().sort((a, b) => a.def.size.w * a.def.size.d - b.def.size.w * b.def.size.d);
  }

  at(pose: Pose, x: number, z: number): Vec2 {
    const c = Math.cos(pose.rot);
    const s = Math.sin(pose.rot);
    return { x: pose.p.x + x * c - z * s, y: pose.p.y + x * s + z * c };
  }

  /** Poses with the back to every wall, `half` metres (each side) clear of the wall's ends. */
  *wallPoses(left: number, right: number, step = 0.12): Generator<Pose> {
    for (const seg of this.sp.segs) {
      const rot = Math.atan2(-seg.m.x, seg.m.y);
      // the group's x axis runs along or against the segment
      const along = Math.cos(rot) * seg.dir.x + Math.sin(rot) * seg.dir.y > 0;
      const lo = (along ? left : right) + 0.012;
      const hi = seg.len - (along ? right : left) - 0.012;
      if (hi < lo - 0.004) continue;
      const n = Math.max(1, Math.round((hi - lo) / step));
      const ts = new Set<number>();
      for (let i = 0; i <= n; i++) ts.add(lo + ((hi - lo) * i) / n);
      ts.add((lo + hi) / 2);
      for (const g of seg.gaps) {
        const c = (g.t0 + g.t1) / 2;
        if (c > lo && c < hi) ts.add(c);
        // right beside a door or window
        for (const e of [g.t0 - 0.06 - (along ? right : left), g.t1 + 0.06 + (along ? left : right)]) if (e > lo && e < hi) ts.add(e);
      }
      for (const t of ts) yield { p: { x: seg.a.x + seg.dir.x * t, y: seg.a.y + seg.dir.y * t }, rot, seg, t };
    }
  }

  /** Poses out in the room, along and across its main axis. */
  *freePoses(step = 0.25, axes: number[] = [0, Math.PI / 2]): Generator<Pose> {
    const b = this.sp.bounds;
    const nx = Math.max(1, Math.round((b.x1 - b.x0) / step));
    const ny = Math.max(1, Math.round((b.y1 - b.y0) / step));
    for (let i = 1; i < nx; i++) {
      for (let j = 1; j < ny; j++) {
        const p = { x: b.x0 + ((b.x1 - b.x0) * i) / nx, y: b.y0 + ((b.y1 - b.y0) * j) / ny };
        for (const a of axes) yield { p, rot: this.sp.axis + a };
      }
    }
  }

  /** Distance of the group's outer edges to the nearer end of its wall (0 = in the corner). */
  cornerGap(pose: Pose, left: number, right: number): number {
    if (!pose.seg || pose.t === undefined) return 9;
    const along = Math.cos(pose.rot) * pose.seg.dir.x + Math.sin(pose.rot) * pose.seg.dir.y > 0;
    return Math.min(pose.t - (along ? left : right), pose.seg.len - pose.t - (along ? right : left));
  }

  doorDistance(p: Vec2): number {
    let d = 9;
    for (const q of this.sp.doors) d = Math.min(d, Math.hypot(q.p.x - p.x, q.p.y - p.y));
    return d;
  }

  windowDistance(p: Vec2): number {
    let d = 9;
    for (const s of this.sp.segs) {
      for (const g of s.gaps) {
        if (g.kind !== 'window' && !(g.outside && g.t1 - g.t0 > 1.3)) continue;
        const t = Math.max(g.t0, Math.min(g.t1, dot(sub(p, s.a), s.dir)));
        d = Math.min(d, Math.hypot(s.a.x + s.dir.x * t - p.x, s.a.y + s.dir.y * t - p.y));
      }
    }
    return d;
  }

  reach(p: Vec2, dir: Vec2): number {
    return reach(this.sp, { x: p.x + dir.x * 0.02, y: p.y + dir.y * 0.02 }, dir) + 0.02;
  }

  /**
   * Find the best pose for a group. `make` builds the group for a pose (or says it cannot stand
   * there), `score` rates the pose; the best-rated one that fits and keeps the room walkable wins.
   */
  place(poses: Iterable<Pose>, make: (pose: Pose) => Group | null, score: (pose: Pose, g: Group) => number, weight = 1): Placed | null {
    const ranked: Array<{ pose: Pose; g: Group; s: number }> = [];
    for (const pose of poses) {
      const g = make(pose);
      if (!g) continue;
      const s = score(pose, g);
      if (!Number.isFinite(s)) continue;
      ranked.push({ pose, g, s: s + this.rnd() * this.noise });
    }
    ranked.sort((a, b) => b.s - a.s);
    let walks = 0;
    for (const { pose, g, s } of ranked) {
      const fit = this.fits(pose, g);
      if (!fit) continue;
      const targets = [...this.targets, ...(g.targets ?? []).map(([x, z]) => this.at(pose, x, z))];
      if (fit.solids.length && !this.grid.connected([...this.solids, ...fit.solids], targets)) {
        if (++walks > 24) return null;
        continue;
      }
      this.solids.push(...fit.solids);
      this.zones.push(...fit.zones);
      this.targets.length = 0;
      this.targets.push(...targets);
      const items = fit.pieces.map((p) => this.item(pose, p));
      this.items.push(...items);
      const at = s - fit.penalty;
      this.total += weight * (1 + 0.25 * Math.max(-1, Math.min(1, at)));
      return { pose, score: at, items };
    }
    return null;
  }

  private item(pose: Pose, p: Piece): FurnitureItem {
    const at = this.at(pose, p.x, p.z);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    let r = pose.rot + (p.rot ?? 0);
    r = Math.atan2(Math.sin(r), Math.cos(r));
    return {
      id: newId('f'),
      catalogId: p.def.id,
      x: round(at.x),
      y: round(at.y),
      rotation: Math.round(r * 1e5) / 1e5,
      elevation: p.elevation ?? (p.def.mount === 'wall' ? (p.def.elevation ?? 1.2) : 0),
      ...(p.colors && Object.keys(p.colors).length ? { colors: { ...p.colors } } : {}),
      ...(p.size ? { size: clampSize(p.def, p.size) } : {}),
    };
  }

  /** Check a group at a pose; null when it does not fit. */
  private fits(pose: Pose, g: Group): { pieces: Piece[]; solids: Rect[]; zones: Rect[]; penalty: number } | null {
    const solids: Rect[] = [];
    const pieces: Piece[] = [];
    let penalty = 0;
    for (const p of g.pieces) {
      const s = pieceSize(p);
      const at = this.at(pose, p.x, p.z);
      const r = rect(at.x, at.y, s.w, s.d, pose.rot + (p.rot ?? 0));
      const it = { catalogId: p.def.id, x: at.x, y: at.y, rotation: pose.rot + (p.rot ?? 0), elevation: p.elevation ?? (p.def.mount === 'wall' ? (p.def.elevation ?? 1.2) : 0), size: p.size };
      const solid = p.elevation === undefined || p.elevation < 0.05 ? solidRect(it) : null;
      const bad = this.pieceProblem(p, s, r, !!solid, it.elevation);
      // (chairs tuck a little under their table)
      if (bad === null || (solid && !p.tucked && solids.some((o) => overlap(solid, o, 0.1)))) {
        if (p.optional) continue;
        return null;
      }
      penalty += bad;
      if (solid) solids.push(solid);
      pieces.push(p);
    }
    const zones: Rect[] = [];
    for (const [x, z, w, d] of g.zones ?? []) {
      const at = this.at(pose, x, z);
      const r = rect(at.x, at.y, w, d, pose.rot);
      if (!insideRoom(this.sp, r, 0.04)) return null;
      for (const o of this.solids) if (overlap(r, o, 0.03)) return null;
      zones.push(r);
    }
    return { pieces, solids, zones, penalty };
  }

  /** null = does not fit; else a penalty (0 = fine) */
  private pieceProblem(p: Piece, s: ItemSize, r: Rect, solid: boolean, elevation: number): number | null {
    const sp = this.sp;
    if (!insideRoom(sp, r)) return null;
    if (p.def.mount !== 'ceiling' && elevation + s.h > sp.height + 0.02) return null;
    let penalty = 0;
    if (solid) {
      for (const o of this.solids) if (overlap(r, o)) return null;
      for (const o of sp.keep) if (overlap(r, o, 0.02)) return null;
      for (const o of this.zones) if (overlap(r, o, 0.03)) return null;
    } else if (p.def.walkable) {
      // a rug may lie under its own group and in a doorway's swing, never half under a cupboard
      for (const o of this.solids) if (overlap(r, o, 0.05)) return null;
    }
    if (p.def.mount === 'ceiling') return penalty;
    // against a wall with an opening: nothing in a doorway, nothing tall in front of a window
    const top = elevation + s.h;
    for (const seg of sp.segs) {
      if (!seg.gaps.length) continue;
      const dist = dot(sub(r, seg.a), seg.m);
      const ext = Math.abs(r.ux * seg.m.x + r.uy * seg.m.y) * r.hw + Math.abs(-r.uy * seg.m.x + r.ux * seg.m.y) * r.hd;
      if (dist - ext > 0.2 || dist < -0.05) continue;
      const t = dot(sub(r, seg.a), seg.dir);
      const half = Math.abs(r.ux * seg.dir.x + r.uy * seg.dir.y) * r.hw + Math.abs(-r.uy * seg.dir.x + r.ux * seg.dir.y) * r.hd;
      for (const gap of seg.gaps) {
        const over = Math.min(t + half, gap.t1) - Math.max(t - half, gap.t0);
        if (over <= 0.02) continue;
        if (gap.kind === 'door') {
          if (solid || p.def.mount === 'wall') return null;
          continue;
        }
        if (elevation >= gap.top - 0.02 || top <= gap.sill + 0.08) continue;
        if (p.def.mount === 'wall' || s.h >= 1.3) return null;
        penalty += Math.min(0.8, top - gap.sill) * Math.min(1, over);
      }
    }
    return penalty;
  }

  /** Is a stretch of wall free of solid things up to `depth`? */
  wallFree(seg: Seg, t0: number, t1: number, depth: number): boolean {
    const c = (t0 + t1) / 2;
    const r: Rect = {
      x: seg.a.x + seg.dir.x * c + (seg.m.x * depth) / 2,
      y: seg.a.y + seg.dir.y * c + (seg.m.y * depth) / 2,
      hw: (t1 - t0) / 2,
      hd: depth / 2,
      ux: seg.dir.x,
      uy: seg.dir.y,
    };
    return !this.solids.some((o) => overlap(r, o, 0.02));
  }

  /** Add an item without a search (curtains, ceiling lamps, things on tables). */
  add(def: FurnitureDef, at: Vec2, rotation: number, opts: { elevation?: number; size?: Partial<ItemSize>; colors?: Record<string, string> } = {}): FurnitureItem {
    const f: FurnitureItem = {
      id: newId('f'),
      catalogId: def.id,
      x: Math.round(at.x * 1000) / 1000,
      y: Math.round(at.y * 1000) / 1000,
      rotation: Math.round(Math.atan2(Math.sin(rotation), Math.cos(rotation)) * 1e5) / 1e5,
      elevation: opts.elevation ?? (def.mount === 'wall' ? (def.elevation ?? 1.2) : 0),
      ...(opts.colors ? { colors: opts.colors } : {}),
      ...(opts.size ? { size: clampSize(def, { ...def.size, ...opts.size }) } : {}),
    };
    this.items.push(f);
    return f;
  }
}
