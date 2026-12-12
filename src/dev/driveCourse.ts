import { plantDensity, separatePlants } from '../physics/foliage';
import * as THREE from 'three';
import { getFurniture, resolveColors } from '../catalog';
import { ROAD_CARS } from '../catalog/items/roadCarIds';
import { loadPhysics, type VehicleState } from '../physics';
import { MotorDriver, type DriverInput, type DriveAssist } from '../render3d/drive/MotorDriver';
import { emptyWorld } from '../render3d/WalkController';

export const cars = ROAD_CARS;
export const lanes = [
  { x: 0, label: 'האצה ובלימה' },
  { x: 8, label: 'מדרכה' },
  { x: -8, label: 'רמפה' },
  { x: 16, label: 'פגיעה בקיר' },
  { x: -16, label: 'רמפה צדית' },
  { x: -24, label: 'שיחים וגדר חיה' },
];
export const brushLane = [
  { id: 'bush', x: -24, z: 9 },
  { id: 'bush', x: -23.42, z: 15 },
  { id: 'bush', x: -24.52, z: 15.1 },
  { id: 'hedge', x: -24.8, z: 25 },
  { id: 'hedge', x: -23.2, z: 25 },
];
export function courseWorld() {
  const road = emptyWorld();
  road.raised = [[8, 16, 10.5, 42, 0.12]];
  road.groundAt = (x, z) => (x >= 8 && x <= 10.5 && z >= 16 && z <= 42 ? 0.12 : 0);
  road.surfaces = [
    {
      x: -8,
      y: 32,
      hw: 3,
      hd: 6,
      y0: 0,
      rotation: 0,
      profileZ: [
        [-6, 0],
        [-2, 0.35],
        [6, 2.1],
      ],
    },
    {
      x: -15,
      y: 30,
      hw: 0.95,
      hd: 5,
      y0: 0,
      rotation: 0,
      profileZ: [
        [-5, 0],
        [5, 1.45],
      ],
    },
  ];
  road.walls.push({ a: { x: 13, y: 28 }, b: { x: 19, y: 28 }, half: 0.25, y0: 0, y1: 2 });
  for (const { id, x, z } of brushLane) {
    const size = getFurniture(id)!.size;
    road.boxes.push({ x, y: z, hw: size.w / 2, hd: size.d / 2, rotation: 0, y0: 0, y1: size.h, foliage: plantDensity(id) });
  }
  separatePlants(road);
  return road;
}

/** Both the interactive course and the regression suite use the production driver and solver. */
export async function driveCourse(id: string, road = courseWorld(), paint?: string) {
  const physics = await loadPhysics();
  const def = getFurniture(id)!;
  const driver = MotorDriver.for(def)!;
  const scene = new THREE.Scene();
  const holder = def.build({ colors: resolveColors(def, paint ? { body: paint } : undefined) });
  holder.rotation.order = 'YXZ';
  scene.add(holder);
  physics.setWorld(road);
  physics.ensureVehicle({ id, def, holder });
  physics.setDriven(id);
  const state: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  function reset(x = 0, z = 0, speed = 0, y = 0, yaw = 0) {
    physics.place(id, x, y, z, yaw, speed);
    holder.position.set(x, y, z);
    holder.rotation.set(0, yaw, 0);
    driver.reset(speed, yaw);
    physics.read(id, state);
  }
  function tick(keys: DriverInput, dt = 1 / 60, assist: DriveAssist = 'realistic', wetness = 0) {
    driver.input(keys, { assist, slope: 0, power: 1, pull: 0, ground: null, wetness }, holder, dt);
    physics.simulate(id, driver.sim, state.y);
    physics.step(dt, { x: state.x, y: state.y, z: state.z, active: false });
    physics.read(id, state);
    const q = state.chassis!;
    holder.position.set(state.x, state.y, state.z);
    holder.quaternion.copy(q.rotation);
    Object.assign(driver.vel, { vx: state.vx, vz: state.vz, w: state.yawRate });
    driver.drawWheels(holder, dt, q.contacts === 0, true);
    return state;
  }
  return { scene, holder, physics, driver, state, reset, tick, road };
}
