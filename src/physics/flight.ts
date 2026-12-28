/**
 * Flight model of the aircraft (aeroplanes and helicopters) – pure: no three.js, no DOM, unit tested.
 *
 * Frames: world x / z = plan x / y, +y up (meters, m/s). The body of an aircraft is the catalog frame:
 * +Z forward (the nose), +Y up, +X = the aircraft's LEFT (the frame `holder.quaternion` takes). Pilot
 * terms: pitch +1 = nose up (the "Down" arrow, flight-sim convention), roll +1 = right wing down, yaw +1
 * = nose right (X). `power` is the engine / collective level 0…5 (0 = idle).
 *
 * Aeroplanes: thrust from the power level (spooling up and down like a piston engine or a jet), lift
 * from the speed and the angle of attack with a soft stall (lift falls away, drag rises, the nose drops),
 * induced and parasitic drag (`cd0` is worked out so that the top speed is the catalog's), a side force
 * and weathervane stability (the nose follows the flight path, banking turns the aircraft), ground roll
 * on the wheels (rolling friction, brakes, nose-wheel steering, rotation on the runway, lift-off when the
 * wings carry the weight), touch-downs (soft, bouncy or hard – never a wreck: kid-friendly).
 * Helicopters: the collective sets the rotor thrust (level 3 ≈ hover; ground effect near the ground),
 * the cyclic tilts the rotor disc and the thrust pushes the helicopter that way, the tail rotor yaws it,
 * a banked helicopter in forward flight turns; skids on the ground.
 * The 'easy' assist: aeroplanes level their wings and hold their altitude when the stick is let go, keep
 * out of the stall and steer on the ground with the arrows; helicopters hold a hover (the collective
 * levels become climb / descent rates, the cyclic brakes the drift when let go) and settle softly.
 */

import type { CraftModel } from '../craft/model';
import { stepCraft, type CraftState } from '../craft/sim';

export type FlightAssist = 'easy' | 'realistic';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const GRAVITY = 9.81;
const RHO = 1.225;

/** Catalog description of an aeroplane (see `planeParams` for the derived numbers). */
export interface PlaneSpec {
  kind: 'plane';
  /** kg (with the pilot) */
  mass: number;
  /** wing area, m² */
  wing: number;
  /** lift slope per radian of angle of attack and lift at zero angle */
  clAlpha?: number;
  cl0?: number;
  /** critical angle of attack, rad (stall) */
  stall?: number;
  /** extra lift coefficient of the flaps (lowered automatically when slow) */
  flaps?: number;
  /** static thrust at full power, N */
  thrust: number;
  /** level top speed at full power, m/s */
  vMax: number;
  /** jet engines: slow to spool, thrust hardly falls with speed */
  jet?: boolean;
  /** roll / pitch / yaw rates at full deflection and cruising speed, rad/s */
  roll: number;
  pitch: number;
  yaw: number;
  /** distance nose wheel – main wheels, m */
  wheelbase: number;
  /** largest nose-up angle on the ground before the tail touches, rad */
  tailStrike?: number;
  /** may roll all the way round / loop with the easy assist too */
  aerobatic?: boolean;
  /** floats: lands on water too */
  floats?: boolean;
  /** the landing gear folds away in flight */
  retract?: boolean;
}

/** Catalog description of a helicopter. */
export interface HeliSpec {
  kind: 'helicopter';
  mass: number;
  /** largest tilt of the rotor disc (cyclic), rad */
  maxTilt: number;
  /** yaw rate at full pedal, rad/s */
  yaw: number;
  /** top speed in forward flight, m/s */
  vMax: number;
  /** main rotor radius, m */
  rotor: number;
  /** strongest climb at full collective, m/s (easy assist) */
  climb: number;
}

/**
 * A player's own design (`src/craft/`): no table of numbers but the model worked out from its parts, moved by
 * `craft/sim.ts`. `vMax`: about how fast it gets, m/s (the dial's range).
 */
export interface CraftSpec {
  kind: 'craft';
  mass: number;
  vMax: number;
  model: CraftModel;
}

export type AircraftSpec = PlaneSpec | HeliSpec | CraftSpec;

export interface PlaneParams extends Required<Omit<PlaneSpec, 'floats' | 'retract' | 'aerobatic' | 'jet'>> {
  jet: boolean;
  aerobatic: boolean;
  floats: boolean;
  retract: boolean;
  /** derived: parasitic drag coefficient (top speed = vMax) */
  cd0: number;
  /** induced drag factor */
  k: number;
  /** stall speed clean / with flaps, m/s */
  vStall: number;
  vStallFlaps: number;
  /** speed where the controls have full authority, m/s */
  vRef: number;
  /** rotation speed on the runway, m/s */
  vRotate: number;
  /** throttle time constant, s */
  spool: number;
}

