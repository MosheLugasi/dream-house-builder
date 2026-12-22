import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { batchStats, CulledBatch } from '../src/render3d/render/CulledBatch';

/* eslint-disable @typescript-eslint/no-explicit-any */
const camAt = (x: number, z: number, to: THREE.Vector3): THREE.PerspectiveCamera => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300);
  cam.position.set(x, 2, z);
  cam.lookAt(to);
  cam.updateMatrixWorld();
  return cam;
};

function build(n: number): { own: CulledBatch; three: THREE.BatchedMesh } {
  const mat = new THREE.MeshStandardMaterial();
  const own = new CulledBatch(n, 4000, 8000, mat);
  const three = new THREE.BatchedMesh(n, 4000, 8000, mat);
  const shapes = [new THREE.BoxGeometry(1, 2, 1), new THREE.SphereGeometry(0.7, 8, 6), new THREE.ConeGeometry(2, 1, 7)];
  const m = new THREE.Matrix4();
  const s = new THREE.Sphere();
  let r = 7;
  const rnd = (): number => (r = (r * 16807) % 2147483647) / 2147483647;
  for (const b of [own, three]) {
    r = 7;
    b.sortObjects = false;
    const ids = shapes.map((g) => b.addGeometry(g));
    for (let i = 0; i < n; i++) {
      const k = i % 3;
      const id = b.addInstance(ids[k]);
      m.compose(new THREE.Vector3(rnd() * 200 - 100, rnd() * 5, rnd() * 200 - 100), new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(), rnd(), 0)), new THREE.Vector3(1 + rnd(), 1, 1));
      b.setMatrixAt(id, m);
      if (b === own) {
        b.getBoundingSphereAt(ids[k], s);
        s.applyMatrix4(m);
        own.setSphereAt(id, s.center, s.radius);
      }
      if (i % 11 === 0) b.setVisibleAt(id, false);
    }
  }
  return { own, three };
}

const list = (b: any): number[][] => Array.from({ length: b._multiDrawCount }, (_, i) => [b._indirectTexture.image.data[i], b._multiDrawStarts[i], b._multiDrawCounts[i]]);

describe('a batch that culls its instances cheaply', () => {
  it("draws just what three's own batch draws", () => {
    const { own, three } = build(300);
    for (const cam of [camAt(0, 0, new THREE.Vector3(50, 0, 10)), camAt(-90, 40, new THREE.Vector3(0, 0, 0)), camAt(0, 290, new THREE.Vector3(0, 0, 900))]) {
      (three as any)._updateDrawParameters(cam, three.geometry, three.material);
      own.onBeforeRender(null as any, null as any, cam, own.geometry);
      expect(list(own)).toEqual(list(three));
      expect(own.sees(cam)).toBe((three as any)._multiDrawCount > 0);
    }
  });

  it('sends a list to the graphics card only when it changed, and keeps one for the shadow maps', () => {
    const { own, three } = build(300);
    const cam = camAt(0, 0, new THREE.Vector3(50, 0, 10));
    const sun = new THREE.OrthographicCamera(-20, 20, 20, -20, 1, 400);
    sun.position.set(40, 100, 0);
    sun.lookAt(0, 0, 0);
    sun.updateMatrixWorld();
    const frame = (): void => {
      own.onBeforeShadow(null as any, own, cam, sun, own.geometry);
      own.onBeforeRender(null as any, null as any, cam, own.geometry);
    };
    frame();
    const main = (own as any)._indirectTexture;
    const want = list(own);
    const u = batchStats.uploads;
    for (let i = 0; i < 5; i++) frame();
    expect(batchStats.uploads).toBe(u);
    expect((own as any)._indirectTexture).toBe(main);
    expect(list(own)).toEqual(want);
    own.onBeforeShadow(null as any, own, cam, sun, own.geometry);
    expect((own as any)._indirectTexture).not.toBe(main);
    (three as any)._updateDrawParameters(sun, three.geometry, three.material);
    expect(list(own)).toEqual(list(three));
    // one hidden: a new list
    own.setVisibleAt(want[0][0], false);
    frame();
    expect(batchStats.uploads).toBe(u + 1);
    expect(list(own)).toEqual(want.slice(1));
  });

  it('grows, and hidden instances count only when asked for', () => {
    const { own } = build(30);
    const cam = camAt(0, 0, new THREE.Vector3(50, 0, 10));
    const sun = cam.clone();
    own.onBeforeShadow(null as any, own, cam, sun, own.geometry);
    own.setInstanceCount(120);
    own.onBeforeShadow(null as any, own, cam, sun, own.geometry);
    own.onBeforeRender(null as any, null as any, cam, own.geometry);
    expect((own as any)._indirectTexture.image.width).toBe(Math.ceil(Math.sqrt(120)));
    expect((own as any)._multiDrawCount).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) own.setVisibleAt(i, false);
    expect(own.sees(cam)).toBe(false);
    expect(own.sees(cam, true)).toBe(true);
    own.dispose();
  });
});
