import type { Vec2 } from '../types';

/**
 * Terrain of a site (optional `Site.terrain`): hills, mountains, lakes, streams, trails, surface patches
 * and forests, all described by a few shapes – the heights, surfaces and trees are derived
 * (`model/terrain/field.ts`), never stored. Inside the `keep` rectangles (the city, its airfields) and
 * under every road, street and ground area the ground stays flat at 0, so everything built keeps
 * standing on level ground; the land rises outside them over `margin` meters.
 *
 * Plan coordinates as everywhere: x east, y south (= 3D +Z), meters. Heights are 3D +Y.
 */

/** Ground covers of the terrain (the 8 layers the terrain material blends). */
export type TerrainSurface = 'meadow' | 'dry' | 'forest' | 'dirt' | 'sand' | 'mud' | 'rock' | 'snow';
export const TERRAIN_SURFACES: readonly TerrainSurface[] = ['meadow', 'dry', 'forest', 'dirt', 'sand', 'mud', 'rock', 'snow'];

/** x0, y0, x1, y1 with x0 < x1, y0 < y1 */
export type TerrainRect = [number, number, number, number];

/** A hill or mountain: an elliptic bump. */
export interface TerrainHill {
  kind: 'hill';
  x: number;
  y: number;
  /** radii along the hill's own axes */
  rx: number;
  ry: number;
  /** turn of the axes (plan radians) */
  rot?: number;
  /** height of the top above the surrounding land */
  h: number;
  /** round = rolling hill, peak = mountain (sharper, craggy), mesa = flat top with steep sides */
  shape?: 'round' | 'peak' | 'mesa';
}

/** A mountain ridge along a line. */
export interface TerrainRidge {
  kind: 'ridge';
  pts: Vec2[];
  /** half width at the foot */
  w: number;
  h: number;
}

/** Level ground at height `h` inside a polygon (a meadow, a plateau, a lake's basin), blended over `soft`. */
export interface TerrainFlat {
  kind: 'flat';
  poly: Vec2[];
  h: number;
  soft: number;
}

/** A lake: water at `level` inside the polygon, the bed `depth` below it, a shore that slopes in. */
export interface TerrainLake {
  kind: 'lake';
  id: string;
  name?: string;
  poly: Vec2[];
  level: number;
  depth: number;
  /** a sandy beach all round (default: pebbles and mud) */
  beach?: boolean;
  /** islands: holes in the water (their land comes from hills placed there) */
  islands?: Vec2[][];
}

/** A stream: a channel carved along a line that always runs downhill (source = first point). */
export interface TerrainStream {
  kind: 'stream';
  id: string;
  name?: string;
  pts: Vec2[];
  /** half width of the water */
  w: number;
  depth: number;
}

/** A trail: smoothed across its width, painted with its surface. */
export interface TerrainPath {
  kind: 'path';
  id: string;
  name?: string;
  pts: Vec2[];
  /** half width */
  w: number;
  surface: 'dirt' | 'sand' | 'mud';
}

/** A patch of one surface (mud, sand dunes, rocky ground…), edges blended over `soft`. */
export interface TerrainPatch {
  kind: 'patch';
  poly: Vec2[];
  surface: TerrainSurface;
  soft?: number;
  /** extra bumps (dunes, mud ruts), meters */
  bumps?: number;
}

/** A wood: trees scattered inside the polygon (`density` trees per 100 m²), forest floor under them. */
export interface TerrainForest {
  kind: 'forest';
  id: string;
  name?: string;
  poly: Vec2[];
  density: number;
  trees: 'pine' | 'oak' | 'mixed' | 'olive' | 'palm';
}

export type TerrainFeature = TerrainHill | TerrainRidge | TerrainFlat | TerrainLake | TerrainStream | TerrainPath | TerrainPatch | TerrainForest;

export interface Terrain {
  seed: number;
  /** rectangles kept flat at 0 (the city, the airfields) */
  keep: TerrainRect[];
  /** how far outside the flat ground the land takes to rise to its full height */
  margin: number;
  /** rectangles where the land stays below `h` (approach corridors of the runways) */
  caps?: Array<{ r: TerrainRect; h: number }>;
  /** gentle rolling of the open land, meters */
  roll: number;
  /** height above which the mountains are snowy (absent: no snow) */
  snowLine?: number;
  features: TerrainFeature[];
}
