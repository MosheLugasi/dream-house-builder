import type { FurnitureDef } from '../types';
import { carCompact, carFamily, minibus } from './_vehicleCars';
import { bicycle, kickScooter, kidsBike } from './_vehicleCycles';
import { MOTOS } from './_vehicleMotos';
import { tagVehicleParts } from './_vehicleModels';
import { tractor } from './_vehicleTractor';
import { TRUCKS } from './_vehicleTrucks';

/** every mesh a vehicle builds carries `userData.vehiclePart` (see `VehiclePart`) */
const tagged = (def: FurnitureDef): FurnitureDef => ({ ...def, build: (ctx) => tagVehicleParts(def.build(ctx)) });

/**
 * Rideable vehicles. Every item is `noBake`: `build` returns a fresh group whose wheels (and
 * steering pivots) stay separate nodes, listed in `userData.wheels` (see `WheelPart`).
 */
export const VEHICLES: FurnitureDef[] = [bicycle, kidsBike, kickScooter, carCompact, carFamily, minibus, tractor, ...MOTOS, ...TRUCKS].map(tagged);
