/**
 * One house as a file for a friend: the building and its garden, and nothing about the player. The file is written
 * from a list of known fields only; names are replaced by plain ones ("חדר ילדים"), the family stays at home.
 *
 * Opening a file is the other way round: it comes from outside, so a new building is made out of values that were
 * checked one by one (numbers in range, things that are in the catalog, words from a fixed list), with new ids.
 * Both ways run through the same `cleanHouse`, so what is written can always be read.
 */
import { clampSize, getFurniture } from '../catalog';
import { OPENINGS } from '../catalog/openings';
import { finishes } from '../materials/finishes';
import { BALCONY_STYLES, COVER_LABELS, RAILING_LABELS } from '../model/balcony';
import { frontSide, freePlot, wallBox, type Box } from '../model/freePlot';
import { getGraph, roomAt } from '../model/graph';
import { claimIds, projectIds } from '../model/ids';
import { roadQuery } from '../model/roads/query';
import { kindsFromItems, kindsFromName, ROOM_KINDS, roomKindInfo } from '../model/home/roomKind';
import { TEMPLATES } from '../model/templates';
import { houseFacts } from '../model/home/facts';
import {
  DEFAULT_LEVEL_HEIGHT,
  DEFAULT_WALL_THICKNESS,
  newId,
  toLocal,
  toSite,
  type Balcony,
  type Building,
  type FurnitureItem,
  type Level,
  type Opening,
  type Project,
  type Roof,
  type RoomStyle,
  type Vec2,
  type Wall,
} from '../model/types';

export const HOUSE_FORMAT = 'dream-house-builder-house';
/** bigger files are not even opened */
export const MAX_FILE = 4_000_000;
/** half the side of the ground a house may cover, m */
const REACH = 200;
/** no plot is looked for that is wider than this, m */
const WIDEST = 110;
/** per level, except `levels`, `garden` and `pieces` (wall pieces between crossings, of the whole house) */
const MOST = { levels: 12, walls: 300, openings: 400, furniture: 1200, rooms: 200, balconies: 60, garden: 150, pieces: 4000 };

export interface House {
  building: Building;
  /** the garden, in the building's own coordinates */
  garden: FurnitureItem[];
}

export const GIFT_NAME = 'בית במתנה';
const LEVEL_NAMES = ['קומת קרקע', 'קומה א׳', 'קומה ב׳', 'קומה ג׳', 'קומה ד׳', 'קומה ה׳', 'קומה ו׳', 'קומה ז׳'];
/** the names a room may have in a file: they say what it is for, never whose it is */
const ROOM_WORDS = new Set([...ROOM_KINDS.map((k) => k.name), 'שירותים', 'מסדרון', 'מרפסת', 'סלון ומטבח', 'סלון ופינת אוכל', 'מטבח ופינת אוכל', 'חדר הורים', 'חדר אורחים', 'חדר שינה הורים', 'חדר שינה ראשי', 'חדר מגורים', 'מבואה', 'כיתה א׳', 'כיתה ב׳', 'חדר מוזיקה ומשחק', 'ספרייה', 'מרכול', 'בית קפה', 'חנות']);

/** "החדר של נועה" → "חדר ילדים"; a name that says nothing about the room is left out. */
export function plainRoomName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  if (ROOM_WORDS.has(name)) return name;
  const [kind] = kindsFromName(name.slice(0, 60));
  return kind && roomKindInfo(kind).name;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const round = (v: number) => Math.round(v * 1e4) / 1e4;
function num(v: unknown, lo: number, hi: number): number | null {
  return typeof v === 'number' && v >= lo && v <= hi ? round(v) : null;
}
const numOr = (v: unknown, lo: number, hi: number, fallback: number): number => num(v, lo, hi) ?? fallback;
const point = (v: unknown): Vec2 | null => {
  if (!isRec(v)) return null;
  const x = num(v.x, -REACH, REACH);
  const y = num(v.y, -REACH, REACH);
  return x === null || y === null ? null : { x, y };
};
const recs = (v: unknown, most: number): Rec[] => (Array.isArray(v) ? v.slice(0, most).filter(isRec) : []);
const HEX = /^#[0-9a-f]{6}$/i;
const PAINT = /^paint:#[0-9a-f]{6}$/i;
const finish = (v: unknown): string | undefined => (typeof v === 'string' && (PAINT.test(v) || finishes.list.some((f) => f.id === v)) ? v : undefined);
const angle = (v: unknown): number => numOr(v, -100, 100, 0);
const own = (o: object, k: unknown): k is string => typeof k === 'string' && Object.hasOwn(o, k);

