/**
 * The detailed road cars: sculpted body, studio GLB (`npm run cars`), sprung chassis, cockpit view and a choice of
 * paint in the vehicle picker. One line per car; per-car physics rows live next to the generic tables
 * (`MODEL_TUNE` and `PERF` in physics/vehicleParams.ts, `SUSPENSION` in physics/chassis.ts, `MODEL_VOICE` in audio/vehicle.ts).
 */
export const ROAD_CARS: readonly string[] = ['car-mustang-gt-2022', 'car-superb-2021', 'car-fiat500-2016', 'car-mx5-2019', 'car-defender110-2020'];

export const isRoadCar = (id: string) => ROAD_CARS.includes(id);
