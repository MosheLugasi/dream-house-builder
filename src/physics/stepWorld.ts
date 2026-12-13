import type RAPIER from '@dimforge/rapier3d-compat';

/**
 * One Rapier step without the JS wrapper's bookkeeping pass.
 *
 * `World.step()` of rapier3d-compat 0.21 ends with `mapNewSoftBodies()`, which walks every collider and
 * every body of the world (one WebAssembly → JS callback per collider) to find objects the engine made by
 * itself (soft bodies and their colliders). This world makes all of its bodies and colliders through
 * `createRigidBody` / `createCollider` and removes them through `removeRigidBody` / `removeCollider`,
 * which keep the wrapper's maps in step themselves, so the pass finds nothing – but with the city's
 * ~10 000 fixed colliders it cost more than the solver (≈1 ms per sub-step on a fast laptop, two to
 * four sub-steps per frame while driving). The pipeline is stepped directly instead; `remap` runs the
 * pass when asked (nothing here needs it, kept for safety after bulk changes).
 */
export function stepWorld(world: RAPIER.World, events?: RAPIER.EventQueue, hooks?: RAPIER.PhysicsHooks, remap = false): void {
  const w = world;
  w.physicsPipeline.step(w.gravity, w.integrationParameters, w.islands, w.broadPhase, w.narrowPhase, w.bodies, w.colliders, w.softBodies, w.impulseJoints, w.multibodyJoints, w.ccdSolver, events, hooks);
  if (remap) w.mapNewSoftBodies();
}
