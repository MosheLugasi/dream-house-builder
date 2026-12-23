/** Free ground out of doors: nothing stands there, no house, no road, no water. Pure. */
import { getFurniture, itemSize } from '../../catalog';
import { closestOnSegment } from '../geom';
import { getGraph, roomAt } from '../graph';
import type { RoadQuery } from '../roads/query';
import { toLocal, toSite, type Building, type FurnitureItem, type Site, type Vec2 } from '../types';

/** something on the ground, turned */
export interface Thing {
  p: Vec2;
  c: number;
  s: number;
  hw: number;
  hd: number;
}

/** no house is larger than this around its origin, m */
const HOUSE = 45;
const WET = /water|pool/;

/** Everything that stands out of doors within `reach` m of a place. */
export function thingsNear(site: Site, buildings: readonly Building[], at: Vec2, reach: number): Thing[] {
  const out: Thing[] = [];
  const mark = (f: FurnitureItem, p: Vec2, turn: number) => {
    if (Math.hypot(p.x - at.x, p.y - at.y) > reach) return;
    const def = getFurniture(f.catalogId);
    if (!def || def.mount === 'ceiling' || (def.walkable && !def.vehicle)) return;
    const size = itemSize(def, f);
    out.push({ p, c: Math.cos(turn), s: Math.sin(turn), hw: size.w / 2, hd: size.d / 2 });
  };
  for (const f of site.props) mark(f, f, f.rotation);
  for (const b of buildings) {
    const lvl = b.levels[0];
    if (!lvl || Math.hypot(b.x - at.x, b.y - at.y) > reach + HOUSE) continue;
    const graph = getGraph(lvl.walls);
    // (what is inside the house is behind its walls)
    for (const f of lvl.furniture) if (!roomAt(graph, f)) mark(f, toSite(b, f), b.rotation + f.rotation);
  }
  return out;
}

export const touches = (t: Thing, p: Vec2, room: number): boolean => {
  const dx = p.x - t.p.x;
  const dy = p.y - t.p.y;
  return Math.hypot(Math.max(0, Math.abs(dx * t.c + dy * t.s) - t.hw), Math.max(0, Math.abs(dy * t.c - dx * t.s) - t.hd)) < room;
};

/** Is there a clear circle of `room` m around a place? (Asked about places within `reach` m of `at`.) */
export function freeGround(site: Site, buildings: readonly Building[], roads: Pick<RoadQuery, 'kindAt'>, at: Vec2, reach: number): (p: Vec2, room: number) => boolean {
  const things = thingsNear(site, buildings, at, reach + 4);
  const houses = buildings.filter((b) => b.levels[0] && Math.hypot(b.x - at.x, b.y - at.y) < reach + HOUSE);
  const wet = site.areas.filter((a) => WET.test(a.finish));
  const dry = (p: Vec2) => !roads.kindAt(p.x, p.y) && !wet.some((a) => p.x > a.x0 && p.x < a.x1 && p.y > a.y0 && p.y < a.y1);
  return (p, room) => {
    if (Math.abs(p.x) + room > site.size || Math.abs(p.y) + room > site.size) return false;
    if (things.some((t) => touches(t, p, room)) || !dry(p)) return false;
    if (room > 0.6) for (let i = 0; i < 8; i++) if (!dry({ x: p.x + room * Math.cos((i * Math.PI) / 4), y: p.y + room * Math.sin((i * Math.PI) / 4) })) return false;
    return !houses.some((b) => {
      const l = toLocal(b, p);
      const { walls } = b.levels[0];
      return walls.some((w) => closestOnSegment(l, w.a, w.b).dist < w.thickness / 2 + room) || !!roomAt(getGraph(walls), l);
    });
  };
}

export interface PartySpot {
  at: Vec2;
  /** where the guests come from (each a clear way to `at`) */
  from: Vec2[];
}

/** half the ground a party needs, m */
export const PARTY = 3;

/** The nearest place for a party around somebody, rather in front of them; null: too crowded here. */
export function partySpot(site: Site, buildings: readonly Building[], roads: Pick<RoadQuery, 'kindAt'>, me: Vec2, look: Vec2, ok: (p: Vec2) => boolean = () => true): PartySpot | null {
  const free = freeGround(site, buildings, roads, me, 32);
  let best: { p: Vec2; cost: number } | null = null;
  const ahead = Math.atan2(look.y, look.x);
  for (let r = 4.5; r <= 18; r += 1.5) {
    for (let i = 0; i < 20; i++) {
      const turn = (i * Math.PI) / 10;
      const cost = r + 2.2 * (1 - Math.cos(turn));
      if (best && cost >= best.cost) continue;
      const p = { x: me.x + r * Math.cos(ahead + turn), y: me.y + r * Math.sin(ahead + turn) };
      if (free(p, PARTY) && ok(p)) best = { p, cost };
    }
  }
  if (!best) return null;
  const at = best.p;
  const ways: Array<{ p: Vec2; d: number }> = [];
  for (let i = 0; i < 16; i++) {
    const c = Math.cos((i * Math.PI) / 8);
    const s = Math.sin((i * Math.PI) / 8);
    let d = PARTY;
    while (d < 13 && free({ x: at.x + c * (d + 0.7), y: at.y + s * (d + 0.7) }, 0.35)) d += 0.7;
    ways.push({ p: { x: at.x + c * d, y: at.y + s * d }, d });
  }
  ways.sort((a, b) => b.d - a.d);
  return { at, from: ways.slice(0, 3).map((w) => w.p) };
}
