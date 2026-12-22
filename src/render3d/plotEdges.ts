import * as THREE from 'three';
import { getFurniture } from '../catalog';
import { finishes } from '../materials/finishes';
import { ROAD_CELL, toSite, type Building, type FurnitureItem, type Site, type Vec2 } from '../model/types';
import { makeItemHolder } from './ItemLayer';
import { roadQuery, SOLID_DECK } from '../model/roads/query';
import { MeshBuilder } from './MeshBuilder';
import { detailMaterial, frameBox, hash01, TRIM } from './facadeDetails';
import { itemBatches } from './StaticBatches';
import type { WalkBox } from './WalkController';

/** how far (m) from a home a sidewalk edge may be to get a garden wall */
const REACH = 8;
/** the wall runs this far past the house on both sides */
const BEYOND = 2.5;
/** centre line of the wall, inside the plot from the sidewalk's edge */
const INSET = 0.35;
const GATE = 1.5;
/** shorter stretches (between gaps) are left out: a lone stub of wall reads as debris */
const MIN_RUN = 1.2;

/** a wall's open end this close (m) to the plot's corner is carried round it */
const CORNER = 6;
/** neighbours' walls on one sidewalk this close (m) meet half-way */
const JOIN = 7;

interface Edge {
  a: Vec2;
  /** unit direction along the edge */
  d: Vec2;
  /** unit normal pointing away from the road (into the plot) */
  n: Vec2;
  length: number;
}

/**
 * The outer edges of the sidewalks: sides of road cells whose neighbour is not a road, joined into
 * straight lines where they continue from cell to cell.
 */
function sidewalkEdges(site: Site): Edge[] {
  const set = new Set(site.roads.map(([i, j]) => `${i},${j}`));
  const C = ROAD_CELL;
  const lines = new Map<string, { d: Vec2; n: Vec2; c: number; spans: [number, number][] }>();
  const add = (d: Vec2, n: Vec2, c: number, u: number) => {
    const key = `${d.x},${n.x},${n.y},${c}`;
    let l = lines.get(key);
    if (!l) lines.set(key, (l = { d, n, c, spans: [] }));
    l.spans.push([u, u + C]);
  };
  for (const [i, j] of site.roads) {
    if (!set.has(`${i},${j - 1}`)) add({ x: 1, y: 0 }, { x: 0, y: -1 }, j * C, i * C);
    if (!set.has(`${i},${j + 1}`)) add({ x: 1, y: 0 }, { x: 0, y: 1 }, (j + 1) * C, i * C);
    if (!set.has(`${i - 1},${j}`)) add({ x: 0, y: 1 }, { x: -1, y: 0 }, i * C, j * C);
    if (!set.has(`${i + 1},${j}`)) add({ x: 0, y: 1 }, { x: 1, y: 0 }, (i + 1) * C, j * C);
  }
  const out: Edge[] = [];
  for (const { d, n, c, spans } of lines.values()) {
    spans.sort((x, y) => x[0] - y[0]);
    let cur: [number, number] | null = null;
    const flush = () => {
      // (the line at offset c across the road's direction: n is ±the other axis)
      if (cur) out.push({ a: { x: d.x * cur[0] + Math.abs(n.x) * c, y: d.y * cur[0] + Math.abs(n.y) * c }, d, n, length: cur[1] - cur[0] });
    };
    for (const sp of spans) {
      if (cur && sp[0] <= cur[1] + 1e-6) cur[1] = Math.max(cur[1], sp[1]);
      else {
        flush();
        cur = [sp[0], sp[1]];
      }
    }
    flush();
  }
  return out;
}

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;

interface Span {
  e: Edge;
  /** wall line: points p with dot(p, e.n) = c */
  c: number;
  lo: number;
  hi: number;
  home: number;
}

/**
 * Low garden walls and hedges along the sidewalk in front of (and beside) the homes, with a gap at the
 * path to the front door – generated, not stored: the neighborhood's plots read as gardens instead of
 * lawns running into the street. The wall turns the plot's corner, and neighbours' walls on one street
 * meet half-way. Pieces are catalog items (stone wall / hedge). Nothing is placed where a prop already
 * stands on the line, or where a street of the network passes.
 */