export interface HeliParams extends HeliSpec {
  /** horizontal drag: linear and quadratic coefficients (1/s, 1/m) */
  dragLin: number;
  dragQuad: number;
  /** rotor spin-up time, s */
  spool: number;
}

export type FlightParams = PlaneParams | HeliParams | CraftSpec;

/** thrust left at speed v of a propeller (falls with speed) or a jet (nearly constant) */
function thrustFactor(p: Pick<PlaneParams, 'jet' | 'vMax'>, v: number): number {
  if (p.jet) return Math.max(0.2, 1 - 0.22 * (v / p.vMax));
  const r = v / (p.vMax * 1.32);
  return Math.max(0, 1 - r * r);
}

export function planeParams(s: PlaneSpec): PlaneParams {
  const clAlpha = s.clAlpha ?? 5.2;
  const cl0 = s.cl0 ?? 0.25;
  const stall = s.stall ?? 0.27;
  const flaps = s.flaps ?? 0.5;
  const k = 0.055;
  const w = s.mass * GRAVITY;
  const clMax = cl0 + clAlpha * stall;
  // cd0: at the top speed (full power, level) thrust = drag
  const q = 0.5 * RHO * s.vMax * s.vMax;
  const cl = w / (q * s.wing);
  const thrustAtMax = s.thrust * thrustFactor({ jet: !!s.jet, vMax: s.vMax }, s.vMax);
  const cd0 = Math.max(0.012, thrustAtMax / (q * s.wing) - k * cl * cl);
  const vStall = Math.sqrt((2 * w) / (RHO * s.wing * clMax));
  const vStallFlaps = Math.sqrt((2 * w) / (RHO * s.wing * (clMax + flaps)));
  return {
    kind: 'plane',
    mass: s.mass,
    wing: s.wing,
    clAlpha,
    cl0,
    stall,
    flaps,
    thrust: s.thrust,
    vMax: s.vMax,
    jet: !!s.jet,
    roll: s.roll,
    pitch: s.pitch,
    yaw: s.yaw,
    wheelbase: s.wheelbase,
    tailStrike: s.tailStrike ?? 0.2,
    aerobatic: !!s.aerobatic,
    floats: !!s.floats,
    retract: !!s.retract,
    cd0,
    k,
    vStall,
    vStallFlaps,
    vRef: vStall * 1.6,
    vRotate: vStallFlaps * 1.05,
    spool: s.jet ? 2.6 : 0.7,
  };
}

export function heliParams(s: HeliSpec): HeliParams {
  const dragLin = 0.05;
  const dragQuad = Math.max(0.0005, (GRAVITY * Math.tan(s.maxTilt) - dragLin * s.vMax) / (s.vMax * s.vMax));
  return { ...s, dragLin, dragQuad, spool: 3.2 };
}

export function flightParams(s: AircraftSpec): FlightParams {
  return s.kind === 'plane' ? planeParams(s) : s.kind === 'craft' ? s : heliParams(s);
}

// ---- small vector / quaternion helpers --------------------------------------------------------

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.sqrt(dot(a, a));
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** rotate vector `v` (body) by quaternion `q` into `out` (world) */
export function rotate(q: Quat, v: Vec3, out: Vec3 = v3()): Vec3 {
  const { x, y, z } = v;
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  out.x = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
  out.y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
  out.z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
  return out;
}

function quatMul(a: Quat, b: Quat, out: Quat): Quat {
  const x = a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y;
  const y = a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z;
  const z = a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x;
  const w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  out.x = x;
  out.y = y;
  out.z = z;
  out.w = w;
  return out;
}

function normalizeQuat(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  q.x /= l;
  q.y /= l;
  q.z /= l;
  q.w /= l;
  return q;
}

/**
 * Orientation from plan heading (rotation.y), pitch (nose up positive) and bank (right wing down
 * positive) – three's Euler order 'YXZ' with x = −pitch, y = heading, z = bank.
 */
export function quatFromAttitude(heading: number, pitch: number, bank: number, out: Quat = { x: 0, y: 0, z: 0, w: 1 }): Quat {
  const c1 = Math.cos(-pitch / 2);
  const c2 = Math.cos(heading / 2);
  const c3 = Math.cos(bank / 2);
  const s1 = Math.sin(-pitch / 2);
  const s2 = Math.sin(heading / 2);
  const s3 = Math.sin(bank / 2);
  out.x = s1 * c2 * c3 + c1 * s2 * s3;
  out.y = c1 * s2 * c3 - s1 * c2 * s3;
  out.z = c1 * c2 * s3 - s1 * s2 * c3;
  out.w = c1 * c2 * c3 + s1 * s2 * s3;
  return out;
}

const AX = v3(1, 0, 0);
const AY = v3(0, 1, 0);
const AZ = v3(0, 0, 1);