function cleanItem(r: Rec, id: string): FurnitureItem | null {
  const def = typeof r.catalogId === 'string' ? getFurniture(r.catalogId) : undefined;
  const at = point(r);
  if (!def || !at) return null;
  const f: FurnitureItem = { id, catalogId: def.id, x: at.x, y: at.y, rotation: angle(r.rotation), elevation: numOr(r.elevation, -2, 30, 0) };
  if (isRec(r.colors)) {
    const colors: Record<string, string> = {};
    for (const s of def.colors ?? []) {
      const c = Object.hasOwn(r.colors, s.key) ? r.colors[s.key] : undefined;
      if (typeof c === 'string' && HEX.test(c)) colors[s.key] = c;
    }
    if (Object.keys(colors).length) f.colors = colors;
  }
  if (isRec(r.size) && def.resize !== false) f.size = clampSize(def, r.size);
  if (r.mirror === true) f.mirror = true;
  if (Number.isInteger(r.liftTop) && num(r.liftTop, 0, MOST.levels) !== null) f.liftTop = r.liftTop as number;
  return f;
}

function cleanLevel(r: Rec, index: number, id: (prefix: string) => string): Level {
  const walls: Wall[] = [];
  const wallOf = new Map<unknown, Wall>();
  for (const w of recs(r.walls, MOST.walls)) {
    const a = point(w.a);
    const b = point(w.b);
    if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) < 0.01) continue;
    const wall: Wall = { id: id('w'), a, b, thickness: numOr(w.thickness, 0.02, 2, DEFAULT_WALL_THICKNESS) };
    walls.push(wall);
    if (typeof w.id === 'string' && !wallOf.has(w.id)) wallOf.set(w.id, wall);
  }
  const lengthOf = (w: Wall) => Math.hypot(w.a.x - w.b.x, w.a.y - w.b.y);
  const openings: Opening[] = [];
  for (const o of recs(r.openings, MOST.openings)) {
    const wall = wallOf.get(o.wallId);
    const def = OPENINGS.find((d) => d.id === o.style);
    if (!wall || !def) continue;
    const offset = num(o.offset, 0, lengthOf(wall) + 0.01);
    const width = num(o.width, 0.2, Math.min(30, lengthOf(wall) + 0.01));
    const height = num(o.height, 0.2, 10);
    if (offset === null || width === null || height === null) continue;
    openings.push({
      id: id('o'),
      wallId: wall.id,
      type: o.type === 'window' ? 'window' : 'door',
      style: def.id,
      offset,
      width,
      height,
      sill: numOr(o.sill, 0, 10, 0),
      ...(o.flipH === true ? { flipH: true } : {}),
      ...(o.flipV === true ? { flipV: true } : {}),
    });
  }
  const furniture: FurnitureItem[] = [];
  for (const f of recs(r.furniture, MOST.furniture)) {
    const item = cleanItem(f, id('f'));
    if (item) furniture.push(item);
  }
  const roomStyles: RoomStyle[] = [];
  for (const s of recs(r.roomStyles, MOST.rooms)) {
    const at = point(s.point);
    if (!at) continue;
    const name = plainRoomName(s.name);
    const floor = finish(s.floor);
    const wall = finish(s.wall);
    if (name || floor || wall) roomStyles.push({ id: id('rs'), point: at, ...(name ? { name } : {}), ...(floor ? { floor } : {}), ...(wall ? { wall } : {}) });
  }
  const balconies: Balcony[] = [];
  for (const b of recs(r.balconies, MOST.balconies)) {
    const wall = wallOf.get(b.wallId);
    const style = BALCONY_STYLES.find((s) => s.id === b.style);
    const offset = num(b.offset, -5, REACH);
    const width = num(b.width, 0.3, 40);
    const depth = num(b.depth, 0.1, 10);
    if (!wall || !style || offset === null || width === null || depth === null) continue;
    const out: Balcony = { id: id('bal'), wallId: wall.id, style: style.id, offset, width, depth };
    if (b.side === 1 || b.side === -1) out.side = b.side;
    if (own(RAILING_LABELS, b.railing)) out.railing = b.railing as Balcony['railing'];
    const rail = num(b.railingHeight, 0.3, 3);
    if (rail !== null) out.railingHeight = rail;
    if (typeof b.color === 'string' && HEX.test(b.color)) out.color = b.color;
    const floor = finish(b.floor);
    if (floor) out.floor = floor;
    if (own(COVER_LABELS, b.cover)) out.cover = b.cover as Balcony['cover'];
    if (typeof b.planters === 'boolean') out.planters = b.planters;
    if (isRec(b.wrap) && (b.wrap.end === 'a' || b.wrap.end === 'b')) {
      const length = num(b.wrap.length, 0.1, 40);
      if (length !== null) out.wrap = { end: b.wrap.end, length };
    }
    balconies.push(out);
  }
  return {
    id: id('lvl'),
    name: LEVEL_NAMES[index] ?? `קומה ${index}`,
    height: numOr(r.height, 1.8, 12, DEFAULT_LEVEL_HEIGHT),
    walls,
    openings,
    furniture,
    roomStyles,
    ...(balconies.length ? { balconies } : {}),
  };
}

