import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ballSpec, bounceOff, stepBall, type Ball, type BallGround } from '../src/physics/ball';

const make = (id: string, r: number, h = 0): Ball => ({ p: new THREE.Vector3(0, h + r, 0), v: new THREE.Vector3(), r, spec: ballSpec(id), roll: { x: 0, z: 0 } });
const floor = (material: BallGround['material']): BallGround => ({ h: 0, material });
/** how high it comes back after being dropped from h (underside) */
function rebound(id: string, r: number, h: number, material: BallGround['material'] = 'tile', dt = 1 / 240): number {
  const b = make(id, r, h);
  let hit = false;
  let top = 0;
  for (let t = 0; t < 3; t += dt) {
    if (stepBall(b, dt, floor(material)) > 0) {
      if (hit) break;
      hit = true;
    }
    if (hit) top = Math.max(top, b.p.y - r);
  }
  return top;
}
function roll(id: string, r: number, speed: number, material: BallGround['material'], up = 0, dt = 1 / 60) {
  const b = make(id, r);
  b.v.set(0, up, speed);
  let t = 0;
  for (; t < 60 && !(b.v.lengthSq() < 1e-6 && b.p.y <= r + 1e-4 && t > 0.2); t += dt) stepBall(b, dt, floor(material));
  return { d: b.p.z, t };
}

describe('balls', () => {
  it('bounce as high as the rules of their games ask', () => {
    const soccer = rebound('ball-soccer', 0.11, 2);
    expect(soccer).toBeGreaterThan(1.15); // (FIFA: 1.25–1.55 m on steel)
    expect(soccer).toBeLessThan(1.55); // (was 0.76 m)
    const basket = rebound('ball-basketball', 0.12, 1.8);
    expect(basket).toBeGreaterThan(1.1); // (FIBA: 1.2–1.4 m)
    expect(basket).toBeLessThan(1.4);
    const tennis = rebound('ball-tennis', 0.0335, 2.54);
    expect(tennis).toBeGreaterThan(1.05); // (ITF: 1.35–1.47 m on concrete)
    expect(tennis).toBeLessThan(1.5);
    expect(rebound('ball-soccer', 0.11, 2, 'grass')).toBeGreaterThan(0.6); // (turf: 0.6–1.0 m)
    expect(rebound('ball-soccer', 0.11, 2, 'grass')).toBeLessThan(1);
    expect(rebound('ball-soccer', 0.11, 2, 'sand')).toBeLessThan(0.2);
    expect(rebound('ball-medicine', 0.15, 2)).toBeLessThan(0.1);
  });

  it('roll to a stop: far on asphalt, short on grass, at once in sand', () => {
    const grass = roll('ball-soccer', 0.11, 5, 'grass');
    expect(grass.d).toBeGreaterThan(5); // (a pass on a lawn: 7–15 m)
    expect(grass.d).toBeLessThan(15);
    expect(roll('ball-soccer', 0.11, 5, 'asphalt').d).toBeGreaterThan(grass.d * 2);
    expect(roll('ball-soccer', 0.11, 5, 'sand').d).toBeLessThan(6);
    expect(grass.t).toBeLessThan(15); // and really stops
    // a sliding hollow ball keeps 3/5 of its speed when it starts to roll
    const b = make('ball-bowling', 0.109);
    b.v.set(0, 0, 6);
    while (Math.hypot(b.v.z - b.roll.z) > 0.05) stepBall(b, 1 / 240, floor('wood'));
    expect(b.v.z).toBeGreaterThan(6 * (5 / 7) * 0.93);
    expect(b.v.z).toBeLessThan(6 * (5 / 7) * 1.02);
  });

  it('the air holds light balls back', () => {
    const fly = (id: string, r: number) => {
      const b = make(id, r);
      b.v.set(0, 7, 12);
      for (let i = 0; i < 600; i++) if (stepBall(b, 1 / 120, floor('grass')) > 0) break;
      return b.p.z;
    };
    const vacuum = (12 * 2 * 7) / 9.81;
    expect(fly('ball-bowling', 0.109)).toBeGreaterThan(vacuum * 0.95);
    expect(fly('ball-soccer', 0.11)).toBeLessThan(vacuum * 0.93);
    expect(fly('ball-beach', 0.2)).toBeLessThan(vacuum * 0.55);
  });

  it('does the same at 25 and at 144 frames a second', () => {
    const a = roll('ball-soccer', 0.11, 8, 'grass', 3.6, 1 / 25).d;
    const b = roll('ball-soccer', 0.11, 8, 'grass', 3.6, 1 / 144).d;
    expect(Math.abs(a - b)).toBeLessThan(b * 0.15);
  });

  it('leaves a moving car faster than the car', () => {
    const b = make('ball-soccer', 0.11);
    bounceOff(b, 0, 1, 0, 10);
    expect(b.v.z).toBeGreaterThan(14);
    expect(b.v.z).toBeLessThan(19);
  });
});
