/**
 * A design that rolls on the road, in the numbers of the game's driving simulation (`physics/vehicleSim.ts`):
 * nothing is fitted to a table here, everything follows from what was built. The power has to push the
 * design's own weight and shape through the air, so the top speed and the acceleration come out by themselves.
 * Pure.
 */
import { timeToSpeed } from '../physics/vehicleSim';
import { torqueAt, type VehicleClass, type VehicleParams } from '../physics/vehicleParams';
import { pairOf } from './design';
import { CURVE_STEP, G, RHO, floats, leans, thrustAt, type CraftModel } from './model';
import { ENGINES, type EngineKind } from './tables';

type Curve = VehicleParams['curve'];

const CURVES: Record<(typeof ENGINES)[EngineKind]['curve'], Curve> = {
  petrol: [[0, 0.55], [0.15, 0.72], [0.45, 1], [0.75, 0.96], [1, 0.8]],
  diesel: [[0, 0.62], [0.12, 0.88], [0.35, 1], [0.7, 0.9], [1, 0.7]],
  electric: [[0, 1], [0.4, 1], [0.6, 0.67], [0.8, 0.5], [1, 0.4]],
  legs: [[0, 1], [0.5, 1], [1, 0.5]],
};

const REV: Record<EngineKind, { idle: number; red: number; shift: number }> = {
  pedals: { idle: 0, red: 130, shift: 0.3 },
  electric: { idle: 0, red: 9000, shift: 0 },
  moped: { idle: 1700, red: 8500, shift: 0 },
  petrol: { idle: 850, red: 6300, shift: 0.24 },
  sport: { idle: 1000, red: 8600, shift: 0.1 },
  diesel: { idle: 700, red: 4400, shift: 0.32 },
  turbine: { idle: 0, red: 20000, shift: 0 },
  jet: { idle: 0, red: 20000, shift: 0 },
};

/** Does it go by road, with the driving simulation? (what flies, hovers or swims has its own: `sim.ts`) */
export function isRoad(m: CraftModel): boolean {
  if (m.style !== 'drive' || !m.wheels.length) return false;
  const swims = m.design.engines.some((e) => e.out === 'water') || !!m.sail || m.design.extras.some((e) => e.kind === 'floats');
  return !(swims && floats(m));
}

/** what the air does to its wings going straight ahead: drag area and lift area, m² (lift < 0 presses it down) */
export function wingForces(m: CraftModel): { drag: number; lift: number } {
  let drag = 0;
  let lift = 0;
  for (const p of m.panels) {
    const a = Math.atan2(-p.n[2], p.c[2]);
    const lin = p.slope * (a - p.foil.a0);
    const cl = p.n[0] > 0.7 || p.n[0] < -0.7 ? 0 : Math.max(-p.foil.clMax, Math.min(p.foil.clMax, lin));
    lift += cl * p.area * p.n[1];
    drag += (p.foil.cd0 + cl * cl * p.induced) * p.area;
  }
  return { drag, lift };
}

/** fins behind the balance point keep the nose ahead; a long body alone would rather travel sideways (m³ per radian) */
function vaneOf(m: CraftModel): number {
  let k = -1.2 * m.volume - m.drag.side * (m.drag.z - m.cg.z);
  for (const p of m.panels) k += p.slope * p.area * p.n[0] * p.n[0] * (m.cg.z - p.z);
  return k;
}

/** the engines' thrust that pushes the whole vehicle (propellers and jets), N every `CURVE_STEP` m/s */
function pushCurve(m: CraftModel): number[] | undefined {
  const pushers = m.thrusters.filter((t) => t.jet || t.design.out === 'prop');
  if (!pushers.length) return undefined;
  return pushers[0].curve.map((_, i) => pushers.reduce((s, t) => s + thrustAt(t, i * CURVE_STEP), 0));
}

