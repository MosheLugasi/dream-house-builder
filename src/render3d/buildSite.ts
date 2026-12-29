import * as THREE from 'three';
import { finishes } from '../materials/finishes';
import { ROAD_CELL, ROAD_SIDEWALK, type Site } from '../model/types';
import { waterMaterial } from './render/Water';
import { MeshBuilder, type V3 } from './MeshBuilder';
import { CURB, CURB_RED, CURB_WHITE, detailMaterial, DRAIN, hash01, MANHOLE } from './facadeDetails';
import { cellGround, cellOpen, cellPieces, type RoadPieces } from '../model/roads/cells';
import { roadQuery } from '../model/roads/query';

export const SIDEWALK_HEIGHT = 0.12;
const ASPHALT_Y = 0.035;
const MARK_Y = 0.045;
const AREA_Y = 0.018;
const MARK = '__mark';
const AREA = '__area:';
const markMaterial = new THREE.MeshStandardMaterial({ color: '#f2f0e6', roughness: 0.75 });

const roadKey = (i: number, j: number) => `${i},${j}`;

/** Fast lookup of road cells. */
export function roadSet(site: Site): Set<string> {
  return new Set(site.roads.map(([i, j]) => roadKey(i, j)));
}

/** Height of the walkable ground at a site position (sidewalks are slightly raised). */
export function groundHeight(set: Set<string>, x: number, y: number): number {
  return cellGround(set, undefined, x, y);
}

/** The pieces of one road cell, shared by the 3D mesh and the 2D plan. */
export type { RoadPieces };

export function roadPieces(set: Set<string>, i: number, j: number): RoadPieces {
  return cellPieces(set, undefined, i, j);
}

type Rect = [number, number, number, number]; // x0, y0, x1, y1 (x0 < x1, y0 < y1)

/** `r` minus `cut`: up to four rectangles. */
export function subtractRect(r: Rect, cut: Rect): Rect[] {
  const [x0, y0, x1, y1] = r;
  const cx0 = Math.max(x0, cut[0]);
  const cy0 = Math.max(y0, cut[1]);
  const cx1 = Math.min(x1, cut[2]);
  const cy1 = Math.min(y1, cut[3]);
  if (cx0 >= cx1 - 1e-6 || cy0 >= cy1 - 1e-6) return [r];
  const out: Rect[] = [];
  if (cy0 > y0 + 1e-6) out.push([x0, y0, x1, cy0]);
  if (cy1 < y1 - 1e-6) out.push([x0, cy1, x1, y1]);
  if (cx0 > x0 + 1e-6) out.push([x0, cy0, cx0, cy1]);
  if (cx1 < x1 - 1e-6) out.push([cx1, cy0, x1, cy1]);
  return out;
}

/**
 * The visible part of every ground-cover area, as in the 2D site plan: a later area covers the earlier
 * ones and roads cover areas. Overlapping coplanar areas would z-fight (flicker) in 3D, so the covered
 * parts are cut away instead of being drawn twice at the same height.
 */
export function visibleAreas(site: Site): { finish: string; rects: Rect[] }[] {
  const boxes: Rect[] = site.areas.map((a) => [Math.min(a.x0, a.x1), Math.min(a.y0, a.y1), Math.max(a.x0, a.x1), Math.max(a.y0, a.y1)]);
  const roads: Rect[] = site.roads.map(([i, j]) => [i * ROAD_CELL, j * ROAD_CELL, (i + 1) * ROAD_CELL, (j + 1) * ROAD_CELL]);
  const hits = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  return site.areas.map((a, i) => {
    let rects: Rect[] = [boxes[i]];
    const cuts = [...boxes.slice(i + 1), ...roads].filter((c) => hits(c, boxes[i]));
    for (const c of cuts) {
      rects = rects.flatMap((r) => subtractRect(r, c));
      if (!rects.length) break;
    }
    return { finish: a.finish, rects: rects.filter((r) => r[2] - r[0] > 1e-3 && r[3] - r[1] > 1e-3) };
  });
}