/** Heading (plan, like rotation.y), pitch (nose up +) and bank (right wing down +) of an orientation. */
export function attitudeOf(q: Quat): { heading: number; pitch: number; bank: number } {
  const f = rotate(q, AZ);
  const l = rotate(q, AX);
  const u = rotate(q, AY);
  const pitch = Math.asin(clamp(f.y, -1, 1));
  // (looking straight up or down: the heading of the belly / back)
  const heading = Math.abs(f.y) < 0.999 ? Math.atan2(f.x, f.z) : Math.atan2(-u.x * Math.sign(f.y), -u.z * Math.sign(f.y));
  const bank = Math.atan2(l.y, u.y);
  return { heading, pitch, bank };
}

// ---- state ------------------------------------------------------------------------------------

export interface FlightControls {
  /** +1 nose up / pull back (Down arrow), −1 nose down */
  pitch: number;
  /** +1 roll right */
  roll: number;
  /** +1 nose right (X), −1 left (Z) */
  yaw: number;
  /** engine power / collective level 0…5 */
  power: number;
  /** wheel brakes (on the ground) */
  brake: boolean;
}

export interface FlightState {
  /** origin of the aircraft (bottom of the wheels / skids, footprint centre), world */
  p: Vec3;
  /** velocity, world, m/s */
  v: Vec3;
  /** orientation (body → world) */
  q: Quat;
  /** pilot-term rates: roll (right +), pitch (nose up +), yaw (nose right +), rad/s */
  rate: Vec3;
  /** engine thrust / collective actually delivered, 0…1 of full */
  throttle: number;
  /** propeller / rotor speed 0…1 */
  rpm: number;
  onGround: boolean;
  /** height of the ground (or roof, deck, water) under the aircraft */
  groundY: number;
  /** angle of attack and sideslip, rad; airspeed m/s */
  alpha: number;
  beta: number;
  airspeed: number;
  /** 0…1 how deep in the stall */
  stall: number;
  /** control surface deflections for the visuals, −1…1 (aileron + = right wing down) */
  aileron: number;
  elevator: number;
  rudder: number;
  /** 0…1 flaps lowered */
  flaps: number;
  /** 1 = landing gear down */
  gear: number;
  /** helicopters: rotor-disc tilt targets live here (pitch nose up +, bank right +) */
  tilt: { pitch: number; bank: number };
  /** heading kept explicitly by helicopters */
  heading: number;
  /** seconds since touchdown / lift-off */
  phaseT: number;
  /** a player's own design: its engines, wheels and trim (`craft/sim.ts`) */
  craft?: CraftState;
}

export function newFlightState(x: number, y: number, z: number, heading: number): FlightState {
  return {
    p: v3(x, y, z),
    v: v3(),
    q: quatFromAttitude(heading, 0, 0),
    rate: v3(),
    throttle: 0,
    rpm: 0,
    onGround: true,
    groundY: y,
    alpha: 0,
    beta: 0,
    airspeed: 0,
    stall: 0,
    aileron: 0,
    elevator: 0,
    rudder: 0,
    flaps: 0,
    gear: 1,
    tilt: { pitch: 0, bank: 0 },
    heading,
    phaseT: 0,
  };
}

/** What lies under the aircraft. */
export interface FlightWorld {
  /** height of the highest ground / roof / deck at (x, z) that is not above `y` (+ a little) */
  ground(x: number, z: number, y: number): number;
  /** is there water at (x, z)? (floats land there, wheels splash and stop) */
  water?(x: number, z: number): boolean;
  /** the water's surface at (x, z); `ground` is then its bed (players' own designs: they float or sink) */
  level?(x: number, z: number): { level: number } | null;
  /** grip and rolling resistance of the ground compared with asphalt, for tyres of that much tread (0…1) */
  grip?(x: number, z: number, offroad: number): number;
  rolling?(x: number, z: number, offroad: number): number;
}

export type FlightEventKind = 'liftoff' | 'touchdown' | 'bounce' | 'hard';

export interface FlightEvent {
  kind: FlightEventKind;
  /** vertical speed into the ground, m/s */
  impact: number;
  /** horizontal speed, m/s */
  speed: number;
}

// ---- aeroplanes -------------------------------------------------------------------------------

const tmpF = v3();
const tmpU = v3();
const tmpL = v3();
const tmpQ: Quat = { x: 0, y: 0, z: 0, w: 1 };

/** Lift coefficient at angle of attack `a` (soft stall: lift falls away past the critical angle). */
export function liftCoefficient(p: Pick<PlaneParams, 'cl0' | 'clAlpha' | 'stall'>, a: number, flaps = 0): { cl: number; stall: number } {
  const lin = p.cl0 + flaps + p.clAlpha * a;
  const crit = p.cl0 + flaps + p.clAlpha * p.stall;
  if (a <= p.stall) {
    // negative stall (pushing over hard) is just as soft
    const low = -p.stall * 0.9;
    if (a < low) {
      const s = smoothstep(low, low - 0.25, a);
      return { cl: (p.cl0 + flaps + p.clAlpha * low) * (1 - 0.45 * s), stall: s };
    }
    return { cl: lin, stall: 0 };
  }
  const s = smoothstep(p.stall, p.stall + 0.22, a);
  return { cl: crit * (1 - 0.42 * s), stall: s };
}