export function plotEdgeItems(site: Site, buildings: readonly Building[]): FurnitureItem[] {
  const edges = sidewalkEdges(site);
  const roads = new Set(site.roads.map(([i, j]) => `${i},${j}`));
  const onRoad = (p: Vec2) => roads.has(`${Math.floor(p.x / ROAD_CELL)},${Math.floor(p.y / ROAD_CELL)}`);
  const homes: { b: Building; doors: Vec2[]; stone: boolean; catalogId: string; d: number; h: number; w: number }[] = [];
  const spans: Span[] = [];
  for (const b of buildings) {
    if ((b.kind ?? 'house') !== 'house' || !b.levels.length) continue;
    const ground = b.levels[0];
    const corners: Vec2[] = [];
    for (const w of ground.walls) corners.push(toSite(b, w.a), toSite(b, w.b));
    if (!corners.length) continue;
    // the front doors (to leave a gap for the path)
    const doors: Vec2[] = [];
    for (const o of ground.openings) {
      if (o.type !== 'door' || !/entrance/.test(o.style)) continue;
      const w = ground.walls.find((x) => x.id === o.wallId);
      if (!w) continue;
      const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
      doors.push(toSite(b, { x: w.a.x + ((w.b.x - w.a.x) / L) * o.offset, y: w.a.y + ((w.b.y - w.a.y) / L) * o.offset }));
    }
    const stone = /stone/.test(b.exterior) || hash01(b.id, 11) < 0.5;
    const catalogId = stone ? 'stone-wall' : 'hedge';
    const def = getFurniture(catalogId);
    if (!def) continue;
    const home = homes.length;
    homes.push({ b, doors, stone, catalogId, d: def.size.d, h: stone ? def.size.h : 0.95, w: def.size.w });
    // the stretch of each sidewalk line that runs along the house
    const mine: Span[] = [];
    for (const e of edges) {
      // distance from the house to the edge's line, on the plot's side
      const off = Math.min(...corners.map((p) => dot({ x: p.x - e.a.x, y: p.y - e.a.y }, e.n)));
      if (off < 0.5 || off > REACH) continue;
      const us = corners.map((p) => dot({ x: p.x - e.a.x, y: p.y - e.a.y }, e.d));
      const lo = Math.max(0, Math.min(...us) - BEYOND);
      const hi = Math.min(e.length, Math.max(...us) + BEYOND);
      // (in line coordinates: along d from the line's origin)
      const base = dot(e.a, e.d);
      if (hi - lo > 0.5) mine.push({ e, c: dot(e.a, e.n) + INSET, lo: base + lo, hi: base + hi, home });
    }
    // round the plot's corner where two of its walls nearly meet
    const hd = def.size.d / 2;
    for (const s1 of mine) {
      for (const s2 of mine) {
        if (s1 === s2 || Math.abs(dot(s1.e.d, s2.e.d)) > 1e-6) continue;
        const P = { x: s1.e.n.x * s1.c + s2.e.n.x * s2.c, y: s1.e.n.y * s1.c + s2.e.n.y * s2.c };
        if (onRoad(P)) continue;
        const u = dot(P, s1.e.d);
        const base = dot(s1.e.a, s1.e.d);
        if (u < base - 0.01 || u > base + s1.e.length + 0.01) continue;
        const v = dot(P, s2.e.d);
        const vb = dot(s2.e.a, s2.e.d);
        if (v < vb - 0.01 || v > vb + s2.e.length + 0.01) continue;
        const gap1 = Math.max(s1.lo - u, u - s1.hi, 0);
        const gap2 = Math.max(s2.lo - v, v - s2.hi, 0);
        if (gap1 > CORNER || gap2 > CORNER) continue;
        // the first of the two runs through the corner, the other stops at its face
        const first = dot(s1.e.d, { x: 1, y: 0 }) !== 0;
        const out = first ? hd : -hd;
        if (u > (s1.lo + s1.hi) / 2) s1.hi = u + out;
        else s1.lo = u - out;
      }
    }
    spans.push(...mine);
  }
  // neighbours on one street: meet half-way
  for (const e of edges) {
    const on = spans.filter((s) => s.e === e).sort((x, y) => x.lo - y.lo);
    for (let i = 0; i + 1 < on.length; i++) {
      const a = on[i];
      const b = on[i + 1];
      if (a.home === b.home || b.lo - a.hi > JOIN || b.lo < a.hi) continue;
      const mid = (a.hi + b.lo) / 2;
      a.hi = mid - 0.02;
      b.lo = mid + 0.02;
    }
  }
  const streets = site.streets?.edges.length ? roadQuery(site) : null;
  const out: FurnitureItem[] = [];
  const count = homes.map(() => 0);
  for (const { e, c, lo, hi, home } of spans) {
    const { b, doors, stone, catalogId, d, h, w } = homes[home];
    // point on the line at coordinate u
    const P = (u: number): Vec2 => ({ x: e.d.x * u + e.n.x * c, y: e.d.y * u + e.n.y * c });
    // gaps: the path to each front door, and wherever a prop stands on the line
    const gaps: [number, number][] = [];
    for (const dp of doors) {
      if (dot(dp, e.n) - c > REACH + 2) continue;
      const u = dot(dp, e.d);
      gaps.push([u - GATE / 2, u + GATE / 2]);
    }
    for (const p of site.props) {
      const pd = getFurniture(p.catalogId);
      if (!pd) continue;
      const r = Math.max(pd.size.w, pd.size.d) / 2;
      if (Math.abs(dot(p, e.n) - c) > r + 0.3) continue;
      const u = dot(p, e.d);
      gaps.push([u - r - 0.1, u + r + 0.1]);
    }
    if (streets) {
      for (let u = lo; u <= hi; u += 0.5) {
        const q = P(u);
        if (streets.hits(q.x, q.y).some((x) => x.z < SOLID_DECK)) gaps.push([u - 0.6, u + 0.6]);
      }
    }
    gaps.sort((x, y) => x[0] - y[0]);
    // runs between the gaps, cut into pieces about one catalog item long
    const runs: [number, number][] = [];
    let from = lo;
    for (const [g0, g1] of gaps) {
      if (g1 <= from || g0 >= hi) continue;
      if (g0 - from >= MIN_RUN) runs.push([from, g0]);
      from = Math.max(from, g1);
    }
    if (hi - from >= MIN_RUN) runs.push([from, hi]);
    const rot = Math.atan2(e.d.y, e.d.x);
    for (const [r0, r1] of runs) {
      const pieces = Math.max(1, Math.round((r1 - r0) / w));
      const len = (r1 - r0) / pieces;
      for (let i = 0; i < pieces; i++) {
        const m = P(r0 + (i + 0.5) * len);
        out.push({
          id: `plot:${b.id}:${count[home]++}`,
          catalogId,
          x: m.x,
          y: m.y,
          rotation: rot,
          elevation: 0,
          size: { w: len + (stone ? 0.004 : 0.02), d, h },
        });
      }
    }
  }
  return out;
}

