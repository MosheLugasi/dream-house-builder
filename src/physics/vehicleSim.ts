import type { PlanarVelocity } from './drive';
import { groundTraction, perfOf, simplePerf, torqueAt, vehicleParams, type PerfDef, type VehicleParams } from './vehicleParams';

/**
 * Driving simulation of a motor vehicle in the ground plane (pure: no Rapier, no three.js).
 *
 * Chassis supplies measured normal forces and applies the resulting impulses at the contact points.
 * The standalone model (bikes, tuning and fallback) estimates loads from acceleration. Each step applies
 * the tyre forces as impulses at the four (two) contact patches:
 *  - lateral force from the slip angle (rises to a peak, falls back to the sliding friction beyond it),
 *  - longitudinal force from the engine (torque curve → automatic gearbox → final drive), the brakes
 *    (with ABS: they never lock), the handbrake (locks the rear wheels: a locked wheel slides in the
 *    direction it moves, with no side grip of its own) and rolling resistance,
 *  - both limited together by the friction circle μ·N of each tyre (load sensitive, per ground kind),
 * plus aerodynamic drag and the slope. Impulses are applied one contact at a time and never reverse the
 * slip they act against, which keeps it stable at any step length (the planar velocity is what the
 * rigid-body solver then integrates and resolves crashes with). Understeer, oversteer, power slides,
 * handbrake turns and wheelspin all come out of this; the "easy" assist adds grip, traction control and a
 * stability control that never lets the car spin.
 *
 * Body frame: +z forward (heading (sin yaw, cos yaw)), +x = the vehicle's local +X (to the driver's
 * left: (cos yaw, −sin yaw)), yaw rate w = d(rotation.y)/dt (positive turns left). A positive steering
 * angle turns right (the road wheels yaw by −steer), like `WalkController`'s.
 */

export interface SimControls {
  /** accelerator 0..1 */
  throttle: number;
  /** foot brake 0..1 */
  brake: number;
  /** road-wheel angle, rad (positive = right) */
  steer: number;
  handbrake: boolean;
  /** the driver wants to go forwards (+1) or backwards (−1): reverse is engaged once nearly stopped */
  direction: 1 | -1;
}

export interface SimEnv {
  /** grip multiplier under each wheel (ground kind) */
  grip: number[];
  /** rolling resistance coefficient under each wheel */
  rolling: number[];
  /** slope along the heading, rad (positive = uphill) */
  slope: number;
  /** engine power left (damage), 0..1 */
  power: number;
  /** extra steering angle the bent suspension pulls with (damage), rad */
  pull: number;
  /** driving assist */
  easy: boolean;
  /** highest speed the engine pulls to, m/s (the easy assist's limit; Infinity = none) */
  cap: number;
}

export interface WheelState {
  /** contact point, body frame (x = local X, z = local Z), m */
  x: number;
  z: number;
  /** wheel load, N */
  load: number;
  /** how fast the tyre slides over the ground, m/s (skid marks, screech) */
  slide: number;
  /** wheelspin (driven wheel turning faster than the ground), 0..1.5 */
  spin: number;
  locked: boolean;
  /** wheel angular speed, rad/s (spinning the drawn wheel) */
  omega: number;
  /** suspension travel the drawn wheel needs to stay on the ground (body frame, m) */
  travel: number;
}

/** how hard one tyre slides, 0..1: locked, sliding sideways or spinning (skid marks, screech) */
export function skidOf(w: WheelState): number {
  return Math.max(w.locked ? Math.min(1, w.slide / 4) : clamp((w.slide - 0.9) / 4, 0, 1), clamp(w.spin, 0, 1) * 0.8);
}

const G = 9.81;
/** longest internal step (s) */
const MAX_H = 1 / 120;
/** below this forward speed (m/s) the slip angle is measured against it (no division by ~0) */
const LOW_V = 1.6;

/** Normalised lateral force vs slip angle / peak slip angle: linear rise, peak at 1, down to `slide`. */
export function lateralCurve(x: number, slide: number): number {
  if (x <= 1) return x * (2 - x);
  return Math.max(slide, 1 - (x - 1) * 0.16);
}

/** top speed share left with `power` of the engine (damage) */
const limp = (power: number) => (power >= 0.999 ? 1 : 0.55 + 0.45 * power);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * Speed-sensitive steering: the largest road-wheel angle at a speed. Full lock when slow; fast, about
 * the angle that turns at the tyres' grip limit (a bit more in "realistic": you can overdo it and
 * understeer, a bit less in "easy").
 */
export function steerLimit(p: Pick<VehicleParams, 'mu' | 'a' | 'b' | 'maxSteer'>, speed: number, easy: boolean): number {
  const v2 = Math.max(1, speed * speed);
  const atGrip = Math.atan((p.mu * G * (p.a + p.b)) / v2);
  // (at highway speeds the grip limit is a fraction of a degree: no floor of its own beyond ~70 km/h)
  const floor = p.maxSteer * 0.12 * Math.min(1, 400 / v2);
  return Math.min(p.maxSteer, Math.max(floor, atGrip * (easy ? 1.05 : 1.4)));
}

