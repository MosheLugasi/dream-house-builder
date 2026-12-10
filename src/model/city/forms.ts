/**
 * Storey heights of the city building items (pure; shared by the catalog builders and the zone filler).
 * An item's height `h` is: ground floor + (floors - 1) × typical floor + `extra` (parapet and roof
 * equipment: solar water heaters, plant rooms, the stair / lift room).
 */
export interface CityForm {
  /** ground floor height (shops and lobbies are taller), m */
  ground: number;
  /** floor-to-floor height of the upper floors, m */
  floor: number;
  /** above the roof slab: parapet + roof equipment, m */
  extra: number;
  /** allowed number of floors */
  min: number;
  max: number;
}

export const CITY_FORMS: Record<string, CityForm> = {
  'city-apartments': { ground: 3.4, floor: 3, extra: 3, min: 2, max: 10 },
  'city-apartments-stone': { ground: 3.4, floor: 3, extra: 3, min: 2, max: 10 },
  'city-office-tower': { ground: 5.4, floor: 3.6, extra: 4.6, min: 8, max: 26 },
  'city-office-block': { ground: 4.8, floor: 3.5, extra: 3.2, min: 3, max: 12 },
  'city-mixed': { ground: 4.2, floor: 3, extra: 1.8, min: 1, max: 5 },
  'city-walkup': { ground: 3.2, floor: 3, extra: 2.4, min: 2, max: 5 },
  'city-house': { ground: 3, floor: 2.9, extra: 2.6, min: 1, max: 3 },
  'city-clinic': { ground: 4.2, floor: 3.6, extra: 3, min: 1, max: 4 },
  'city-hospital': { ground: 4.8, floor: 3.8, extra: 3.6, min: 3, max: 8 },
  'city-police': { ground: 3.8, floor: 3.4, extra: 2.2, min: 1, max: 4 },
  'city-school': { ground: 3.8, floor: 3.6, extra: 1.8, min: 1, max: 4 },
};

const round = (v: number) => Math.round(v * 100) / 100;

/** Height of an item with `floors` floors. */
export function formHeight(id: string, floors: number): number {
  const f = CITY_FORMS[id];
  if (!f) throw new Error(`no city form for ${id}`);
  const n = Math.max(f.min, Math.min(f.max, Math.round(floors)));
  return round(f.ground + (n - 1) * f.floor + f.extra);
}

/** Number of floors that fit in height `h`. */
export function formFloors(id: string, h: number): number {
  const f = CITY_FORMS[id];
  if (!f) return 1;
  const n = Math.floor((h - f.extra - f.ground) / f.floor + 1e-3) + 1;
  return Math.max(1, Math.min(f.max, n));
}
