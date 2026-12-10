import { add, closestOnSegment, dist, dot, mul, perp, pointInPolygon, polygonArea, snapTo, sub } from './geom';
import { getGraph, type GraphEdge } from './graph';
import { newId, type Balcony, type BalconyCover, type Level, type Opening, type RailingKind, type Vec2, type Wall } from './types';

/**
 * Balconies: platforms hanging outside a level's exterior walls (see `Balcony` in types.ts).
 *
 * Everything here is pure plan geometry shared by the plan editor, the 3D builder, the walk
 * controller and the tests: where a balcony lies (`balconyShape`), whether it fits (`balconyProblem`),
 * snapping to walls, the railings (`railingChains`), what walking needs (`balconyWalk`) and the
 * door that leads out onto it (`balconyDoorPlan`).
 *
 * Wall frame: u runs along the wall from wall.a, v outwards from the wall's OUTER face.
 */

export type SlabKind = 'concrete' | 'stone' | 'wood' | 'terrace' | 'ledge';
export type SupportKind = 'none' | 'corbels' | 'brackets' | 'posts';

export interface BalconyStyleDef {
  id: string;
  name: string;
  desc: string;
  railing: RailingKind;
  slab: SlabKind;
  supports: SupportKind;
  cover: BalconyCover;
  width: number;
  depth: number;
  minDepth: number;
  maxDepth: number;
  floor: string;
  color: string;
  railingHeight: number;
  planters?: boolean;
  /** one can stand on it (a Juliet balcony is only a railing in front of a door) */
  walkable: boolean;
  /** placed around a building corner: length of the leg on the other wall */
  wrap?: number;
}

export const BALCONY_STYLES: BalconyStyleDef[] = [
  {
    id: 'glass',
    name: 'מרפסת זכוכית',
    desc: 'משטח בטון תלוי ומעקה זכוכית שקוף',
    railing: 'glass',
    slab: 'concrete',
    supports: 'none',
    cover: 'none',
    width: 3,
    depth: 1.5,
    minDepth: 0.8,
    maxDepth: 3.5,
    floor: 'porcelain-grey',
    color: '#c4c8cc',
    railingHeight: 1.05,
    walkable: true,
  },
  {
    id: 'modern',
    name: 'מעקה מתכת מודרני',
    desc: 'מוטות מתכת אנכיים בצבע כהה',
    railing: 'bars',
    slab: 'concrete',
    supports: 'none',
    cover: 'none',
    width: 2.8,
    depth: 1.4,
    minDepth: 0.8,
    maxDepth: 3.5,
    floor: 'concrete-polished',
    color: '#2f3337',
    railingHeight: 1.05,
    walkable: true,
  },
  {
    id: 'classic',
    name: 'ברזל יצוק קלאסי',
    desc: 'מעקה מסולסל, משטח אבן וזיזים מעוטרים',
    railing: 'ornate',
    slab: 'stone',
    supports: 'corbels',
    cover: 'none',
    width: 2.4,
    depth: 1.0,
    minDepth: 0.6,
    maxDepth: 2,
    floor: 'terracotta-tiles',
    color: '#232528',
    railingHeight: 1.0,
    walkable: true,
  },
  {
    id: 'wood',
    name: 'מרפסת עץ',
    desc: 'דק עץ, מעקה עץ וקורות תמיכה',
    railing: 'wood',
    slab: 'wood',
    supports: 'brackets',
    cover: 'none',
    width: 3.2,
    depth: 1.6,
    minDepth: 0.8,
    maxDepth: 3,
    floor: 'wood-deck',
    color: '#8a6440',
    railingHeight: 1.0,
    planters: true,
    walkable: true,
  },
  {
    id: 'juliet',
    name: 'מרפסת צרפתית',
    desc: 'מעקה דקורטיבי צמוד לדלת או לחלון',
    railing: 'ornate',
    slab: 'ledge',
    supports: 'none',
    cover: 'none',
    width: 1.7,
    depth: 0.32,
    minDepth: 0.2,
    maxDepth: 0.5,
    floor: 'marble-white',
    color: '#232528',
    railingHeight: 1.0,
    walkable: false,
  },
  {
    id: 'loggia',
    name: 'מרפסת מקורה',
    desc: 'מרפסת עם גגון ועמודים, מוצלת מהשמש',
    railing: 'bars',
    slab: 'concrete',
    supports: 'none',
    cover: 'roof',
    width: 3.4,
    depth: 1.8,
    minDepth: 1,
    maxDepth: 3.5,
    floor: 'terracotta-tiles',
    color: '#f1efea',
    railingHeight: 1.05,
    planters: true,
    walkable: true,
  },
  {
    id: 'pergola',
    name: 'מרפסת פרגולה',
    desc: 'פרגולת עץ מעל מרפסת עם מעקה עץ',
    railing: 'wood',
    slab: 'concrete',
    supports: 'none',
    cover: 'pergola',
    width: 3.6,
    depth: 2,
    minDepth: 1,
    maxDepth: 3.5,
    floor: 'terrazzo',
    color: '#7a5636',
    railingHeight: 1.0,
    walkable: true,
  },
  {
    id: 'terrace',
    name: 'מרפסת גג',
    desc: 'טרסה רחבה על גג הקומה שמתחת, עם מעקה בנוי',
    railing: 'parapet',
    slab: 'terrace',
    supports: 'none',
    cover: 'none',
    width: 4.5,
    depth: 2.6,
    minDepth: 1,
    maxDepth: 6,
    floor: 'pavers',
    color: '#e6e0d4',
    railingHeight: 1.05,
    planters: true,
    walkable: true,
  },
  {
    id: 'wrap',
    name: 'מרפסת פינתית',
    desc: 'מקיפה את פינת הבית משני צדדים',
    railing: 'rods',
    slab: 'concrete',
    supports: 'none',
    cover: 'none',
    width: 3,
    depth: 1.4,
    minDepth: 0.8,
    maxDepth: 3,
    floor: 'wood-deck',
    color: '#30343a',
    railingHeight: 1.05,
    walkable: true,
    wrap: 2.4,
  },
];

