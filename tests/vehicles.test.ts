import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, getFurniture, resolveColors } from '../src/catalog';
import type { FurnitureDef, WheelPart } from '../src/catalog/types';
import { VEHICLE_GROUPS, vehicleGroupOf, vehicleMenu } from '../src/game/vehicleMenu';
import { useVehicles } from '../src/store/vehicles';
import { emptyWorld, WalkController, type WalkVehicle, type WalkWorld } from '../src/render3d/WalkController';
import { circleFree, findExitSpot, findSpawnSpot, footprintFree, hornOf, riderRig, specialLoop, STAND_RADIUS, vehicleIcon } from '../src/render3d/vehicleSpots';

const VEHICLES = FURNITURE.filter((d) => d.vehicle);
const HEBREW = /[֐-׿]/;

describe('vehicle catalog', () => {
  it('has many kinds: at least five motorcycles and the new cars, trucks and emergency vehicles', () => {
    const kinds = (k: string) => VEHICLES.filter((d) => d.vehicle!.kind === k).length;
    expect(kinds('motorcycle')).toBeGreaterThanOrEqual(5);
    expect(kinds('quad')).toBeGreaterThanOrEqual(1);
    expect(kinds('truck')).toBeGreaterThanOrEqual(4);
    for (const id of ['ambulance', 'fire-truck', 'ice-cream-truck', 'car-police', 'city-bus', 'car-taxi', 'moto-sport', 'moto-cruiser', 'moto-dirt', 'moto-vespa']) {
      expect(getFurniture(id)?.vehicle, id).toBeTruthy();
    }
  });

  it.each(VEHICLES.map((d) => [d.id, d] as [string, FurnitureDef]))('%s: a valid spec, wheels, builds in Node', (_id, def) => {
    const v = def.vehicle!;
    expect(v.maxSpeed).toBeGreaterThan(0);
    expect(v.acceleration).toBeGreaterThan(0);
    expect(v.wheelbase).toBeGreaterThan(0);
    expect(v.wheelbase).toBeLessThan(def.size.d);
    expect(v.maxSteer).toBeGreaterThan(0);
    expect(v.maxSteer).toBeLessThan(1.2);
    expect(v.radius).toBeGreaterThan(0);
    expect(v.prompt).toMatch(HEBREW);
    expect(def.noBake).toBe(true);
    // the rider sits / stands on the vehicle
    expect(Math.abs(v.rider.x)).toBeLessThanOrEqual(def.size.w / 2);
    expect(Math.abs(v.rider.z)).toBeLessThanOrEqual(def.size.d / 2);
    expect(v.rider.y).toBeGreaterThanOrEqual(0);
    expect(v.rider.y).toBeLessThan(def.size.h);
    if (v.kind === 'motorcycle' || v.kind === 'quad') {
      // hands on the grips, feet on the pegs, no pedalling
      expect(v.rider.pose).toBe('moto');
      expect(v.rider.hands).toBeTruthy();
      expect(v.rider.feet).toBeTruthy();
      expect(v.engine).toBeTruthy();
    }
    if (v.rider.hands) expect(v.rider.hands.y).toBeGreaterThan(v.rider.y);
    if (v.special) expect(specialLoop(v)).toBeTruthy();
    // builds without a DOM, with wheels that spin
    const obj = def.build({ colors: resolveColors(def) });
    const wheels = (obj.userData.wheels ?? []) as WheelPart[];
    // (aircraft roll on their landing gear, animated by their own rig: tests/aircraft.test.ts)
    // (boats float: physics/boat.ts)
    if (!v.aircraft && !v.boat) expect(wheels.length, 'wheels').toBeGreaterThanOrEqual(def.id === 'skateboard-ride' ? 2 : v.kind === 'bicycle' || v.kind === 'scooter' || v.kind === 'motorcycle' ? 2 : 3);
    for (const w of wheels) {
      expect(w.spin).toBeInstanceOf(THREE.Object3D);
      expect(w.radius).toBeGreaterThan(0);
    }
    // the emergency vehicles switch their lamps through userData.beacons
    if (v.special && v.special !== 'ice-cream') expect(obj.userData.beacons, 'beacons').toBeTruthy();
    // every vehicle is in a picker group
    expect(vehicleGroupOf(def)).not.toBeNull();
  });

  it('gives every vehicle a horn and the rider a grip relative to the seat', () => {
    expect(hornOf(getFurniture('city-bus')!.vehicle!).sfx).toBe('bus-horn');
    expect(hornOf(getFurniture('bicycle')!.vehicle!).sfx).toBe('bike-bell');
    expect(hornOf(getFurniture('moto-sport')!.vehicle!).pitch).toBeGreaterThan(1);
    const spec = getFurniture('moto-cruiser')!.vehicle!;
    const rig = riderRig(spec)!;
    expect(rig.grip!.z).toBeCloseTo(spec.rider.hands!.z - spec.rider.z, 6);
    expect(rig.pegs!.y).toBeCloseTo(spec.rider.feet!.y, 6);
    expect(riderRig({ ...spec, rider: { x: 0, y: 0.5, z: 0, pose: 'sit' } })).toBeUndefined();
  });
});

