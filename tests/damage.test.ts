import { describe, expect, it } from 'vitest';
import { applyImpact, brokenLamps, damageCondition, dentFalloff, dentFor, hitSeverity, isDamaged, newDamage, zoneOf, type DamageDims } from '../src/physics/damage';
import { VehicleSim } from '../src/physics/vehicleSim';
import { vehicleParams } from '../src/physics/vehicleParams';
import { getFurniture } from '../src/catalog';

const CAR: DamageDims = { w: 1.8, d: 4.2, h: 1.5 };

describe('vehicle damage model', () => {
  it('small bumps only scuff, harder hits dent more', () => {
    expect(hitSeverity(1.2)).toBe(0);
    expect(hitSeverity(DENT_DV_PLUS(0.1))).toBeGreaterThan(0);
    expect(hitSeverity(6)).toBeGreaterThan(hitSeverity(3));
    expect(hitSeverity(30)).toBe(1);
    // a hedge is much kinder than a wall
    expect(hitSeverity(8, 'soft')).toBeLessThan(hitSeverity(8, 'stone') * 0.5);
    const s = newDamage();
    const hit = applyImpact(s, CAR, { x: 0, y: 0.5, z: 2.1, dv: 1.4 });
    expect(hit.dent).toBeNull();
    expect(hit.amount).toBe(0);
    expect(s.zones.front).toBe(0);
    expect(s.scuff).toBeGreaterThan(0);
  });

  it('finds the struck side', () => {
    expect(zoneOf(0, 2, CAR)).toBe('front');
    expect(zoneOf(0.3, -2.1, CAR)).toBe('rear');
    expect(zoneOf(0.9, 0.5, CAR)).toBe('left');
    expect(zoneOf(-0.9, -0.5, CAR)).toBe('right');
  });

  it('puts the dent on the outline, pushing into the car, sized by the hit', () => {
    const small = dentFor({ x: 0.1, y: 0.05, z: 2.4, dv: 4 }, CAR, 0.2);
    expect(small.z).toBeCloseTo(2.1);
    expect(small.nz).toBeLessThan(-0.9);
    expect(small.y).toBeGreaterThan(CAR.h * 0.2); // lifted to panel height
    const big = dentFor({ x: 0.1, y: 0.5, z: 2.4, dv: 12 }, CAR, 0.9);
    expect(big.radius).toBeGreaterThan(small.radius);
    expect(big.depth).toBeGreaterThan(small.depth);
    // a front corner is pushed in diagonally
    const corner = dentFor({ x: 0.9, y: 0.5, z: 2.1, dv: 8 }, CAR, 0.5);
    expect(corner.nx).toBeLessThan(-0.3);
    expect(corner.nz).toBeLessThan(-0.5);
    // a side door
    const door = dentFor({ x: -0.95, y: 0.6, z: 0.2, dv: 8 }, CAR, 0.5);
    expect(door.zone).toBe('right');
    expect(door.nx).toBeCloseTo(1);
  });

  it('smashes the lamps at the struck corner, both on a hard square hit', () => {
    const s = newDamage();
    const a = applyImpact(s, CAR, { x: 0.7, y: 0.5, z: 2.1, dv: 5 });
    expect(a.lamps).toEqual([0]);
    expect(brokenLamps(s)).toEqual({ front: 0.5, rear: 0 });
    const s2 = newDamage();
    const b = applyImpact(s2, CAR, { x: 0, y: 0.5, z: -2.1, dv: 9 });
    expect(b.lamps.sort()).toEqual([2, 3]);
    expect(brokenLamps(s2)).toEqual({ front: 0, rear: 1 });
    // a gentle nudge leaves them whole
    const s3 = newDamage();
    applyImpact(s3, CAR, { x: 0.7, y: 0.5, z: 2.1, dv: 2.5 });
    expect(s3.lamps.some(Boolean)).toBe(false);
  });

  it('a bumper hangs after repeated hits and falls off when the end is wrecked', () => {
    const s = newDamage();
    applyImpact(s, CAR, { x: -0.5, y: 0.4, z: 2.1, dv: 6 });
    expect(s.bumperFront.sag).toBe(0); // first knock: still on
    const h = applyImpact(s, CAR, { x: -0.5, y: 0.4, z: 2.1, dv: 7 });
    expect(h.bumper).toBe('front');
    expect(s.bumperFront.sag).toBeGreaterThan(0);
    expect(s.bumperFront.side).toBe(-1);
    for (let i = 0; i < 4 && !s.bumperFront.off; i++) applyImpact(s, CAR, { x: -0.5, y: 0.4, z: 2.1, dv: 11 });
    expect(s.bumperFront.off).toBe(true);
    expect(s.bumperRear.sag).toBe(0);
  });

  it('a wrecked front loses power and smokes; a knocked front wheel pulls to its side', () => {
    const s = newDamage();
    expect(damageCondition(s)).toEqual({ damage: 0, power: 1, pull: 0, smoke: 0 });
    // front-left corner (+X = left)
    applyImpact(s, CAR, { x: 0.8, y: 0.5, z: 2.1, dv: 10 });
    applyImpact(s, CAR, { x: 0.8, y: 0.5, z: 2.1, dv: 10 });
    const c = damageCondition(s);
    expect(c.damage).toBeGreaterThan(0.5);
    expect(c.power).toBeLessThan(0.9);
    expect(c.power).toBeGreaterThanOrEqual(0.4);
    expect(c.smoke).toBeGreaterThan(0.3);
    expect(c.pull).toBeLessThan(0); // pulls left (negative steer)
    // the mini-game / easy setting is gentler
    const g = damageCondition(s, { gentle: true });
    expect(g.power).toBeGreaterThan(c.power);
    expect(Math.abs(g.pull)).toBeLessThan(Math.abs(c.pull));
    // a rear-engined bus does not care about its nose
    expect(damageCondition(s, { engineAt: 'rear' }).power).toBeGreaterThan(c.power);
    expect(isDamaged(s)).toBe(true);
    expect(isDamaged(newDamage())).toBe(false);
  });

  it('never wrecks a car completely', () => {
    const s = newDamage();
    for (let i = 0; i < 40; i++) applyImpact(s, CAR, { x: (i % 3) - 1, y: 0.5, z: i % 2 ? 2.1 : -2.1, dv: 25 });
    const c = damageCondition(s);
    expect(c.damage).toBeLessThanOrEqual(1);
    expect(c.power).toBeGreaterThanOrEqual(0.4);
    expect(Math.abs(c.pull)).toBeLessThanOrEqual(0.05);
  });

  it('dent falloff is smooth and bounded', () => {
    expect(dentFalloff(0, 0.5).w).toBe(1);
    expect(dentFalloff(0.5, 0.5).w).toBe(0);
    expect(dentFalloff(0.6, 0.5).w).toBe(0);
    const a = dentFalloff(0.2, 0.5);
    const b = dentFalloff(0.2001, 0.5);
    expect((b.w - a.w) / 0.0001).toBeCloseTo(a.dw, 2);
  });

  it('a damaged car is slower and pulls to one side', () => {
    const def = getFurniture('car-compact')!;
    const run = (power: number, pull: number) => {
      const sim = new VehicleSim(vehicleParams(def)!);
      sim.env.power = power;
      sim.env.pull = pull;
      const v = { vx: 0, vz: 0, w: 0 };
      let yaw = 0;
      sim.controls.throttle = 1;
      sim.controls.direction = 1;
      for (let i = 0; i < 60 * 25; i++) {
        sim.step(v, yaw, 1 / 60);
        yaw += v.w / 60;
      }
      return { speed: Math.hypot(v.vx, v.vz), yaw };
    };
    const fresh = run(1, 0);
    const wrecked = run(0.5, -0.03);
    expect(wrecked.speed).toBeLessThan(fresh.speed * 0.95);
    expect(Math.abs(fresh.yaw)).toBeLessThan(0.05);
    expect(Math.abs(wrecked.yaw)).toBeGreaterThan(0.5);
  });
});

function DENT_DV_PLUS(x: number): number {
  return 1.8 + x;
}
