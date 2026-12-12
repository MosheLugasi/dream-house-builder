import type { PhysicsProfile } from './profile';

// Initial conditions only. Rapier handles the subsequent fall and contacts.
// Approximate the post as a uniform rod pivoting at its foot (I = mL²/3).
export function releaseMotion(
  p: Pick<PhysicsProfile, 'mass' | 'cy' | 'hy' | 'breakImpulse' | 'material'>,
  impulse: number,
  speed: number,
  contactHeight: number,
) {
  const height = Math.max(0.25, p.cy + p.hy);
  const lever = Math.min(height, Math.max(0.12, contactHeight));
  const excess = Math.max(0, impulse - p.breakImpulse);
  // Most of the collision is absorbed by the anchor and vehicle deformation.
  const kick = Math.min(Math.max(0, speed) * 0.55, (p.breakImpulse * 0.018 + excess * 0.04) / Math.max(1, p.mass));
  const spin = Math.min(2.8, 5 / height + 0.75, 0.68 + (3 * kick * lever) / (height * height));
  const slide = kick * (p.material === 'wood' ? 0.63 : 0.22);
  return { spin, forward: Math.min(7, spin * p.cy + slide), up: Math.min(0.85, slide * 0.25) };
}
