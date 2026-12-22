/**
 * Free ground for a new house: level, dry, with no building, road, park or anything else on it, near the houses
 * that are there and beside a street when there is one. Pure.
 */
import { getFurniture, itemSize } from '../catalog';
import { getOpeningDef } from '../catalog/openings';
import { PLOTS } from '../game/minigames/plots';
import { getGraph } from './graph';
import { roadQuery, siteReach } from './roads/query';
import { toSite, type Building, type Site, type Vec2 } from './types';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** side of a cell of the search, m */
const CELL = 2;
/** room left around the house, m */
const GAP = 2;

/** The box around a building's walls, in its own coordinates (null: no walls). */
export function wallBox(b: Pick<Building, 'levels'>): Box | null {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const l of b.levels) {
    for (const w of l.walls) {
      for (const p of [w.a, w.b]) {
        box.x0 = Math.min(box.x0, p.x);
        box.y0 = Math.min(box.y0, p.y);
        box.x1 = Math.max(box.x1, p.x);
        box.y1 = Math.max(box.y1, p.y);
      }
    }
  }
  return box.x0 < Infinity ? box : null;
}

/** Which way the front door looks, building-local (null: no door leads out). */
export function frontSide(b: Pick<Building, 'levels'>): Vec2 | null {
  const lvl = b.levels[0];
  if (!lvl) return null;
  const graph = getGraph(lvl.walls);
  for (const o of lvl.openings) {
    if (!(getOpeningDef(o.style)?.passable ?? o.type === 'door')) continue;
    const e = graph.edges.find((x) => x.wallId === o.wallId && o.offset >= x.u0 - 0.01 && o.offset <= x.u1 + 0.01);
    if (!e || e.posRoom < 0 === e.negRoom < 0) continue;
    const s = e.posRoom < 0 ? 1 : -1;
    // (the positive side of an edge is the left of its direction, see graph.ts)
    return { x: -e.dir.y * s, y: e.dir.x * s };
  }
  return null;
}

const cellKey = (i: number, j: number) => i * 100003 + j;

/** What stands on the ground, by cells. */
function occupied(site: Site, buildings: readonly Building[]): Set<number> {
  const out = new Set<number>();
  const mark = (x0: number, y0: number, x1: number, y1: number) => {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) out.add(cellKey(i, j));
  };
  for (const b of buildings) {
    const q = wallBox(b) ?? { x0: 0, y0: 0, x1: 8, y1: 8 };
    // (turned houses: point by point)
    for (let x = q.x0 - 1; x <= q.x1 + 2; x += CELL / 2) {
      for (let y = q.y0 - 1; y <= q.y1 + 2; y += CELL / 2) {
        const p = toSite(b, { x: Math.min(x, q.x1 + 1), y: Math.min(y, q.y1 + 1) });
        out.add(cellKey(Math.floor(p.x / CELL), Math.floor(p.y / CELL)));
      }
    }
  }
  for (const a of site.areas) mark(a.x0 + 0.01, a.y0 + 0.01, a.x1 - 0.01, a.y1 - 0.01);
  for (const f of site.props) {
    const def = getFurniture(f.catalogId);
    const r = def ? Math.min(12, Math.hypot(itemSize(def, f).w, itemSize(def, f).d) * 0.4) : 0.3;
    mark(f.x - r, f.y - r, f.x + r, f.y + r);
  }
  return out;
}

export interface FreePlot {
  /** where the middle of the house's box comes */
  x: number;
  y: number;
  /** quarter turns that bring the front door to the street */
  rotation: number;
}

/**
 * A free place for something of `w` × `d` metres, near `near`. `front`: the side its door is on (it is turned
 * to the street). null when there is none.
 */
