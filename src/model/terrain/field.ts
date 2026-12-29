import type { Vec2 } from '../types';
import { fbm, hash2, noise2, ridged, smoothstep } from './noise';
import type {
  Terrain,
  TerrainFlat,
  TerrainForest,
  TerrainHill,
  TerrainLake,
  TerrainPatch,
  TerrainPath,
  TerrainRect,
  TerrainRidge,
  TerrainStream,
  TerrainSurface,
} from './types';
import { TERRAIN_SURFACES } from './types';

/**
 * The derived terrain of a site (pure, no three.js): heights, surfaces, water and trees.
 *
 * Heights are evaluated analytically (`rawHeight`) and baked lazily into chunks of
 * `TERRAIN_CHUNK` meters sampled every `TERRAIN_STEP` meters. `heightAt` interpolates a chunk
 * exactly like the rendered mesh triangulates it (diagonal from the north-west to the south-east
 * corner of every quad), so walking, driving and the 3D mesh agree to the millimetre.
 *
 * Order of the shapes at a point: rolling land + hills + ridges, faded to 0 towards the flat ground
 * (city, roads, areas), capped in the runway corridors, levelled by flats, roughened by patches,
 * smoothed along trails, then lakes and streams are carved in.
 */

export const TERRAIN_CHUNK = 64;
export const TERRAIN_STEP = 2;
/** quads per chunk side */
export const CHUNK_N = TERRAIN_CHUNK / TERRAIN_STEP;
/** layer index of a surface (the order of the material's blend weights) */
export const LAYER: Record<TerrainSurface, number> = Object.fromEntries(TERRAIN_SURFACES.map((s, i) => [s, i])) as Record<TerrainSurface, number>;

/** Flat ground the terrain keeps clear of (roads, streets, ground areas), with a short ramp. */
export interface FlatGround {
  rects: TerrainRect[];
  /** centre lines (x, y pairs) with the half width of what must stay flat */
  lines: Array<{ pts: Vec2[]; hw: number }>;
  /** the rects that are road (junctions, grid cells): trails, plateaus and bumps stay off them too */
  roads?: TerrainRect[];
}

export interface TerrainChunk {
  ci: number;
  cj: number;
  x0: number;
  y0: number;
  /** nothing here: level ground at 0 covered by the plain lawn (no mesh needed) */
  flat: boolean;
  /** heights at the (CHUNK_N + 1)² vertices, row by row (j = rows along +y) */
  h: Float32Array;
  /** blend weights 0..255 of the 8 surfaces per vertex */
  w: Uint8Array;
  /** unit normals per vertex (x, y up, z) */
  nrm: Float32Array;
  /** per vertex 0..255: how wild the land is (0 = as mown as the town's lawns), how wet the ground is (shores) */
  lie: Uint8Array;
  minH: number;
  maxH: number;
}

export interface WaterHit {
  kind: 'lake' | 'stream';
  id: string;
  /** height of the water surface */
  level: number;
  /** depth of the water at the point */
  depth: number;
}

/** One tree / bush / boulder of the derived vegetation. */
export interface TerrainTree {
  x: number;
  y: number;
  /** ground height under it (analytic) */
  z: number;
  kind: 'pine' | 'oak' | 'olive' | 'palm' | 'cypress' | 'bush' | 'rock';
  scale: number;
  rot: number;
}

// ---- small geometry ---------------------------------------------------------------------------

type BBox = [number, number, number, number];

const bboxOf = (pts: Vec2[], m: number): BBox => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return [x0 - m, y0 - m, x1 + m, y1 + m];
};
const inBox = (b: BBox, x: number, y: number) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const boxesHit = (a: BBox, b: BBox) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** distance from a point to a rectangle (0 inside) */
export function rectDist(r: TerrainRect, x: number, y: number): number {
  const dx = Math.max(r[0] - x, 0, x - r[2]);
  const dy = Math.max(r[1] - y, 0, y - r[3]);
  return Math.hypot(dx, dy);
}

/** signed distance to a polygon's boundary (negative inside) */
export function polyDist(poly: Vec2[], x: number, y: number): number {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / l2)) : 0;
    d = Math.min(d, Math.hypot(x - a.x - ex * t, y - a.y - ey * t));
  }
  return inside ? -d : d;
}

/**
 * A smooth line through control points (Catmull-Rom), sampled about every `step` meters, with a
 * bucket grid for nearest-point queries.
 */
export class TerrainLine {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  /** arc length at each sample */
  readonly s: Float64Array;
  readonly n: number;
  readonly length: number;
  readonly bbox: BBox;
  private grid = new Map<number, number[]>();
  private static CELL = 16;