/** rotate the orientation by the pilot-term rates over dt (body frame) */
function integrateRates(s: FlightState, dt: number): void {
  // body axes: X = left, Y = up, Z = forward → nose up = −X, yaw right = −Y, roll right = +Z
  const wx = -s.rate.y;
  const wy = -s.rate.z;
  const wz = s.rate.x;
  const ang = Math.hypot(wx, wy, wz) * dt;
  if (ang < 1e-9) return;
  const k = Math.sin(ang / 2) / (ang / dt);
  tmpQ.x = wx * k;
  tmpQ.y = wy * k;
  tmpQ.z = wz * k;
  tmpQ.w = Math.cos(ang / 2);
  quatMul(s.q, tmpQ, s.q);
  normalizeQuat(s.q);
}

function approach(cur: number, target: number, rate: number, dt: number): number {
  return cur + (target - cur) * Math.min(1, rate * dt);
}

/** easy assist: flight-path angle (rad) an aeroplane settles on with the stick let go, by power level */
/**
 * Thin air: engines and rotors lose their power high up, a soft ceiling (≈ 800–1000 m) that keeps the
 * neighborhood in view (and the world's edge below the haze).
 */
export const CEILING = { from: 600, to: 1150 } as const;
export function airPower(y: number): number {
  return 1 - smoothstep(CEILING.from, CEILING.to, y);
}

export const EASY_PATH = [-0.1, -0.07, -0.035, 0, 0.05, 0.09] as const;

