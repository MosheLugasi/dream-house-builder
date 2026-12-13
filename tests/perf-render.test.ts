import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { formatReport, PerfMonitor, quantile, systemsLine, type PerfSnapshot } from '../src/render3d/render/perfMonitor';
import { cullTheta, CULL_THETA, FarCuller, farLimit, proxyLimit, PROXY_MAX } from '../src/render3d/render/farCull';
import { buildFarProxy, farProxyMaterial } from '../src/render3d/render/farProxy';
import { getFurniture } from '../src/catalog';

describe('performance overlay', () => {
  it('keeps the last frames and sums them up', () => {
    const m = new PerfMonitor();
    for (let i = 0; i < 100; i++) m.record(i % 10 === 0 ? 120 : 20, 5, 900, 1e6);
    const s = m.stats();
    expect(s.frames).toBe(100);
    expect(s.medMs).toBe(20);
    expect(s.p95Ms).toBe(120);
    expect(s.over50).toBe(10);
    expect(s.over100).toBe(10);
    expect(s.fps).toBeCloseTo(1000 / 30, 3);
    expect(s.cpuMedMs).toBe(5);
    expect(s.gpuMedMs).toBe(-1);
    m.recordGpu(7);
    expect(m.stats().gpuMedMs).toBe(7);
    expect(m.history(5)).toEqual([20, 20, 20, 20, 20]);
    expect(m.calls).toBe(900);
    // a full ring forgets the oldest frames
    for (let i = 0; i < 1000; i++) m.record(16, 2, 1, 1);
    expect(m.stats().over50).toBe(0);
    expect(m.stats().frames).toBe(600);
  });

  it('computes quantiles without touching the input', () => {
    const xs = [5, 1, 4, 2, 3];
    expect(quantile(xs, 0.5)).toBe(3);
    expect(quantile(xs, 0)).toBe(1);
    expect(quantile(xs, 1)).toBe(5);
    expect(xs).toEqual([5, 1, 4, 2, 3]);
    expect(quantile([], 0.5)).toBe(0);
  });

  it('writes a plain-text report with what the owner needs to paste', () => {
    const m = new PerfMonitor();
    for (let i = 0; i < 60; i++) m.record(25, 6, 1200, 2.5e6);
    const snap: PerfSnapshot = {
      frame: m.stats(),
      gpu: 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      tier: 'mid',
      tierReasons: ['gpu integrated 42'],
      auto: true,
      level: 4,
      levels: 10,
      preset: 'high',
      pixelRatio: 0.75,
      width: 1440,
      height: 810,
      devicePixelRatio: 1,
      resScale: 0.75,
      bottleneck: 'gpu',
      slowMs: 26,
      plugged: true,
      budget: { view: 0.9, sim: 1 },
      calls: 1200,
      triangles: 2.5e6,
      programs: 210,
      geometries: 2000,
      textures: 900,
      heapMB: 600,
      systems: { traffic: 1.25, render: 6.5, tiny: 0.01 },
      mode: 'walk',
      activity: 'driving car-mustang-gt-2022',
      cameraHeight: 2.4,
      speedKmh: 80,
      cores: 12,
      memoryGB: 8,
      screen: '1920×1080',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131',
      farCulled: 12,
      farStandIns: 30,
    };
    const r = formatReport(snap, new Date('2026-12-13T10:00:00Z'));
    for (const want of ['דוח ביצועים', 'FPS: 40.0', 'AMD Radeon', 'שלב 4/9', 'ערכה: high', '1440×810', 'קריאות ציור: 1200', '2.50M', 'render 6.5', 'traffic 1.3', 'view 0.90', 'driving', 'מחובר', 'Chrome/131']) {
      expect(r).toContain(want);
    }
    expect(r).not.toContain('tiny');
    expect(systemsLine({ a: 3, b: 1 })).toBe('a 3.0 · b 1.0');
    expect(systemsLine({})).toBe('-');
  });
});

