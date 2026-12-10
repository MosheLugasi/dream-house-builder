import * as THREE from 'three';
import { getFurniture } from '../catalog';
import { ROAD_CELL, toSite, type Building, type FurnitureItem, type Site, type Vec2 } from '../model/types';
import { makeItemHolder } from './ItemLayer';
import { hash01 } from './facadeDetails';
import { itemBatches } from './StaticBatches';

/** how far (m) from a home a sidewalk edge may be to get a garden wall */
const REACH = 8;
/** the wall runs this far past the house on both sides */
const BEYOND = 2.5;
/** centre line of the wall, inside the plot from the sidewalk's edge */
const INSET = 0.35;
const GATE = 1.5;

interface Edge {
  a: Vec2;
  /** unit direction along the edge */
  d: Vec2;
  /** unit normal pointing away from the road (into the plot) */
  n: Vec2;
  length: number;
}

/** The outer edges of the sidewalks: sides of road cells whose neighbour is not a road. */
function sidewalkEdges(site: Site): Edge[] {
  const set = new Set(site.roads.map(([i, j]) => `${i},${j}`));
  const C = ROAD_CELL;
  const out: Edge[] = [];
  for (const [i, j] of site.roads) {
    if (!set.has(`${i},${j - 1}`)) out.push({ a: { x: i * C, y: j * C }, d: { x: 1, y: 0 }, n: { x: 0, y: -1 }, length: C });
    if (!set.has(`${i},${j + 1}`)) out.push({ a: { x: i * C, y: (j + 1) * C }, d: { x: 1, y: 0 }, n: { x: 0, y: 1 }, length: C });
    if (!set.has(`${i - 1},${j}`)) out.push({ a: { x: i * C, y: j * C }, d: { x: 0, y: 1 }, n: { x: -1, y: 0 }, length: C });
    if (!set.has(`${i + 1},${j}`)) out.push({ a: { x: (i + 1) * C, y: j * C }, d: { x: 0, y: 1 }, n: { x: 1, y: 0 }, length: C });
  }
  return out;
}

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;

/**
 * Low garden walls and hedges along the sidewalk in front of (and beside) the homes, with a gap at the
 * path to the front door – generated, not stored: the neighborhood's plots read as gardens instead of
 * lawns running into the street. Pieces are ordinary catalog items (stone wall / hedge) so they draw
 * through the shared batches. Nothing is placed where a prop already stands on the line.
 */
export function plotEdgeItems(site: Site, buildings: readonly Building[]): FurnitureItem[] {
  const edges = sidewalkEdges(site);
  const out: FurnitureItem[] = [];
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
    // the stretch of each sidewalk edge (one road cell long) that runs along the house
    const spans: { e: Edge; lo: number; hi: number }[] = [];
    for (const e of edges) {
      // distance from the house to the edge's line, on the plot's side
      const off = Math.min(...corners.map((p) => dot({ x: p.x - e.a.x, y: p.y - e.a.y }, e.n)));
      if (off < 0.5 || off > REACH) continue;
      const us = corners.map((p) => dot({ x: p.x - e.a.x, y: p.y - e.a.y }, e.d));
      const lo = Math.max(0, Math.min(...us) - BEYOND);
      const hi = Math.min(e.length, Math.max(...us) + BEYOND);
      // (in line coordinates: along d from the line's origin)
      const base = dot(e.a, e.d);
      if (hi - lo > 0.5) spans.push({ e, lo: base + lo, hi: base + hi });
    }
    let k = 0;
    for (const { e, lo, hi } of spans) {
      const c = dot(e.a, e.n) + INSET;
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
      gaps.sort((x, y) => x[0] - y[0]);
      // runs between the gaps, cut into pieces about one catalog item long
      const runs: [number, number][] = [];
      let from = lo;
      for (const [g0, g1] of gaps) {
        if (g1 <= from || g0 >= hi) continue;
        if (g0 - from > 0.4) runs.push([from, g0]);
        from = Math.max(from, g1);
      }
      if (hi - from > 0.4) runs.push([from, hi]);
      const rot = Math.atan2(e.d.y, e.d.x);
      for (const [r0, r1] of runs) {
        const pieces = Math.max(1, Math.round((r1 - r0) / def.size.w));
        const len = (r1 - r0) / pieces;
        for (let i = 0; i < pieces; i++) {
          const m = P(r0 + (i + 0.5) * len);
          out.push({
            id: `plot:${b.id}:${k++}`,
            catalogId,
            x: m.x,
            y: m.y,
            rotation: rot,
            elevation: 0,
            size: { w: len + (stone ? 0.004 : 0.02), d: def.size.d, h: stone ? def.size.h : 0.95 },
          });
        }
      }
    }
  }
  return out;
}

/** Keeps the generated garden walls in the scene (drawn through the shared batches). */
export class PlotEdges {
  readonly group = new THREE.Group();
  private key: unknown[] = [];
  private ids: string[] = [];

  /** Returns true when the walls changed. */
  update(site: Site, buildings: readonly Building[]): boolean {
    const key: unknown[] = [site.roads, site.props];
    for (const b of buildings) key.push(b.id, b.x, b.y, b.rotation, b.kind, b.exterior, b.levels[0]?.walls, b.levels[0]?.openings);
    if (key.length === this.key.length && key.every((v, i) => v === this.key[i])) return false;
    this.key = key;
    this.clear();
    for (const item of plotEdgeItems(site, buildings)) {
      const holder = makeItemHolder(item, { levelHeight: 2.7, rise: 3, lights: false });
      if (!holder) continue;
      holder.position.set(item.x, 0, item.y);
      holder.rotation.y = -item.rotation;
      this.group.add(holder);
      this.ids.push(item.id);
      itemBatches.current?.add(item.id, holder);
    }
    return true;
  }

  clear(): void {
    for (const id of this.ids) itemBatches.current?.remove(id);
    this.ids = [];
    this.group.clear();
  }

  dispose(): void {
    this.clear();
  }
}
