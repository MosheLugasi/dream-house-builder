import type { BoatSpec } from '../catalog/types';

/**
 * Boats on the water (pure: no three.js, unit tested). A hull glides along its heading with a little
 * sideways slip, slows by water drag, turns harder the faster it goes (paddled boats also turn on the
 * spot), heels into turns and bobs on the waves. Motorboats lift their bow as they speed up; a sailing
 * boat's speed comes from the angle to the wind. The shore stops it: the water under the bow must be
 * deeper than the hull's draft.
 *
 * Coordinates as everywhere in walk mode: plan (x, z), heading `yaw` = holder.rotation.y, forward =
 * (sin yaw, cos yaw); turning right (D) makes yaw smaller.
 */

export interface BoatParams {
  /** top speed forward, m/s */
  top: number;
  /** m/s² at full power from standstill */
  accel: number;
  /** top speed backwards, m/s */
  reverse: number;
  /** turn rate on the spot (paddles, pedals), rad/s */
  spin: number;
  /** extra turn rate at top speed, rad/s */
  turn: number;
  /** water drag (1/s) when not driven */
  drag: number;
  draft: number;
  /** half length (the bow's distance from the centre), m */
  bow: number;
  propulsion: BoatSpec['propulsion'];
}

export interface BoatState {
  x: number;
  z: number;
  yaw: number;
  /** along the heading, m/s */
  speed: number;
  /** sideways slip (local +X), m/s */
  slip: number;
  yawRate: number;
  /** heel (rotation.z) and trim (rotation.x, bow up = negative), radians */
  roll: number;
  pitch: number;
  /** extra height of the hull (bobbing, rising onto the plane), m */
  heave: number;
  t: number;
}

export interface BoatInput {
  /** -1..1 (W / S) */
  gas: number;
  /** -1..1 (D = +1) */
  turn: number;
}

/** what the boat floats on: the water at a plan point (null = dry land) */
export type BoatWater = (x: number, z: number) => { level: number; depth: number } | null;

/** The boat model's parameters from the catalog item's real top speed / pace (`simplePerf`). */
export function boatParams(spec: BoatSpec, perf: { max: number; accel: number }, length: number): BoatParams {
  const paddled = spec.propulsion === 'paddle' || spec.propulsion === 'pedal';
  return {
    top: perf.max,
    accel: Math.max(0.3, perf.accel),
    reverse: perf.max * (spec.propulsion === 'sail' ? 0.15 : paddled ? 0.6 : 0.3),
    spin: paddled ? 0.9 : spec.propulsion === 'sail' ? 0.12 : 0.35,
    turn: paddled ? 0.35 : spec.propulsion === 'sail' ? 0.45 : 0.75,
    drag: paddled ? 0.35 : 0.5,
    draft: spec.draft,
    bow: length / 2,
    propulsion: spec.propulsion,
  };
}

export function newBoatState(x: number, z: number, yaw: number): BoatState {
  return { x, z, yaw, speed: 0, slip: 0, yawRate: 0, roll: 0, pitch: 0, heave: 0, t: 0 };
}

/** 0.3..1: how well a sail draws with the wind from `windYaw` (the direction it blows towards) */
export function sailFactor(yaw: number, windYaw: number): number {
  // straight into the wind: hardly at all; across it (a beam reach) or before it: well
  const a = Math.abs(Math.atan2(Math.sin(yaw - windYaw), Math.cos(yaw - windYaw)));
  return 0.3 + 0.7 * Math.min(1, Math.sin(Math.min(Math.PI / 2, (Math.PI - a) * 0.9 + 0.1)));
}

const ease = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * Math.min(1, rate * dt);

/**
 * One step. Returns 'shore' when the bow ran aground this step (the boat was stopped and pushed back a
 * little), else 'ok'.
 */
