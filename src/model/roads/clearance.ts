import { getFurniture, itemSize } from '../../catalog';
import { placedBoxes } from '../../catalog/placed';
import type { FurnitureDef } from '../../catalog/types';
import { getGraph } from '../graph';
import { ROAD_CELL, toLocal, toSite, type Building, type FurnitureItem, type Site, type Vec2 } from '../types';
import { pointInPolygon, projectOnLine } from './geometry';
import { SOLID_DECK, type RoadHit, type RoadQuery } from './query';

/**
 * What stands on the carriageway of a road, and what to do about it when the road is built there:
 * plants make way, loose things are put down beside the road, and what is too big (or belongs to a
 * mini-game) stays and is reported – nothing of the player's is ever taken away.
 */
export interface RoadClearance {
  /** trees, bushes, flower beds… on the asphalt */
  plants: string[];
  /** things that fit beside the road, with their new place */
  aside: Array<{ id: string; x: number; y: number }>;
  /** things that stay in the way */
  stuck: string[];
  /** buildings the road runs through */
  buildings: string[];
  /** a road passes under another (or into its ramp) where there is no room for a car to pass */
  low: Vec2 | null;
}

export interface RoadScope {
  /** street edges (null = every street) */
  edges?: ReadonlySet<string>;
  /** grid cells "i,j" */
  cells?: ReadonlySet<string>;
}

const PLANTS = /^(tree|bush|hedge|flower-bed|lake-reeds)$|^tree-|-tree$/;
/** longer than this is not put aside by itself, m */
const LOOSE_MAX = 4.5;
/** nobody drives into anything lower than this, m */
const FLAT = 0.14;
const MARGIN = 0.25;

/** the solid footprint of a kind of item (see store/actions.ts#collisionFootprint; passed in: no import of the store here) */
export type Footprint = (def: FurnitureDef) => { w: number; d: number } | null;

/** Is a road of the scope at (x, y), where something between the heights y0 and y1 would be in the way? */
function roadAt(q: RoadQuery, scope: RoadScope, x: number, y: number, y1: number): RoadHit | 'cell' | null {
  if (scope.edges) {
    for (const h of q.hits(x, y)) {
      if (h.kind !== 'asphalt') continue;
      if (h.edge ? !scope.edges.has(h.edge.id) : !h.junction!.ends.some((e) => scope.edges!.has(e.edge.id))) continue;
      // under a high bridge there is room for whatever does not reach up to it
      if (h.z < SOLID_DECK || y1 > h.z - 0.9) return h;
    }
  }
  if (scope.cells?.has(`${Math.floor(x / ROAD_CELL)},${Math.floor(y / ROAD_CELL)}`)) {
    const k = q.kindAt(x, y);
    if (k === 'asphalt') return 'cell';
  }
  return null;
}