describe('get-in button icons', () => {
  it('match the vehicle', () => {
    const icon = (id: string) => vehicleIcon(getFurniture(id)!);
    expect(icon('bicycle')).toBe('🚲');
    expect(icon('kick-scooter')).toBe('🛴');
    expect(icon('skateboard-ride')).toBe('🛹');
    expect(icon('moto-sport')).toBe('🏍️');
    expect(icon('car-police')).toBe('🚓');
    expect(icon('ambulance')).toBe('🚑');
    expect(icon('fire-truck')).toBe('🚒');
    expect(icon('city-bus')).toBe('🚌');
    expect(icon('tractor')).toBe('🚜');
    expect(icon('car-family')).toBe('🚗');
    for (const d of VEHICLES) expect(vehicleIcon(d).length).toBeGreaterThan(0);
  });
});

describe('vehicle picker', () => {
  it('groups the vehicles in the fixed order, every vehicle exactly once', () => {
    const menu = vehicleMenu(FURNITURE);
    expect(menu.map((s) => s.id)).toEqual(VEHICLE_GROUPS.map((g) => g.id));
    const ids = menu.flatMap((s) => s.items.map((d) => d.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(VEHICLES.length);
    const group = (id: string) => menu.find((s) => s.items.some((d) => d.id === id))!.id;
    expect(group('bicycle')).toBe('cycles');
    expect(group('kick-scooter')).toBe('cycles');
    expect(group('moto-dirt')).toBe('motos');
    expect(group('atv-quad')).toBe('motos');
    expect(group('car-family')).toBe('cars');
    expect(group('car-sports')).toBe('cars');
    expect(group('garbage-truck')).toBe('heavy');
    expect(group('city-bus')).toBe('heavy');
    expect(group('ambulance')).toBe('special');
    expect(group('fire-truck')).toBe('special');
    expect(group('ice-cream-truck')).toBe('special');
    expect(group('car-police')).toBe('special');
    expect(group('tractor')).toBe('special');
    for (const g of VEHICLE_GROUPS) expect(g.label).toMatch(HEBREW);
  });

  it('a choice becomes one request; placing waits for a click', () => {
    const st = useVehicles.getState();
    st.setOpen(true);
    st.setPlacing('moto-sport');
    expect(useVehicles.getState().open).toBe(false);
    expect(useVehicles.getState().placing).toBe('moto-sport');
    st.summon('moto-sport', { x: 3, y: 4 });
    const req = useVehicles.getState().request!;
    expect(req).toMatchObject({ catalogId: 'moto-sport', at: { x: 3, y: 4 }, heading: null });
    expect(useVehicles.getState().placing).toBeNull();
    st.summon('ambulance');
    const next = useVehicles.getState().request!;
    expect(next.seq).toBeGreaterThan(req.seq);
    st.done(req.seq); // an old request: nothing happens
    expect(useVehicles.getState().request).toBe(next);
    st.done(next.seq);
    expect(useVehicles.getState().request).toBeNull();
  });
});

/** a 10 × 8 room (walls 0.1 thick) with its corner at the origin */
function roomWorld(): WalkWorld {
  const w = emptyWorld();
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 8 },
    { x: 0, y: 8 },
  ];
  for (let i = 0; i < 4; i++) w.walls.push({ a: pts[i], b: pts[(i + 1) % 4], half: 0.05, y0: 0, y1: 2.8 });
  w.floors.push({ levels: [{ y: 0, rooms: [pts] }] });
  return w;
}

