import { describe, expect, it } from 'vitest';
import { Box3, Mesh, Vector3 } from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import type { WheelPart } from '../src/catalog/types';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { driveCourse } from '../src/dev/driveCourse';
import type { PlanarVelocity } from '../src/physics/drive';
import { groundTraction, perfOf, vehicleClass } from '../src/physics/vehicleParams';
import { timeToSpeed, tunedParams, VehicleSim } from '../src/physics/vehicleSim';

const ID = 'car-defender110-2020';
const def = () => getFurniture(ID)!;

describe('Land Rover Defender 110 (L663) D300', () => {
  it('has the published dimensions, wheel contact and ground clearance', () => {
    const d = def();
    // LR MY2021 spec: 5018 mm with the spare wheel, 2105 mm over the mirrors, 1967 mm high, 3022 mm wheelbase
    expect(d.size).toEqual({ w: 2.105, d: 5.018, h: 1.967 });
    const root = d.build({ colors: resolveColors(d) });
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root, true);
    expect(Math.abs(box.min.y)).toBeLessThan(0.003);
    expect(Math.abs(box.max.y - d.size.h)).toBeLessThan(0.004);
    expect(Math.abs(box.max.x - box.min.x - d.size.w)).toBeLessThan(0.004);
    expect(Math.abs(box.max.z - box.min.z - d.size.d)).toBeLessThan(0.02);
    // 1996 mm wide without the mirrors (over the wheel-arch flares), 218 mm under the lowest point
    const p = new Vector3();
    let half = 0,
      low = Infinity;
    const wheels = root.userData.wheels as WheelPart[];
    const spinning = new Set(wheels.flatMap((w) => [w.spin, ...(w.steer ? [w.steer] : [])]));
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      let up = m.parent,
        wheel = false;
      for (; up; up = up.parent) if (spinning.has(up)) wheel = true;
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        if (p.y < 1.15) half = Math.max(half, Math.abs(p.x));
        if (!wheel && m.name !== 'caliper') low = Math.min(low, p.y);
      }
    });
    expect(Math.abs(2 * half - 1.996)).toBeLessThan(0.012);
    expect(low).toBeGreaterThan(0.21);
    expect(low).toBeLessThan(0.26);
    const params = tunedParams(d)!;
    expect(wheels).toHaveLength(4);
    expect(wheels[0].steer!.position.z - wheels[2].spin.position.z).toBeCloseTo(3.022, 5);
    expect(Math.abs(wheels[0].steer!.position.x - wheels[1].steer!.position.x)).toBeCloseTo(params.track, 5);
    expect(params.track).toBeCloseTo(1.704, 3);
    for (const w of wheels) {
      expect(w.radius).toBe(params.wheelRadius);
      expect((w.steer ?? w.spin).position.y).toBeCloseTo(w.radius, 5);
    }
    // 255/60 R20
    expect(params.wheelRadius).toBeCloseTo(0.254 + 0.255 * 0.6, 2);
    // the cockpit: driver on the left, eye well above the flat bonnet
    const rig = roadRig(root)!;
    expect(rig.eye.x).toBeGreaterThan(0.3);
    expect(rig.eye.y).toBeGreaterThan(1.45);
  });

  it('drives like the D300: permanent AWD, eight speeds, 0–100 km/h in 7.0 s, 191 km/h', () => {
    const d = def();
    expect(vehicleClass(d)).toBe('suv');
    expect(d.vehicle!.engine).toBe('diesel');
    const p = tunedParams(d)!;
    expect(p.drive).toBe('awd');
    expect(p.gears).toHaveLength(8);
    expect(p.redline).toBe(4600);
    expect(p.mass).toBe(2340);
    expect(p.cgHeight).toBeGreaterThan(0.7);
    const perf = perfOf(d);
    expect(perf).toEqual({ top: 191, to: [100, 7.0] });
    const t = timeToSpeed(p, 100 / 3.6, 30);
    expect(Math.abs(t / 7.0 - 1)).toBeLessThan(0.05);
    // flat out on dry asphalt until the speed stops rising
    const sim = new VehicleSim(p);
    const g = groundTraction(p, 'asphalt');
    sim.env.grip.fill(g.grip);
    sim.env.rolling.fill(g.rolling);
    sim.controls.throttle = 1;
    const v: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
    let top = 0;
    for (let i = 0; i < 30 * 150; i++) {
      sim.step(v, 0, 1 / 30);
      top = Math.max(top, v.vz);
    }
    expect(Math.abs((top * 3.6) / 191 - 1)).toBeLessThan(0.05);
    // first gear is short like the real one (4.71 : 1), the gear ratios close (eight speeds)
    const first = (p.redline * 2 * Math.PI * p.wheelRadius) / (60 * p.gears[0] * p.finalDrive);
    expect(first * 3.6).toBeGreaterThan(35);
    expect(first * 3.6).toBeLessThan(50);
  });

  it('rides on soft air springs: leans and dives more than the saloon, stays upright and settles level', async () => {
    const measure = async (id: string) => {
      const r = await driveCourse(id);
      try {
        // a steady 60 km/h turn on open ground (heading away from the course)
        r.reset(0, -40, 60 / 3.6, 0, Math.PI);
        let roll = 0,
          lat = 0,
          upright = true;
        for (let i = 0; i < 240; i++) {
          r.tick({ gas: 0.35, turn: 0.45, hand: false });
          if (i > 120) {
            roll = Math.max(roll, Math.abs(r.holder.rotation.z));
            lat = Math.max(lat, Math.abs(r.driver.sim.aLat));
          }
          if (Math.abs(r.holder.rotation.z) > 0.15 || r.state.chassis!.contacts < 3) upright = false;
        }
        // a stop from 80 km/h
        r.reset(0, -40, 80 / 3.6, 0, Math.PI);
        let pitch = 0,
          decel = 0;
        for (let i = 0; i < 90; i++) {
          const before = Math.hypot(r.state.vx, r.state.vz);
          r.tick({ gas: -1, turn: 0, hand: false });
          pitch = Math.max(pitch, Math.abs(r.holder.rotation.x));
          decel = Math.max(decel, (before - Math.hypot(r.state.vx, r.state.vz)) * 60);
        }
        for (let i = 0; i < 240; i++) r.tick({ gas: 0, turn: 0, hand: false });
        const rest = Math.max(Math.abs(r.holder.rotation.x), Math.abs(r.holder.rotation.z));
        return { roll, lat, upright, pitch, decel, rest };
      } finally {
        r.physics.dispose();
      }
    };
    const defender = await measure(ID);
    const saloon = await measure('car-superb-2021');
    expect(defender.upright).toBe(true);
    expect(defender.lat).toBeGreaterThan(3);
    // body roll per lateral g and dive per braking g both well above the saloon's
    expect(defender.roll / defender.lat).toBeGreaterThan((1.25 * saloon.roll) / saloon.lat);
    expect(defender.pitch / defender.decel).toBeGreaterThan((1.15 * saloon.pitch) / saloon.decel);
    // a few degrees, not a capsize
    expect(defender.roll).toBeLessThan(0.11);
    expect(defender.decel).toBeGreaterThan(7);
    expect(defender.rest).toBeLessThan(0.01);
  });
});
