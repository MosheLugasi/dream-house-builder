import { describe, it, expect } from 'vitest';
import * as T from 'three';
import { cars, courseWorld, driveCourse } from '../src/dev/driveCourse';
import { Foliage, plantDensity, separatePlants, brushScale } from '../src/physics/foliage';
import { Weather } from '../src/render3d/render/Weather';
import { roadWetness } from '../src/materials/finishes';
import { emptyWorld } from '../src/render3d/WalkController';
import { windStrength } from '../src/render3d/effects';

const coast = { gas: 0, turn: 0, hand: false };
const patch = { x: 0, y: 0, hw: 1, hd: 0.4, rotation: 0, y0: 0, y1: 1 };
describe('street vegetation', () => {
  it('removes soft plants before building colliders without removing hidden stone, trees or a flower bed border', () => {
    const world = emptyWorld();
    for (const id of ['bush', 'lake-reeds', 'hedge', 'tree', 'planter', 'stone-wall', 'flower-bed']) {
      world.boxes.push({ ...patch, id, foliage: plantDensity(id), border: id === 'flower-bed' ? 0.2 : undefined });
    }
    separatePlants(world);
    expect(world.boxes.map((b) => b.id)).toEqual(['tree', 'planter', 'stone-wall', 'flower-bed']);
    expect(world.boxes[3].y1).toBe(0.2);
    expect(world.foliage!.sample(0, 0, 0, 0, 0.9, 2, 1.45)).toBe(1);
  });
  it('handles long rotated hedges, light contact, negative coordinates and a car on an overpass', () => {
    const field = new Foliage();
    field.add({ ...patch, x: -10, hw: 24, rotation: Math.PI / 2 }, 1);
    expect(field.sample(-10, 0, -21, 1, 0.9, 2, 1)).toBe(1);
    expect(field.sample(-10, 2, -21, 1, 0.9, 2, 1)).toBe(0);
    expect(field.sample(-11.2, 0, -21, 0, 0.9, 2, 1)).toBeCloseTo(1 / 6);
    expect(field.sample(-12, 0, -21, 0, 0.9, 2, 1)).toBe(0);
    expect(brushScale(1, 12, 1600, 0.1)).toBeCloseTo(brushScale(1, 12, 1600, 0.05) ** 2);
    expect(brushScale(1, 12, 900, 0.1)).toBeLessThan(brushScale(1, 12, 2200, 0.1));
  });
});
describe.each(cars)('%s', (id) => {
  it('passes the brush lane under resistance without rigid impacts and still stops at concrete', async () => {
    const r = await driveCourse(id, courseWorld());
    try {
      let impacts = 0;
      r.physics.impacts.add(() => impacts++);
      function run(x: number) {
        r.reset(x, 0, 15);
        for (let i = 0; i < 150; i++) r.tick(coast);
        return { z: r.state.z, v: r.state.vz };
      }
      const clear = run(0),
        brush = run(-24);
      expect(brush.z).toBeGreaterThan(27.5);
      expect(brush.v).toBeGreaterThan(6);
      expect(brush.v).toBeLessThan(clear.v - 0.5);
      expect(impacts).toBe(0);
      expect(run(16).z).toBeLessThan(28);
      expect(impacts).toBeGreaterThan(0);
    } finally {
      r.physics.dispose();
    }
  });
  it('takes longer to stop on wet pavement', async () => {
    const r = await driveCourse(id);
    try {
      function stop(wet: number) {
        r.reset(0, 0, 20);
        for (let i = 0; i < 300 && r.state.vz > 0.5; i++) r.tick({ ...coast, gas: -1 }, 1 / 60, 'realistic', wet);
        expect(r.state.vz).toBeLessThan(1);
        return r.state.z;
      }
      const dry = stop(0);
      expect(stop(1)).toBeGreaterThan(dry + 1);
    } finally {
      r.physics.dispose();
    }
  });
});
it('allocates one rain draw only outdoors, reduces density at low quality and dries gradually', () => {
  const weather = new Weather(),
    scene = new T.Scene();
  try {
    weather.update(scene, 'clear', 0.1, false, 0, false, 0);
    expect(scene.children).toHaveLength(0);
    weather.update(scene, 'rain', 2, false, 0, false, 0);
    const rain = scene.children[0] as T.LineSegments;
    const count = rain.geometry.drawRange.count;
    weather.update(scene, 'rain', 0.1, false, 0, true, 0);
    expect(scene.children).toHaveLength(1);
    expect(rain.geometry.drawRange.count).toBeLessThan(count);
    weather.update(scene, 'rain', 0.1, true, 0, true, 0);
    expect(rain.visible).toBe(false);
    const wet = roadWetness.value;
    weather.update(scene, 'clear', 1, false, 0, false, 0);
    expect(roadWetness.value).toBeLessThan(wet);
    expect(roadWetness.value).toBeGreaterThan(0);
  } finally {
    weather.dispose();
  }
  expect(roadWetness.value).toBe(0);
  expect(windStrength.value).toBe(1);
});
