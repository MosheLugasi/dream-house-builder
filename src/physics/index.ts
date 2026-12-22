import type { PhysicsWorld } from './world';

/**
 * Walk-mode rigid-body physics. Rapier (WebAssembly, embedded in the JS chunk) is loaded only when
 * walk mode starts – the editor and the Node tests never load it. Everything else in this folder is
 * pure and safe to import anywhere.
 */
let mod: Promise<typeof import('./world')> | null = null;

export function loadPhysics(): Promise<PhysicsWorld> {
  mod ??= import('./world');
  return mod.then((m) => m.createPhysics());
}

/** Download (and parse) Rapier's code ahead, e.g. in idle time before walk mode starts. */
export function preloadPhysics(): Promise<unknown> {
  mod ??= import('./world');
  return mod;
}

/** An error that comes out of the engine's WebAssembly: this world cannot be used any more, a new one can. */
export const physicsFailure = (e: unknown): boolean =>
  (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) || /recursive use of an object|null pointer passed to rust/.test(String(e));

export type { PhysicsWorld } from './world';
export type { ImpactEvent, VehicleState, WalkItem, WalkPhysics, WalkerBody } from './types';