export function stepBoat(s: BoatState, p: BoatParams, inp: BoatInput, water: BoatWater, dt: number, windYaw = 0.6): 'ok' | 'shore' {
  s.t += dt;
  const gas = Math.max(-1, Math.min(1, inp.gas));
  const turn = Math.max(-1, Math.min(1, inp.turn));
  // ---- speed
  const sail = p.propulsion === 'sail' ? sailFactor(s.yaw, windYaw) : 1;
  const top = p.top * sail;
  if (gas > 0) {
    const want = top * gas;
    if (s.speed < want) s.speed = Math.min(want, s.speed + p.accel * (1 - s.speed / Math.max(0.1, top * 1.15)) * dt * 1.6 + (s.speed < 0 ? p.accel * dt : 0));
    else s.speed -= Math.min(s.speed - want, s.speed * p.drag * dt);
  } else if (gas < 0) {
    if (s.speed > 0) s.speed = Math.max(0, s.speed - p.accel * 1.4 * dt);
    else s.speed = Math.max(-p.reverse, s.speed - p.accel * 0.6 * dt);
  } else s.speed -= s.speed * p.drag * dt + Math.sign(s.speed) * Math.min(Math.abs(s.speed), 0.05 * dt);
  // ---- turning (a rudder bites with speed; paddles and pedals turn on the spot too)
  const k = Math.min(1, Math.abs(s.speed) / Math.max(0.1, p.top));
  const dir = s.speed < -0.05 ? -1 : 1;
  const want = -turn * (p.spin * (1 - k * 0.5) + p.turn * k) * dir;
  s.yawRate = ease(s.yawRate, want, 2.2, dt);
  s.yaw += s.yawRate * dt;
  // a fast hull slides out of a tight turn a little, then the water takes the slip away
  s.slip += s.yawRate * s.speed * 0.12 * dt;
  s.slip -= s.slip * Math.min(1, 1.8 * dt);
  // ---- move; the shore stops the bow
  const fx = Math.sin(s.yaw);
  const fz = Math.cos(s.yaw);
  const nx = s.x + (fx * s.speed + fz * s.slip) * dt;
  const nz = s.z + (fz * s.speed - fx * s.slip) * dt;
  const ahead = s.speed >= 0 ? 1 : -1;
  const tip = water(nx + fx * p.bow * ahead, nz + fz * p.bow * ahead);
  const mid = water(nx, nz);
  let res: 'ok' | 'shore' = 'ok';
  if (!tip || tip.depth < p.draft || !mid || mid.depth < p.draft * 0.8) {
    // aground: bounce back a little, keep the heading
    s.speed *= -0.25;
    s.slip = 0;
    res = 'shore';
  } else {
    s.x = nx;
    s.z = nz;
  }
  // ---- attitude: heel into the turn, bow up when speeding up (motorboats ride on the plane), bob
  const planing = p.propulsion === 'motor' ? Math.max(0, Math.min(1, (Math.abs(s.speed) - p.top * 0.25) / (p.top * 0.35))) : 0;
  const heel = Math.max(-0.22, Math.min(0.22, s.yawRate * s.speed * (p.propulsion === 'sail' ? 0.09 : 0.045)));
  const sailHeel = p.propulsion === 'sail' ? 0.1 * sail * Math.min(1, Math.abs(s.speed) / Math.max(0.1, p.top)) : 0;
  s.roll = ease(s.roll, heel + sailHeel, 3, dt);
  const surge = gas > 0 && s.speed < top * 0.8 ? -0.05 * gas : 0;
  const trim = -0.09 * Math.sin(planing * Math.PI) - 0.02 * planing + surge * (p.propulsion === 'motor' ? 1 : 0.3);
  const bob = Math.sin(s.t * 1.7) * 0.025 + Math.sin(s.t * 2.9 + 1) * 0.012;
  s.pitch = ease(s.pitch, trim + Math.sin(s.t * 1.3) * 0.012, 2.5, dt);
  s.heave = ease(s.heave, bob + planing * 0.12, 3, dt);
  return res;
}
