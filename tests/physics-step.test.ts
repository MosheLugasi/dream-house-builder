import { describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { stepWorld } from '../src/physics/stepWorld';

/** a ground, a ball dropped on it and a box knocked by it, stepped `n` times by `step` */
function run(step: (w: RAPIER.World, q: RAPIER.EventQueue) => void, n: number) {
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const q = new RAPIER.EventQueue(true);
  w.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.1, 20));
  for (let i = 0; i < 200; i++) w.createCollider(RAPIER.ColliderDesc.cuboid(0.4, 0.4, 0.4).setTranslation(30 + (i % 20) * 2, 0.4, Math.floor(i / 20) * 2));
  const ball = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0).setLinvel(1, 0, 0));
  const bc = w.createCollider(RAPIER.ColliderDesc.ball(0.3).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), ball);
  const box = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(1.5, 0.5, 0));
  w.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3), box);
  let events = 0;
  for (let i = 0; i < n; i++) {
    step(w, q);
    q.drainCollisionEvents(() => events++);
  }
  return { w, ball, bc, box, events };
}

describe('stepping the physics world', () => {
  it('moves bodies exactly like World.step, with the same contact events', async () => {
    await RAPIER.init();
    const a = run((w, q) => w.step(q), 120);
    const b = run((w, q) => stepWorld(w, q), 120);
    const pa = a.ball.translation();
    const pb = b.ball.translation();
    expect(pb.x).toBe(pa.x);
    expect(pb.y).toBe(pa.y);
    expect(pb.z).toBe(pa.z);
    expect(b.box.translation().x).toBe(a.box.translation().x);
    expect(b.events).toBe(a.events);
    expect(b.events).toBeGreaterThan(0);
  });

  it('keeps colliders and bodies made and removed through the API reachable by handle', async () => {
    await RAPIER.init();
    const { w, ball, bc } = run((w, q) => stepWorld(w, q), 10);
    expect(w.getCollider(bc.handle)).toBe(bc);
    const extra = w.createCollider(RAPIER.ColliderDesc.ball(0.2).setTranslation(5, 1, 5));
    stepWorld(w);
    expect(w.getCollider(extra.handle)).toBe(extra);
    w.removeCollider(extra, false);
    w.removeRigidBody(ball);
    stepWorld(w);
    expect(w.getCollider(extra.handle)).toBeFalsy();
    expect(w.getCollider(bc.handle)).toBeFalsy();
    expect(w.getRigidBody(ball.handle)).toBeFalsy();
    // a full pass afterwards changes nothing
    stepWorld(w, undefined, undefined, true);
    expect(w.colliders.len()).toBe(202);
  });
});
