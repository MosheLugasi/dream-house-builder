import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import type { DriveAssist } from '../src/store/driveSettings';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';
import { BUDGET, MAX_FRAME, TICK, gameTicks } from '../src/render3d/gameTicks';

const def = (id: string) => FURNITURE.find((d) => d.id === id)!;

/**
 * Hold the accelerator for `seconds` of real time at a steady frame rate, the way the engine runs walk
 * mode (render3d/Engine.ts: every frame is split into `gameTicks`), with the driver and its simulation.
 */
function drive(id: string, fps: number, seconds: number, assist: DriveAssist = 'realistic', ticks = gameTicks) {
  const md = MotorDriver.for(def(id))!;
  const holder = new THREE.Group();
  const dt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    const { n, h } = ticks(dt);
    for (let i = 0; i < n; i++) {
      md.input({ gas: 1, turn: 0, hand: false }, { assist, slope: 0, power: 1, pull: 0, ground: null }, holder, h);
      md.sim.step(md.vel, holder.rotation.y, h);
      holder.position.x += md.vel.vx * h;
      holder.position.z += md.vel.vz * h;
      holder.rotation.y += md.vel.w * h;
    }
  }
  return { dist: Math.hypot(holder.position.x, holder.position.z), speed: md.forwardOf(holder.rotation.y) };
}

describe('frame-rate independence (walk mode)', () => {
  it('a frame is split into ticks of at most TICK that add up to it (a stall beyond MAX_FRAME is cut)', () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 30, 1 / 15, 0.1, 0.149, 0.3]) {
      const { n, h } = gameTicks(dt);
      expect(h).toBeLessThanOrEqual(TICK + 1e-12);
      expect(n * h).toBeCloseTo(Math.min(dt, MAX_FRAME), 9);
    }
    expect(gameTicks(1 / 60).n).toBe(1);
    expect(gameTicks(1 / 15)).toEqual({ n: 2, h: 1 / 30 });
    expect(gameTicks(Number.NaN).h).toBe(0);
  });

  it('ticks stay within a share of the frame: a machine too slow for the logic slows down instead of spiralling', () => {
    // cheap ticks (the usual case: drawing is what makes a frame long): still caught up with
    expect(gameTicks(0.1, 4)).toEqual({ n: 2, h: 0.05 });
    expect(gameTicks(0.14, 20)).toEqual(gameTicks(0.14));
    // ticks that cost more than BUDGET of the frame: fewer full ticks (slow motion, like a single clamped step)
    expect(BUDGET).toBeGreaterThan(0);
    expect(gameTicks(0.1, 40)).toEqual({ n: 1, h: TICK });
    expect(gameTicks(0.15, 30)).toEqual({ n: 2, h: TICK });
    // a short frame always gets its one tick
    expect(gameTicks(1 / 60, 500)).toEqual({ n: 1, h: 1 / 60 });
  });

  it.each(['car-family', 'car-sports', 'city-bus', 'moto-sport'])('%s covers the same distance per real second at 15 and 10 FPS as at 60', (id) => {
    const at60 = drive(id, 60, 12);
    for (const fps of [30, 15, 10]) {
      const slow = drive(id, fps, 12);
      expect(slow.dist / at60.dist, `${id} @ ${fps} FPS`).toBeGreaterThan(0.985);
      expect(slow.dist / at60.dist, `${id} @ ${fps} FPS`).toBeLessThan(1.015);
      expect(slow.speed / at60.speed, `${id} @ ${fps} FPS`).toBeGreaterThan(0.98);
    }
    // easy too
    expect(drive(id, 15, 8, 'easy').dist / drive(id, 60, 8, 'easy').dist).toBeGreaterThan(0.985);
  });

  it('the old way (each step clamped to 50 ms) lost a quarter of the distance at 15 FPS and half at 10', () => {
    const clamped = (dt: number) => ({ n: 1, h: Math.min(dt, 0.05) });
    const at60 = drive('car-family', 60, 10).dist;
    expect(drive('car-family', 15, 10, 'realistic', clamped).dist / at60).toBeLessThan(0.8);
    expect(drive('car-family', 10, 10, 'realistic', clamped).dist / at60).toBeLessThan(0.6);
  });
});