  constructor(pts: Vec2[], step = 2) {
    const out: Vec2[] = [];
    const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
    if (pts.length < 2) out.push(...pts);
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = P(i - 1);
      const p1 = P(i);
      const p2 = P(i + 1);
      const p3 = P(i + 2);
      const seg = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
      for (let k = 0; k < seg; k++) {
        const t = k / seg;
        const t2 = t * t;
        const t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
      }
    }
    if (pts.length >= 2) out.push(pts[pts.length - 1]);
    this.n = out.length;
    this.xs = new Float64Array(this.n);
    this.ys = new Float64Array(this.n);
    this.s = new Float64Array(this.n);
    let acc = 0;
    for (let k = 0; k < this.n; k++) {
      this.xs[k] = out[k].x;
      this.ys[k] = out[k].y;
      if (k > 0) acc += Math.hypot(out[k].x - out[k - 1].x, out[k].y - out[k - 1].y);
      this.s[k] = acc;
    }
    this.length = acc;
    this.bbox = bboxOf(out, 0);
    const C = TerrainLine.CELL;
    for (let k = 0; k + 1 < this.n; k++) {
      const i0 = Math.floor(Math.min(this.xs[k], this.xs[k + 1]) / C);
      const i1 = Math.floor(Math.max(this.xs[k], this.xs[k + 1]) / C);
      const j0 = Math.floor(Math.min(this.ys[k], this.ys[k + 1]) / C);
      const j1 = Math.floor(Math.max(this.ys[k], this.ys[k + 1]) / C);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const key = i * 73856 + j;
          let l = this.grid.get(key);
          if (!l) this.grid.set(key, (l = []));
          l.push(k);
        }
    }
  }

  /** The nearest point of the line within `maxD`: distance, arc length and segment index (or null). */
  nearest(x: number, y: number, maxD: number): { d: number; s: number; k: number; t: number } | null {
    const C = TerrainLine.CELL;
    const r = Math.ceil(maxD / C);
    const ci = Math.floor(x / C);
    const cj = Math.floor(y / C);
    let best = maxD;
    let bk = -1;
    let bt = 0;
    for (let i = ci - r; i <= ci + r; i++)
      for (let j = cj - r; j <= cj + r; j++) {
        const l = this.grid.get(i * 73856 + j);
        if (!l) continue;
        for (const k of l) {
          const ax = this.xs[k];
          const ay = this.ys[k];
          const ex = this.xs[k + 1] - ax;
          const ey = this.ys[k + 1] - ay;
          const l2 = ex * ex + ey * ey;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2)) : 0;
          const d = Math.hypot(x - ax - ex * t, y - ay - ey * t);
          if (d < best) {
            best = d;
            bk = k;
            bt = t;
          }
        }
      }
    if (bk < 0) return null;
    return { d: best, s: this.s[bk] + (this.s[bk + 1] - this.s[bk]) * bt, k: bk, t: bt };
  }

  /** a per-sample value interpolated at a nearest() hit */
  static at(values: Float32Array, k: number, t: number): number {
    return values[k] + (values[Math.min(values.length - 1, k + 1)] - values[k]) * t;
  }
}

/** signed distance to a lake's water outline (negative on the water, islands excluded) */
export function lakeDist(l: TerrainLake, x: number, y: number): number {
  let d = polyDist(l.poly, x, y);
  for (const isl of l.islands ?? []) d = Math.max(d, -polyDist(isl, x, y));
  return d;
}

// ---- compiled features --------------------------------------------------------------------------

interface CHill {
  f: TerrainHill;
  c: number;
  s: number;
  bb: BBox;
}
interface CRidge {
  f: TerrainRidge;
  line: TerrainLine;
  bb: BBox;
}
interface CPoly<T> {
  f: T;
  bb: BBox;
}
interface CLake {
  f: TerrainLake;
  bb: BBox;
  shelf: number;
}
interface CPath {
  f: TerrainPath;
  line: TerrainLine;
  /** smoothed ground height along the trail */
  prof: Float32Array;
  bb: BBox;
}
interface CStream {
  f: TerrainStream;
  line: TerrainLine;
  /** water surface along the stream (never rises downstream) */
  level: Float32Array;
  /** water depth along the stream (shallow fords where trails cross) */
  depth: Float32Array;
  bb: BBox;
}

interface Features {
  hills: CHill[];
  ridges: CRidge[];
  flats: CPoly<TerrainFlat>[];
  patches: CPoly<TerrainPatch>[];
  forests: CPoly<TerrainForest>[];
  lakes: CLake[];
  paths: CPath[];
  streams: CStream[];
  flatRects: TerrainRect[];
  flatLines: Array<{ line: TerrainLine; hw: number }>;
  roadRects: TerrainRect[];
}

const LAKE_BANK = 26;
const PATH_RAMP = 3.5;
const FLAT_RAMP = 14;
const EDGE_FADE = 140;

/** The terrain of a site. Build with `new TerrainField(terrain, flat, half)`. */
export class TerrainField {
  readonly terrain: Terrain;
  /** half size of the site: the land fades back to level ground near its edge */
  readonly half: number;
  private all: Features;
  private chunks = new Map<number, TerrainChunk>();
  private chunkOrder: number[] = [];
  private treeCache = new Map<number, TerrainTree[]>();
  private seed: number;
  /** lakes / streams / trails / forests for queries */
  readonly lakes: TerrainLake[];
  readonly streams: Array<{ f: TerrainStream; line: TerrainLine; level: Float32Array }>;
  readonly paths: Array<{ f: TerrainPath; line: TerrainLine }>;

