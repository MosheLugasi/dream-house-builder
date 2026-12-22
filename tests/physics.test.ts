import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FURNITURE, getFurniture, itemSize } from '../src/catalog';
import type { FurnitureDef } from '../src/catalog/types';
import { applyDrive, applySkid, PLAYER_TYRES, yawOfQuat, type PlanarVelocity } from '../src/physics/drive';
import { overlapDepth, projectBox, type PlanBox } from '../src/physics/footprint';
import { bodyGroups, GROUP, inferMass, physicsProfile, PUSHABLE_MASS } from '../src/physics/profile';
import { crashLevel, crashPlan } from '../src/physics/feedback';
import { physicsFailure } from '../src/physics';
import type { ImpactEvent } from '../src/physics/types';
import { emptyWorld, type WalkBox, type WalkWorld } from '../src/render3d/WalkController';

const def = (id: string): FurnitureDef => {
  const d = getFurniture(id);
  if (!d) throw new Error(`no ${id}`);
  return d;
};
const profileOf = (id: string) => physicsProfile(def(id), def(id).size);

describe('physics profiles (inferred for every catalog item)', () => {
  it('gives every item a finite, sensible body', () => {
    const kinds: Record<string, number> = {};
    for (const d of FURNITURE) {
      const p = physicsProfile(d, itemSize(d, null));
      kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
      for (const v of [p.mass, p.hx, p.hy, p.hz, p.cx, p.cy, p.cz, p.friction, p.restitution]) expect(Number.isFinite(v)).toBe(true);
      if (p.kind === 'dynamic' || p.kind === 'anchored' || p.kind === 'vehicle') {
        expect(p.mass).toBeGreaterThan(0);
        expect(p.hx).toBeGreaterThan(0);
        expect(p.hy).toBeGreaterThan(0);
        expect(p.hz).toBeGreaterThan(0);
      }
      if (p.kind === 'anchored') expect(p.breakImpulse).toBeGreaterThan(0);
    }
    // a good share of the catalog moves, the big things stay put
    expect(kinds.dynamic).toBeGreaterThan(150);
    expect(kinds.static).toBeGreaterThan(100);
    expect(kinds.anchored).toBeGreaterThan(8);
    expect(kinds.vehicle).toBeGreaterThanOrEqual(8);
  });

  it('street furniture: lamp posts and signs are anchored, cones and bins fly, the walker shoves light things', () => {
    expect(profileOf('street-lamp').kind).toBe('anchored');
    expect(profileOf('stop-sign').kind).toBe('anchored');
    expect(profileOf('traffic-light').kind).toBe('anchored');
    // a hydrant takes a much harder hit than a sign
    expect(profileOf('fire-hydrant').breakImpulse).toBeGreaterThan(profileOf('stop-sign').breakImpulse * 3);
    const cone = profileOf('race-cone');
    expect(cone.kind).toBe('dynamic');
    expect(cone.pushable).toBe(true);
    expect(profileOf('trash-bin').pushable).toBe(true);
    const bench = profileOf('street-bench');
    expect(bench.kind).toBe('dynamic');
    expect(bench.pushable).toBe(false);
  });

  it('big and fixed things are static, trees only by their trunk', () => {
    for (const id of ['kiosk', 'bus-stop', 'fountain', 'fit-treadmill']) expect(profileOf(id).kind).toBe('static');
    const tree = profileOf('palm-tree');
    expect(tree.kind).toBe('static');
    expect(tree.hx).toBeLessThan(0.3);
  });

  it('rugs, wall and ceiling things, balls and pets have no body', () => {
    const ids = FURNITURE.filter((d) => d.walkable || d.mount === 'wall' || d.mount === 'ceiling' || d.pet || d.actions?.some((a) => a.kind === 'ball')).map((d) => d.id);
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) expect(profileOf(id).kind).toBe('none');
  });

  it('vehicles: cars are heavy planar bodies floating over kerbs, bikes are light', () => {
    const car = profileOf('car-compact');
    expect(car.kind).toBe('vehicle');
    expect(car.planar).toBe(true);
    expect(car.mass).toBeGreaterThan(800);
    expect(car.cy - car.hy).toBeGreaterThan(0.15); // the body floats above 12 cm kerbs
    const bike = profileOf('bicycle');
    expect(bike.planar).toBe(false);
    expect(bike.mass).toBeLessThan(PUSHABLE_MASS);
  });

  it('mass grows with the size, and a resized item weighs accordingly', () => {
    const d = def('street-bench');
    expect(inferMass(d, { w: 3.6, d: 0.62, h: 0.84 })).toBeCloseTo(inferMass(d, d.size) * 2, 5);
  });

  it('anchored poles use a slim collider around the measured pole', () => {
    const p = physicsProfile(def('street-lamp'), def('street-lamp').size, { pole: { x: 0, z: -0.65, hw: 0.2, hd: 0.2 } });
    expect(p.cz).toBeCloseTo(-0.65);
    expect(p.hz).toBeLessThanOrEqual(0.25);
  });

  it('collision groups: the walker only touches light props; vehicles ignore the ground', () => {
    const member = (g: number) => g >>> 16;
    const filter = (g: number) => g & 0xffff;
    const light = bodyGroups(profileOf('race-cone'));
    const heavy = bodyGroups(profileOf('street-bench'));
    const car = bodyGroups(profileOf('car-compact'));
    expect(filter(light) & GROUP.WALKER).toBeTruthy();
    expect(filter(heavy) & GROUP.WALKER).toBeFalsy();
    expect(member(car)).toBe(GROUP.VEHICLE);
    expect(filter(car) & GROUP.GROUND).toBeFalsy();
    expect(filter(car) & (GROUP.LIGHT | GROUP.HEAVY | GROUP.STATIC | GROUP.VEHICLE)).toBe(GROUP.LIGHT | GROUP.HEAVY | GROUP.STATIC | GROUP.VEHICLE);
  });
});

