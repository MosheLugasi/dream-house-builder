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
});