  constructor(terrain: Terrain, flat: FlatGround, half: number) {
    this.terrain = terrain;
    this.half = half;
    this.seed = terrain.seed | 0;
    const hills: CHill[] = [];
    const ridges: CRidge[] = [];
    const flats: CPoly<TerrainFlat>[] = [];
    const patches: CPoly<TerrainPatch>[] = [];
    const forests: CPoly<TerrainForest>[] = [];
    const lakes: CLake[] = [];
    const pathDefs: TerrainPath[] = [];
    const streamDefs: TerrainStream[] = [];
    for (const f of terrain.features) {
      switch (f.kind) {
        case 'hill': {
          const r = Math.max(f.rx, f.ry);
          hills.push({ f, c: Math.cos(f.rot ?? 0), s: Math.sin(f.rot ?? 0), bb: [f.x - r, f.y - r, f.x + r, f.y + r] });
          break;
        }
        case 'ridge': {
          const line = new TerrainLine(f.pts, 4);
          ridges.push({ f, line, bb: [line.bbox[0] - f.w, line.bbox[1] - f.w, line.bbox[2] + f.w, line.bbox[3] + f.w] });
          break;
        }
        case 'flat':
          flats.push({ f, bb: bboxOf(f.poly, f.soft) });
          break;
        case 'patch':
          patches.push({ f, bb: bboxOf(f.poly, f.soft ?? 6) });
          break;
        case 'forest':
          forests.push({ f, bb: bboxOf(f.poly, 8) });
          break;
        case 'lake': {
          const bb = bboxOf(f.poly, LAKE_BANK);
          const size = Math.min(bb[2] - bb[0], bb[3] - bb[1]) - 2 * LAKE_BANK;
          lakes.push({ f, bb, shelf: Math.max(6, Math.min(34, size * 0.28)) });
          break;
        }
        case 'path':
          pathDefs.push(f);
          break;
        case 'stream':
          streamDefs.push(f);
          break;
      }
    }
    // flat ground outside the city's own flat rectangles (inside them everything is level anyway)
    const outside = (b: BBox) => !terrain.keep.some((k) => b[0] >= k[0] && b[1] >= k[1] && b[2] <= k[2] && b[3] <= k[3]);
    const flatRects = flat.rects.filter((r) => outside(r));
    const flatLines = flat.lines
      .map((l) => ({ line: new TerrainLine(l.pts, 4), hw: l.hw }))
      .filter((l) => outside([l.line.bbox[0] - l.hw, l.line.bbox[1] - l.hw, l.line.bbox[2] + l.hw, l.line.bbox[3] + l.hw]));
    this.all = { hills, ridges, flats, patches, forests, lakes, paths: [], streams: [], flatRects, flatLines, roadRects: (flat.roads ?? []).filter((r) => outside(r)) };

    // trails: the ground along them, smoothed over ±20 m (no lakes / streams yet)
    for (const f of pathDefs) {
      const line = new TerrainLine(f.pts, 2);
      const raw = new Float32Array(line.n);
      for (let k = 0; k < line.n; k++) raw[k] = this.elevBase(line.xs[k], line.ys[k], this.all);
      const prof = new Float32Array(line.n);
      const R = 10;
      for (let k = 0; k < line.n; k++) {
        let sum = 0;
        let cnt = 0;
        for (let q = Math.max(0, k - R); q <= Math.min(line.n - 1, k + R); q++) {
          sum += raw[q];
          cnt++;
        }
        prof[k] = sum / cnt;
      }
      const m = f.w + PATH_RAMP;
      this.all.paths.push({ f, line, prof, bb: [line.bbox[0] - m, line.bbox[1] - m, line.bbox[2] + m, line.bbox[3] + m] });
    }
    // streams: the water surface follows the ground but never rises downstream; fords at trails
    for (const f of streamDefs) {
      const line = new TerrainLine(f.pts, 2);
      const level = new Float32Array(line.n);
      const depth = new Float32Array(line.n);
      let run = Infinity;
      for (let k = 0; k < line.n; k++) {
        const g = this.elevNoStreams(line.xs[k], line.ys[k], this.all) - 0.3;
        run = Math.min(run, g);
        level[k] = Math.max(0.05, run);
        let dep = f.depth;
        for (const p of this.all.paths) {
          const hit = p.line.nearest(line.xs[k], line.ys[k], p.f.w + 6);
          if (hit) dep = Math.min(dep, 0.28 + (f.depth - 0.28) * smoothstep(p.f.w, p.f.w + 6, hit.d));
        }
        depth[k] = dep;
      }
      const m = f.w + 4;
      this.all.streams.push({ f, line, level, depth, bb: [line.bbox[0] - m, line.bbox[1] - m, line.bbox[2] + m, line.bbox[3] + m] });
    }
    this.lakes = lakes.map((l) => l.f);
    this.streams = this.all.streams.map((s) => ({ f: s.f, line: s.line, level: s.level }));
    this.paths = this.all.paths.map((p) => ({ f: p.f, line: p.line }));
  }

  // ---- heights ----------------------------------------------------------------------------------

  /** 0 on flat ground (city, roads, areas), 1 out in the open land */
  wildness(x: number, y: number, set: Features = this.all): number {
    const t = this.terrain;
    let d = Infinity;
    for (const k of t.keep) d = Math.min(d, rectDist(k, x, y));
    let m = smoothstep(0, t.margin, d);
    if (m <= 0) return 0;
    // the land settles back to the plain near the edge of the site
    const e = this.half - Math.max(Math.abs(x), Math.abs(y));
    m *= smoothstep(0, EDGE_FADE, e);
    if (m <= 0) return 0;
    let dd = Infinity;
    for (const r of set.flatRects) dd = Math.min(dd, rectDist(r, x, y));
    for (const l of set.flatLines) {
      const hit = l.line.nearest(x, y, l.hw + FLAT_RAMP);
      if (hit) dd = Math.min(dd, Math.max(0, hit.d - l.hw));
    }
    if (dd < FLAT_RAMP) m *= smoothstep(0, FLAT_RAMP, dd);
    return m;
  }