export const RAILING_LABELS: Record<RailingKind, string> = {
  glass: 'זכוכית',
  bars: 'מוטות מתכת',
  rods: 'צינורות אופקיים',
  ornate: 'ברזל מסולסל',
  wood: 'עץ',
  parapet: 'קיר בנוי',
};

export const COVER_LABELS: Record<BalconyCover, string> = {
  none: 'פתוחה לשמיים',
  roof: 'גגון על עמודים',
  pergola: 'פרגולת עץ',
};

export function getBalconyStyle(id: string): BalconyStyleDef {
  return BALCONY_STYLES.find((s) => s.id === id) ?? BALCONY_STYLES[0];
}

/** The look of a balcony: the style's defaults with the balcony's own choices on top. */
export interface BalconyLook {
  style: BalconyStyleDef;
  railing: RailingKind;
  railingHeight: number;
  color: string;
  floor: string;
  cover: BalconyCover;
  planters: boolean;
  slab: SlabKind;
  supports: SupportKind;
  walkable: boolean;
}

export function balconyLook(b: Balcony): BalconyLook {
  const s = getBalconyStyle(b.style);
  return {
    style: s,
    railing: b.railing ?? s.railing,
    railingHeight: Math.max(0.6, Math.min(1.6, b.railingHeight ?? s.railingHeight)),
    color: b.color ?? s.color,
    floor: b.floor ?? s.floor,
    cover: b.cover ?? s.cover,
    planters: b.planters ?? !!s.planters,
    slab: s.slab,
    supports: s.supports,
    walkable: s.walkable,
  };
}

// ---- the wall a balcony hangs on ------------------------------------------------------------

/** A convex building corner at the end of a wall's outer face: a balcony may continue around it. */
export interface WallCorner {
  /** where the outer faces meet */
  point: Vec2;
  /** direction along the other wall's outer face, away from the corner */
  leg: Vec2;
  /** outward normal of the other wall */
  legOut: Vec2;
  /** usable length of the other face */
  legMax: number;
  /** half thickness of the other wall */
  legHalf: number;
  wallId: string;
}

export interface WallFrame {
  wall: Wall;
  L: number;
  dir: Vec2;
  /** outward unit normal (toward the outdoors) */
  out: Vec2;
  side: 1 | -1;
  half: number;
  /** usable stretch of the outer face along the wall (u from wall.a) */
  uMin: number;
  uMax: number;
  cornerA?: WallCorner;
  cornerB?: WallCorner;
}

/** +1 / -1: the outdoor side of a graph edge; 0: both sides outdoors (free-standing wall); null: indoors on both sides. */
function outdoorSide(e: GraphEdge): 1 | -1 | 0 | null {
  const pos = e.posRoom >= 0;
  const neg = e.negRoom >= 0;
  if (pos && neg) return null;
  if (neg) return 1;
  if (pos) return -1;
  return 0;
}

/**
 * The outer face of a wall around position `u`: which side is outdoors, and how far the face runs
 * (to the outer corners). null when that part of the wall is indoors on both sides.
 */
