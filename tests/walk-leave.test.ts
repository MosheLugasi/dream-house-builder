import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newProject, useStore } from '../src/store/store';
import { Engine } from '../src/render3d/Engine';

interface Inner {
  mode: string;
  resume: { at: { x: number; y: number }; y: number; yaw: number } | null;
  applyMode: () => void;
  stop: () => void;
}

/** an engine without a graphics card: only what leaving walk mode touches */
function engine(vehicle: object | null = null): Inner {
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const e = Object.create(Engine.prototype) as Inner;
  return Object.assign(e, {
    mode: 'walk',
    running: true,
    resume: null,
    walk: { currentVehicle: vehicle, pos: { x: 12, y: -7 }, y: 2.7, forward: () => ({ x: -Math.sin(0.6), y: -Math.cos(0.6) }) },
    applyMode: vi.fn(),
  });
}

describe('a 2D editor opened over a walk', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ends the walk at once (its game, keys and sounds do not go on behind the map) and keeps the place', () => {
    newProject('empty');
    useStore.getState().setMode('walk');
    const e = engine();
    e.stop();
    // (the view was only hidden: still a walk)
    expect([e.mode, e.resume]).toEqual(['walk', null]);
    useStore.getState().setMode('site');
    const left = engine();
    left.stop();
    expect(left.mode).toBe('site');
    expect(left.applyMode).toHaveBeenCalledTimes(1);
    expect(left.resume).toMatchObject({ at: { x: 12, y: -7 }, y: 2.7 });
    expect(left.resume!.yaw).toBeCloseTo(0.6, 6);
    // the next stop (the view is torn down) has nothing left to end
    left.stop();
    expect(left.applyMode).toHaveBeenCalledTimes(1);
  });

  it('goes on beside the road where the car was, but not out on the lake or up in the air', () => {
    newProject('empty');
    useStore.getState().setMode('plan');
    const holder = new THREE.Object3D();
    holder.position.set(40, 0, 15);
    const car = engine({ holder, def: { vehicle: {} } });
    car.stop();
    expect(car.resume!.at).toEqual({ x: 40, y: 15 });
    for (const vehicle of [{ boat: {} }, { aircraft: {} }]) {
      const e = engine({ holder, def: { vehicle } });
      e.stop();
      expect(e.resume).toBeNull();
      expect(e.applyMode).toHaveBeenCalledTimes(1);
    }
  });
});
