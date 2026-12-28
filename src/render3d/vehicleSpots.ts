import type { Sfx } from '../audio/types';
import type { VehicleSpec } from '../catalog/types';
import { closestOnSegment, pointInPolygon } from '../model/geom';
import type { Vec2 } from '../model/types';
import type { VehicleRig } from './characterTypes';
import type { WalkWorld } from './WalkController';
import { surfaceBlocks, surfaceTop } from './walkSurfaces';

/**
 * Pure helpers for vehicles in walk mode (no three.js, no DOM – unit tested):
 * where a summoned vehicle may appear, where a driver may step out, how the rider holds on and
 * which horn a vehicle has.
 */

/** the parts of the walk world the spot search reads */
export type SpotWorld = Pick<WalkWorld, 'walls' | 'boxes' | 'floors' | 'groundAt' | 'surfaces' | 'surfaceAt' | 'surfaceOwners'>;

/** a place for the walker (feet height y, facing = plan heading like `WalkController.facing`) */
export interface Spot {
  x: number;
  z: number;
  y: number;
  heading: number;
}

/** radius the walker needs to stand somewhere (a bit more than its collision radius) */
export const STAND_RADIUS = 0.26;
/** how far up / down from the vehicle's wheels a step-out may land without being a fall */
const STEP = 0.45;

const inRooms = (p: Vec2, rooms: Vec2[][]) => rooms.some((poly) => pointInPolygon(p, poly));

/** Is (x, z) inside a room of some building at about height y? */
export function insideBuilding(world: Pick<WalkWorld, 'floors'>, x: number, z: number, y: number): boolean {
  const p = { x, y: z };
  for (const f of world.floors) {
    for (const lv of f.levels) {
      if (Math.abs(lv.y - y) < 1.2 && inRooms(p, lv.rooms)) return true;
    }
  }
  return false;
}

/** Is (x, z) under any building (any level)? Vehicles never appear there. */
export function underBuilding(world: Pick<WalkWorld, 'floors'>, x: number, z: number): boolean {
  const p = { x, y: z };
  return world.floors.some((f) => f.levels.some((lv) => inRooms(p, lv.rooms)));
}

function isWater(world: SpotWorld, x: number, z: number, y: number): boolean {
  return world.surfaceAt?.(x, z, y) === 'water';
}

/**
 * Is a circle (feet at height y, body 1.4 m tall) clear of walls and solid boxes?
 * `ignore`: box ids that do not count (the vehicle itself, boxes replaced by surfaces).
 * `tall`: the height of a vehicle, that must pass under what hangs there too (an upper floor, a gate).
 */
export function circleFree(world: SpotWorld, x: number, z: number, r: number, y: number, ignore?: ReadonlySet<string>, tall = 0): boolean {
  const p = { x, y: z };
  for (const w of world.walls) {
    if (y < w.y0 - Math.max(0.15, tall) || y > w.y1 - 0.5) continue;
    if (w.openY !== undefined && Math.abs(y - w.openY) < 0.45) continue;
    const min = w.half + r;
    if (x < Math.min(w.a.x, w.b.x) - min || x > Math.max(w.a.x, w.b.x) + min) continue;
    if (z < Math.min(w.a.y, w.b.y) - min || z > Math.max(w.a.y, w.b.y) + min) continue;
    if (closestOnSegment(p, w.a, w.b).dist < min) return false;
  }
  for (const b of world.boxes) {
    const reach = b.hw + b.hd + r;
    if (Math.abs(x - b.x) > reach || Math.abs(z - b.y) > reach) continue;
    if (b.id !== undefined && (ignore?.has(b.id) || world.surfaceOwners?.has(b.id))) continue;
    if (y > b.y1 - 0.1 || y + Math.max(1.4, tall) < b.y0) continue;
    const c = Math.cos(-b.rotation);
    const s = Math.sin(-b.rotation);
    const rx = x - b.x;
    const rz = z - b.y;
    const lx = rx * c - rz * s;
    const lz = rx * s + rz * c;
    const dx = lx - Math.max(-b.hw, Math.min(b.hw, lx));
    const dz = lz - Math.max(-b.hd, Math.min(b.hd, lz));
    if (Math.hypot(dx, dz) < r) return false;
  }
  return true;
}

