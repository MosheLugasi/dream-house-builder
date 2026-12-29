import type * as THREE from 'three';
import { MATERIALS } from './materials';

/**
 * A ball that is kicked about (pure): gravity, air drag, a bounce that depends on the ball and on what it lands
 * on, friction that turns sliding into rolling (hollow sphere), rolling resistance, floating.
 * Reference values: FIFA / FIBA / ITF rebound tests (a football dropped from 2 m comes back to 1.25–1.55 m, a
 * basketball from 1.8 m to 1.2–1.4 m, a tennis ball from 2.54 m to 1.35–1.47 m) and rolling lengths on grass.
 */

export interface BallSpec {
  /** kg */
  mass: number;
  /** coefficient of restitution on a hard floor */
  bounce: number;
  /** moment of inertia / (m r²): 2/3 hollow, 2/5 solid */
  inertia: number;
}

export const BALLS: Readonly<Record<string, BallSpec>> = {
  'ball-soccer': { mass: 0.43, bounce: 0.84, inertia: 2 / 3 },
  'ball-basketball': { mass: 0.62, bounce: 0.86, inertia: 2 / 3 },
  'ball-beach': { mass: 0.12, bounce: 0.66, inertia: 2 / 3 },
  'ball-volleyball': { mass: 0.27, bounce: 0.78, inertia: 2 / 3 },
  'ball-tennis': { mass: 0.058, bounce: 0.74, inertia: 0.55 },
  'ball-medicine': { mass: 4, bounce: 0.15, inertia: 0.4 },
  'ball-bowling': { mass: 6, bounce: 0.25, inertia: 0.4 },
};
const DEFAULT: BallSpec = BALLS['ball-soccer'];
export const ballSpec = (id: string): BallSpec => BALLS[id] ?? DEFAULT;

/** how much of the bounce the ground leaves, compared with a hard floor */
const LIVELY: Partial<Record<keyof typeof MATERIALS, number>> = { grass: 0.76, sand: 0.3, dirt: 0.8, carpet: 0.88, soft: 0.6, fabric: 0.7, water: 0.12 };

export interface BallGround {
  /** height under the ball */
  h: number;
  material: keyof typeof MATERIALS;
  /** rise per metre along x / z (hills) */
  sx?: number;
  sz?: number;
}

export interface Ball {
  p: THREE.Vector3;
  v: THREE.Vector3;
  r: number;
  spec: BallSpec;
  /** speed of its surface at the ground from its spin, as a velocity (rolling: equal to v), m/s */
  roll: { x: number; z: number };
}

const G = 9.81;
/** ½ ρ Cd π: smooth balls at play speeds (Cd ≈ 0.42) */
const DRAG = 0.5 * 1.2 * 0.42 * Math.PI;
/** rolling resistance on dry asphalt as a share of the weight (other ground: `rolling` in materials.ts) */
const ROLL = 0.018;

/** One step. Returns the speed it hit the ground with (0: it did not bounce). `wind`: m/s, blowing towards. */
export function stepBall(b: Ball, dt: number, g: BallGround, wind?: { x: number; z: number }): number {
  const { v, p, r } = b;
  const ax = v.x - (wind?.x ?? 0);
  const az = v.z - (wind?.z ?? 0);
  const k = Math.min(1 / Math.max(dt, 1e-4), ((DRAG * r * r) / b.spec.mass) * Math.hypot(ax, v.y, az));
  const floor = g.h + r;
  const down = p.y <= floor + 1e-4 && v.y <= 0;
  // (lying on the ground the wind hardly gets at it)
  const air = down ? 0.35 : 1;
  v.x -= k * ax * dt * air;
  v.z -= k * az * dt * air;
  v.y -= (G + k * v.y) * dt;
  p.x += v.x * dt;
  p.y += v.y * dt;
  p.z += v.z * dt;
  if (p.y > floor) return 0;
  p.y = floor;
  const m = MATERIALS[g.material];
  const hit = Math.max(0, -v.y);
  // the bounce: livelier at low speed; nothing left under ~0.35 m/s
  const e = b.spec.bounce * (LIVELY[g.material] ?? 1) * (1 - Math.min(0.15, hit * 0.006));
  const up = hit * e;
  v.y = up > 0.35 ? up : 0;
  // friction works on the difference between its speed and its spin until it rolls
  const slipX = v.x - b.roll.x;
  const slipZ = v.z - b.roll.z;
  const slip = Math.hypot(slipX, slipZ);
  if (slip > 1e-4) {
    const i = b.spec.inertia;
    const grip = Math.min(1, m.friction) * 0.75 * (hit + v.y);
    const toRoll = (slip * i) / (1 + i);
    const j = Math.min(grip, toRoll) / slip;
    v.x -= slipX * j;
    v.z -= slipZ * j;
    b.roll.x += (slipX * j) / i;
    b.roll.z += (slipZ * j) / i;
  }
  if (!v.y) {
    // rolling: downhill it gains, the ground's softness takes
    const sx = g.sx ?? 0;
    const sz = g.sz ?? 0;
    const share = 1 / (1 + b.spec.inertia);
    v.x -= G * sx * share * dt;
    v.z -= G * sz * share * dt;
    const sp = Math.hypot(v.x, v.z);
    const slow = ROLL * m.rolling * G * dt;
    const keep = sp > slow + 0.02 ? 1 - slow / sp : 0;
    v.x *= keep;
    v.z *= keep;
    if (slip < 0.05 || !keep) {
      b.roll.x = v.x;
      b.roll.z = v.z;
    }
  }
  return hit > 0.6 ? hit : 0;
}

/** It meets something solid: `n` points out of it, `vx / vz` is how that moves (a car), `e` how lively it is. */
export function bounceOff(b: Ball, nx: number, nz: number, vx = 0, vz = 0, e = b.spec.bounce * 0.85): number {
  const vn = (b.v.x - vx) * nx + (b.v.z - vz) * nz;
  if (vn >= 0) return 0;
  b.v.x -= (1 + e) * vn * nx;
  b.v.z -= (1 + e) * vn * nz;
  return -vn;
}