/** Advance an aeroplane by dt seconds. Returns a touch-down / lift-off event, if any. */
export function stepPlane(p: PlaneParams, s: FlightState, c: FlightControls, world: FlightWorld, assist: FlightAssist, dt: number): FlightEvent | null {
  const easy = assist === 'easy';
  const m = p.mass;
  const level = clamp(Math.round(c.power), 0, 5);
  // engine: idle at 0, full at 5
  const want = level / 5;
  s.throttle = approach(s.throttle, want, 1 / p.spool, dt);
  s.rpm = approach(s.rpm, s.throttle > 0.001 || level > 0 ? 0.25 + 0.75 * s.throttle : 0.18, p.jet ? 0.6 : 2.5, dt);
  s.phaseT += dt;

  const f = rotate(s.q, AZ, tmpF);
  const u = rotate(s.q, AY, tmpU);
  const l = rotate(s.q, AX, tmpL);
  const V = len(s.v);
  s.airspeed = V;
  const vf = dot(s.v, f);
  const vu = dot(s.v, u);
  const vl = dot(s.v, l);
  const alpha = V > 1 ? Math.atan2(-vu, Math.max(0.1, vf)) : 0;
  const beta = V > 1 ? Math.asin(clamp(vl / V, -1, 1)) : 0;
  s.alpha = alpha;
  s.beta = beta;
  const qbar = 0.5 * RHO * V * V;
  const qRef = 0.5 * RHO * p.vRef * p.vRef;
  const eff = clamp(qbar / qRef, 0, 1.25);
  // flaps come down by themselves when slow (and stay up for jets in cruise)
  s.flaps = approach(s.flaps, V < p.vStall * 1.5 ? 1 : 0, 0.8, dt);
  const flapCl = p.flaps * s.flaps;
  const { cl, stall } = liftCoefficient(p, alpha, flapCl);
  s.stall = stall;

  // forces (world)
  let fx = 0;
  let fy = -m * GRAVITY;
  let fz = 0;
  const thrust = p.thrust * s.throttle * thrustFactor(p, Math.max(0, vf)) * airPower(s.p.y);
  fx += f.x * thrust;
  fy += f.y * thrust;
  fz += f.z * thrust;
  if (V > 0.5) {
    const vx = s.v.x / V;
    const vy = s.v.y / V;
    const vz = s.v.z / V;
    // lift: perpendicular to the flight path, in the plane of the wings' up
    const ud = u.x * vx + u.y * vy + u.z * vz;
    let lx = u.x - ud * vx;
    let ly = u.y - ud * vy;
    let lz = u.z - ud * vz;
    const ll = Math.hypot(lx, ly, lz) || 1;
    lx /= ll;
    ly /= ll;
    lz /= ll;
    const L = qbar * p.wing * cl;
    fx += lx * L;
    fy += ly * L;
    fz += lz * L;
    const cd = p.cd0 + p.k * cl * cl + 0.5 * stall + 0.025 * s.flaps + (p.retract ? 0.012 * s.gear : 0);
    const D = qbar * p.wing * cd;
    fx -= vx * D;
    fy -= vy * D;
    fz -= vz * D;
    // side force against sideslip
    const S = qbar * p.wing * 0.9 * beta;
    fx -= l.x * S;
    fy -= l.y * S;
    fz -= l.z * S;
  }

  const att = attitudeOf(s.q);
  let event: FlightEvent | null = null;

  if (s.onGround) {
    // ---- rolling on the wheels: heading from the nose wheel, no sideways slip, pitch only by rotation
    const hdg = att.heading;
    const fh = { x: Math.sin(hdg), z: Math.cos(hdg) };
    let speed = s.v.x * fh.x + s.v.z * fh.z;
    const water = !!world.water?.(s.p.x, s.p.z);
    // forward forces: thrust and drag along the heading, rolling friction and brakes
    const along = fx * fh.x + fz * fh.z;
    const rollMu = water ? (p.floats ? 0.08 : 0.5) : 0.025;
    const autoBrake = easy && level === 0 && Math.abs(speed) < p.vStall;
    const brakeMu = c.brake || autoBrake ? (water ? 0.15 : 0.55) : 0;
    const normal = Math.max(0, m * GRAVITY - Math.max(0, fy + m * GRAVITY));
    const fric = (rollMu + brakeMu) * normal;
    let acc = along / m;
    const dv = acc * dt;
    speed += dv;
    const stop = (fric / m) * dt;
    if (Math.abs(speed) <= stop) speed = 0;
    else speed -= Math.sign(speed) * stop;
    // (no reversing a plane: at most a slow roll back)
    speed = Math.max(-1, speed);
    // nose wheel steering (Z / X, and the arrows with the easy assist), gentler at speed; rudder at speed
    const steerIn = clamp(c.yaw + (easy ? c.roll : 0), -1, 1);
    const steer = steerIn * 0.6 * (1 - 0.75 * smoothstep(3, 25, Math.abs(speed)));
    let yawRate = (-speed / p.wheelbase) * Math.tan(steer);
    yawRate += -c.yaw * p.yaw * 0.35 * eff;
    // rotation: the elevator lifts the nose once fast enough; the nose falls back without it
    let pitch = att.pitch;
    const pitchUp = c.pitch * p.pitch * clamp((speed - p.vRotate * 0.75) / (p.vRotate * 0.3), 0, 1);
    // easy: the nose comes up by itself at rotation speed under full power; realistic: a trimmed aeroplane
    // lifts its nose by itself too, but only well above the rotation speed (and lazily)
    const autoRotate = c.pitch >= -0.05 && (easy ? level >= 4 && speed > p.vRotate : level >= 3 && speed > p.vRotate * 1.25);
    const fall = pitch > 0 && c.pitch <= 0.05 && !autoRotate ? -0.35 : 0;
    pitch = clamp(pitch + (pitchUp + fall) * dt, 0, p.tailStrike);
    const rotateTo = p.tailStrike * (easy ? 0.75 : 0.6);
    if (autoRotate && pitch < rotateTo) pitch = Math.min(rotateTo, pitch + (easy ? 0.15 : 0.08) * dt);
    const heading = hdg + yawRate * dt;
    quatFromAttitude(heading, pitch, 0, s.q);
    s.rate.x = 0;
    s.rate.y = 0;
    s.rate.z = 0;
    s.v.x = Math.sin(heading) * speed;
    s.v.z = Math.cos(heading) * speed;
    s.v.y = 0;
    // lift-off: the wings carry the weight
    const netUp = fy + 0; // includes gravity
    if (netUp > 0.02 * m * GRAVITY && speed > p.vStallFlaps * 0.85) {
      s.onGround = false;
      s.v.y = (netUp / m) * dt;
      s.phaseT = 0;
      event = { kind: 'liftoff', impact: 0, speed };
    }
    s.p.x += s.v.x * dt;
    s.p.z += s.v.z * dt;
    s.p.y += s.v.y * dt;
    const g = world.ground(s.p.x, s.p.z, s.p.y + 0.6);
    if (s.onGround) {
      if (g < s.p.y - 0.4) {
        // rolled off an edge (a roof, a deck): falling
        s.onGround = false;
        s.phaseT = 0;
      } else s.p.y = g;
    }
    s.groundY = g;
    s.aileron = approach(s.aileron, c.roll, 10, dt);
    s.elevator = approach(s.elevator, c.pitch, 10, dt);
    s.rudder = approach(s.rudder, clamp(c.yaw + (easy ? c.roll : 0), -1, 1), 10, dt);
    s.gear = approach(s.gear, 1, 1.5, dt);
    return event;
  }

  // ---- flying
  const vs = s.v.y;
  const gamma = V > 1 ? Math.asin(clamp(vs / V, -1, 1)) : 0;
  // stick → rates (authority grows with the dynamic pressure)
  const auth = Math.max(0.12, Math.min(1.1, eff));
  let rollCmd = c.roll * p.roll * auth;
  let pitchCmd = c.pitch * p.pitch * auth;
  let yawCmd = c.yaw * p.yaw * auth;
  // weathervane: the nose follows the flight path (pitch and yaw), stronger with speed
  // (weaker while the easy assist flies the path: it would fight the altitude hold)
  const trim = 0.035;
  const hold = easy && Math.abs(c.pitch) < 0.05;
  pitchCmd += -(alpha - trim) * (hold ? 0.5 : 2.2) * Math.min(1, eff);
  yawCmd += -beta * 3.0 * Math.min(1, eff);
  // stall: the nose drops, a wing may drop (realistic)
  if (stall > 0) {
    pitchCmd -= stall * 1.4;
    if (!easy) rollCmd += stall * 0.9 * (Math.sin(s.phaseT * 1.7) > 0 ? 1 : -1);
  }
  const bank = att.bank;
  if (easy) {
    // wings level by themselves when the stick is let go
    if (Math.abs(c.roll) < 0.05 && Math.abs(bank) < 2.6) rollCmd += -bank * 1.6;
    // bank limit (not for the aerobatic planes)
    if (!p.aerobatic) {
      const lim = 1.05;
      if (bank > lim && rollCmd > 0) rollCmd = -(bank - lim) * 3;
      if (bank < -lim && rollCmd < 0) rollCmd = -(bank + lim) * 3;
    }
    // let go of the stick: the flight path follows the power – full power climbs, 3 holds the height,
    // less descends gently (and slow means nose down a little)
    if (hold) {
      const slow = smoothstep(p.vStall * 1.35, p.vStall * 1.05, V);
      const target = EASY_PATH[level] - 0.06 * slow;
      pitchCmd += (target - gamma) * 2.4 * Math.min(1, eff) * Math.cos(bank);
      // and pull a little more in a banked turn
      pitchCmd += (1 / Math.max(0.3, Math.cos(bank)) - 1) * 0.35 * Math.min(1, eff);
    }
    // stall protection: never past the critical angle
    const lim = p.stall - 0.08;
    if (alpha > lim) pitchCmd = Math.min(pitchCmd, -(alpha - lim) * 8);
  }
  s.rate.x = approach(s.rate.x, rollCmd, 7, dt);
  s.rate.y = approach(s.rate.y, pitchCmd, 6, dt);
  s.rate.z = approach(s.rate.z, yawCmd, 5, dt);
  integrateRates(s, dt);

  s.v.x += (fx / m) * dt;
  s.v.y += (fy / m) * dt;
  s.v.z += (fz / m) * dt;
  s.p.x += s.v.x * dt;
  s.p.y += s.v.y * dt;
  s.p.z += s.v.z * dt;

  s.aileron = approach(s.aileron, clamp(c.roll, -1, 1), 10, dt);
  s.elevator = approach(s.elevator, clamp(c.pitch, -1, 1), 10, dt);
  s.rudder = approach(s.rudder, clamp(c.yaw, -1, 1), 10, dt);
  const g = world.ground(s.p.x, s.p.z, s.p.y + 0.3);
  s.groundY = g;
  const agl = s.p.y - g;
  // the gear folds away well clear of the ground and comes down for the approach
  if (p.retract) s.gear = approach(s.gear, agl > 40 && vs > -6 && V > p.vStall * 1.3 ? 0 : agl < 60 || V < p.vStall * 1.25 ? 1 : s.gear, 0.6, dt);
  if (s.p.y <= g) event = touchDown(s, g, p.tailStrike, world, p.floats, p.retract && s.gear < 0.5);
  return event;
}