export function wallFrame(level: Level, wallId: string, u: number, prefer?: 1 | -1): WallFrame | null {
  const wall = level.walls.find((w) => w.id === wallId);
  if (!wall) return null;
  const L = dist(wall.a, wall.b);
  if (L < 0.3) return null;
  const graph = getGraph(level.walls);
  const edges = graph.edges.filter((e) => e.wallId === wallId).sort((m, n) => m.u0 - n.u0);
  if (!edges.length) return null;
  let at = edges.findIndex((e) => u >= e.u0 - 1e-3 && u <= e.u1 + 1e-3);
  if (at < 0) at = u < edges[0].u0 ? 0 : edges.length - 1;
  const s0 = outdoorSide(edges[at]);
  if (s0 === null) return null;
  const side: 1 | -1 = s0 === 0 ? (prefer ?? 1) : s0;
  const same = (e: GraphEdge) => {
    const s = outdoorSide(e);
    return s === s0;
  };
  let i0 = at;
  let i1 = at;
  while (i0 > 0 && same(edges[i0 - 1]) && Math.abs(edges[i0 - 1].u1 - edges[i0].u0) < 0.01) i0--;
  while (i1 < edges.length - 1 && same(edges[i1 + 1]) && Math.abs(edges[i1 + 1].u0 - edges[i1].u1) < 0.01) i1++;
  const dir = { x: (wall.b.x - wall.a.x) / L, y: (wall.b.y - wall.a.y) / L };
  const n = perp(dir);
  const out = { x: n.x * side, y: n.y * side };
  const uOf = (p: Vec2) => dot(sub(p, wall.a), dir);
  const first = edges[i0];
  const last = edges[i1];
  const uMin = uOf(side > 0 ? first.aPos : first.aNeg);
  const uMax = uOf(side > 0 ? last.bPos : last.bNeg);
  const half = wall.thickness / 2;
  const frame: WallFrame = { wall, L, dir, out, side, half, uMin, uMax };
  if (s0 !== 0) {
    frame.cornerA = cornerAt(graph.edges, first, first.a, frame, -1);
    frame.cornerB = cornerAt(graph.edges, last, last.b, frame, 1);
  }
  return frame;
}

/** The convex corner at node `node` (end of `edge`), or undefined. `end` = -1 at the a end, +1 at the b end. */
function cornerAt(all: GraphEdge[], edge: GraphEdge, node: number, f: WallFrame, end: -1 | 1): WallCorner | undefined {
  const others = all.filter((e) => e !== edge && (e.a === node || e.b === node));
  if (others.length !== 1) return undefined;
  const o = others[0];
  const s = outdoorSide(o);
  if (s === null || s === 0) return undefined;
  const away = o.a === node ? o.dir : { x: -o.dir.x, y: -o.dir.y };
  const legOut = { x: o.n.x * s, y: o.n.y * s };
  // convex: the other wall turns inwards and faces outwards beyond this wall's end
  if (dot(away, f.out) > -0.98) return undefined;
  if (dot(legOut, { x: f.dir.x * end, y: f.dir.y * end }) < 0.98) return undefined;
  const u = end > 0 ? f.uMax : f.uMin;
  const point = add(add(f.wall.a, mul(f.dir, u)), mul(f.out, f.half));
  // the far end of the other wall's outer face
  const farNode = o.a === node ? 'b' : 'a';
  const far = farNode === 'b' ? (s > 0 ? o.bPos : o.bNeg) : s > 0 ? o.aPos : o.aNeg;
  const leg = { x: -f.out.x, y: -f.out.y };
  return { point, leg, legOut, legMax: dot(sub(far, point), leg), legHalf: o.thickness / 2, wallId: o.wallId };
}

// ---- the footprint ----------------------------------------------------------------------------

export interface BalconyShape {
  balcony: Balcony;
  frame: WallFrame;
  u0: number;
  u1: number;
  depth: number;
  /** outline with positive area */
  poly: Vec2[];
  /** per outline edge (poly[i] → poly[i+1]): true = open side (railing), false = against the building */
  free: boolean[];
  /** convex quads that make up the outline (overlap tests) */
  pieces: Vec2[][];
  /** the same pieces reaching back into the wall to its centerline (walking: they meet the rooms) */
  walk: Vec2[][];
  /** label / center point */
  center: Vec2;
  wrap?: { end: 'a' | 'b'; length: number; corner: WallCorner };
}

const MIN_WIDTH = 0.6;
/** The narrowest balcony (along its wall). */
export const BALCONY_MIN_WIDTH = MIN_WIDTH;

