import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OccluderCull, segmentNearSphere } from '../src/render3d/occluders';
import { restingItem } from '../src/render3d/Interactions';
import { surfaceHeightAt, surfaceSlopeAlong, surfaceTop, type WalkSurface } from '../src/render3d/walkSurfaces';
import { addTime, endFrame, gaugeValues, lap, setGauge, stamp, systemTimes } from '../src/render3d/render/frameStats';
import { staticPart } from '../src/catalog/items/_vehicleParts';

describe('frame stats', () => {
  it('chains laps without closures and publishes per-frame averages', async () => {
    let t = stamp();
    for (let i = 0; i < 1e5; i++) Math.sqrt(i);
    t = lap('a', t);
    lap('b', t);
    addTime('c', 3);
    endFrame();
    await new Promise((r) => setTimeout(r, 1010));
    addTime('c', 1);
    endFrame();
    const s = systemTimes();
    expect(s.c).toBeCloseTo(2, 5);
    expect(s.a).toBeGreaterThan(0);
    setGauge('voices', 7);
    expect(gaugeValues().voices).toBe(7);
  });
});

describe('resting items are not animated', () => {
  const base = () => ({ parts: new Map(), fish: [], pet: null, ball: null, voices: {} as Record<string, unknown>, st: { on: {} as Record<string, boolean>, spin: 0, spinSpeed: 0 } });
  it('an item with nothing on rests', () => {
    expect(restingItem(base() as never)).toBe(true);
    const b = base();
    b.voices.music = undefined; // a voice that could not start
    b.st.on.tv = false;
    expect(restingItem(b as never)).toBe(true);
  });
  it('anything moving, sounding or switched on keeps it awake', () => {
    const cases: Array<(b: ReturnType<typeof base>) => void> = [
      (b) => b.parts.set('rotor', [new THREE.Object3D()]),
      (b) => ((b as { fish: unknown[] }).fish = [{}]),
      (b) => ((b as { pet: unknown }).pet = {}),
      (b) => ((b as { ball: unknown }).ball = {}),
      (b) => (b.voices.fan = {}),
      (b) => (b.st.on.water = true),
      (b) => (b.st.spinSpeed = 2),
      (b) => (b.st.spin = 0.3), // a fan still running down
    ];
    for (const f of cases) {
      const b = base();
      f(b);
      expect(restingItem(b as never)).toBe(false);
    }
  });
});

describe('walk surface queries', () => {
  it('the bounds test before the rotation never changes an answer', () => {
    const list: WalkSurface[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 60; i++) {
      list.push({ x: rnd() * 40 - 20, y: rnd() * 40 - 20, rotation: rnd() * 6.3, hw: 0.2 + rnd() * 4, hd: 0.2 + rnd() * 4, y0: rnd(), profileZ: [[-1, 0.1], [1, 0.9]], top: 0.5 });
    }
    // the reference: the plain rotation test
    const ref = (s: WalkSurface, x: number, y: number) => {
      const c = Math.cos(s.rotation), sn = Math.sin(s.rotation);
      const lx = (x - s.x) * c + (y - s.y) * sn, lz = -(x - s.x) * sn + (y - s.y) * c;
      return Math.abs(lx) <= s.hw && Math.abs(lz) <= s.hd;
    };
    for (let i = 0; i < 4000; i++) {
      const x = rnd() * 50 - 25, y = rnd() * 50 - 25;
      for (const s of list) {
        expect(surfaceHeightAt(s, x, y) !== null).toBe(ref(s, x, y));
        if (!ref(s, x, y)) expect(surfaceSlopeAlong(s, x, y, 1, 0)).toBe(0);
      }
      const top = surfaceTop(list, x, y, 9);
      const want = list.filter((s) => ref(s, x, y)).map((s) => surfaceHeightAt(s, x, y)!);
      expect(top ? top.h : null).toBe(want.length ? Math.max(...want) : null);
    }
  });
});

describe('the camera wall check', () => {
  it('a segment comes near a sphere only within its reach', () => {
    const o = new THREE.Vector3(0, 0, 0);
    const d = new THREE.Vector3(1, 0, 0);
    expect(segmentNearSphere(o, d, 10, new THREE.Vector3(5, 1, 0), 1.1)).toBe(true);
    expect(segmentNearSphere(o, d, 10, new THREE.Vector3(5, 2, 0), 1.1)).toBe(false);
    // beyond the end and behind the start
    expect(segmentNearSphere(o, d, 10, new THREE.Vector3(12, 0, 0), 1.5)).toBe(false);
    expect(segmentNearSphere(o, d, 10, new THREE.Vector3(-2, 0, 0), 1.5)).toBe(false);
    expect(segmentNearSphere(o, d, 10, new THREE.Vector3(-1, 0, 0), 1.5)).toBe(true);
  });

  it('only buildings the ray can reach are raycast, with the same hits', () => {
    const all = new THREE.Group();
    const wall = (x: number, z: number) => {
      const b = new THREE.Group();
      const m = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.3), new THREE.MeshBasicMaterial());
      m.position.set(x, 1.5, z);
      b.add(m);
      all.add(b);
      return b;
    };
    const near = wall(0, -3);
    for (let i = 0; i < 20; i++) wall(40 + i * 10, 40);
    all.updateMatrixWorld(true);
    const cull = new OccluderCull();
    const o = new THREE.Vector3(0, 1.5, 0);
    const dir = new THREE.Vector3(0, 0, -1);
    const list = cull.near([all], o, dir, 6, 0);
    expect(list).toEqual([near]);
    const ray = new THREE.Raycaster(o, dir, 0, 6);
    const a = ray.intersectObjects([all], true).map((h) => h.distance);
    const b = ray.intersectObjects(list, true).map((h) => h.distance);
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(0);
    // from far away, looking away from everything: nothing to cast against
    expect(cull.near([all], new THREE.Vector3(0, 1.5, 20), new THREE.Vector3(0, 0, 1), 6, 0)).toEqual([]);
  });
});

describe('vehicle templates', () => {
  it('a full cache lets quick templates go before the slow ones (a detailed car body)', () => {
    const part = () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    let made = 0;
    const slow = () => {
      made++;
      const t = performance.now();
      while (performance.now() - t < 70);
      return part();
    };
    staticPart('test-slow', slow);
    // many more quick ones than the cache holds (other cars, other colours)
    for (let i = 0; i < 300; i++) staticPart(`test-quick-${i}`, part);
    staticPart('test-slow', slow);
    expect(made).toBe(1);
  });
});