/** Wheels / skids meet the ground (or a roof): land, bounce or – softened for kids – land hard. */
function touchDown(s: FlightState, g: number, tail: number, world: FlightWorld, floats: boolean, belly: boolean): FlightEvent {
  const impact = Math.max(0, -s.v.y);
  const att = attitudeOf(s.q);
  const speed = Math.hypot(s.v.x, s.v.z);
  s.p.y = g;
  const water = !!world.water?.(s.p.x, s.p.z) && !floats;
  // a wingtip or the nose first, or straight down hard: a hard landing (bounce, skid, never a wreck)
  const badAttitude = Math.abs(att.bank) > 0.5 || att.pitch < -0.25 || att.pitch > tail + 0.25;
  const hard = impact > 6 || badAttitude || water || belly;
  const bouncy = !hard && impact > 3.2;
  s.phaseT = 0;
  if (bouncy) {
    s.v.y = impact * 0.35;
    s.p.y = g + 0.02;
    s.v.x *= 0.9;
    s.v.z *= 0.9;
    s.rate.x *= 0.3;
    s.rate.y *= 0.3;
    return { kind: 'bounce', impact, speed };
  }
  s.onGround = true;
  s.v.y = 0;
  const pitch = clamp(att.pitch, 0, tail);
  quatFromAttitude(att.heading, pitch, 0, s.q);
  s.rate.x = 0;
  s.rate.y = 0;
  s.rate.z = 0;
  // keep the speed along the nose (the wheels straighten the aircraft out)
  const along = Math.max(0, s.v.x * Math.sin(att.heading) + s.v.z * Math.cos(att.heading));
  const keep = hard ? 0.45 : 1;
  s.v.x = Math.sin(att.heading) * along * keep;
  s.v.z = Math.cos(att.heading) * along * keep;
  return { kind: hard ? 'hard' : 'touchdown', impact, speed };
}