  /** 0 on the roads … 1 well off them: everything that would rise across a road is held down by it */
  private offRoad(x: number, y: number, set: Features): number {
    if (!set.flatLines.length && !set.roadRects.length) return 1;
    let dd = Infinity;
    for (const r of set.roadRects) dd = Math.min(dd, rectDist(r, x, y));
    for (const l of set.flatLines) {
      const hit = l.line.nearest(x, y, l.hw + FLAT_RAMP);
      if (hit) dd = Math.min(dd, Math.max(0, hit.d - l.hw));
    }
    return dd < FLAT_RAMP ? smoothstep(0, FLAT_RAMP, dd) : 1;
  }

  /** rolling land, hills, ridges, caps, flats and patch bumps (no trails, lakes or streams) */
  private elevBase(x: number, y: number, set: Features): number {
    const t = this.terrain;
    const m = this.wildness(x, y, set);
    let h = 0;
    if (m > 0) {
      const sd = this.seed;
      h = t.roll * smoothstep(0.22, 0.86, fbm(x / 230, y / 230, sd, 3)) + t.roll * 0.18 * fbm(x / 47, y / 47, sd + 7, 2);
      for (const c of set.hills) {
        if (!inBox(c.bb, x, y)) continue;
        const f = c.f;
        const dx = x - f.x;
        const dy = y - f.y;
        const lx = (dx * c.c + dy * c.s) / f.rx;
        const ly = (-dx * c.s + dy * c.c) / f.ry;
        const d = Math.sqrt(lx * lx + ly * ly);
        if (d >= 1) continue;
        const round = 1 - smoothstep(0, 1, d);
        if (f.shape === 'peak') {
          const k = 0.55 * Math.pow(1 - d, 1.7) + 0.45 * round;
          h += f.h * k * (1 + 0.32 * (ridged(x / 64, y / 64, sd + 3, 3) - 0.5) * Math.min(1, (1 - d) * 3));
        } else if (f.shape === 'mesa') {
          h += f.h * (1 - smoothstep(0.62, 1, d)) * (0.94 + 0.12 * noise2(x / 30, y / 30, sd + 5));
        } else h += f.h * round * (0.9 + 0.2 * noise2(x / 80, y / 80, sd + 9));
      }
      for (const r of set.ridges) {
        if (!inBox(r.bb, x, y)) continue;
        const hit = r.line.nearest(x, y, r.f.w);
        if (!hit) continue;
        const across = 1 - smoothstep(0, 1, hit.d / r.f.w);
        const ends = smoothstep(0, 1, Math.min(hit.s, r.line.length - hit.s) / r.f.w + 0.15);
        const along = 0.72 + 0.56 * fbm(hit.s / 150, 3.7, sd + 11, 2);
        h += r.f.h * across * ends * along * (1 + 0.3 * (ridged(x / 55, y / 55, sd + 13, 3) - 0.5) * across);
      }
      h *= m;
    }
    for (const cap of t.caps ?? []) {
      if (h <= cap.h) continue;
      const k = 1 - smoothstep(0, 90, rectDist(cap.r, x, y));
      if (k > 0) h = cap.h + (h - cap.h) * (1 - k);
    }
    const land = h;
    for (const c of set.flats) {
      if (!inBox(c.bb, x, y)) continue;
      const k = smoothstep(c.f.soft, 0, polyDist(c.f.poly, x, y));
      if (k > 0) h += (c.f.h - h) * k;
    }
    for (const c of set.patches) {
      if (!c.f.bumps || !inBox(c.bb, x, y)) continue;
      const k = smoothstep(c.f.soft ?? 6, 0, polyDist(c.f.poly, x, y));
      if (k > 0) h += c.f.bumps * k * (noise2(x / 9, y / 9, this.seed + 21) * 1.4 - 0.4 + 0.3 * noise2(x / 2.6, y / 2.6, this.seed + 23));
    }
    if (h > land) h = land + (h - land) * this.offRoad(x, y, set);
    return Math.max(0, h);
  }

  /** everything but the streams */
  private elevNoStreams(x: number, y: number, set: Features): number {
    let h = this.elevBase(x, y, set);
    const land = h;
    for (const p of set.paths) {
      if (!inBox(p.bb, x, y)) continue;
      const hit = p.line.nearest(x, y, p.f.w + PATH_RAMP);
      if (!hit) continue;
      const k = 1 - smoothstep(p.f.w, p.f.w + PATH_RAMP, hit.d);
      h += (TerrainLine.at(p.prof, hit.k, hit.t) - h) * k;
    }
    for (const l of set.lakes) {
      if (!inBox(l.bb, x, y)) continue;
      const sd = lakeDist(l.f, x, y);
      if (sd >= LAKE_BANK) continue;
      const rim = l.f.level + 0.3;
      if (sd < 0) h = rim - (l.f.depth + 0.3) * smoothstep(0, l.shelf, -sd);
      else h = rim + (h - rim) * smoothstep(0, LAKE_BANK, sd);
    }
    return h > land ? land + (h - land) * this.offRoad(x, y, set) : h;
  }

