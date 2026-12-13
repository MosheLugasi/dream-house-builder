import { describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import type { FurnitureDef } from '../src/catalog/types';
import type { PlanarVelocity } from '../src/physics/drive';
import { easyCap, groundTraction, perfOf, tuneOf, vehicleClass, vehicleParams, type GroundKind, type VehicleTune } from '../src/physics/vehicleParams';
import { tunedParams, VehicleSim } from '../src/physics/vehicleSim';

/** Team C's race cars (their catalog entries once merged, else stand-ins with the same numbers) */
const sports = FURNITURE.find((d) => d.id === 'car-sports')!;
const RACE: FurnitureDef[] = [
  FURNITURE.find((d) => d.id === 'race-formula') ?? { ...sports, id: 'race-formula', size: { w: 2.0, d: 5.62, h: 1.05 }, physics: { mass: 760 }, vehicle: { ...sports.vehicle!, maxSpeed: 25, acceleration: 7.5, wheelbase: 3.4, maxSteer: 0.34 } },
  FURNITURE.find((d) => d.id === 'race-gt') ?? { ...sports, id: 'race-gt', size: { w: 2.41, d: 5.04, h: 1.41 }, physics: { mass: 1250 }, vehicle: { ...sports.vehicle!, maxSpeed: 23, acceleration: 6.5, wheelbase: 2.7, maxSteer: 0.42 } },
];
const def = (id: string): FurnitureDef => FURNITURE.find((d) => d.id === id) ?? RACE.find((d) => d.id === id)!;

/** a vehicle on flat open ground, its engine fitted (as the game drives it); integrates the planar pose itself (no solver) */
function rig(id: string, opts: { easy?: boolean; ground?: GroundKind; tune?: Partial<NonNullable<FurnitureDef['vehicle']>> & VehicleTune } = {}) {
  const base = def(id);
  const d = opts.tune ? { ...base, vehicle: { ...base.vehicle!, ...tuneOf(opts.tune) } } : base;
  const p = tunedParams(d)!;
  const sim = new VehicleSim(p);
  sim.env.easy = !!opts.easy;
  if (opts.easy) sim.env.cap = easyCap(p);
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
      // (boats float: physics/boat.ts, no engine / tyre simulation)
      if (d.vehicle.kind === 'bicycle' || d.vehicle.kind === 'scooter' || d.vehicle.boat) {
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

describe('real performance (physics/vehicleParams PERF)', () => {
  /** full throttle from standstill in a straight line: time to the table's speed and the top speed (m/s) */
  const sprint = (id: string, easy = false) => {
    const r = rig(id, { easy });
    const perf = perfOf(r.def);
    const to = perf.to[0] / 3.6;
    r.sim.controls.throttle = 1;
    let tTo = -1;
    let top = 0;
    let still = 0;
    while (r.pose.t < 240 && still < 8) {
      r.step();
      const u = r.speed();
      if (tTo < 0 && u >= to) tTo = r.pose.t;
      if (u > top + 0.02) {
        top = u;
        still = 0;
      } else still += 1 / 60;
    }
    return { perf, tTo, top };
  };
  const motor = [...FURNITURE.filter((d) => vehicleClass(d)), ...RACE.filter((d) => !FURNITURE.includes(d))].map((d) => d.id);
  it.each(motor)('%s: 0–100 (slow ones 0–50) km/h and top speed within ±10%% of the table ("realistic")', (id) => {
    const { perf, tTo, top } = sprint(id);
    expect(tTo, `${id} 0–${perf.to[0]}`).toBeGreaterThan(perf.to[1] * 0.9);
    expect(tTo, `${id} 0–${perf.to[0]}`).toBeLessThan(perf.to[1] * 1.1);
    expect(top * 3.6, `${id} top`).toBeGreaterThan(perf.top * 0.9);
    expect(top * 3.6, `${id} top`).toBeLessThan(perf.top * 1.1);
  });

  it('the table: a family car is ~10.5 s / 180, a sports car 4.5 s / 250, race cars quicker still; buses crawl', () => {
    expect(perfOf(def('car-family'))).toEqual({ top: 180, to: [100, 10.5] });
    expect(perfOf(def('car-sports')).to[1]).toBeLessThan(5);
    expect(perfOf(def('race-formula')).top).toBeGreaterThanOrEqual(300);
    expect(perfOf(def('race-gt')).to[1]).toBeLessThan(perfOf(def('car-sports')).to[1]);
    expect(perfOf(def('moto-sport')).to[1]).toBeLessThanOrEqual(3);
    expect(perfOf(def('city-bus'))).toEqual({ top: 100, to: [50, 10] });
    expect(vehicleClass(def('race-formula'))).toBe('race');
    expect(vehicleClass(def('race-gt'))).toBe('race');
    // bicycles, scooters and boards: the simple model reads the same table
    expect(perfOf(def('bicycle')).top).toBeGreaterThanOrEqual(25);
    expect(perfOf(def('kick-scooter')).top).toBeLessThanOrEqual(16);
  });

  it('"easy" holds everyday cars at 120 km/h; sports and race cars keep more, and still pull hard', () => {
    const family = sprint('car-family', true);
    expect(family.top * 3.6).toBeGreaterThan(115);
    expect(family.top * 3.6).toBeLessThan(124);
    expect(family.tTo).toBeLessThan(family.perf.to[1] * 1.25);
    const sportsEasy = sprint('car-sports', true);
    expect(sportsEasy.top * 3.6).toBeGreaterThan(160);
    expect(sportsEasy.top * 3.6).toBeLessThan(176);
    expect(sportsEasy.tTo).toBeLessThan(6);
    const f1 = sprint('race-formula', true);
    expect(f1.top * 3.6).toBeGreaterThan(190);
    expect(f1.tTo).toBeLessThan(4);
  });

  it('a game\'s tune still works: the old top speed / acceleration become a performance', () => {
    const t = tuneOf({ maxSpeed: 9, acceleration: 3.4 });
    expect(t.perf!.top).toBeCloseTo(32.4, 5);
    const r = rig('car-compact', { tune: { perf: { top: 60, to: [50, 5] } } });
    expect(r.p.topSpeed * 3.6).toBeCloseTo(60, 5);
    // vehicleParams alone (no fitting) is a sane first guess
    expect(vehicleParams(def('car-compact'))!.peakTorque).toBeGreaterThan(0);
  });
});

import { paceOf, steerToward } from '../src/physics/vehicleSim';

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
    expect(r.speed()).toBeGreaterThan(-6.3); // no more than ~20 km/h backwards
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

  it('full throttle in a sports car spins the rear wheels when it pulls away turning; launch control and the easy traction control do not', () => {
    const launch = (opts: { easy?: boolean; steer: number }) => {
      const r = rig('car-sports', { easy: opts.easy });
      r.sim.controls.throttle = 1;
      r.sim.controls.steer = opts.steer;
      let spin = 0;
      for (let i = 0; i < 40; i++) {
        r.step();
        spin = Math.max(spin, r.sim.wheels[2].spin);
      }
      return spin;
    };
    expect(launch({ steer: 0.3 })).toBeGreaterThan(0.05);
    expect(launch({ steer: 0 })).toBeLessThan(0.05);
    expect(launch({ easy: true, steer: 0.3 })).toBe(0);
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
    let peak = 0;
    for (let i = 0; i < 60 * 12; i++) {
      const rpm = r.sim.rpm;
      r.step();
      peak = Math.max(peak, r.sim.rev);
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
    expect(gears.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(drops).toBeGreaterThanOrEqual(3);
    expect(peak).toBeGreaterThan(0.85);
  });

  /** full steering input held at a steady speed: the curvature of the path (1/m) and the sideways g */
  const circle = (id: string, speed: number, opts: { easy?: boolean } = {}) => {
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
    // race/session.ts: the rivals get the player's vehicle's pace (vehicleSim#paceOf); the best AI drives at
    // 0.9 of a speed profile built for its grip, i.e. corners at 0.81 · grip
    for (const id of ['car-compact', 'race-gt', 'race-formula']) {
      const grip = paceOf(def(id)).grip;
      // (a long race car is at full lock below ~12 m/s: the circuit's corners are no tighter than that)
      for (const speed of id === 'car-compact' ? [10, 13, 16] : [13, 16, 20]) expect(circle(id, speed).lat, `${id} @ ${speed}`).toBeGreaterThan(0.81 * grip);
    }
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
    expect(md.forwardOf(0)).toBeGreaterThan(-6.3);
  });
});
