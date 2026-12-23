/**
 * Where to hang a picture: the wall one looks at, as near as possible to the point looked at, clear of doors,
 * windows, other things on the wall and tall furniture. Pure plan geometry, in the building's coordinates.
 */
import { getFurniture, itemSize } from '../catalog';
import { roomSpace, type Seg } from './furnish/space';
import { dot, sub } from './geom';
import { getGraph, roomAt } from './graph';
import type { Level, Vec2 } from './types';

export interface WallSpot {
  x: number;
  y: number;
  rotation: number;
  elevation: number;
}

/** pictures hang with their middle at this height */
const EYE = 1.5;
/** heights that are tried: eye level first, then over a sofa, over a sideboard, a little lower */
const HEIGHTS = [EYE, 1.65, 1.8, 1.95, 1.38];
/** farther walls are not "the wall in front of me" */
const REACH = 7;
/** no farther to the side than this from where one looks */
const ASIDE = 3;
const AIR = 0.06;

/** What stands or hangs in front of this wall: from–to along it, and its lowest and highest point. */
interface Block {
  t0: number;
  t1: number;
  lo: number;
  hi: number;
}

function blocks(level: Level, seg: Seg): Block[] {
  const out: Block[] = seg.gaps.map((g) => ({ t0: g.t0 - 0.05, t1: g.t1 + 0.05, lo: g.kind === 'door' ? 0 : g.sill - 0.05, hi: g.top + 0.05 }));
  for (const f of level.furniture) {
    const def = getFurniture(f.catalogId);
    if (!def || def.walkable || def.mount === 'ceiling' || def.pet || def.vehicle) continue;
    const s = itemSize(def, f);
    const r = sub(f, seg.a);
    const c = Math.abs(Math.cos(f.rotation) * seg.dir.x + Math.sin(f.rotation) * seg.dir.y);
    const k = Math.abs(-Math.sin(f.rotation) * seg.dir.x + Math.cos(f.rotation) * seg.dir.y);
    const along = (s.w * c + s.d * k) / 2;
    const deep = (s.w * k + s.d * c) / 2;
    const off = dot(r, seg.m);
    // (a hand's breadth from the wall is still "in front of the wall")
    if (off < -0.05 || off - deep > 0.35) continue;
    const t = dot(r, seg.dir);
    if (t + along < 0 || t - along > seg.len) continue;
    out.push({ t0: t - along, t1: t + along, lo: f.elevation, hi: f.elevation + s.h });
  }
  return out;
}

/** The free middle nearest to `t` for something `w` wide, or null. */
function nearest(taken: Block[], len: number, w: number, t: number): number | null {
  const half = w / 2 + AIR;
  const cands = [t, half, len - half];
  for (const b of taken) cands.push(b.t0 - half, b.t1 + half);
  let best: number | null = null;
  for (const c of cands) {
    if (c < half - 1e-6 || c > len - half + 1e-6) continue;
    if (taken.some((b) => c + half > b.t0 + 1e-6 && c - half < b.t1 - 1e-6)) continue;
    if (best === null || Math.abs(c - t) < Math.abs(best - t)) best = c;
  }
  return best;
}

/**
 * The place for a picture `size` big on the wall seen from `at` when looking along `look`; null when there is
 * no wall in front (outdoors) or no room on it.
 */
export function wallSpot(levels: readonly Level[], index: number, at: Vec2, look: Vec2, size: { w: number; h: number; d: number }): WallSpot | null {
  const level = levels[index];
  if (!level) return null;
  const room = roomAt(getGraph(level.walls), at);
  if (!room) return null;
  const n = Math.hypot(look.x, look.y) || 1;
  const dir = { x: look.x / n, y: look.y / n };
  let hit: { seg: Seg; t: number; far: number } | null = null;
  for (const seg of roomSpace(levels, index, room, []).segs) {
    const facing = -dot(dir, seg.m);
    if (facing < 0.05) continue;
    const far = dot(sub(at, seg.a), seg.m) / facing;
    if (far < 0 || far > REACH) continue;
    const t = dot(sub(at, seg.a), seg.dir) + dot(dir, seg.dir) * far;
    if (t < -0.02 || t > seg.len + 0.02) continue;
    if (!hit || far < hit.far) hit = { seg, t, far };
  }
  if (!hit) return null;
  const { seg, t } = hit;
  const all = blocks(level, seg);
  let best: { cost: number; t: number; mid: number } | null = null;
  for (const mid of HEIGHTS) {
    const lo = mid - size.h / 2;
    const hi = mid + size.h / 2;
    if (lo < 0.4 || hi > level.height - 0.12) continue;
    const c = nearest(all.filter((b) => b.lo < hi + AIR && b.hi > lo - AIR), seg.len, size.w, t);
    if (c === null || Math.abs(c - t) > ASIDE) continue;
    const cost = Math.abs(c - t) + 2 * Math.abs(mid - EYE);
    if (!best || cost < best.cost - 1e-6) best = { cost, t: c, mid };
  }
  if (!best) return null;
  const off = size.d / 2 + 0.005;
  return {
    x: seg.a.x + seg.dir.x * best.t + seg.m.x * off,
    y: seg.a.y + seg.dir.y * best.t + seg.m.y * off,
    rotation: Math.atan2(-seg.m.x, seg.m.y),
    elevation: Math.round((best.mid - size.h / 2) * 100) / 100,
  };
}