/**
 * Move the road wheels towards the driver's input (−1..1, + = right) at the vehicle's steering rate,
 * within the speed-sensitive limit; when the car slides, the wheels are helped to point where it goes
 * (counter-steer: a little in "realistic", fully in "easy"). Returns the new angle.
 */
export function steerToward(p: Pick<VehicleParams, 'mu' | 'a' | 'b' | 'maxSteer' | 'steerRate'>, cur: number, input: number, forward: number, side: number, dt: number, easy: boolean, yawRate = 0): number {
  const lim = steerLimit(p, forward, easy);
  let target = input * lim;
  if (forward > 2) {
    // how far the rear axle slides (side: sideways speed of the centre of mass, + = left; yawRate + = left)
    const beta = Math.atan2(side - yawRate * p.b, forward);
    if (Math.abs(beta) > 0.04) target = clamp(target - beta * (easy ? 1 : 0.4), -p.maxSteer, p.maxSteer);
  }
  const rate = p.steerRate * (Math.abs(target) < Math.abs(cur) || target * cur < 0 ? 1.6 : 1);
  const d = target - cur;
  return cur + clamp(d, -rate * dt, rate * dt);
}

export class VehicleSim {
  readonly controls: SimControls = { throttle: 0, brake: 0, steer: 0, handbrake: false, direction: 1 };
  readonly env: SimEnv;
  readonly wheels: WheelState[];
  /** −1 = reverse, 1… = forward gears */
  gear = 1;
  rpm: number;
  /** s left of a gear change in progress */
  shifting = 0;
  /** filtered body accelerations (m/s²): forward, to the left */
  aLong = 0;
  aLat = 0;
  /** drawn body motion on the springs: pitch (+ = nose down) and roll (+ = right side down), rad */
  pitch = 0;
  roll = 0;
  private pitchV = 0;
  private rollV = 0;
  /** lean of a two-wheeler (+ = to the right) */
  lean = 0;
  /** speed along the heading and sideways (m/s), yaw rate (rad/s) after the last step */
  forward = 0;
  side = 0;
  yawRate = 0;
  /** stability control or traction control acted in the last step (dashboard light) */
  assisted = false;
  /** longest internal step, s (the performance fit runs coarser) */
  maxStep = MAX_H;
  /** the drive force could not be put down (wheelspin), 0..1.5 */
  private spinning = 0;
  // Integrated impulses in the vehicle's horizontal frame, in N·s.
  readonly jx: Float64Array;
  readonly jz: Float64Array;
  private normalLoads?: readonly number[];

  contactStep(v: PlanarVelocity, yaw: number, h: number, loads: readonly number[]) {
    this.normalLoads = loads;
    this.jx.fill(0);
    this.jz.fill(0);
    try { this.step(v, yaw, h); } finally { this.normalLoads = undefined; }
  }

  private sumX = 0;
  private sumZ = 0;
  private readonly staticLoad: number[];
  private readonly X: number[];
  private readonly Z: number[];
  /** ahead of the centre of gravity (brake balance) / turned by the steering / held by the handbrake */
  private readonly front: boolean[];
  private readonly steers: boolean[];
  private readonly hand: boolean[];
  private readonly driven: number[];
  /** spin-up of the propeller or jet that pushes, 0…1 */
  thrust = 0;

  constructor(readonly p: VehicleParams) {
    const t = p.track / 2;
    const own = p.twoWheels ? undefined : p.wheels;
    if (own) {
      this.X = own.map((w) => w.x);
      this.Z = own.map((w) => w.z);
      this.front = own.map((w) => w.z >= 0);
    } else if (p.twoWheels) {
      this.X = [0, 0];
      this.Z = [p.a, -p.b];
      this.front = [true, false];
    } else {
      this.X = [t, -t, t, -t];
      this.Z = [p.a, p.a, -p.b, -p.b];
      this.front = [true, true, false, false];
    }
    const n = this.X.length;
    this.jx = new Float64Array(n);
    this.jz = new Float64Array(n);
    this.wheels = this.X.map((x, i) => ({ x, z: this.Z[i], load: 0, slide: 0, spin: 0, locked: false, omega: 0, travel: 0 }));
    const L = p.a + p.b;
    const W = p.mass * G;
    const nf = (W * p.b) / L;
    const nr = (W * p.a) / L;
    this.staticLoad = own ? own.map((w) => Math.max(W * 0.02, W * w.load)) : this.front.map((f) => (f ? nf : nr) / (n / 2));
    this.steers = own ? own.map((w) => w.steer) : this.front;
    // (the handbrake holds the wheels that do not steer; if all do, the rear ones)
    this.hand = own && !own.every((w) => w.steer) ? own.map((w) => !w.steer) : this.front.map((f) => !f);
    // driven wheels (an all-wheel drive splits 40 / 60 front / rear)
    this.driven = own ? own.map((w) => w.drive) : this.front.map((f) => (p.drive === 'awd' ? (f ? 0.4 : 0.6) / (n / 2) : (p.drive === 'fwd') === f ? 1 / (n / 2) : 0));
    this.env = { grip: new Array(n).fill(1), rolling: new Array(n).fill(p.rolling), slope: 0, power: 1, pull: 0, easy: false, cap: Infinity };
    this.rpm = p.idleRpm;
  }

