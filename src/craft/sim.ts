/**
 * How a design really behaves: one rigid body with six degrees of freedom, and every part pushing on it where
 * it is mounted (pure: no three.js, no Rapier, unit tested).
 *
 * Nothing here knows whether a design "is" an aeroplane, a boat or a car. Each strip of a wing, tail and fin has
 * its own speed and angle to the air (lift, stall, drag, the twist of its section); each propeller, rotor and jet
 * its thrust, torque and lag; each wheel its spring and tyre; each piece of hull its buoyancy and water drag; a
 * balloon its lift. So a vehicle flies if its wings carry it and its tail keeps it straight, spins if nothing
 * stops the torque of its rotor, tips over if it is tall and narrow, and sinks if it is not watertight.
 *
 * The assist ("easy") is a fly-by-wire computer: it moves the control surfaces, rotors and wheels the design
 * has – what a design has no control over, it cannot help with.
 *
 * Runs behind `physics/flight.ts#stepFlight` (kind 'craft') and uses its state, controls and conventions:
 * body +Z forward, +Y up, +X left; pitch nose up +, roll right +, yaw right +.
 */
import { EASY_PATH, airPower, attitudeOf, type FlightAssist, type FlightControls, type FlightEvent, type FlightState, type FlightWorld } from '../physics/flight';
import { sailFactor } from '../physics/boat';
import { lateralCurve } from '../physics/vehicleSim';
import { G, RHO, RHO_WATER, floats, stabilityOf, thrustAt, type CraftModel } from './model';

/** longest internal step, s */
const STEP = 1 / 200;
/** full deflection of a control surface turns the flow over its strip by this much, rad */
const FLAP = 0.23;
/** the wind of the open country (sails; as the catalog's boats) */
const WIND = { speed: 6.5, yaw: 0.6 };

export interface CraftState {
  /** thrust delivered by each engine, 0…1 (rotors: the collective) */
  spool: number[];
  /** control surface deflections −1…1: pitch (nose up), roll (right), yaw (right) */
  dp: number;
  dr: number;
  dy: number;
  /** trim (the integral part of the pitch and roll control) */
  trim: number;
  trimR: number;
  /** hovering: slow corrections of yaw and drift */
  trimY: number;
  driftP: number;
  driftR: number;
  /** … and of the lift, m/s² */
  driftL: number;
  /** its own clock (gusts), s */
  t: number;
  /** 0…1: engines drowned (deep under water, not sealed) */
  drowned: number;
  /** road wheel angle, rad (+ = right) */
  steer: number;
  wheels: Array<{ travel: number; omega: number; load: number; spin: number }>;
  /** s since anything touched the ground / since it left it */
  air: number;
  ground: number;
  /** share of the hull that is under water */
  wet: number;
  /** lift coefficient of the main wings (their downwash on the tail) */
  cl: number;
  /** what the drivers' keys ask of the wheels −1…1 (drawn lamps, sound) */
  gas: number;
  braking: boolean;
  /** upside down on the ground or in the water, s */
  over: number;
  prevPitch: number;
}

export function newCraftState(m: CraftModel): CraftState {
  return {
    spool: m.thrusters.map(() => 0),
    dp: 0,
    dr: 0,
    dy: 0,
    trim: 0,
    trimR: 0,
    trimY: 0,
    driftP: 0,
    driftR: 0,
    driftL: 0,
    t: 0,
    drowned: 0,
    steer: 0,
    wheels: m.wheels.map(() => ({ travel: 0, omega: 0, load: 0, spin: 0 })),
    air: 0,
    ground: 1,
    wet: 0,
    cl: 0.4,
    gas: 0,
    braking: false,
    over: 0,
    prevPitch: 0,
  };
}

/** Numbers worked out once per model. */
export interface CraftPower {
  /** angular acceleration at full deflection per pascal of dynamic pressure, rad/s² */
  pitch: number;
  roll: number;
  yaw: number;
  /** speed where the wings just carry the weight, m/s (Infinity: no wings) */
  vStall: number;
  vRotate: number;
  /** angle of attack where the main wings stall, rad */
  stallAt: number;
  /** downwash angle per unit of lift coefficient */
  wash: number;
  /** thrust along the nose and straight up at standstill, N */
  push: number;
  lift: number;
  /** Σ of the rotors' lever arms² (differential thrust), and the torque nothing cancels, N·m */
  armP: number;
  armR: number;
  floats: boolean;
  /** steering: where the fixed axle is, and the wheelbase */
  fixedZ: number;
  base: number;
  maxSteer: number;
  /**
   * How quickly the hands on the stick keep up, 1/s: a steady airframe straightens itself out and only needs a
   * nudge; one that is not has to be caught again and again, faster than anybody can.
   */
  handP: number;
  handY: number;
  /** the wheels are driven / steer at all */
  driven: number;
  steers: boolean;
}

const powers = new WeakMap<CraftModel, CraftPower>();

