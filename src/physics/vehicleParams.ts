import type { FurnitureDef, VehicleSpec } from '../catalog/types';

/**
 * Physical parameters of a motor vehicle for the driving simulation (`vehicleSim.ts`). Pure.
 *
 * The catalog only says how fast a vehicle goes (`VehicleSpec.maxSpeed`), how briskly it pulls away
 * (`acceleration`), its wheelbase and steering lock. Everything else (engine, gearbox, tyres, weight,
 * centre of gravity, suspension) comes from its class, so that each kind of vehicle feels different
 * while the top speed and the time to get going stay what the catalog (and the mini-games, which tune
 * `maxSpeed` / `acceleration`) expect: the gearing is laid out so that the engine's limiter is reached
 * at the catalog top speed, and the peak torque gives the launch acceleration.
 */

export type VehicleClass = 'car' | 'sport' | 'race' | 'kart' | 'suv' | 'van' | 'bus' | 'truck' | 'tractor' | 'quad' | 'moto' | 'cart';
export type Drivetrain = 'fwd' | 'rwd' | 'awd';

export interface VehicleParams {
  cls: VehicleClass;
  /** kg (the rigid body's mass when the physics knows the vehicle) */
  mass: number;
  /** yaw moment of inertia, kg·m² */
  inertia: number;
  /** centre of gravity → front / rear axle, m (a + b = wheelbase) */
  a: number;
  b: number;
  /** distance between the left and right wheels, m (0 = a two-wheeler) */
  track: number;
  /** height of the centre of gravity, m */
  cgHeight: number;
  wheelRadius: number;
  drive: Drivetrain;
  // ---- engine & gearbox
  /** 'gears' = automatic gearbox, 'cvt' = centrifugal clutch / variomatic (karts, mopeds), 'electric' = one fixed ratio */
  transmission: 'gears' | 'cvt' | 'electric';
  idleRpm: number;
  redline: number;
  /** N·m at the crank */
  peakTorque: number;
  /** torque curve: [rpm / redline, torque / peak] points */
  curve: ReadonlyArray<readonly [number, number]>;
  /** gear ratios, first … top (the final drive is separate) */
  gears: number[];
  reverse: number;
  finalDrive: number;
  /** s without drive while a gear changes */
  shiftTime: number;
  efficiency: number;
  /** top speed the gearing is laid out for, m/s (the catalog's maxSpeed) */
  topSpeed: number;
  /** wanted launch acceleration, m/s² */
  launch: number;
  // ---- resistances
  /** ½ ρ c_d A, kg/m */
  drag: number;
  /** rolling resistance coefficient on asphalt */
  rolling: number;
  // ---- brakes
  /** strongest total brake force, N */
  brakeForce: number;
  /** share of the brake force on the front axle */
  brakeFront: number;
  /** handbrake force on the rear axle, N (locks the rear wheels) */
  handbrake: number;
  // ---- tyres
  /** peak friction coefficient on dry asphalt */
  mu: number;
  /** friction left when a tyre slides (fraction of the peak) */
  slide: number;
  /** slip angle (rad) of the peak lateral force */
  peakSlip: number;
  /** grip lost per unit of extra load (tyre load sensitivity, 0..0.3) */
  loadSens: number;
  /** 0..1 knobbly tyres / 4×4: loose ground costs less grip and rolls easier */
  offroad: number;
  /** share of the lateral load transfer taken by the front axle (more = more understeer) */
  rollFront: number;
  // ---- steering
  maxSteer: number;
  /** how fast the road wheels turn, rad/s */
  steerRate: number;
  // ---- suspension (what is seen: body pitch / roll, wheel travel)
  /** natural frequency of the body on its springs, Hz */
  springHz: number;
  /** damping ratio */
  damping: number;
  /** body pitch per m/s² of longitudinal acceleration, rad */
  pitchGain: number;
  /** body roll per m/s² of lateral acceleration, rad */
  rollGain: number;
  maxPitch: number;
  maxRoll: number;
  /** two-wheelers lean into turns instead of rolling out */
  twoWheels: boolean;
  /** largest lean of a two-wheeler, rad */
  maxLean: number;
}

