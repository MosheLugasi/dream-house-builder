/**
 * Layout of a surface parking lot (pure): rows of 2.5 × 5 m bays on both sides of 6 m aisles. Shared by
 * the `city-parking-lot` catalog item (painted lines) and the zone filler (where parked cars go).
 *
 * Lot-local frame like a catalog item: x across the lot (w), z along its depth (d), origin at the centre.
 * Bays are side by side along x; a row of bays faces an aisle along z.
 */
export const BAY_W = 2.5;
export const BAY_D = 5;
export const AISLE = 6;

export interface Bay {
  x: number;
  z: number;
  /** +1: the bay's closed end is at +z (a car parks nose-in towards +z), -1 the other way */
  dir: 1 | -1;
}

export interface ParkingLayout {
  bays: Bay[];
  /** bay rows: z range and where their closed end is */
  rows: Array<{ z0: number; z1: number; dir: 1 | -1 }>;
  /** x range covered by bays */
  x0: number;
  x1: number;
}

export function parkingLayout(w: number, d: number): ParkingLayout {
  const margin = 0.4;
  const n = Math.max(0, Math.floor((w - 2 * margin) / BAY_W));
  const x0 = (-n * BAY_W) / 2;
  const rows: ParkingLayout['rows'] = [];
  // stack double modules (bays | aisle | bays) from the back (-z); a single one (aisle | bays) if room is left
  let z = -d / 2;
  const end = d / 2;
  while (z + 2 * BAY_D + AISLE <= end + 1e-6) {
    rows.push({ z0: z, z1: z + BAY_D, dir: -1 });
    rows.push({ z0: z + BAY_D + AISLE, z1: z + 2 * BAY_D + AISLE, dir: 1 });
    z += 2 * BAY_D + AISLE;
  }
  if (z + BAY_D + AISLE <= end + 1e-6) {
    rows.push({ z0: z + AISLE, z1: z + AISLE + BAY_D, dir: 1 });
    z += BAY_D + AISLE;
  }
  // centre the modules in the depth
  const shift = (end - z) / 2;
  for (const r of rows) {
    r.z0 += shift;
    r.z1 += shift;
  }
  const bays: Bay[] = [];
  for (const r of rows) {
    for (let i = 0; i < n; i++) bays.push({ x: x0 + BAY_W * (i + 0.5), z: (r.z0 + r.z1) / 2, dir: r.dir });
  }
  return { bays, rows, x0, x1: -x0 };
}
