import { describe, expect, it } from 'vitest';
import { getFurniture } from '../src/catalog';
import { cars, driveCourse } from '../src/dev/driveCourse';
import { perfOf } from '../src/physics/vehicleParams';

const gas = { gas: 1, turn: 0, hand: false },
  coast = { ...gas, gas: 0 };
describe.each(cars)('%s • sprung body', (id) => {
  it('accelerates and brakes with physical weight transfer, then parks level', async () => {
    const r = await driveCourse(id);
    try {
      r.reset();
      // the published 0–100 km/h time (physics/vehicleParams PERF), on the full sprung chassis
      const real = perfOf(getFurniture(id)!).to[1];
      let t = 0;
      for (; t < 60 * real * 1.3 && r.state.vz < 100 / 3.6; t++) {
        r.tick(gas);
        if (t === 29) {
          expect(r.holder.rotation.x).toBeLessThan(-0.001);
          expect(r.driver.sim.wheels[2].load).toBeGreaterThan(
            (r.driver.p.mass * 9.81 * r.driver.p.a) / (2 * (r.driver.p.a + r.driver.p.b)),
          );
        }
      }
      expect(t / 60).toBeLessThan(real * 1.13);
      expect(t / 60).toBeGreaterThan(real * 0.89);
      for (let i = 0; i < 35; i++) r.tick({ ...gas, gas: -1 });
      expect(r.holder.rotation.x).toBeGreaterThan(0.003);
      expect(r.state.vz).toBeLessThan(25);
      r.physics.setDriven(null);
      r.physics.park(id);
      expect(r.holder.position.y).toBeCloseTo(0);
    } finally {
      r.physics.dispose();
    }
  });
  it('loads one side on a kerb and returns to level after the edge', async () => {
    const r = await driveCourse(id);
    try {
      r.reset(8, 11, 7);
      let peak = 0;
      for (let i = 0; i < 360; i++) {
        r.tick(i < 140 ? coast : gas);
        peak = Math.max(peak, Math.abs(r.holder.rotation.z));
        if (i === 120) {
          expect(r.state.y).toBeCloseTo(0.06, 1);
          expect(r.holder.rotation.z).toBeGreaterThan(0.035);
        }
      }
      expect(peak).toBeGreaterThan(0.05);
      expect(r.state.z).toBeGreaterThan(46);
      expect(Math.abs(r.holder.rotation.z)).toBeLessThan(0.02);
    } finally {
      r.physics.dispose();
    }
  });
  it('leaves the ramp, loses all grip, flies under gravity and lands', async () => {
    const r = await driveCourse(id);
    try {
      r.reset(-8, 18, 17);
      let peak = 0,
        free = 0;
      for (let i = 0; i < 210; i++) {
        const prev = r.state.chassis?.vy;
        const s = r.tick(coast);
        peak = Math.max(peak, s.y);
        if (s.chassis!.contacts === 0 && s.y > 2.2) {
          if (free > 0) expect(s.chassis!.vy - prev!).toBeCloseTo(-9.81 / 60, 2);
          free++;
          expect(r.driver.sim.wheels.every((w) => w.load === 0)).toBe(true);
        }
      }
      expect(peak).toBeGreaterThan(2.2);
      expect(free).toBeGreaterThan(10);
      expect(r.state.y).toBeCloseTo(0, 1);
      expect(r.state.chassis!.contacts).toBe(4);
    } finally {
      r.physics.dispose();
    }
  });
  it('resolves a wall impact and resets without residual rotation', async () => {
    const r = await driveCourse(id);
    try {
      r.reset(16, 12, 22);
      for (let i = 0; i < 60; i++) r.tick(coast);
      expect(r.state.z).toBeLessThan(26);
      expect(r.state.vz).toBeLessThan(2);
      r.reset();
      for (let i = 0; i < 45; i++) r.tick(coast);
      expect(r.state.y).toBeCloseTo(0);
      expect(r.state.chassis!.rotation.w).toBeCloseTo(1);
    } finally {
      r.physics.dispose();
    }
  });
  it('rolls on a split ramp and stays controllable in an assisted turn', async () => {
    const r = await driveCourse(id);
    try {
      r.reset(-16, 15, 16);
      let roll = 0;
      for (let i = 0; i < 165; i++) {
        r.tick(coast);
        roll = Math.max(roll, Math.abs(r.holder.rotation.z));
      }
      expect(roll).toBeGreaterThan(Math.PI / 2);
      r.reset(100, 0, 12);
      for (let i = 0; i < 150; i++) r.tick({ ...gas, turn: 1 }, 1 / 60, 'easy');
      expect(Math.abs(r.holder.rotation.z)).toBeLessThan(0.3);
      expect(Math.abs(r.state.yaw)).toBeGreaterThan(0.1);
    } finally {
      r.physics.dispose();
    }
  });
});

it('walk controller follows the real jump once and can recover with R', async () => {
  const { WalkController } = await import('../src/render3d/WalkController');
  const { PerspectiveCamera } = await import('three');
  const { getFurniture } = await import('../src/catalog');
  const r = await driveCourse(cars[0]);
  try {
    const walk = new WalkController(new PerspectiveCamera(), {} as HTMLElement);
    walk.physics = r.physics;
    walk.world = r.road;
    r.reset(-8, 18);
    walk.ride({ id: cars[0], holder: r.holder, def: getFurniture(cars[0])!, transient: true });
    walk.setVehicleSpeed(17);
    const events: string[] = [];
    walk.airListeners.add((e) => events.push(e.phase));
    let high = 0;
    for (let i = 0; i < 210; i++) {
      walk.update(1 / 60);
      high = Math.max(high, r.holder.position.y);
    }
    expect(high).toBeGreaterThan(2.2);
    expect(events).toEqual(['takeoff', 'land']);
    walk.unstick();
    walk.update(1 / 60);
    expect(walk.vehicleSpeed).toBeCloseTo(0, 1);
  } finally {
    r.physics.dispose();
  }
});

it('transfers more speed to a lighter parked car at the same impact speed', async () => {
  const { getFurniture } = await import('../src/catalog');
  const { Group } = await import('three');
  async function impact(mass: number) {
    const r = await driveCourse(cars[0]);
    try {
      const holder = new Group();
      holder.position.set(0, 0, 12);
      r.scene.add(holder);
      const def = { ...getFurniture(cars[1])!, physics: { mass } };
      r.physics.ensureVehicle({ id: 'target', holder, def });
      r.reset(0, 0, 15);
      const other = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, yawRate: 0 };
      let fastest = 0;
      for (let i = 0; i < 55; i++) {
        r.tick(coast);
        r.physics.read('target', other);
        fastest = Math.max(fastest, other.vz);
      }
      expect(fastest).toBeGreaterThan(1);
      return fastest;
    } finally {
      r.physics.dispose();
    }
  }
  expect(await impact(900)).toBeGreaterThan(await impact(2500));
});
