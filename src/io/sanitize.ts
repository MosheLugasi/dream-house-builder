import { DEFAULT_LEVEL_HEIGHT, DEFAULT_WALL_THICKNESS, newId, type Building, type FurnitureItem, type Level, type Opening, type Project, type Roof, type RoomStyle, type SiteArea, type Vec2, type Wall } from '../model/types';
import { TERRAIN_SURFACES, type Terrain, type TerrainFeature, type TerrainRect } from '../model/terrain/types';

/**
 * A project read from a file may be damaged, edited by hand or made by another version. What does not hold
 * together is dropped and what is missing gets its usual value, so that one bad item never costs the whole
 * project (a project that crashes the game is saved in the browser and would crash it on every visit).
 * A sound project passes through unchanged.
 */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, lo = -1e5, hi = 1e5): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isPoint = (v: unknown): v is Vec2 => isRec(v) && num(v.x) && num(v.y);
const isLine = (v: unknown, n: number): v is Vec2[] => Array.isArray(v) && v.length >= n && v.every(isPoint);
const isRect = (v: unknown): v is TerrainRect => Array.isArray(v) && v.length === 4 && v.every((x) => num(x));

/** the records of a list that pass `ok` (the list itself when they all do) */
function keep<T>(list: unknown, ok: (r: Rec) => boolean): T[] {
  if (!Array.isArray(list)) return [];
  return (list.every((v) => isRec(v) && ok(v)) ? list : list.filter((v) => isRec(v) && ok(v))) as T[];
}
const fillNum = (r: Rec, key: string, value: number, lo?: number, hi?: number) => {
  if (!num(r[key], lo, hi)) r[key] = value;
};
const fillStr = (r: Rec, key: string, value: string) => {
  if (typeof r[key] !== 'string') r[key] = value;
};
/** an optional field that is not what it should be is taken away */
const drop = (r: Rec, key: string, type: 'string' | 'boolean') => {
  if (r[key] !== undefined && typeof r[key] !== type) delete r[key];
};
const withId = (r: Rec, prefix: string): true => {
  if (typeof r.id !== 'string' || !r.id) r.id = newId(prefix);
  return true;
};

/** Furniture and site props: a place and a catalog id; size, mirror, colours and the rest are optional. */
function items(list: unknown): FurnitureItem[] {
  return keep<FurnitureItem>(list, (f) => {
    if (typeof f.catalogId !== 'string' || !num(f.x) || !num(f.y)) return false;
    fillNum(f, 'rotation', 0);
    fillNum(f, 'elevation', 0);
    const sz = f.size;
    if (sz !== undefined) {
      if (!isRec(sz) || ![sz.w, sz.d, sz.h].every((v) => num(v, 0.006, 999))) delete f.size;
      else if (Object.keys(sz).length !== 3) f.size = { w: sz.w, d: sz.d, h: sz.h };
    }
    drop(f, 'mirror', 'boolean');
    if (f.colors !== undefined && !(isRec(f.colors) && Object.values(f.colors).every((c) => typeof c === 'string'))) delete f.colors;
    // lifts: the highest level served (optional, absent = top of the building)
    if (f.liftTop !== undefined && !(Number.isInteger(f.liftTop) && num(f.liftTop, 0, 99))) delete f.liftTop;
    return withId(f, 'f');
  });
}

function level(l: Rec, index: number): void {
  withId(l, 'lvl');
  fillStr(l, 'name', index ? `קומה ${index}` : 'קומת קרקע');
  fillNum(l, 'height', DEFAULT_LEVEL_HEIGHT, 1, 50);
  l.walls = keep<Wall>(l.walls, (w) => {
    if (!isPoint(w.a) || !isPoint(w.b)) return false;
    fillNum(w, 'thickness', DEFAULT_WALL_THICKNESS, 0.01, 5);
    return withId(w, 'w');
  });
  l.openings = keep<Opening>(l.openings, (o) => {
    if (typeof o.wallId !== 'string' || !num(o.offset) || !num(o.width, 0.01, 1000)) return false;
    if (o.type !== 'door' && o.type !== 'window') o.type = 'door';
    fillStr(o, 'style', '');
    fillNum(o, 'height', o.type === 'door' ? 2.1 : 1.2, 0.01, 100);
    fillNum(o, 'sill', o.type === 'door' ? 0 : 0.9, 0, 100);
    return withId(o, 'o');
  });
  l.furniture = items(l.furniture);
  l.roomStyles = keep<RoomStyle>(l.roomStyles, (s) => {
    if (!isPoint(s.point)) return false;
    for (const k of ['name', 'floor', 'wall']) drop(s, k, 'string');
    return withId(s, 'rs');
  });
}

const ROOFS: readonly unknown[] = ['flat', 'gable', 'hip', 'shed', 'none'] satisfies Roof['type'][];