/** the speed where the power (W at the wheels) and the thrust just balance the air and the tyres, m/s */
export function balanceSpeed(power: number, push: readonly number[] | undefined, drag: number, roll: number): number {
  const thrust = (v: number) => {
    if (!push) return 0;
    const f = Math.min(push.length - 1.001, v / CURVE_STEP);
    const i = Math.floor(f);
    return push[i] + (push[i + 1] - push[i]) * (f - i);
  };
  let lo = 0;
  let hi = 175;
  for (let i = 0; i < 40; i++) {
    const v = (lo + hi) / 2;
    if (power / Math.max(0.3, v) + thrust(v) > drag * v * v + roll) lo = v;
    else hi = v;
  }
  return lo;
}

function classOf(m: CraftModel, top: number, slick: number, offroad: number): VehicleClass {
  if (leans(m)) return 'moto';
  if (slick > 0.5) return 'race';
  if (m.mass > 3500) return 'truck';
  if (offroad > 0.45) return m.mass < 550 ? 'quad' : 'suv';
  if (top > 62) return 'sport';
  if (m.mass < 260) return 'kart';
  if (m.mass > 2200) return 'van';
  return 'car';
}

const cache = new WeakMap<CraftModel, VehicleParams | null>();

/** The driving simulation's parameters of a design, or null when it does not go by road. */
export function roadParams(m: CraftModel): VehicleParams | null {
  const hit = cache.get(m);
  if (hit !== undefined) return hit;
  const p = isRoad(m) ? make(m) : null;
  cache.set(m, p);
  return p;
}

