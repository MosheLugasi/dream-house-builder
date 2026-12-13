import { describe, expect, it } from 'vitest';
import { Box3, Mesh, type Material } from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import type { WheelPart } from '../src/catalog/types';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { fiat500Car } from '../src/catalog/items/road/fiat500';
import { CLUSTER, drawCluster } from '../src/catalog/items/road/fiat500Cabin';
import { FIAT } from '../src/catalog/items/road/fiat500Shape';
import { fiatStudio } from '../src/catalog/items/road/fiat500Studio';
import { driveCourse } from '../src/dev/driveCourse';
import { SUSPENSION } from '../src/physics/chassis';
import { perfOf, vehicleParams } from '../src/physics/vehicleParams';
import { tunedParams, VehicleSim } from '../src/physics/vehicleSim';
import { MODEL_VOICE } from '../src/audio/vehicle';
import type { PlanarVelocity } from '../src/physics/drive';

const ID = 'car-fiat500-2016';
const def = () => getFurniture(ID)!;

describe('Fiat 500 (312, 2016) • body and running gear', () => {
  it('has the real dimensions, wheelbase, tracks and wheel contact; front-wheel drive with five gears', () => {
    const d = def();
    expect(d.size).toEqual({ w: 1.866, d: 3.571, h: 1.488 });
    expect(d.physics?.mass).toBe(940);
    const p = vehicleParams(d)!;
    expect(p.drive).toBe('fwd');
    expect(p.gears).toHaveLength(5);
    // C514 box: 3.909 first / 0.897 fifth
    expect(p.gears[0] / p.gears[4]).toBeCloseTo(3.909 / 0.897, 1);
    expect(p.track).toBeCloseTo(1.413, 3);
    expect(p.wheelRadius).toBeCloseTo(0.292, 3);
    const root = d.build({ colors: resolveColors(d) });
    roadRig(root)!.reset();
    const box = new Box3().setFromObject(root, true);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeCloseTo(1.488, 2);
    expect(box.max.x - box.min.x).toBeCloseTo(1.866, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(3.571, 1);
    const wheels = root.userData.wheels as WheelPart[];
    expect(wheels).toHaveLength(4);
    expect(wheels[0].steer!.position.z - wheels[2].spin.position.z).toBeCloseTo(2.3, 3);
    expect(Math.abs(wheels[0].steer!.position.x - wheels[1].steer!.position.x)).toBeCloseTo(1.413, 3);
    expect(Math.abs(wheels[2].spin.position.x - wheels[3].spin.position.x)).toBeCloseTo(1.407, 3);
    // the driver sits on the left (+X); the rear overhang is the short one
    expect(d.vehicle!.rider!.x).toBeGreaterThan(0);
    expect(FIAT.d / 2 - wheels[0].steer!.position.z).toBeCloseTo(0.704, 3);
    for (const w of wheels) {
      expect(w.radius).toBe(p.wheelRadius);
      expect(w.spin.getWorldPosition(w.spin.position.clone()).y).toBeCloseTo(0.292, 3);
    }
  });

  it('is tuned on published figures and the class differences that make it a city car', () => {
    const p = vehicleParams(def())!;
    const superb = vehicleParams(getFurniture('car-superb-2021')!)!;
    // ~62 % of the weight on the front axle, high centre of gravity, softer and lighter than the Superb
    expect(p.b / (p.a + p.b)).toBeCloseTo(0.62, 2);
    expect(p.mass).toBe(940);
    expect(p.cgHeight).toBeGreaterThan(superb.cgHeight);
    expect(SUSPENSION[ID].hz).toBeGreaterThan(SUSPENSION['car-superb-2021'].hz);
    expect(perfOf(def())).toEqual({ top: 160, to: [100, 12.9] });
    expect(MODEL_VOICE[ID]).toBeTruthy();
  });

  it('reaches 100 km/h in 12.9 s and 160 km/h flat out within ±5 % (fitted engine)', () => {
    const p = tunedParams(def())!;
    const sim = new VehicleSim(p);
    const v: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
    sim.controls.throttle = 1;
    let t = 0,
      t100 = -1,
      top = 0,
      still = 0;
    while (t < 240 && still < 8) {
      sim.step(v, 0, 1 / 60);
      t += 1 / 60;
      if (t100 < 0 && v.vz >= 100 / 3.6) t100 = t;
      if (v.vz > top + 0.02) {
        top = v.vz;
        still = 0;
      } else still += 1 / 60;
    }
    expect(t100).toBeGreaterThan(12.9 * 0.95);
    expect(t100).toBeLessThan(12.9 * 1.05);
    expect(top * 3.6).toBeGreaterThan(160 * 0.95);
    expect(top * 3.6).toBeLessThan(160 * 1.05);
  });
});

describe('Fiat 500 • chassis on the drive course', () => {
  const gas = { gas: 1, turn: 0, hand: false };
  it('squats and dives more than the Superb, stays upright and level', async () => {
    const pitch = async (id: string) => {
      const r = await driveCourse(id);
      try {
        r.reset();
        let squat = 0,
          dive = 0;
        for (let t = 0; t < 360; t++) {
          r.tick(gas);
          squat = Math.min(squat, r.holder.rotation.x);
        }
        for (let i = 0; i < 40; i++) {
          r.tick({ ...gas, gas: -1 });
          dive = Math.max(dive, r.holder.rotation.x);
        }
        for (let i = 0; i < 240; i++) r.tick({ ...gas, gas: 0 });
        expect(Math.abs(r.holder.rotation.x)).toBeLessThan(0.004);
        expect(Math.abs(r.holder.rotation.z)).toBeLessThan(0.004);
        return { squat, dive };
      } finally {
        r.physics.dispose();
      }
    };
    const fiat = await pitch(ID);
    const superb = await pitch('car-superb-2021');
    expect(fiat.squat).toBeLessThan(-0.002);
    expect(fiat.dive).toBeGreaterThan(superb.dive);
    // a road car, not a boat: under ~3 degrees in an emergency stop
    expect(fiat.dive).toBeLessThan(0.05);
  });

  it('leans into a steady turn without lifting a wheel, and understeers mildly as speed rises', async () => {
    const circle = async (speed: number) => {
      const r = await driveCourse(ID);
      try {
        r.reset(100, 0, speed);
        let roll = 0;
        const keys = { gas: 0.35, turn: 0.35, hand: false };
        for (let i = 0; i < 240; i++) {
          r.tick(keys);
          // hold the speed: a light throttle, lifting if it creeps up
          keys.gas = r.driver.sim.forward < speed ? 0.45 : 0;
          if (i > 120) roll = Math.max(roll, Math.abs(r.holder.rotation.z));
        }
        const v = Math.hypot(r.state.vx, r.state.vz);
        const radius = v / Math.max(1e-3, Math.abs(r.state.yawRate));
        expect(r.state.chassis!.contacts).toBe(4);
        expect(Math.abs(r.holder.rotation.x)).toBeLessThan(0.05);
        return { roll, radius, v };
      } finally {
        r.physics.dispose();
      }
    };
    const slow = await circle(6);
    const fast = await circle(14);
    expect(fast.roll).toBeGreaterThan(slow.roll);
    expect(fast.roll).toBeGreaterThan(0.01);
    expect(fast.roll).toBeLessThan(0.09);
    // same steering, wider circle at speed (understeer), but it still turns
    expect(fast.radius).toBeGreaterThan(slow.radius);
    expect(fast.radius).toBeLessThan(slow.radius * 5);
  });
});

describe('Fiat 500 • cockpit and studio parts', () => {
  it('draws its own round binnacle and centre screen for every gear', () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : (...args: unknown[]) => calls.push(String(key) + ':' + args.length)),
      set: (target, key, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    for (const gear of [-1, 0, 1, 3, 5])
      drawCluster(ctx, 37, { rpm: 3100, gear, controls: { throttle: 0.4, brake: 0 } }, [0, 5]);
    expect(calls.some((c) => c.startsWith('arc'))).toBe(true);
    expect(calls.some((c) => c.startsWith('fillText'))).toBe(true);
    expect(CLUSTER.screen[1]).toBe(CLUSTER.w);
    const rig = roadRig(def().build({ colors: resolveColors(def()) })) as ReturnType<typeof roadRig> & { footprint: number[] };
    expect(rig.footprint).toEqual([3.571, 1.627]);
    expect(rig.gt).toBe(false);
  });

  it('the studio cabin (GLB only) adds seats in the seat colour and stays inside the body', () => {
    const car = fiat500Car(fiatStudio);
    const root = car.build({ colors: { body: '#9fd3c7', seats: '#e7dcc7' } });
    const shell = root.children[0];
    const slots = new Set<string>();
    shell.traverse((o) => {
      const m = (o as Mesh).material as Material | undefined;
      if (m?.userData.roadFinish) slots.add(m.userData.roadFinish);
    });
    for (const slot of ['upholstery', 'hide', 'softTouch', 'piano', 'bright', 'vent']) expect(slots).toContain(slot);
    const box = new Box3().setFromObject(shell, true);
    expect(box.min.y).toBeGreaterThan(-0.001);
    expect(box.max.y).toBeLessThan(1.4885);
    expect(box.max.x).toBeLessThan(FIAT.w / 2 + 0.001);
  });
});