/**
 * Pushes a mesh's depth back by a slope-scaled amount while it is drawn, so that thin layers lying a
 * few millimetres above it (areas on the lawn, asphalt, road markings) win the depth test even far
 * away, where 24-bit depth cannot resolve the real gap. The materials are shared with other meshes
 * (finish library), so the offset is switched on only around this mesh's own draw call; it is not a
 * program parameter, so nothing recompiles.
 */
export function setDepthLayer(mesh: THREE.Mesh, layer: number): void {
  if (layer <= 0) return;
  // (the static batches draw such meshes too, with the same offset)
  mesh.userData.depthLayer = layer;
  mesh.onBeforeRender = (_r, _s, _c, _g, material) => {
    material.polygonOffset = true;
    material.polygonOffsetFactor = layer;
    material.polygonOffsetUnits = layer;
  };
  mesh.onAfterRender = (_r, _s, _c, _g, material) => {
    material.polygonOffset = false;
    material.polygonOffsetFactor = 0;
    material.polygonOffsetUnits = 0;
  };
}

/** Depth layers (bigger = pushed further back): ground < areas < asphalt / sidewalks < markings. */
export const DEPTH_LAYER = { ground: 3, area: 2, road: 1, mark: 0 } as const;

/** A flat disc (manhole cover) with a ring of lighter concrete around it. */
function disc(mb: MeshBuilder, key: string, x: number, y: number, h: number, r: number, seg: number): void {
  const up: V3 = [0, 1, 0];
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const p = (a: number, rr: number, hh = h): V3 => [x + Math.cos(a) * rr, hh, y + Math.sin(a) * rr];
    mb.tri(key, [x, h, y], p(a0, r), p(a1, r), up, [[0.5, 0.5], [0.5 + Math.cos(a0) / 2, 0.5 + Math.sin(a0) / 2], [0.5 + Math.cos(a1) / 2, 0.5 + Math.sin(a1) / 2]]);
    mb.quad(CURB, p(a0, r, h - 0.001), p(a1, r, h - 0.001), p(a1, r + 0.09, h - 0.001), p(a0, r + 0.09, h - 0.001), up, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}

/** Roads (asphalt, raised sidewalks, markings) and ground-cover areas. */
export function buildSite(site: Site): THREE.Group {
  const mb = new MeshBuilder();
  const up: V3 = [0, 1, 0];
  const flat = (key: string, r: [number, number, number, number], y: number) => {
    const [x0, y0, x1, y1] = r;
    mb.quad(key, [x0, y, y0], [x1, y, y0], [x1, y, y1], [x0, y, y1], up, [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]);
  };
  // (areas get their own bucket keys so that they can be layered below the roads that share a finish)
  for (const a of visibleAreas(site)) for (const r of a.rects) flat(AREA + a.finish, r, AREA_Y);
  const set = roadSet(site);
  // (grid cells open towards the streets of the network that continue them)
  const arms = site.streets?.edges.length ? roadQuery(site).geom.portalArms : undefined;
  for (const [i, j] of site.roads) {
    const p = cellPieces(set, arms, i, j);
    for (const r of p.asphalt) flat('asphalt', r, ASPHALT_Y);
    for (const r of p.marks) flat(MARK, r, MARK_Y);
    // kerbs painted red and white at junctions (no stopping), plain concrete along the streets
    const junction = [0, 1, 2, 3].filter((d) => cellOpen(set, arms, i, j, d)).length >= 3;
    for (const r of p.sidewalk) {
      flat('pavers', r, SIDEWALK_HEIGHT);
      const [x0, y0, x1, y1] = r;
      const h = SIDEWALK_HEIGHT;
      const side = (ax: number, ay: number, bx: number, by: number, n: V3) => {
        const L = Math.hypot(bx - ax, by - ay);
        // an edge facing the road is a kerb: a row of kerb stones (top and face)
        const kerb = cellGround(set, arms, (ax + bx) / 2 + n[0] * 0.05, (ay + by) / 2 + n[2] * 0.05) === ASPHALT_Y;
        if (!kerb) {
          mb.quad('concrete-smooth', [ax, 0, ay], [bx, 0, by], [bx, h, by], [ax, h, ay], n, [
            [0, 0],
            [L, 0],
            [L, h],
            [0, h],
          ]);
          return;
        }
        const dx = (bx - ax) / L;
        const dy = (by - ay) / L;
        const seg = junction ? 0.5 : L;
        const W = 0.16;
        const top = h + 0.006;
        for (let u = 0, k = 0; u < L - 1e-3; u += seg, k++) {
          const v = Math.min(L, u + seg);
          const key = junction ? (k % 2 ? CURB_WHITE : CURB_RED) : CURB;
          const A: V3 = [ax + dx * u, 0, ay + dy * u];
          const B: V3 = [ax + dx * v, 0, ay + dy * v];
          mb.quad(key, A, B, [B[0], top, B[2]], [A[0], top, A[2]], n, [[u, 0], [v, 0], [v, h], [u, h]]);
          const inA: V3 = [A[0] - n[0] * W, top, A[2] - n[2] * W];
          const inB: V3 = [B[0] - n[0] * W, top, B[2] - n[2] * W];
          mb.quad(key, [A[0], top, A[2]], [B[0], top, B[2]], inB, inA, up, [[u, 0], [v, 0], [v, W], [u, W]]);
        }
      };
      side(x0, y0, x1, y0, [0, 0, -1]);
      side(x1, y1, x0, y1, [0, 0, 1]);
      side(x0, y1, x0, y0, [-1, 0, 0]);
      side(x1, y0, x1, y1, [1, 0, 0]);
    }
    // a manhole cover in some cells, and a drain at the kerb in others
    const hsh = hash01(`${i},${j}`, 5);
    const C = ROAD_CELL;
    const cx = i * C + C / 2;
    const cy = j * C + C / 2;
    if (hsh < 0.45) {
      const mx = cx + (hash01(`${i},${j}`, 6) - 0.5) * 3;
      const my = cy + (hash01(`${i},${j}`, 8) - 0.5) * 3;
      disc(mb, MANHOLE, mx, my, ASPHALT_Y + 0.006, 0.33, 18);
    } else if (hsh > 0.7 && !junction) {
      // along the kerb of the first asphalt arm that ends at a sidewalk
      const S = ROAD_SIDEWALK;
      const g = 0.32;
      if (!set.has(roadKey(i, j - 1)) && set.has(roadKey(i - 1, j)) && set.has(roadKey(i + 1, j)))
        flat(DRAIN, [cx - 0.3, j * C + S + 0.03, cx + 0.3, j * C + S + 0.03 + g], ASPHALT_Y + 0.006);
      else if (!set.has(roadKey(i - 1, j)) && set.has(roadKey(i, j - 1)) && set.has(roadKey(i, j + 1)))
        flat(DRAIN, [i * C + S + 0.03, cy - 0.3, i * C + S + 0.03 + g, cy + 0.3], ASPHALT_Y + 0.006);
    }
  }
  const group = mb.build((key) => {
    const finish = key.startsWith(AREA) ? key.slice(AREA.length) : key;
    return finish === MARK ? markMaterial : finish === 'water' ? waterMaterial() : (detailMaterial(finish) ?? finishes.material(finish));
  });
  group.traverse((o) => {
    o.castShadow = false;
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // (the kerbs' vertical faces need no offset; the markings are on top)
    if (m.name.startsWith(AREA)) setDepthLayer(m, DEPTH_LAYER.area);
    else if (m.name === 'asphalt' || m.name === 'pavers') setDepthLayer(m, DEPTH_LAYER.road);
  });
  return group;
}
