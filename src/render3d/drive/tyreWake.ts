import type { GroundKind } from '../../physics/vehicleParams';

/** Events per second for one loaded wheel, integrated by DriveSystem. */
export function tyreRate(ground: GroundKind, speed: number, wet: number, slip: number) {
  const v = Math.abs(speed);
  if (ground === 'water' || wet > 0.28) {
    const film = ground === 'water' ? 1 : wet;
    return Math.min(15, Math.max(0, v - 2) * 1.25 * film);
  }
  const loose = ground === 'sand' || ground === 'dirt';
  const rolling = loose ? Math.max(0, v - 4) * (ground === 'sand' ? 0.72 : 0.46) : 0;
  return Math.min(14, rolling + (slip > 0.45 ? 14 * slip : 0)) * (1 - wet * 2);
}

export function markStrength(slip: number, wet: number, ground: GroundKind) {
  if (ground === 'water') return 0;
  const soft = ground === 'grass' || ground === 'sand' || ground === 'dirt';
  const strength = Math.min(1, Math.max(0, (slip - 0.1) * 1.8));
  return strength * (soft ? 1 + 0.18 * wet : 1 - 0.78 * wet);
}
