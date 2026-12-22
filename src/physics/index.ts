import type { PhysicsWorld } from './world';

/**
 * Walk-mode rigid-body physics. Rapier (its script and its WebAssembly, see `wasm.ts`) is loaded only when
 * walk mode starts – the editor and the Node tests never load it. Everything else in this folder is
 * pure and safe to import anywhere.
 */
let mod: Promise<typeof import('./world')> | null = null;

const load = (): Promise<typeof import('./world')> =>
  (mod ??= import('./world').catch((err) => {
    // (the line broke: ask again next time)
    mod = null;
    throw err;
  }));

export function loadPhysics(): Promise<PhysicsWorld> {
  return load().then((m) => m.createPhysics());
}

/** Download Rapier's code ahead (the browser compiles it in the background), e.g. in idle time before walk mode starts. */
export function preloadPhysics(): Promise<unknown> {
  return load().then((m) => m.startRapier());
}

/** An error that comes out of the engine's WebAssembly: this world cannot be used any more, a new one can. */
export const physicsFailure = (e: unknown): boolean =>
  (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) || /recursive use of an object|null pointer passed to rust/.test(String(e));

export type { PhysicsWorld } from './world';
export type { ImpactEvent, VehicleState, WalkItem, WalkPhysics, WalkerBody } from './types';