describe('tyres', () => {
  it('follow the driver within their grip', () => {
    const v: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
    const it = { speed: 10, yawRate: 0.5, ...PLAYER_TYRES };
    for (let i = 0; i < 120; i++) applyDrive(v, 0, it, 1 / 60);
    expect(v.vz).toBeCloseTo(10, 3);
    expect(v.vx).toBeCloseTo(0, 5);
    expect(v.w).toBeCloseTo(0.5, 5);
  });

  it('take a sideways slide out gradually (a crash spins and slides the car for a moment)', () => {
    const v: PlanarVelocity = { vx: 8, vz: 0, w: 3 };
    applyDrive(v, 0, { speed: 0, yawRate: 0, ...PLAYER_TYRES }, 1 / 60);
    expect(v.vx).toBeGreaterThan(7);
    expect(v.w).toBeLessThan(3);
    for (let i = 0; i < 120; i++) applyDrive(v, 0, { speed: 0, yawRate: 0, ...PLAYER_TYRES }, 1 / 60);
    expect(Math.abs(v.vx)).toBeLessThan(1e-6);
  });

  it('braked wheels skid to a stop', () => {
    const v: PlanarVelocity = { vx: 6, vz: 2, w: 1 };
    for (let i = 0; i < 120; i++) applySkid(v, 1 / 60);
    expect(Math.hypot(v.vx, v.vz)).toBe(0);
    expect(v.w).toBe(0);
  });

  it('read the yaw of a quaternion like rotation.y', () => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 2.3, 0));
    expect(yawOfQuat(q.x, q.y, q.z, q.w)).toBeCloseTo(2.3, 6);
  });
});