describe('where a summoned vehicle appears', () => {
  it('right in front of the walker, facing the same way', () => {
    const world = emptyWorld();
    const s = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 2, d: 4.6 })!;
    expect(s).toBeTruthy();
    expect(s.heading).toBeCloseTo(0, 6);
    expect(s.z).toBeGreaterThan(2);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
  });

  it('never inside a box: beside it instead', () => {
    const world = emptyWorld();
    world.boxes.push({ id: 'wall-of-boxes', x: 0, y: 4, hw: 3, hd: 1.5, rotation: 0, y0: 0, y1: 1 });
    const s = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 2, d: 4.6 })!;
    expect(s).toBeTruthy();
    expect(footprintFree(world, s.x, s.z, s.heading, 2, 4.6, 0)).toBe(true);
  });

  it('indoors: at the nearest free place outside the building', () => {
    const world = roomWorld();
    const s = findSpawnSpot(world, { x: 5, z: 4, y: 0, heading: 0, w: 0.8, d: 2.2 })!;
    expect(s).toBeTruthy();
    const inside = s.x > -0.5 && s.x < 10.5 && s.z > -0.5 && s.z < 8.5;
    expect(inside).toBe(false);
    // the whole bike is clear of the walls
    expect(footprintFree(world, s.x, s.z, s.heading, 0.8, 2.2, 0)).toBe(true);
  });

  it('a car belongs on the street: from a yard it appears on the nearest road, along it', () => {
    // a fenced yard around the walker (open towards the street), the street 20–27 m away along z
    const world = emptyWorld();
    world.walls.push({ a: { x: -6, y: -6 }, b: { x: 6, y: -6 }, half: 0.05, y0: 0, y1: 1.2 });
    world.walls.push({ a: { x: -6, y: -6 }, b: { x: -6, y: 6 }, half: 0.05, y0: 0, y1: 1.2 });
    world.walls.push({ a: { x: 6, y: -6 }, b: { x: 6, y: 6 }, half: 0.05, y0: 0, y1: 1.2 });
    world.boxes.push({ id: 'tree', x: 0, y: 4, hw: 0.4, hd: 0.4, rotation: 0, y0: 0, y1: 4 });
    const road = { on: (_x: number, z: number) => z > 20 && z < 27, heading: () => Math.PI / 2 };
    const s = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 2, d: 4.6, road })!;
    expect(s.z).toBeGreaterThan(20);
    expect(s.z).toBeLessThan(27);
    // along the street (either way), clear to drive off
    expect(Math.abs(Math.sin(s.heading))).toBeCloseTo(1, 5);
    expect(footprintFree(world, s.x, s.z, s.heading, 2, 4.6, 0)).toBe(true);
    // a walker already on the street gets it right in front, as before
    const t = findSpawnSpot(world, { x: 0, z: 23, y: 0, heading: Math.PI / 2, w: 2, d: 4.6, road })!;
    expect(Math.hypot(t.x - 0, t.z - 23)).toBeLessThan(5);
    // without a street nearby: the usual place near the walker
    const u = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 2, d: 4.6, road: { on: () => false, heading: () => null } })!;
    expect(Math.hypot(u.x, u.z)).toBeLessThan(10);
  });

  it('not in water', () => {
    const world = emptyWorld();
    world.surfaceAt = (x) => (x > -3 && x < 3 ? 'water' : 'grass');
    const s = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 1, d: 2 })!;
    expect(Math.abs(s.x)).toBeGreaterThan(3);
  });
});

describe('getting out', () => {
  const q = { x: 0, z: 0, y: 0, phi: 0, w: 2, d: 4.6, riderZ: 0.3, side: 1 as const };

  it('on the door side when it is free', () => {
    const s = findExitSpot(emptyWorld(), q)!;
    expect(s.x).toBeGreaterThan(1);
    expect(Math.abs(s.z - 0.3)).toBeLessThan(0.6);
    expect(s.y).toBe(0);
  });

  it('on the other side when the door side is against a wall – never through it', () => {
    const world = emptyWorld();
    world.walls.push({ a: { x: 1.3, y: -10 }, b: { x: 1.3, y: 10 }, half: 0.1, y0: 0, y1: 3 });
    const s = findExitSpot(world, q)!;
    expect(s.x).toBeLessThan(0);
    expect(circleFree(world, s.x, s.z, STAND_RADIUS, 0)).toBe(true);
  });

  it('behind or in front when both sides are blocked by parked cars', () => {
    const world = emptyWorld();
    world.boxes.push({ id: 'a', x: 2.3, y: 0, hw: 1, hd: 2.3, rotation: 0, y0: 0, y1: 1.5 });
    world.boxes.push({ id: 'b', x: -2.3, y: 0, hw: 1, hd: 2.3, rotation: 0, y0: 0, y1: 1.5 });
    const s = findExitSpot(world, q)!;
    expect(Math.abs(s.z)).toBeGreaterThan(2.3);
  });

  it('a car parked on a raised deck: out at the height of the deck, not off its edge', () => {
    const world = emptyWorld();
    // a 6 × 10 deck 1.2 m up, the car in the middle near its +X edge
    world.surfaces = [{ id: 'deck', x: 1, y: 0, rotation: 0, hw: 3, hd: 5, y0: 0, top: 1.2 }];
    const s = findExitSpot(world, { ...q, x: 2.5, y: 1.2 })!;
    expect(s).toBeTruthy();
    expect(s.y).toBeCloseTo(1.2, 3);
  });
});

