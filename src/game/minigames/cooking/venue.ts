import { FACE } from '../../../model/templates';
import type { VenueBuilder } from '../plots';
import { STATIONS } from './recipes';

/**
 * The cooking show (west half of plot 'w-south'; the design studio has the east half): an open-air
 * kitchen on a tiled stage – fridge, cutting island, mixer, stove, blender and a wood oven – a serving
 * counter and the judges' table in front of it.
 */

export const JUDGE_SEATS: Array<[number, number]> = [
  [11.1, 24.2],
  [12, 24.2],
  [12.9, 24.2],
];

export function buildCookingShow(v: VenueBuilder): void {
  // ground: the path from the north street and the tiled stage
  v.area(4, 0, 8, 7.5, 'pavers');
  v.area(1.5, 7.5, 24, 27.5, 'pavers');
  v.area(2, 8.4, 23.4, 21, 'checker-tiles');
  v.sign(6.2, 1.4, FACE.N);
  // the stations (the game finds them by catalog id near these spots)
  for (const s of STATIONS) {
    const [x, y, r] = s.at;
    if (s.elevation) v.prop('kitchen-base', x, y, r, { colors: { fronts: '#e2456b', top: '#f4efe6' } });
    v.prop(s.catalogIds[0], x, y, r, s.elevation ? { elevation: s.elevation } : s.id === 'board' ? { colors: { fronts: '#e2456b', top: '#f4efe6' } } : undefined);
  }
  // more kitchen along the back: counters between the stations and a sink
  for (const x of [5.0, 5.6]) v.prop('kitchen-base', x, 10, FACE.S, { colors: { fronts: '#e2456b', top: '#f4efe6' } });
  v.prop('kitchen-sink', 13.3, 10, FACE.S, { colors: { fronts: '#e2456b', top: '#f4efe6' } });
  for (const x of [14.8, 16.2, 17.7]) v.prop('kitchen-base', x, 10, FACE.S, { colors: { fronts: '#e2456b', top: '#f4efe6' } });
  // flags behind the kitchen (nothing to switch on: E belongs to the game here)
  for (const x of [1.5, 23.5]) v.prop('flagpole', x, 8.6, FACE.S, { colors: { flag: '#e2456b' } });
  // the judges' table, facing the serving counter
  v.prop('reading-table', 12, 23.2, FACE.N, { colors: { wood: '#f4efe6', shade: '#e2456b' } });
  for (const [x, y] of JUDGE_SEATS) v.prop('dining-chair', x, y, FACE.N, { colors: { seat: '#e2456b' } });
  // the audience and some green
  v.prop('street-bench', 5, 25.8, FACE.N);
  v.prop('street-bench', 19, 25.8, FACE.N);
  v.prop('tree-fruit', 2.2, 30, 0.5);
  v.prop('tree-fruit', 22.5, 31, 1.5);
  v.prop('tree', 3, 4, 2.2);
  v.prop('olive-tree', 14, 34, 0.3);
  v.prop('flower-bed', 1.2, 16, FACE.E, { colors: { flowers: '#ff8fab' } });
  v.prop('planter', 9, 7.2);
  v.prop('planter', 3, 7.2);
}
