import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Nap, napClock, NapGroup, napOf, setNap } from '../src/render3d/render/napping';
import { FarCuller } from '../src/render3d/render/farCull';
import { StaticBatches } from '../src/render3d/StaticBatches';

const worldX = (o: THREE.Object3D): number => o.matrixWorld.elements[12];

describe('things that stand still are passed by when the matrices are worked out', () => {
  let scene: THREE.Scene, group: NapGroup, holder: THREE.Group, door: THREE.Mesh, nap: Nap;
  beforeEach(() => {
    napClock.frame = 1;
    napClock.wake = false;
    napClock.stirred.length = 0;
    scene = new THREE.Scene();
    group = new NapGroup();
    holder = new THREE.Group();
    holder.position.x = 5;
    door = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    door.position.x = 1;
    holder.add(door);
    group.add(holder);
    scene.add(group);
    nap = new Nap();
    nap.rest(4);
    setNap(holder, nap);
    scene.updateMatrixWorld();
  });

  it('works out everything at first, then a part of it only at its turn', () => {
    expect(worldX(door)).toBe(6);
    door.position.x = 2;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(6);
    napClock.frame = 4;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(7);
  });

  it('follows at once when the thing, or what it stands on, is moved', () => {
    holder.position.x = 10;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(11);
    group.position.x = 100;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(111);
    holder.rotation.y = Math.PI;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBeCloseTo(109);
    expect(nap.stirred).toBe(true);
  });

  it('wakes on demand, and a call on the thing itself always works', () => {
    door.position.x = 3;
    napClock.wake = true;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(8);
    napClock.wake = false;
    door.position.x = 4;
    holder.updateMatrixWorld(true);
    expect(worldX(door)).toBe(9);
  });

  it('far away being moved is noticed at its turn; hidden or shown by a stand-in, only that is worked out', () => {
    nap.rest(6);
    holder.position.x = 20;
    scene.updateMatrixWorld();
    expect(worldX(holder)).toBe(5);
    napClock.frame = 6;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(21);
    expect(napClock.stirred).toEqual([nap]);
    const standIn = new THREE.Mesh();
    holder.add(standIn);
    door.visible = false;
    nap.shallow = true;
    holder.position.x = 30;
    napClock.frame = 12;
    scene.updateMatrixWorld();
    expect([worldX(holder), worldX(standIn), worldX(door)]).toEqual([30, 30, 21]);
  });

  it('gives the renderer only what draws by itself, and keeps the list whole for everyone else', () => {
    const other = new THREE.Group();
    group.add(other);
    nap.hush(true);
    group.beginRender();
    expect(group.children).toEqual([other]);
    group.endRender();
    expect(group.children).toEqual([holder, other]);
    group.beginRender();
    // (something is added in between: nothing gets lost)
    const third = new THREE.Group();
    group.add(third);
    expect(group.children).toEqual([holder, other, third]);
    nap.hush(false);
    group.beginRender();
    group.beginRender();
    expect(group.children).toEqual([holder, other, third]);
    group.endRender();
    group.remove(holder);
    expect(group.children).toEqual([other, third]);
  });

  it('children without a nap are walked every frame', () => {
    setNap(holder, null);
    door.position.x = 3;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(8);
  });
});