  /** engine speed / redline (sound) */
  get rev(): number {
    return clamp(this.rpm / this.p.redline, 0, 1.1);
  }

  /** strongest tyre slide right now, 0..1 (screech, skid marks) */
  get skid(): number {
    let s = 0;
    for (const w of this.wheels) s = Math.max(s, skidOf(w));
    return s;
  }

  /** a game set the speed / placed the vehicle: gearbox and springs follow without a jolt */
  reset(speed = 0): void {
    this.forward = speed;
    this.side = 0;
    this.yawRate = 0;
    this.aLong = this.aLat = 0;
    this.pitch = this.roll = this.pitchV = this.rollV = 0;
    this.lean = 0;
    this.spinning = 0;
    this.shifting = 0;
    this.gear = speed < -0.5 ? -1 : 1;
    if (this.p.transmission === 'gears' && speed > 0) {
      while (this.gear < this.p.gears.length && this.wheelRpm(speed, this.gear) > this.p.redline * 0.7) this.gear++;
    }
    this.rpm = Math.max(this.p.idleRpm, this.wheelRpm(speed, this.gear));
    for (const w of this.wheels) {
      w.slide = w.spin = 0;
      w.locked = false;
    }
  }

  private ratio(gear: number): number {
    const p = this.p;
    return gear < 0 ? -p.reverse : p.gears[Math.max(0, Math.min(p.gears.length - 1, gear - 1))];
  }

  /** engine rpm the wheels turning at `speed` give in `gear` (clutch closed) */
  private wheelRpm(speed: number, gear: number): number {
    return (Math.abs(speed * this.ratio(gear) * this.p.finalDrive) / this.p.wheelRadius) * (60 / (2 * Math.PI));
  }

  /**
   * Advance by `h` seconds: changes the planar velocity `v` (world frame) of a body whose heading is
   * `yaw`. Call before the rigid-body solver step.
   */
  step(v: PlanarVelocity, yaw: number, h: number): void {
    if (!(h > 0)) return;
    const n = Math.max(1, Math.ceil(h / this.maxStep - 1e-6));
    const hs = h / n;
    this.assisted = false;
    for (let i = 0; i < n; i++) {
      this.sub(v, yaw, hs);
      yaw += v.w * hs;
    }
    if (!this.normalLoads) this.springs(h);
  }

  /** In the air: no tyre forces, the engine revs freely with the throttle. */
  free(h: number): void {
    const p = this.p;
    const want = p.idleRpm + this.controls.throttle * (p.redline * 0.95 - p.idleRpm);
    this.rpm += (want - this.rpm) * Math.min(1, h * 5);
    for (const w of this.wheels) {
      w.slide = 0;
      w.spin = 0;
      w.locked = false;
      w.load = 0;
    }
    this.springs(h);
  }

