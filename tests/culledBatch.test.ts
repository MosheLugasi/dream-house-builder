import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { batchStats, CulledBatch } from '../src/render3d/render/CulledBatch';
import { FarGlass } from '../src/render3d/render/FarGlass';
import { setDepthLayer } from '../src/render3d/buildSite';
import { StaticBatches } from '../src/render3d/StaticBatches';
import { ChunkPool } from '../src/render3d/terrain/ChunkPool';
import { chunkGeometry, TerrainView } from '../src/render3d/terrain/TerrainView';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';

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
    own.onBeforeRender(null as any, null as any, cam, own.geometry);
    own.setInstanceCount(120);
    own.onBeforeShadow(null as any, own, cam, sun, own.geometry);
    own.onBeforeRender(null as any, null as any, cam, own.geometry);
    expect((own as any)._indirectTexture.image.width).toBe(Math.ceil(Math.sqrt(120)));
    // (the new, larger list has to go to the graphics card even though its contents are the same)
    expect((own as any)._indirectTexture.version).toBeGreaterThan(0);
    expect((own as any).shadowIds.version).toBeGreaterThan(0);
    expect((own as any)._multiDrawCount).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) own.setVisibleAt(i, false);
    expect(own.sees(cam)).toBe(false);
    expect(own.sees(cam, true)).toBe(true);
    own.dispose();
  });
});

describe('many things in one draw call', () => {
  it('window glass is drawn together from a distance, and by itself close by', () => {
    const mat = new THREE.MeshPhysicalMaterial({ transparent: true });
    const list = [10, 20, 60, 200, 900].map((x) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1.2, 0.02), mat);
      m.position.x = x;
      m.updateMatrixWorld();
      return { obj: m, r: 0.8, minDist: 50, center: m.position.clone() };
    });
    const f = new FarGlass();
    f.set(list);
    expect(f.group.children).toHaveLength(1);
    const b = f.group.children[0] as unknown as THREE.BatchedMesh;
    const own = (): boolean[] => list.map((e) => e.obj.visible);
    const drawn = (): boolean[] => list.map((_, i) => b.getVisibleAt(i));
    f.update(new THREE.Vector3(), 0.002);
    expect(own()).toEqual([true, true, false, false, false]);
    expect(drawn()).toEqual([false, false, true, true, false]);
    f.update(new THREE.Vector3(60, 0, 0), 0.002);
    expect(own()).toEqual([false, false, true, false, false]);
    // (the same list again changes nothing; none gives every pane back)
    f.set(list);
    expect(drawn()).toEqual([true, true, false, true, false]);
    f.set(null);
    expect(own()).toEqual([true, true, true, true, true]);
    expect(f.group.children).toHaveLength(0);
  });

  it('thin layers on the ground keep their depth offset in the static batches', () => {
    const scene = new THREE.Scene();
    const b = new StaticBatches();
    scene.add(b.group);
    const tile = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial();
    const road = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), mat);
    const curb = new THREE.Mesh(new THREE.PlaneGeometry(9, 1), mat);
    setDepthLayer(road, 2);
    tile.add(road, curb);
    scene.add(tile);
    scene.updateMatrixWorld();
    b.add('t', tile);
    expect(road.visible || curb.visible).toBe(false);
    expect(b.group.children).toHaveLength(2);
    const seen = (b.group.children as THREE.BatchedMesh[]).map((m) => {
      m.onBeforeRender(null as any, scene, camAt(0, 0, new THREE.Vector3(1, 0, 0)), m.geometry, mat, null as any);
      const at = mat.polygonOffset ? mat.polygonOffsetFactor : 0;
      m.onAfterRender(null as any, scene, null as any, m.geometry, mat, null as any);
      return at;
    });
    expect(seen.sort()).toEqual([0, 2]);
    expect(mat.polygonOffset).toBe(false);
  });

  it('terrain chunks take turns in the slots of a pool', () => {
    const n = 4;
    const geo = (x: number): THREE.BufferGeometry => {
      const V = (n + 1) ** 2;
      const nrm = new Float32Array(V * 3).map((_, i) => (i % 3 === 1 ? 1 : 0));
      return chunkGeometry(x, 0, n, new Float32Array(V).fill(x), nrm, new Uint8Array(V * 8), new Uint8Array(V * 2), 2);
    };
    const p = new ChunkPool(2, (n + 1) ** 2 + 8 * n, 6 * n * n + 24 * n, new THREE.MeshStandardMaterial(), 2);
    const a = p.put(geo(0));
    const b = p.put(geo(64));
    expect([a, b, p.put(geo(128))]).toEqual([0, 1, -1]);
    p.drop(a);
    expect(p.shown).toBe(1);
    expect(p.put(geo(128))).toBe(a);
    expect(p.shown).toBe(2);
    const at = p.mesh.geometry.attributes.position;
    expect(at.getX(0)).toBe(128);
    p.show(a, false);
    p.show(b, false);
    expect(p.mesh.visible).toBe(false);
  });

  it('the open country is drawn in two calls, and nothing is lost on the way round it', () => {
    const q = roadQuery(sampleProject().site);
    expect(q.terrain).toBeTruthy();
    const v = new TerrainView();
    // (no pictures and no trees here)
    (v as any).mat.sync = () => {};
    v.forest.update = v.forest.setField = (() => {}) as any;
    v.setField(Object.create(q.terrain!, { lakes: { value: [] }, streams: { value: [] } }));
    const meshes = (): CulledBatch[] => v.group.children.filter((m) => /^terrain-(fine|coarse)/.test(m.name)) as unknown as CulledBatch[];
    const count = (): number => {
      let k = 0;
      for (const m of meshes()) for (let i = 0; i < m.instanceCount; i++) if (m.getVisibleAt(i)) k++;
      return k;
    };
    v.update(new THREE.Vector3(-300, 5, -760), 'grass', 1e9);
    const all = count();
    expect(all).toBeGreaterThan(200);
    expect(meshes()).toHaveLength(2);
    expect(meshes().some((m) => m.castShadow)).toBe(true);
    for (const [x, z] of [[600, 600], [0, 0], [-700, 300], [-300, -760]]) {
      v.update(new THREE.Vector3(x, 5, z), 'grass', 1e9);
      v.update(new THREE.Vector3(x, 5, z), 'grass', 1e9);
      expect(count()).toBe(all);
    }
    v.dispose();
  }, 60000);
});
