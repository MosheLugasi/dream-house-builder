import { describe, expect, it, vi } from 'vitest';
import { Camera, Vector3 } from 'three';
import { crossingDistance, crossingOf, followingLimit, stopLimit, threatens, walkPhase } from '../src/model/roads/priority';
import { listenerPosition } from '../src/render3d/streetAudio';
import { releaseMotion } from '../src/physics/propResponse';
import { StreetDamage } from '../src/render3d/StreetDamage';
import { roadQuery } from '../src/model/roads/query';
import { sampleProject } from '../src/model/neighborhood';

describe('street life', () => {
  const stripe = crossingOf([-5, 0, 0, 5, 0, 0], 0, 1, 0);
  it('keeps the signal phase for every controlled crossing in town', () => {
    const { ped } = roadQuery(sampleProject().site).geom;
    expect(ped.stripes.size).toBe(ped.crossings.size);
    const groups = new Set([...ped.stripes.values()].map((s) => s.group));
    expect(groups.has(0)).toBe(true);
    expect(groups.has(1)).toBe(true);
  });
  it('does not start walking during green, amber or the final seconds of red', () => {
    expect([0, 15, 19, 35].map((t) => walkPhase(stripe, t, 1.2))).toEqual([false, false, true, false]);
    expect(walkPhase({ ...stripe, group: undefined }, 0, 1)).toBe(true);
  });
  it('checks forward and reverse approaches, including the bumper at rest', () => {
    const danger = (speed: number, y: number, z = 0) => threatens(stripe, 1, y, z, 0, speed, 0.9, 2);
    expect(danger(10, -23)).toBe(true);
    expect(danger(3, -23)).toBe(false);
    expect(danger(10, 12)).toBe(false);
    expect(danger(-5, 12)).toBe(true);
    expect(danger(10, -12, 4)).toBe(false);
    expect(danger(0, -2.1)).toBe(true);
    expect(danger(0, -3.5)).toBe(false);
  });
  it('ignores a neighbouring parallel road and intersects a diagonal approach', () => {
    expect(crossingDistance(stripe, 9, -10, 0, 0, 1, 1)).toBe(Infinity);
    expect(crossingDistance(stripe, -8, -8, 0, Math.SQRT1_2, Math.SQRT1_2, 1)).toBeCloseTo(Math.sqrt(128));
  });
  it('allows extra headway and braking room on a wet surface', () => {
    expect(followingLimit(-2, 10, 0)).toBe(0);
    expect(followingLimit(10, 8, 1)).toBeLessThan(followingLimit(10, 8, 0));
    expect(stopLimit(8, 1)).toBeLessThan(stopLimit(8, 0));
    expect(stopLimit(-1, 1)).toBe(0);
  });
  it('mirrors the sound as the camera turns without moving the source', () => {
    const cam = new Camera(),
      p = new Vector3(6, 2, 0);
    cam.position.x = 3;
    expect(listenerPosition(cam, p).x).toBe(3);
    cam.rotation.y = Math.PI;
    expect(listenerPosition(cam, p).x).toBeCloseTo(-3);
    expect(p.x).toBe(6);
  });
  it('tall posts rotate faster on higher hits and lighter panels travel further', () => {
    const post = { mass: 80, cy: 2, hy: 2, breakImpulse: 4000, material: 'metal' as const };
    const motion = (height: number) => releaseMotion(post, 7000, 12, height);
    expect(motion(1).spin).toBeGreaterThan(motion(0.2).spin);
    expect(releaseMotion({ ...post, mass: 160 }, 7000, 12, 1).forward).toBeLessThan(motion(1).forward);
    expect(releaseMotion({ ...post, material: 'wood' }, 7000, 12, 1).forward).toBeGreaterThan(motion(1).forward);
    expect(releaseMotion(post, 1e9, 1e4, 50).forward).toBeLessThanOrEqual(7);
  });
  it('caps water emitters and clears them at timeout and on exit', () => {
    const damage = new StreetDamage(),
      fx = { emit: vi.fn() },
      p = new Vector3();
    for (let i = 0; i < 10; i++) damage.breakAt('fire-hydrant', p, fx);
    damage.update(0.05, fx);
    expect(fx.emit).toHaveBeenCalledTimes(3);
    damage.update(8, fx);
    damage.breakAt('fire-hydrant', p, fx);
    damage.clear();
    damage.update(0.1, fx);
    expect(fx.emit).toHaveBeenCalledTimes(3);
    damage.breakAt('farm-fence', p, fx);
    expect(fx.emit).toHaveBeenLastCalledWith('crumb', p, expect.anything());
  });
});
