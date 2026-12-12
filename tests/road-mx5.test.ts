import { describe, expect, it } from 'vitest';
import { Box3, type BufferAttribute } from 'three';
import { buildSkin } from '../src/catalog/items/road/mx5Body';
import { getFurniture, resolveColors } from '../src/catalog';
import type { WheelPart } from '../src/catalog/types';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { SUSPENSION } from '../src/physics/chassis';
import { groundTraction, PERF, vehicleParams } from '../src/physics/vehicleParams';
import { timeToSpeed, tunedParams, VehicleSim } from '../src/physics/vehicleSim';
import type { PlanarVelocity } from '../src/physics/drive';
import { driveCourse } from '../src/dev/driveCourse';

const id = 'car-mx5-2019';
const def = getFurniture(id)!;
const build = () => def.build({ colors: resolveColors(def) });

describe('Mazda MX-5 (ND2) model', () => {
  it('has the real dimensions, wheel positions and a low open cockpit', () => {
    const root = build();
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root, true);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeCloseTo(def.size.h, 2);
    expect(box.max.x - box.min.x).toBeCloseTo(def.size.w, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(3.915, 1);
    // the body skin without the mirrors: 3915 × 1735, standing clear of the ground (~135 mm)
    const skin = buildSkin();
    const body = new Box3().setFromBufferAttribute(skin.paint.attributes.position as BufferAttribute);
    expect(body.max.z - body.min.z).toBeGreaterThan(3.89);
    expect(body.max.z - body.min.z).toBeLessThan(3.925);
    expect(Math.abs(body.max.x - body.min.x - 1.735)).toBeLessThan(0.012);
    const under = new Box3().setFromBufferAttribute(skin.under.attributes.position as BufferAttribute);
    expect(under.min.y).toBeGreaterThan(0.13);
    // the windscreen frame is the highest point (the top is folded), about 5 cm under the roof-up 1230
    expect(def.size.h).toBeGreaterThan(1.17);
    expect(def.size.h).toBeLessThan(1.23);
    const wheels = root.userData.wheels as WheelPart[];
    expect(wheels).toHaveLength(4);
    expect(wheels[0].steer!.position.z - wheels[2].spin.position.z).toBeCloseTo(2.31, 3);
    expect(Math.abs(wheels[0].steer!.position.x - wheels[1].steer!.position.x)).toBeCloseTo(1.495, 3);
    expect(Math.abs(wheels[2].spin.position.x - wheels[3].spin.position.x)).toBeCloseTo(1.505, 3);
    // 205/45 R17 standing on the ground
    for (const w of wheels) {
      expect(w.radius).toBeCloseTo(0.308, 3);
      expect((w.steer ?? w.spin).position.y).toBeCloseTo(w.radius, 3);
    }
    // the driver sits low behind the wheel, eyes under the windscreen header, left-hand drive
    const rig = roadRig(root)!;
    expect(def.vehicle!.rider!.x).toBeGreaterThan(0.25);
    expect(def.vehicle!.rider!.y).toBeLessThan(0.35);
    expect(rig.eye.y).toBeGreaterThan(0.9);
    expect(rig.eye.y).toBeLessThan(def.size.h - 0.12);
    expect(rig.wheel.position.x).toBeCloseTo(def.vehicle!.rider!.x, 2);
  });

  it('is a light rear-driven roadster with a six-speed box and a near 50 : 50 balance', () => {
    const p = vehicleParams(def)!;
    expect(p.drive).toBe('rwd');
    expect(p.gears).toHaveLength(6);
    expect(p.gears[0] / p.gears[5]).toBeCloseTo(3.709 / 0.832, 1);
    expect(p.redline).toBe(7500);
    expect(p.mass).toBe(1060);
    expect(p.wheelRadius).toBeCloseTo(0.308, 3);
    expect(p.track).toBeCloseTo(1.5, 2);
    const front = p.b / (p.a + p.b);
    expect(front).toBeGreaterThan(0.5);
    expect(front).toBeLessThan(0.54);
    expect(p.a + p.b).toBeCloseTo(2.31, 2);
    expect(p.cgHeight).toBeLessThan(0.46);
    expect(SUSPENSION[id]).toBeDefined();
  });

  it('fits the real 0–100 km/h time and top speed within 5 %', () => {
    const p = tunedParams(def)!;
    const perf = PERF[id];
    expect(perf).toEqual({ top: 219, to: [100, 6.5] });
    const t = timeToSpeed(p, 100 / 3.6, 30);
    expect(t).toBeGreaterThan(6.5 * 0.95);
    expect(t).toBeLessThan(6.5 * 1.05);
    // flat out from 150 km/h until it stops gaining
    const sim = new VehicleSim(p);
    const g = groundTraction(p, 'asphalt');
    sim.env.grip.fill(g.grip);
    sim.env.rolling.fill(g.rolling);
    sim.controls.throttle = 1;
    sim.reset(150 / 3.6);
    const v: PlanarVelocity = { vx: 0, vz: 150 / 3.6, w: 0 };
    let top = 0;
    for (let i = 0; i < 120 * 30; i++) {
      sim.step(v, 0, 1 / 30);
      top = Math.max(top, v.vz);
    }
    expect(top * 3.6).toBeGreaterThan(219 * 0.95);
    expect(top * 3.6).toBeLessThan(219 * 1.05);
  });
});