describe('footprints', () => {
  it('an upright body projects to the walk-world box convention (rotation = −rotation.y)', () => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0));
    const b = projectBox({ x: 1, y: 0, z: 2 }, q, { x: 0.9, y: 0.4, z: 0.3 }, { x: 0, y: 0.4, z: 0 }, {} as PlanBox);
    expect(b.x).toBeCloseTo(1);
    expect(b.y).toBeCloseTo(2);
    expect(b.hw).toBeCloseTo(0.9);
    expect(b.hd).toBeCloseTo(0.3);
    expect(b.rotation).toBeCloseTo(-0.7);
    expect(b.y0).toBeCloseTo(0);
    expect(b.y1).toBeCloseTo(0.8);
  });

  it('a fallen lamp post lies long and low', () => {
    // a 6 m pole knocked over towards +X
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2));
    const b = projectBox({ x: 0, y: 0.1, z: 0 }, q, { x: 0.1, y: 3, z: 0.1 }, { x: 0, y: 3, z: 0 }, {} as PlanBox);
    expect(Math.max(b.hw, b.hd)).toBeCloseTo(3, 4);
    expect(b.y1 - b.y0).toBeCloseTo(0.2, 4);
    expect(b.x).toBeCloseTo(3, 4);
  });

  it('measures overlaps (a chair under a table) and ignores touching boxes', () => {
    const a: PlanBox = { x: 0, y: 0, hw: 1, hd: 0.5, rotation: 0, y0: 0, y1: 0.8 };
    expect(overlapDepth(a, { x: 0.2, y: 0.6, hw: 0.25, hd: 0.25, rotation: 0.3, y0: 0, y1: 0.9 })).toBeGreaterThan(0.05);
    expect(overlapDepth(a, { x: 2, y: 0, hw: 1, hd: 0.5, rotation: 0, y0: 0, y1: 0.8 })).toBe(0);
    // stacked, not overlapping
    expect(overlapDepth(a, { ...a, y0: 0.8, y1: 1.2 })).toBe(0);
  });
});

describe('crash feedback', () => {
  const ev = (impulse: number, over: Partial<ImpactEvent> = {}): ImpactEvent => ({
    id: 'a',
    kind: 'player',
    otherId: null,
    otherKind: 'static',
    dv: impulse / 1200,
    impulse,
    x: 0,
    y: 0,
    z: 0,
    material: 'metal',
    otherMaterial: 'metal',
    mass: 1200,
    ...over,
  });
  it('scales with the impulse', () => {
    expect(crashLevel(10)).toBe(0);
    expect(crashLevel(500)).toBeLessThan(crashLevel(5000));
    expect(crashLevel(1e6)).toBe(1);
    const soft = crashPlan(ev(800));
    const hard = crashPlan(ev(14000));
    expect(hard.level).toBeGreaterThan(soft.level);
    expect(hard.sparks).toBeGreaterThan(soft.sparks);
    expect(hard.shake).toBeGreaterThan(soft.shake);
  });
  it('metal on metal sparks, wood splinters, nothing for a feather touch', () => {
    expect(crashPlan(ev(9000)).sparks).toBeGreaterThan(0);
    expect(crashPlan(ev(9000, { otherMaterial: 'wood', material: 'wood' })).sparks).toBe(0);
    expect(crashPlan(ev(9000, { otherMaterial: 'wood', material: 'wood' })).splinters).toBeGreaterThan(0);
    expect(crashPlan(ev(20)).level).toBe(0);
  });
});

// ---- the Rapier world itself (WebAssembly runs in Node too) ---------------------------------------

async function makeWorld() {
  const { createPhysics } = await import('../src/physics/world');
  const physics = await createPhysics();
  const scene = new THREE.Scene();
  const world: WalkWorld = emptyWorld();
  world.items = [];
  const place = (id: string, catalogId: string, x: number, z: number, rot = 0, y = 0): THREE.Group => {
    const d = def(catalogId);
    const holder = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(d.size.w, d.size.h, d.size.d));
    body.position.y = d.size.h / 2;
    holder.add(body);
    holder.userData.body = body;
    holder.position.set(x, y, z);
    holder.rotation.y = -rot;
    scene.add(holder);
    world.items!.push({ id, def: d, size: d.size, holder });
    world.boxes.push({ id, x, y: z, hw: d.size.w / 2, hd: d.size.d / 2, rotation: rot, y0: y, y1: y + d.size.h } as WalkBox);
    if (d.vehicle) world.vehicles.push({ id, def: d, holder });
    return holder;
  };
  return { physics, scene, world, place };
}