/** Where a balcony lies, or null when its wall is gone or no longer exterior there. */
export function balconyShape(level: Level, b: Balcony): BalconyShape | null {
  const frame = wallFrame(level, b.wallId, Math.max(0, b.offset), b.side);
  if (!frame) return null;
  const style = getBalconyStyle(b.style);
  const depth = Math.max(0.15, Math.min(style.maxDepth + 0.5, b.depth));
  let u0 = Math.max(frame.uMin, b.offset - b.width / 2);
  let u1 = Math.min(frame.uMax, b.offset + b.width / 2);
  const corner = b.wrap ? (b.wrap.end === 'a' ? frame.cornerA : frame.cornerB) : undefined;
  if (corner && b.wrap) {
    // the main part runs right up to the corner
    if (b.wrap.end === 'b') {
      u1 = frame.uMax;
      u0 = Math.max(frame.uMin, Math.min(u1 - MIN_WIDTH, u1 - b.width));
    } else {
      u0 = frame.uMin;
      u1 = Math.min(frame.uMax, Math.max(u0 + MIN_WIDTH, u0 + b.width));
    }
  }
  if (u1 - u0 < 0.3) return null;
  const { wall, dir, out, half } = frame;
  const F = (u: number, v: number): Vec2 => add(add(wall.a, mul(dir, u)), mul(out, half + v));
  const main = [F(u0, 0), F(u0, depth), F(u1, depth), F(u1, 0)];
  const mainWalk = [F(u0, -half), F(u0, depth), F(u1, depth), F(u1, -half)];
  let poly: Vec2[];
  let free: boolean[];
  const pieces = [main];
  const walk = [mainWalk];
  let wrap: BalconyShape['wrap'];
  if (corner && b.wrap) {
    const length = Math.max(MIN_WIDTH, Math.min(b.wrap.length, corner.legMax - 0.05));
    const G = (s: number, v: number): Vec2 => add(add(corner.point, mul(corner.leg, s)), mul(corner.legOut, v));
    pieces.push([G(-depth, 0), G(-depth, depth), G(length, depth), G(length, 0)]);
    walk.push([G(-depth, -corner.legHalf), G(-depth, depth), G(length, depth), G(length, -corner.legHalf)]);
    if (b.wrap.end === 'b') {
      poly = [F(u0, 0), F(u0, depth), G(-depth, depth), G(length, depth), G(length, 0), corner.point];
      free = [true, true, true, true, false, false];
    } else {
      poly = [corner.point, G(length, 0), G(length, depth), G(-depth, depth), F(u1, depth), F(u1, 0)];
      free = [false, true, true, true, true, false];
    }
    wrap = { end: b.wrap.end, length, corner };
  } else {
    poly = main;
    free = [true, true, true, false];
  }
  if (polygonArea(poly) < 0) {
    const n = poly.length;
    const old = free;
    poly = poly.slice().reverse();
    free = poly.map((_, i) => old[(n - 2 - i + n) % n]);
  }
  for (let i = 0; i < pieces.length; i++) {
    if (polygonArea(pieces[i]) < 0) pieces[i] = pieces[i].slice().reverse();
    if (polygonArea(walk[i]) < 0) walk[i] = walk[i].slice().reverse();
  }
  const center = F((u0 + u1) / 2, depth / 2);
  return { balcony: b, frame, u0, u1, depth, poly, free, pieces, walk, center, wrap };
}

const shapeCache = new WeakMap<object, { walls: Wall[]; shapes: Map<string, BalconyShape | null> }>();

/** Shapes of every balcony of a level (memoized by the identity of the balconies and walls arrays). */
export function levelBalconyShapes(level: Level): Map<string, BalconyShape | null> {
  const list = level.balconies;
  if (!list?.length) return new Map();
  let hit = shapeCache.get(list);
  if (!hit || hit.walls !== level.walls) {
    hit = { walls: level.walls, shapes: new Map(list.map((b) => [b.id, balconyShape(level, b)])) };
    shapeCache.set(list, hit);
  }
  return hit.shapes;
}

/** The balcony under a plan point. */
export function balconyAt(level: Level, p: Vec2): Balcony | null {
  for (const s of levelBalconyShapes(level).values()) {
    if (s && pointInPolygon(p, s.poly)) return s.balcony;
  }
  return null;
}

// ---- fitting ----------------------------------------------------------------------------------

/** SAT test for two convex polygons: do they overlap by more than `eps`? (touching does not count) */
export function convexOverlap(A: Vec2[], B: Vec2[], eps = 0.01): boolean {
  for (const P of [A, B]) {
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const q = P[(i + 1) % P.length];
      const ex = q.x - p.x;
      const ey = q.y - p.y;
      const l = Math.hypot(ex, ey);
      if (l < 1e-9) continue;
      const ax = -ey / l;
      const ay = ex / l;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of A) {
        const d = v.x * ax + v.y * ay;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const v of B) {
        const d = v.x * ax + v.y * ay;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA - eps <= minB || maxB - eps <= minA) return false;
    }
  }
  return true;
}

