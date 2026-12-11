import { describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import type { FurnitureDef } from '../src/catalog/types';
import type { PlanarVelocity } from '../src/physics/drive';
import { groundTraction, vehicleClass, vehicleParams, type GroundKind } from '../src/physics/vehicleParams';
import { VehicleSim } from '../src/physics/vehicleSim';

const def = (id: string): FurnitureDef => FURNITURE.find((d) => d.id === id)!;

/** a vehicle on flat open ground; integrates the planar pose itself (no solver) */
function rig(id: string, opts: { easy?: boolean; ground?: GroundKind; tune?: { maxSpeed?: number; acceleration?: number } } = {}) {
  const base = def(id);
  const d = opts.tune ? { ...base, vehicle: { ...base.vehicle!, ...opts.tune } } : base;
  const p = vehicleParams(d)!;
  const sim = new VehicleSim(p);
  sim.env.easy = !!opts.easy;
  const t = groundTraction(p, opts.ground ?? 'asphalt');
  sim.env.grip.fill(t.grip);
  sim.env.rolling.fill(t.rolling);
  const v: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
  const pose = { x: 0, z: 0, yaw: 0, t: 0 };
  const step = (h = 1 / 60) => {
    sim.step(v, pose.yaw, h);
    pose.x += v.vx * h;
    pose.z += v.vz * h;
    pose.yaw += v.w * h;
    pose.t += h;
  };
  const speed = () => v.vx * Math.sin(pose.yaw) + v.vz * Math.cos(pose.yaw);
  return { sim, p, v, pose, step, speed, def: d };
}

describe('vehicle parameters', () => {
  it('every motor vehicle gets a class and sane numbers; bicycles, scooters and boards stay simple', () => {
    for (const d of FURNITURE) {
      if (!d.vehicle) continue;
      const p = vehicleParams(d);
      if (d.vehicle.kind === 'bicycle' || d.vehicle.kind === 'scooter') {
        expect(p).toBeNull();
        continue;
      }
      expect(p, d.id).not.toBeNull();
      for (const [k, x] of Object.entries(p!)) if (typeof x === 'number') expect(Number.isFinite(x), `${d.id}.${k}`).toBe(true);
      expect(p!.a + p!.b).toBeCloseTo(d.vehicle.wheelbase, 5);
      expect(p!.peakTorque).toBeGreaterThan(0);
    }
    expect(vehicleClass(def('go-kart'))).toBe('kart');
    expect(vehicleClass(def('car-sports'))).toBe('sport');
    expect(vehicleClass(def('city-bus'))).toBe('bus');
    expect(vehicleClass(def('fire-truck'))).toBe('truck');
    expect(vehicleClass(def('moto-sport'))).toBe('moto');
  });

  it('race cars have their own class: more grip, more revs, quicker shifts and brakes than a sports car', () => {
    const sport = vehicleParams(def('car-sports'))!;
    for (const id of ['race-formula', 'race-gt']) {
      expect(vehicleClass(def(id)), id).toBe('race');
      const p = vehicleParams(def(id))!;
      expect(p.mu).toBeGreaterThan(sport.mu * 1.15);
      expect(p.redline).toBeGreaterThan(sport.redline);
      expect(p.shiftTime).toBeLessThan(sport.shiftTime);
      expect(p.brakeForce / p.mass).toBeGreaterThan(sport.brakeForce / sport.mass);
      expect(p.cgHeight).toBeLessThan(sport.cgHeight);
      expect(def(id).vehicle!.maxSpeed).toBeGreaterThan(def('car-sports').vehicle!.maxSpeed);
    }
  });
});

describe('driving simulation', () => {
  const ids = ['car-compact', 'car-family', 'car-sports', 'go-kart', 'car-jeep', 'minibus', 'city-bus', 'fire-truck', 'tractor', 'atv-quad', 'moto-sport', 'moto-vespa', 'golf-cart', 'ambulance', 'race-formula', 'race-gt'];
  it.each(ids)('%s reaches about its catalog top speed, in a time like the catalog acceleration says', (id) => {
    const r = rig(id);
    const top = r.def.vehicle!.maxSpeed;
    r.sim.controls.throttle = 1;
    let t80 = -1;
    for (let i = 0; i < 60 * 60 && r.pose.t < 60; i++) {
      r.step();
      if (t80 < 0 && r.speed() >= top * 0.8) t80 = r.pose.t;
    }
    const old = (top * 0.8) / r.def.vehicle!.acceleration;
    // console.log(id, 'top', r.speed().toFixed(2), '/', top, 't80', t80.toFixed(2), 'old', old.toFixed(2), 'gear', r.sim.gear);
    expect(r.speed()).toBeGreaterThan(top * 0.95);
    expect(r.speed()).toBeLessThan(top * 1.08);
    expect(t80).toBeGreaterThan(old * 0.6);
    // (buses and lorries are meant to be sluggish)
    expect(t80).toBeLessThan(old * (/bus|truck/.test(id) ? 1.75 : 1.45));
  });
});

import { steerToward } from '../src/physics/vehicleSim';

/** drive at a speed (throttle feedback), steer input, for t seconds; returns the turned yaw */
function cruise(r: ReturnType<typeof rig>, opts: { speed: number; input?: number; t: number; hand?: (t: number) => boolean; throttle?: number }) {
  // get up to speed in a straight line first
  r.sim.reset(opts.speed);
  r.v.vz = opts.speed;
  const yaw0 = r.pose.yaw;
  let steer = 0;
  let maxSlide = 0;
  let maxBeta = 0;
  const t0 = r.pose.t;
  while (r.pose.t - t0 < opts.t) {
    const sp = r.speed();
    const side = r.v.vx * Math.cos(r.pose.yaw) - r.v.vz * Math.sin(r.pose.yaw);
    steer = steerToward(r.p, steer, opts.input ?? 0, sp, side, 1 / 60, r.sim.env.easy, r.v.w);
    r.sim.controls.steer = steer;
    r.sim.controls.throttle = opts.throttle ?? (sp < opts.speed ? 0.6 : 0);
    r.sim.controls.handbrake = !!opts.hand?.(r.pose.t - t0);
    r.step();
    maxSlide = Math.max(maxSlide, ...r.sim.wheels.map((w) => w.slide));
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(side, Math.abs(sp) + 0.1)));
  }
  return { turned: r.pose.yaw - yaw0, maxSlide, maxBeta };
}