/** drive the car straight along +Z at `speed` until `t` seconds pass; returns the speed left */
function driveFor(physics: Awaited<ReturnType<typeof makeWorld>>['physics'], id: string, speed: number, t: number): number {
  const st = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  let left = speed;
  physics.place(id, 0, 0, 0, 0, speed);
  for (let i = 0; i < Math.round(t * 60); i++) {
    physics.drive(id, { speed: left, yawRate: 0, ...PLAYER_TYRES }, 0);
    physics.step(1 / 60, { x: 50, y: 0, z: 50, active: false });
    physics.read(id, st);
    // the arcade controller reads the speed back every frame (a crash really costs speed)
    left = st.vx * Math.sin(st.yaw) + st.vz * Math.cos(st.yaw);
  }
  return left;
}

describe('rigid-body world (Rapier)', () => {
  it('that breaks down is given up without a word and a new one takes over where the car stands', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    const parked = place('other', 'car-compact', 20, 0);
    physics.setWorld(world);
    physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
    physics.setDriven('car');
    physics.addTraffic('t1', def('car-compact'), new THREE.Group());
    car.position.set(3, 0, 40);
    // what a failure inside the engine is like: this call and every one after it fails
    const raw = (physics as unknown as { world: import('@dimforge/rapier3d-compat').World }).world;
    const { RigidBodyDesc } = (await import('@dimforge/rapier3d-compat')).default;
    const body = raw.createRigidBody(RigidBodyDesc.dynamic());
    raw.removeRigidBody(body);
    const failure = (run: () => void): unknown => {
      try {
        run();
      } catch (e) {
        return e;
      }
      return null;
    };
    const step = () => physics.step(1 / 60, { x: 0, y: 0, z: 0, active: true });
    expect(physicsFailure(failure(() => body.isEnabled()))).toBe(true);
    expect(physicsFailure(failure(step))).toBe(true);
    expect(physicsFailure(new TypeError('x is not a function'))).toBe(false);
    physics.dispose(true);
    physics.removeTraffic('t1');
    expect([car.position.z, parked.position.x]).toEqual([40, 20]);
    const { createPhysics } = await import('../src/physics/world');
    const next = await createPhysics();
    next.setWorld(world);
    expect(next.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car })).toBe(true);
    next.setDriven('car');
    next.step(1 / 60, { x: 0, y: 0, z: 0, active: true });
    expect(car.position.z).toBeCloseTo(40, 1);
    next.dispose();
  });

  it('two things with one id do not bring it down', async () => {
    const { physics, world, place } = await makeWorld();
    place('twin', 'race-cone', 0, 0);
    place('twin', 'race-cone', 0.2, 0);
    for (let k = 0; k < 3; k++) physics.setWorld(world);
    for (let k = 0; k < 30; k++) physics.step(1 / 60, { x: 0, y: 0, z: 0, active: true });
  });

  it('a car sends a cone flying and barely slows down', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    const cone = place('cone', 'race-cone', 0, 6);
    physics.setWorld(world);
    expect(physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car })).toBe(true);
    physics.setDriven('car');
    const hits: ImpactEvent[] = [];
    physics.impacts.add((e) => hits.push(e));
    const left = driveFor(physics, 'car', 10, 1.2);
    expect(left).toBeGreaterThan(9);
    expect(physics.isDisplaced('cone')).toBe(true);
    expect(cone.position.z).toBeGreaterThan(8);
    expect(hits.some((e) => e.id === 'cone')).toBe(true);
    // the walk world is rebuilt (a vehicle parked, a building furnished): what was knocked about stays so
    const z = cone.position.z;
    physics.setWorld(world);
    physics.step(1 / 60, { x: 50, y: 0, z: 50, active: false });
    expect(physics.isDisplaced('cone')).toBe(true);
    expect(cone.position.z).toBeCloseTo(z, 0);
    // reset puts it back exactly
    physics.resetAll();
    expect(cone.position.z).toBeCloseTo(6, 6);
    expect(cone.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6);
    expect(physics.isDisplaced('cone')).toBe(false);
    physics.dispose();
  });

  it('a lamp post stands a gentle bump but topples when hit fast; the car keeps part of its speed', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    place('lamp', 'street-lamp', 0, 6);
    physics.setWorld(world);
    physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
    physics.setDriven('car');
    const slow = driveFor(physics, 'car', 2, 3);
    expect(physics.isBroken('lamp')).toBe(false);
    expect(Math.abs(slow)).toBeLessThan(1);
    const hits: ImpactEvent[] = [];
    physics.impacts.add((e) => hits.push(e));
    const fast = driveFor(physics, 'car', 12, 0.8);
    expect(physics.isBroken('lamp')).toBe(true);
    expect(fast).toBeGreaterThan(3);
    expect(fast).toBeLessThan(11.5);
    expect(hits.some((e) => e.broke)).toBe(true);
    physics.dispose();
  });

  it('the driven car keeps its real acceleration and top speed in the solver (no extra damping)', async () => {
    const { tunedParams, VehicleSim } = await import('../src/physics/vehicleSim');
    const { groundTraction, perfOf } = await import('../src/physics/vehicleParams');
    for (const id of ['car-family', 'car-sports', 'city-bus']) {
      const { physics, world, place } = await makeWorld();
      const car = place('car', id, 0, 0);
      physics.setWorld(world);
      physics.ensureVehicle({ id: 'car', def: def(id), holder: car });
      physics.setDriven('car');
      const p = tunedParams(def(id))!;
      const sim = new VehicleSim(p);
      const t = groundTraction(p, 'asphalt');
      sim.env.grip.fill(t.grip);
      sim.env.rolling.fill(t.rolling);
      sim.controls.throttle = 1;
      const st = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
      const run = (from: number, seconds: number, until = Infinity) => {
        physics.place('car', 0, 0, 0, 0, from);
        sim.reset(from);
        let time = 0;
        for (; time < seconds; time += 1 / 60) {
          physics.simulate('car', sim, 0);
          physics.step(1 / 60, { x: 500, y: 0, z: 500, active: false });
          physics.read('car', st);
          if (st.vz >= until) break;
        }
        return { time, speed: st.vz };
      };
      const perf = perfOf(def(id));
      const sprint = run(0, 60, perf.to[0] / 3.6);
      expect(sprint.time, `${id} 0–${perf.to[0]}`).toBeLessThan(perf.to[1] * 1.12);
      expect(sprint.time, `${id} 0–${perf.to[0]}`).toBeGreaterThan(perf.to[1] * 0.88);
      // just under the top speed, flat out: it still gains (it used to lose 2.5 m/s² to the body's damping)
      const near = (perf.top / 3.6) * 0.95;
      expect(run(near, 2).speed, `${id} near the top`).toBeGreaterThan(near);
      physics.dispose();
    }
  });

  it('a wall stops the car hard and it bounces a little', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    world.walls.push({ a: { x: -5, y: 6 }, b: { x: 5, y: 6 }, half: 0.1, y0: 0, y1: 3 });
    physics.setWorld(world);
    physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
    physics.setDriven('car');
    const hits: ImpactEvent[] = [];
    physics.impacts.add((e) => hits.push(e));
    const left = driveFor(physics, 'car', 10, 1);
    expect(left).toBeLessThan(0.5);
    const st = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
    physics.read('car', st);
    expect(st.z).toBeLessThan(6 - 1.85 + 0.05);
    const hit = hits.find((e) => e.kind === 'player');
    expect(hit?.otherKind).toBe('static');
    expect(hit!.dv).toBeGreaterThan(8);
    physics.dispose();
  });

  it('a parked car of the same weight is shoved and both share the momentum', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    const parked = place('parked', 'car-family', 0, 7);
    physics.setWorld(world);
    physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
    physics.setDriven('car');
    const left = driveFor(physics, 'car', 10, 1.0);
    expect(left).toBeLessThan(8);
    expect(parked.position.z).toBeGreaterThan(7.5);
    physics.resetAll();
    expect(parked.position.z).toBeCloseTo(7, 6);
    physics.dispose();
  });

  it('the walker shoves a bin but not a bench', async () => {
    const { physics, world, place } = await makeWorld();
    const bin = place('bin', 'trash-bin', 0, 1);
    place('bench', 'street-bench', 3, 1);
    physics.setWorld(world);
    expect(physics.pushable.has('bin')).toBe(true);
    expect(physics.pushable.has('bench')).toBe(false);
    for (let i = 0; i < 90; i++) physics.step(1 / 60, { x: 0, y: 0, z: -0.5 + i * 0.025, active: true });
    expect(bin.position.z).toBeGreaterThan(1.2);
    physics.dispose();
  });

  it('props placed overlapping (a chair under a table) do not explode apart', async () => {
    const { physics, world, place } = await makeWorld();
    const table = place('table', 'cafe-table', 0, 0);
    const chair = place('chair', 'cafe-chair', 0.15, 0.1);
    physics.setWorld(world);
    for (let i = 0; i < 60; i++) physics.step(1 / 60, { x: 0.15, y: 0, z: 0.9, active: true });
    expect(table.position.distanceTo(new THREE.Vector3(0, 0, 0))).toBeLessThan(0.3);
    expect(chair.position.distanceTo(new THREE.Vector3(0.15, 0, 0.1))).toBeLessThan(0.6);
    physics.dispose();
  });

  it('things placed floating or standing inside fixed scenery stay where they were placed', async () => {
    const { physics, world, place } = await makeWorld();
    const floating = place('vase', 'trash-bin', 0, 0, 0, 1.2);
    // a big static box (a stage) with a bin standing half inside it
    world.boxes.push({ id: 'stage', x: 5, y: 0, hw: 2, hd: 2, rotation: 0, y0: 0, y1: 0.8 } as WalkBox);
    const sunk = place('bin2', 'trash-bin', 5, 0, 0, 0.5);
    // and one standing on top of it
    const onTop = place('bin3', 'trash-bin', 4, 1, 0, 0.8);
    physics.setWorld(world);
    for (let i = 0; i < 60; i++) physics.step(1 / 60, { x: 30, y: 0, z: 30, active: false });
    expect(floating.position.y).toBeCloseTo(1.2, 5);
    expect(sunk.position.y).toBeCloseTo(0.5, 5);
    expect(onTop.position.y).toBeCloseTo(0.8, 2);
    expect(physics.isDisplaced('bin3')).toBe(false);
    physics.dispose();
  });

  it('a record replaced before it settled (a parked car lent to traffic) does not touch the freed body', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0, 0, 0.3);
    const bin = place('bin', 'trash-bin', 4, 0, 0, 0.2);
    physics.setWorld(world);
    // the same id gets a new record (a traffic car) while the old one still waits to settle (before its first step)
    physics.addTraffic('car', def('car-compact'), car);
    expect(() => {
      for (let i = 0; i < 40; i++) physics.step(1 / 60, { x: 30, y: 0, z: 30, active: false });
    }).not.toThrow();
    expect(Number.isFinite(bin.position.y)).toBe(true);
    physics.dispose();
  });

  it('a prop rebuilt while it was still settling (its holder replaced) does not crash the solver', async () => {
    const { physics, scene, world, place } = await makeWorld();
    place('bin', 'trash-bin', 0, 0);
    physics.setWorld(world);
    // the walk world is rebuilt with a new holder for the same item (a building furnished as you come near)
    const holder = new THREE.Group();
    holder.position.set(0, 0, 0);
    scene.add(holder);
    world.items = world.items!.map((it) => (it.id === 'bin' ? { ...it, holder } : it));
    physics.setWorld(world);
    for (let i = 0; i < 40; i++) physics.step(1 / 60, { x: 30, y: 0, z: 30, active: false });
    expect(physics.isDisplaced('bin')).toBe(false);
    physics.dispose();
  });

  it('fixed boxes follow moves and list changes (most steps only compare their poses)', async () => {
    const { physics, world, place } = await makeWorld();
    interface Col {
      parent(): unknown;
      halfExtents(): { x: number; y: number; z: number } | null;
      translation(): { x: number; y: number; z: number };
      rotation(): { x: number; y: number; z: number; w: number };
    }
    const rapier = (physics as unknown as { world: { colliders: { forEach(f: (c: Col) => void): void } } }).world;
    /** the fixed 2 × 1 × 2 m boxes: "x,z,yaw" sorted */
    const fixed = (): string[] => {
      const out: string[] = [];
      rapier.colliders.forEach((c) => {
        const he = c.parent() ? null : c.halfExtents();
        if (!he || Math.abs(he.x - 1) > 1e-4 || Math.abs(he.y - 0.5) > 1e-4) return;
        const t = c.translation();
        const q = c.rotation();
        out.push(`${t.x.toFixed(2)},${t.z.toFixed(2)},${(-2 * Math.atan2(q.y, q.w)).toFixed(2)}`);
      });
      return out.sort();
    };
    const box = (x: number, id?: string): WalkBox => ({ id, x, y: 5, hw: 1, hd: 1, rotation: 0, y0: 0, y1: 1 }) as WalkBox;
    const walker = { x: 50, y: 0, z: 50, active: false };
    const a = box(0);
    world.boxes.push(a, box(10));
    physics.setWorld(world);
    physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['0.00,5.00,0.00', '10.00,5.00,0.00']);
    // moved and turned in place (a door, a game's obstacle)
    a.x = 3;
    a.rotation = 0.5;
    physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['10.00,5.00,0.00', '3.00,5.00,0.50']);
    // one box swapped for another: the list keeps its length
    world.boxes[1] = box(-10);
    physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['-10.00,5.00,0.00', '3.00,5.00,0.50']);
    world.boxes.push(box(20));
    physics.step(1 / 60, walker);
    expect(fixed()).toHaveLength(3);
    world.boxes.splice(0, 1);
    physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['-10.00,5.00,0.00', '20.00,5.00,0.00']);
    // a box whose item becomes a body is no fixed collider any more (same list, a new record)
    const bin = place('bin', 'trash-bin', 30, 0);
    physics.setWorld(world);
    physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['-10.00,5.00,0.00', '20.00,5.00,0.00']);
    expect(bin.parent).toBeTruthy();
    // many steps with nothing changed (the cheap path) and the full pass in between change nothing
    for (let i = 0; i < 130; i++) physics.step(1 / 60, walker);
    expect(fixed()).toEqual(['-10.00,5.00,0.00', '20.00,5.00,0.00']);
    physics.dispose();
  });
});