/** Does a wall (at height y) cut the straight line from a to b? */
export function wallBetween(world: Pick<WalkWorld, 'walls'>, a: Vec2, b: Vec2, y: number): boolean {
  for (const w of world.walls) {
    if (y < w.y0 - 0.15 || y > w.y1 - 0.5) continue;
    if (w.openY !== undefined && Math.abs(y - w.openY) < 0.45) continue;
    if (segmentsCross(a, b, w.a, w.b)) return true;
    // a thick wall touched at the end of the path
    if (closestOnSegment(b, w.a, w.b).dist < w.half) return true;
  }
  return false;
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** The floor under (x, z) for someone at height `from`: the ground or a standable surface (ramp, deck) at most `step` higher. */
export function floorAt(world: SpotWorld, x: number, z: number, from: number, step = STEP): number {
  const ground = world.groundAt(x, z);
  const top = surfaceTop(world.surfaces, x, z, from + step);
  return top && top.h > ground ? top.h : ground;
}

/** A vehicle footprint (heading = plan heading: +Z local points along (sin h, cos h)) as a row of circles: is it clear? */
export function footprintFree(world: SpotWorld, x: number, z: number, heading: number, w: number, d: number, y: number, ignore?: ReadonlySet<string>, tall = 0): boolean {
  const r = Math.max(0.2, w / 2);
  const n = Math.max(1, Math.ceil(d / (r * 1.6)));
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const span = Math.max(0, d / 2 - r);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : -span + (2 * span * i) / (n - 1);
    const cx = x + fx * t;
    const cz = z + fz * t;
    if (!circleFree(world, cx, cz, r, y + 0.05, ignore, tall)) return false;
    if (isWater(world, cx, cz, y)) return false;
    if (surfaceBlocks(world.surfaces, cx, cz, y, 0.05, Math.max(1.5, tall))) return false;
  }
  return true;
}

/**
 * Room to stand and drive along a heading, from `back` behind the middle to `ahead` in front of it: a row of
 * circles that follows the ground up and down ramps, so a slope is no obstacle but a wall, a hole or a kerb
 * higher than `step` is. `tall`: the vehicle's height (a truck does not fit under every ramp).
 */
export function driveRoom(world: SpotWorld, x: number, z: number, heading: number, w: number, back: number, ahead: number, y: number, ignore?: ReadonlySet<string>, step = 0.35, tall = 0): boolean {
  const r = Math.max(0.2, w / 2);
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  for (const dir of [1, -1]) {
    const reach = (dir > 0 ? ahead : back) - r;
    let floor = y;
    for (let t = 0; ; t = Math.min(reach, t + r * 0.7)) {
      const cx = x + fx * t * dir;
      const cz = z + fz * t * dir;
      const next = floorAt(world, cx, cz, floor, step);
      if (floor - next > step + 0.1) return false;
      floor = next;
      if (!circleFree(world, cx, cz, r, floor + 0.12, ignore, tall) || isWater(world, cx, cz, floor)) return false;
      if (surfaceBlocks(world.surfaces, cx, cz, floor, step, Math.max(1.5, tall))) return false;
      if (t >= reach) break;
    }
  }
  return true;
}

/** local (+X = the driver's side, +Z = forward) → plan, for a vehicle at (x, z) turned by `phi` (holder.rotation.y) */
export function vehicleToPlan(x: number, z: number, phi: number, lx: number, lz: number): Vec2 {
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  return { x: x + lx * c + lz * s, y: z - lx * s + lz * c };
}

export interface ExitQuery {
  /** the vehicle's holder position and rotation.y */
  x: number;
  z: number;
  y: number;
  phi: number;
  w: number;
  d: number;
  /** the rider's local z (the door) */
  riderZ: number;
  /** +1 = the driver gets out on local +X, −1 = on −X */
  side: 1 | -1;
}

/**
 * Where the driver steps out: next to the door first, then the other side, behind, in front, and
 * further away – never into a wall, a box, a car, water or a drop. Null if nothing is free nearby
 * (the caller then puts the walker next to the vehicle anyway).
 */
