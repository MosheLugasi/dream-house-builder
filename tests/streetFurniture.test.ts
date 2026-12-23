import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { StaticBatches, itemBatches } from '../src/render3d/StaticBatches';
import { RoadView } from '../src/render3d/roads/RoadView';
import { sampleProject } from '../src/model/neighborhood';
import type { CulledBatch } from '../src/render3d/render/CulledBatch';

// (the roads' own surfaces need a canvas, and are not what is tested here)
vi.mock('../src/render3d/roads/buildRoads', async (load) => ({
  ...(await load<typeof import('../src/render3d/roads/buildRoads')>()),
  buildRoads: () => new THREE.Group(),
  roadMaterial: () => new THREE.MeshStandardMaterial(),
}));
afterEach(() => void (itemBatches.current = null));

const project = sampleProject();
/** the numbers of the copies' matrices, one after the other */
const matrices = (list: CulledBatch[]): number[] => list.flatMap((b) => [...((b as unknown as { _matricesTexture: THREE.DataTexture })._matricesTexture.image.data as unknown as Float32Array)]);

function scene() {
  const batches = new StaticBatches();
  itemBatches.current = batches;
  const view = new RoadView();
  view.update(project.site);
  const s = new THREE.Scene();
  s.add(view.group, batches.group);
  s.updateMatrixWorld(true);
  const street: CulledBatch[] = [];
  view.group.traverse((o) => {
    if (o.name.startsWith('street:') && (o as THREE.BatchedMesh).isBatchedMesh) street.push(o as CulledBatch);
  });
  return { batches, view, street };
}

const looking = (x: number, y: number, z: number, tx: number, tz: number): THREE.PerspectiveCamera => {
  const c = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  c.position.set(x, y, z);
  c.lookAt(tx, y, tz);
  c.updateMatrixWorld(true);
  c.matrixWorldInverse.copy(c.matrixWorld).invert();
  return c;
};
/** copies listed for the camera */
const listed = (b: CulledBatch, c: THREE.Camera): number => {
  b.onBeforeRender(null as never, null as never, c, b.geometry);
  return (b as unknown as { _multiDrawCount: number })._multiDrawCount;
};

describe('street furniture', () => {
  it('is drawn copy by copy: what is in view and near enough, and nothing else', () => {
    const { batches, view, street } = scene();
    expect(street.length).toBeGreaterThan(3);
    expect(street.length).toBeLessThan(20);
    const lamp = view.lamps[0].pos;
    const at = looking(lamp.x + 15, 1.7, lamp.z, lamp.x, lamp.z);
    batches.sync(at);
    const all = street.reduce((n, b) => n + b.instanceCount, 0);
    const some = street.reduce((n, b) => n + listed(b, at), 0);
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(all / 2);
    // (far out in the country, looking away)
    const away = looking(5000, 1.7, 0, 9000, 0);
    batches.sync(away);
    for (const b of street) expect(b.boundingSphere!.center.y).toBeLessThan(-1e6);
  });

  it('a lamp out of the shadow map casts none; one that fell over lies down, and stands up again', () => {
    const { batches, view, street } = scene();
    batches.cullShadows([{ sphere: new THREE.Sphere(new THREE.Vector3(5000, 0, 5000), 10) }]);
    expect(street.some((b) => b.castShadow)).toBe(false);
    const fix = view.fixtures[0];
    batches.cullShadows([{ sphere: new THREE.Sphere(new THREE.Vector3(fix.holder!.position.x, 2, fix.holder!.position.z), 5) }]);
    expect(street.some((b) => b.castShadow)).toBe(true);
    const before = matrices(street);
    const moved = (): number => matrices(street).filter((v, i) => Math.abs(v - before[i]) > 1e-6).length;
    const home = fix.holder!.rotation.clone();
    fix.holder!.rotation.x = 1.4;
    (fix.holder!.userData.streetPose as (reset: boolean) => void)(false);
    expect(moved()).toBeGreaterThan(4);
    fix.holder!.rotation.copy(home);
    (fix.holder!.userData.streetPose as (reset: boolean) => void)(true);
    expect(moved()).toBe(0);
  });

  it('taking the streets away takes their batches along', () => {
    const { batches, view } = scene();
    view.dispose();
    expect((batches as unknown as { guests: Map<unknown, unknown> }).guests.size).toBe(0);
  });
});