describe('handling', () => {
  it('brakes (ABS) stop a car from 14 m/s in a realistic distance, without locking', () => {
    const r = rig('car-compact');
    r.sim.reset(14);
    r.v.vz = 14;
    r.sim.controls.brake = 1;
    let locked = false;
    for (let i = 0; i < 600 && r.speed() > 0.05; i++) {
      r.step();
      locked ||= r.sim.wheels.some((w) => w.locked);
    }
    // 14²/(2·0.95g) ≈ 10.5 m
    expect(r.pose.z).toBeGreaterThan(8);
    expect(r.pose.z).toBeLessThan(14);
    expect(locked).toBe(false);
    // and holds still with the brake on
    for (let i = 0; i < 60; i++) r.step();
    expect(Math.abs(r.speed())).toBeLessThan(0.05);
  });

  it('weight moves forward when braking and outward in a turn (the body pitches and rolls)', () => {
    const r = rig('car-family');
    r.sim.reset(12);
    r.v.vz = 12;
    r.sim.controls.brake = 1;
    for (let i = 0; i < 20; i++) r.step();
    expect(r.sim.wheels[0].load).toBeGreaterThan(r.sim.wheels[2].load * 1.3);
    expect(r.sim.pitch).toBeGreaterThan(0.01); // nose down
    const t = rig('car-family');
    const res = cruise(t, { speed: 10, input: 1, t: 1.5 });
    expect(res.turned).toBeLessThan(-0.5); // turned right
    // turning right: the left (+x) wheels carry more, the body rolls to the left (outward)
    expect(t.sim.wheels[0].load).toBeGreaterThan(t.sim.wheels[1].load);
    expect(t.sim.roll).toBeLessThan(-0.005);
  });

  it('reverses only once stopped, slowly', () => {
    const r = rig('car-compact');
    r.sim.controls.direction = -1;
    r.sim.controls.throttle = 1;
    for (let i = 0; i < 600; i++) r.step();
    expect(r.sim.gear).toBe(-1);
    expect(r.speed()).toBeLessThan(-2);
    expect(r.speed()).toBeGreaterThan(-14 * 0.45);
  });

  it('a handbrake turn: the rear locks and slides, the car rotates much further than by steering alone', () => {
    const plain = cruise(rig('car-compact'), { speed: 12, input: 1, t: 1.2 });
    const hb = cruise(rig('car-compact'), { speed: 12, input: 1, t: 1.2, hand: (t) => t > 0.15 && t < 0.9 });
    expect(Math.abs(hb.turned)).toBeGreaterThan(Math.abs(plain.turned) * 1.4);
    expect(hb.maxSlide).toBeGreaterThan(3);
    expect(hb.maxBeta).toBeGreaterThan(0.35);
  });

  it('"easy" keeps the car from spinning out where "realistic" lets the rear step out', () => {
    const real = cruise(rig('car-sports'), { speed: 15, input: 1, t: 2, hand: (t) => t > 0.1 && t < 1.2 });
    const easy = cruise(rig('car-sports', { easy: true }), { speed: 15, input: 1, t: 2, hand: (t) => t > 0.1 && t < 1.2 });
    expect(real.maxBeta).toBeGreaterThan(0.6);
    expect(easy.maxBeta).toBeLessThan(0.6);
  });

  it('full throttle in a sports car spins the rear wheels from a standstill; the easy traction control does not', () => {
    const r = rig('car-sports');
    r.sim.controls.throttle = 1;
    let spin = 0;
    for (let i = 0; i < 30; i++) {
      r.step();
      spin = Math.max(spin, r.sim.wheels[2].spin);
    }
    expect(spin).toBeGreaterThan(0.05);
    const e = rig('car-sports', { easy: true });
    e.sim.controls.throttle = 1;
    let espin = 0;
    for (let i = 0; i < 30; i++) {
      e.step();
      espin = Math.max(espin, e.sim.wheels[2].spin);
    }
    expect(espin).toBe(0);
  });

  it('grass and sand grip less and hold the car back', () => {
    const top = (g: GroundKind) => {
      const r = rig('car-compact', { ground: g });
      r.sim.controls.throttle = 1;
      for (let i = 0; i < 60 * 6; i++) r.step();
      return r.speed();
    };
    expect(top('grass')).toBeLessThan(top('asphalt'));
    expect(top('sand')).toBeLessThan(top('grass'));
    // a quad's knobbly tyres lose less
    const q = vehicleParams(def('atv-quad'))!;
    const c = vehicleParams(def('car-compact'))!;
    expect(groundTraction(q, 'sand').grip).toBeGreaterThan(groundTraction(c, 'sand').grip);
  });

  it('a kart answers the wheel much quicker than a bus', () => {
    const yawAfter = (id: string) => cruise(rig(id), { speed: 8, input: 1, t: 0.35 }).turned;
    expect(Math.abs(yawAfter('go-kart'))).toBeGreaterThan(Math.abs(yawAfter('city-bus')) * 2.5);
  });

  it('the gearbox shifts up as the car gathers speed and the revs drop on each shift', () => {
    const r = rig('car-family');
    r.sim.controls.throttle = 1;
    const gears: number[] = [];
    let drops = 0;
    let before = 0;
    let low = Infinity;
    let since = -1;
    for (let i = 0; i < 60 * 8; i++) {
      const rpm = r.sim.rpm;
      r.step();
      if (gears[gears.length - 1] !== r.sim.gear) {
        if (gears.length) {
          before = rpm;
          low = Infinity;
          since = 0;
        }
        gears.push(r.sim.gear);
      }
      if (since >= 0) {
        low = Math.min(low, r.sim.rpm);
        if (++since === 24) {
          if (low < before - 800) drops++;
          since = -1;
        }
      }
    }
    expect(gears).toEqual([1, 2, 3, 4]);
    expect(drops).toBeGreaterThanOrEqual(3);
    expect(r.sim.rev).toBeGreaterThan(0.8);
  });

  /** full steering input held at a steady speed: the curvature of the path (1/m) and the sideways g */
  const circle = (id: string, speed: number, opts: { easy?: boolean; tune?: { maxSpeed?: number; acceleration?: number } } = {}) => {
    const r = rig(id, opts);
    r.sim.reset(speed);
    r.v.vz = speed;
    let steer = 0;
    let k = 0;
    let lat = 0;
    let n = 0;
    while (r.pose.t < 5) {
      const u = r.speed();
      const side = r.v.vx * Math.cos(r.pose.yaw) - r.v.vz * Math.sin(r.pose.yaw);
      steer = steerToward(r.p, steer, 1, u, side, 1 / 60, !!opts.easy, r.v.w);
      r.sim.controls.steer = steer;
      r.sim.controls.throttle = u < speed ? 0.5 : 0;
      r.step();
      if (r.pose.t > 3) {
        const sp = Math.hypot(r.v.vx, r.v.vz);
        k += Math.abs(r.v.w) / sp;
        lat += Math.abs(r.v.w) * sp;
        n++;
      }
    }
    return { k: k / n, lat: lat / n, p: r.p };
  };

  it('turns as tight as the steering lock allows at walking pace (U-turns, parking), easy too', () => {
    for (const id of ['car-compact', 'car-sports', 'go-kart', 'minibus']) {
      const c = circle(id, 2);
      const kinematic = Math.tan(c.p.maxSteer) / (c.p.a + c.p.b);
      expect(c.k, id).toBeGreaterThan(kinematic * 0.93);
      expect(circle(id, 2, { easy: true }).k, id).toBeGreaterThan(c.k * 0.97);
      expect(circle(id, 5, { easy: true }).k, id).toBeGreaterThan(circle(id, 5).k * 0.9);
    }
  });

  it('the race car corners at least as hard as the race AI it races against', () => {
    // race/session.ts: car-compact tuned to vmax 20, accel 5.2; the best AI drives at 0.9 of a speed
    // profile built for 9.5 m/s² of grip, i.e. corners at 0.81 · 9.5 m/s²
    for (const speed of [10, 13, 16]) expect(circle('car-compact', speed, { tune: { maxSpeed: 20, acceleration: 5.2 } }).lat).toBeGreaterThan(0.81 * 9.5);
  });

  it('a motorcycle leans into the turn', () => {
    const r = rig('moto-sport');
    cruise(r, { speed: 10, input: 1, t: 1 });
    expect(r.sim.lean).toBeGreaterThan(0.2); // right turn → leaning right (+)
  });
});