// ---- helicopters ------------------------------------------------------------------------------

/** collective by level (× weight) for the realistic mode: level 3 hovers */
export const COLLECTIVE = [0, 0.82, 0.93, 1.0, 1.09, 1.2] as const;

/** Advance a helicopter by dt seconds. */
export function stepHeli(p: HeliParams, s: FlightState, c: FlightControls, world: FlightWorld, assist: FlightAssist, dt: number): FlightEvent | null {
  const easy = assist === 'easy';
  const m = p.mass;
  const level = clamp(Math.round(c.power), 0, 5);
  s.phaseT += dt;
  // rotor: spins up with any power, runs down at idle on the ground (keeps turning in the air)
  const spin = level > 0 || !s.onGround ? 1 : 0;
  s.rpm = clamp(s.rpm + (spin ? dt / p.spool : -dt / (p.spool * 2.2)), 0, 1);
  const g = world.ground(s.p.x, s.p.z, s.p.y + 0.3);
  s.groundY = g;
  const agl = Math.max(0, s.p.y - g);
  const ge = 1 + 0.09 * Math.max(0, 1 - agl / (1.6 * p.rotor));
  const tiltCos = Math.cos(s.tilt.pitch) * Math.cos(s.tilt.bank);
  const W = m * GRAVITY;
  let thrust: number;
  if (easy) {
    // the levels are climb / descent rates; 3 holds the height (and lifts off to a hover first)
    const rates = [-3, -2.4, -1.1, 0, p.climb * 0.5, p.climb];
    let vsT = rates[level];
    if (level === 3 && agl < 3) vsT = 1.2;
    // settle softly near the ground
    if (vsT < 0) vsT = Math.max(vsT, -0.6 - agl * 0.35);
    if (level === 0 && s.onGround) vsT = -1;
    const need = (m * (GRAVITY + (vsT - s.v.y) * 2.2)) / Math.max(0.5, tiltCos);
    thrust = clamp(need, 0, 1.45 * W * airPower(s.p.y)) * s.rpm * s.rpm;
    s.throttle = approach(s.throttle, thrust / (1.3 * W), 4, dt);
  } else {
    s.throttle = approach(s.throttle, COLLECTIVE[level], 2.5, dt);
    thrust = W * s.throttle * s.rpm * s.rpm * ge * airPower(s.p.y);
  }

  // cyclic → disc tilt targets
  const hdg = s.heading;
  const fwd = { x: Math.sin(hdg), z: Math.cos(hdg) };
  // (right of the nose = −left = (−cos, sin))
  const right = { x: -Math.cos(hdg), z: Math.sin(hdg) };
  const vF = s.v.x * fwd.x + s.v.z * fwd.z;
  const vR = s.v.x * right.x + s.v.z * right.z;
  let pitchT = c.pitch * p.maxTilt;
  let bankT = c.roll * p.maxTilt * 0.85;
  if (easy) {
    // let go of the cyclic: tilt against the drift until it hovers
    if (Math.abs(c.pitch) < 0.05) pitchT = clamp(vF * 0.07, -p.maxTilt * 0.8, p.maxTilt * 0.8);
    if (Math.abs(c.roll) < 0.05) bankT = clamp(-vR * 0.07, -p.maxTilt * 0.6, p.maxTilt * 0.6);
  }
  if (s.onGround) {
    pitchT = 0;
    bankT = 0;
  }
  const tiltRate = 1.6;
  s.tilt.pitch += clamp(pitchT - s.tilt.pitch, -tiltRate * dt, tiltRate * dt);
  s.tilt.bank += clamp(bankT - s.tilt.bank, -tiltRate * dt, tiltRate * dt);

  // yaw: pedals, and a banked helicopter in forward flight turns
  const vH = Math.hypot(s.v.x, s.v.z);
  let yawRate = -c.yaw * p.yaw;
  if (!s.onGround && vF > 6) yawRate += (-GRAVITY * Math.tan(s.tilt.bank) / Math.max(vF, 10)) * smoothstep(6, 16, vF);
  s.rate.z = approach(s.rate.z, s.onGround && s.rpm < 0.5 ? 0 : -yawRate, 5, dt);
  s.heading += -s.rate.z * dt;
  s.rate.x = 0;
  s.rate.y = 0;
  quatFromAttitude(s.heading, s.tilt.pitch, s.tilt.bank, s.q);

  // thrust along the disc's up
  const u = rotate(s.q, AY, tmpU);
  let ax = (u.x * thrust) / m;
  let ay = (u.y * thrust) / m - GRAVITY;
  let az = (u.z * thrust) / m;
  // drag
  const dH = p.dragLin + p.dragQuad * vH;
  ax -= s.v.x * dH;
  az -= s.v.z * dH;
  ay -= s.v.y * 0.35;
  s.v.x += ax * dt;
  s.v.y += ay * dt;
  s.v.z += az * dt;
  s.airspeed = Math.hypot(s.v.x, s.v.y, s.v.z);
  s.alpha = 0;
  s.beta = 0;
  s.stall = 0;
  s.aileron = approach(s.aileron, c.roll, 8, dt);
  s.elevator = approach(s.elevator, c.pitch, 8, dt);
  s.rudder = approach(s.rudder, c.yaw, 8, dt);

  let event: FlightEvent | null = null;
  if (s.onGround) {
    // skids: friction stops any sliding; stay down until the rotor carries the weight
    const stop = Math.exp(-dt * 4);
    s.v.x *= stop;
    s.v.z *= stop;
    if (s.v.y <= 0 || thrust < W * 1.005) s.v.y = 0;
    else {
      s.onGround = false;
      s.phaseT = 0;
      event = { kind: 'liftoff', impact: 0, speed: vH };
    }
  }
  s.p.x += s.v.x * dt;
  s.p.y += s.v.y * dt;
  s.p.z += s.v.z * dt;
  const g2 = world.ground(s.p.x, s.p.z, s.p.y + 0.6);
  if (s.onGround) {
    if (g2 < s.p.y - 0.4) {
      s.onGround = false;
      s.phaseT = 0;
    } else s.p.y = g2;
  } else if (s.p.y <= g2) {
    const impact = Math.max(0, -s.v.y);
    s.p.y = g2;
    s.phaseT = 0;
    if (impact > 4.5 && impact <= 8) {
      s.v.y = impact * 0.3;
      s.p.y = g2 + 0.02;
      event = { kind: 'bounce', impact, speed: vH };
    } else {
      s.onGround = true;
      s.v.y = 0;
      s.tilt.pitch *= 0.3;
      s.tilt.bank *= 0.3;
      event = { kind: impact > 8 || vH > 14 ? 'hard' : 'touchdown', impact, speed: vH };
    }
  }
  s.groundY = g2;
  s.gear = 1;
  return event;
}

