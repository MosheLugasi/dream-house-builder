import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { LightManager } from '../src/render3d/LightManager';
import type { ShadowVolume } from '../src/render3d/StaticBatches';
import { formatReport, PerfMonitor, quantile, systemsLine, type PerfSnapshot } from '../src/render3d/render/perfMonitor';
import { cullTheta, CULL_THETA, FarCuller, farLimit, proxyLimit, PROXY_MAX } from '../src/render3d/render/farCull';
import { buildFarProxy, farProxyMaterial } from '../src/render3d/render/farProxy';
import { getFurniture } from '../src/catalog';
import { drawRatio, shadowEvery, shadowLead, sunShadowBias, viewWide, walkShadowRange } from '../src/render3d/render/viewRange';
import { QUALITY_STEPS } from '../src/render3d/render/AdaptiveQuality';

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
    // a big ride: in full as far as the preset allows on a good computer, much less far on a weak one's steps
    expect(proxyLimit(20, theta, 1, 45)).toBe(PROXY_MAX);
    expect(proxyLimit(20, theta, 0.9, 45)).toBeGreaterThan(180);
    expect(proxyLimit(20, cullTheta({ quality: 'low', view: 0.75, height: 0, speed: 0 }), 0.75, 45)).toBeLessThan(140);
    expect(proxyLimit(20, theta, 0.4, 45)).toBe(60);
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

  it('keeps showing the object while its new stand-in waits for its shader', () => {
    const holder = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 4.5), new THREE.MeshStandardMaterial({ color: '#16a085' }));
    holder.add(body);
    holder.updateMatrixWorld(true);
    const c = new FarCuller();
    c.material = farProxyMaterial;
    const made: THREE.Mesh[] = [];
    // (the engine's warm-up holds a new object on layer 31 until its program is ready)
    c.onCreate = (m) => {
      made.push(m);
      m.layers.set(31);
    };
    c.set([{ obj: holder, r: 2.5, minDist: 45, proxy: () => buildFarProxy(holder) }]);
    const theta = cullTheta({ quality: 'high', view: 1, height: 2, speed: 0 });
    const eye = new THREE.Vector3(proxyLimit(2.5, theta, 1, 45) * 1.2, 0, 0);
    c.update(eye, theta, 1, 1);
    expect(made.length).toBe(1);
    expect(body.visible).toBe(true);
    expect(c.standIns).toBe(0);
    c.update(eye, theta, 1, 1);
    expect(body.visible).toBe(true);
    // ready: the stand-in takes over
    made[0].layers.set(0);
    c.update(eye, theta, 1, 1);
    expect(body.visible).toBe(false);
    expect(made[0].visible).toBe(true);
    expect(c.standIns).toBe(1);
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

describe('point light pool', () => {
  it('uses fewer point lights on a smaller pool and gives the nearest lamps the lights', () => {
    const lm = new LightManager();
    const lights = () => lm.group.children.filter((o) => (o as THREE.PointLight).isPointLight) as THREE.PointLight[];
    expect(lights().filter((l) => l.visible)).toHaveLength(8);
    lm.setSources(Array.from({ length: 10 }, (_, i) => ({ id: 'l' + i, pos: new THREE.Vector3(i * 3, 2, 0), color: '#ffffff', intensity: 40, distance: 8, glow: false })));
    lm.setPoolSize(4);
    expect(lm.poolSize).toBe(4);
    expect(lights().filter((l) => l.visible)).toHaveLength(4);
    for (let i = 0; i < 40; i++) lm.update(0.1, new THREE.Vector3(0, 0, 0), 1);
    const lit = lights().filter((l) => l.intensity > 1e-3);
    expect(lit.length).toBeLessThanOrEqual(4);
    expect(lit.length).toBeGreaterThan(0);
    // the lights sit at the nearest lamps
    for (const l of lit) expect(l.position.x).toBeLessThan(12);
    // shadow-casting slots never exceed the pool
    lm.setShadowCasters(6);
    expect(lights().filter((l) => l.castShadow)).toHaveLength(4);
    // what their shadow maps see (static batches cull the casters by it): one sphere per casting lamp
    const reach: ShadowVolume[] = [];
    lm.setShadowCasters(2);
    for (let i = 0; i < 4; i++) lm.update(0.1, new THREE.Vector3(0, 0, 0), 1);
    lm.shadowReach(reach);
    expect(reach).toHaveLength(2);
    for (const v of reach) expect('sphere' in v && v.sphere.radius).toBe(8);
    lm.setPoolSize(8);
    expect(lights().filter((l) => l.visible)).toHaveLength(8);
  });

  it('a lit lamp that is moved or painted takes its light and its glow along', () => {
    const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    const lm = new LightManager();
    const at = (x: number, color: string) => lm.setSources([{ id: 'lamp', pos: new THREE.Vector3(x, 2, 0), color, intensity: 40, distance: 8 }]);
    const run = () => {
      for (let i = 0; i < 20; i++) lm.update(0.1, new THREE.Vector3(0, 0, 0), 1);
      const lit = lm.group.children.filter((o) => (o as THREE.PointLight).isPointLight && (o as THREE.PointLight).intensity > 1e-3) as THREE.PointLight[];
      const glows = lm.group.children.filter((o) => (o as THREE.Sprite).isSprite);
      return { x: lit.map((l) => l.position.x), color: lit.map((l) => l.color.getHexString()), glow: glows.map((g) => g.position.x) };
    };
    at(0, '#ffffff');
    expect(run()).toEqual({ x: [0], color: ['ffffff'], glow: [0] });
    at(3, '#ff0000');
    expect(run()).toEqual({ x: [3], color: ['ff0000'], glow: [3] });
    lm.setSources([]);
    expect(run()).toEqual({ x: [], color: [], glow: [] });
    vi.unstubAllGlobals();
  });
});