  private sub(v: PlanarVelocity, yaw: number, hs: number): void {
    const p = this.p;
    const c = this.controls;
    const e = this.env;
    const m = p.mass;
    const I = p.inertia;
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    let u = v.vx * sy + v.vz * cy;
    let s = v.vx * cy - v.vz * sy;
    let w = v.w;
    const easy = e.easy;
    const nW = this.X.length;
    const L = p.a + p.b;
    // (race cars: the wings press the tyres down harder the faster they go)
    // (a wing the right way up lifts them instead)
    const W = Math.max(m, m * G * Math.cos(e.slope) + p.downforce * u * u);

    // ---- wheel loads: static share + longitudinal and lateral weight transfer
    const dLong = (m * this.aLong * p.cgHeight) / L;
    const nf = Math.max(0.12 * W, (W * p.b) / L - dLong);
    const nr = Math.max(0.12 * W, (W * p.a) / L + dLong);
    const scale = W / (nf + nr);
    const loads = this.wheels;
    if (p.wheels && !p.twoWheels) this.shareLoads(W);
    else if (p.twoWheels) {
      loads[0].load = nf * scale;
      loads[1].load = nr * scale;
    } else {
      const dLat = (m * this.aLat * p.cgHeight) / Math.max(0.5, p.track);
      // accelerating to the left (+x) loads the right-hand (−x) wheels
      const df = dLat * p.rollFront;
      const dr = dLat * (1 - p.rollFront);
      loads[0].load = Math.max(0, (nf * scale) / 2 - df);
      loads[1].load = Math.max(0, (nf * scale) / 2 + df);
      loads[2].load = Math.max(0, (nr * scale) / 2 - dr);
      loads[3].load = Math.max(0, (nr * scale) / 2 + dr);
    }

    if (this.normalLoads) for (let i = 0; i < nW; i++) loads[i].load = this.normalLoads[i];

    // ---- engine → wheels
    const drive = this.engine(hs, u);
    // traction control (easy): never ask for more than the driven tyres can give; "realistic" has it only
    // as a launch control while going about straight (the real 0–100 times, also with the small steering
    // corrections a keyboard makes), so the wheels still spin when the car is floored in a real turn
    // (power slides) – except on a motorbike and in a race car, whose traction
    // control also leaves the tyres the grip they need in the turn (a power slide on two wheels is a
    // crash; a race car has hundreds of horsepower for a keyboard's all-or-nothing accelerator)
    let tc = 1;
    const launching = !easy && !c.handbrake && Math.abs(c.steer) < 0.12 && Math.abs(s) < 1.5 && Math.abs(u) < 30;
    const bikeTc = !easy && (p.twoWheels || p.cls === 'race') && !c.handbrake;
    if ((easy || launching || bikeTc) && drive !== 0) {
      let avail = 0;
      for (let i = 0; i < nW; i++) if (this.driven[i] > 0) avail += p.mu * (easy ? 1.15 : 1) * e.grip[i] * loads[i].load;
      const share = this.driven.reduce((a, b) => a + (b > 0 ? b : 0), 0) || 1;
      let lim = (avail / share) * (easy ? 0.92 : 0.95);
      if (bikeTc && !launching) lim *= Math.sqrt(Math.max(0.05, 1 - (this.aLat / (p.mu * (G + (p.downforce * u * u) / m))) ** 2)) * 0.95;
      if (Math.abs(drive) > lim) {
        tc = lim / Math.abs(drive);
        this.assisted = true;
      }
    }
    const brake = clamp(c.brake, 0, 1) * p.brakeForce;
    const steerAngle = c.steer + e.pull;
    // Ackermann: each front wheel points around the turn's centre (on the rear axle line), so the outer
    // one steers less than the inner one and neither scrubs in a tight low-speed turn
    const turnR = Math.abs(steerAngle) > 1e-4 ? (p.a + p.b) / Math.tan(steerAngle) : 0;
    let spinSum = 0;
    let spinN = 0;
    this.sumX = 0;
    this.sumZ = 0;

    for (let i = 0; i < nW; i++) {
      const wh = this.wheels[i];
      const lx = this.X[i];
      const lz = this.Z[i];
      const front = this.front[i];
      const own = p.twoWheels ? undefined : p.wheels?.[i];
      const psi = !this.steers[i] ? 0 : turnR ? -Math.atan((lz + p.b) / (turnR + lx)) : -steerAngle;
      const fx = Math.sin(psi);
      const fz = Math.cos(psi);
      const qx = fz; // wheel's left direction (x, z) = (cos ψ, −sin ψ)
      const qz = -fx;
      const cx = s + w * lz;
      const cz = u - w * lx;
      const vf = cx * fx + cz * fz;
      const vl = cx * qx + cz * qz;
      const N = wh.load;
      const sens = 1 - p.loadSens * (N / Math.max(1, this.staticLoad[i]) - 1);
      let mu = p.mu * (own ? own.mu : 1) * e.grip[i] * clamp(sens, 0.7, 1.15);
      if (easy) mu *= front ? 1.12 : 1.22;
      const fmax = mu * N;
      const kf = 1 / m + (lz * fx - lx * fz) ** 2 / I;
      const kl = 1 / m + (lz * qx - lx * qz) ** 2 / I;
      let jf = 0;
      let jl = 0;
      wh.locked = false;
      wh.spin = 0;
      wh.slide = 0;
      const hand = c.handbrake && this.hand[i];
      if (hand && !easy) {
        // locked wheel: slides the way it moves, no side grip of its own
        const sp = Math.hypot(vf, vl);
        wh.locked = sp > 0.05;
        if (sp > 1e-4) {
          const J = Math.min(p.slide * fmax * hs, sp / Math.max(kf, kl));
          jf = (-J * vf) / sp;
          jl = (-J * vl) / sp;
        }
        wh.slide = sp;
        wh.omega = 0;
      } else {
        // lateral: slip angle → force (towards less slip)
        const alpha = Math.atan2(vl, Math.max(Math.abs(vf), LOW_V));
        let fl = -Math.sign(alpha) * fmax * lateralCurve(Math.abs(alpha) / p.peakSlip, p.slide);
        // longitudinal: drive, brakes, rolling resistance
        let fd = drive * this.driven[i] * tc;
        // (own designs: every wheel brakes for the weight it carries right now)
        let fb = (own ? (brake * N) / W : (front ? brake * p.brakeFront : brake * (1 - p.brakeFront)) / (nW / 2)) + e.rolling[i] * N;
        if (hand) fb += (p.handbrake / (nW / 2)) * 0.5; // easy: a strong pull on the rear brakes, but they keep rolling
        // friction circle
        const want = Math.hypot(fd, fl);
        let spin = 0;
        if (Math.abs(fd) > fmax) {
          // more drive than grip: wheelspin, the tyre slides and gives little side grip
          spin = Math.min(1.5, (Math.abs(fd) - fmax) / Math.max(1, fmax));
          fd = Math.sign(fd) * fmax * p.slide;
          const side = Math.sqrt(Math.max(0, fmax * fmax - fd * fd)) * 0.6;
          fl = clamp(fl, -side, side);
        } else if (want > fmax) {
          const k = fmax / want;
          fd *= k;
          fl *= k;
        }
        if (hand) fl *= 0.55; // easy handbrake: the rear lets go a little
        // braking (and rolling) never pushes the wheel the other way: at a standstill it holds
        fb = Math.min(fb, Math.sqrt(Math.max(0, fmax * fmax - fd * fd)));
        jl = fl * hs;
        const cancelL = -vl / kl;
        jl = jl * cancelL > 0 ? Math.sign(jl) * Math.min(Math.abs(jl), Math.abs(cancelL)) : 0;
        jf = fd * hs;
        const after = vf + jf * kf;
        const jb = Math.min(fb * hs, Math.abs(after) / kf);
        jf -= Math.sign(after) * jb;
        // a tyre past its peak slides: marks and screech
        if (Math.abs(alpha) > p.peakSlip * 1.6 && Math.abs(vl) > 1) wh.slide = Math.abs(vl);
        wh.spin = spin;
        if (this.driven[i] > 0) {
          spinSum += spin;
          spinN++;
        }
        wh.omega = (vf + Math.sign(fd || 1) * spin * 6) / p.wheelRadius;
      }
      const jx = jf * fx + jl * qx;
      const jz = jf * fz + jl * qz;
      s += jx / m;
      u += jz / m;
      w += (lz * jx - lx * jz) / I;
      if (this.normalLoads) {
        this.jx[i] += jx;
        this.jz[i] += jz;
      }
      this.sumX += jx;
      this.sumZ += jz;
    }
    this.spinning = spinN ? spinSum / spinN : 0;

    // ---- a propeller or a jet pushes the body, not the tyres
    if (p.push) {
      this.thrust += ((c.direction > 0 && u < e.cap ? clamp(c.throttle, 0, 1) * clamp(e.power, 0, 1) : 0) - this.thrust) * Math.min(1, hs * 1.6);
      const at = clamp(u / 5, 0, p.push.length - 1.001);
      const k = Math.floor(at);
      u += ((p.push[k] + (p.push[k + 1] - p.push[k]) * (at - k)) * this.thrust * hs) / m;
    }

    if (p.vane && u > 3) w += clamp((p.vane * u * s) / I, -20, 20) * hs;

    // ---- drag, slope
    const sp = Math.hypot(u, s);
    if (sp > 1e-6) {
      const k = Math.min(1, (p.drag * sp * hs) / m);
      this.sumZ -= u * k * m;
      this.sumX -= s * k * m;
      u -= u * k;
      s -= s * k;
    }
    u -= G * Math.sin(e.slope) * hs;

    // ---- stability control (easy): no spinning out, no understeer ploughing past a gentle slide
    if (easy && Math.abs(u) > 1.5) {
      // the slide of the rear axle (in a clean turn it rolls straight on; the centre of mass does not)
      const beta = Math.atan2(s - w * p.b, Math.abs(u));
      const lim = c.handbrake ? 0.45 : 0.1;
      if (Math.abs(beta) > lim) {
        const k = Math.min(1, hs * 7) * ((Math.abs(beta) - lim) / Math.abs(beta));
        // turn the sideways slide into forward motion (as braking single wheels would)
        const sl = (s - w * p.b) * k;
        s -= sl;
        u += Math.sign(u) * Math.abs(sl) * 0.6;
        this.assisted = true;
      }
      // the yaw rate the grip allows
      const wMax = (p.mu * 1.25 * G) / Math.abs(u) + 0.15;
      if (Math.abs(w) > wMax) {
        w += (Math.sign(w) * wMax - w) * Math.min(1, hs * 10);
        this.assisted = true;
      }
    }

    // ---- what the springs feel (filtered)
    const aL = this.sumZ / (m * hs);
    const aS = this.sumX / (m * hs);
    const f = Math.min(1, hs / 0.1);
    this.aLong += (clamp(aL, -15, 15) - this.aLong) * f;
    this.aLat += (clamp(aS, -15, 15) - this.aLat) * f;

    v.vx = u * Math.sin(yaw) + s * Math.cos(yaw);
    v.vz = u * Math.cos(yaw) - s * Math.sin(yaw);
    v.w = w;
    this.forward = u;
    this.side = s;
    this.yawRate = w;
  }