function make(m: CraftModel): VehicleParams {
  const d = m.design;
  const W = m.mass * G;
  const total = m.wheels.reduce((s, w) => s + w.load, 0) || 1;
  const mean = (f: (w: CraftModel['wheels'][number]) => number) => m.wheels.reduce((s, w) => s + f(w) * Math.max(w.load, 1), 0) / m.wheels.reduce((s, w) => s + Math.max(w.load, 1), 0);
  const mu = mean((w) => w.mu);
  const rolling = mean((w) => w.roll);
  const offroad = mean((w) => w.offroad);
  // ---- the engine that turns the wheels (the strongest one gives them its character)
  const movers = d.engines.filter((e) => e.out === 'wheels' && e.kind !== 'jet');
  const lead = [...movers].sort((a, b) => b.kw - a.kw)[0];
  const kind: EngineKind = lead?.kind ?? 'electric';
  const spec = ENGINES[kind];
  const driven = m.wheels.filter((w) => w.drive);
  const kw = movers.reduce((s, e) => s + e.kw * pairOf(e), 0);
  const crank = driven.length ? kw * 1000 : 0;
  const efficiency = 0.9;
  const power = crank * efficiency;
  // ---- what holds it back
  const air = wingForces(m);
  const drag = 0.5 * RHO * (m.drag.front + air.drag);
  const push = pushCurve(m);
  const top = Math.max(1.5, balanceSpeed(power, push, drag, rolling * W));
  // ---- gearbox
  const rev = REV[kind];
  const curve = CURVES[spec.curve];
  const geared = spec.gears > 1 && crank > 0;
  const transmission: VehicleParams['transmission'] = geared ? 'gears' : kind === 'moped' ? 'cvt' : 'electric';
  let best = 0;
  let at = 1;
  for (let x = 0.2; x <= 1.0001; x += 0.02) {
    const pw = x * torqueAt(curve, x);
    if (pw > best) {
      best = pw;
      at = x;
    }
  }
  const wheelR = driven.length ? driven.reduce((s, w) => s + w.r, 0) / driven.length : mean((w) => w.r);
  const red = (rev.red * 2 * Math.PI) / 60;
  const gears = geared ? Array.from({ length: spec.gears }, (_, i) => Math.pow(spec.spread, 1 - i / (spec.gears - 1))) : [1];
  // (the strongest revs fall on the top speed; driven by a jet as well, the gears still end there)
  const finalDrive = ((geared ? at : 1) * red * wheelR) / (top * 1.012);
  const peakTorque = crank / (best * red);
  // a motor without gears pulls with a constant force up to about a third of its top speed
  const launch = power > 0 ? Math.min(14, power / (m.mass * Math.max(kind === 'pedals' ? 1.6 : 2.2, top * (kind === 'moped' ? 0.4 : 0.32)))) : 0;
  // ---- steering: around the middle of the wheels that do not steer
  const mid = (l: ReadonlyArray<{ z: number }>) => l.reduce((s, w) => s + w.z, 0) / Math.max(1, l.length);
  const steers = m.wheels.filter((w) => w.steer);
  const fixed = m.wheels.filter((w) => !w.steer);
  const lean = leans(m);
  const zs = m.wheels.map((w) => w.z);
  const fixedZ = lean ? Math.min(...zs) : fixed.length ? mid(fixed) : mid(m.wheels);
  const base = lean ? Math.max(0.35, Math.max(...zs) - fixedZ) : Math.max(0.35, fixed.length && steers.length ? Math.abs(mid(steers) - fixedZ) : Math.max(...zs.map((z) => Math.abs(z - fixedZ))));
  let b = m.cg.z - fixedZ;
  // (a rider holds the balance point between the wheels)
  if (lean) b = Math.max(base * 0.12, Math.min(base * 0.88, b));
  const track = lean ? 0 : Math.max(0.3, ...m.wheels.map((w) => Math.abs(w.x) * 2));
  const share = driven.length ? 1 / driven.length : 0;
  const slick = m.wheels.reduce((s, w, i) => s + (d.wheels.find((o) => o.id === w.id)?.tyre === 'slick' ? m.wheels[i].load : 0), 0) / total;
  const low = m.cg.y / Math.max(0.5, track);
  const p: VehicleParams = {
    cls: classOf(m, top, slick, offroad),
    mass: m.mass,
    inertia: m.I.yaw,
    a: base - b,
    b,
    track,
    cgHeight: m.cg.y,
    wheelRadius: wheelR,
    drive: 'rwd',
    transmission,
    idleRpm: rev.idle,
    redline: rev.red,
    peakTorque,
    curve,
    gears,
    reverse: gears[0] * 1.05,
    finalDrive,
    shiftTime: rev.shift,
    efficiency,
    topSpeed: top,
    launch,
    target: { speed: 1, time: 1 },
    drag,
    downforce: -0.5 * RHO * air.lift,
    rolling,
    brakeForce: W * 1.05 * Math.max(0.6, mu),
    brakeFront: lean ? 0.7 : 0.62,
    handbrake: W * 0.9,
    mu,
    slide: mean((w) => w.slide),
    peakSlip: mean((w) => w.peak),
    loadSens: 0.09,
    offroad,
    rollFront: 0.55,
    maxSteer: steers.length ? (lean ? 0.55 : 0.6) : 0,
    steerRate: Math.max(1.4, Math.min(4, 3.4 - m.mass / 1600)),
    springHz: Math.max(1.3, Math.min(3.4, 2.6 - low * 1.1 + slick * 0.8)),
    damping: 0.45,
    pitchGain: Math.min(0.012, 0.006 * (m.cg.y / 0.5)),
    rollGain: Math.min(0.016, 0.008 * low * 2),
    maxPitch: 0.06,
    maxRoll: 0.07,
    twoWheels: lean,
    maxLean: 0.72,
    wheels: lean
      ? undefined
      : m.wheels.map((w) => ({ x: w.x, z: w.z - m.cg.z, r: w.r, steer: w.steer, drive: w.drive ? share : 0, load: w.load / total, mu: w.mu / mu })),
    power,
    push,
    vane: 0.5 * RHO * vaneOf(m),
    cgZ: m.cg.z,
    pitchInertia: m.I.pitch,
    rollInertia: m.I.roll,
  };
  // how quick it is, measured by driving it
  const speed = Math.min(top * 0.9, top > 31 ? 100 / 3.6 : top > 17 ? 50 / 3.6 : top * 0.8);
  const t = power > 0 || push ? timeToSpeed(p, speed, 90) : Infinity;
  p.target = { speed, time: Number.isFinite(t) ? t : 90 };
  return p;
}