  /** The analytic height of the ground at a point (what the chunks sample). */
  rawHeight(x: number, y: number, set: Features = this.all): number {
    let h = this.elevNoStreams(x, y, set);
    for (const s of set.streams) {
      if (!inBox(s.bb, x, y)) continue;
      const hit = s.line.nearest(x, y, s.f.w + 3);
      if (!hit) continue;
      const lvl = TerrainLine.at(s.level, hit.k, hit.t);
      const dep = TerrainLine.at(s.depth, hit.k, hit.t);
      const carve = lvl - dep + (dep + 1.3) * smoothstep(s.f.w * 0.5, s.f.w + 3, hit.d);
      if (carve < h) h = carve;
    }
    return Math.max(0, h);
  }

  // ---- chunks -----------------------------------------------------------------------------------

  private subset(b: BBox): Features {
    const a = this.all;
    const pick = <T extends { bb: BBox }>(l: T[]) => l.filter((c) => boxesHit(c.bb, b));
    return {
      hills: pick(a.hills),
      ridges: pick(a.ridges),
      flats: pick(a.flats),
      patches: pick(a.patches),
      forests: pick(a.forests),
      lakes: pick(a.lakes),
      paths: pick(a.paths),
      streams: pick(a.streams),
      flatRects: a.flatRects.filter((r) => boxesHit([r[0] - FLAT_RAMP, r[1] - FLAT_RAMP, r[2] + FLAT_RAMP, r[3] + FLAT_RAMP], b)),
      roadRects: a.roadRects.filter((r) => boxesHit([r[0] - FLAT_RAMP, r[1] - FLAT_RAMP, r[2] + FLAT_RAMP, r[3] + FLAT_RAMP], b)),
      flatLines: a.flatLines.filter((l) => boxesHit([l.line.bbox[0] - l.hw - FLAT_RAMP, l.line.bbox[1] - l.hw - FLAT_RAMP, l.line.bbox[2] + l.hw + FLAT_RAMP, l.line.bbox[3] + l.hw + FLAT_RAMP], b)),
    };
  }

  /** Is the chunk certainly level ground at 0 with plain lawn (inside a keep rectangle, nothing painted)? */
  private plain(b: BBox, set: Features): boolean {
    const inKeep = this.terrain.keep.some((k) => b[0] >= k[0] && b[1] >= k[1] && b[2] <= k[2] && b[3] <= k[3]);
    const edge = this.half - EDGE_FADE;
    const outside = Math.min(Math.abs(b[0]), Math.abs(b[2])) >= this.half || Math.min(Math.abs(b[1]), Math.abs(b[3])) >= this.half;
    void edge;
    return (inKeep || outside) && !set.lakes.length && !set.streams.length && !set.paths.length && !set.patches.length && !set.forests.length && !set.flats.length;
  }

  /** Is the chunk level lawn at 0 (no mesh needed)? Cheap: decided from the shapes' boxes. */
  isPlain(ci: number, cj: number): boolean {
    const C = TERRAIN_CHUNK;
    const b: BBox = [ci * C, cj * C, (ci + 1) * C, (cj + 1) * C];
    return this.plain(b, this.subset([b[0] - 8, b[1] - 8, b[2] + 8, b[3] + 8]));
  }

  /**
   * Sample a chunk on an n × n grid of quads (heights, normals and surface weights at the (n+1)²
   * vertices). The fine chunks (`chunk`) use n = CHUNK_N; far levels of detail use fewer.
   */
  sampleChunk(ci: number, cj: number, n: number): { h: Float32Array; nrm: Float32Array; w: Uint8Array; lie: Uint8Array; minH: number; maxH: number; flat: boolean } {
    const C = TERRAIN_CHUNK;
    const S = C / n;
    const x0 = ci * C;
    const y0 = cj * C;
    const margin = 8;
    const set = this.subset([x0 - margin, y0 - margin, x0 + C + margin, y0 + C + margin]);
    const V = n + 1;
    const h = new Float32Array(V * V);
    const nrm = new Float32Array(V * V * 3);
    const w = new Uint8Array(V * V * 8);
    const lie = new Uint8Array(V * V * 2);
    let minH = 0;
    let maxH = 0;
    let flat = this.plain([x0, y0, x0 + C, y0 + C], set);
    if (!flat) {
      // heights with a one-sample border (for the slopes and normals; neighbours agree on shared edges)
      const B = n + 3;
      const hb = new Float32Array(B * B);
      minH = Infinity;
      maxH = -Infinity;
      for (let j = 0; j < B; j++)
        for (let i = 0; i < B; i++) hb[j * B + i] = this.rawHeight(x0 + (i - 1) * S, y0 + (j - 1) * S, set);
      const wt = new Float32Array(10);
      let painted = false;
      for (let j = 0; j < V; j++)
        for (let i = 0; i < V; i++) {
          const v = hb[(j + 1) * B + i + 1];
          const k = j * V + i;
          h[k] = v;
          minH = Math.min(minH, v);
          maxH = Math.max(maxH, v);
          const gx = (hb[(j + 1) * B + i + 2] - hb[(j + 1) * B + i]) / (2 * S);
          const gy = (hb[(j + 2) * B + i + 1] - hb[j * B + i + 1]) / (2 * S);
          const l = Math.hypot(gx, 1, gy);
          nrm[k * 3] = -gx / l;
          nrm[k * 3 + 1] = 1 / l;
          nrm[k * 3 + 2] = -gy / l;
          this.surfaceWeights(x0 + i * S, y0 + j * S, v, Math.hypot(gx, gy), set, wt, n < CHUNK_N ? S : 0);
          let sum = 0;
          for (let q = 0; q < 8; q++) sum += wt[q];
          for (let q = 0; q < 8; q++) w[k * 8 + q] = Math.round((wt[q] / sum) * 255);
          if (w[k * 8] < 250) painted = true;
          lie[k * 2] = Math.round(wt[8] * 255);
          lie[k * 2 + 1] = Math.round(wt[9] * 255);
        }
      if (maxH < 0.005 && !painted) flat = true;
    }
    if (flat) {
      lie.fill(0);
      for (let k = 0; k < V * V; k++) {
        w[k * 8] = 255;
        nrm[k * 3 + 1] = 1;
      }
      minH = maxH = 0;
    }
    return { h, nrm, w, lie, minH, maxH, flat };
  }