  /** own designs: how the weight sits on the wheels while it speeds up, brakes and turns (a stiff frame on equal springs) */
  private shareLoads(W: number): void {
    const p = this.p;
    const own = p.wheels!;
    const n = own.length;
    let mz = 0;
    for (const w of own) mz += w.z / n;
    let szz = 0;
    let sxx = 0;
    for (const w of own) {
      szz += (w.z - mz) ** 2;
      sxx += w.x * w.x;
    }
    const pitch = szz > 0.01 ? (p.mass * this.aLong * p.cgHeight) / szz : 0;
    const roll = sxx > 0.01 ? (p.mass * this.aLat * p.cgHeight) / sxx : 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const w = this.wheels[i];
      w.load = own[i].load > 0 ? Math.max(0, W * own[i].load - pitch * (own[i].z - mz) - roll * own[i].x) : 0;
      sum += w.load;
    }
    const k = sum > 0 ? W / sum : 0;
    for (const w of this.wheels) w.load *= k;
  }

  /** engine, clutch and gearbox for one step: the total drive force at the contact patches (N, + = forwards) */
  private engine(hs: number, u: number): number {
    const p = this.p;
    const c = this.controls;
    const throttle = clamp(c.throttle, 0, 1);
    const r = p.wheelRadius;
    // the driver's direction: reverse engages only when (nearly) stopped
    if (c.direction < 0 && this.gear > 0 && u < 0.8) {
      this.gear = -1;
      this.shifting = Math.max(this.shifting, p.transmission === 'gears' ? p.shiftTime * 0.7 : 0.1);
    } else if (c.direction > 0 && this.gear < 0 && u > -0.8) {
      this.gear = 1;
      this.shifting = Math.max(this.shifting, p.transmission === 'gears' ? p.shiftTime * 0.7 : 0.1);
    }
    if (this.shifting > 0) this.shifting = Math.max(0, this.shifting - hs);
    const dir = this.gear < 0 ? -1 : 1;
    const power = clamp(this.env.power, 0, 1);

    if (p.transmission !== 'gears') {
      // fixed ratio (electric) or variator (kart / moped): full force up to the power limit, cut at top speed
      const top = dir > 0 ? Math.min(p.topSpeed * 1.02 * limp(power), this.env.cap) : Math.min(p.topSpeed * 0.3, 5.5);
      const along = u * dir;
      const fLaunch = p.mass * p.launch * power;
      const pMax = p.power !== undefined ? p.power * power : fLaunch * p.topSpeed * (p.transmission === 'electric' ? 0.5 : 0.42);
      let force = throttle * Math.min(fLaunch, pMax / Math.max(0.5, Math.abs(u)));
      if (along > top) force = 0;
      else if (along > top - 0.6) force *= (top - along) / 0.6;
      // a little regenerative / engine braking off the throttle
      if (throttle === 0 && Math.abs(u) > 0.5) force = -Math.sign(u) * dir * p.mass * 0.35;
      const x = Math.abs(u) / Math.max(1, p.topSpeed);
      const want = p.transmission === 'electric' ? x * p.redline : p.idleRpm + throttle * (p.redline * 0.72 - p.idleRpm) + clamp(x, 0, 1.1) * p.redline * 0.25 + this.spinning * p.redline * 0.15;
      this.rpm += (want - this.rpm) * Math.min(1, hs * (p.transmission === 'electric' ? 20 : 8));
      return this.shifting > 0 ? 0 : force * dir;
    }

    // ---- automatic gearbox
    const n = p.gears.length;
    const roadRpm = this.wheelRpm(u, this.gear);
    if (this.gear > 0 && this.shifting <= 0) {
      const up = p.redline * (0.5 + 0.42 * throttle);
      const down = p.redline * (0.27 + 0.2 * throttle);
      if (this.gear < n && roadRpm > up && this.spinning < 0.3) {
        this.gear++;
        this.shifting = p.shiftTime;
      } else if (this.gear > 1 && roadRpm < down && this.wheelRpm(u, this.gear - 1) < up * 0.95) {
        this.gear--;
        this.shifting = p.shiftTime * 0.6;
      } else if (this.gear > 1 && throttle > 0.9 && roadRpm < p.redline * 0.42 && this.wheelRpm(u, this.gear - 1) < p.redline * 0.8) {
        // kick-down
        this.gear--;
        this.shifting = p.shiftTime * 0.6;
      }
    }
    // clutch: slips while pulling away (the engine runs at the launch revs), closed once the road speed carries it
    const launchRpm = p.idleRpm + throttle * (p.redline * 0.42 - p.idleRpm);
    const firstish = this.gear === 1 || this.gear === -1;
    let target = Math.max(roadRpm, firstish ? launchRpm : p.idleRpm);
    if (this.spinning > 0) target = Math.max(target, roadRpm * (1 + this.spinning * 0.6) + throttle * p.redline * 0.15 * this.spinning);
    if (this.shifting > 0 && throttle > 0) target = Math.max(p.idleRpm, roadRpm * 0.9);
    target = Math.min(target, p.redline * 1.02);
    this.rpm += (target - this.rpm) * Math.min(1, hs * 14);
    const x = this.rpm / p.redline;
    let torque: number;
    if (throttle > 0) {
      torque = p.peakTorque * torqueAt(p.curve, Math.min(1, x)) * throttle * power;
      // the limiter
      if (roadRpm >= p.redline) torque = 0;
      else if (roadRpm > p.redline * 0.97) torque *= (p.redline - roadRpm) / (p.redline * 0.03);
      // a damaged engine runs out of breath before the top speed
      const cap = Math.min(p.topSpeed * 1.005 * limp(power), this.env.cap);
      if (dir > 0 && u > cap - 0.3) torque *= Math.max(0, (cap + 0.3 - u) / 0.6);
      // backing up: no faster than a brisk run
      const back = Math.min(5.5, p.topSpeed * 0.3);
      if (dir < 0 && -u > back) torque *= Math.max(0, 1 + (u + back) / 0.8);
    } else {
      // engine braking (clutch closed, rolling)
      torque = roadRpm > p.idleRpm * 1.1 ? -p.peakTorque * 0.14 * (0.3 + x) : 0;
    }
    if (this.shifting > 0) torque = Math.min(torque, 0) * 0.3;
    const force = (torque * this.ratio(this.gear) * p.finalDrive * p.efficiency) / r;
    // engine braking acts against the motion whichever the way
    if (throttle === 0) return Math.abs(u) > 0.3 ? -Math.sign(u) * Math.abs(force) : 0;
    return force;
  }

  /** the body on its springs (drawn pitch and roll), the wheels' travel and a two-wheeler's lean */
  private springs(h: number): void {
    const p = this.p;
    const om = 2 * Math.PI * p.springHz;
    const z = 2 * p.damping * om;
    const tp = clamp(-this.aLong * p.pitchGain, -p.maxPitch, p.maxPitch);
    const tr = clamp(this.aLat * p.rollGain, -p.maxRoll, p.maxRoll);
    const n = Math.max(1, Math.ceil(h / (1 / 120)));
    const dt = h / n;
    for (let i = 0; i < n; i++) {
      this.pitchV += (om * om * (tp - this.pitch) - z * this.pitchV) * dt;
      this.pitch += this.pitchV * dt;
      this.rollV += (om * om * (tr - this.roll) - z * this.rollV) * dt;
      this.roll += this.rollV * dt;
    }
    const sp = Math.sin(this.pitch);
    const sr = Math.sin(this.roll);
    for (const w of this.wheels) w.travel = w.z * sp - w.x * sr;
    if (p.twoWheels) {
      // lean into the turn: tan(lean) = v·ω / g (to the right for a right turn: ω < 0)
      const want = clamp(Math.atan((-this.forward * this.yawRate) / G), -p.maxLean, p.maxLean);
      this.lean += (want - this.lean) * Math.min(1, h * 8);
    }
  }
}