/** Why a balcony cannot stand where it is (a Hebrew message), or null when it fits. */
export function balconyProblem(level: Level, b: Balcony): string | null {
  const shape = balconyShape(level, b);
  if (!shape) return 'מרפסת נבנית על קיר חיצוני';
  if (shape.u1 - shape.u0 < MIN_WIDTH - 1e-6) return 'אין כאן מספיק מקום לאורך הקיר';
  for (const other of level.balconies ?? []) {
    if (other.id === b.id) continue;
    const s = balconyShape(level, other);
    if (!s) continue;
    if (shape.pieces.some((p) => s.pieces.some((q) => convexOverlap(p, q)))) return 'המרפסת נוגעת במרפסת אחרת';
  }
  const graph = getGraph(level.walls);
  const mine = new Set([b.wallId, shape.wrap?.corner.wallId]);
  for (const e of graph.edges) {
    if (mine.has(e.wallId)) continue;
    const foot = [e.aNeg, e.pa, e.aPos, e.bPos, e.pb, e.bNeg];
    if (shape.pieces.some((p) => convexOverlap(p, foot))) return 'יש קיר בדרך';
  }
  return null;
}

/** Keep a balcony's size inside what its style and its wall allow. */
export function clampBalcony(level: Level, b: Balcony): Balcony {
  const style = getBalconyStyle(b.style);
  const depth = Math.max(style.minDepth, Math.min(style.maxDepth, b.depth));
  const frame = wallFrame(level, b.wallId, b.offset, b.side);
  if (!frame) return { ...b, depth };
  const room = frame.uMax - frame.uMin;
  const width = Math.max(Math.min(MIN_WIDTH, room), Math.min(room, b.width));
  const offset = Math.max(frame.uMin + width / 2, Math.min(frame.uMax - width / 2, b.offset));
  // millimetres are plenty (and keep saved files tidy)
  const mm = (v: number) => Math.round(v * 1000) / 1000;
  return { ...b, depth: mm(depth), width: mm(width), offset: mm(offset) };
}

export interface WallSnap {
  wallId: string;
  side: 1 | -1;
  /** position along the wall under the cursor */
  u: number;
  frame: WallFrame;
  /** distance of the cursor from the outer face */
  dist: number;
}

/** The exterior wall face nearest to a plan point (within `reach` meters), approached from outdoors. */
export function snapToExteriorWall(level: Level, p: Vec2, reach: number, prefer?: string): WallSnap | null {
  let best: WallSnap | null = null;
  let bestScore = Infinity;
  for (const w of level.walls) {
    const L = dist(w.a, w.b);
    if (L < 0.5) continue;
    const c = closestOnSegment(p, w.a, w.b);
    const dir = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const across = dot(sub(p, c.point), perp(dir));
    const side: 1 | -1 = across >= 0 ? 1 : -1;
    const u = c.t * L;
    const frame = wallFrame(level, w.id, u, side);
    if (!frame) continue;
    const v = across * frame.side - w.thickness / 2;
    // the cursor inside the house still finds the wall, but outdoors wins
    const score = Math.abs(v) + (v < -0.05 ? 0.6 : 0) + (w.id === prefer ? -0.3 : 0) + (c.t <= 0 || c.t >= 1 ? 0.4 : 0);
    if (Math.abs(v) > reach || score >= bestScore) continue;
    bestScore = score;
    best = { wallId: w.id, side: frame.side, u, frame, dist: Math.max(0, v) };
  }
  return best;
}

/** A balcony of `style` placed at plan point `p` (or spanning from `from` to `p` along the wall). */
export function balconyAtCursor(level: Level, style: string, p: Vec2, reach: number, from?: Vec2 | null, step = 0.05): Balcony | null {
  const def = getBalconyStyle(style);
  const snap = snapToExteriorWall(level, from ?? p, reach);
  if (!snap) return null;
  const f = snap.frame;
  const room = f.uMax - f.uMin;
  if (room < MIN_WIDTH) return null;
  const b: Balcony = { id: '__new', wallId: snap.wallId, style: def.id, offset: 0, width: Math.min(def.width, room), depth: def.depth, side: snap.side };
  if (from) {
    // dragged along the wall: the drag spans the balcony
    const ua = snap.u;
    const ub = dot(sub(p, f.wall.a), f.dir);
    let u0 = Math.max(f.uMin, snapTo(Math.min(ua, ub), step));
    let u1 = Math.min(f.uMax, snapTo(Math.max(ua, ub), step));
    if (u1 - u0 < MIN_WIDTH) {
      const mid = (u0 + u1) / 2;
      u0 = mid - MIN_WIDTH / 2;
      u1 = mid + MIN_WIDTH / 2;
    }
    b.width = u1 - u0;
    b.offset = (u0 + u1) / 2;
  } else {
    b.offset = snapTo(snap.u, step);
    // centre it on a door or window close by (a Juliet balcony belongs in front of one)
    const near = level.openings
      .filter((o) => o.wallId === snap.wallId)
      .sort((m, n) => Math.abs(m.offset - snap.u) - Math.abs(n.offset - snap.u))[0];
    if (near && Math.abs(near.offset - snap.u) < Math.max(0.35, near.width / 2)) {
      b.offset = near.offset;
      if (def.id === 'juliet') b.width = Math.max(MIN_WIDTH, near.width + 0.2);
    }
  }
  if (def.wrap) {
    // continue around the nearer convex corner of this face
    const ends = (['a', 'b'] as const).filter((e) => (e === 'a' ? f.cornerA : f.cornerB));
    if (ends.length) {
      const end = ends.sort((m, n) => Math.abs((m === 'a' ? f.uMin : f.uMax) - b.offset) - Math.abs((n === 'a' ? f.uMin : f.uMax) - b.offset))[0];
      const corner = (end === 'a' ? f.cornerA : f.cornerB)!;
      b.wrap = { end, length: Math.min(def.wrap, Math.max(MIN_WIDTH, corner.legMax - 0.1)) };
      b.offset = end === 'a' ? f.uMin + b.width / 2 : f.uMax - b.width / 2;
    }
  }
  return clampBalcony(level, b);
}

