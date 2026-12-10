import { FACE } from '../../../model/templates';
import type { VenueBuilder } from '../plots';

/**
 * The hide-and-seek garden (plot 'w-far', 50 × 50 m): the base tree with the start sign in the
 * middle, and all around it hedges, bushes, playhouses, tents, hay bales and trees to hide behind.
 * The kids pick their spots behind whatever stands in the garden when a round starts.
 */
export const BASE = { x: 25, y: 22 };

export function buildHideGarden(v: VenueBuilder): void {
  v.area(20, 17, 30, 27, 'pavers');
  v.area(23.5, 0, 26.5, 17, 'pavers');
  v.prop('tree', BASE.x, BASE.y, 0.4);
  v.sign(25, 15.4, FACE.N);
  v.prop('street-bench', 21, 25.8, FACE.E);
  v.prop('street-bench', 29, 25.8, FACE.W);
  // hedges in short rows (gaps to run through)
  for (const [x, y, r] of [
    [6, 8, 0],
    [7.6, 8, 0],
    [40, 9, 0],
    [41.6, 9, 0],
    [8, 38, FACE.E],
    [8, 39.6, FACE.E],
    [43, 36, FACE.E],
    [43, 37.6, FACE.E],
    [18, 44, 0],
    [19.6, 44, 0],
    [33, 44, 0],
  ] as const)
    v.prop('hedge', x, y, r);
  for (const [x, y] of [
    [14, 14],
    [36, 15],
    [12, 28],
    [38, 28],
    [22, 36],
    [30, 37],
    [4, 22],
    [46, 22],
  ] as const)
    v.prop('bush', x, y, x + y);
  v.prop('playhouse', 10, 20, FACE.E, { colors: { walls: '#ffd8a8' } });
  v.prop('playhouse', 40, 41, FACE.N);
  v.prop('play-tent', 35, 21, FACE.W);
  v.prop('treasure-tent', 14, 44, FACE.N);
  v.prop('slide', 32, 6, FACE.S);
  for (const [x, y] of [
    [44, 14],
    [45.2, 14.4],
    [4, 44],
  ] as const)
    v.prop('farm-hay-bale', x, y, x);
  v.prop('farm-crates', 27, 46, 0);
  v.prop('lake-rocks', 46, 46, 0.3);
  for (const [x, y] of [
    [3, 3],
    [47, 3],
    [3, 33],
    [47, 30],
    [25, 48],
  ] as const)
    v.prop('tree', x, y, x * 0.3 + y);
  v.prop('tree-cypress', 18, 8);
  v.prop('tree-fruit', 33, 30);
}