/** Advance any aircraft. */
export function stepFlight(p: FlightParams, s: FlightState, c: FlightControls, world: FlightWorld, assist: FlightAssist, dt: number): FlightEvent | null {
  if (p.kind === 'craft') return stepCraft(p.model, s, c, world, assist, dt);
  return p.kind === 'plane' ? stepPlane(p, s, c, world, assist, dt) : stepHeli(p, s, c, world, assist, dt);
}

/**
 * The aircraft hit something solid (a building, a tree, a wall): kid-friendly – it bounces off.
 * `n` = unit normal pointing out of the obstacle (towards the aircraft). The velocity into the obstacle
 * is reflected with little energy, the rest is slowed; aeroplanes level out a little. Returns the impact
 * speed (m/s).
 */
export function bounceOff(s: FlightState, n: Vec3, restitution = 0.25): number {
  const into = dot(s.v, n);
  if (into >= 0) return 0;
  s.v.x -= (1 + restitution) * into * n.x;
  s.v.y -= (1 + restitution) * into * n.y;
  s.v.z -= (1 + restitution) * into * n.z;
  const keep = 0.6;
  s.v.x *= keep;
  s.v.y *= keep;
  s.v.z *= keep;
  s.rate.x *= 0.3;
  s.rate.y *= 0.3;
  s.rate.z *= 0.3;
  return -into;
}

/** Put an aircraft back on its wheels at rest (repair / re-summon / reset). */
export function resetFlight(s: FlightState, x: number, y: number, z: number, heading: number): void {
  s.p.x = x;
  s.p.y = y;
  s.p.z = z;
  s.v.x = s.v.y = s.v.z = 0;
  s.rate.x = s.rate.y = s.rate.z = 0;
  quatFromAttitude(heading, 0, 0, s.q);
  s.heading = heading;
  s.tilt.pitch = s.tilt.bank = 0;
  s.onGround = true;
  s.groundY = y;
  s.stall = 0;
  s.phaseT = 0;
  s.gear = 1;
  s.craft = undefined;
}

/** Vertical speed, m/s (+ = climbing) and height above what is below, m. */
export function flightReadout(s: FlightState): { vs: number; agl: number; heading: number; pitch: number; bank: number } {
  const a = attitudeOf(s.q);
  return { vs: s.v.y, agl: Math.max(0, s.p.y - s.groundY), heading: a.heading, pitch: a.pitch, bank: a.bank };
}