// ---- railings & walking -------------------------------------------------------------------------

const unit = (a: Vec2, b: Vec2): Vec2 => {
  const l = dist(a, b) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};

/** Intersection of the lines p + t·d and q + s·e (null when parallel). */
function meet(p: Vec2, d: Vec2, q: Vec2, e: Vec2): Vec2 | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}

/**
 * The open sides of a balcony as polylines (railings run along them), moved `inset` meters inwards.
 * Each polyline starts and ends on the building's face.
 */
export function railingChains(shape: BalconyShape, inset: number): Vec2[][] {
  const { poly, free } = shape;
  const n = poly.length;
  const start = free.findIndex((f, i) => !f && free[(i + 1) % n]);
  if (start < 0) return [];
  const line = (i: number, off: number): { p: Vec2; d: Vec2 } => {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const l = dist(a, b) || 1;
    const d = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    const inward = perp(d);
    return { p: add(a, mul(inward, off)), d };
  };
  const chains: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    const prev = (i - 1 + n) % n;
    if (free[i]) {
      const L = line(i, inset);
      const P = line(prev, free[prev] ? inset : 0);
      const at = meet(P.p, P.d, L.p, L.d) ?? L.p;
      if (!cur) cur = [];
      cur.push(at);
    } else if (cur) {
      const L = line(i, 0);
      const P = line(prev, inset);
      cur.push(meet(P.p, P.d, L.p, L.d) ?? add(P.p, mul(P.d, dist(poly[prev], poly[i]))));
      chains.push(cur);
      cur = null;
    }
  }
  return chains;
}

/**
 * A copy of a balcony's outline with every OPEN side moved outwards by `d` (negative: inwards);
 * sides against the building stay on the wall face.
 */
export function offsetOutline(shape: BalconyShape, d: number): Vec2[] {
  const { poly, free } = shape;
  const n = poly.length;
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const dir = unit(a, b);
    const outward = { x: dir.y, y: -dir.x };
    return { p: add(a, mul(outward, free[i] ? d : 0)), d: dir };
  });
  return poly.map((p, i) => {
    const A = lines[(i - 1 + n) % n];
    const B = lines[i];
    const den = A.d.x * B.d.y - A.d.y * B.d.x;
    if (Math.abs(den) < 1e-9) return B.p;
    const t = ((B.p.x - A.p.x) * B.d.y - (B.p.y - A.p.y) * B.d.x) / den;
    return { x: A.p.x + A.d.x * t, y: A.p.y + A.d.y * t };
  });
}

export interface BalconyRail {
  a: Vec2;
  b: Vec2;
  half: number;
  /** height above the level's floor */
  height: number;
}

/** A planter box standing on a balcony (plan rectangle, building-local). */
export interface PlanterSpot {
  x: number;
  y: number;
  /** half length along `rotation`'s direction and half depth across it */
  hw: number;
  hd: number;
  /** plan angle of its long side */
  rotation: number;
}

export const PLANTER_HEIGHT = 0.42;

