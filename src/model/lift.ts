import { SLAB, type Level, type Vec2 } from './types';

/**
 * Lift (elevator) geometry shared by the catalog builder, the plan, the slab cuts, the hints and the
 * walk controller. Pure: no DOM, no three.js.
 *
 * Local frame like every catalog item: x across (-w/2 … w/2), z along (-d/2 … d/2), the DOOR on the
 * front (+z). A lift stands on one level (its base) and serves that level and the levels above it,
 * up to the top level of the building or `item.liftTop`. Its shaft cuts the slabs between the floors
 * it serves (like stairs cut the one above them). Placed lifts (slab cuts, editor hints) are in
 * model/liftPlan.ts.
 */
export type LiftType = 'home' | 'glass' | 'platform';

export interface LiftLayout {
  type: LiftType;
  w: number;
  d: number;
  /** thickness of the shaft walls (glass panes / fences for the open kinds) */
  wall: number;
  /** the door opening in the front wall: x range and height */
  door: { x0: number; x1: number; h: number };
  /** z of the plane of the landing doors (middle of the front wall) */
  front: number;
  /** the cabin (outer faces) and its height */
  cabin: { x0: number; x1: number; z0: number; z1: number; h: number };
  /** where people stand inside the cabin */
  inner: { x0: number; x1: number; z0: number; z1: number };
}

interface TypeParams {
  wall: number;
  /** door / gate width at most, and the room it leaves beside it */
  door: number;
  side: number;
  doorH: number;
  cabinH: number;
  /** room between the cabin and the front wall (door tracks) */
  gap: number;
}

const PARAMS: Record<LiftType, TypeParams> = {
  home: { wall: 0.1, door: 0.9, side: 0.3, doorH: 2.05, cabinH: 2.2, gap: 0.1 },
  glass: { wall: 0.06, door: 0.9, side: 0.45, doorH: 2.05, cabinH: 2.25, gap: 0.09 },
  platform: { wall: 0.05, door: 0.9, side: 0.16, doorH: 2.0, cabinH: 1.1, gap: 0.06 },
};

/** Default footprints and the range the player may resize them in (w along X, d along Z). */
export const LIFT_SIZES: Record<LiftType, { w: number; d: number; rw: [number, number]; rd: [number, number] }> = {
  home: { w: 1.4, d: 1.5, rw: [1.2, 2.0], rd: [1.3, 2.2] },
  glass: { w: 1.5, d: 1.5, rw: [1.3, 2.4], rd: [1.3, 2.4] },
  platform: { w: 1.2, d: 1.4, rw: [1.0, 1.6], rd: [1.2, 1.8] },
};

/** One storey of the catalog preview (thumbnails, the catalog list): no levels known. */
export const LIFT_PREVIEW_H = 2.6;

export function liftLayout(type: LiftType, w: number, d: number): LiftLayout {
  const p = PARAMS[type];
  const innerW = w - 2 * p.wall;
  const dw = Math.max(0.6, Math.min(p.door, innerW - p.side));
  const cx0 = -w / 2 + p.wall + 0.03;
  const cz0 = -d / 2 + p.wall + 0.03;
  const cz1 = d / 2 - p.wall - p.gap;
  const panel = type === 'platform' ? 0.02 : 0.045;
  return {
    type,
    w,
    d,
    wall: p.wall,
    door: { x0: -dw / 2, x1: dw / 2, h: p.doorH },
    front: d / 2 - p.wall / 2,
    cabin: { x0: cx0, x1: -cx0, z0: cz0, z1: cz1, h: p.cabinH },
    inner: { x0: cx0 + panel, x1: -cx0 - panel, z0: cz0 + panel, z1: cz1 - (type === 'platform' ? 0.02 : 0.03) },
  };
}

// ---- the floors a lift serves ----------------------------------------------------------------

/** The highest level a lift standing on `base` reaches in a building of `count` levels. */
export function liftTopLevel(base: number, count: number, liftTop?: number): number {
  const last = count - 1;
  if (base >= last) return base;
  if (liftTop === undefined || !Number.isFinite(liftTop)) return last;
  return Math.min(last, Math.max(base + 1, Math.round(liftTop)));
}

/** Level indices a lift standing on `base` serves (always starts with `base`). */
export function liftFloors(base: number, count: number, liftTop?: number): number[] {
  const top = liftTopLevel(base, count, liftTop);
  const out: number[] = [];
  for (let i = base; i <= top; i++) out.push(i);
  return out;
}

/** Heights of the served floors above the base floor (first = 0), from the storey heights. */
export function liftStops(levels: ReadonlyArray<Pick<Level, 'height'>>, base: number, liftTop?: number): number[] {
  const floors = liftFloors(base, levels.length, liftTop);
  const out: number[] = [];
  let y = 0;
  for (const i of floors) {
    out.push(Math.round(y * 1000) / 1000);
    y += levels[i].height + SLAB;
  }
  return out;
}

// ---- walk mode -------------------------------------------------------------------------------

export interface LiftWall {
  a: Vec2;
  b: Vec2;
  half: number;
}

/**
 * Barriers of the shaft in the local frame (Vec2.y = local z): the back and side walls and the two
 * jambs of the front are solid over the whole height; `door` is the landing door of each floor,
 * open only while that floor's doors are open.
 */
export function liftWalls(l: LiftLayout): { solid: LiftWall[]; door: LiftWall } {
  const hw = l.w / 2 - l.wall / 2;
  const hd = l.d / 2 - l.wall / 2;
  const half = Math.max(0.04, l.wall / 2);
  const p = (x: number, z: number): Vec2 => ({ x, y: z });
  const solid: LiftWall[] = [
    { a: p(-hw, -hd), b: p(hw, -hd), half },
    { a: p(-hw, -hd), b: p(-hw, hd), half },
    { a: p(hw, -hd), b: p(hw, hd), half },
  ];
  if (l.door.x0 > -hw + 0.02) solid.push({ a: p(-hw, l.front), b: p(l.door.x0, l.front), half });
  if (l.door.x1 < hw - 0.02) solid.push({ a: p(l.door.x1, l.front), b: p(hw, l.front), half });
  return { solid, door: { a: p(l.door.x0, l.front), b: p(l.door.x1, l.front), half } };
}

/** Is a local point (x, z) inside the cabin, where people stand? (`margin` shrinks the area) */
export function inCabin(l: LiftLayout, x: number, z: number, margin = 0): boolean {
  return x > l.inner.x0 + margin && x < l.inner.x1 - margin && z > l.inner.z0 + margin && z < l.inner.z1 + 0.04 - margin;
}

/** Is a local point in the doorway (doors that close on someone open again)? */
export function inDoorway(l: LiftLayout, x: number, z: number, reach = 0.32): boolean {
  return x > l.door.x0 - 0.12 && x < l.door.x1 + 0.12 && Math.abs(z - l.front) < reach;
}

/** Local point in front of the landing door of a floor (where to stand to call the lift). */
export function liftCallSpot(l: LiftLayout): { x: number; z: number } {
  return { x: 0, z: l.d / 2 + 0.45 };
}