describe('street collisions across vehicle types', () => {
  it('moves a planter without arresting the car', async () => {
    const { physics, world, place } = await makeWorld();
    const car = place('car', 'car-compact', 0, 0);
    const pot = place('pot', 'planter', 0, 6);
    physics.setWorld(world);
    physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
    physics.setDriven('car');
    expect(driveFor(physics, 'car', 10, 1)).toBeGreaterThan(2);
    expect(pot.position.z).toBeGreaterThan(6.2);
    physics.dispose();
  });

  it('releases a struck sign once and restores the anchor on reset', async () => {
    const { physics, world, place } = await makeWorld();
    place('sign', 'stop-sign', 0, 0);
    physics.setWorld(world);
    const loss = physics.strikeProp('sign', 15, 0, 1200, 0.8);
    expect(loss).toBeGreaterThan(0);
    expect(loss).toBeLessThan(0.15);
    expect(physics.isBroken('sign')).toBe(true);
    expect(physics.strikeProp('sign', 15, 0, 1200, 0.8)).toBe(0);
    physics.resetAll();
    expect(physics.isBroken('sign')).toBe(false);
    physics.dispose();
  });

  it('lets a person push a small pot', () => {
    const pot = physicsProfile(def('planter'), { w: 0.38, d: 0.38, h: 0.52 });
    expect(pot.pushable).toBe(true);
    expect(pot.mass).toBeLessThan(40);
  });
});

it('a hard collision shatters a loose vase and reset restores it', async () => {
  const { physics, world, place } = await makeWorld();
  const car = place('car', 'car-compact', 0, 0);
  const vase = place('fragile', 'floor-vase', 0, 6);
  physics.setWorld(world);
  physics.ensureVehicle({ id: 'car', def: def('car-compact'), holder: car });
  physics.setDriven('car');
  driveFor(physics, 'car', 15, 1);
  expect(vase.visible).toBe(false);
  physics.resetAll();
  expect(vase.visible).toBe(true);
  physics.dispose();
});