/** Which class a catalog vehicle belongs to (null: bicycles, kick scooters and boards keep the simple model). */
export function vehicleClass(def: Pick<FurnitureDef, 'id' | 'size' | 'physics'> & { vehicle?: VehicleSpec }): VehicleClass | null {
  const v = def.vehicle;
  if (!v) return null;
  switch (v.kind) {
    case 'bicycle':
    case 'scooter':
      return null;
    case 'motorcycle':
      return 'moto';
    case 'quad':
      return 'quad';
    case 'bus':
      return def.size.d < 7 ? 'van' : 'bus';
    case 'truck':
      // light lorries (an ambulance box on a van chassis, up to ~8 m) drive like vans
      return def.size.d < 8 && (def.physics?.mass ?? 0) < 5000 ? 'van' : 'truck';
    case 'other':
      return 'tractor';
    default:
      break;
  }
  if (v.engine === 'kart' || /kart/.test(def.id)) return 'kart';
  // race cars (formula, GT): slick tyres and wings, a high-revving engine, quick gear changes
  if (/^race-/.test(def.id)) return 'race';
  if (v.engine === 'sport') return 'sport';
  if (v.engine === 'electric' && v.maxSpeed <= 9) return 'cart';
  if (/jeep|pickup|suv|4x4/.test(def.id) || def.size.h > 1.72) return 'suv';
  return 'car';
}

interface ClassTune {
  mass: number;
  drive: Drivetrain;
  /** static weight on the front axle */
  front: number;
  cg: number;
  wheel: number;
  /** frontal area, m², and drag coefficient */
  area: number;
  cd: number;
  rolling: number;
  mu: number;
  slide: number;
  peakSlip: number;
  loadSens: number;
  offroad: number;
  rollFront: number;
  gears: number;
  /** first gear / top gear */
  spread: number;
  idle: number;
  redline: number;
  shift: number;
  /** launch acceleration / catalog acceleration */
  launch: number;
  brake: number;
  steerRate: number;
  springHz: number;
  damping: number;
  pitchGain: number;
  rollGain: number;
  /** yaw inertia factor (1 = a box of the vehicle's size) */
  yaw: number;
  /** track / body width */
  trackShare: number;
}

