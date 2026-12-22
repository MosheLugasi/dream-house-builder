import { ROAD_CELL, type Site } from '../types';
import type { RoadGeometry } from '../roads/geometry';
import { TerrainField, type FlatGround } from './field';
import type { TerrainRect } from './types';

export * from './types';
export { TerrainField, TerrainLine, TERRAIN_CHUNK, TERRAIN_STEP, CHUNK_N, LAYER, polyDist, rectDist } from './field';
export type { TerrainChunk, TerrainTree, WaterHit, FlatGround } from './field';

/** What must stay level ground: road cells, ground areas and the streets (asphalt + sidewalks). */
export function flatGroundOf(site: Pick<Site, 'roads' | 'areas'>, geom: RoadGeometry | null): FlatGround {
  const rects: FlatGround['rects'] = [];
  for (const a of site.areas ?? []) rects.push([Math.min(a.x0, a.x1), Math.min(a.y0, a.y1), Math.max(a.x0, a.x1), Math.max(a.y0, a.y1)]);
  const roads: TerrainRect[] = (site.roads ?? []).map(([i, j]) => [i * ROAD_CELL, j * ROAD_CELL, (i + 1) * ROAD_CELL, (j + 1) * ROAD_CELL]);
  rects.push(...roads);
  const lines: FlatGround['lines'] = [];
  for (const e of geom?.edges ?? []) {
    if (e.cell || e.line.length < 2) continue;
    const hw = Math.max(e.spec.left, e.spec.right) + e.spec.sidewalk + 1;
    lines.push({ pts: e.line.map((s) => ({ x: s.x, y: s.y })), hw });
  }
  for (const j of geom?.junctions ?? []) {
    if (!j.outer.length) continue;
    let r = 0;
    for (const p of j.outer) r = Math.max(r, Math.hypot(p.x - j.x, p.y - j.y));
    const around: TerrainRect = [j.x - r, j.y - r, j.x + r, j.y + r];
    rects.push(around);
    roads.push(around);
  }
  return { rects, lines, roads };
}

const fields = new WeakMap<object, { size: number; key: string; field: TerrainField }>();

/**
 * The terrain field of a site (null without terrain). Memoised per terrain: a new field only when the
 * size or the flat ground OUTSIDE the city's level rectangles changes (editing a garden in town keeps it).
 */
export function makeTerrainField(site: Pick<Site, 'roads' | 'areas' | 'size' | 'terrain'>, geom: RoadGeometry | null): TerrainField | null {
  if (!site.terrain) return null;
  const t = site.terrain;
  const flat = flatGroundOf(site, geom);
  const inKeep = (b: number[]) => t.keep.some((k) => b[0] >= k[0] && b[1] >= k[1] && b[2] <= k[2] && b[3] <= k[3]);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const parts: string[] = [];
  for (const r of flat.rects) if (!inKeep(r)) parts.push(r.map(r1).join(','));
  for (const l of flat.lines) {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of l.pts) b = [Math.min(b[0], p.x - l.hw), Math.min(b[1], p.y - l.hw), Math.max(b[2], p.x + l.hw), Math.max(b[3], p.y + l.hw)];
    if (!inKeep(b)) parts.push(`${r1(l.hw)}:${l.pts.map((p) => `${r1(p.x)},${r1(p.y)}`).join(';')}`);
  }
  const key = parts.join('|');
  const size = site.size ?? 150;
  const hit = fields.get(t);
  if (hit && hit.size === size && hit.key === key) return hit.field;
  const field = new TerrainField(t, flat, size);
  fields.set(t, { size, key, field });
  return field;
}