/** Where the planters of a balcony stand: at the ends of its outer edge(s), clear of the door in the middle. */
export function planterSpots(shape: BalconyShape, railing: RailingKind): PlanterSpot[] {
  const { frame, u0, u1, depth, wrap } = shape;
  if (depth < 0.9) return [];
  const back = (railing === 'parapet' ? 0.17 : 0.09) + 0.17;
  const width = u1 - u0;
  const len = Math.max(0.6, Math.min(1.1, width * 0.28));
  const rot = Math.atan2(frame.dir.y, frame.dir.x);
  const at = (u: number): PlanterSpot => {
    const p = add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half + depth - back));
    return { x: p.x, y: p.y, hw: len / 2, hd: 0.17, rotation: rot };
  };
  const out: PlanterSpot[] = [];
  if (width >= 1.6) out.push(at(u0 + 0.12 + len / 2));
  if (width >= 2.4 && wrap?.end !== 'b') out.push(at(u1 - 0.12 - len / 2));
  if (width >= 1.6 && wrap?.end === 'a') out.shift();
  if (wrap && wrap.length >= 1.4) {
    const c = wrap.corner;
    const l = Math.max(0.6, Math.min(1.1, wrap.length * 0.4));
    const p = add(add(c.point, mul(c.leg, wrap.length - 0.12 - l / 2)), mul(c.legOut, depth - back));
    out.push({ x: p.x, y: p.y, hw: l / 2, hd: 0.17, rotation: Math.atan2(c.leg.y, c.leg.x) });
  }
  return out;
}

export interface BalconyWalk {
  /** where one can stand (plan polygons, building-local) */
  floors: Vec2[][];
  /** the railings: solid for walkers and for things thrown around */
  rails: BalconyRail[];
  /** planters (solid boxes PLANTER_HEIGHT high) */
  boxes: PlanterSpot[];
}

/** What walking needs to know about the balconies of a level. */
export function balconyWalk(level: Level): BalconyWalk {
  const out: BalconyWalk = { floors: [], rails: [], boxes: [] };
  for (const shape of levelBalconyShapes(level).values()) {
    if (!shape) continue;
    const look = balconyLook(shape.balcony);
    if (look.walkable) out.floors.push(...shape.walk);
    if (look.walkable && look.planters) out.boxes.push(...planterSpots(shape, look.railing));
    const thick = look.railing === 'parapet' ? 0.1 : 0.05;
    for (const chain of railingChains(shape, look.railing === 'parapet' ? 0.1 : 0.05)) {
      for (let i = 0; i + 1 < chain.length; i++) out.rails.push({ a: chain[i], b: chain[i + 1], half: thick, height: Math.max(1.0, look.railingHeight) });
    }
  }
  return out;
}

// ---- the door out -------------------------------------------------------------------------------

/** Door styles a balcony may get, with their standard sizes (see catalog/openings.ts). */
const DOOR_SIZES: Record<string, { width: number; height: number }> = {
  'door-sliding-glass': { width: 2.4, height: 2.2 },
  'door-french': { width: 1.4, height: 2.15 },
  'door-wood': { width: 0.9, height: 2.1 },
};

export type DoorPlan =
  | { kind: 'exists'; openingId: string }
  | { kind: 'convert'; openingId: string; patch: Partial<Opening>; remove: string[] }
  | { kind: 'add'; opening: Omit<Opening, 'id'>; remove: string[] }
  | { kind: 'none' };

const isDoor = (o: Opening) => o.type === 'door';

/** Carry out a door plan on a level (mutates it; pass an Immer draft from the store). */
export function applyDoorPlan(level: Level, plan: DoorPlan): DoorPlan['kind'] {
  if (plan.kind === 'convert') {
    const o = level.openings.find((x) => x.id === plan.openingId);
    if (o) Object.assign(o, plan.patch);
    level.openings = level.openings.filter((x) => !plan.remove.includes(x.id));
  } else if (plan.kind === 'add') {
    level.openings = level.openings.filter((x) => !plan.remove.includes(x.id));
    level.openings.push({ id: newId('o'), ...plan.opening });
  }
  return plan.kind;
}

/**
 * How to get from the rooms out onto a balcony: a door that already opens onto it, a window in front
 * of it that becomes a door, or a new door (a sliding glass door; French doors for narrow ones).
 */