export function findExitSpot(world: SpotWorld, q: ExitQuery, ignore?: ReadonlySet<string>): Spot | null {
  const hw = q.w / 2;
  const hd = q.d / 2;
  const gap = STAND_RADIUS + 0.2;
  const cands: Array<[number, number]> = [];
  const along = [q.riderZ, q.riderZ - 0.5, q.riderZ + 0.5, 0, hd * 0.6, -hd * 0.6].map((z) => Math.max(-hd + 0.2, Math.min(hd - 0.2, z)));
  for (const side of [q.side, -q.side]) {
    for (const extra of [0, 0.35]) for (const z of along) cands.push([side * (hw + gap + extra), z]);
  }
  for (const x of [0, hw * 0.6, -hw * 0.6]) {
    cands.push([x, -(hd + gap)]);
    cands.push([x, hd + gap]);
  }
  // further out: a ring around the vehicle
  for (const ring of [0.8, 1.6, 2.6]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      cands.push([Math.sin(a) * (hw + gap + ring), Math.cos(a) * (hd + gap + ring)]);
    }
  }
  const center = { x: q.x, y: q.z };
  let fallback: Spot | null = null;
  for (const [lx, lz] of cands) {
    const p = vehicleToPlan(q.x, q.z, q.phi, lx, lz);
    const floor = floorAt(world, p.x, p.y, q.y);
    const drop = q.y - floor;
    if (floor - q.y > STEP) continue;
    if (isWater(world, p.x, p.y, floor)) continue;
    if (surfaceBlocks(world.surfaces, p.x, p.y, floor, 0.05, 1.5)) continue;
    if (!circleFree(world, p.x, p.y, STAND_RADIUS, floor, ignore)) continue;
    // never through a wall: from the door (inside the footprint) to the spot
    const door = vehicleToPlan(q.x, q.z, q.phi, Math.sign(lx) * Math.min(Math.abs(lx), hw * 0.5), Math.max(-hd, Math.min(hd, lz)) * 0.5);
    if (wallBetween(world, center, door, floor) || wallBetween(world, door, p, floor)) continue;
    const heading = Math.atan2(p.x - q.x, p.y - q.z);
    const spot = { x: p.x, z: p.y, y: floor, heading };
    if (drop > STEP) {
      // off the edge of a ramp deck: only if nothing better turns up
      fallback = fallback ?? spot;
      continue;
    }
    return spot;
  }
  return fallback;
}

export interface WaterQuery {
  /** where the walker stands / the clicked point */
  x: number;
  z: number;
  w: number;
  d: number;
  /** how deep the hull goes: the water must be deeper than this under all of it */
  draft: number;
  /** the heading to use when the boat fits right at (x, z) */
  heading: number;
  /** try exactly (x, z) first */
  exact?: boolean;
}

/**
 * Where a summoned boat appears: on the nearest water within `maxRadius` that is deep enough under the
 * whole hull and clear of piers, rocks and other boats, its bow pointing away from (x, z) (out from the
 * shore). `y` of the result is the water level. Null when there is no such water nearby.
 */
export function findWaterSpot(world: SpotWorld, water: (x: number, z: number) => { level: number; depth: number } | null, q: WaterQuery, maxRadius = 160): Spot | null {
  const fits = (x: number, z: number, heading: number): Spot | null => {
    const mid = water(x, z);
    if (!mid || mid.depth < q.draft + 0.1) return null;
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    // under the bow and the stern (with room to move) and both sides
    for (const [a, b] of [[0, q.d / 2 + 1], [0, -(q.d / 2 + 0.6)], [q.w / 2 + 0.5, 0], [-(q.w / 2 + 0.5), 0]]) {
      const w = water(x + fz * a + fx * b, z - fx * a + fz * b);
      if (!w || w.depth < q.draft) return null;
    }
    for (let t = -q.d / 2; t <= q.d / 2 + 1e-6; t += Math.max(0.5, q.w)) {
      if (!circleFree(world, x + fx * t, z + fz * t, q.w / 2 + 0.3, mid.level - 0.3)) return null;
    }
    if (surfaceTop(world.surfaces, x, z, mid.level + 2)) return null; // (under a pier)
    return { x, z, y: mid.level, heading };
  };
  if (q.exact) {
    const s = fits(q.x, q.z, q.heading);
    if (s) return s;
  }
  const STEP_R = 2.5;
  for (let r = q.exact ? STEP_R : 0; r <= maxRadius; r += STEP_R) {
    const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / STEP_R);
    for (let k = 0; k < n; k++) {
      // (the walker's facing first, then alternately to either side)
      const off = (Math.ceil(k / 2) * (k % 2 ? 1 : -1) * 2 * Math.PI) / n;
      const a = q.heading + off;
      const s = fits(q.x + Math.sin(a) * r, q.z + Math.cos(a) * r, r === 0 ? q.heading : a);
      if (s) return s;
    }
  }
  return null;
}