const TUNE: Record<VehicleClass, ClassTune> = {
  car: { mass: 1250, drive: 'fwd', front: 0.6, cg: 0.52, wheel: 0.31, area: 2.1, cd: 0.32, rolling: 0.013, mu: 1.0, slide: 0.8, peakSlip: 0.13, loadSens: 0.1, offroad: 0, rollFront: 0.58, gears: 4, spread: 2.3, idle: 850, redline: 6300, shift: 0.24, launch: 1.75, brake: 1.05, steerRate: 2.4, springHz: 1.5, damping: 0.42, pitchGain: 0.0085, rollGain: 0.011, yaw: 1, trackShare: 0.84 },
  sport: { mass: 1350, drive: 'rwd', front: 0.5, cg: 0.46, wheel: 0.33, area: 1.95, cd: 0.3, rolling: 0.012, mu: 1.12, slide: 0.78, peakSlip: 0.11, loadSens: 0.08, offroad: 0, rollFront: 0.52, gears: 5, spread: 2.5, idle: 950, redline: 7600, shift: 0.13, launch: 1.7, brake: 1.15, steerRate: 3.0, springHz: 1.9, damping: 0.5, pitchGain: 0.0055, rollGain: 0.0065, yaw: 0.95, trackShare: 0.86 },
  race: { mass: 1000, drive: 'rwd', front: 0.45, cg: 0.34, wheel: 0.35, area: 1.7, cd: 0.7, rolling: 0.012, mu: 1.42, slide: 0.76, peakSlip: 0.09, loadSens: 0.06, offroad: 0, rollFront: 0.5, gears: 6, spread: 2.6, idle: 1300, redline: 9500, shift: 0.07, launch: 1.6, brake: 1.5, steerRate: 3.6, springHz: 2.8, damping: 0.6, pitchGain: 0.0025, rollGain: 0.003, yaw: 0.85, trackShare: 0.86 },
  kart: { mass: 190, drive: 'rwd', front: 0.42, cg: 0.26, wheel: 0.14, area: 0.6, cd: 0.8, rolling: 0.016, mu: 1.1, slide: 0.8, peakSlip: 0.09, loadSens: 0.04, offroad: 0, rollFront: 0.5, gears: 0, spread: 1, idle: 1900, redline: 9000, shift: 0, launch: 1.25, brake: 1.0, steerRate: 6, springHz: 5, damping: 0.7, pitchGain: 0.0015, rollGain: 0.0018, yaw: 0.7, trackShare: 0.9 },
  suv: { mass: 1950, drive: 'awd', front: 0.55, cg: 0.72, wheel: 0.38, area: 2.8, cd: 0.42, rolling: 0.014, mu: 0.96, slide: 0.8, peakSlip: 0.14, loadSens: 0.12, offroad: 0.55, rollFront: 0.6, gears: 4, spread: 2.4, idle: 800, redline: 5800, shift: 0.28, launch: 1.75, brake: 0.95, steerRate: 2.1, springHz: 1.25, damping: 0.38, pitchGain: 0.012, rollGain: 0.017, yaw: 1, trackShare: 0.84 },
  van: { mass: 3100, drive: 'rwd', front: 0.55, cg: 0.95, wheel: 0.4, area: 4.4, cd: 0.45, rolling: 0.014, mu: 0.92, slide: 0.8, peakSlip: 0.15, loadSens: 0.12, offroad: 0, rollFront: 0.6, gears: 4, spread: 2.4, idle: 750, redline: 4600, shift: 0.32, launch: 1.75, brake: 0.85, steerRate: 1.7, springHz: 1.2, damping: 0.36, pitchGain: 0.012, rollGain: 0.02, yaw: 1.05, trackShare: 0.84 },
  bus: { mass: 11000, drive: 'rwd', front: 0.38, cg: 1.2, wheel: 0.5, area: 8, cd: 0.6, rolling: 0.012, mu: 0.85, slide: 0.82, peakSlip: 0.16, loadSens: 0.12, offroad: 0, rollFront: 0.55, gears: 5, spread: 2.7, idle: 600, redline: 2600, shift: 0.45, launch: 1.8, brake: 0.75, steerRate: 1.15, springHz: 1.1, damping: 0.35, pitchGain: 0.011, rollGain: 0.018, yaw: 1.1, trackShare: 0.82 },
  truck: { mass: 12000, drive: 'rwd', front: 0.4, cg: 1.25, wheel: 0.5, area: 8.5, cd: 0.65, rolling: 0.012, mu: 0.85, slide: 0.82, peakSlip: 0.16, loadSens: 0.12, offroad: 0.15, rollFront: 0.55, gears: 6, spread: 3.0, idle: 600, redline: 2700, shift: 0.42, launch: 1.8, brake: 0.75, steerRate: 1.15, springHz: 1.15, damping: 0.35, pitchGain: 0.01, rollGain: 0.016, yaw: 1.1, trackShare: 0.82 },
  tractor: { mass: 3200, drive: 'awd', front: 0.4, cg: 0.95, wheel: 0.62, area: 4.5, cd: 0.8, rolling: 0.02, mu: 0.9, slide: 0.82, peakSlip: 0.16, loadSens: 0.1, offroad: 0.85, rollFront: 0.55, gears: 3, spread: 2.2, idle: 800, redline: 2400, shift: 0.35, launch: 1.6, brake: 0.8, steerRate: 1.6, springHz: 1.4, damping: 0.4, pitchGain: 0.008, rollGain: 0.012, yaw: 1, trackShare: 0.8 },
  quad: { mass: 330, drive: 'awd', front: 0.45, cg: 0.55, wheel: 0.28, area: 1.2, cd: 0.9, rolling: 0.016, mu: 0.95, slide: 0.8, peakSlip: 0.13, loadSens: 0.08, offroad: 0.7, rollFront: 0.5, gears: 4, spread: 2.3, idle: 1300, redline: 8000, shift: 0.18, launch: 1.5, brake: 0.95, steerRate: 3.4, springHz: 1.7, damping: 0.45, pitchGain: 0.009, rollGain: 0.01, yaw: 0.9, trackShare: 0.82 },
  moto: { mass: 260, drive: 'rwd', front: 0.48, cg: 0.62, wheel: 0.31, area: 0.75, cd: 0.6, rolling: 0.014, mu: 1.05, slide: 0.78, peakSlip: 0.1, loadSens: 0.06, offroad: 0, rollFront: 0.5, gears: 5, spread: 2.5, idle: 1200, redline: 9500, shift: 0.12, launch: 1.5, brake: 1.0, steerRate: 2.6, springHz: 1.8, damping: 0.45, pitchGain: 0.009, rollGain: 0, yaw: 0.9, trackShare: 0 },
  cart: { mass: 520, drive: 'rwd', front: 0.45, cg: 0.6, wheel: 0.23, area: 1.9, cd: 0.6, rolling: 0.016, mu: 0.9, slide: 0.82, peakSlip: 0.14, loadSens: 0.08, offroad: 0.2, rollFront: 0.55, gears: 0, spread: 1, idle: 0, redline: 4500, shift: 0, launch: 1.3, brake: 0.9, steerRate: 2.4, springHz: 1.6, damping: 0.45, pitchGain: 0.008, rollGain: 0.01, yaw: 1, trackShare: 0.84 },
};

