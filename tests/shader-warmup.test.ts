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
});
