import { ROAD_CELL, ROAD_SIDEWALK } from '../types';
import { ASPHALT_Y, SIDEWALK_H } from './types';

/**
 * Grid streets (`Site.roads`, 10 m cells): what is asphalt and what is sidewalk inside a cell. A cell's
 * side is open (asphalt to the edge) when the neighbouring cell is a road too, or when a street of the
 * network continues it there (a "portal", `arms` holds "i,j,dir" with dir 0 N, 1 E, 2 S, 3 W).
 */
const key = (i: number, j: number) => `${i},${j}`;

export type Rect = [number, number, number, number];

/** The pieces of one road cell, shared by the 3D mesh and the 2D plan. */
export interface RoadPieces {
  asphalt: Rect[]; // x0, y0, x1, y1
  sidewalk: Rect[];
  marks: Rect[];
}

/** Is the side `dir` of cell (i, j) open (a road continues there)? */
export function cellOpen(set: ReadonlySet<string>, arms: ReadonlySet<string> | undefined, i: number, j: number, dir: number): boolean {
  const d = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ][dir];
  return set.has(key(i + d[0], j + d[1])) || !!arms?.has(`${i},${j},${dir}`);
}

/** Height of the walkable ground at a site position inside the grid streets (0 = not on one). */
export function cellGround(set: ReadonlySet<string>, arms: ReadonlySet<string> | undefined, x: number, y: number): number {
  const i = Math.floor(x / ROAD_CELL);
  const j = Math.floor(y / ROAD_CELL);
  if (!set.has(key(i, j))) return 0;
  const lx = x - i * ROAD_CELL;
  const ly = y - j * ROAD_CELL;
  const S = ROAD_SIDEWALK;
  const C = ROAD_CELL;
  const inX = lx > S && lx < C - S;
  const inY = ly > S && ly < C - S;
  if (inX && inY) return ASPHALT_Y;
  if (inX) return cellOpen(set, arms, i, j, ly < S ? 0 : 2) ? ASPHALT_Y : SIDEWALK_H;
  if (inY) return cellOpen(set, arms, i, j, lx < S ? 3 : 1) ? ASPHALT_Y : SIDEWALK_H;
  return SIDEWALK_H;
}

export function cellPieces(set: ReadonlySet<string>, arms: ReadonlySet<string> | undefined, i: number, j: number): RoadPieces {
  const C = ROAD_CELL;
  const S = ROAD_SIDEWALK;
  const x = i * C;
  const y = j * C;
  const n = cellOpen(set, arms, i, j, 0);
  const e = cellOpen(set, arms, i, j, 1);
  const s = cellOpen(set, arms, i, j, 2);
  const w = cellOpen(set, arms, i, j, 3);
  const out: RoadPieces = { asphalt: [[x + S, y + S, x + C - S, y + C - S]], sidewalk: [], marks: [] };
  const arm = (connected: boolean, r: Rect) => (connected ? out.asphalt : out.sidewalk).push(r);
  arm(n, [x + S, y, x + C - S, y + S]);
  arm(s, [x + S, y + C - S, x + C - S, y + C]);
  arm(w, [x, y + S, x + S, y + C - S]);
  arm(e, [x + C - S, y + S, x + C, y + C - S]);
  out.sidewalk.push([x, y, x + S, y + S], [x + C - S, y, x + C, y + S], [x, y + C - S, x + S, y + C], [x + C - S, y + C - S, x + C, y + C]);

  const count = [n, s, w, e].filter(Boolean).length;
  const cx = x + C / 2;
  const cy = y + C / 2;
  const lw = 0.07;
  if (count === 2 && n && s) {
    for (let k = 0; k < 3; k++) out.marks.push([cx - lw, y + 0.9 + k * 3.4, cx + lw, y + 2.7 + k * 3.4]);
  } else if (count === 2 && w && e) {
    for (let k = 0; k < 3; k++) out.marks.push([x + 0.9 + k * 3.4, cy - lw, x + 2.7 + k * 3.4, cy + lw]);
  } else if (count >= 3) {
    // zebra crossings on every arm of a junction
    const stripes = 6;
    const sw = 0.5;
    const pitch = (C - 2 * S) / stripes;
    for (let k = 0; k < stripes; k++) {
      const o = S + pitch * (k + 0.5);
      if (n) out.marks.push([x + o - sw / 2, y + 0.2, x + o + sw / 2, y + S - 0.2]);
      if (s) out.marks.push([x + o - sw / 2, y + C - S + 0.2, x + o + sw / 2, y + C - 0.2]);
      if (w) out.marks.push([x + 0.2, y + o - sw / 2, x + S - 0.2, y + o + sw / 2]);
      if (e) out.marks.push([x + C - S + 0.2, y + o - sw / 2, x + C - 0.2, y + o + sw / 2]);
    }
  }
  return out;
}