describe('distance culling of unbatched props', () => {
  it('hides small things sooner on weaker presets, lower budgets, high up and fast', () => {
    const base = { quality: 'high' as const, view: 1, height: 2, speed: 0 };
    expect(cullTheta(base)).toBeCloseTo(CULL_THETA.high, 9);
    expect(cullTheta({ ...base, quality: 'low' })).toBeGreaterThan(cullTheta(base));
    expect(cullTheta({ ...base, quality: 'ultra' })).toBeLessThan(cullTheta(base));
    expect(cullTheta({ ...base, view: 0.5 })).toBeGreaterThan(cullTheta(base) * 2.5);
    expect(cullTheta({ ...base, height: 150 })).toBeCloseTo(CULL_THETA.high * 2, 6);
    expect(cullTheta({ ...base, speed: 40 })).toBeCloseTo(CULL_THETA.high * 1.5, 6);
    // a parked car (radius 2.5 m) on high at full budget: drawn out to ~600 m, a few pixels away
    expect(farLimit(2.5, cullTheta(base))).toBeGreaterThan(550);
    // … but only to ~160 m on a struggling device flying low
    expect(farLimit(2.5, cullTheta({ quality: 'low', view: 0.4, height: 60, speed: 30 }))).toBeLessThan(160);
    expect(farLimit(0.1, 1, 45)).toBe(45);
  });

  it('hides far objects and shows them again near, never one something else hid', () => {
    const mk = (x: number) => {
      const o = new THREE.Object3D();
      o.position.set(x, 0, 0);
      o.updateMatrixWorld();
      return o;
    };
    const near = mk(50);
    const far = mk(900);
    const other = mk(1000);
    other.visible = false; // hidden by a mini-game
    const c = new FarCuller();
    c.set([near, far, other].map((obj) => ({ obj, r: 2.5, minDist: 45 })));
    const eye = new THREE.Vector3();
    const theta = cullTheta({ quality: 'high', view: 1, height: 2, speed: 0 });
    expect(c.update(eye, theta, 1, 1)).toBe(true);
    expect(near.visible).toBe(true);
    expect(far.visible).toBe(false);
    expect(other.visible).toBe(false);
    expect(c.hidden).toBe(1);
    // the eye comes near the far one (and still far from the other)
    eye.set(850, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(far.visible).toBe(true);
    expect(c.hidden).toBe(1);
    expect(near.visible).toBe(false);
    other.visible = true; // the game shows it again: the culler does not fight that while it is near
    eye.set(1000, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(other.visible).toBe(true);
    // leaving the list / clearing shows what the culler hid
    c.clear();
    expect(near.visible).toBe(true);
    expect(c.hidden).toBe(0);
  });

  it('does not flicker at the edge (hysteresis)', () => {
    const o = new THREE.Object3D();
    o.updateMatrixWorld();
    const c = new FarCuller();
    c.set([{ obj: o, r: 1, minDist: 0 }]);
    const theta = 0.01; // limit 100 m
    c.update(new THREE.Vector3(101, 0, 0), theta, 1, 1);
    expect(o.visible).toBe(false);
    c.update(new THREE.Vector3(97, 0, 0), theta, 1, 1);
    expect(o.visible).toBe(false);
    c.update(new THREE.Vector3(90, 0, 0), theta, 1, 1);
    expect(o.visible).toBe(true);
  });
});

describe('far stand-ins', () => {
  it('merges a vehicle into one coloured geometry, LODs at their coarsest, glass dark and opaque', () => {
    const def = getFurniture('car-compact')!;
    const car = def.build({ colors: {} } as never);
    let meshes = 0;
    car.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
    });
    expect(meshes).toBeGreaterThan(5);
    const g = buildFarProxy(car)!;
    expect(g).toBeTruthy();
    expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position']);
    expect(g.index!.count / 3).toBeLessThanOrEqual(12_000);
    // as big as the car (the footprint of the catalog item, within a margin)
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(def.size.w * 0.7);
    expect(size.z).toBeGreaterThan(def.size.d * 0.7);
    expect(size.x).toBeLessThan(def.size.w * 1.4);
    // too heavy for the budget: the smallest parts go first, and nothing at all is not a stand-in
    const light = buildFarProxy(car, 200);
    if (light) expect(light.index!.count / 3).toBeLessThanOrEqual(200);
    expect(buildFarProxy(new THREE.Group())).toBeNull();
  });

  it('shows the stand-in between the near and the far distance, the object itself near', () => {
    const holder = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 4.5), new THREE.MeshStandardMaterial({ color: '#c0392b' }));
    holder.add(body);
    holder.updateMatrixWorld(true);
    const c = new FarCuller();
    c.material = farProxyMaterial;
    const made: THREE.Mesh[] = [];
    c.onCreate = (m) => made.push(m);
    c.set([{ obj: holder, r: 2.5, minDist: 45, proxy: () => buildFarProxy(holder) }]);
    const theta = cullTheta({ quality: 'high', view: 1, height: 2, speed: 0 });
    const pLim = proxyLimit(2.5, theta, 1, 45);
    expect(pLim).toBeLessThanOrEqual(PROXY_MAX);
    expect(pLim).toBeGreaterThan(45);
    const eye = new THREE.Vector3(pLim * 1.2, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(made.length).toBe(1);
    expect(made[0].parent).toBe(holder);
    expect(made[0].visible).toBe(true);
    expect(body.visible).toBe(false);
    expect(c.standIns).toBe(1);
    // near again: the body comes back, the stand-in hides (and is kept for next time)
    eye.set(10, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(body.visible).toBe(true);
    expect(made[0].visible).toBe(false);
    // far beyond: hidden altogether
    eye.set(5000, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(holder.visible).toBe(false);
    expect(c.hidden).toBe(1);
    // leaving the list restores the object as it was
    c.set([]);
    expect(holder.visible).toBe(true);
    expect(body.visible).toBe(true);
    expect(made.length).toBe(1);
  });

  it('keeps a model that arrives behind the stand-in hidden, and makes a new stand-in for a rebuilt object', () => {
    const holder = new THREE.Group();
    holder.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 4.5), new THREE.MeshStandardMaterial({ color: '#2e86c1' })));
    holder.updateMatrixWorld(true);
    const c = new FarCuller();
    c.material = farProxyMaterial;
    const made: THREE.Mesh[] = [];
    c.onCreate = (m) => made.push(m);
    c.set([{ obj: holder, r: 2.5, minDist: 45, proxy: () => buildFarProxy(holder) }]);
    const theta = cullTheta({ quality: 'high', view: 1, height: 2, speed: 0 });
    const eye = new THREE.Vector3(proxyLimit(2.5, theta, 1, 45) * 1.2, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(made.length).toBe(1);
    // the real model swapped in while the stand-in shows: not drawn on top of it
    const model = new THREE.Mesh(new THREE.BoxGeometry(2, 1.4, 4.4), new THREE.MeshStandardMaterial());
    holder.add(model);
    c.update(eye, theta, 1, 1);
    expect(model.visible).toBe(false);
    expect(made[0].visible).toBe(true);
    // near: it is shown
    c.update(new THREE.Vector3(10, 0, 0), theta, 1, 1);
    expect(model.visible).toBe(true);
    // the object rebuilt (its children replaced): a new stand-in from the new meshes
    holder.clear();
    const rebuilt = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 4.5), new THREE.MeshStandardMaterial());
    holder.add(rebuilt);
    holder.updateMatrixWorld(true);
    c.update(eye, theta, 1, 1);
    c.update(eye, theta, 1, 1);
    expect(made.length).toBe(2);
    expect(made[1].parent).toBe(holder);
    expect(made[1].visible).toBe(true);
    expect(rebuilt.visible).toBe(false);
  });
});