/** The dressed-stone finish of a garden wall: the house's own stone, or Jerusalem stone. */
const wallStone = (b: Building | undefined): string => (b && /stone/.test(b.exterior) ? b.exterior : 'jerusalem-stone');

/**
 * Keeps the generated garden walls in the scene. Hedges are catalog items (drawn through the shared
 * batches); the stone walls are plain boxes in the photographic stone finish with a light coping –
 * a few triangles a piece instead of the catalog wall's thousands of rounded stones (they line every
 * home, and the shadow map draws them a second time).
 */
export class PlotEdges {
  readonly group = new THREE.Group();
  /** solid boxes of the walls for walk mode (the walker and the physics collide with them) */
  boxes: WalkBox[] = [];
  private key: unknown[] = [];
  private ids: string[] = [];
  private walls: THREE.Group | null = null;

  /** Returns true when the walls changed. */
  update(site: Site, buildings: readonly Building[]): boolean {
    const key: unknown[] = [site.roads, site.streets, site.props];
    for (const b of buildings) key.push(b.id, b.x, b.y, b.rotation, b.kind, b.exterior, b.levels[0]?.walls, b.levels[0]?.openings);
    if (key.length === this.key.length && key.every((v, i) => v === this.key[i])) return false;
    this.key = key;
    this.clear();
    const mb = new MeshBuilder();
    for (const item of plotEdgeItems(site, buildings)) {
      const s = item.size!;
      this.boxes.push({ id:item.id, climbable:item.catalogId==='stone-wall', foliage: item.catalogId === 'hedge' ? 1 : undefined, x: item.x, y: item.y, hw: s.w / 2, hd: s.d / 2, rotation: item.rotation, y0: 0, y1: s.h });
      if (item.catalogId === 'stone-wall') {
        // u runs along the whole line, so the stone courses carry on from piece to piece
        const d = { x: Math.cos(item.rotation), y: Math.sin(item.rotation) };
        const u = item.x * d.x + item.y * d.y;
        const f = { p: { x: item.x - d.x * u, y: item.y - d.y * u }, d, n: { x: -d.y, y: d.x } };
        const hd = s.d / 2;
        const top = s.h - 0.07;
        frameBox(mb, wallStone(buildings.find((b) => b.id === item.id.split(':')[1])), f, u - s.w / 2, u + s.w / 2, -0.05, top, -hd + 0.03, hd - 0.03);
        frameBox(mb, TRIM, f, u - s.w / 2, u + s.w / 2, top, s.h, -hd, hd, true);
        continue;
      }
      const holder = makeItemHolder(item, { levelHeight: 2.7, rise: 3, lights: false });
      if (!holder) continue;
      holder.position.set(item.x, 0, item.y);
      holder.rotation.y = -item.rotation;
      this.group.add(holder);
      this.ids.push(item.id);
      itemBatches.current?.add(item.id, holder);
    }
    this.walls = mb.build((k) => detailMaterial(k) ?? finishes.material(k));
    this.group.add(this.walls);
    return true;
  }

  clear(): void {
    for (const id of this.ids) itemBatches.current?.remove(id);
    this.ids = [];
    this.boxes = [];
    this.walls?.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.walls = null;
    this.group.clear();
  }

  dispose(): void {
    this.clear();
  }
}