export function roadClearance(site: Site, buildings: readonly Building[], q: RoadQuery, scope: RoadScope, footprint: Footprint): RoadClearance {
  const out: RoadClearance = { plants: [], aside: [], stuck: [], buildings: [], low: null };
  const gone = new Set<string>();
  /** a building or something solid stands within r of a point (what is put aside goes to a free place) */
  const taken = (p: Vec2, r: number, self: string) =>
    buildings.some((b) => insideBuilding(b, p)) ||
    out.aside.some((a) => Math.hypot(a.x - p.x, a.y - p.y) < r + 0.8) ||
    site.props.some((o) => {
      if (o.id === self || gone.has(o.id) || Math.abs(o.x - p.x) > 40 || Math.abs(o.y - p.y) > 40) return false;
      const d = getFurniture(o.catalogId);
      const base = d && footprint(d);
      if (!d || !base || itemSize(d, o).h < FLAT) return false;
      return placedBoxes(d, o, base).some((b) => {
        const c = Math.cos(o.rotation);
        const s = Math.sin(o.rotation);
        const lx = (p.x - o.x) * c + (p.y - o.y) * s - b.x;
        const lz = -(p.x - o.x) * s + (p.y - o.y) * c - b.z;
        return Math.hypot(Math.max(0, Math.abs(lx) - b.w / 2), Math.max(0, Math.abs(lz) - b.d / 2)) < r;
      });
    });
  for (const f of site.props) {
    const def = getFurniture(f.catalogId);
    if (!def) continue;
    const size = itemSize(def, f);
    if (size.h + f.elevation < FLAT || def.walkable) continue;
    const boxes = placedBoxes(def, f, footprint(def));
    let hit: RoadHit | 'cell' | null = null;
    for (const b of boxes) {
      const nx = Math.max(1, Math.ceil(b.w / 0.8));
      const nz = Math.max(1, Math.ceil(b.d / 0.8));
      for (let i = 0; i <= nx && !hit; i++) {
        for (let j = 0; j <= nz && !hit; j++) {
          const p = place(f, b.x + (i / nx - 0.5) * (b.w + MARGIN * 2), b.z + (j / nz - 0.5) * (b.d + MARGIN * 2));
          hit = roadAt(q, scope, p.x, p.y, f.elevation + b.h);
        }
      }
    }
    if (!hit) continue;
    if (PLANTS.test(f.catalogId)) {
      out.plants.push(f.id);
      gone.add(f.id);
      continue;
    }
    // (the things of the mini-games stand where the games look for them)
    const loose = (!f.id.startsWith('v-') || f.id.startsWith('v-roads-')) && Math.max(size.w, size.d) <= LOOSE_MAX;
    const solid = boxes.reduce((m, b) => Math.max(m, Math.hypot(b.w, b.d)), 0) / 2;
    const at = loose ? beside(q, f, size, solid, hit, taken) : null;
    if (at) {
      out.aside.push({ id: f.id, ...at });
      gone.add(f.id);
    }
    else out.stuck.push(f.id);
  }
  for (const b of buildings) if (crosses(q, scope, b)) out.buildings.push(b.id);
  if (scope.edges) out.low = lowPass(q, scope.edges);
  return out;
}

/** room a bus or a fire engine needs under a bridge, and the thickness of its deck, m */
const HEADROOM = 3.6;
const DECK = 0.9;

/** The first place where a road of the scope and another one cross neither at one height nor with room between them. */
function lowPass(q: RoadQuery, edges: ReadonlySet<string>): Vec2 | null {
  for (const id of edges) {
    const e = q.geom.edgeById.get(id);
    if (!e) continue;
    for (const p of e.body) {
      for (const h of q.hits(p.x, p.y)) {
        if (h.edge === e || h.kind === 'sidewalk') continue;
        const dz = Math.abs(h.z - p.z);
        if (dz > 0.6 && dz < HEADROOM + DECK) return { x: p.x, y: p.y };
      }
    }
  }
  return null;
}

const place = (f: FurnitureItem, lx: number, lz: number): Vec2 => {
  const c = Math.cos(f.rotation);
  const s = Math.sin(f.rotation);
  return { x: f.x + lx * c - lz * s, y: f.y + lx * s + lz * c };
};

/**
 * The nearest free spot beyond the sidewalk, straight across the road; lamps, signs and other thin things
 * may also stand on the sidewalk itself (null: none within reach). `solid`: radius of the solid part.
 */
