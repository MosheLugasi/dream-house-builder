import { FACE } from '../../../model/templates';
import type { VenueBuilder } from '../plots';
import { ROOM } from './themes';

/**
 * The design studio: the east half of plot 'w-south' (the cooking contest has the west half). An
 * open-fronted set of three painted walls on a wooden floor, the judges' table in front of it.
 */

/** the set's north-west inner corner, plot-local */
export const ROOM_ORIGIN = { x: 31, y: 12 };
/** where the judges sit (plot-local, facing north to the set) */
export const JUDGE_SEATS: Array<[number, number]> = [
  [33.6, 22.2],
  [34.5, 22.2],
  [35.4, 22.2],
];

export function buildDesignStudio(v: VenueBuilder): void {
  const o = ROOM_ORIGIN;
  // ground: a path from the north street, a plaza around the set, the set's wooden floor
  v.area(41, 0, 45, 10, 'pavers');
  v.area(28, 9.5, 48, 27, 'pavers');
  v.area(o.x, o.y, o.x + ROOM.w, o.y + ROOM.d, 'oak-herringbone');
  v.sign(43.2, 1.4, FACE.N);
  // the set: three painted walls, open towards the judges
  const t = 0.14;
  v.prop('studio-wall', o.x + ROOM.w / 2, o.y - t / 2, FACE.S, { size: { w: ROOM.w + 2 * t, d: t, h: ROOM.wallH } });
  v.prop('studio-wall', o.x - t / 2, o.y + ROOM.d / 2, FACE.E, { size: { w: ROOM.d, d: t, h: ROOM.wallH } });
  v.prop('studio-wall', o.x + ROOM.w + t / 2, o.y + ROOM.d / 2, FACE.W, { size: { w: ROOM.d, d: t, h: ROOM.wallH } });
  // flags at the corners of the set (nothing to switch on: E belongs to the game here)
  for (const x of [o.x - 1.2, o.x + ROOM.w + 1.2]) v.prop('flagpole', x, o.y - 0.6, FACE.S, { colors: { flag: '#9b5de5' } });
  // the judges' table and chairs, facing the set
  v.prop('reading-table', 34.5, 21.2, FACE.N, { colors: { wood: '#f4efe6', shade: '#9b5de5' } });
  for (const [x, y] of JUDGE_SEATS) v.prop('dining-chair', x, y, FACE.N, { colors: { seat: '#9b5de5' } });
  // the audience
  v.prop('street-bench', 31.5, 25.4, FACE.N);
  v.prop('street-bench', 37.5, 25.4, FACE.N);
  // green around
  v.prop('flower-bed', 29.2, 21, FACE.E, { colors: { flowers: '#c77dff' } });
  v.prop('flower-bed', 39.8, 21, FACE.W, { colors: { flowers: '#ff8fab' } });
  v.prop('tree', 46.5, 14, 0.6);
  v.prop('tree', 46.5, 31, 1.9);
  v.prop('olive-tree', 29, 32, 0.8);
  v.prop('bush', 27.8, 11, 0);
  v.prop('bush', 47.4, 22.5, 0);
  v.prop('planter', 41, 9.2);
  v.prop('planter', 45, 9.2);
}