describe('batched items nap', () => {
  it('a part that starts to move is followed every frame soon after, near or far', () => {
    napClock.frame = 0;
    const scene = new THREE.Scene();
    const group = new NapGroup();
    scene.add(group);
    const b = new StaticBatches();
    scene.add(b.group);
    const mat = new THREE.MeshStandardMaterial();
    const parts: THREE.Mesh[] = [];
    for (let i = 0; i < 40; i++) {
      const h = new THREE.Group();
      h.position.set(i * 5, 0, 0);
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
      h.add(m);
      group.add(h);
      parts.push(m);
      scene.updateMatrixWorld();
      b.add(`i${i}`, h);
    }
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    const frame = (): void => {
      scene.updateMatrixWorld();
      b.sync(cam);
    };
    for (let i = 0; i < 80; i++) frame();
    expect(b.stats.followed).toBeLessThan(20);
    for (const k of [0, 5, 20]) {
      const m = parts[k];
      let late = 0;
      for (let i = 0; i < 30; i++) {
        m.position.y += 0.1;
        frame();
        if (Math.abs(m.matrixWorld.elements[13] - m.position.y) > 1e-9) late++;
      }
      expect(late).toBeLessThan(8);
    }
    // carried away: at once (far away at its next turn, or when it is told to look)
    parts[10].parent!.position.z = 40;
    parts[39].parent!.position.z = 40;
    napOf(parts[39].parent!)!.rest(1);
    frame();
    expect(parts[10].matrixWorld.elements[14]).toBe(40);
    expect(parts[39].matrixWorld.elements[14]).toBe(40);
    const bm = b.group.children[0] as THREE.BatchedMesh;
    const m = new THREE.Matrix4();
    const at = Array.from({ length: 40 }, (_, i) => bm.getMatrixAt(i, m).elements[14]);
    expect(at.filter((z) => z === 40)).toHaveLength(2);
  });
});

describe('levels of detail of batched items', () => {
  it('follow the camera though the renderer never looks at them', () => {
    const scene = new THREE.Scene();
    const group = new NapGroup();
    scene.add(group);
    const b = new StaticBatches();
    b.enabled = true;
    scene.add(b.group);
    const mat = new THREE.MeshStandardMaterial();
    const mesh = (n: number) => new THREE.Mesh(new THREE.SphereGeometry(1, n, n), mat);
    const lod = new THREE.LOD();
    const [near, mid, far] = [mesh(16), mesh(8), mesh(4)].map((m) => new THREE.Group().add(m));
    lod.addLevel(near, 0).addLevel(mid, 30).addLevel(far, 72);
    const holder = new THREE.Group().add(lod);
    group.add(holder);
    b.add('tree', holder);
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    const at = (z: number): boolean[] => {
      cam.position.z = z;
      scene.updateMatrixWorld();
      cam.updateMatrixWorld();
      for (let i = 0; i < 20; i++) {
        b.sync(cam);
        b.beginRender();
        // (beyond ~30 m nothing of the item is for the renderer)
        if (z > 40) expect(group.children.length).toBe(0);
        b.endRender();
      }
      expect(b.stats.meshes).toBe(1);
      return [near.visible, mid.visible, far.visible];
    };
    expect(at(10)).toEqual([true, false, false]);
    expect(at(36)).toEqual([false, true, false]);
    expect(at(140)).toEqual([false, false, true]);
    expect(at(12)).toEqual([true, false, false]);
  });
});

describe('vehicles out of sight nap', () => {
  it('works out the parts of a vehicle only while they are drawn', () => {
    const group = new NapGroup();
    const car = new THREE.Group();
    const wheel = new THREE.Mesh();
    wheel.position.x = 1;
    car.add(wheel);
    car.position.set(20, 0, 0);
    group.add(car);
    const c = new FarCuller();
    c.set([{ obj: car, r: 2, minDist: 45 }]);
    const eye = new THREE.Vector3();
    const go = (x: number): number => {
      car.position.x = x;
      car.matrixWorld.elements[12] = x;
      c.update(eye, 0.02);
      group.updateMatrixWorld();
      return worldX(wheel);
    };
    expect(go(20)).toBe(21);
    expect(go(400)).toBe(21);
    expect(car.visible).toBe(false);
    expect(worldX(car)).toBe(400);
    expect(go(420)).toBe(21);
    expect(go(30)).toBe(31);
    go(500);
    c.clear();
    expect(car.visible).toBe(true);
    expect(napOf(car)).toBe(null);
    group.updateMatrixWorld();
    expect(worldX(wheel)).toBe(501);
  });
});
