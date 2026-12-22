/**
 * "לרהט לי את החדר": furnishes a room by itself – picks pieces of one style that suit what the room is
 * for, arranges them like a person would (a bed with its night stands, a sofa that looks at the
 * television, a table with chairs), keeps doors free and leaves a way to everything. Pure: the plan in,
 * a list of ordinary furniture items out, which the player can then move, recolour or delete.
 */
import { getFurniture } from '../../catalog';
import { pointInPolygon } from '../geom';
import { getGraph, type Room } from '../graph';
import { kindsFromItems, kindsFromName, roomKindInfo, usesOf, type RoomKind } from '../home/roomKind';
import { styleOfRoom } from '../graph';
import type { FurnitureItem, Level, Vec2 } from '../types';
import { Layout, rng } from './layout';
import { art, ceilingLight, curtains, furnishKind, tvForSofa } from './recipes';
import { isFixture, itemsInRoom, roomSpace, WalkGrid } from './space';
import { finishesFor, getStyle } from './styles';

export { STYLES, getStyle, type FurnishStyle } from './styles';
export { itemsInRoom } from './space';
/** stairs, lifts, vehicles and pets are not furniture: they stay */
export const isFixtureId = (catalogId: string): boolean => isFixture(getFurniture(catalogId));

export interface FurnishOptions {
  kinds: RoomKind[];
  style: string;
  /** another number, another arrangement */
  seed: number;
  /** keep what the player has put there and add what is missing */
  keep: boolean;
}

export interface FurnishResult {
  /** new items */
  items: FurnitureItem[];
  /** ids of the items of the room that make way for them */
  removed: string[];
  /** Hebrew names of the essentials that found no place */
  missing: string[];
  floor: string;
  wall: string;
  score: number;
}

/** How many doors lead into a room, and does one of them come from outdoors. */
export function roomDoors(level: Level, room: Room): { count: number; entrance: boolean } {
  const rooms = getGraph(level.walls).rooms;
  let count = 0;
  let entrance = false;
  for (const o of level.openings) {
    const w = level.walls.find((q) => q.id === o.wallId);
    if (o.type !== 'door' || !w) continue;
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const u = { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len };
    const off = w.thickness / 2 + 0.1;
    const at = (side: number): Vec2 => ({ x: w.a.x + u.x * o.offset - u.y * off * side, y: w.a.y + u.y * o.offset + u.x * off * side });
    const mine = pointInPolygon(at(1), room.polygon);
    if (!mine && !pointInPolygon(at(-1), room.polygon)) continue;
    count++;
    const beyond = at(mine ? -1 : 1);
    if (!rooms.some((r) => pointInPolygon(beyond, r.polygon))) entrance = true;
  }
  return { count, entrance };
}
const doorsOf = (level: Level, room: Room): number => roomDoors(level, room).count;

/** Guess what a room is for: its name, then its contents, then its size and place in the house. */
export function guessKinds(level: Level, room: Room): RoomKind[] {
  const g = getGraph(level.walls);
  const taken = new Set(g.rooms.flatMap((r) => (r === room ? [] : [...kindsFromName(styleOfRoom(g, r, level.roomStyles)?.name), ...kindsFromItems(itemsInRoom(level, r))])));
  const area = room.area;
  const known = [...new Set([...kindsFromName(styleOfRoom(g, room, level.roomStyles)?.name), ...kindsFromItems(itemsInRoom(level, room))])];
  if (known.length) {
    // a big living room of a home that eats and cooks nowhere else is an open-plan one
    if (known.includes('living') && area > 26) for (const k of ['kitchen', 'dining'] as const) if (!known.includes(k) && !taken.has(k)) known.push(k);
    return known;
  }
  const doors = doorsOf(level, room);
  if (doors >= 3 && area < 12) return ['hall'];
  if (area < 8) {
    // of the small rooms, the one with a single door is the bathroom; the one you pass through is a corridor
    const nook = (r: Room): boolean => r !== room && r.area >= 1.8 && r.area < 8 && doorsOf(level, r) <= 1 && !styleOfRoom(g, r, level.roomStyles)?.name;
    if (taken.has('bathroom')) return [doors >= 2 ? 'hall' : area < 4.5 ? 'storage' : 'office'];
    if (doors >= 2 && g.rooms.some(nook)) return ['hall'];
    if (area < 1.8 || (area < 3.2 && g.rooms.some((r) => nook(r) && r.area >= 3.2))) return ['storage'];
    return ['bathroom'];
  }
  const biggest = g.rooms.every((r) => r.area <= area + 0.01);
  if (!taken.has('living') && (biggest || area > 20)) return area > 26 && !taken.has('kitchen') ? ['living', 'kitchen', 'dining'] : ['living'];
  if (!taken.has('kitchen') && area < 18) return ['kitchen'];
  if (!taken.has('bedroom')) return ['bedroom'];
  if (!taken.has('kids')) return ['kids'];
  return ['office'];
}