function controller() {
  const cam = new THREE.PerspectiveCamera();
  const dom = { addEventListener() {}, removeEventListener() {}, setPointerCapture() {} } as unknown as HTMLElement;
  return new WalkController(cam, dom);
}

function vehicle(id: string, catalogId: string, x: number, z: number, extra: Partial<WalkVehicle> = {}): WalkVehicle {
  const def = getFurniture(catalogId)!;
  const holder = new THREE.Group();
  const body = def.build({ colors: resolveColors(def) });
  holder.add(body);
  holder.userData.body = body;
  holder.position.set(x, 0, z);
  holder.rotation.order = 'YXZ';
  return { id, def, holder, ...extra };
}

describe('every vehicle can be entered and left', () => {
  it('a motorcycle: E gets on (moto pose), it leans in turns, E gets off beside it', () => {
    const walk = controller();
    const world = emptyWorld();
    const v = vehicle('m', 'moto-sport', 0, 0);
    world.vehicles.push(v);
    world.boxes.push({ id: 'm', x: 0, y: 0, hw: 0.37, hd: 1.03, rotation: 0, y0: 0, y1: 1.1 });
    walk.world = world;
    walk.teleport({ x: 1.2, y: 0 }, Math.PI);
    walk.interact();
    expect(walk.currentVehicle).toBe(v);
    expect(walk.character.getPose()).toBe('moto');
    walk.setVirtualKey('KeyW', true);
    for (let i = 0; i < 60; i++) walk.update(1 / 30);
    walk.setVirtualKey('KeyA', true);
    let lean = 0;
    for (let i = 0; i < 30; i++) {
      walk.update(1 / 30);
      lean = Math.max(lean, Math.abs(v.holder.rotation.z));
    }
    expect(lean).toBeGreaterThan(0.15);
    walk.setVirtualKey('KeyW', false);
    walk.setVirtualKey('KeyA', false);
    for (let i = 0; i < 90; i++) walk.update(1 / 30);
    walk.interact();
    expect(walk.driving).toBe(false);
    expect(walk.character.getPose()).toBe('stand');
    const d = Math.hypot(walk.pos.x - v.holder.position.x, walk.pos.y - v.holder.position.z);
    expect(d).toBeGreaterThan(0.4);
    expect(d).toBeLessThan(2.5);
  });

  it('a car whose driver hands it over: wait, then drive; a transient car is never saved', () => {
    const walk = controller();
    const world = emptyWorld();
    let left = 1;
    let parked = 0;
    let exited = 0;
    const v = vehicle('traffic-0', 'car-family', 0, 0, { transient: true, prompt: 'לבקש', handover: () => left, onExit: () => exited++ });
    world.vehicles.push(v);
    walk.world = world;
    walk.onVehicleParked = () => parked++;
    walk.teleport({ x: 2, y: 0 }, Math.PI);
    expect(walk.vehicleAction()!.label).toBe('לבקש');
    walk.interact();
    expect(walk.driving).toBe(false);
    for (let i = 0; i < 20; i++) walk.update(1 / 30);
    expect(walk.driving).toBe(false);
    left = 0;
    for (let i = 0; i < 20; i++) walk.update(1 / 30);
    expect(walk.driving).toBe(true);
    walk.interact();
    expect(walk.driving).toBe(false);
    expect(parked).toBe(0);
    expect(exited).toBe(1);
  });

  it('an emergency vehicle switches its lights and siren with Q (off again when leaving it)', () => {
    const walk = controller();
    const world = emptyWorld();
    const v = vehicle('amb', 'ambulance', 0, 0);
    world.vehicles.push(v);
    walk.world = world;
    walk.drive(v);
    expect(walk.hasSpecial).toBe(true);
    const beacons = (v.holder.userData.body as THREE.Object3D).userData.beacons as { on: boolean };
    walk.toggleSpecial();
    expect(walk.specialActive).toBe(true);
    expect(beacons.on).toBe(true);
    walk.getOut();
    expect(walk.specialActive).toBe(false);
    expect(beacons.on).toBe(false);
  });

  it('cannot get into a car on the other side of a wall', () => {
    const walk = controller();
    const world = emptyWorld();
    world.walls.push({ a: { x: 1, y: -5 }, b: { x: 1, y: 5 }, half: 0.1, y0: 0, y1: 3 });
    world.vehicles.push(vehicle('c', 'car-compact', 0, 0));
    walk.world = world;
    walk.teleport({ x: 2.2, y: 0 }, Math.PI);
    expect(walk.vehicleAction()).toBeNull();
  });
});

