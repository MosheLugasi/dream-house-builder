/**
 * Where a family gathers to welcome a visitor: in the open part of the room, in sight, next to each other,
 * and never in a doorway. Pure; works on the map of the house (nav.ts).
 */
import type { Vec2 } from '../../model/types';
import type { NavGrid } from './nav';

export interface GatherDoor {
  center: Vec2;
  y: number;
  /** 0…1; a closed one hides what is behind it */
  open: number;
}

export interface GatherPlace {
  cell: number;
  /** room for raised and spread arms (else: a small wave) */
  roomy: boolean;
}

/** nobody stands closer than this to the middle of a door, m */
const DOOR = 1;
/** free ground around a body (its own half-width is counted already, see nav.ts BODY) */
const ROOMY = 0.5;
const ELBOW = 0.2;
const APART = 0.8;
const REACH = 5;

/** Places for up to `n` people around `me`, the best first. Fewer (or none) where there is no room. */
export function gather(nav: NavGrid, floor: number, part: number, me: Vec2 & { facing: number }, n: number, doors: readonly GatherDoor[], taken: readonly Vec2[] = []): GatherPlace[] {
  const start = nav.nearest(floor, me, 1, part);
  if (start < 0) return [];
  const y = nav.floors[floor].y;
  const near = doors.filter((d) => Math.abs(d.y - y) < 1.5 && Math.hypot(d.center.x - me.x, d.center.y - me.y) < REACH + 2);
  const walls = nav.floors[floor].walls.filter((w) => Math.min(w.a.x, w.b.x) < me.x + REACH && Math.max(w.a.x, w.b.x) > me.x - REACH && Math.min(w.a.y, w.b.y) < me.y + REACH && Math.max(w.a.y, w.b.y) > me.y - REACH);
  const seen = (p: Vec2): boolean =>
    !walls.some((w) => crosses(me, p, w.a, w.b)) &&
    // (through an open door is fine, and so is the door one stands in)
    !near.some((d) => d.open < 0.5 && Math.hypot(d.center.x - me.x, d.center.y - me.y) > 0.9 && offLine(d.center, me, p) < 0.45);
  const free: Array<{ cell: number; p: Vec2; a: number; roomy: boolean; cost: number }> = [];
  for (const { cell, way } of nav.spread(start, REACH)) {
    const p = nav.at(cell);
    const d = Math.hypot(p.x - me.x, p.y - me.y);
    // (what is near but far to walk to is behind something)
    if (d < 1.4 || way > d * 1.6 + 0.6) continue;
    if (near.some((q) => Math.hypot(q.center.x - p.x, q.center.y - p.y) < DOOR)) continue;
    if (!nav.roomy(cell, ELBOW)) continue;
    const a = Math.atan2(p.x - me.x, p.y - me.y);
    let turn = Math.abs(a - me.facing) % (Math.PI * 2);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    const roomy = nav.roomy(cell, ROOMY);
    free.push({ cell, p, a, roomy, cost: Math.abs(d - 2.3) + Math.max(0, turn - 0.5) * 1.6 + (roomy ? 0 : 1.8) });
  }
  free.sort((p, q) => p.cost - q.cost);
  const out: GatherPlace[] = [];
  const at: Vec2[] = [...taken];
  const angles: number[] = [];
  while (out.length < n) {
    // (nobody hides behind somebody else; sight is checked last, it costs the most)
    let best: (typeof free)[number] | null = null;
    let bc = Infinity;
    for (const f of free) {
      if (f.cost >= bc) break;
      if (at.some((o) => Math.hypot(o.x - f.p.x, o.y - f.p.y) < APART)) continue;
      const hidden = angles.some((a) => Math.abs(Math.atan2(Math.sin(a - f.a), Math.cos(a - f.a))) < 0.2) ? 1.5 : 0;
      if (f.cost + hidden >= bc || !seen(f.p)) continue;
      bc = f.cost + hidden;
      best = f;
    }
    if (!best) break;
    out.push({ cell: best.cell, roomy: best.roomy });
    at.push(best.p);
    angles.push(best.a);
  }
  return out;
}

const side = (a: Vec2, b: Vec2, p: Vec2): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const crosses = (a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
/** distance of a point from the line between two others */
function offLine(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