  /** The chunk with indices (ci, cj), baked on first use (kept in a small LRU cache). */
  chunk(ci: number, cj: number): TerrainChunk {
    const key = ci * 65536 + cj;
    const hit = this.chunks.get(key);
    if (hit) return hit;
    const C = TERRAIN_CHUNK;
    const s = this.sampleChunk(ci, cj, CHUNK_N);
    const c: TerrainChunk = { ci, cj, x0: ci * C, y0: cj * C, flat: s.flat, h: s.h, w: s.w, nrm: s.nrm, lie: s.lie, minH: s.minH, maxH: s.maxH };
    this.chunks.set(key, c);
    this.chunkOrder.push(key);
    if (this.chunkOrder.length > 900) this.chunks.delete(this.chunkOrder.shift()!);
    return c;
  }

  /** Has the chunk been baked already (no work to ask for it)? */
  hasChunk(ci: number, cj: number): boolean {
    return this.chunks.has(ci * 65536 + cj);
  }

  /** Height of the ground at a point, exactly as the terrain mesh shows it. */
  heightAt(x: number, y: number): number {
    if (this.terrain.features.length === 0 && this.terrain.roll <= 0) return 0;
    const C = TERRAIN_CHUNK;
    const ci = Math.floor(x / C);
    const cj = Math.floor(y / C);
    if (Math.abs(x) > this.half + C || Math.abs(y) > this.half + C) return 0;
    const ch = this.chunk(ci, cj);
    if (ch.flat) return 0;
    const fx = (x - ch.x0) / TERRAIN_STEP;
    const fy = (y - ch.y0) / TERRAIN_STEP;
    const i = Math.min(CHUNK_N - 1, Math.max(0, Math.floor(fx)));
    const j = Math.min(CHUNK_N - 1, Math.max(0, Math.floor(fy)));
    const u = fx - i;
    const v = fy - j;
    const V = CHUNK_N + 1;
    const a = ch.h[j * V + i];
    const b = ch.h[j * V + i + 1];
    const c = ch.h[(j + 1) * V + i];
    const d = ch.h[(j + 1) * V + i + 1];
    // triangles a-b-d and a-d-c (diagonal a → d), like the mesh
    return u >= v ? a + (b - a) * u + (d - b) * v : a + (d - c) * u + (c - a) * v;
  }

  /** Unit normal of the ground (3D: x, y up, z) from the chunk heights. */
  normalAt(x: number, y: number): [number, number, number] {
    const e = TERRAIN_STEP * 0.5;
    const gx = (this.heightAt(x + e, y) - this.heightAt(x - e, y)) / (2 * e);
    const gy = (this.heightAt(x, y + e) - this.heightAt(x, y - e)) / (2 * e);
    const l = Math.hypot(gx, 1, gy);
    return [-gx / l, 1 / l, -gy / l];
  }

  /** Slope (rise over run) of the ground at a point. */
  slopeAt(x: number, y: number): number {
    const n = this.normalAt(x, y);
    return Math.sqrt(1 - n[1] * n[1]) / n[1];
  }

  // ---- surfaces ---------------------------------------------------------------------------------

