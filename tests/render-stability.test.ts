import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { subtractRect, visibleAreas } from '../src/render3d/buildSite';
import { StaticBatches } from '../src/render3d/StaticBatches';
import type { CulledBatch } from '../src/render3d/render/CulledBatch';
import type { Site } from '../src/model/types';

const area = (x0: number, y0: number, x1: number, y1: number, finish = 'grass') => ({ id: `a${x0}${y0}`, x0, y0, x1, y1, finish });
const sum = (rects: [number, number, number, number][]) => rects.reduce((s, r) => s + (r[2] - r[0]) * (r[3] - r[1]), 0);

describe('site areas (no coplanar overlaps → no z-fighting)', () => {
  it('subtracts rectangles', () => {
    expect(subtractRect([0, 0, 10, 10], [20, 20, 30, 30])).toEqual([[0, 0, 10, 10]]);
    expect(subtractRect([0, 0, 10, 10], [-1, -1, 11, 11])).toEqual([]);
    const ring = subtractRect([0, 0, 10, 10], [4, 4, 6, 6]);
    expect(ring).toHaveLength(4);
    expect(sum(ring)).toBeCloseTo(96);
  });

  it('later areas cover earlier ones and roads cover areas, as in the 2D plan', () => {
    const site = { areas: [area(0, 0, 50, 50), area(10, 10, 20, 20, 'cobblestone')], roads: [[4, 4]] } as unknown as Site;
    const [lawn, cobble] = visibleAreas(site);
    // the cobblestone keeps all of itself, the lawn loses the cobblestone and the road cell (40..50)
    expect(sum(cobble.rects)).toBeCloseTo(100);
    expect(sum(lawn.rects)).toBeCloseTo(2500 - 100 - 100);
    // nothing of the result overlaps anything else
    const all = [...lawn.rects, ...cobble.rects];
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const ov = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
        expect(ov).toBeCloseTo(0);
      }
  });
});