import * as THREE from 'three';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';

describe('the driver at the wheel', () => {
  it('letting go of the keys at walking pace stops the car (no idle creep: the parking game waits for a stop)', () => {
    for (const assist of ['realistic', 'easy'] as const) {
      const md = MotorDriver.for(def('car-compact'))!;
      const holder = new THREE.Group();
      md.reset(2.5, 0);
      for (let i = 0; i < 60 * 4; i++) {
        md.input({ gas: 0, turn: 0, hand: false }, { assist, slope: 0, power: 1, pull: 0, ground: null }, holder, 1 / 60);
        md.sim.step(md.vel, 0, 1 / 60);
      }
      expect(Math.abs(md.forwardOf(0)), assist).toBeLessThan(0.05);
    }
  });

  it('S brakes a rolling car, then backs it up once stopped', () => {
    const md = MotorDriver.for(def('car-compact'))!;
    const holder = new THREE.Group();
    md.reset(5, 0);
    let minSpeed = Infinity;
    for (let i = 0; i < 60 * 4; i++) {
      md.input({ gas: -1, turn: 0, hand: false }, { assist: 'realistic', slope: 0, power: 1, pull: 0, ground: null }, holder, 1 / 60);
      md.sim.step(md.vel, 0, 1 / 60);
      minSpeed = Math.min(minSpeed, md.forwardOf(0));
    }
    expect(minSpeed).toBeLessThan(-0.5);
    expect(md.forwardOf(0)).toBeGreaterThan(-def('car-compact').vehicle!.maxSpeed * 0.5);
  });
});
