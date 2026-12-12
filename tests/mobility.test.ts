import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { emptyWorld, WalkController } from '../src/render3d/WalkController';
import { destinations, landingSpot } from '../src/render3d/travel';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { groundTraction } from '../src/physics/vehicleParams';
import { MATERIALS } from '../src/physics/materials';
import { groundOfFinish } from '../src/render3d/drive/ground';

describe('pedestrian traversal', () => {
  const fence = { id: 'wood', climbable: true, x: 0, y: 0.4, y0: 0, y1: 1.5, hw: 1.6, hd: 0.07, rotation: 0 };
  for (const height of [0.7, 1.55])
    it('clears a fence of ' + height + ' m, landing beyond it', () => {
      const w = new WalkController(new T.PerspectiveCamera(), {} as HTMLElement);
      w.world = emptyWorld();
      w.world.boxes.push({ ...fence, y1: height });
      w.jump();
      const action = w.occupation!;
      expect(action).toBeTruthy();
      const mid = action.frame(height > 1 ? 0.67 : 0.39)!;
      expect(mid.lift!).toBeGreaterThan(height);
      expect(action.frame(2)).toBeNull();
      w.release();
      expect(w.pos.y).toBeGreaterThan(0.9);
    });
  it('cannot climb through a wall behind a fence or jump through a building', () => {
    const w = new WalkController(new T.PerspectiveCamera(), {} as HTMLElement);
    w.world = emptyWorld();
    w.world.boxes.push(fence, { ...fence, id: 'building', y: 0.94, climbable: false, y1: 6 });
    w.jump();
    expect(w.occupation).toBeNull();
  });
  it('finds an open arrival point and rejects water and outside points', () => {
    const world = emptyWorld();
    world.half = 20;
    world.boxes.push({ ...fence, y: 0 });
    const p = landingSpot(world, { x: 0, y: 0 }, () => false)!;
    expect(Math.abs(p.y)).toBeGreaterThan(0.4);
    expect(landingSpot(world, { x: 0, y: 0 }, () => true)).toBeNull();
    expect(landingSpot(world, { x: 100, y: 0 }, () => false)).toBeNull();
  });
});
describe('airport connections and surfaces', () => {
  it('crosses under the ring at both airfields with no piers on the road', () => {
    const p = sampleProject(),
      q = roadQuery(p.site);
    for (const [id, x] of [
      ['c-air-e', 410],
      ['c-air-w', -440],
    ] as const) {
      const e = q.geom.edgeById.get(id)!;
      expect(e.spec.sidewalk).toBeGreaterThan(0);
      expect(q.groundAt(x, 45)).toBeLessThan(0.2);
      expect(Math.max(...q.levelsAt(x, 45))).toBeGreaterThan(6);
      expect(q.walk().piers.some((b) => Math.abs(b.x - x) < 8 && Math.abs(b.y - 45) < 5)).toBe(false);
    }
    const places = destinations(p);
    expect(places.filter((d) => d.icon === '✈️')).toHaveLength(2);
    expect(places.some((d) => d.name.includes('קרח'))).toBe(true);
  });
  it('has different friction, rebound and rolling resistance for different media', () => {
    const car = { rolling: 0.02, offroad: 0 };
    expect(groundOfFinish('ice')).toBe('ice');
    expect(groundTraction(car, 'ice').grip).toBeLessThan(0.2);
    expect(groundTraction(car, 'sand').rolling).toBeGreaterThan(groundTraction(car, 'grass').rolling);
    expect(MATERIALS.rubber.restitution).toBeGreaterThan(MATERIALS.concrete.restitution);
    expect(MATERIALS.fabric.restitution).toBeLessThan(MATERIALS.wood.restitution);
  });
});