/** Buildings; one without any level left is dropped. */
export function cleanBuildings(list: unknown): Building[] {
  return keep<Building>(list, (b) => {
    b.levels = keep<Level>(b.levels, () => true);
    if (!(b.levels as Level[]).length) return false;
    withId(b, 'bld');
    fillStr(b, 'name', 'הבית שלי');
    drop(b, 'kind', 'string');
    // who lives here (optional, within v2)
    if (b.family !== undefined && !(typeof b.family === 'string' && /^[a-z0-9-]{1,40}$/.test(b.family))) delete b.family;
    for (const k of ['x', 'y', 'rotation']) fillNum(b, k, 0);
    fillStr(b, 'exterior', 'stucco-white');
    fillStr(b, 'defaultFloor', 'oak-planks');
    fillStr(b, 'defaultWall', 'paint:#f4f1ea');
    const roof = (isRec(b.roof) ? b.roof : (b.roof = {})) as Rec;
    if (!ROOFS.includes(roof.type)) roof.type = 'flat';
    fillStr(roof, 'finish', 'roof-gravel');
    fillNum(roof, 'pitch', 30, 0, 80);
    fillNum(roof, 'overhang', 0.45, 0, 20);
    (b.levels as unknown as Rec[]).forEach(level);
    return true;
  });
}

const FEATURES: Record<TerrainFeature['kind'], (f: Rec) => boolean> = {
  hill: (f) => num(f.x) && num(f.y) && num(f.rx, 0.1) && num(f.ry, 0.1) && num(f.h),
  ridge: (f) => isLine(f.pts, 2) && num(f.w, 0.1) && num(f.h),
  flat: (f) => isLine(f.poly, 3) && num(f.h) && num(f.soft, 0),
  lake: (f) => isLine(f.poly, 3) && num(f.level) && num(f.depth, 0) && (f.islands === undefined || (Array.isArray(f.islands) && f.islands.every((p) => isLine(p, 3)))),
  stream: (f) => isLine(f.pts, 2) && num(f.w, 0.01) && num(f.depth, 0),
  path: (f) => isLine(f.pts, 2) && num(f.w, 0.01) && typeof f.surface === 'string',
  patch: (f) => isLine(f.poly, 3) && TERRAIN_SURFACES.includes(f.surface as never),
  forest: (f) => isLine(f.poly, 3) && num(f.density, 0, 1000) && typeof f.trees === 'string',
};

/** The open country; undefined when it is not the expected shape. */
function terrain(t: unknown): Terrain | undefined {
  if (!isRec(t) || !Array.isArray(t.features) || !Array.isArray(t.keep) || !num(t.margin, 0.1) || !num(t.roll)) return undefined;
  if (!num(t.seed, -Infinity, Infinity)) t.seed = 1;
  if (!t.keep.every(isRect)) t.keep = t.keep.filter(isRect);
  if (t.caps !== undefined) t.caps = keep(t.caps, (c) => isRect(c.r) && num(c.h));
  if (t.snowLine !== undefined && !num(t.snowLine)) delete t.snowLine;
  t.features = keep(t.features, (f) => {
    const ok = typeof f.kind === 'string' && Object.hasOwn(FEATURES, f.kind) && FEATURES[f.kind as TerrainFeature['kind']](f);
    if (ok && ['lake', 'stream', 'path', 'forest'].includes(f.kind as string)) withId(f, 'ter');
    return ok;
  });
  return t as unknown as Terrain;
}

/** The neighbourhood without its street network (`sanitizeStreets`). */
export function cleanSite(raw: unknown): Project['site'] {
  const site = isRec(raw) ? raw : {};
  fillStr(site, 'ground', 'grass');
  site.size = num(site.size, 0) ? Math.max(site.size, 150) : 150;
  const isCell = (c: unknown) => Array.isArray(c) && c.length === 2 && c.every((v) => Number.isInteger(v) && num(v, -1000, 1000));
  if (!Array.isArray(site.roads)) site.roads = [];
  else if (!site.roads.every(isCell)) site.roads = site.roads.filter(isCell);
  site.areas = keep<SiteArea>(site.areas, (a) => {
    if (![a.x0, a.y0, a.x1, a.y1].every((v) => num(v))) return false;
    fillStr(a, 'finish', 'grass');
    return withId(a, 'ar');
  });
  site.props = items(site.props);
  if (site.terrain !== undefined) {
    const t = terrain(site.terrain);
    if (t) site.terrain = t;
    else delete site.terrain;
  }
  return site as unknown as Project['site'];
}

/** The project's own fields. */
export function cleanHeader(p: Rec): void {
  withId(p, 'prj');
  if (typeof p.name !== 'string' || !p.name.trim()) p.name = 'הבית שלי';
  const now = Date.now();
  fillNum(p, 'createdAt', now, 0, 1e15);
  fillNum(p, 'updatedAt', now, 0, 1e15);
}
