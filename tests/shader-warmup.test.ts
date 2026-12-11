import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ShaderWarmup } from '../src/render3d/render/ShaderWarmup';

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    extensions: { get: () => null },
    info: { programs: [] },
    compile: () => undefined,
    getRenderTarget: () => null,
    setRenderTarget: () => undefined,
  } as unknown as THREE.WebGLRenderer;
}

describe('shader warm-up', () => {
  it('drops programs that three released before their first use (no WebGL calls on deleted programs)', () => {
    const warm = new ShaderWarmup(fakeRenderer());
    const live = { id: 1, program: {} as WebGLProgram, isReady: () => true, getUniforms: vi.fn() };
    const released = { id: 2, program: undefined, isReady: vi.fn(() => true), getUniforms: vi.fn() };
    (warm as unknown as { pending: unknown[] }).pending.push(released, live);
    warm.pump(new THREE.Scene(), new THREE.PerspectiveCamera(), null, 50);
    expect(released.getUniforms).not.toHaveBeenCalled();
    expect(released.isReady).not.toHaveBeenCalled();
    expect(live.getUniforms).toHaveBeenCalledTimes(1);
    expect(warm.busy).toBe(false);
  });

  it('shows each group of new objects as soon as its own shaders are ready', () => {
    // a renderer with parallel compilation: one program per material, ready when the test says so
    const programs: { id: number; program: object; isReady: () => boolean; getUniforms: () => void }[] = [];
    const ready = new Set<number>();
    const made = new Map<THREE.Material, number>();
    const props = new Map<THREE.Material, { currentProgram?: unknown }>();
    const r = {
      extensions: { get: () => ({}) },
      info: { programs },
      properties: { get: (m: THREE.Material) => props.get(m) ?? {} },
      compile: (proxy: THREE.Object3D) => {
        proxy.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material;
          if (made.has(m)) return;
          const id = programs.length + 1;
          made.set(m, id);
          programs.push({ id, program: {}, isReady: () => ready.has(id), getUniforms: () => undefined });
          props.set(m, { currentProgram: programs[programs.length - 1] });
        });
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    scene.add(a);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(false);
    scene.add(b);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    // a's program is ready, b's is not: a is shown, b keeps waiting (also when b's program is older)
    ready.add(made.get(a.material)!);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(true);
    expect(b.layers.isEnabled(0)).toBe(false);
    expect(warm.busy).toBe(true);
    ready.add(made.get(b.material)!);
    warm.pump(scene, cam, null, 50);
    expect(b.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('gathers the objects found between two frames into one compile pass', () => {
    const warm = new ShaderWarmup(fakeRenderer());
    const scene = new THREE.Scene();
    for (let i = 0; i < 30; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      scene.add(m);
      warm.hold(m);
    }
    expect((warm as unknown as { jobs: unknown[] }).jobs.length).toBe(1);
    warm.pump(scene, new THREE.PerspectiveCamera(), null, 50);
    expect(warm.busy).toBe(false);
    expect(scene.children.every((o) => o.layers.isEnabled(0))).toBe(true);
  });

  it('shows the objects of one group one by one as their own programs finish', () => {
    const programs: { id: number; program: object; isReady: () => boolean; getUniforms: () => void }[] = [];
    const ready = new Set<number>();
    const props = new Map<THREE.Material, { currentProgram?: unknown }>();
    const r = {
      extensions: { get: () => ({}) },
      info: { programs },
      properties: { get: (m: THREE.Material) => props.get(m) ?? {} },
      compile: (proxy: THREE.Object3D) => {
        proxy.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material;
          if (props.has(m)) return;
          const id = programs.length + 1;
          programs.push({ id, program: {}, isReady: () => ready.has(id), getUniforms: () => undefined });
          props.set(m, { currentProgram: programs[programs.length - 1] });
        });
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    scene.add(a, b);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0) || b.layers.isEnabled(0)).toBe(false);
    ready.add(2);
    warm.pump(scene, cam, null, 50);
    expect(b.layers.isEnabled(0)).toBe(true);
    expect(a.layers.isEnabled(0)).toBe(false);
    ready.add(1);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('low-priority work (prepare) never keeps a new object hidden', () => {
    const programs: unknown[] = [];
    let id = 0;
    const r = {
      extensions: { get: () => null },
      info: { programs },
      compile: () => void programs.push({ id: ++id, program: {}, isReady: () => true, getUniforms: () => undefined }),
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const mat = () => new THREE.MeshBasicMaterial();
    // a long list of objects to compile ahead of time (e.g. every catalog vehicle)
    warm.prepare(Array.from({ length: 400 }, () => new THREE.Mesh(new THREE.BoxGeometry(), mat())));
    // then something appears in the scene (a summoned vehicle): it waits on the hidden layer
    const scene = new THREE.Scene();
    const car = new THREE.Mesh(new THREE.BoxGeometry(), mat());
    scene.add(car);
    expect(warm.scan(scene)).toBe(1);
    expect(car.layers.mask >>> 0).toBe((1 << 31) >>> 0);
    expect(warm.busy).toBe(true);
    // its own shader is ready after one pump: shown at once, not after the 400 prepared objects
    warm.pump(scene, new THREE.PerspectiveCamera(), null, 5);
    expect(warm.busy).toBe(false);
    expect(car.layers.mask).toBe(1);
    // the prepared work goes on later, a little per frame
    for (let i = 0; i < 2000 && (warm as unknown as { idle: unknown[] }).idle.length; i++) warm.pump(scene, new THREE.PerspectiveCamera(), null, 5);
    expect((warm as unknown as { idle: unknown[] }).idle.length).toBe(0);
  });

  it('prepares what appears near the camera first, and drops a hold pass once the hold is over', () => {
    // a renderer that records which objects each compile pass saw
    const seen: THREE.Object3D[][] = [];
    const r = {
      extensions: { get: () => null },
      info: { programs: [] },
      compile: (proxy: THREE.Object3D) => {
        const list: THREE.Object3D[] = [];
        proxy.traverse((o) => list.push(o));
        seen.push(list);
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const cam = new THREE.PerspectiveCamera();
    warm.focus = cam.position;
    const scene = new THREE.Scene();
    const mesh = (x: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      m.position.set(x, 0, 0);
      scene.add(m);
      m.updateMatrixWorld();
      return m;
    };
    // a big change: 100 objects prepared behind the last image
    for (let i = 0; i < 100; i++) mesh(200 + i);
    warm.scan(scene, { all: true, hold: 5000 });
    // then a far and a near object appear
    const far = mesh(500);
    const near = mesh(3);
    warm.scanSlice(scene);
    // the near one is first in line, before the hold pass and the far one
    const jobs = (warm as unknown as { jobs: { group: { objects: THREE.Object3D[] } }[] }).jobs;
    expect(jobs[0].group.objects).toEqual([near]);
    expect(jobs.at(-1)!.group.objects).toEqual([far]);
    // the hold is over (the last image is no longer kept): the rest of its pass is dropped
    (warm as unknown as { holdUntil: number }).holdUntil = performance.now() - 1;
    warm.pump(scene, cam, null, 50);
    expect(seen).toEqual([[near], [far]]);
    expect(near.layers.isEnabled(0)).toBe(true);
    expect(far.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });
});
