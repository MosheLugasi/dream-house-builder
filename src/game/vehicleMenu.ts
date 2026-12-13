import type { FurnitureDef } from '../catalog/types';

/** The groups of the vehicle picker (walk mode "🚗 כלי רכב", B), in display order. */
export type VehicleGroupId = 'cycles' | 'motos' | 'cars' | 'heavy' | 'special' | 'air' | 'water';

export interface VehicleGroup {
  id: VehicleGroupId;
  label: string;
  icon: string;
}

export const VEHICLE_GROUPS: readonly VehicleGroup[] = [
  { id: 'cycles', label: 'אופניים וקורקינטים', icon: '🚲' },
  { id: 'motos', label: 'אופנועים', icon: '🏍️' },
  { id: 'cars', label: 'מכוניות', icon: '🚗' },
  { id: 'heavy', label: 'משאיות ואוטובוסים', icon: '🚌' },
  { id: 'special', label: 'רכבי חירום ומיוחדים', icon: '🚒' },
  { id: 'air', label: 'כלי טיס', icon: '✈️' },
  { id: 'water', label: 'כלי שיט', icon: '🚤' },
];

/** small odd ones out that go with the special vehicles rather than with the cars */
const SPECIAL_IDS = /golf|kart|tractor/;

/** Which picker group a catalog vehicle belongs to (null = not a vehicle). */
export function vehicleGroupOf(def: FurnitureDef): VehicleGroupId | null {
  const v = def.vehicle;
  if (!v) return null;
  // aeroplanes and helicopters (kind 'other' + the flight model)
  if (v.aircraft) return 'air';
  // boats (kind 'other' + the boat model): summoned onto the nearest water
  if (v.boat) return 'water';
  switch (v.kind) {
    case 'bicycle':
    case 'scooter':
      return 'cycles';
    case 'motorcycle':
    case 'quad':
      return 'motos';
    case 'bus':
    case 'truck':
      return v.special ? 'special' : 'heavy';
    case 'other':
      return 'special';
    case 'car':
      return v.special || SPECIAL_IDS.test(def.id) ? 'special' : 'cars';
  }
}

export interface VehicleMenuSection extends VehicleGroup {
  items: FurnitureDef[];
}

/** The picker's sections (catalog order inside a group; empty groups left out). */
export function vehicleMenu(defs: readonly FurnitureDef[]): VehicleMenuSection[] {
  return VEHICLE_GROUPS.map((g) => ({ ...g, items: defs.filter((d) => vehicleGroupOf(d) === g.id) })).filter((s) => s.items.length > 0);
}
