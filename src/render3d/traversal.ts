import type { WalkBox, WalkWorld } from './WalkController';
import type { Vec2 } from '../model/types';

export function vaultPlan(
  world: WalkWorld,
  start: Vec2,
  floor: number,
  facing: number,
  clear: (p: Vec2, y: number, skip: WalkBox) => boolean,
) {
  const fx = Math.sin(facing),
    fy = Math.cos(facing);
  for (const b of world.boxes) {
    if (!b.climbable || b.y1 - floor < 0.24 || b.y1 - floor > 1.86 || Math.abs(b.y0 - floor) > 0.28) continue;
    const c = Math.cos(b.rotation),
      s = Math.sin(b.rotation),
      long = b.hw >= b.hd;
    const ax = long ? c : -s,
      ay = long ? s : c;
    const dx = start.x - b.x,
      dy = start.y - b.y;
    const depth = Math.min(b.hw, b.hd),
      side = -ay * dx + ax * dy;
    const dot = (-ay * fx + ax * fy) * -Math.sign(side);
    if (dot < 0.72 || depth > 0.34 || Math.abs(side) > depth + 0.88 || Math.abs(ax * dx + ay * dy) > Math.max(b.hw, b.hd) + 0.04) continue;
    const reach = (Math.abs(side) + depth + 0.55) / dot;
    const end = { x: start.x + fx * reach, y: start.y + fy * reach };
    const landing = world.groundAt(end.x, end.y);
    if (Math.abs(landing - floor) > 0.35 || Math.max(Math.abs(end.x), Math.abs(end.y)) > (world.half ?? Infinity) - 0.4) continue;
    const height = b.y1 - floor,
      climb = height > 1;
    const duration = climb ? 1.34 : 0.78;
    const smooth = (x: number) => {
      x = Math.min(1, Math.max(0, x));
      return x * x * (3 - 2 * x);
    };
    const sample = (t: number) => {
      const f = smooth((t - 0.17) / 0.66);
      const lift = (height + 0.15) * (t < 0.5 ? smooth((t - 0.06) / 0.43) : smooth((1 - t) / 0.43));
      return {
        x: start.x + fx * reach * f,
        y: start.y + fy * reach * f,
        floor: floor + (landing - floor) * f,
        lift,
        action: {
          kind: 'cross' as const, t, climb,
          railY: height - lift - (landing - floor) * f,
          railZ: Math.abs(side) / dot - reach * f,
          slope: -(-ay * fy - ax * fx) / (-ay * fx + ax * fy),
        },
        facing,
        pose: 'stand' as const,
      };
    };
    for (let i = 1; i <= 14; i++) {
      const p = sample(i / 14);
      if (!clear(p, p.floor + p.lift, b)) return null;
    }
    return { sample, climb, duration, end, landing, box: b };
  }
  return null;
}