describe('room to drive off', () => {
  it('a walker facing a wall gets the vehicle turned away from it', () => {
    const world = emptyWorld();
    // a long wall 5 m in front of the walker (facing +z)
    world.walls.push({ a: { x: -20, y: 5 }, b: { x: 20, y: 5 }, half: 0.1, y0: 0, y1: 3 });
    const s = findSpawnSpot(world, { x: 0, z: 0, y: 0, heading: 0, w: 0.8, d: 2.1 })!;
    expect(s).toBeTruthy();
    // not pointing at the wall
    expect(Math.cos(s.heading)).toBeLessThan(0.5);
  });
});

describe('asking a traffic driver for a ride', () => {
  const road = (): [number, number][] => Array.from({ length: 20 }, (_, i) => [i - 10, 0] as [number, number]);
  const setup = async () => {
    const { Traffic } = await import('../src/render3d/Traffic');
    const { DEFAULT_LOOK } = await import('../src/render3d/characterTypes');
    const t = new Traffic();
    const said: string[] = [];
    t.onSay = (s) => said.push(s);
    t.setRoads(road(), () => 0, () => DEFAULT_LOOK);
    // (one car on a straight east-west road; internal state is read for the checks)
    const car = (t as unknown as { cars: { pos: { x: number; y: number }; heading: number; speed: number; driver: unknown; borrowed: boolean; vehicle: WalkVehicle }[] }).cars[0];
    const me = { pos: { x: 0, y: 0 }, y: 0, driving: false, currentVehicle: null as WalkVehicle | null };
    const step = (s: number) => {
      for (let i = 0; i < Math.round(s * 30); i++) t.update(1 / 30, me as unknown as WalkController, () => {});
    };
    return { t, car, me, said, step };
  };

  it('a car stops for a child in front of it and waits while they walk up to the door', async () => {
    const { car, me, step } = await setup();
    step(2);
    expect(car.speed).toBeGreaterThan(1);
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    // stand on the road ahead of it
    me.pos = { x: car.pos.x + fx * 4.5, y: car.pos.y + fz * 4.5 };
    step(2.5);
    expect(Math.abs(car.speed)).toBeLessThan(0.05);
    // walk to the driver's door (+X side of the car): it keeps waiting
    me.pos = { x: car.pos.x + fz * 2.2, y: car.pos.y - fx * 2.2 };
    step(4);
    expect(Math.abs(car.speed)).toBeLessThan(0.05);
    // ... but not for ever
    step(8);
    expect(car.speed).toBeGreaterThan(0.5);
  });

  it('the driver stops, steps out, says something kind, and the car is lent to the player', async () => {
    const { car, me, said, step } = await setup();
    step(2);
    me.pos = { x: car.pos.x + Math.cos(car.heading) * 2.2, y: car.pos.y - Math.sin(car.heading) * 2.2 };
    const wait = car.vehicle.handover!();
    expect(wait).toBeGreaterThan(1);
    expect(car.driver).toBeTruthy();
    step(wait + 0.5);
    expect(car.driver).toBeNull();
    expect(said.length).toBe(1);
    expect(said[0]).toMatch(HEBREW);
    expect(car.borrowed).toBe(true);
    expect(car.vehicle.handover!()).toBe(0);
  });
});