describe('view range, shadow square and shadow rate', () => {
  it('is neutral at the full view budget, on the ground and slow', () => {
    expect(viewWide(1250, 1)).toBe(1250);
    expect(viewWide(620, 1)).toBe(620);
    expect(walkShadowRange(26, 1)).toBe(26);
    expect(shadowLead(1.4, 26)).toBe(0);
    expect(shadowLead(4, 26)).toBe(0);
    expect(shadowLead(NaN, 26)).toBe(0);
    // a preset the player chose redraws the shadow every frame, whatever the budget or the height
    expect(shadowEvery({ auto: false, stepEvery: 2, view: 0.4, height: 300 })).toBe(1);
    expect(shadowEvery({ auto: true, stepEvery: 1, view: 1, height: 1.6 })).toBe(1);
    expect(shadowEvery({ auto: true, stepEvery: 2, view: 0.9, height: 1.6 })).toBe(2);
  });

  it('pulls the haze, the shadow square and the shadow rate in on a lower budget, high up and fast', () => {
    expect(viewWide(1250, 0.4)).toBe(1025);
    expect(viewWide(1250, 0)).toBe(1025); // clamped at the lowest budget
    expect(viewWide(1250, 0.7)).toBeLessThan(1250);
    expect(walkShadowRange(26, 0.4)).toBeCloseTo(18.2, 6);
    expect(walkShadowRange(26, 2)).toBe(26);
    // ahead of a fast car, never more than half the square
    expect(shadowLead(14, 26)).toBeCloseTo(6, 6);
    expect(shadowLead(60, 26)).toBe(13);
    expect(shadowEvery({ auto: true, stepEvery: 1, view: 0.5, height: 1.6 })).toBe(2);
    expect(shadowEvery({ auto: true, stepEvery: 2, view: 0.5, height: 1.6 })).toBe(3);
    expect(shadowEvery({ auto: true, stepEvery: 1, view: 1, height: 120 })).toBe(2);
    expect(shadowEvery({ auto: true, stepEvery: 3, view: 0.4, height: 120 })).toBe(6);
  });

  it('the shadow bias follows the size of a texel: small around the walker, as before in the wide editor view', () => {
    const walk = sunShadowBias(26, 2048);
    expect(walk.depth).toBeLessThan(0.07);
    // (more than the texels a soft edge reaches into)
    expect(walk.depth + walk.normal).toBeGreaterThan(3 * (52 / 2048));
    expect(sunShadowBias(170, 4096).depth).toBeCloseTo(0.126, 3);
    expect(sunShadowBias(18, 1024).depth).toBeLessThan(0.08);
  });

  it('draws a phone\'s small picture denser when there is time to spare, and no other screen', () => {
    const phone = 412 * 859;
    // (the steps modest chips sit on, and every computer's screen: as before)
    expect(drawRatio(2.6, 1, 0.75, phone, false)).toBe(0.75);
    for (const css of [1920 * 1024, 1366 * 712, 1280 * 660, 1093 * 560]) expect(drawRatio(1.25, 1, 1, css, true)).toBe(1);
    expect(drawRatio(2.6, 1, 1, phone, true)).toBeGreaterThan(1.3);
    expect(drawRatio(1, 1, 1, phone, true)).toBe(1);
    // … and still fewer pixels than a desktop at that step
    for (const css of [phone, 915 * 356, 360 * 640]) expect(css * drawRatio(3, 1, 1, css, true) ** 2).toBeLessThan(1920 * 1024 * 0.5);
  });
});

describe('post-processing chain by step', () => {
  it('keeps the upper steps on the full chain and gives the integrated-GPU steps the light one', () => {
    for (const i of [0, 1, 2]) {
      const st = QUALITY_STEPS[i];
      expect(st.aa ?? 'smaa').toBe('smaa');
      expect(st.sanitize ?? true).toBe(true);
      expect(st.ao ?? true).toBe(true);
    }
    for (let i = 3; i < QUALITY_STEPS.length; i++) {
      const st = QUALITY_STEPS[i];
      if (st.preset === 'low') continue;
      expect(st.aa).toBe('fxaa');
      expect(st.sanitize).toBe(false);
    }
    // the start of a mid device (level 4) keeps ambient occlusion and bloom
    expect(QUALITY_STEPS[4].ao ?? true).toBe(true);
    expect(QUALITY_STEPS[4].bloom).toBe(true);
  });
});