describe('static batches', () => {
  const make = () => {
    const scene = new THREE.Scene();
    const mat = new THREE.MeshStandardMaterial();
    const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const item = (x: number) => {
      const holder = new THREE.Group();
      const m = new THREE.Mesh(geo, mat);
      holder.add(m);
      holder.position.x = x;
      scene.add(holder);
      return { holder, mesh: m };
    };
    return { scene, mat, item };
  };

  it('draws items through one batch per material and follows them', () => {
    const { scene, item } = make();
    const b = new StaticBatches();
    scene.add(b.group);
    const a = item(0);
    const c = item(5);
    scene.updateMatrixWorld();
    b.add('a', a.holder);
    b.add('c', c.holder);
    // the originals are hidden from rendering, one batch draws both
    expect(a.mesh.visible).toBe(false);
    expect(b.group.children).toHaveLength(1);
    const batch = b.group.children[0] as THREE.BatchedMesh;
    expect(batch.instanceCount).toBe(2);
    const cam = new THREE.PerspectiveCamera();
    b.sync(cam);
    // moved
    c.holder.position.x = 7;
    scene.updateMatrixWorld();
    b.sync(cam);
    const m = new THREE.Matrix4();
    const ids = [0, 1].map((i) => batch.getMatrixAt(i, m.clone()).elements[12]).sort();
    expect(ids).toEqual([0, 7]);
    // hidden by its holder
    a.holder.visible = false;
    b.sync(cam);
    expect(batch.getVisibleAt(0) || batch.getVisibleAt(1)).toBe(true);
    expect(batch.getVisibleAt(0) && batch.getVisibleAt(1)).toBe(false);
    // removed: the mesh renders on its own again
    b.remove('a');
    expect(a.mesh.visible).toBe(true);
    expect(batch.instanceCount).toBe(1);
  });

  it('does not draw a batch whose instances are all hidden or too small on the screen', () => {
    const { scene, item } = make();
    const b = new StaticBatches();
    scene.add(b.group);
    const a = item(0);
    const c = item(5);
    scene.updateMatrixWorld();
    b.add('a', a.holder);
    b.add('c', c.holder);
    const batch = b.group.children[0] as THREE.BatchedMesh;
    const cam = new THREE.PerspectiveCamera();
    b.sync(cam);
    expect(batch.visible).toBe(true);
    a.holder.visible = false;
    b.sync(cam);
    expect(batch.visible).toBe(true);
    c.holder.visible = false;
    b.sync(cam);
    expect(batch.visible).toBe(false);
    expect(b.stats.batches).toBe(0);
    // one comes back
    c.holder.visible = true;
    b.sync(cam);
    expect(batch.visible).toBe(true);
    // far away, a few pixels on the screen: culled by size, the batch is skipped
    b.minSize = 0.01;
    cam.position.set(0, 0, 5000);
    cam.updateMatrixWorld();
    for (let i = 0; i < 40; i++) b.sync(cam);
    expect(batch.visible).toBe(false);
    cam.position.set(0, 0, 10);
    cam.updateMatrixWorld();
    for (let i = 0; i < 40; i++) b.sync(cam);
    expect(batch.visible).toBe(true);
    // a removed instance that was hidden does not count
    b.remove('a');
    b.sync(cam);
    expect(batch.visible).toBe(true);
  });

  it('culls whole batches by the sphere around them, and lets only batches near a shadow map cast', () => {
    const { scene, item } = make();
    const b = new StaticBatches();
    scene.add(b.group);
    const near = item(10);
    const far = item(450);
    near.mesh.castShadow = far.mesh.castShadow = true;
    scene.updateMatrixWorld();
    b.add('near', near.holder);
    b.add('far', far.holder);
    expect(b.group.children).toHaveLength(1);
    const bm = b.group.children[0] as THREE.BatchedMesh;
    // the renderer culls the batch as a whole by the sphere around all its instances
    expect(bm.frustumCulled).toBe(true);
    expect(bm.boundingSphere!.containsPoint(new THREE.Vector3(10, 0, 0))).toBe(true);
    expect(bm.boundingSphere!.containsPoint(new THREE.Vector3(450, 0, 0))).toBe(true);
    const lamp = (x: number) => ({ sphere: new THREE.Sphere(new THREE.Vector3(x, 2, 0), 20) });
    b.cullShadows([lamp(15)]);
    expect(bm.castShadow).toBe(true);
    b.cullShadows([lamp(1500)]);
    expect(bm.castShadow).toBe(false);
    expect(b.shadowBatches).toBe(0);
    // the sun's square: an orthographic shadow camera looking down on one of them
    const sun = (x: number) => {
      const cam = new THREE.OrthographicCamera(-26, 26, 26, -26, 1, 420);
      cam.position.set(x + 40, 200, 30);
      cam.lookAt(x, 0, 0);
      cam.updateMatrixWorld();
      return { camera: cam };
    };
    b.cullShadows([sun(450)]);
    expect(bm.castShadow).toBe(true);
    b.cullShadows([sun(-3000)]);
    expect(bm.castShadow).toBe(false);
    // several shadow maps: any of them
    b.cullShadows([sun(-3000), lamp(5)]);
    expect(bm.castShadow).toBe(true);
    // a carried instance is counted where it went
    b.remove('far');
    near.holder.position.x = 2000;
    scene.updateMatrixWorld();
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 5000);
    for (let i = 0; i < 6; i++) b.sync(cam);
    b.cullShadows([lamp(10)]);
    expect(bm.castShadow).toBe(false);
    b.cullShadows([lamp(2000)]);
    expect(bm.castShadow).toBe(true);
    // a batch whose meshes cast no shadow never does
    const flat = item(2000);
    flat.mesh.material = new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.3 });
    scene.updateMatrixWorld();
    b.add('flat', flat.holder);
    b.cullShadows([lamp(2000)]);
    const other = (b.group.children as THREE.BatchedMesh[]).find((m) => m !== bm)!;
    expect(other.castShadow).toBe(false);
    // an instance too big for the cells: its batch always casts
    const big = new THREE.Mesh(new THREE.BoxGeometry(400, 4, 4), new THREE.MeshStandardMaterial({ color: 0x00ff00, metalness: 0.5 }));
    big.castShadow = true;
    const holder = new THREE.Group();
    holder.add(big);
    scene.add(holder);
    scene.updateMatrixWorld();
    b.add('big', holder);
    b.cullShadows([lamp(-9000)]);
    const bigBatch = (b.group.children as CulledBatch[]).find((m) => m.source === big.material)!;
    expect(bigBatch.castShadow).toBe(true);
    expect(bm.castShadow).toBe(false);
  });

  it('follows a material swap and gives back meshes someone else shows', () => {
    const { scene, item } = make();
    const b = new StaticBatches();
    scene.add(b.group);
    const a = item(0);
    scene.updateMatrixWorld();
    b.add('a', a.holder);
    const cam = new THREE.PerspectiveCamera();
    a.mesh.material = new THREE.MeshStandardMaterial({ emissive: '#fff' });
    b.sync(cam);
    expect(b.group.children).toHaveLength(1);
    expect((b.group.children[0] as CulledBatch).source).toBe(a.mesh.material);
    a.mesh.visible = true;
    b.sync(cam);
    expect(b.group.children).toHaveLength(0);
  });

  it('draws materials that differ only in colour through one batch with instance colours', () => {
    const scene = new THREE.Scene();
    const b = new StaticBatches();
    b.lookEvery = 1;
    scene.add(b.group);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const flat = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const red = new THREE.MeshStandardMaterial({ color: '#c03020', roughness: 0.6 });
    const blue = new THREE.MeshStandardMaterial({ color: '#2040c0', roughness: 0.6 });
    const shiny = new THREE.MeshStandardMaterial({ color: '#2040c0', roughness: 0.2 });
    const glow = new THREE.MeshStandardMaterial({ color: '#2040c0', roughness: 0.6, emissive: '#ffffff' });
    const add = (id: string, mat: THREE.Material, g: THREE.BufferGeometry = geo) => {
      const holder = new THREE.Group();
      const m = new THREE.Mesh(g, mat);
      holder.add(m);
      scene.add(holder);
      scene.updateMatrixWorld();
      b.add(id, holder);
      return m;
    };
    add('r', red);
    const bm = add('b', blue, flat);
    add('s', shiny);
    add('g', glow);
    // red and blue (one of them without an index) share a batch; other roughness or an emission do not
    expect(b.group.children).toHaveLength(3);
    const shared = b.group.children.find((c) => (c as THREE.BatchedMesh).instanceCount === 2) as THREE.BatchedMesh;
    expect(shared).toBeTruthy();
    const c = new THREE.Color();
    const ratio = (i: number) => shared.getColorAt(i, c).clone();
    // the batch draws with red: red's instance is white, blue's carries blue / red
    const base = (shared.material as THREE.MeshStandardMaterial).color;
    const cols = [ratio(0), ratio(1)].map((r) => r.multiply(base).getHexString()).sort();
    expect(cols).toEqual([blue.color.getHexString(), red.color.getHexString()].sort());
    // a member recoloured in place follows
    blue.color.set('#20c040');
    b.sync(new THREE.PerspectiveCamera());
    const after = [ratio(0), ratio(1)].map((r) => r.multiply(base).getHexString()).sort();
    expect(after).toEqual(['20c040', red.color.getHexString()].sort());
    // a member that changes its look moves to a batch of its own
    blue.roughness = 0.9;
    b.sync(new THREE.PerspectiveCamera());
    expect(b.group.children).toHaveLength(4);
    expect(bm.visible).toBe(false);
  });

  it('leaves transparent and hooked meshes alone', () => {
    const { scene, item } = make();
    const b = new StaticBatches();
    const a = item(0);
    a.mesh.material = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });
    const c = item(1);
    c.mesh.onBeforeRender = () => {};
    scene.updateMatrixWorld();
    b.add('a', a.holder);
    b.add('c', c.holder);
    expect(a.mesh.visible).toBe(true);
    expect(c.mesh.visible).toBe(true);
    expect(b.group.children).toHaveLength(0);
  });
});