export function freePlot(site: Site, buildings: readonly Building[], w: number, d: number, near: Vec2, front: Vec2 | null = null): FreePlot | null {
  const taken = occupied(site, buildings);
  const roads = roadQuery(site);
  const known = new Map<number, 0 | 1 | 2>();
  /** 0 = free, 1 = something is there, 2 = a road */
  const at = (i: number, j: number): 0 | 1 | 2 => {
    const key = cellKey(i, j);
    let v = known.get(key);
    if (v === undefined) {
      const x = (i + 0.5) * CELL;
      const y = (j + 0.5) * CELL;
      v = roads.kindAt(x, y) ? 2 : taken.has(key) || (roads.terrain && (roads.terrain.wildness(x, y) > 0 || roads.terrain.waterAt(x, y))) ? 1 : 0;
      known.set(key, v);
    }
    return v;
  };
  /** the house and the ground around it, turned by a quarter or not */
  const free = (x: number, y: number, hw: number, hd: number): boolean => {
    for (let i = Math.floor((x - hw) / CELL); i <= Math.floor((x + hw) / CELL); i++) for (let j = Math.floor((y - hd) / CELL); j <= Math.floor((y + hd) / CELL); j++) if (at(i, j)) return false;
    return true;
  };
  /** how far a street is on each side (the nearest wins), up to 24 m */
  const street = (x: number, y: number, hw: number, hd: number): { d: number; dir: Vec2 | null } => {
    let best = { d: 24, dir: null as Vec2 | null };
    for (const dir of [{ x: 0, y: 1 }, { x: 0, y: -1 }, { x: 1, y: 0 }, { x: -1, y: 0 }]) {
      const from = dir.x ? hw : hd;
      for (let t = 0; t < best.d; t += CELL) {
        const v = at(Math.floor((x + dir.x * (from + t)) / CELL), Math.floor((y + dir.y * (from + t)) / CELL));
        if (v === 2) best = { d: t, dir };
        if (v) break;
      }
    }
    return best;
  };
  const reach = siteReach(site);
  let best: { cost: number; x: number; y: number; dir: Vec2 | null; turned: boolean } | null = null;
  const STEP = CELL * 2;
  const x0 = Math.round(near.x / STEP) * STEP;
  const y0 = Math.round(near.y / STEP) * STEP;
  const rings = Math.ceil((reach + Math.max(Math.abs(near.x), Math.abs(near.y))) / STEP);
  for (let r = 0; r <= rings; r++) {
    // (what is further than the best cannot win any more)
    if (best && r * STEP > best.cost) break;
    for (let k = 0; k < Math.max(1, r * 8); k++) {
      const side = Math.floor(k / Math.max(1, r * 2));
      const t = -r + (k % Math.max(1, r * 2));
      const [di, dj] = side === 0 ? [t, -r] : side === 1 ? [r, t] : side === 2 ? [-t, r] : [-r, -t];
      const x = x0 + di * STEP;
      const y = y0 + dj * STEP;
      if (Math.abs(x) > reach || Math.abs(y) > reach) continue;
      const far = Math.hypot(x - near.x, y - near.y);
      if (best && far >= best.cost) continue;
      for (const turned of w === d ? [false] : [false, true]) {
        const hw = (turned ? d : w) / 2 + GAP;
        const hd = (turned ? w : d) / 2 + GAP;
        if (!free(x, y, hw, hd)) continue;
        const s = street(x, y, hw, hd);
        // a door on the wrong side of a long house: turned the other way it would look at the street
        const looks = !front || !s.dir || !!Math.round(front.x) === !!(turned ? s.dir.y : s.dir.x);
        const plot = PLOTS.some((p) => x + hw > p.x0 && x - hw < p.x0 + p.w && y + hd > p.y0 && y - hd < p.y0 + p.h);
        const cost = far + s.d * 1.5 + (looks ? 0 : 8) + (turned ? 1 : 0) + (plot ? 45 : 0);
        if (!best || cost < best.cost) best = { cost, x, y, dir: s.dir, turned };
      }
    }
  }
  if (!best) return null;
  let quarter = best.turned ? 1 : 0;
  if (front && best.dir) {
    // of the two ways round, the one with the door towards the street
    let most = -Infinity;
    for (const q of [quarter, quarter + 2]) {
      const a = (q * Math.PI) / 2;
      const v = (front.x * Math.cos(a) - front.y * Math.sin(a)) * best.dir.x + (front.x * Math.sin(a) + front.y * Math.cos(a)) * best.dir.y;
      if (v > most + 0.01) {
        most = v;
        quarter = q;
      }
    }
  }
  return { x: best.x, y: best.y, rotation: (quarter * Math.PI) / 2 };
}