export function powerOf(m: CraftModel): CraftPower {
  const hit = powers.get(m);
  if (hit) return hit;
  let pitch = 0;
  let roll = 0;
  let yaw = 0;
  let clA = 0;
  let sl = 0;
  let a0 = 0;
  let cm = 0;
  let S = 0;
  for (const p of m.panels) {
    const f = p.area * p.slope * FLAP;
    pitch += Math.abs(p.ctrl[0]) * f * Math.abs(p.z - 0.25 * p.chord - m.cg.z) * Math.abs(p.n[1]);
    roll += Math.abs(p.ctrl[1]) * f * Math.abs(p.x);
    yaw += Math.abs(p.ctrl[2]) * f * Math.abs(p.z - m.cg.z) * Math.abs(p.n[0]);
    if (p.lifts && !p.wash) {
      S += p.area;
      clA += p.area * p.foil.clMax * p.n[1];
      sl += p.area * p.slope;
      a0 += p.area * (p.foil.a0 - Math.asin(p.c[1]));
      cm += p.area * p.foil.clMax;
    }
  }
  const W = Math.max(0.05 * m.mass * G, m.mass * G - (m.balloon?.lift ?? 0));
  const vStall = clA > 0 ? Math.sqrt((2 * W) / (RHO * clA)) : Infinity;
  const steers = m.wheels.filter((w) => w.steer);
  const fixed = m.wheels.filter((w) => !w.steer);
  const mean = (l: ReadonlyArray<{ z: number }>) => l.reduce((s, w) => s + w.z, 0) / Math.max(1, l.length);
  const fixedZ = fixed.length ? mean(fixed) : mean(m.wheels);
  const base = fixed.length ? Math.abs(mean(steers) - fixedZ) : Math.max(0.3, ...m.wheels.map((w) => Math.abs(w.z - fixedZ)));
  const rotors = m.thrusters.filter((t) => t.design.out === 'rotor');
  const steady = stabilityOf(m);
  const out: CraftPower = {
    pitch: pitch / m.I.pitch,
    roll: roll / m.I.roll,
    yaw: yaw / m.I.yaw,
    vStall,
    vRotate: vStall * 1.12,
    stallAt: S > 0 ? cm / S / (sl / S) + a0 / S : 0.25,
    wash: m.wing.span > 0.1 ? Math.min(0.35, (2 * m.wing.area) / (Math.PI * m.wing.span ** 2)) : 0,
    push: m.thrusters.reduce((s, t) => s + (t.design.out === 'prop' ? t.curve[0] : 0), 0),
    lift: rotors.reduce((s, t) => s + t.curve[0], 0),
    armP: rotors.length > 1 ? rotors.reduce((s, t) => s + (t.z - m.cg.z) ** 2, 0) : 0,
    armR: rotors.length > 1 ? rotors.reduce((s, t) => s + t.x ** 2, 0) : 0,
    floats: floats(m),
    fixedZ,
    base: Math.max(0.3, base || 0.3),
    maxSteer: 0.6,
    handP: 1.6 + 12.4 * smooth(-0.1, 0.03, steady.margin),
    handY: 1.2 + 8.8 * smooth(-0.35, 0.1, steady.yaw),
    driven: m.wheels.filter((w) => w.drive).length,
    steers: steers.length > 0,
  };
  powers.set(m, out);
  return out;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const ease = (cur: number, to: number, rate: number, h: number) => cur + (to - cur) * Math.min(1, rate * h);

// ---- scratch: rotation matrix (columns: left, up, forward), forces and moments in the body frame -----
const R = new Float64Array(9);
let Fx = 0;
let Fy = 0;
let Fz = 0;
let Mx = 0;
let My = 0;
let Mz = 0;

function rotation(s: FlightState): void {
  const { x, y, z, w } = s.q;
  R[0] = 1 - 2 * (y * y + z * z);
  R[1] = 2 * (x * y + z * w);
  R[2] = 2 * (x * z - y * w);
  R[3] = 2 * (x * y - z * w);
  R[4] = 1 - 2 * (x * x + z * z);
  R[5] = 2 * (y * z + x * w);
  R[6] = 2 * (x * z + y * w);
  R[7] = 2 * (y * z - x * w);
  R[8] = 1 - 2 * (x * x + y * y);
}

/**
 * A bank, a kerb too high to climb, a wall of ground: what is this deep in it did not come down on it, it ran into
 * it. It stops, and backs out slowly. (rx, rz): the point from the balance point, world axes; (vx, vz): its speed.
 */
function wall(m: CraftModel, s: FlightState, rx: number, rz: number, h: number): void {
  const l = Math.hypot(rx, rz);
  if (l < 0.05) return;
  const nx = -rx / l;
  const nz = -rz / l;
  const v = s.v.x * nx + s.v.z * nz;
  if (v < 0.5) {
    const f = m.mass * Math.min(500, ((0.5 - v) / h) * 0.25);
    pushWorld(0, 0, 0, nx * f, 0, nz * f);
  }
}
/** deeper than this under the ground, and that much higher than the ground below the middle: a wall */
const WALL = 0.4;

/** a force (body frame) at a point (from the centre of gravity) */
function push(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
  Fx += fx;
  Fy += fy;
  Fz += fz;
  Mx += y * fz - z * fy;
  My += z * fx - x * fz;
  Mz += x * fy - y * fx;
}

/** the same with a force given in the world's axes */
function pushWorld(x: number, y: number, z: number, wx: number, wy: number, wz: number): void {
  push(x, y, z, R[0] * wx + R[1] * wy + R[2] * wz, R[3] * wx + R[4] * wy + R[5] * wz, R[6] * wx + R[7] * wy + R[8] * wz);
}

/** What the stick, the pedals and the computer make of the control surfaces, rotors and wheels this step. */
interface Command {
  /** throttle of the pushing engines 0…1 */
  throttle: number;
  gas: number;
  brake: number;
  steer: number;
  /** hovering: wanted lift (N) and angular accelerations (rad/s²: nose up, right, nose right) */
  lift: number;
  ap: number;
  ar: number;
  ay: number;
}
const cmd: Command = { throttle: 0, gas: 0, brake: 0, steer: 0, lift: 0, ap: 0, ar: 0, ay: 0 };

function fly(m: CraftModel, k: CraftPower, s: FlightState, x: CraftState, c: FlightControls, easy: boolean, level: number, gamma: number, att: { pitch: number; bank: number }, agl: number, q: number, V: number, h: number): void {
  const aP = Math.max(1e-6, q * k.pitch);
  const aR = Math.max(1e-6, q * k.roll);
  const aY = Math.max(1e-6, q * k.yaw);
  const grounded = s.onGround;
  const air = m.balloon && m.balloon.lift > 0.7 * m.mass * G; // an airship steers slowly
  if (easy) {
    let want = air ? (c.pitch * 0.3 - att.pitch) * 0.8 : c.pitch * 0.8;
    if (Math.abs(c.pitch) < 0.05) {
      if (grounded) want = level >= 4 && V > k.vRotate ? (k.stallAt * 0.62 - att.pitch) * 1.2 : 0;
      else {
        const slow = smooth(k.vStall * 1.35, k.vStall * 1.05, V);
        // coming in: the last metres slower and slower (the flare)
        const path = level <= 2 ? Math.max(EASY_PATH[level], -(0.7 + Math.max(0, agl) * 0.22) / Math.max(6, V)) : EASY_PATH[level];
        want = (path - 0.08 * slow - gamma) * 1.5 * Math.cos(att.bank) + (1 / Math.max(0.35, Math.cos(att.bank)) - 1) * 0.4;
        if (air) want = -att.pitch * 0.6;
      }
    }
    const lim = k.stallAt - 0.05;
    if (!air && s.alpha > lim && V > 3) want = Math.min(want, -(s.alpha - lim) * 6);
    // (no loops by accident)
    if (att.pitch > 0.75) want = Math.min(want, -(att.pitch - 0.75) * 2);
    if (att.pitch < -0.75) want = Math.max(want, -(att.pitch + 0.75) * 2);
    const e = want - s.rate.y;
    if (!grounded || Math.abs(want) > 0.02) {
      const raw = (e * 6) / aP + x.trim;
      if (Math.abs(raw) < 1 || raw * e < 0) x.trim = clamp(x.trim + (e * 9 * h) / Math.max(aP, 1.5), -1, 1);
      x.dp = ease(x.dp, clamp(raw, -1, 1), k.handP, h);
    } else {
      x.trim = ease(x.trim, 0, 0.5, h);
      x.dp = ease(x.dp, 0, 8, h);
    }
    let roll = c.roll * 1.1;
    if (Math.abs(c.roll) < 0.05) roll = -att.bank * 1.5;
    if (att.bank > 0.95 && roll > 0) roll = -(att.bank - 0.95) * 3;
    if (att.bank < -0.95 && roll < 0) roll = -(att.bank + 0.95) * 3;
    const er = roll - s.rate.x;
    const rr = (er * 6) / aR + x.trimR;
    if (!grounded && (Math.abs(rr) < 1 || rr * er < 0)) x.trimR = clamp(x.trimR + (er * 5 * h) / Math.max(aR, 1.5), -0.6, 0.6);
    x.dr = ease(x.dr, grounded ? 0 : clamp(rr, -1, 1), 14, h);
    // the rudder keeps the nose in the wind; without ailerons it has to do the turning too
    const alone = k.roll < 1e-5 || air ? clamp(c.roll * 0.8 - (air ? 0 : att.bank * 0.7), -1, 1) : 0;
    const slip = grounded || air ? 0 : (-s.beta * 5 - s.rate.z * 0.8) / Math.max(1, aY * 0.5);
    x.dy = ease(x.dy, clamp(c.yaw + alone + slip + (grounded ? c.roll : 0), -1, 1), k.handY, h);
  } else {
    // the pilot's own hands; a trim wheel takes the steady pull out of the stick, slowly
    if (!grounded && Math.abs(c.pitch) < 0.05) x.trim = clamp(x.trim + ((clamp(EASY_PATH[level] - gamma, -0.3, 0.3) * 0.9 - s.rate.y) * 1.8 * h) / Math.max(aP, 1.5), -0.9, 0.9);
    x.dp = ease(x.dp, clamp(c.pitch * 0.8 + x.trim - (s.rate.y * 1.2) / Math.max(1, aP), -1, 1), Math.min(12, k.handP), h);
    x.dr = ease(x.dr, clamp(c.roll - (s.rate.x * 0.6) / Math.max(1, aR), -1, 1), 12, h);
    const alone = k.roll < 1e-5 ? c.roll * 0.8 : 0;
    x.dy = ease(x.dy, clamp(c.yaw + alone + (grounded ? c.roll * 0.6 : 0) - (s.rate.z * 0.4) / Math.max(1, aY), -1, 1), k.handY, h);
  }
  cmd.throttle = level / 5;
  // the lowest step is for coming in: about 1.45 times the stalling speed
  if (easy && level === 1 && !air && !grounded) cmd.throttle = clamp(0.2 + (k.vStall * 1.45 - V) * 0.08, 0, 0.7);
  cmd.gas = cmd.throttle;
  cmd.brake = grounded && (c.brake || (easy && level === 0)) ? 1 : 0;
  cmd.steer = clamp(c.yaw + (easy ? c.roll : c.roll * 0.4), -1, 1);
  cmd.lift = 0;
}

/** collective of the "realistic" helicopter by level, share of the weight (3 hovers) */
const COLLECTIVE = [0, 0.8, 0.92, 1, 1.12, 1.28];
const CLIMB = [-3, -2.2, -1, 0, 2.4, 5];

function hover(m: CraftModel, k: CraftPower, s: FlightState, x: CraftState, c: FlightControls, easy: boolean, level: number, att: { pitch: number; bank: number }, agl: number, h: number): void {
  const W = m.mass * G - (m.balloon?.lift ?? 0);
  const up = Math.max(0.35, Math.cos(att.pitch) * Math.cos(att.bank));
  if (level === 0 && s.onGround) cmd.lift = 0;
  else if (easy) {
    let vs = CLIMB[level];
    if (level === 3 && agl < 2.5) vs = 1;
    if (vs < 0) vs = Math.max(vs, -0.5 - agl * 0.4);
    x.driftL = s.onGround && vs <= 0 ? 0 : clamp(x.driftL + (vs - s.v.y) * 1.2 * h, -4, 6);
    cmd.lift = Math.max(0, W + m.mass * ((vs - s.v.y) * 2.4 + x.driftL)) / up;
  } else cmd.lift = W * COLLECTIVE[level];
  const hx = R[6];
  const hz = R[8];
  const hl = Math.hypot(hx, hz) || 1;
  const vF = (s.v.x * hx + s.v.z * hz) / hl;
  const vR = (-s.v.x * hz + s.v.z * hx) / hl;
  const tilt = 0.36;
  let pitchT = c.pitch * tilt;
  let bankT = c.roll * tilt * 0.9;
  if (easy) {
    // as fast as its spare lift allows, and no faster
    const top = clamp((14 * k.lift) / Math.max(1, W), 6, 46);
    if (Math.abs(c.pitch) >= 0.05) pitchT = clamp((vF + c.pitch * top) * 0.05, -tilt, tilt);
    // let go: it stops by itself, and finds the attitude it hangs still in
    if (Math.abs(c.pitch) < 0.05) {
      if (Math.abs(vF) < 4 && !s.onGround) x.driftP = clamp(x.driftP + vF * 0.03 * h, -0.2, 0.2);
      pitchT = clamp(vF * 0.06, -0.3, 0.3) + x.driftP;
    }
    if (Math.abs(c.roll) < 0.05) {
      if (Math.abs(vR) < 4 && !s.onGround) x.driftR = clamp(x.driftR - vR * 0.03 * h, -0.2, 0.2);
      // (flying fast it steers by banking, like an aeroplane: level is straight on)
      bankT = (clamp(-vR * 0.06, -0.25, 0.25) + x.driftR) * (1 - smooth(6, 14, Math.abs(vF)));
    }
  }
  if (s.onGround && agl < 0.3) pitchT = bankT = 0;
  cmd.ap = clamp((pitchT - att.pitch) * 9 - s.rate.y * 5, -8, 8) + x.trim;
  cmd.ar = clamp((bankT - att.bank) * 9 - s.rate.x * 5, -8, 8) + x.trimR;
  // a balance point beside the rotor is held against (as far as the rotors can)
  if (!s.onGround) {
    x.trim = clamp(x.trim + (pitchT - att.pitch) * 5 * h, -6, 6);
    x.trimR = clamp(x.trimR + (bankT - att.bank) * 5 * h, -6, 6);
  }
  let yaw = c.yaw * 1.2;
  if (easy && vF > 5) yaw += (G * Math.tan(att.bank)) / Math.max(vF, 9);
  if (!s.onGround) x.trimY = clamp(x.trimY + (yaw - s.rate.z) * 2.5 * h, -3, 3);
  cmd.ay = (yaw - s.rate.z) * 4 + x.trimY;
  x.dy = ease(x.dy, clamp(c.yaw - s.beta * (vF > 8 ? 1 : 0), -1, 1), 8, h);
  x.dp = ease(x.dp, clamp(cmd.ap * 0.1, -1, 1), 8, h);
  x.dr = ease(x.dr, clamp(cmd.ar * 0.1, -1, 1), 8, h);
  cmd.throttle = clamp(-c.pitch, 0, 1);
  cmd.gas = 0;
  cmd.brake = 1;
  cmd.steer = 0;
}

function drive(k: CraftPower, s: FlightState, x: CraftState, c: FlightControls, easy: boolean, vF: number, att: { pitch: number; bank: number }, h: number): void {
  const gas = clamp(-c.pitch, -1, 1);
  cmd.gas = gas;
  cmd.brake = c.brake ? 1 : 0;
  if (gas < 0 && vF > 0.8) {
    cmd.brake = -gas;
    cmd.gas = 0;
  } else if (gas > 0 && vF < -0.8) {
    cmd.brake = gas;
    cmd.gas = 0;
  } else if (gas === 0 && Math.abs(vF) < 1) cmd.brake = Math.max(cmd.brake, 0.6);
  cmd.throttle = Math.max(0, gas);
  // less wheel the faster it goes (as the road vehicles)
  cmd.steer = c.roll;
  // (on the water a light hand on the helm keeps it on course)
  if (easy && x.wet > 0 && Math.abs(c.roll) < 0.05) cmd.steer = clamp(-s.rate.z * 2, -0.6, 0.6);
  cmd.lift = 0;
  // in the air (a jump, or it took off after all): any surfaces it has keep it level
  const q = 0.5 * RHO * vF * vF;
  const want = easy ? -att.pitch * 1.5 - s.rate.y : -s.rate.y * 0.5;
  x.dp = ease(x.dp, s.onGround ? 0 : clamp((want * 4) / Math.max(0.5, q * k.pitch), -1, 1), 8, h);
  x.dr = ease(x.dr, s.onGround ? 0 : clamp(((-att.bank * 1.5 - s.rate.x) * 4) / Math.max(0.5, q * k.roll), -1, 1), 8, h);
  x.dy = ease(x.dy, clamp(c.roll + c.yaw, -1, 1), 8, h);
}

/** Advance a design by `dt` seconds. Returns a take-off / landing event, if any. */
export function stepCraft(m: CraftModel, s: FlightState, c: FlightControls, world: FlightWorld, assist: FlightAssist, dt: number): FlightEvent | null {
  const x = (s.craft ??= newCraftState(m));
  const n = Math.max(1, Math.min(12, Math.ceil(dt / STEP - 1e-6)));
  let event: FlightEvent | null = null;
  // the lie of the land under it (once per call)
  const g0 = world.ground(s.p.x, s.p.z, s.p.y + 0.6);
  const gx = clamp((world.ground(s.p.x + 0.7, s.p.z, s.p.y + 0.9) - world.ground(s.p.x - 0.7, s.p.z, s.p.y + 0.9)) / 1.4, -0.6, 0.6);
  const gz = clamp((world.ground(s.p.x, s.p.z + 0.7, s.p.y + 0.9) - world.ground(s.p.x, s.p.z - 0.7, s.p.y + 0.9)) / 1.4, -0.6, 0.6);
  for (let i = 0; i < n; i++) {
    const e = sub(m, s, x, c, world, assist, dt / n, g0, gx, gz);
    if (e && (!event || e.kind === 'hard')) event = e;
  }
  return event;
}

function sub(m: CraftModel, s: FlightState, x: CraftState, c: FlightControls, world: FlightWorld, assist: FlightAssist, h: number, g0: number, gx: number, gz: number): FlightEvent | null {
  const k = powerOf(m);
  const easy = assist === 'easy';
  const level = clamp(Math.round(c.power), 0, 5);
  rotation(s);
  Fx = Fy = Fz = Mx = My = Mz = 0;
  const cy = m.cg.y;
  const cz = m.cg.z;
  // velocity and turning in the body frame
  const vx = R[0] * s.v.x + R[1] * s.v.y + R[2] * s.v.z;
  const vy = R[3] * s.v.x + R[4] * s.v.y + R[5] * s.v.z;
  const vz = R[6] * s.v.x + R[7] * s.v.y + R[8] * s.v.z;
  const wx = -s.rate.y;
  const wy = -s.rate.z;
  const wz = s.rate.x;
  const V = Math.sqrt(vx * vx + vy * vy + vz * vz);
  s.airspeed = V;
  s.alpha = V > 1.5 ? Math.atan2(-vy, Math.abs(vz) + 0.05) : 0;
  s.beta = V > 1.5 ? Math.asin(clamp(vx / V, -1, 1)) : 0;
  const q = 0.5 * RHO * V * V;
  const att = attitudeOf(s.q);
  const gamma = V > 1 ? Math.asin(clamp(s.v.y / V, -1, 1)) : 0;
  s.phaseT += h;
  const water = world.level?.(s.p.x, s.p.z) ?? null;
  const under = water && water.level > g0 ? water.level : g0;
  const agl = s.p.y - under;

  if (m.style === 'fly') fly(m, k, s, x, c, easy, level, gamma, att, agl, q, V, h);
  else if (m.style === 'hover') hover(m, k, s, x, c, easy, level, att, agl, h);
  else drive(k, s, x, c, easy, vz, att, h);
  x.gas = cmd.gas;
  x.braking = cmd.brake > 0.1 && V > 0.5;
  const thin = airPower(s.p.y);

  // ---- engines
  const hovering = m.style === 'hover';
  let rotorShare = 0;
  if (hovering) rotorShare = k.lift > 0 ? clamp(cmd.lift / (k.lift * thin), 0, 1) : 0;
  const armP = k.armP;
  const armR = k.armR;
  let rotorT = 0;
  let spinQ = 0;
  // engines spool up; rotors also share the work of turning the vehicle
  let runs = 0;
  for (let i = 0; i < m.thrusters.length; i++) {
    const t = m.thrusters[i];
    const out = t.design.out;
    const rotor = out === 'rotor';
    const want = rotor ? (hovering ? rotorShare : level / 5) : cmd.throttle;
    const lag = rotor ? 0.22 + t.lag * 0.12 : Math.max(0.12, t.lag);
    x.spool[i] = ease(x.spool[i], x.drowned > 0 && !t.design.kind.startsWith('pedal') ? 0 : want, 1 / lag, h);
    runs = Math.max(runs, x.spool[i]);
    if (rotor) {
      rotorT += t.curve[0] * x.spool[i] * thin;
      spinQ += t.spin * t.torque * x.spool[i];
    }
  }
  const rotors = k.lift > 0;
  s.throttle = ease(s.throttle, runs, 6, h);
  s.rpm = ease(s.rpm, rotors && hovering ? (level > 0 || !s.onGround ? 1 : 0) : runs > 0.02 || level > 0 ? 0.25 + 0.75 * runs : 0.12, rotors ? 0.9 : 2.5, h);
  // moments the rotors are asked for (body axes: nose up = −x, right = +z, nose right = −y)
  let needP = hovering ? cmd.ap * m.I.pitch : 0;
  let needR = hovering ? cmd.ar * m.I.roll : 0;
  let needY = hovering ? cmd.ay * m.I.yaw - spinQ : 0;
  for (let i = 0; i < m.thrusters.length; i++) {
    const t = m.thrusters[i];
    const d = t.design;
    const px = t.x;
    const py = t.y - cy;
    const pz = t.z - cz;
    if (d.out === 'wheels') {
      if (t.jet) push(px, py, pz, 0, 0, thrustAt(t, Math.max(0, vz)) * x.spool[i] * thin);
      continue;
    }
    if (d.out === 'prop') {
      // (a propeller that hits the water or the ground does not push well)
      push(px, py, pz, 0, 0, thrustAt(t, Math.max(0, vz)) * x.spool[i] * thin);
      continue;
    }
    if (d.out === 'water') {
      // outboards and jets steer by turning their thrust; they need water round the propeller
      const wyB = -0.1 - cy;
      const wY = s.p.y + R[4] * cy + (R[1] * px + R[4] * wyB + R[7] * pz);
      if (!water || wY > water.level) continue;
      const f = thrustAt(t, Math.abs(vz)) * (cmd.gas >= 0 ? x.spool[i] : cmd.gas * 0.45);
      const a = x.steer * 0.9;
      push(px, wyB + 0.05, pz, Math.sin(a) * f, 0, Math.cos(a) * f);
      continue;
    }
    // ---- rotors: lift, shared out so that it turns the vehicle, and a tilted disc
    const full = t.curve[0] * thin * s.rpm * s.rpm;
    let T = full * x.spool[i];
    if (hovering && T > 0) {
      const room = 0.4 * full;
      if (armP > 0.05) T += clamp((needP * pz) / armP, -room, room);
      if (armR > 0.05) T += clamp((needR * px) / armR, -room, room);
      if (t.spin && rotorT > 0) T += clamp((-needY * t.spin * full) / Math.max(1, t.torque * m.thrusters.length * 3), -room * 0.5, room * 0.5);
      T = clamp(T, 0, full);
    }
    // near the ground the air is squeezed under the disc
    const ge = 1 + 0.12 * clamp(1 - (agl + t.y) / (1.5 * Math.max(0.3, t.radius)), 0, 1);
    T *= ge;
    // climbing, the blades run away from the air they push; sinking, they bite harder
    const vi = Math.sqrt(T / (2 * RHO * Math.max(0.1, t.disc)));
    T *= clamp(1 - (vy + wz * px - wx * pz) / (2 * vi + 4), 0.3, 1.5);
    // cyclic: what differential thrust cannot do
    const reach = Math.max(0.15, py + 0.06 * t.radius) * Math.max(1, T);
    const share = 1 / Math.max(1, m.thrusters.filter((o) => o.design.out === 'rotor').length);
    const tp = hovering ? clamp(((armP > 0.05 ? 0.25 : 1) * needP * share) / reach, -0.17, 0.17) : 0;
    const tr = hovering ? clamp(((armR > 0.05 ? 0.25 : 1) * needR * share) / reach, -0.17, 0.17) : 0;
    push(px, py, pz, -T * Math.sin(tr), T * Math.cos(tp) * Math.cos(tr), -T * Math.sin(tp));
    // the hub also turns the body directly
    Mx -= T * 0.06 * t.radius * Math.sin(tp);
    Mz += T * 0.06 * t.radius * Math.sin(tr);
    // a rotor turned by its engine turns the body the other way
    My -= t.spin * t.torque * (T / Math.max(1, full));
    // blades dragging edgewise through the air, flapping back
    const edge = 0.012 * RHO * t.disc * 0.12;
    push(px, py, pz, -vx * Math.abs(vx) * edge * 3, 0, -vz * Math.abs(vz) * edge * 3);
    // (the motors of a big drone lean a little, each its own way: that is how it turns)
    if (m.thrusters.length > 2 && armP > 0.05) My -= clamp(needY * share, -T * 0.05 * Math.hypot(px, pz), T * 0.05 * Math.hypot(px, pz));
    if (t.jet && Math.abs(needY) > 0) My -= clamp(needY * share, -T * 0.06, T * 0.06);
  }
  if (m.tailRotor && hovering) {
    // nose right = the tail goes left
    const arm = cz - m.tailRotor.z;
    if (Math.abs(arm) > 0.2) {
      const f = clamp(needY / arm, -m.tailRotor.force, m.tailRotor.force) * s.rpm;
      push(0, m.tailRotor.y - cy, -arm, f, 0, 0);
    }
  }

  // ---- wings, tails and fins, strip by strip
  let stalled = 0;
  let lifted = 0;
  const eps = k.wash * x.cl;
  const over = s.p.y - under;
  const near = m.wing.span > 0 ? (() => {
    const r = (16 * Math.max(0.05, over + 0.8)) / m.wing.span;
    return (r * r) / (1 + r * r);
  })() : 1;
  // the air is never quite still: whatever balances on a knife's edge falls off it
  x.t += h;
  const airy = smooth(3, 14, V) * (easy ? 0.6 : 1);
  const gustX = (Math.sin(x.t * 1.31 + 0.4) * 0.3 + Math.sin(x.t * 0.37 + 2) * 0.35) * airy;
  const gustY = (Math.sin(x.t * 1.73 + 1) * 0.22 + Math.sin(x.t * 0.53) * 0.2) * airy;
  if (V > 0.4 || runs > 0.05)
    for (const p of m.panels) {
      const px = p.x;
      const py = p.y - cy;
      const pz = p.z - cz;
      const ax = vx + gustX + wy * pz - wz * py;
      const ay = vy + gustY + wz * px - wx * pz;
      let az = vz + wx * py - wy * px;
      for (const b of p.blown) {
        const t = m.thrusters[b];
        const T = thrustAt(t, Math.max(0, vz)) * x.spool[b] * thin;
        az += (Math.sqrt(vz * vz + (2 * T) / (RHO * t.disc)) - Math.abs(vz)) * 0.8;
      }
      const u = ax * p.c[0] + ay * p.c[1] + az * p.c[2];
      const w = ax * p.n[0] + ay * p.n[1] + az * p.n[2];
      const v2 = u * u + w * w;
      if (v2 < 0.04) continue;
      const v = Math.sqrt(v2);
      const qa = 0.5 * RHO * v2 * p.area;
      const defl = clamp(p.ctrl[0] * x.dp + p.ctrl[1] * x.dr + p.ctrl[2] * x.dy, -1, 1) * FLAP;
      const a = Math.atan2(-w, u) - (p.wash ? eps : 0);
      const f = p.foil;
      const fl = p.slope * defl;
      const lin = p.slope * (a - f.a0) + fl;
      const top = f.clMax + Math.abs(fl) * 0.35;
      let cl: number;
      let st = 0;
      if (Math.abs(a) < 1.2 && Math.abs(lin) <= top) cl = lin;
      else {
        st = Math.abs(a) >= 1.2 ? 1 : smooth(0, 0.7, (Math.abs(lin) - top) / 1);
        cl = Math.sign(lin) * top * 0.98 * (1 - st) + Math.sin(2 * a) * 0.95 * st;
      }
      const sa = Math.sin(a);
      const cd = f.cd0 + cl * cl * p.induced * (p.lifts ? near : 1) + st * 1.5 * sa * sa + defl * defl * 0.4;
      // a structure too weak for the load bends and spills it
      const L = clamp(qa * cl, -p.strong, p.strong);
      const D = qa * cd;
      const fc = (-w * L - u * D) / v;
      const fn = (u * L - w * D) / v;
      push(px, py, pz, p.c[0] * fc + p.n[0] * fn, p.c[1] * fc + p.n[1] * fn, p.c[2] * fc + p.n[2] * fn);
      // the section's own twist, and the lift of a deflected flap sitting further back
      const tw = qa * p.chord * (f.cm * (1 - st) - 0.25 * fl * (1 - 0.6 * st));
      Mx += (p.c[1] * p.n[2] - p.c[2] * p.n[1]) * tw;
      My += (p.c[2] * p.n[0] - p.c[0] * p.n[2]) * tw;
      Mz += (p.c[0] * p.n[1] - p.c[1] * p.n[0]) * tw;
      if (p.lifts && !p.wash) {
        lifted += L;
        stalled += st * p.area;
      }
    }
  if (m.wing.area > 0 && q > 1) x.cl = ease(x.cl, clamp(lifted / (q * m.wing.area), -1.5, 2.2), 20, h);
  s.stall = m.wing.area > 0 && !s.onGround ? clamp(stalled / m.wing.area, 0, 1) : 0;

  // ---- the body in the air
  if (V > 0.05) {
    const d = m.drag;
    const kq = 0.5 * RHO * V;
    push(0, d.y - cy, 0, 0, 0, -kq * vz * d.front);
    push(0, d.y - cy, d.z - cz, -kq * vx * d.side, 0, 0);
    push(0, 0, d.z - cz, 0, -kq * vy * d.top, 0);
    // a long body wants to turn sideways to the wind: that is what fins and tails are for
    const slim = m.design.body.len / Math.max(0.2, m.bounds.bodyW);
    const munk = RHO * m.volume * clamp((slim - 1) / (slim + 1.2), 0, 0.95);
    My -= munk * vx * vz;
    Mx += munk * vy * vz;
    const L2 = m.design.body.len ** 2;
    Mx -= kq * d.top * L2 * 0.03 * wx + wx * m.I.pitch * 0.02;
    My -= kq * d.side * L2 * 0.03 * wy + wy * m.I.yaw * 0.02;
    Mz -= wz * m.I.roll * 0.05;
  }
  if (m.balloon) {
    const b = m.balloon;
    const by = b.y - cy;
    const bz = b.z - cz;
    // (an airship trims its weight: the stick makes it a little lighter or heavier)
    // … and lets out what would carry it off by itself
    const W = m.mass * G;
    const heavy = m.style !== 'fly' ? 0 : easy ? clamp((c.pitch * 3 + (level === 0 ? -1 : 0) - s.v.y) * 0.08, -0.2, 0.2) * W : c.pitch * 0.05 * W;
    pushWorld(0, by, bz, 0, Math.min(b.lift, W * 0.985) * thin + heavy, 0);
    const bx = vx - wz * by;
    const bv = vy;
    const bw = vz + wx * by;
    const kb = 0.5 * RHO * b.drag * (V + 0.4);
    push(0, by, bz, -bx * kb * 7, -bv * kb * 9, -bw * kb);
    My -= wy * kb * 40;
    Mx -= wx * kb * 40;
  }

  // ---- wheels
  const sinY = R[6];
  const cosY = R[8];
  const flat = Math.hypot(sinY, cosY) || 1;
  const hx = sinY / flat;
  const hz = cosY / flat;
  const cgx = s.p.x + R[3] * cy + R[6] * cz;
  const cgy = s.p.y + R[4] * cy + R[7] * cz;
  const cgz = s.p.z + R[5] * cy + R[8] * cz;
  const limit = Math.atan((G * 0.9 * k.base) / Math.max(1, vz * vz)) * (easy ? 1.05 : 1.4);
  // (a boat's rudder: large at walking pace, a touch at full speed)
  const lock = x.wet > 0 ? 0.6 / (1 + (vz / 16) ** 2) : Math.min(k.maxSteer, Math.max(k.maxSteer * 0.05, limit));
  x.steer += clamp(cmd.steer * lock - x.steer, -1.6 * h, 1.6 * h);
  const turnR = Math.abs(x.steer) > 1e-4 ? k.base / Math.tan(x.steer) : 0;
  let touching = 0;
  let impact = 0;
  let scrape = 0;
  let onDrive = 0;
  for (let i = 0; i < m.wheels.length; i++) if (m.wheels[i].drive && x.wheels[i].load > 0) onDrive++;
  // pulling force of the driven wheels: the power, at most what makes 0.7 g
  if (x.drowned > 0) cmd.gas = 0;
  const cut = cmd.gas < 0 ? clamp(1 + (vz + 5) / 1, 0, 1) : 1;
  const pull = onDrive ? (cmd.gas * cut * Math.min(m.wheelPower / Math.max(1.5, Math.abs(vz)), m.mass * 7)) / onDrive : 0;
  for (let i = 0; i < m.wheels.length; i++) {
    const w = m.wheels[i];
    const st = x.wheels[i];
    st.load = 0;
    st.spin = 0;
    st.travel = 0;
    if (w.retract && s.gear < 0.5) continue;
    const bx = w.x;
    const by = w.r - cy;
    const bz = w.z - cz;
    const px = cgx + R[0] * bx + R[3] * by + R[6] * bz;
    const py = cgy + R[1] * bx + R[4] * by + R[7] * bz;
    const pz = cgz + R[2] * bx + R[5] * by + R[8] * bz;
    if (py - w.r > g0 + 2.5) {
      st.omega *= 0.995;
      continue;
    }
    const gnd = world.ground(px, pz, py + 0.3);
    const pen = gnd + w.r - py;
    if (pen <= 0) {
      st.travel = -Math.min(0.08, -pen);
      st.omega *= 0.995;
      continue;
    }
    if (pen > w.r * 0.6 + WALL * 0.6 && gnd > g0 + WALL) {
      wall(m, s, px - cgx, pz - cgz, h);
      st.load = 0;
      continue;
    }
    // the contact point, from the centre of gravity, in the world's axes
    const rx = px - cgx;
    const ry = py - w.r - cgy + pen;
    const rz = pz - cgz;
    // body turning in the world's axes
    const ox = R[0] * wx + R[3] * wy + R[6] * wz;
    const oy = R[1] * wx + R[4] * wy + R[7] * wz;
    const oz = R[2] * wx + R[5] * wy + R[8] * wz;
    const cvx = s.v.x + oy * rz - oz * ry;
    const cvy = s.v.y + oz * rx - ox * rz;
    const cvz = s.v.z + ox * ry - oy * rx;
    const nl = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    const vn = (cvy - gx * cvx - gz * cvz) * nl;
    if (x.air > 0.3) impact = Math.max(impact, -vn);
    const stop = Math.max(0, pen - w.r * 0.55);
    const N = clamp(w.k * pen + stop * w.k * 6 - w.c * vn, 0, w.k * 2.5);
    st.load = N;
    st.travel = Math.min(pen, w.r * 0.6);
    touching++;
    // which way it rolls
    const psi = !w.steer ? 0 : turnR ? -Math.atan((w.z - k.fixedZ) / (turnR + w.x)) : 0;
    const cs = Math.cos(psi);
    const sn = Math.sin(psi);
    const fx = hx * cs + hz * sn;
    const fz = hz * cs - hx * sn;
    const vf = cvx * fx + cvz * fz;
    const vl = cvx * fz - cvz * fx; // to its left
    const wetGrip = world.water?.(px, pz) ? 0.6 : 1;
    const grip = w.mu * wetGrip * (world.grip?.(px, pz, w.offroad) ?? 1) * (easy ? 1.15 : 1);
    const fmax = grip * N;
    const alpha = Math.atan2(vl, Math.max(Math.abs(vf), 1.6));
    let fl = -Math.sign(alpha) * fmax * lateralCurve(Math.abs(alpha) / w.peak, w.slide);
    let fd = w.drive ? pull : 0;
    if (Math.abs(fd) > fmax) {
      st.spin = Math.min(1.5, Math.abs(fd) / Math.max(1, fmax) - 1);
      fd = Math.sign(fd) * fmax * (easy ? 0.95 : w.slide);
    }
    const room = Math.sqrt(Math.max(0, fmax * fmax - fd * fd));
    fl = clamp(fl, -room, room);
    let fb = Math.min(room, cmd.brake * fmax * 0.85 + w.roll * N * (world.rolling?.(px, pz, w.offroad) ?? 1));
    // (friction never pushes back past standstill)
    const share = Math.max(m.mass / Math.max(3, m.wheels.length), N / G) / h;
    fb = Math.min(fb, Math.abs(vf) * share * 0.5);
    fl = clamp(fl, -Math.abs(vl) * share * 0.5, Math.abs(vl) * share * 0.5);
    const along = fd - Math.sign(vf) * fb;
    const tx = fx * along + fz * fl;
    const tz = fz * along - fx * fl;
    // (body axes of the contact point)
    const qx = R[0] * rx + R[1] * ry + R[2] * rz;
    const qy = R[3] * rx + R[4] * ry + R[5] * rz;
    const qz = R[6] * rx + R[7] * ry + R[8] * rz;
    pushWorld(qx, qy, qz, tx - gx * nl * N, nl * N + (tx * gx + tz * gz), tz - gz * nl * N);
    st.omega = (vf + Math.sign(fd || 1) * st.spin * 6) / w.r;
  }

  // ---- everything else that can scrape
  for (const b of m.bumps) {
    const bx = b.x;
    const by = b.y - cy;
    const bz = b.z - cz;
    const py = cgy + R[1] * bx + R[4] * by + R[7] * bz;
    if (py > g0 + 2.5) continue;
    const px = cgx + R[0] * bx + R[3] * by + R[6] * bz;
    const pz = cgz + R[2] * bx + R[5] * by + R[8] * bz;
    const gnd = world.ground(px, pz, py + 0.5);
    const pen = gnd - py;
    if (pen <= 0) continue;
    if (pen > WALL && gnd > g0 + WALL) {
      wall(m, s, px - cgx, pz - cgz, h);
      scrape = Math.max(scrape, Math.hypot(s.v.x, s.v.z) * 0.6);
      continue;
    }
    const ox = R[0] * wx + R[3] * wy + R[6] * wz;
    const oy = R[1] * wx + R[4] * wy + R[7] * wz;
    const oz = R[2] * wx + R[5] * wy + R[8] * wz;
    const rx = px - cgx;
    const ry = py - cgy;
    const rz = pz - cgz;
    const cvx = s.v.x + oy * rz - oz * ry;
    const cvy = s.v.y + oz * rx - ox * rz;
    const cvz = s.v.z + ox * ry - oy * rx;
    const soft = b.part === 'skid' || b.part === 'float';
    if (soft) {
      if (x.air > 0.3) impact = Math.max(impact, -cvy);
    } else scrape = Math.max(scrape, -cvy, Math.hypot(cvx, cvz) * 0.25);
    const N = clamp(m.mass * (420 * pen - 16 * cvy), 0, m.mass * 45);
    const vh = Math.hypot(cvx, cvz);
    const f = Math.min(b.mu * N, (vh * m.mass * 0.25) / h);
    touching++;
    pushWorld(bx, by, bz, vh > 1e-4 ? (-cvx / vh) * f : 0, N, vh > 1e-4 ? (-cvz / vh) * f : 0);
  }

  // ---- the water
  let wet = 0;
  if (m.buoys.length && water) {
    let vol = 0;
    let all = 0;
    for (const b of m.buoys) {
      const bx = b.x;
      const by = b.y - cy;
      const bz = b.z - cz;
      const px = cgx + R[0] * bx + R[3] * by + R[6] * bz;
      const py = cgy + R[1] * bx + R[4] * by + R[7] * bz;
      const pz = cgz + R[2] * bx + R[5] * by + R[8] * bz;
      all += b.area * b.h;
      const l = world.level!(px, pz);
      if (!l) continue;
      // (upside down the hull is the other way up: its middle counts)
      const deep = R[4] >= 0 ? l.level + Math.sin(s.phaseT * 1.7 + pz * 0.6) * 0.02 - py : l.level - (py - b.h * -R[4]);
      if (deep <= 0) continue;
      const f = Math.min(1, deep / b.h);
      vol += b.area * b.h * f;
      const ax = vx + wy * bz - wz * by;
      const ay = vy + wz * bx - wx * bz;
      const az = vz + wx * by - wy * bx;
      // buoyancy at the middle of what is under water
      pushWorld(bx, by + (b.h * f) / 2, bz, 0, RHO_WATER * G * b.area * b.h * f, 0);
      push(bx, by, bz, 0, -RHO_WATER * b.area * f * (0.7 * ay + 0.5 * ay * Math.abs(ay)), 0);
      // meeting the water: the bow, the skin, the sides
      const cross = (b.area * b.h * f) / b.len;
      const skin = 0.0022 * RHO_WATER * b.area * (1 + (2 * b.h * f * b.len) / b.area) * Math.min(1, f * 4);
      push(bx, by + b.h * f * 0.3, bz, 0, 0, -Math.abs(az) * az * (skin + 0.5 * RHO_WATER * cross * b.blunt * 0.42) - az * 1.5 * b.area);
      const sideA = b.h * f * b.len * 0.5;
      push(bx, by + b.h * f * 0.4, bz, -RHO_WATER * sideA * (0.6 * ax * Math.abs(ax) + 0.45 * ax * Math.abs(az) + 0.15 * ax), 0, 0);
      // a bottom that meets the water at an angle is lifted: planing
      const nw = 1 / Math.sqrt(1 + b.rise * b.rise);
      const into = (-ay + b.rise * az) * nw;
      if (into > 0 && az > 1) {
        const P = 0.5 * RHO_WATER * 0.62 * az * into * b.area * Math.min(1, deep / 0.08);
        push(bx, by, bz, 0, P * nw, -P * b.rise * nw);
      }
    }
    wet = all > 0 ? vol / all : 0;
    if (vol > 0) {
      const carried = clamp((vol * RHO_WATER) / m.mass, 0, 1);
      // the hill of water a slow hull pushes ahead of itself
      const fr = Math.abs(vz) / Math.sqrt(G * Math.max(1, m.design.body.len));
      push(0, 0.1 - cy, 0, 0, 0, -Math.sign(vz) * m.mass * G * carried * 0.06 * smooth(0.22, 0.5, fr));
      // a rudder in the water (outboards turn their propeller as well)
      const zr = -m.design.body.len / 2 - cz;
      const f = 0.5 * RHO_WATER * vz * Math.abs(vz) * 0.035 * Math.min(1, wet * 6) * Math.sin(x.steer * 1.2);
      push(0, -cy + 0.1, zr, clamp(f, -m.mass * 4, m.mass * 4), 0, 0);
      if (m.sail) {
        const sail = m.sail;
        const w2 = 0.5 * RHO * WIND.speed * WIND.speed * sail.area;
        const heading = Math.atan2(R[6], R[8]);
        const pow = sailFactor(heading, WIND.yaw) * (m.style === 'drive' ? clamp(0.25 + cmd.gas, 0, 1) : 1);
        const across = Math.sin(WIND.yaw - heading);
        push(0, sail.y - cy, sail.z - cz, w2 * pow * across * 0.45, 0, w2 * pow * 1.1);
      }
    }
  }
  x.wet = wet;
  // ---- deep under water: no air for the engine, and water is 800 times heavier than air
  if (water && !k.floats) {
    const deep = clamp((water.level - (cgy - 0.25)) / 0.6, 0, 1);
    if (deep > 0) {
      const f = 0.5 * RHO_WATER * deep;
      push(0, 0, 0, -vx * Math.abs(vx) * f * m.drag.side, -vy * Math.abs(vy) * f * m.drag.top, -vz * Math.abs(vz) * f * Math.max(0.6, m.drag.front * 1.6));
      // (metal and people push a little water away too)
      pushWorld(0, 0.2, 0, 0, m.mass * G * 0.35 * deep, 0);
      Mx -= wx * m.I.pitch * 3 * deep;
      My -= wy * m.I.yaw * 3 * deep;
      Mz -= wz * m.I.roll * 3 * deep;
    }
    if (deep > 0.8) x.drowned = 1;
  } else x.drowned = 0;

  // ---- gravity, and moving on
  const im = 1 / m.mass;
  const ax = (R[0] * Fx + R[3] * Fy + R[6] * Fz) * im;
  const ay = (R[1] * Fx + R[4] * Fy + R[7] * Fz) * im - G;
  const az = (R[2] * Fx + R[5] * Fy + R[8] * Fz) * im;
  s.v.x += clamp(ax, -400, 400) * h;
  s.v.y += clamp(ay, -400, 400) * h;
  s.v.z += clamp(az, -400, 400) * h;
  const I = m.I;
  const gyX = (I.roll - I.yaw) * wy * wz;
  const gyY = (I.pitch - I.roll) * wz * wx;
  const gyZ = (I.yaw - I.pitch) * wx * wy;
  const nwx = clamp(wx + ((Mx - gyX) / I.pitch) * h, -9, 9);
  const nwy = clamp(wy + ((My - gyY) / I.yaw) * h, -9, 9);
  const nwz = clamp(wz + ((Mz - gyZ) / I.roll) * h, -12, 12);
  s.rate.y = -nwx;
  s.rate.z = -nwy;
  s.rate.x = nwz;
  // turn about the centre of gravity
  const half = h / 2;
  const { x: qx, y: qy, z: qz, w: qw } = s.q;
  s.q.x += (qw * nwx + qy * nwz - qz * nwy) * half;
  s.q.y += (qw * nwy + qz * nwx - qx * nwz) * half;
  s.q.z += (qw * nwz + qx * nwy - qy * nwx) * half;
  s.q.w += (-qx * nwx - qy * nwy - qz * nwz) * half;
  const ql = 1 / Math.hypot(s.q.x, s.q.y, s.q.z, s.q.w);
  s.q.x *= ql;
  s.q.y *= ql;
  s.q.z *= ql;
  s.q.w *= ql;
  rotation(s);
  s.p.x = cgx + s.v.x * h - (R[3] * cy + R[6] * cz);
  s.p.y = cgy + s.v.y * h - (R[4] * cy + R[7] * cz);
  s.p.z = cgz + s.v.z * h - (R[5] * cy + R[8] * cz);
  // (it can never fall through the ground)
  if (s.p.y < g0 - 3) {
    s.p.y = g0;
    s.v.y = Math.max(0, s.v.y);
  }

  // ---- what it is doing
  const wasAir = x.air;
  const contact = touching > 0 || wet > 0.02;
  let event: FlightEvent | null = null;
  const speed = Math.hypot(s.v.x, s.v.z);
  if (contact) {
    if (wasAir > 0.3) event = { kind: impact > 5.5 || scrape > 3.5 ? 'hard' : 'touchdown', impact: Math.max(impact, scrape, 0), speed };
    else if (scrape > 5 && s.phaseT > 0.6) event = { kind: 'hard', impact: scrape, speed };
    if (event) s.phaseT = 0;
    x.air = 0;
    x.ground += h;
  } else {
    x.air += h;
    if (wasAir <= 0.3 && x.air > 0.3) {
      if (x.ground > 0.3) event = { kind: 'liftoff', impact: 0, speed };
      x.ground = 0;
    }
  }
  s.onGround = contact || x.air < 0.12;
  s.groundY = under;
  const lying = R[4] < 0.35 && contact && speed < 3;
  x.over = lying ? x.over + h : 0;
  s.heading = Math.atan2(R[6], R[8]);
  s.aileron = x.dr;
  s.elevator = x.dp;
  s.rudder = x.dy;
  s.flaps = 0;
  if (m.wheels.some((w) => w.retract)) s.gear = ease(s.gear, agl > 25 && V > k.vStall * 1.25 && s.v.y > -5 ? 0 : agl < 45 || V < k.vStall * 1.2 ? 1 : s.gear, 0.7, h);
  else s.gear = 1;
  return event;
}

/** Stand it on its wheels (floats, skids) at a place, at rest. */
export function settleCraft(m: CraftModel, s: FlightState): void {
  s.craft = newCraftState(m);
}