const KINDS = ['house', 'school', 'shop', 'cafe', 'library'];
const ROOFS: ReadonlyArray<Roof['type']> = ['flat', 'gable', 'hip', 'shed', 'none'];

/** A new house out of the checked values of `raw`; null when there is no house in it. */
export function cleanHouse(raw: unknown, id: (prefix: string) => string): House | null {
  if (!isRec(raw) || !isRec(raw.building)) return null;
  const b = raw.building;
  const levels = recs(b.levels, MOST.levels).map((l, i) => cleanLevel(l, i, id));
  if (!levels.some((l) => l.walls.length || l.furniture.length)) return null;
  const roof = isRec(b.roof) ? b.roof : {};
  const building: Building = {
    id: id('bld'),
    name: TEMPLATES.some((t) => t.name === b.name) ? (b.name as string) : GIFT_NAME,
    kind: KINDS.find((k) => k === b.kind) ?? 'house',
    x: 0,
    y: 0,
    rotation: 0,
    exterior: finish(b.exterior) ?? 'stucco-white',
    defaultFloor: finish(b.defaultFloor) ?? 'oak-planks',
    defaultWall: finish(b.defaultWall) ?? 'paint:#f4f1ea',
    roof: {
      type: ROOFS.find((t) => t === roof.type) ?? 'flat',
      finish: finish(roof.finish) ?? 'roof-gravel',
      pitch: numOr(roof.pitch, 0, 80, 30),
      overhang: numOr(roof.overhang, 0, 5, 0.45),
    },
    levels,
  };
  const garden: FurnitureItem[] = [];
  for (const f of recs(raw.garden, MOST.garden)) {
    const item = cleanItem(f, id('p'));
    if (item && inGarden(item)) garden.push(item);
  }
  return { building, garden };
}

/** Cars, street lamps, signs and game things stay where they are. */
function inGarden(f: FurnitureItem): boolean {
  const def = getFurniture(f.catalogId);
  return !!def && !def.vehicle && def.category !== 'street' && def.category !== 'public' && !/^game-sign/.test(def.id);
}

/** Things on the map that belong to this house rather than to a neighbour, the street or a game. */
function gardenOf(b: Building, p: Pick<Project, 'site' | 'buildings'>): FurnitureItem[] {
  const boxes = p.buildings.map((q) => ({ b: q, box: wallBox(q) }));
  const away = (q: Building, box: Box | null, at: Vec2) => {
    if (!box) return Infinity;
    const l = toLocal(q, at);
    return Math.hypot(Math.max(box.x0 - l.x, 0, l.x - box.x1), Math.max(box.y0 - l.y, 0, l.y - box.y1));
  };
  const mine = boxes.find((q) => q.b.id === b.id)?.box ?? null;
  const roads = roadQuery(p.site);
  const out: Array<{ d: number; f: FurnitureItem }> = [];
  for (const { item, p: at, rotation } of houseFacts(b, p.site).garden) {
    // (what stands on the building's own ground floor plan, outdoors, goes with the building)
    if (b.levels[0].furniture.includes(item) || item.id.startsWith('v-') || !inGarden(item) || roads.kindAt(item.x, item.y)) continue;
    const d = away(b, mine, item);
    if (boxes.some((q) => q.b.id !== b.id && away(q.b, q.box, item) < d)) continue;
    out.push({ d, f: { ...item, x: at.x, y: at.y, rotation } });
  }
  return out
    .sort((x, y) => x.d - y.d)
    .slice(0, MOST.garden)
    .map((x) => x.f);
}

/** Walls that cross each other thousands of times would keep every visitor's computer busy. */
const tooBig = (h: House): boolean => h.building.levels.reduce((n, l) => n + getGraph(l.walls).edges.length, 0) > MOST.pieces;