/** The order in which the parts of an open-plan room are laid out. */
const ORDER: RoomKind[] = ['kitchen', 'bedroom', 'kids', 'living', 'dining', 'bathroom', 'office', 'play', 'gym', 'laundry', 'hall', 'storage'];

export function furnishRoom(levels: readonly Level[], levelIndex: number, room: Room, opts: FurnishOptions): FurnishResult | null {
  const level = levels[levelIndex];
  if (room.area < 1) return null;
  const style = getStyle(opts.style);
  const inside = itemsInRoom(level, room);
  const kept = inside.filter((f) => opts.keep || isFixture(getFurniture(f.catalogId)));
  const removed = inside.filter((f) => !kept.includes(f)).map((f) => f.id);
  const kinds = ORDER.filter((k) => opts.kinds.includes(k));
  if (!kinds.length) return null;
  const finish = finishesFor(style, kinds.includes('living') ? 'living' : kinds[0]);

  const uses = new Map<string, FurnitureItem>();
  for (const f of kept) {
    const def = getFurniture(f.catalogId);
    if (def) for (const u of usesOf(def)) if (!uses.has(u)) uses.set(u, f);
  }
  const has = (u: string): boolean => uses.has(u);

  const sp = roomSpace(levels, levelIndex, room, kept);
  const grid = new WalkGrid(sp);
  let best: { L: Layout; missing: string[] } | null = null;
  const started = typeof performance !== 'undefined' ? performance.now() : 0;
  for (let i = 0; i < 14; i++) {
    const L = new Layout(sp, style, rng((opts.seed + 1) * 7919 + i * 104729), grid);
    const missing: string[] = [];
    const open: { kitchen?: Vec2; also: RoomKind[] } = { also: kinds.length > 1 ? kinds : [] };
    for (const k of kinds) missing.push(...furnishKind(L, k, room.area, has, open));
    // (a sofa that was there, looking at a bare wall)
    const sofa = uses.get('sofa');
    if (sofa && !has('tv') && kinds.includes('living')) tvForSofa(L, sofa);
    if (!best || L.total - missing.length * 2 > best.L.total - best.missing.length * 2) best = { L, missing };
    // a crowded or huge room must not freeze the page
    if (i >= 3 && typeof performance !== 'undefined' && performance.now() - started > 260) break;
  }
  const { L, missing } = best!;
  finishRoom(L, kinds, room.area, has, opts.keep);
  return { items: L.items, removed, missing, floor: finish.floor, wall: finish.wall, score: L.total };
}

/** Lamps, curtains and pictures once the furniture stands. */
function finishRoom(L: Layout, kinds: RoomKind[], area: number, has: (u: string) => boolean, keep: boolean): void {
  const cosy = kinds.some((k) => k === 'living' || k === 'bedroom' || k === 'kids' || k === 'dining' || k === 'office');
  if (!has('curtain') && cosy) curtains(L);
  if (!has('ceiling-lamp')) ceilingLight(L, area, kinds[0] === 'kids' ? 'kidCeiling' : 'ceiling');
  if (!has('art') || !keep) {
    if (kinds[0] === 'kids') art(L, 2, { wide: 'kidArt', small: 'kidArt' });
    else if (cosy || kinds.includes('hall')) art(L, area > 24 ? 3 : area > 9 ? 2 : 1);
  }
}

/** The name a nameless room gets when it is furnished. */
export function nameFor(kinds: RoomKind[], entrance = true): string {
  if (kinds.length === 1 && kinds[0] === 'hall' && !entrance) return 'מסדרון';
  const names = ORDER_NAME.filter((k) => kinds.includes(k)).map((k) => roomKindInfo(k).name);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}`;
}
const ORDER_NAME: RoomKind[] = ['living', 'kitchen', 'dining', 'bedroom', 'kids', 'office', 'play', 'gym', 'hall', 'bathroom', 'laundry', 'storage'];