export function balconyDoorPlan(level: Level, b: Balcony): DoorPlan {
  const shape = balconyShape(level, b);
  if (!shape) return { kind: 'none' };
  const { u0, u1, frame } = shape;
  const mine = level.openings.filter((o) => o.wallId === b.wallId);
  const overlap = (o: Opening, a0: number, a1: number) => Math.min(a1, o.offset + o.width / 2) - Math.max(a0, o.offset - o.width / 2);
  for (const o of mine) {
    if (isDoor(o) && overlap(o, u0, u1) >= Math.min(0.6, o.width * 0.8)) return { kind: 'exists', openingId: o.id };
  }
  const span = u1 - u0;
  // inner walls that meet this wall (a door must not cut them)
  const joints: { u: number; half: number }[] = [];
  for (const w of level.walls) {
    if (w.id === b.wallId) continue;
    for (const p of [w.a, w.b]) {
      const c = closestOnSegment(p, frame.wall.a, frame.wall.b);
      if (c.dist < frame.half + 0.02 && c.t > 0.001 && c.t < 0.999) joints.push({ u: c.t * frame.L, half: w.thickness / 2 });
    }
  }
  // a window in front of the balcony becomes its door
  const windows = mine.filter((o) => !isDoor(o) && overlap(o, u0, u1) > 0.2).sort((m, n) => overlap(n, u0, u1) - overlap(m, u0, u1));
  // narrow and old-style balconies get glazed double doors, wide modern ones a sliding door; when the
  // preferred one does not fit between the other openings and walls, a narrower one may
  const french = b.style === 'juliet' || b.style === 'classic';
  const options: { style: string; width: number }[] = [];
  if (!french && span >= 2.3) options.push({ style: 'door-sliding-glass', width: Math.min(DOOR_SIZES['door-sliding-glass'].width, span - 0.4) });
  if (span >= 1.15) options.push({ style: 'door-french', width: Math.min(DOOR_SIZES['door-french'].width, span - 0.2) });
  if (span >= 1.0) options.push({ style: 'door-wood', width: 0.9 });
  for (const { style, width } of options) {
    const height = Math.min(DOOR_SIZES[style].height, level.height - 0.12);
    // hinged leaves open into the room (a Juliet balcony has no room for them outside)
    const swing: Partial<Opening> = style === 'door-sliding-glass' ? {} : { flipV: frame.side > 0 };
    // keep clear of the wall's ends (and the walls meeting there) and of the balcony's ends
    const lo = Math.max(u0 + 0.1, 0.35) + width / 2;
    const hi = Math.min(u1 - 0.1, frame.L - 0.35) - width / 2;
    if (hi < lo - 1e-6) continue;
    const clampC = (c: number) => Math.max(lo, Math.min(hi, c));
    const around = (o: Opening, c: number) => overlap(o, c - width / 2 - 0.06, c + width / 2 + 0.06) > 0;
    const blocked = (c: number, except: string[]) =>
      mine.some((o) => !except.includes(o.id) && around(o, c)) || joints.some((j) => Math.abs(j.u - c) < width / 2 + j.half + 0.08);
    if (windows.length) {
      const w = windows[0];
      const c = clampC(w.offset);
      const remove = mine.filter((o) => !isDoor(o) && o.id !== w.id && around(o, c)).map((o) => o.id);
      if (!blocked(c, [w.id, ...remove])) {
        return { kind: 'convert', openingId: w.id, patch: { type: 'door', style, width, height, sill: 0, offset: c, ...swing }, remove };
      }
    }
    // a new door: as close to the middle as the other openings allow
    const mid = clampC((u0 + u1) / 2);
    const candidates: number[] = [mid];
    for (let d = 0.05; d <= hi - lo + 0.05; d += 0.05) candidates.push(clampC(mid - d), clampC(mid + d));
    for (const c of candidates) {
      if (!blocked(c, [])) return { kind: 'add', opening: { wallId: b.wallId, type: 'door', style, offset: c, width, height, sill: 0, ...swing }, remove: [] };
    }
  }
  return { kind: 'none' };
}

// ---- saved files ----------------------------------------------------------------------------------

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The balconies of a level as read from a file: broken entries and balconies whose wall is gone are
 * dropped, unknown optional values removed. undefined when none are left.
 */
export function sanitizeBalconies(list: unknown, walls: Wall[]): Balcony[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const wallIds = new Set(walls.map((w) => w.id));
  const out: Balcony[] = [];
  for (const raw of list as Partial<Balcony>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, wallId, style, offset, width, depth } = raw;
    if (typeof id !== 'string' || typeof wallId !== 'string' || !wallIds.has(wallId)) continue;
    if (!finite(offset) || !finite(width) || !finite(depth) || width <= 0 || depth <= 0) continue;
    const b: Balcony = { ...raw, id, wallId, style: typeof style === 'string' ? style : BALCONY_STYLES[0].id, offset, width, depth };
    if (b.side !== 1 && b.side !== -1) delete b.side;
    if (b.railing !== undefined && !(b.railing in RAILING_LABELS)) delete b.railing;
    if (b.cover !== undefined && !(b.cover in COVER_LABELS)) delete b.cover;
    if (b.railingHeight !== undefined && !finite(b.railingHeight)) delete b.railingHeight;
    if (b.color !== undefined && typeof b.color !== 'string') delete b.color;
    if (b.floor !== undefined && typeof b.floor !== 'string') delete b.floor;
    if (b.planters !== undefined && typeof b.planters !== 'boolean') delete b.planters;
    if (b.wrap !== undefined && !(b.wrap && (b.wrap.end === 'a' || b.wrap.end === 'b') && finite(b.wrap.length) && b.wrap.length > 0)) delete b.wrap;
    out.push(b);
  }
  return out.length ? out : undefined;
}