/** petrol engine: torque builds to a plateau in the mid range, falls off towards the limiter */
const PETROL: ReadonlyArray<readonly [number, number]> = [
  [0, 0.55],
  [0.15, 0.72],
  [0.45, 1],
  [0.75, 0.96],
  [1, 0.8],
];
/** diesel: strong low down, early peak */
const DIESEL: ReadonlyArray<readonly [number, number]> = [
  [0, 0.62],
  [0.12, 0.88],
  [0.35, 1],
  [0.7, 0.9],
  [1, 0.7],
];
/** electric motor: full torque from standstill to its base speed, then constant power */
const ELECTRIC: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0.4, 1],
  [0.6, 0.67],
  [0.8, 0.5],
  [1, 0.4],
];

const G = 9.81;

/** The class weight of a motor vehicle (kg, null = no class: bicycles, scooters, boards). */
export function classMass(def: Pick<FurnitureDef, 'id' | 'size' | 'physics'> & { vehicle?: VehicleSpec }): number | null {
  const cls = vehicleClass(def);
  return cls ? TUNE[cls].mass : null;
}

/** Interpolated torque fraction at `x` = rpm / redline. */
export function torqueAt(curve: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i];
    if (x <= x1) {
      const [x0, y0] = curve[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return curve[curve.length - 1][1];
}

/**
 * The simulation parameters of a catalog vehicle. `mass` = the rigid body's mass if known (so that the
 * tyres and the crash solver agree), else the class's. Returns null for vehicles that keep the simple
 * model (bicycles, kick scooters, boards).
 */
export function vehicleParams(def: Pick<FurnitureDef, 'id' | 'size' | 'physics'> & { vehicle?: VehicleSpec }, mass?: number): VehicleParams | null {
  const cls = vehicleClass(def);
  const spec = def.vehicle;
  if (!cls || !spec) return null;
  const t = TUNE[cls];
  const m = mass ?? def.physics?.mass ?? t.mass;
  const L = Math.max(0.6, spec.wheelbase);
  const a = L * (1 - t.front);
  const b = L * t.front;
  const w = def.size.w;
  const d = def.size.d;
  const engine = spec.engine;
  const electric = engine === 'electric' || cls === 'cart';
  const cvt = !electric && (t.gears === 0 || engine === 'moped' || engine === 'kart');
  const diesel = engine === 'diesel' || engine === 'truck' || cls === 'bus' || cls === 'truck' || cls === 'tractor';
  const transmission: VehicleParams['transmission'] = electric ? 'electric' : cvt ? 'cvt' : 'gears';
  const redline = electric ? 9000 : engine === 'moped' ? 8500 : engine === 'vtwin' ? 5800 : engine === 'dirt' ? 9000 : t.redline;
  const idle = electric ? 0 : engine === 'moped' ? 1700 : engine === 'vtwin' ? 900 : t.idle;
  const n = transmission === 'gears' ? Math.max(2, engine === 'vtwin' ? 5 : t.gears) : 1;
  const spread = transmission === 'gears' ? t.spread : 1;
  const gears: number[] = [];
  for (let i = 0; i < n; i++) gears.push(n === 1 ? 1 : Math.pow(spread, 1 - i / (n - 1)));
  const top = Math.max(2, spec.maxSpeed);
  const r = t.wheel;
  const omegaRed = (redline * 2 * Math.PI) / 60;
  // the limiter in top gear sits a little above the catalog top speed (drag + limiter make it that speed)
  const vTop = top * (transmission === 'gears' ? 1.04 : 1.02);
  const finalDrive = (omegaRed * r) / (gears[n - 1] * vTop);
  const efficiency = 0.9;
  const launch = Math.max(1, spec.acceleration * t.launch);
  const curve = electric ? ELECTRIC : diesel ? DIESEL : PETROL;
  // peak torque: the launch acceleration in first gear (on the torque plateau)
  const peakTorque = (m * launch * r) / (gears[0] * finalDrive * efficiency);
  const track = cls === 'moto' ? 0 : Math.max(0.6, w * t.trackShare);
  // a box of the vehicle's size (what the crash solver uses), a little more for long heavy ones
  const inertia = (m * (w * w + d * d) * t.yaw) / 12;
  return {
    cls,
    mass: m,
    inertia,
    a,
    b,
    track,
    cgHeight: t.cg,
    wheelRadius: r,
    drive: t.drive,
    transmission,
    idleRpm: idle,
    redline,
    peakTorque,
    curve,
    gears,
    reverse: gears[0] * 1.05,
    finalDrive,
    shiftTime: t.shift,
    efficiency,
    topSpeed: top,
    launch,
    drag: 0.5 * 1.2 * t.cd * t.area,
    rolling: t.rolling,
    brakeForce: m * G * t.brake,
    brakeFront: cls === 'moto' ? 0.7 : 0.66,
    handbrake: m * G * 0.9,
    mu: t.mu,
    slide: t.slide,
    peakSlip: t.peakSlip,
    loadSens: t.loadSens,
    offroad: t.offroad,
    rollFront: t.rollFront,
    maxSteer: spec.maxSteer,
    steerRate: t.steerRate,
    springHz: t.springHz,
    damping: t.damping,
    pitchGain: t.pitchGain,
    rollGain: t.rollGain,
    maxPitch: cls === 'kart' ? 0.01 : 0.075,
    maxRoll: cls === 'kart' ? 0.012 : 0.09,
    twoWheels: cls === 'moto',
    maxLean: spec.lean ?? 0.6,
  };
}

/** What the ground is made of under a wheel (from the walk world's surface). */
export type GroundKind = 'asphalt' | 'stone' | 'tile' | 'wood' | 'carpet' | 'metal' | 'grass' | 'dirt' | 'sand' | 'water';

const GRIP: Record<GroundKind, number> = { asphalt: 1, stone: 0.92, tile: 0.72, wood: 0.8, carpet: 0.75, metal: 0.72, grass: 0.62, dirt: 0.68, sand: 0.5, water: 0.35 };
const ROLL: Record<GroundKind, number> = { asphalt: 1, stone: 1.2, tile: 1, wood: 1.3, carpet: 2.5, metal: 1, grass: 4.5, dirt: 3.5, sand: 9, water: 12 };
const LOOSE: Record<GroundKind, boolean> = { asphalt: false, stone: false, tile: false, wood: false, carpet: false, metal: false, grass: true, dirt: true, sand: true, water: false };

/** Grip multiplier and rolling resistance coefficient of a vehicle's tyres on a kind of ground. */
export function groundTraction(p: Pick<VehicleParams, 'rolling' | 'offroad'>, g: GroundKind): { grip: number; rolling: number } {
  const loose = LOOSE[g];
  const grip = loose ? GRIP[g] + (1 - GRIP[g]) * p.offroad * 0.65 : GRIP[g];
  const roll = p.rolling * (loose ? 1 + (ROLL[g] - 1) * (1 - p.offroad * 0.6) : ROLL[g]);
  return { grip, rolling: roll };
}
