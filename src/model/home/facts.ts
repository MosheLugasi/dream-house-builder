/**
 * What a house offers the people who live in it: its rooms and what they are for, beds and seats, the
 * garden, the ways in and up. Derived from the plan (pure), never stored.
 */
import { getFurniture } from '../../catalog';
import type { FurnitureDef } from '../../catalog/types';
import { getOpeningDef } from '../../catalog/openings';
import { pointInPolygon } from '../geom';
import { getGraph, roomAt, styleOfRoom, type Room } from '../graph';
import { buildingLifts } from '../liftPlan';
import { toLocal, type Building, type FurnitureItem, type Site, type Vec2 } from '../types';
import { kindsFromItems, kindsFromName, sleepsIn, usesOf, type ItemUse, type RoomKind } from './roomKind';

export interface ItemFact {
  item: FurnitureItem;
  def: FurnitureDef;
  uses: Set<ItemUse>;
  /** level it stands on; 0 outdoors */
  level: number;
  /** index into `rooms`, −1 = outdoors */
  room: number;
  /** building-local position (an item of the neighborhood map has site coordinates of its own) */
  p: Vec2;
  /** plan rotation in the building's frame */
  rotation: number;
}

export interface RoomFact {
  level: number;
  room: Room;
  name: string;
  kinds: RoomKind[];
  area: number;
  items: ItemFact[];
  windows: number;
  /** m² of glass */
  glass: number;
  /** people who can sleep here */
  sleeps: number;
  /** a door leads outdoors */
  exit: boolean;
}

export interface HouseFacts {
  building: Building;
  rooms: RoomFact[];
  /** in the garden: the building's own outdoor things and what stands near it on the map */
  garden: ItemFact[];
  floors: number;
  balconies: number;
  /** a door leads into the house */
  entrance: boolean;
  stairs: boolean;
  lift: boolean;
}

const HOUSE_REACH = 9;

/** Things on the neighborhood map near the house (its garden); cached, the map holds thousands. */
const nearCache = new WeakMap<readonly FurnitureItem[], Map<string, ItemFact[]>>();

function siteGarden(b: Building, site: Pick<Site, 'props'>, box: { x0: number; y0: number; x1: number; y1: number }): ItemFact[] {
  const key = [b.x, b.y, b.rotation, box.x0, box.y0, box.x1, box.y1].map((v) => v.toFixed(1)).join('|');
  let per = nearCache.get(site.props);
  if (!per) nearCache.set(site.props, (per = new Map()));
  const hit = per.get(key);
  if (hit) return hit;
  const out: ItemFact[] = [];
  for (const item of site.props) {
    const p = toLocal(b, item);
    if (p.x < box.x0 - HOUSE_REACH || p.x > box.x1 + HOUSE_REACH || p.y < box.y0 - HOUSE_REACH || p.y > box.y1 + HOUSE_REACH) continue;
    const def = getFurniture(item.catalogId);
    // the street's lamps, signs and cars are not the family's garden
    if (!def || def.vehicle || def.category === 'street' || def.category === 'public') continue;
    out.push({ item, def, uses: usesOf(def), level: 0, room: -1, p, rotation: item.rotation - b.rotation });
  }
  if (per.size > 8) per.clear();
  per.set(key, out);
  return out;
}

export function houseFacts(b: Building, site?: Pick<Site, 'props'>): HouseFacts {
  const rooms: RoomFact[] = [];
  const garden: ItemFact[] = [];
  let entrance = false;
  let balconies = 0;
  let stairs = false;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  b.levels.forEach((lvl, level) => {
    const graph = getGraph(lvl.walls);
    const from = rooms.length;
    balconies += lvl.balconies?.length ?? 0;
    for (const w of lvl.walls) {
      for (const p of [w.a, w.b]) {
        box.x0 = Math.min(box.x0, p.x);
        box.y0 = Math.min(box.y0, p.y);
        box.x1 = Math.max(box.x1, p.x);
        box.y1 = Math.max(box.y1, p.y);
      }
    }
    for (const room of graph.rooms) {
      rooms.push({ level, room, name: styleOfRoom(graph, room, lvl.roomStyles)?.name ?? '', kinds: [], area: room.area, items: [], windows: 0, glass: 0, sleeps: 0, exit: false });
    }
    // openings belong to the rooms on both sides of their wall
    for (const o of lvl.openings) {
      const passable = getOpeningDef(o.style)?.passable ?? o.type === 'door';
      const e = graph.edges.find((x) => x.wallId === o.wallId && o.offset >= x.u0 - 0.01 && o.offset <= x.u1 + 0.01);
      if (!e) continue;
      const outside = e.posRoom < 0 || e.negRoom < 0;
      for (const r of [e.posRoom, e.negRoom]) {
        if (r < 0) continue;
        const f = rooms[from + r];
        if (outside && passable) {
          f.exit = true;
          if (level === 0) entrance = true;
        }
        const glass = !passable || /glass|french/.test(o.style);
        if (outside && glass) {
          f.windows++;
          f.glass += o.width * o.height;
        }
      }
    }
    for (const item of lvl.furniture) {
      const def = getFurniture(item.catalogId);
      if (!def) continue;
      const room = roomAt(graph, item);
      const fact: ItemFact = { item, def, uses: usesOf(def), level, room: room ? from + room.index : -1, p: { x: item.x, y: item.y }, rotation: item.rotation };
      if (def.stair) stairs = true;
      if (room) {
        const f = rooms[from + room.index];
        f.items.push(fact);
        f.sleeps += sleepsIn(def);
      } else if (level === 0) garden.push(fact);
    }
  });
  for (const r of rooms) r.kinds = [...new Set([...kindsFromName(r.name), ...kindsFromItems(r.items.map((f) => f.item))])];
  if (site && box.x0 < Infinity) garden.push(...siteGarden(b, site, box));
  return { building: b, rooms, garden, floors: b.levels.length, balconies, entrance, stairs, lift: buildingLifts(b.levels).some((l) => l.top > l.base) };
}

/** All items indoors with a use. */
export const indoors = (h: HouseFacts, use: ItemUse): ItemFact[] => h.rooms.flatMap((r) => r.items.filter((f) => f.uses.has(use)));
export const outdoors = (h: HouseFacts, use: ItemUse): ItemFact[] => h.garden.filter((f) => f.uses.has(use));
export const roomsOfKind = (h: HouseFacts, ...kinds: RoomKind[]): RoomFact[] => h.rooms.filter((r) => r.kinds.some((k) => kinds.includes(k)));

/** Is a point (building-local) inside the outline of a level's rooms? */
export const insideHouse = (h: HouseFacts, level: number, p: Vec2): boolean => h.rooms.some((r) => r.level === level && pointInPolygon(p, r.room.polygon));
