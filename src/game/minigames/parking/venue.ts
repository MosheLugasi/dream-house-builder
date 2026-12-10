import { FACE } from '../../../model/templates';
import type { VenueBuilder } from '../plots';

/**
 * The parking contest lot (plot 'w-mid', 50 × 30 m; the main street runs along its north edge): a
 * big asphalt lot with the contest's booth, a judges' stand, cones and a parking sign. The bays and
 * the parked cars of the tasks are painted / placed by the round itself (they depend on the car).
 */
export const LOT = { x0: 2, y0: 2, x1: 48, y1: 28.5 };

export function buildParkingLot(v: VenueBuilder): void {
  v.area(LOT.x0, LOT.y0, LOT.x1, LOT.y1, 'asphalt');
  v.area(0, 0, 50, LOT.y0, 'pavers');
  v.area(0, LOT.y1, 50, 30, 'grass');
  v.area(0, LOT.y0, LOT.x0, LOT.y1, 'grass');
  v.area(LOT.x1, LOT.y0, 50, LOT.y1, 'grass');
  v.sign(4.2, 1.0, FACE.N);
  v.prop('parking-sign', 1.2, 2.6, FACE.N);
  // the contest's booth and the judges watching from the side
  v.prop('kiosk', 46.4, 25.2, FACE.W, { colors: { awning: '#3b6fd6', trim: '#ffffff' } });
  v.prop('race-flag-checkered', 2.6, 27, FACE.E);
  v.prop('race-flag-checkered', 47.4, 3, FACE.W);
  // a parked contest car waiting in the corner and cones stacked by the booth
  v.prop('car-compact', 44, 7.5, FACE.W, { colors: { body: '#3b6fd6' } });
  for (const [x, y] of [
    [40.2, 26.6],
    [40.8, 27.2],
    [41.4, 26.6],
  ] as const)
    v.prop('race-cone', x, y);
  // trees around the lot
  for (const [x, y] of [
    [0.8, 10],
    [0.8, 20],
    [49.2, 12],
    [49.2, 21],
  ] as const)
    v.prop('tree', x, y, x + y);
  v.prop('street-bench', 12, 29.3, FACE.N);
  v.prop('street-bench', 38, 29.3, FACE.N);
}