// ---- fitting the engine to the vehicle's real performance -------------------------------------------

const tuned = new Map<string, VehicleParams>();

/**
 * Time (s) the vehicle needs from standstill to `speed` (m/s), accelerator floored on dry asphalt in a
 * straight line ("realistic", launch control), or Infinity if not within `limit` seconds.
 */
export function timeToSpeed(p: VehicleParams, speed: number, limit: number, maxStep = 1 / 40): number {
  const sim = new VehicleSim(p);
  sim.maxStep = maxStep;
  const t = groundTraction(p, 'asphalt');
  sim.env.grip.fill(t.grip);
  sim.env.rolling.fill(t.rolling);
  sim.controls.throttle = 1;
  const v: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
  const h = 1 / 30;
  let time = 0;
  let prev = 0;
  while (time < limit) {
    sim.step(v, 0, h);
    time += h;
    if (v.vz >= speed) return time - (h * (v.vz - speed)) / Math.max(1e-6, v.vz - prev);
    prev = v.vz;
  }
  return Infinity;
}

/** the pulling force the engine has left at the top speed, N (full throttle, top gear) */
function forceAtTop(p: VehicleParams): number {
  const v = p.topSpeed;
  if (p.transmission !== 'gears') {
    const f = p.mass * p.launch;
    return Math.min(f, (f * v * (p.transmission === 'electric' ? 0.5 : 0.42)) / v);
  }
  const top = p.gears[p.gears.length - 1];
  const rpm = (v * top * p.finalDrive * 60) / (p.wheelRadius * 2 * Math.PI);
  return (p.peakTorque * torqueAt(p.curve, Math.min(1, rpm / p.redline)) * top * p.finalDrive * p.efficiency) / p.wheelRadius;
}