describe('Mazda MX-5 on the proving ground', () => {
  const gas = { gas: 1, turn: 0, hand: false },
    coast = { ...gas, gas: 0 };

  it('squats on launch and dives under braking, modestly, and stops straight', async () => {
    const r = await driveCourse(id);
    try {
      r.reset();
      let squat = 0;
      for (let t = 0; t < 150; t++) {
        r.tick(gas);
        squat = Math.min(squat, r.holder.rotation.x);
      }
      expect(squat).toBeLessThan(-0.004);
      expect(squat).toBeGreaterThan(-0.045);
      let dive = 0;
      for (let t = 0; t < 240 && r.state.vz > 0.3; t++) {
        r.tick({ ...gas, gas: -1 });
        dive = Math.max(dive, r.holder.rotation.x);
      }
      expect(dive).toBeGreaterThan(0.006);
      expect(dive).toBeLessThan(0.05);
      expect(r.state.vz).toBeLessThan(0.5);
      expect(Math.abs(r.state.x)).toBeLessThan(0.5);
      expect(Math.abs(r.holder.rotation.z)).toBeLessThan(0.02);
    } finally {
      r.physics.dispose();
    }
  });

  it('leans noticeably in a corner (more than the Mustang) but stays upright and turns in quickly', async () => {
    const corner = async (car: string) => {
      const r = await driveCourse(car);
      try {
        r.reset(100, 0, 14);
        let roll = 0,
          yaw = 0;
        for (let i = 0; i < 150; i++) {
          r.tick({ gas: 0.35, turn: -1, hand: false });
          roll = Math.max(roll, Math.abs(r.holder.rotation.z));
          if (i === 30) yaw = Math.abs(r.state.yaw);
        }
        return { roll, yaw, end: Math.abs(r.holder.rotation.z), contacts: r.state.chassis!.contacts };
      } finally {
        r.physics.dispose();
      }
    };
    const mx5 = await corner(id);
    const gt = await corner('car-mustang-gt-2022');
    expect(mx5.roll).toBeGreaterThan(0.02);
    expect(mx5.roll).toBeLessThan(0.12);
    expect(mx5.roll).toBeGreaterThan(gt.roll);
    expect(mx5.end).toBeLessThan(0.15);
    expect(mx5.contacts).toBeGreaterThanOrEqual(3);
    // half a second in it has already turned further than the heavier, longer Mustang
    expect(mx5.yaw).toBeGreaterThan(gt.yaw);
  });

  it('swings its tail out with the handbrake in a bend and recovers', async () => {
    const run = async (hand: boolean) => {
      const r = await driveCourse(id);
      try {
        r.reset(100, 0, 12);
        for (let i = 0; i < 20; i++) r.tick({ gas: 0, turn: -1, hand: false });
        let slip = 0;
        for (let i = 0; i < 45; i++) {
          const s = r.tick({ gas: 0, turn: -1, hand });
          const along = s.vx * Math.sin(s.yaw) + s.vz * Math.cos(s.yaw),
            across = s.vx * Math.cos(s.yaw) - s.vz * Math.sin(s.yaw);
          slip = Math.max(slip, Math.abs(Math.atan2(across, Math.max(0.5, Math.abs(along)))));
        }
        for (let i = 0; i < 240; i++) r.tick({ gas: -1, turn: 0, hand: false });
        return { slip, upright: Math.abs(r.holder.rotation.z) < 0.05 && Math.abs(r.holder.rotation.x) < 0.05 };
      } finally {
        r.physics.dispose();
      }
    };
    const pulled = await run(true),
      held = await run(false);
    expect(pulled.slip).toBeGreaterThan(held.slip * 1.5);
    expect(pulled.slip).toBeGreaterThan(0.12);
    expect(pulled.upright && held.upright).toBe(true);
  });
});
