import { describe, expect, it } from 'vitest';
import { Mesh, Vector3, Raycaster, Group, LOD, PerspectiveCamera } from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import { cars } from '../src/dev/driveCourse';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { vehicleParams } from '../src/physics/vehicleParams';

describe.each(cars)('%s exterior', (id) => {
  const def = getFurniture(id)!;
  const build = () => def.build({ colors: resolveColors(def, { body: '#f3f4f6' }) });
  it('has curved front and rear corners and complete side panels on both sides', () => {
    const root = build();
    root.updateMatrixWorld(true);
    const paint: Mesh[] = [];
    root.traverse((node) => {
      if (node instanceof Mesh && node.material.userData.flakes) paint.push(node);
    });
    const ray = (origin: Vector3, dir: Vector3) => {
      const hit = new Raycaster(origin, dir).intersectObjects(paint, false)[0];
      expect(hit).toBeDefined();
      return hit.point;
    };
    for (const s of [-1, 1]) {
      // at bumper / lamp height (lower on a low roadster)
      const y = Math.min(0.634, 0.46 * def.size.h);
      const depth = (x: number) => s * ray(new Vector3(x, y, s * 4), new Vector3(0, 0, -s)).z;
      expect(depth(0) - depth(0.8)).toBeGreaterThan(0.076);
      const side = ray(new Vector3(2 * s, 0.59, 0.25), new Vector3(-s, 0, 0));
      // the body side stands well outside the tyres (narrow cars included)
      expect(s * side.x).toBeGreaterThan(vehicleParams(def)!.track / 2 + 0.08);
    }
    const rig = roadRig(root)!;
    rig.key('KeyO', 0);
    rig.update(0.6, 0, 0);
    root.updateMatrixWorld(true);
    expect(ray(new Vector3(3, 0.59, rig.hinge.position.z - 0.4), new Vector3(-1, 0, 0)).x).toBeGreaterThan(1.35);
  });
  it('uses separate near and far wheel geometry on all four wheels', () => {
    const root = build();
    const cam = new PerspectiveCamera();
    root.updateMatrixWorld(true);
    for (const part of root.userData.wheels as { spin: Group }[]) {
      const lod = part.spin.children[0] as LOD;
      expect(lod.isLOD).toBe(true);
      for (const distance of [5, 32]) {
        cam.position.set(0, 2, distance);
        cam.updateMatrixWorld();
        lod.update(cam);
        expect(lod.getCurrentLevel()).toBe(distance === 5 ? 0 : 1);
      }
    }
  });
});