function beside(q: RoadQuery, f: FurnitureItem, size: { w: number; d: number }, solid: number, hit: RoadHit | 'cell', taken: (p: Vec2, r: number, self: string) => boolean): Vec2 | null {
  const thin = solid < 0.6;
  const reach = (nx: number, ny: number) => {
    const c = Math.abs(nx * Math.cos(f.rotation) + ny * Math.sin(f.rotation));
    const s = Math.abs(-nx * Math.sin(f.rotation) + ny * Math.cos(f.rotation));
    return (size.w / 2) * c + (size.d / 2) * s + 0.3;
  };
  const r = thin ? solid + MARGIN + 0.1 : Math.hypot(size.w, size.d) / 2;
  const free = (p: Vec2) => {
    if (taken(p, r, f.id)) return false;
    for (let k = 0; k < 9; k++) {
      const a = (k * Math.PI) / 4;
      const x = p.x + (k < 8 ? Math.cos(a) * r : 0);
      const y = p.y + (k < 8 ? Math.sin(a) * r : 0);
      if (thin ? q.kindAt(x, y) === 'asphalt' || q.hits(x, y).some((h) => h.kind !== 'sidewalk') : q.hits(x, y).length || q.kindAt(x, y)) return false;
    }
    return true;
  };
  const tries: Array<{ p: Vec2; d: number }> = [];
  const add = (p: Vec2) => tries.push({ p: { x: +p.x.toFixed(2), y: +p.y.toFixed(2) }, d: Math.hypot(p.x - f.x, p.y - f.y) });
  if (hit === 'cell') {
    const i = Math.floor(f.x / ROAD_CELL);
    const j = Math.floor(f.y / ROAD_CELL);
    if (thin) for (const [u, v] of [[1, 1], [9, 1], [1, 9], [9, 9]]) add({ x: i * ROAD_CELL + u, y: j * ROAD_CELL + v });
    for (const more of [0, 1.5, 3, 5]) {
      add({ x: i * ROAD_CELL - reach(1, 0) - more, y: f.y });
      add({ x: (i + 1) * ROAD_CELL + reach(1, 0) + more, y: f.y });
      add({ x: f.x, y: j * ROAD_CELL - reach(0, 1) - more });
      add({ x: f.x, y: (j + 1) * ROAD_CELL + reach(0, 1) + more });
    }
  } else {
    for (const e of hit.edge ? [hit.edge] : hit.junction!.ends.map((n) => n.edge)) {
      const pr = projectOnLine(e.line, f.x, f.y);
      const a = e.line[pr.k];
      const b = e.line[pr.k + 1] ?? a;
      const cx = a.x + (b.x - a.x) * pr.t;
      const cy = a.y + (b.y - a.y) * pr.t;
      const nx = -a.ty;
      const ny = a.tx;
      for (const side of [1, -1]) {
        const edge = side > 0 ? e.spec.right : e.spec.left;
        const half = edge + e.spec.sidewalk + reach(nx, ny);
        if (thin && e.spec.sidewalk > 1) add({ x: cx + nx * side * (edge + 0.8), y: cy + ny * side * (edge + 0.8) });
        for (const more of [0, 1.5, 3, 5]) add({ x: cx + nx * side * (half + more), y: cy + ny * side * (half + more) });
      }
    }
  }
  tries.sort((a, b) => a.d - b.d);
  return tries.find((t) => t.d < 26 && free(t.p))?.p ?? null;
}

function insideBuilding(b: Building, p: Vec2): boolean {
  const l = toLocal(b, p);
  return b.levels.some((lvl) => {
    let inside = [Infinity, Infinity, -Infinity, -Infinity];
    for (const w of lvl.walls) {
      inside = [Math.min(inside[0], w.a.x, w.b.x), Math.min(inside[1], w.a.y, w.b.y), Math.max(inside[2], w.a.x, w.b.x), Math.max(inside[3], w.a.y, w.b.y)];
    }
    if (l.x < inside[0] - 0.3 || l.y < inside[1] - 0.3 || l.x > inside[2] + 0.3 || l.y > inside[3] + 0.3) return false;
    return getGraph(lvl.walls).rooms.some((r) => pointInPolygon(r.polygon, l.x, l.y));
  });
}

/** Does a road of the scope run through the walls or the rooms of a building? */
function crosses(q: RoadQuery, scope: RoadScope, b: Building): boolean {
  const lvl = b.levels[0];
  if (!lvl) return false;
  const top = b.levels.reduce((h, l) => h + l.height, 0) + 2;
  for (const w of lvl.walls) {
    const A = toSite(b, w.a);
    const B = toSite(b, w.b);
    const n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y)));
    for (let k = 0; k <= n; k++) if (roadAt(q, scope, A.x + ((B.x - A.x) * k) / n, A.y + ((B.y - A.y) * k) / n, top)) return true;
  }
  return false;
}


/** Does a building (its ground floor) reach into a rectangle of the site? */
export function buildingIn(b: Building, x0: number, y0: number, x1: number, y1: number): boolean {
  const inside = (p: Vec2) => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1;
  for (const w of b.levels[0]?.walls ?? []) {
    const A = toSite(b, w.a);
    const B = toSite(b, w.b);
    const n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y)));
    for (let k = 0; k <= n; k++) if (inside({ x: A.x + ((B.x - A.x) * k) / n, y: A.y + ((B.y - A.y) * k) / n })) return true;
  }
  return insideBuilding(b, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
}
