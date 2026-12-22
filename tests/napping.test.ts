import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Nap, napClock, napGroup, setNap } from '../src/render3d/render/napping';
import { StaticBatches } from '../src/render3d/StaticBatches';

const worldX = (o: THREE.Object3D): number => o.matrixWorld.elements[12];

describe('things that stand still are passed by when the matrices are worked out', () => {
  let scene: THREE.Scene, group: THREE.Group, holder: THREE.Group, door: THREE.Mesh, nap: Nap;
  beforeEach(() => {
    napClock.frame = 1;
    scene = new THREE.Scene();
    group = napGroup(new THREE.Group());
    holder = new THREE.Group();
    holder.position.x = 5;
    door = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    door.position.x = 1;
    holder.add(door);
    group.add(holder);
    scene.add(group);
    nap = new Nap();
    nap.every = 4;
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
    nap.awake = true;
    scene.updateMatrixWorld();
    expect(worldX(door)).toBe(8);
    nap.awake = false;
    door.position.x = 4;
    holder.updateMatrixWorld(true);
    expect(worldX(door)).toBe(9);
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
    const group = napGroup(new THREE.Group());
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
    // carried away: at once
    parts[39].parent!.position.z = 40;
    frame();
    expect(parts[39].matrixWorld.elements[14]).toBe(40);
  });
});
