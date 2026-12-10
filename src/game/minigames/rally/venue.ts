import { FACE } from '../../../model/templates';
import type { VenueBuilder } from '../plots';

/**
 * The rally headquarters (plot 'n-east', 50 × 50 m, the north-south street runs along its west
 * edge): a paved yard with the start sign facing the street, the organisers' tent, a start arch,
 * flags and a parked rally car. The route itself is planned on the streets when a round starts.
 */
export function buildRallyHq(v: VenueBuilder): void {
  v.area(0, 12, 22, 40, 'pavers');
  v.sign(4, 25, FACE.W);
  v.prop('treasure-tent', 13, 21, FACE.W, { colors: { canvas: '#f4d9b8', flag: '#e8590c' } });
  v.prop('pk-start-arch', 9, 33, FACE.W, { colors: { banner: '#e8590c' } });
  v.prop('race-flag-checkered', 1.5, 15, FACE.W);
  v.prop('race-flag-checkered', 1.5, 36, FACE.W);
  v.prop('flagpole', 20, 14, FACE.W, { colors: { flag: '#e8590c' } });
  v.prop('car-compact', 16, 31, FACE.W, { colors: { body: '#e8590c' } });
  v.prop('street-bench', 6, 39, FACE.N);
  v.prop('street-bench', 14, 39, FACE.N);
  for (const [x, y] of [
    [3, 6],
    [14, 6],
    [28, 10],
    [30, 30],
    [40, 20],
    [44, 42],
    [26, 46],
  ] as const)
    v.prop('tree', x, y, x * 0.7 + y);
  v.prop('race-cone', 3, 21);
  v.prop('race-cone', 3, 29);
}