/** "הממלכה של דני" is not a name for a file; when the furniture says what the room is for, that is its name there. */
function nameByFurniture(from: Level[], to: Level[]): void {
  from.forEach((l, i) => {
    const m = to[i];
    for (const s of l.roomStyles) {
      if (!s.name || plainRoomName(s.name)) continue;
      const graph = getGraph(m.walls);
      const room = roomAt(graph, s.point);
      if (!room) continue;
      const kinds = kindsFromItems(m.furniture.filter((f) => roomAt(graph, f) === room));
      if (kinds.length !== 1) continue;
      const name = roomKindInfo(kinds[0]).name;
      const at = { x: round(s.point.x), y: round(s.point.y) };
      const style = m.roomStyles.find((q) => q.point.x === at.x && q.point.y === at.y);
      if (style) style.name = name;
      else m.roomStyles.push({ id: `rn${i}-${m.roomStyles.length}`, point: at, name });
    }
  });
}

/** The text of the file (no names, no family, no place, no ids that tell when things were made). */
export function packHouse(b: Building, p: Pick<Project, 'site' | 'buildings'>): string {
  let n = 0;
  const house = cleanHouse({ building: b, garden: gardenOf(b, p) }, (prefix) => `${prefix}${++n}`);
  if (!house) throw new Error('הבית עוד ריק – בנו קיר ראשון ואז אפשר לתת אותו');
  // (never half a house)
  const most = Math.max(...b.levels.flatMap((l) => [l.walls.length / MOST.walls, l.openings.length / MOST.openings, l.furniture.length / MOST.furniture]));
  if (b.levels.length > MOST.levels || most > 1 || tooBig(house)) throw new Error('הבית הזה גדול מדי בשביל קובץ מתנה. אפשר לשמור את כל השכונה ב״גיבוי לקובץ״');
  nameByFurniture(b.levels, house.building.levels);
  return JSON.stringify({ format: HOUSE_FORMAT, version: 1, ...house });
}

/** Throws (in Hebrew) when it is not a house that can be opened. */
export function readHouse(raw: string): House {
  if (raw.length > MAX_FILE) throw new Error('הקובץ גדול מדי');
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('זה לא קובץ של בית');
  }
  if (!isRec(data) || data.format !== HOUSE_FORMAT) throw new Error('זה לא קובץ של בית');
  if (data.version !== 1) throw new Error('הבית נבנה בגרסה חדשה יותר של המשחק. רעננו את הדף ונסו שוב');
  const house = cleanHouse(data, newId);
  if (!house) throw new Error('בקובץ הזה אין בית');
  if (tooBig(house)) throw new Error('הבית בקובץ הזה גדול מדי');
  return house;
}

/** Free ground for a house, and everything as it stands there; null when there is no room. Changes nothing. */
export function settle(p: Pick<Project, 'site' | 'buildings'>, house: House, near: Vec2): { building: Building; props: FurnitureItem[] } | null {
  const building = structuredClone(house.building);
  const walls = wallBox(building) ?? { x0: 0, y0: 0, x1: 4, y1: 4 };
  const front = frontSide(building);
  // the garden comes along as far as there is ground for it
  for (const r of house.garden.length ? [9, 3, 0] : [0]) {
    const garden = house.garden.filter((f) => f.x > walls.x0 - r && f.x < walls.x1 + r && f.y > walls.y0 - r && f.y < walls.y1 + r);
    const box = { ...walls };
    // (what stands outdoors on the ground floor's plan belongs to the building and comes in any case)
    for (const f of [...garden, ...building.levels[0].furniture]) {
      if (f.x < walls.x0 - 12 || f.x > walls.x1 + 12 || f.y < walls.y0 - 12 || f.y > walls.y1 + 12) continue;
      box.x0 = Math.min(box.x0, f.x - 1);
      box.y0 = Math.min(box.y0, f.y - 1);
      box.x1 = Math.max(box.x1, f.x + 1);
      box.y1 = Math.max(box.y1, f.y + 1);
    }
    if (box.x1 - box.x0 > WIDEST || box.y1 - box.y0 > WIDEST) continue;
    const at = freePlot(p.site, p.buildings, box.x1 - box.x0, box.y1 - box.y0, near, front);
    if (!at) continue;
    building.rotation = at.rotation;
    const mid = toSite({ x: 0, y: 0, rotation: at.rotation }, { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 });
    building.x = round(at.x - mid.x);
    building.y = round(at.y - mid.y);
    claimIds(building, projectIds(p));
    return {
      building,
      props: garden.map((f) => {
        const q = toSite(building, f);
        return { ...f, id: newId('p'), x: round(q.x), y: round(q.y), rotation: round(f.rotation + building.rotation) };
      }),
    };
  }
  return null;
}
