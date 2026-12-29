import * as THREE from 'three';
import type { TerrainLake } from '../../model/terrain/types';
import { TERRAIN_CHUNK, TERRAIN_STEP, lakeDist, type TerrainField } from '../../model/terrain/field';

/**
 * Water surfaces that know how deep the water under them is (attribute `waterInfo`, see render/Water.ts).
 *
 * A lake is cut into the terrain's own 2 m grid near its shore – the depth then runs out exactly where the
 * ground mesh comes up through the water – and into 8 m squares where it is deep. The grid reaches a little
 * into the banks (hidden under the ground). A stream is a ribbon with a few points across.
 */

/** side of the big squares, in grid steps */
const BIG = 4;
/** deeper than this all over (m), a square is drawn in one piece */
const DEEP = 1.7;

/** The surface of a lake, chunk by chunk (each step takes a millisecond or a few); ends with the geometry. */
export function* lakeSurface(field: TerrainField, l: TerrainLake): Generator<undefined, THREE.BufferGeometry, undefined> {
  const S = TERRAIN_STEP;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of l.poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const B = S * BIG;
  const bx0 = Math.floor((x0 - S) / B);
  const by0 = Math.floor((y0 - S) / B);
  const bx1 = Math.ceil((x1 + S) / B);
  const by1 = Math.ceil((y1 + S) / B);
  const pos: number[] = [];
  const info: number[] = [];
  const idx: number[] = [];
  const at = new Map<number, number>();
  const depth = new Map<number, number>();
  const key = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);
  // (grid numbers i, j: multiples of the terrain's step)
  const dep = (i: number, j: number): number => {
    const k = key(i, j);
    let d = depth.get(k);
    if (d === undefined) depth.set(k, (d = l.level - field.heightAt(i * S, j * S)));
    return d;
  };
  const vert = (i: number, j: number): number => {
    const k = key(i, j);
    let v = at.get(k);
    if (v === undefined) {
      at.set(k, (v = pos.length / 3));
      pos.push(i * S, l.level, j * S);
      info.push(dep(i, j), 0, 0, 0);
    }
    return v;
  };
  // (a → d split like the ground's own quads: chunkGeometry)
  const quad = (i: number, j: number, n: number): void => {
    const a = vert(i, j);
    const b = vert(i + n, j);
    const c = vert(i, j + n);
    const d = vert(i + n, j + n);
    idx.push(a, d, b, a, c, d);
  };
  const perChunk = TERRAIN_CHUNK / B;
  for (let cy = Math.floor(by0 / perChunk); cy * perChunk < by1; cy++) {
    for (let cx = Math.floor(bx0 / perChunk); cx * perChunk < bx1; cx++) {
      for (let by = Math.max(by0, cy * perChunk); by < Math.min(by1, (cy + 1) * perChunk); by++) {
        for (let bx = Math.max(bx0, cx * perChunk); bx < Math.min(bx1, (cx + 1) * perChunk); bx++) {
          const d = lakeDist(l, (bx + 0.5) * B, (by + 0.5) * B);
          // wholly outside the outline (other water or low ground next to the lake is not the lake)
          if (d > B * 0.75 + S) continue;
          const i0 = bx * BIG;
          const j0 = by * BIG;
          if (d < -B && Math.min(dep(i0, j0), dep(i0 + BIG, j0), dep(i0, j0 + BIG), dep(i0 + BIG, j0 + BIG), dep(i0 + BIG / 2, j0 + BIG / 2)) > DEEP) {
            quad(i0, j0, BIG);
            continue;
          }
          for (let j = j0; j < j0 + BIG; j++)
            for (let i = i0; i < i0 + BIG; i++) {
              if (Math.max(dep(i, j), dep(i + 1, j), dep(i, j + 1), dep(i + 1, j + 1)) <= -0.02) continue;
              if (d > -B && lakeDist(l, (i + 0.5) * S, (j + 0.5) * S) > S * 1.5) continue;
              quad(i, j, 1);
            }
        }
      }
      yield;
    }
  }
  return finish(pos, info, null, idx);
}

/** A stream: a ribbon that follows its level, foaming where it falls; null when there is nothing to draw. */
export function streamSurface(field: TerrainField, s: TerrainField['streams'][number]): THREE.BufferGeometry | null {
  const L = s.line;
  const hw = s.f.w + 1.2;
  const ACROSS = [-1, -0.62, -0.3, 0, 0.3, 0.62, 1];
  const M = ACROSS.length;
  const pos: number[] = [];
  const info: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  let n = 0;
  let along = 0;
  let last = -1;
  for (let k = 0; k < L.n; k++) {
    if (k) along += Math.hypot(L.xs[k] - L.xs[k - 1], L.ys[k] - L.ys[k - 1]);
    // (inside a lake the lake's water takes over)
    if (field.lakes.some((l) => lakeDist(l, L.xs[k], L.ys[k]) < -2)) continue;
    const a = Math.max(0, k - 1);
    const b = Math.min(L.n - 1, k + 1);
    let tx = L.xs[b] - L.xs[a];
    let ty = L.ys[b] - L.ys[a];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    // open-channel flow (Manning, a stony bed about 0.4 m deep): it runs faster the steeper it is
    const fall = Math.max(0.0005, Math.abs(s.level[a] - s.level[b]) / tl);
    const speed = Math.min(3.2, (Math.pow(0.4, 2 / 3) * Math.sqrt(fall)) / 0.05);
    // (water runs downhill whichever way the line was drawn)
    const way = s.level[a] >= s.level[b] ? 1 : -1;
    for (const c of ACROSS) {
      const x = L.xs[k] - ty * hw * c;
      const y = L.ys[k] + tx * hw * c;
      pos.push(x, s.level[k], y);
      info.push(s.level[k] - field.heightAt(x, y), tx * way, ty * way, 0);
      flow.push(along * way, hw * c * way, speed);
    }
    if (n > 0 && last === k - 1) {
      const q = (n - 1) * M;
      for (let i = 0; i < M - 1; i++) idx.push(q + i, q + i + 1, q + i + M, q + i + 1, q + i + M + 1, q + i + M);
    }
    last = k;
    n++;
  }
  if (!idx.length) return null;
  const g = finish(pos, info, flow, idx);
  // (make sure the ribbon faces up whichever way the stream runs)
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

function finish(pos: number[], info: number[], flow: number[] | null, idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('waterInfo', new THREE.Float32BufferAttribute(info, 4));
  if (flow) g.setAttribute('waterFlow', new THREE.Float32BufferAttribute(flow, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The whole lake in one piece, its depth not known yet (shown until `lakeSurface` is done). */
export function plainLake(l: TerrainLake): THREE.BufferGeometry {
  const shape = new THREE.Shape(l.poly.map((p) => new THREE.Vector2(p.x, p.y)));
  for (const isl of l.islands ?? []) shape.holes.push(new THREE.Path(isl.map((p) => new THREE.Vector2(p.x, p.y))));
  const g = new THREE.ShapeGeometry(shape, 4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i), l.level, p.getY(i));
  g.deleteAttribute('uv');
  // (the shape lies in the plan's x–y: turned onto the ground its triangles face down; flip them)
  const ix = g.index!;
  for (let i = 0; i < ix.count; i += 3) {
    const a = ix.getX(i + 1);
    ix.setX(i + 1, ix.getX(i + 2));
    ix.setX(i + 2, a);
  }
  g.computeVertexNormals();
  return g;
}