/** the drag the engine can still overcome at the top speed (with a margin to get there) */
function fitDrag(p: VehicleParams, classDrag: number): void {
  const v = p.topSpeed;
  const most = (forceAtTop(p) / 1.12 - p.rolling * p.mass * 9.81) / (v * v);
  p.drag = Math.max(0.02, Math.min(classDrag, most));
}

/**
 * `vehicleParams` with the engine fitted by running the simulation: the torque (gearbox) or the drive
 * force (variator, electric) that reaches the target speed in the target time, and – if the engine
 * could not push through the air at the top speed – a little less drag. A vehicle whose tyres cannot
 * put that much down (a superbike, a sports car) gets the stickier tyres it would really have. Cached
 * per vehicle and tune.
 */
export function tunedParams(def: PerfDef, mass?: number): VehicleParams | null {
  if (def.vehicle?.params) return { ...def.vehicle.params };
  const p = vehicleParams(def, mass);
  if (!p) return null;
  const perf = perfOf(def);
  const key = `${def.id}|${p.mass}|${perf.top}|${perf.to[0]}|${perf.to[1]}|${p.a + p.b}|${def.size.w}`;
  const hit = tuned.get(key);
  if (hit) return { ...hit };
  const classDrag = p.drag;
  for (let round = 0; round < 6; round++) {
    const fit = fitEngine(p, classDrag);
    if (fit.err < 0.03 || !fit.grip) break;
    p.mu *= 1.06;
  }
  tuned.set(key, p);
  return { ...p };
}

