import { signalState, untilGreen } from './signals';

export interface Crossing {
  x: number;
  y: number;
  z: number;
  // Unit direction along the zebra and half its length.
  ux: number;
  uy: number;
  half: number;
  group?: number;
}

export function crossingOf(pts: number[], a: number, b: number, group?: number): Crossing {
  const dx = pts[b * 3] - pts[a * 3],
    dy = pts[b * 3 + 1] - pts[a * 3 + 1];
  const length = Math.hypot(dx, dy) || 0.01;
  return {
    x: pts[a * 3] + dx * 0.5,
    y: pts[a * 3 + 1] + dy * 0.5,
    z: (pts[a * 3 + 2] + pts[b * 3 + 2]) * 0.5,
    ux: dx / length,
    uy: dy / length,
    half: length * 0.5,
    group,
  };
}

// Enter during the conflicting arm's red phase. Once someone has stepped off the
// kerb, a turning driver or a new green phase must still yield until they clear.
export function walkPhase(c: Crossing, time: number, speed: number) {
  if (c.group === undefined) return true;
  return signalState(c.group, time) === 'red' && untilGreen(c.group, time) >= Math.min(14, (2 * c.half) / speed + 0.75);
}

// Distance along the vehicle path to the stripe, including a tolerance at the ends.
// A negative value means the car's centre has passed the crossing.
export function crossingDistance(c: Crossing, x: number, y: number, z: number, fx: number, fy: number, hw: number) {
  if (Math.abs(c.z - z) > 1.7) return Infinity;
  const dx = c.x - x,
    dy = c.y - y;
  const det = fx * c.uy - fy * c.ux;
  if (Math.abs(det) < 0.12) return Infinity;
  const across = (dx * fy - dy * fx) / det;
  if (Math.abs(across) > c.half + hw) return Infinity;
  return (dx * c.uy - dy * c.ux) / det;
}

export function threatens(c: Crossing, x: number, y: number, z: number, heading: number, speed: number, hw: number, hd: number) {
  const direction = speed < 0 ? -1 : 1;
  const fx = direction * Math.sin(heading),
    fy = direction * Math.cos(heading);
  const d = crossingDistance(c, x, y, z, fx, fy, hw);
  if (d === Infinity)
    return (
      Math.abs(c.z - z) < 1.7 &&
      Math.abs((x - c.x) * c.uy - (y - c.y) * c.ux) < hw + 0.6 &&
      Math.abs((x - c.x) * c.ux + (y - c.y) * c.uy) < c.half + hd
    );
  return d > -hd - 0.45 && d < hd + 0.55 + Math.abs(speed) * 3.2;
}

// Speed from available bumper clearance and the leader's braking distance.
// Enforce a time gap too, so a queue moving at a steady speed does not pulse.
export function followingLimit(gap: number, leader: number, wet: number) {
  const room = Math.max(0, gap - 1.7);
  const decel = 4.2 - 1.15 * wet;
  const time = 1.15 + 0.55 * wet;
  return Math.min(Math.sqrt(leader * leader + 2 * decel * room), room / time);
}

export function stopLimit(room: number, wet: number) {
  return Math.sqrt(2 * (4.2 - 1.15 * wet) * Math.max(0, room));
}
