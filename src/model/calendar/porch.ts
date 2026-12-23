/**
 * The front door of a building as a place to decorate: where it is, how wide, whether a canopy juts out over it,
 * and which spots beside it and in the yard before it are free. Pure.
 */
import { getOpeningDef } from '../../catalog/openings';
import { closestOnSegment } from '../geom';
import { getGraph } from '../graph';
import type { RoadQuery } from '../roads/query';
import { toLocal, toSite, type Building, type Site, type Vec2 } from '../types';
import { freeGround, thingsNear, touches } from './ground';

export interface Porch {
  building: string;
  /** the middle of the door on the outer face of the wall (site coordinates) */
  at: Vec2;
  /** outwards, a unit vector */
  out: Vec2;
  /** width and height of the door */
  w: number;
  top: number;
  /** the concrete canopy over it (render3d/facadeDetails.ts) */
  canopy: boolean;
  /** how far the wall goes on to the left and to the right, seen from outside, from the middle of the door */
  left: number;
  right: number;
  /** places for something small beside the door, seen from outside (metres to the right, metres out) */
  beside: Vec2[];
  /** a place for something 2.4 m wide in the yard (null: no room) */
  yard: Vec2 | null;
}

const DOORS_APART = 0.9;

/** Right of the door as seen from outside, plan coordinates. */
export const rightOf = (out: Vec2): Vec2 => ({ x: out.y, y: -out.x });
/** A place given as metres to the right and out, in site coordinates. */
export const porchPoint = (p: Pick<Porch, 'at' | 'out'>, x: number, z: number): Vec2 => ({ x: p.at.x + p.out.y * x + p.out.x * z, y: p.at.y - p.out.x * x + p.out.y * z });

export function porchOf(b: Building, site: Site, roads: Pick<RoadQuery, 'kindAt'>, others: readonly Building[] = []): Porch | null {
  const lvl = b.levels[0];
  if (!lvl) return null;
  const graph = getGraph(lvl.walls);
  const wallOf = new Map(lvl.walls.map((w) => [w.id, w]));
  const middle = (o: (typeof lvl.openings)[number]): Vec2 | null => {
    const w = wallOf.get(o.wallId);
    if (!w) return null;
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    return { x: w.a.x + ((w.b.x - w.a.x) * o.offset) / L, y: w.a.y + ((w.b.y - w.a.y) * o.offset) / L };
  };
  const isDoor = (o: (typeof lvl.openings)[number]) => getOpeningDef(o.style)?.passable ?? o.type === 'door';
  for (const o of lvl.openings) {
    if (!isDoor(o)) continue;
    const e = graph.edges.find((x) => x.wallId === o.wallId && o.offset >= x.u0 - 0.01 && o.offset <= x.u1 + 0.01);
    const mid = middle(o);
    if (!e || !mid || e.posRoom < 0 === e.negRoom < 0) continue;
    const s = e.posRoom < 0 ? 1 : -1;
    const n = { x: -e.dir.y * s, y: e.dir.x * s };
    const half = (wallOf.get(o.wallId)?.thickness ?? 0.2) / 2;
    const face = { x: mid.x + n.x * half, y: mid.y + n.y * half };
    const at = toSite(b, face);
    const far = toSite(b, { x: face.x + n.x, y: face.y + n.y });
    const out = { x: far.x - at.x, y: far.y - at.y };
    // does the edge run to the right or to the left?
    const r = rightOf(n);
    const along = e.dir.x * r.x + e.dir.y * r.y > 0;
    const back = o.offset - e.u0;
    const on = e.u1 - o.offset;
    const top = Math.min(o.sill + o.height, lvl.height);
    const porch: Porch = {
      building: b.id,
      at,
      out,
      w: o.width,
      top,
      canopy: o.type === 'door' && o.sill < 0.05 && top + 0.5 < lvl.height + 0.4,
      left: along ? back : on,
      right: along ? on : back,
      beside: [],
      yard: null,
    };
    const near = thingsNear(site, [b], at, 14);
    const doors = lvl.openings.filter(isDoor).map(middle);
    const clear = (x: number, z: number, room: number): boolean => {
      const p = porchPoint(porch, x, z);
      if (near.some((t) => touches(t, p, room))) return false;
      const l = toLocal(b, p);
      if (lvl.walls.some((w) => closestOnSegment(l, w.a, w.b).dist < w.thickness / 2 + room * 0.95)) return false;
      if (doors.some((d) => d && Math.hypot(d.x - l.x, d.y - l.y) < DOORS_APART + room * 0.4 && Math.hypot(d.x - mid.x, d.y - mid.y) > 0.1)) return false;
      const road = roads.kindAt(p.x, p.y);
      // (a door may open right onto the pavement)
      return !road || (z < 1 && road !== 'asphalt');
    };
    // as near to the door as possible, one place on each side; in front of the end of the wall at most
    for (const s of [1, -1]) {
      const spot = [0.62, 0.42, 1.1, 1.6, 2.1].map((d) => o.width / 2 + d).find((x) => x + 0.3 < Math.max(s > 0 ? porch.right : porch.left, o.width / 2 + 0.95) && clear(x * s, 0.4, 0.31));
      if (spot) porch.beside.push({ x: spot * s, y: 0.4 });
    }
    const ground = freeGround(site, others, roads, at, 10);
    search: for (const z of [2, 2.8, 3.6]) {
      for (const x of [2.7, -2.7, 3.6, -3.6, 4.5, -4.5]) {
        let free = true;
        for (const dx of [-1.1, 0, 1.1]) for (const dz of [-1.1, 0, 1.1]) free &&= clear(x + dx, z + dz, 0.35) && ground(porchPoint(porch, x + dx, z + dz), 0.35);
        if (!free) continue;
        porch.yard = { x, y: z };
        break search;
      }
    }
    return porch;
  }
  return null;
}