  /** Blend weights of the 8 surfaces at a point (unnormalised, written to `out`). */
  /**
   * How much of each surface there is at a point (unnormalised, `LAYER` order). `blur` = the spacing of
   * the samples (far meshes): narrow trails and streams then come out as the share of the cell they
   * cover, so a 3 m trail is not drawn as a pale band the width of a far mesh's cells. With room for it
   * (`out` of 10), out[8] = the wildness, out[9] = how wet the ground is (what a lake or a stream laps at).
   */
  surfaceWeights(x: number, y: number, h: number, slope: number, set: Features, out: Float32Array, blur = 0): void {
    out.fill(0);
    const sd = this.seed;
    const wild = this.wildness(x, y, set);
    let wet = 0;
    // open land: lawn turning to dry wild grass with height and in patches
    const dryness = Math.max(0, Math.min(1, (fbm(x / 110, y / 110, sd + 31, 2) - 0.42) * 2.4 + h / 140)) * wild;
    out[LAYER.meadow] = 1 - dryness;
    out[LAYER.dry] = dryness;
    const paint = (layer: number, k: number) => {
      if (k <= 0) return;
      for (let i = 0; i < 8; i++) out[i] *= 1 - k;
      out[layer] += k;
    };
    const ragged = (scale: number) => 0.75 + 0.5 * noise2(x / scale, y / scale, sd + 41);
    for (const c of set.forests) {
      if (!inBox(c.bb, x, y)) continue;
      paint(LAYER.forest, smoothstep(5, -4, polyDist(c.f.poly, x, y) + (noise2(x / 9, y / 9, sd + 43) - 0.5) * 6) * 0.92);
    }
    for (const c of set.patches) {
      if (!inBox(c.bb, x, y)) continue;
      const soft = c.f.soft ?? 6;
      const d = polyDist(c.f.poly, x, y) + (noise2(x / 7, y / 7, sd + 47) - 0.5) * soft * 0.9;
      paint(LAYER[c.f.surface], smoothstep(soft * 0.6, -soft * 0.4, d));
    }
    // cliffs and steep slopes are bare rock; high tops are snowy
    const rock = smoothstep(0.62, 1.05, slope * ragged(23));
    paint(LAYER.rock, rock);
    if (this.terrain.snowLine !== undefined) {
      const sl = this.terrain.snowLine + (noise2(x / 40, y / 40, sd + 51) - 0.5) * 16;
      paint(LAYER.snow, smoothstep(sl - 6, sl + 6, h) * (1 - rock * 0.75));
    }
    for (const l of set.lakes) {
      if (!inBox(l.bb, x, y)) continue;
      const d = lakeDist(l.f, x, y) + (noise2(x / 6, y / 6, sd + 53) - 0.5) * 4;
      if (l.f.beach) paint(LAYER.sand, smoothstep(13, 4, d));
      else {
        paint(LAYER.mud, smoothstep(7, 1, d) * 0.7);
        paint(LAYER.rock, smoothstep(2, -3, d) * 0.5);
      }
      // the lake bed
      paint(LAYER.sand, smoothstep(-2, -10, d) * 0.6);
      if (d < 12) wet = Math.max(wet, smoothstep(0.42, 0.04, h - l.f.level));
    }
    for (const p of set.paths) {
      if (!inBox(p.bb, x, y)) continue;
      const hit = p.line.nearest(x, y, p.f.w + 2 + blur * 0.5);
      if (!hit) continue;
      if (blur > 0) {
        paint(LAYER[p.f.surface], smoothstep(p.f.w + blur * 0.5, p.f.w - blur * 0.25, hit.d) * Math.min(1, (1.7 * p.f.w) / blur));
        continue;
      }
      const d = hit.d + (noise2(x / 3, y / 3, sd + 57) - 0.5) * 0.9;
      paint(LAYER[p.f.surface], smoothstep(p.f.w + 0.7, p.f.w - 0.6, d));
      // tracks worn in the middle of wide trails
      if (p.f.surface !== 'mud' && p.f.w > 2.2) paint(LAYER.mud, smoothstep(p.f.w * 0.5, p.f.w * 0.15, Math.abs(hit.d - p.f.w * 0.42)) * 0.18);
    }
    for (const s of set.streams) {
      if (!inBox(s.bb, x, y)) continue;
      const hit = s.line.nearest(x, y, s.f.w + 4);
      if (!hit) continue;
      if (blur > 0) {
        paint(LAYER.mud, smoothstep(s.f.w + 3.5 + blur * 0.4, s.f.w, hit.d) * 0.45);
        continue;
      }
      paint(LAYER.mud, smoothstep(s.f.w + 3.5, s.f.w + 0.5, hit.d) * 0.55);
      paint(LAYER.rock, smoothstep(s.f.w + 0.2, s.f.w * 0.4, hit.d) * 0.55);
      paint(LAYER.sand, smoothstep(s.f.w * 0.7, 0, hit.d) * 0.4);
      wet = Math.max(wet, smoothstep(s.f.w + 1.5, s.f.w + 0.2, hit.d));
    }
    if (out.length > 9) {
      out[8] = wild;
      out[9] = wet;
    }
  }

  /** The main surface at a point (for footsteps, grip and the 2D map). */
  surfaceAt(x: number, y: number): TerrainSurface {
    const h = this.heightAt(x, y);
    const out = new Float32Array(8);
    this.surfaceWeights(x, y, h, this.slopeAt(x, y), this.all, out);
    let best = 0;
    for (let i = 1; i < 8; i++) if (out[i] > out[best]) best = i;
    return TERRAIN_SURFACES[best];
  }

  // ---- water ------------------------------------------------------------------------------------

  /** The lake or stream at a point, if the point is under its water. */
  waterAt(x: number, y: number): WaterHit | null {
    for (const l of this.all.lakes) {
      if (!inBox(l.bb, x, y)) continue;
      if (lakeDist(l.f, x, y) >= 0) continue;
      const g = this.heightAt(x, y);
      if (g < l.f.level) return { kind: 'lake', id: l.f.id, level: l.f.level, depth: l.f.level - g };
    }
    for (const s of this.all.streams) {
      if (!inBox(s.bb, x, y)) continue;
      const hit = s.line.nearest(x, y, s.f.w + 1.5);
      if (!hit) continue;
      const lvl = TerrainLine.at(s.level, hit.k, hit.t);
      const g = this.heightAt(x, y);
      if (g < lvl) return { kind: 'stream', id: s.f.id, level: lvl, depth: lvl - g };
    }
    return null;
  }

  // ---- vegetation -------------------------------------------------------------------------------

