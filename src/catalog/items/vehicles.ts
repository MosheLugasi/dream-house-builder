import { mustangGT, superb } from './_roadCars';
import { fiat500 } from './road/fiat500';
import { mx5Miata } from './road/mx5';
import { defender110 } from './road/defender';
import type { FurnitureDef } from '../types';
import { carCompact, carFamily, minibus } from './_vehicleCars';
import { bicycle, kickScooter, kidsBike } from './_vehicleCycles';
import { MOTOS } from './_vehicleMotos';
import { tractor } from './_vehicleTractor';
import { RACE_CARS } from './_vehicleRace';
import { TRUCKS } from './_vehicleTrucks';

/**
 * Rideable vehicles. Every item is `noBake`: `build` returns a fresh group whose wheels (and
 * steering pivots) stay separate nodes, listed in `userData.wheels` (see `WheelPart`).
 */
export const VEHICLES: FurnitureDef[] = [
  bicycle,
  kidsBike,
  kickScooter,
  carCompact,
  carFamily,
  mustangGT,
  superb,
  fiat500,
  mx5Miata,
  defender110,
  minibus,
  tractor,
  ...MOTOS,
  // (the race cars right after the sports car)
  ...TRUCKS.flatMap((d) => (d.id === 'car-sports' ? [d, ...RACE_CARS] : [d])),
];