export interface SpawnQuery {
  /** how tall the vehicle is (a bus does not stand under a low ramp) */
  h?: number;
  /** where the walker stands / where the player clicked */
  x: number;
  z: number;
  y: number;
  /** the walker's facing (plan heading) */
  heading: number;
  w: number;
  d: number;
  /** try exactly (x, z) first (a clicked point on the map, the place of a vehicle being swapped) */
  exact?: boolean;
  /**
   * The vehicle belongs on a street (cars, buses, motorbikes): unless the walker already stands on one,
   * it appears on the nearest street within `ROAD_REACH`, facing along it with room to drive off, and
   * not in a yard or a garden it could not drive out of. `heading`: along the street (null = any).
   */
  road?: { on(x: number, z: number): boolean; heading(x: number, z: number): number | null };
}

/** how far away a street may be for a vehicle that belongs on one (`SpawnQuery.road`) */
export const ROAD_REACH = 45;

/**
 * Where a summoned vehicle appears: just in front of the walker, facing the same way; else turned or
 * a bit further around; if the walker is inside a building (or up on a floor), at the nearest free
 * place outdoors. Never inside a wall, a box, a building, water or on a ramp. Null if nothing is free
 * within `maxRadius`.
 */
export function findSpawnSpot(world: SpotWorld, q: SpawnQuery, maxRadius = 60): Spot | null {
  const hd = q.d / 2;
  const reach = Math.hypot(q.w / 2, hd);
  const fits = (x: number, z: number, heading: number): Spot | null => {
    if (underBuilding(world, x, z)) return null;
    // the whole footprint must be outdoors too (corners)
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    for (const t of [-hd, hd]) if (underBuilding(world, x + fx * t, z + fz * t)) return null;
    const ground = world.groundAt(x, z);
    // the ground (road / sidewalk) under the footprint must be about level
    const g1 = world.groundAt(x + fx * hd, z + fz * hd);
    const g2 = world.groundAt(x - fx * hd, z - fz * hd);
    if (Math.abs(g1 - ground) > 0.2 || Math.abs(g2 - ground) > 0.2) return null;
    if (!footprintFree(world, x, z, heading, q.w + 0.3, q.d + 0.3, ground, undefined, q.h)) return null;
    return { x, z, y: ground, heading };
  };
  // room to drive off: a few meters ahead are free (not nose to nose with a wall)
  const RUN = 4;
  const runway = (s: Spot): boolean => {
    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    const tip = { x: s.x + fx * (hd + RUN), y: s.z + fz * (hd + RUN) };
    if (underBuilding(world, tip.x, tip.y) || wallBetween(world, { x: s.x, y: s.z }, tip, s.y)) return false;
    return footprintFree(world, s.x + fx * (hd + RUN / 2 + 0.2), s.z + fz * (hd + RUN / 2 + 0.2), s.heading, q.w, RUN, s.y, undefined, q.h);
  };
  /** at a place: the first heading with room ahead, else (unless `need`) the first one that fits */
  const best = (x: number, z: number, hs: number[], need: boolean): Spot | null => {
    let first: Spot | null = null;
    for (const h of hs) {
      const s = fits(x, z, h);
      if (!s) continue;
      if (runway(s)) return s;
      first = first ?? s;
    }
    return need ? null : first;
  };
  const outside = !insideBuilding(world, q.x, q.z, q.y) && q.y - world.groundAt(q.x, q.z) < 0.6;
  const headings = [q.heading, q.heading + Math.PI / 2, q.heading - Math.PI / 2, q.heading + Math.PI];
  if (q.exact) {
    const s = best(q.x, q.z, headings, false);
    if (s) return s;
  }
  const road = q.road;
  if (road && !q.exact && !road.on(q.x, q.z)) {
    // the nearest street, along it, with room ahead (a yard behind the house is no place for a car)
    for (let r = 1.5; r <= ROAD_REACH; r += r < 12 ? 1 : 1.5) {
      const n = Math.max(12, Math.round((Math.PI * 2 * r) / 1.2));
      for (let i = 0; i < n; i++) {
        const k = (i % 2 ? 1 : -1) * Math.ceil(i / 2);
        const a = q.heading + (k / n) * Math.PI * 2;
        const x = q.x + Math.sin(a) * r;
        const z = q.z + Math.cos(a) * r;
        if (!road.on(x, z)) continue;
        const along = road.heading(x, z);
        const s = best(x, z, along === null ? headings : [along, along + Math.PI], true);
        if (s) return s;
      }
    }
  }
  if (outside && !q.exact) {
    // in front of the walker, then beside / behind, facing the walker's way first (with room to drive off)
    for (const need of [true, false]) {
      for (const dist of [hd + 0.9, hd + 1.8]) {
        for (const turn of [0, 0.5, -0.5, Math.PI / 2, -Math.PI / 2, Math.PI]) {
          const a = q.heading + turn;
          const x = q.x + Math.sin(a) * dist;
          const z = q.z + Math.cos(a) * dist;
          if (wallBetween(world, { x: q.x, y: q.z }, { x, y: z }, q.y)) continue;
          const s = best(x, z, turn === 0 ? headings : [q.heading, a, ...headings], need);
          if (s) return s;
        }
      }
    }
  }
  // rings further out (the nearest free place; outdoors only)
  for (let r = Math.max(1.5, reach * 0.6); r <= maxRadius; r += r < 12 ? 1 : 2) {
    const n = Math.max(12, Math.round((Math.PI * 2 * r) / 1.2));
    for (let i = 0; i < n; i++) {
      // start in front of the walker and alternate left / right
      const k = (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      const a = q.heading + (k / n) * Math.PI * 2;
      const s = best(q.x + Math.sin(a) * r, q.z + Math.cos(a) * r, headings, false);
      if (s) return s;
    }
  }
  return null;
}

/** The rider's grip / foot pegs relative to the rider point (the character's root), for `Character.setPose`. */
export function riderRig(spec: VehicleSpec): VehicleRig | undefined {
  const r = spec.rider;
  if (!r.hands && !r.feet) return undefined;
  const rel = (p?: { x: number; y: number; z: number }) => (p ? { x: p.x, y: p.y, z: p.z - r.z } : null);
  return { grip: rel(r.hands), pegs: rel(r.feet) };
}

/** H: which horn a vehicle has and how high it sounds */
/** The emoji on the "get in" button. */
export function vehicleIcon(def: { id: string; vehicle?: VehicleSpec }): string {
  const v = def.vehicle;
  if (!v) return '🚲';
  if (v.icon) return v.icon;
  if (v.aircraft) return v.aircraft.kind === 'helicopter' ? '🚁' : '✈️';
  if (v.boat) return v.boat.propulsion === 'sail' ? '⛵' : v.boat.propulsion === 'motor' ? '🚤' : '🛶';
  if (v.special === 'police') return v.kind === 'motorcycle' ? '🏍️' : '🚓';
  if (v.special === 'ambulance') return '🚑';
  if (v.special === 'fire') return '🚒';
  switch (v.kind) {
    case 'bicycle':
      return '🚲';
    case 'scooter':
      return /skate/.test(def.id) ? '🛹' : '🛴';
    case 'motorcycle':
    case 'quad':
      return '🏍️';
    case 'bus':
      return '🚌';
    case 'truck':
      return '🚚';
    case 'car':
      return /kart|sport/.test(def.id) ? '🏎️' : /taxi/.test(def.id) ? '🚕' : '🚗';
    case 'other':
      return /tractor/.test(def.id) ? '🚜' : '🚗';
  }
}

export function hornOf(spec: VehicleSpec): { sfx: Sfx; pitch: number } {
  switch (spec.kind) {
    case 'bus':
    case 'truck':
      return { sfx: 'bus-horn', pitch: spec.special === 'ice-cream' ? 1.25 : 1 };
    case 'bicycle':
    case 'scooter':
      return { sfx: 'bike-bell', pitch: 1 };
    case 'motorcycle':
      return { sfx: 'horn', pitch: spec.engine === 'vtwin' ? 1.05 : 1.35 };
    case 'quad':
      return { sfx: 'horn', pitch: 1.2 };
    default:
      return { sfx: 'horn', pitch: spec.engine === 'kart' || spec.engine === 'electric' ? 1.5 : 1 };
  }
}

/** human-powered vehicles count as cycling (stickers), the rest as driving */
export function pedalled(spec: VehicleSpec): boolean {
  return spec.kind === 'bicycle' || spec.kind === 'scooter';
}

/** motorbikes, bicycles and scooters lean into turns */
export function leans(spec: VehicleSpec): boolean {
  return spec.kind === 'bicycle' || spec.kind === 'scooter' || spec.kind === 'motorcycle';
}

/** the loop that the special equipment (Q) plays */
export function specialLoop(spec: VehicleSpec): 'siren-police' | 'siren-ambulance' | 'siren-fire' | 'ice-cream' | null {
  switch (spec.special) {
    case 'police':
      return 'siren-police';
    case 'ambulance':
      return 'siren-ambulance';
    case 'fire':
      return 'siren-fire';
    case 'ice-cream':
      return 'ice-cream';
    default:
      return null;
  }
}