  /**
   * The trees, bushes and boulders of a chunk (deterministic): forests at their density, a few
   * solitary trees and bushes over the open land, boulders on rocky slopes. Never on trails, in
   * water or on flat ground (roads, areas, the city).
   */
  trees(ci: number, cj: number): TerrainTree[] {
    const key = ci * 65536 + cj;
    const cached = this.treeCache.get(key);
    if (cached) return cached;
    const C = TERRAIN_CHUNK;
    const x0 = ci * C;
    const y0 = cj * C;
    const set = this.subset([x0 - 4, y0 - 4, x0 + C + 4, y0 + C + 4]);
    const out: TerrainTree[] = [];
    const sd = this.seed;
    const blocked = (x: number, y: number, r: number): boolean => {
      for (const p of set.paths) {
        if (inBox(p.bb, x, y) && p.line.nearest(x, y, p.f.w + r)) return true;
      }
      for (const s of set.streams) {
        if (inBox(s.bb, x, y) && s.line.nearest(x, y, s.f.w + 2 + r)) return true;
      }
      for (const l of set.lakes) {
        if (inBox(l.bb, x, y) && lakeDist(l.f, x, y) < 3 + r) return true;
      }
      return false;
    };
    const place = (x: number, y: number, kind: TerrainTree['kind'], scale: number, r: number, wildMin = 0.6): boolean => {
      if (x < x0 || y < y0 || x >= x0 + C || y >= y0 + C) return false;
      if (this.wildness(x, y, set) < wildMin) return false;
      if (blocked(x, y, r)) return false;
      const z = this.rawHeight(x, y, set);
      const e = 0.8;
      const slope = Math.hypot(this.rawHeight(x + e, y, set) - this.rawHeight(x - e, y, set), this.rawHeight(x, y + e, set) - this.rawHeight(x, y - e, set)) / (2 * e);
      if (kind !== 'rock' && slope > 0.85) return false;
      if (this.terrain.snowLine !== undefined && kind !== 'rock' && kind !== 'pine' && z > this.terrain.snowLine - 4) return false;
      out.push({ x, y, z, kind, scale, rot: hash2(Math.round(x * 10), Math.round(y * 10), sd + 61) * Math.PI * 2 });
      return true;
    };
    // forests: a jittered grid at the forest's spacing
    for (const c of set.forests) {
      const f = c.f;
      const sp = Math.sqrt(100 / Math.max(0.05, f.density));
      const i0 = Math.floor(Math.max(x0, c.bb[0]) / sp);
      const i1 = Math.floor(Math.min(x0 + C, c.bb[2]) / sp);
      const j0 = Math.floor(Math.max(y0, c.bb[1]) / sp);
      const j1 = Math.floor(Math.min(y0 + C, c.bb[3]) / sp);
      const fs = hashString(f.id);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const r1 = hash2(i, j, fs);
          const r2 = hash2(i, j, fs + 1);
          const r3 = hash2(i, j, fs + 2);
          const x = (i + 0.15 + r1 * 0.7) * sp;
          const y = (j + 0.15 + r2 * 0.7) * sp;
          const d = polyDist(f.poly, x, y);
          // thinner towards the edge of the wood, and in clearings
          if (d > 0 || r3 < smoothstep(-14, 0, d) * 0.7 || noise2(x / 38, y / 38, fs + 3) < 0.24) continue;
          let kind: TerrainTree['kind'] = f.trees === 'mixed' ? (r3 > 0.55 ? 'pine' : r3 > 0.12 ? 'oak' : 'cypress') : f.trees;
          if (r3 > 0.93 && f.trees !== 'palm') kind = 'bush';
          const scale = kind === 'bush' ? 0.8 + r1 * 0.6 : 0.75 + r2 * 0.55;
          place(x, y, kind, scale, kind === 'bush' ? 0.6 : 1.2);
        }
    }
    // open land: a few solitary trees and bushes; boulders on slopes and up the mountains
    const sp = 14;
    for (let i = Math.floor(x0 / sp); i < Math.ceil((x0 + C) / sp); i++)
      for (let j = Math.floor(y0 / sp); j < Math.ceil((y0 + C) / sp); j++) {
        const r1 = hash2(i, j, sd + 71);
        const r2 = hash2(i, j, sd + 72);
        const r3 = hash2(i, j, sd + 73);
        const x = (i + r1) * sp;
        const y = (j + r2) * sp;
        if (set.forests.some((c) => inBox(c.bb, x, y) && polyDist(c.f.poly, x, y) < 4)) continue;
        if (set.lakes.some((l) => inBox(l.bb, x, y) && lakeDist(l.f, x, y) < 0)) continue;
        const n = noise2(x / 60, y / 60, sd + 75);
        if (r3 < 0.035 + n * 0.05) place(x, y, r1 > 0.5 ? 'oak' : r1 > 0.25 ? 'olive' : 'pine', 0.8 + r2 * 0.5, 1.4, 0.8);
        else if (r3 < 0.1 + n * 0.12) place(x, y, 'bush', 0.6 + r2 * 0.7, 0.6, 0.7);
        else if (r3 > 0.93) {
          const z = this.rawHeight(x, y, set);
          if (z > 22 || r3 > 0.985) place(x, y, 'rock', 0.5 + r2 * 1.6, 0.8, 0.85);
        }
      }
    this.treeCache.set(key, out);
    return out;
  }
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 1000003;
}