/** fits the engine of `p` (in place); `grip`: more engine did not help (the tyres are the limit) */
function fitEngine(p: VehicleParams, classDrag: number): { err: number; grip: boolean } {
  const gears = p.transmission === 'gears';
  const T = p.target.time;
  const set = (x: number) => {
    if (gears) p.peakTorque = x;
    else p.launch = x;
    fitDrag(p, classDrag);
  };
  const run = (x: number) => {
    set(x);
    return timeToSpeed(p, p.target.speed, T * 4);
  };
  const x0 = gears ? p.peakTorque : p.launch;
  let xa = x0;
  let ta = run(xa);
  let best = { x: xa, err: Math.abs(Math.log(ta / T)) };
  let grip = false;
  // secant on log(time) against log(engine): time ≈ c · engine^(−α)
  let xb = Number.isFinite(ta) ? xa * Math.pow(ta / T, 1 / 0.8) : xa * 2.5;
  for (let i = 0; i < 8 && best.err >= 0.012; i++) {
    xb = Math.min(x0 * 10, Math.max(x0 / 10, xb));
    const tb = run(xb);
    const err = Math.abs(Math.log(tb / T));
    if (err < best.err) best = { x: xb, err };
    let alpha = 0.8;
    if (Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(Math.log(xb / xa)) > 1e-6) alpha = Math.log(ta / tb) / Math.log(xb / xa);
    if (alpha < 0.05 && tb > T && xb > xa) {
      // more engine is no quicker: keep the least engine that gets there
      grip = true;
      if (Math.abs(Math.log(ta / tb)) < 0.01) best = { x: Math.min(xa, xb), err };
      break;
    }
    const next = Number.isFinite(tb) ? xb * Math.pow(tb / T, 1 / Math.max(0.2, alpha)) : xb * 2;
    xa = xb;
    ta = tb;
    xb = next;
  }
  set(best.x);
  return { err: best.err, grip };
}

/** How a good driver gets on with a vehicle: what AI rivals and par times are made of. */
export interface Pace {
  /** top speed, m/s */
  vmax: number;
  /** average acceleration from standstill to town / country speeds, m/s² */
  accel: number;
  /** braking, m/s² */
  brake: number;
  /** cornering (lateral acceleration), m/s² */
  grip: number;
}

const paces = new Map<string, Pace>();

/** The pace of a vehicle with its real performance (`tunedParams`; bicycles, scooters, boards: `simplePerf`). */
export function paceOf(def: PerfDef): Pace {
  const perf = perfOf(def);
  const key = `${def.id}|${perf.top}|${perf.to[0]}|${perf.to[1]}|${def.vehicle?.limit ?? ''}`;
  const hit = paces.get(key);
  if (hit) return hit;
  const p = tunedParams(def);
  let pace: Pace;
  if (!p) {
    const s = simplePerf(def);
    pace = { vmax: s.max, accel: s.accel, brake: Math.max(4, Math.min(7, s.accel * 2.5)), grip: 7.5 };
  } else {
    const vmax = Math.min(p.topSpeed, def.vehicle?.limit ?? Infinity);
    const v1 = Math.min(25, vmax * 0.85);
    const t = timeToSpeed(p, v1, 120);
    const g = p.mu * 9.81;
    pace = { vmax, accel: Number.isFinite(t) ? v1 / t : 1, brake: Math.min(p.brakeForce / p.mass, g) * 0.85, grip: g * 0.85 };
  }
  paces.set(key, pace);
  return pace;
}
