import { MATERIALS } from './materials';
import type { FurnitureDef, VehicleSpec } from '../catalog/types';

/**
 * Physical parameters of a motor vehicle for the driving simulation (`vehicleSim.ts`). Pure.
 *
 * How fast a vehicle is comes from its real-world performance (`perfOf`: the table `PERF` by catalog id,
 * else a default for its class): the top speed and the time to reach a speed from standstill (0–100 km/h,
 * 0–50 for slow ones). Everything else (engine, gearbox, tyres, weight, centre of gravity, suspension)
 * comes from its class, so that each kind of vehicle feels different. The gearing puts the engine's
 * limiter at the top speed; the engine's torque is first estimated here and then fitted by running the
 * simulation itself (`vehicleSim.ts#tunedParams`), so a family car really does 0–100 in about 10.5 s.
 * The catalog's `maxSpeed` / `acceleration` only matter for vehicles missing from the table and for
 * mini-games that tune a vehicle (`perf` in the tuned spec).
 */

export type VehicleClass = 'car' | 'sport' | 'race' | 'kart' | 'suv' | 'van' | 'bus' | 'truck' | 'tractor' | 'quad' | 'moto' | 'cart';
export type Drivetrain = 'fwd' | 'rwd' | 'awd';

/** One wheel of a vehicle with any number of them (`VehicleParams.wheels`; the player's own designs). */
export interface WheelParams {
  /** from the centre of gravity, body frame (x = left), m */
  x: number;
  z: number;
  r: number;
  steer: boolean;
  /** share of the drive force (all wheels: 1, or 0 without an engine) */
  drive: number;
  /** share of the weight it carries standing still (all wheels: 1) */
  load: number;
  /** its tyre's grip compared with `VehicleParams.mu` */
  mu: number;
}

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
  /** top speed the gearing is laid out for, m/s (`perfOf`) */
  topSpeed: number;
  /** launch acceleration, m/s² (variator / electric drive: the pulling force at low speed) */
  launch: number;
  /** the performance the engine is fitted to: reach `speed` (m/s) in `time` (s) from standstill */
  target: { speed: number; time: number };
  // ---- resistances
  /** ½ ρ c_d A, kg/m */
  drag: number;
  /** aerodynamic downforce, N per (m/s)² (race cars: more grip the faster they go) */
  downforce: number;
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
  // ---- the player's own designs (src/craft/road.ts) say more
  /**
   * Any number of wheels anywhere (instead of four on two axles). `b` is then the distance from the centre of
   * gravity back to the axle that does not steer (negative: it is in front), `a` + `b` the wheelbase.
   */
  wheels?: ReadonlyArray<WheelParams>;
  /** power at the wheels, W (variator, electric: instead of the class's estimate from `launch`) */
  power?: number;
  /** thrust of propellers or jets that push the vehicle along, N, every 5 m/s of speed */
  push?: readonly number[];
  /** how its sides and fins turn it back into the wind, N·m per (m/s)² and radian of slip (< 0: they turn it around) */
  vane?: number;
  /** the centre of gravity along the 3D model (+ = forward), m */
  cgZ?: number;
  /** moments of inertia about the sideways and the lengthways axis, kg·m² */
  pitchInertia?: number;
  rollInertia?: number;
}

/** Which class a catalog vehicle belongs to (null: bicycles, kick scooters and boards keep the simple model). */
export function vehicleClass(def: PerfDef): VehicleClass | null {
  const v = def.vehicle;
  if (!v) return null;
  if (v.params) return v.params.cls;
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
      // (boats keep their own model: physics/boat.ts)
      return v.boat ? null : 'tractor';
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

/** Has it turn signals? Every motor vehicle for the road: all but karts and race cars (and aircraft). */
export function hasSignals(def: PerfDef): boolean {
  const c = def.vehicle?.aircraft ? null : vehicleClass(def);
  return c !== null && c !== 'kart' && c !== 'race';
}

export interface ClassTune {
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
  /** acceleration at the launch / average acceleration to the target speed (first guess of the engine) */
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
  /** downforce, N per (m/s)² per tonne */
  downforce?: number;
}

const TUNE: Record<VehicleClass, ClassTune> = {
  car: { mass: 1250, drive: 'fwd', front: 0.6, cg: 0.52, wheel: 0.31, area: 2.1, cd: 0.32, rolling: 0.013, mu: 1.0, slide: 0.8, peakSlip: 0.13, loadSens: 0.1, offroad: 0, rollFront: 0.58, gears: 6, spread: 4.6, idle: 850, redline: 6300, shift: 0.24, launch: 1.75, brake: 1.05, steerRate: 2.4, springHz: 1.5, damping: 0.42, pitchGain: 0.0085, rollGain: 0.011, yaw: 1, trackShare: 0.84 },
  sport: { mass: 1350, drive: 'rwd', front: 0.5, cg: 0.46, wheel: 0.33, area: 1.95, cd: 0.3, rolling: 0.012, mu: 1.12, slide: 0.78, peakSlip: 0.11, loadSens: 0.08, offroad: 0, rollFront: 0.52, gears: 6, spread: 4.2, idle: 950, redline: 7600, shift: 0.13, launch: 1.7, brake: 1.15, steerRate: 3.0, springHz: 1.9, damping: 0.5, pitchGain: 0.0055, rollGain: 0.0065, yaw: 0.95, trackShare: 0.86 },
  race: { mass: 900, drive: 'rwd', front: 0.43, cg: 0.32, wheel: 0.33, area: 1.6, cd: 0.62, rolling: 0.012, mu: 1.55, slide: 0.78, peakSlip: 0.1, loadSens: 0.06, offroad: 0, rollFront: 0.5, gears: 7, spread: 3.3, idle: 1600, redline: 11000, shift: 0.06, launch: 1.25, brake: 1.7, steerRate: 3.6, springHz: 3.2, damping: 0.62, pitchGain: 0.0018, rollGain: 0.002, yaw: 0.9, trackShare: 0.9, downforce: 1.2 },
  kart: { mass: 190, drive: 'rwd', front: 0.42, cg: 0.26, wheel: 0.14, area: 0.6, cd: 0.8, rolling: 0.016, mu: 1.1, slide: 0.8, peakSlip: 0.09, loadSens: 0.04, offroad: 0, rollFront: 0.5, gears: 0, spread: 1, idle: 1900, redline: 9000, shift: 0, launch: 1.25, brake: 1.0, steerRate: 6, springHz: 5, damping: 0.7, pitchGain: 0.0015, rollGain: 0.0018, yaw: 0.7, trackShare: 0.9 },
  suv: { mass: 1950, drive: 'awd', front: 0.55, cg: 0.72, wheel: 0.38, area: 2.8, cd: 0.42, rolling: 0.014, mu: 0.96, slide: 0.8, peakSlip: 0.14, loadSens: 0.12, offroad: 0.55, rollFront: 0.6, gears: 6, spread: 4.8, idle: 800, redline: 5800, shift: 0.28, launch: 1.75, brake: 0.95, steerRate: 2.1, springHz: 1.25, damping: 0.38, pitchGain: 0.012, rollGain: 0.017, yaw: 1, trackShare: 0.84 },
  van: { mass: 3100, drive: 'rwd', front: 0.55, cg: 0.95, wheel: 0.4, area: 4.4, cd: 0.45, rolling: 0.014, mu: 0.92, slide: 0.8, peakSlip: 0.15, loadSens: 0.12, offroad: 0, rollFront: 0.6, gears: 6, spread: 5.0, idle: 750, redline: 4600, shift: 0.32, launch: 1.75, brake: 0.85, steerRate: 1.7, springHz: 1.2, damping: 0.36, pitchGain: 0.012, rollGain: 0.02, yaw: 1.05, trackShare: 0.84 },
  bus: { mass: 11000, drive: 'rwd', front: 0.38, cg: 1.2, wheel: 0.5, area: 8, cd: 0.6, rolling: 0.012, mu: 0.85, slide: 0.82, peakSlip: 0.16, loadSens: 0.12, offroad: 0, rollFront: 0.55, gears: 6, spread: 5.5, idle: 600, redline: 2600, shift: 0.45, launch: 1.8, brake: 0.75, steerRate: 1.15, springHz: 1.1, damping: 0.35, pitchGain: 0.011, rollGain: 0.018, yaw: 1.1, trackShare: 0.82 },
  truck: { mass: 12000, drive: 'rwd', front: 0.4, cg: 1.25, wheel: 0.5, area: 8.5, cd: 0.65, rolling: 0.012, mu: 0.85, slide: 0.82, peakSlip: 0.16, loadSens: 0.12, offroad: 0.15, rollFront: 0.55, gears: 8, spread: 7.0, idle: 600, redline: 2700, shift: 0.42, launch: 1.8, brake: 0.75, steerRate: 1.15, springHz: 1.15, damping: 0.35, pitchGain: 0.01, rollGain: 0.016, yaw: 1.1, trackShare: 0.82 },
  tractor: { mass: 3200, drive: 'awd', front: 0.4, cg: 0.95, wheel: 0.62, area: 4.5, cd: 0.8, rolling: 0.02, mu: 0.9, slide: 0.82, peakSlip: 0.16, loadSens: 0.1, offroad: 0.85, rollFront: 0.55, gears: 4, spread: 4.0, idle: 800, redline: 2400, shift: 0.35, launch: 1.6, brake: 0.8, steerRate: 1.6, springHz: 1.4, damping: 0.4, pitchGain: 0.008, rollGain: 0.012, yaw: 1, trackShare: 0.8 },
  quad: { mass: 330, drive: 'awd', front: 0.45, cg: 0.55, wheel: 0.28, area: 1.2, cd: 0.9, rolling: 0.016, mu: 0.95, slide: 0.8, peakSlip: 0.13, loadSens: 0.08, offroad: 0.7, rollFront: 0.5, gears: 5, spread: 3.4, idle: 1300, redline: 8000, shift: 0.18, launch: 1.5, brake: 0.95, steerRate: 3.4, springHz: 1.7, damping: 0.45, pitchGain: 0.009, rollGain: 0.01, yaw: 0.9, trackShare: 0.82 },
  moto: { mass: 260, drive: 'rwd', front: 0.48, cg: 0.62, wheel: 0.31, area: 0.75, cd: 0.6, rolling: 0.014, mu: 1.05, slide: 0.78, peakSlip: 0.1, loadSens: 0.06, offroad: 0, rollFront: 0.5, gears: 6, spread: 2.9, idle: 1200, redline: 9500, shift: 0.12, launch: 1.5, brake: 1.0, steerRate: 2.6, springHz: 1.8, damping: 0.45, pitchGain: 0.009, rollGain: 0, yaw: 0.9, trackShare: 0 },
  cart: { mass: 520, drive: 'rwd', front: 0.45, cg: 0.6, wheel: 0.23, area: 1.9, cd: 0.6, rolling: 0.016, mu: 0.9, slide: 0.82, peakSlip: 0.14, loadSens: 0.08, offroad: 0.2, rollFront: 0.55, gears: 0, spread: 1, idle: 0, redline: 4500, shift: 0, launch: 1.3, brake: 0.9, steerRate: 2.4, springHz: 1.6, damping: 0.45, pitchGain: 0.008, rollGain: 0.01, yaw: 1, trackShare: 0.84 },
};

/**
 * Per-model physics of the detailed road cars, layered over their class's `TUNE` (one row per car).
 * `track` = the real track width in metres (becomes the class's `trackShare` of the body width).
 */
export const MODEL_TUNE: Readonly<Record<string, Partial<ClassTune> & { track?: number }>> = {
  'car-mustang-gt-2022': { wheel: 0.35, track: 1.6, front: 0.54, gears: 10, redline: 7500, area: 2.19, cd: 0.35, cg: 0.52 },
  'car-superb-2021': { wheel: 0.331, track: 1.58, gears: 7, redline: 6500, shift: 0.12, area: 2.27, cd: 0.27 },
  // Fiat 500 1.2 8V 69 hp (2016): 185/55 R15 (r 0.292 m), track 1.413 / 1.407 m, ~62 % on the front axle, tall body
  // (CG ~0.55 m), 5-speed manual C514 (3.909 … 0.897: spread 4.36), 6250 rpm cut, manual shifts ~0.3 s,
  // Cd 0.33 (Fiat: 0.325–0.332) on ~2.04 m²; MacPherson / torsion beam: soft, pitches and leans, mild understeer.
  'car-fiat500-2016': { wheel: 0.292, track: 1.413, front: 0.62, cg: 0.55, gears: 5, spread: 4.36, redline: 6250, shift: 0.3, area: 2.04, cd: 0.33, mu: 0.97, rollFront: 0.63, steerRate: 2.6, pitchGain: 0.011, rollGain: 0.0135 },
  // Mazda MX-5 ND2 2.0 Skyactiv-G (2019+): 184 PS / 205 Nm, 1060 kg, 52 : 48 empty (Mazda: 50 : 50 with driver),
  // 205/45 R17 (r 0.308 m), track 1.495 / 1.505 m, CG ~0.44 m (estimate: lower than the NC's ~0.47), 6-speed manual
  // 3.709 … 0.832 (spread 4.46), 7500 rpm, manual shifts ~0.25 s, Cd 0.33 on ~1.8 m²; double wishbone / multi-link
  // with soft springs: quick turn-in, noticeable roll, a light tail that steps out on throttle (LSD).
  'car-mx5-2019': { wheel: 0.308, track: 1.5, front: 0.52, cg: 0.44, gears: 6, spread: 4.46, idle: 750, redline: 7500, shift: 0.25, area: 1.8, cd: 0.33, mu: 1.1, rollFront: 0.56, steerRate: 3.2, pitchGain: 0.0075, rollGain: 0.0095, yaw: 0.88 },
  // Defender 110 D300 (LR MY2021 spec): 255/60 R20 (r 0.407), track 1704 (front 1706 / rear 1702), ~51 % front,
  // Ingenium 3.0 I6 diesel 300 PS @ 4000, 650 Nm @ 1500–2500, limiter ~4600 (assumed), ZF 8-speed (the model pins top
  // gear to the top speed, so first / top = 4.7 puts first at ~42 km/h like the real 4.71 ratio), Cd 0.38, A ≈ 3.2 m²
  // (1996 × 1967 less the gaps under it), CG ~0.74 m (estimated), air springs, low range and locking diffs: offroad 0.8.
  'car-defender110-2020': { wheel: 0.407, track: 1.704, front: 0.51, cg: 0.74, gears: 8, spread: 4.7, idle: 750, redline: 4600, shift: 0.2, area: 3.2, cd: 0.38, offroad: 0.8, springHz: 1.15, rollGain: 0.019, pitchGain: 0.013 },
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
export function classMass(def: PerfDef): number | null {
  if (def.vehicle?.params) return def.vehicle.params.mass;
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
 * Real-world performance of a vehicle: its top speed and how long it takes to reach a speed from a
 * standstill with the accelerator floored (`to`: [km/h, s], e.g. [100, 10.5] = 0–100 km/h in 10.5 s).
 */
export interface VehiclePerf {
  /** top speed, km/h */
  top: number;
  /** [km/h, s] */
  to: readonly [number, number];
}

/**
 * Performance by catalog id (roughly the real thing). Kept here rather than in the catalog files; a vehicle
 * missing from it gets its class's default (`classPerf`). Bicycles, scooters and boards are listed too
 * (the walk controller's simple model reads them through `simplePerf`).
 */
export const PERF: Readonly<Record<string, VehiclePerf>> = {
  // cars
  'car-compact': { top: 170, to: [100, 12] },
  'car-mustang-gt-2022': { top: 250, to: [100, 4.6] },
  'car-superb-2021': { top: 242, to: [100, 7.7] },
  'car-fiat500-2016': { top: 160, to: [100, 12.9] }, // Fiat: 1.2 8V 69 hp manual
  'car-mx5-2019': { top: 219, to: [100, 6.5] }, // Mazda: ND2 2.0 184 PS, 6-speed manual
  'car-defender110-2020': { top: 191, to: [100, 7.0] }, // LR MY2021 D300 110: 0–100 km/h 7.0 s (0–60 mph 6.7 s), 191 km/h
  'car-family': { top: 180, to: [100, 10.5] },
  'car-taxi': { top: 180, to: [100, 10.8] },
  'car-police': { top: 200, to: [100, 8.8] },
  'car-sports': { top: 250, to: [100, 4.5] },
  'car-jeep': { top: 170, to: [100, 9] },
  'car-pickup': { top: 170, to: [100, 9.2] },
  // race cars
  'race-formula': { top: 320, to: [100, 2.6] },
  'race-gt': { top: 300, to: [100, 3.2] },
  // vans, lorries, the bus
  minibus: { top: 150, to: [100, 15] },
  ambulance: { top: 140, to: [100, 14] },
  'ice-cream-truck': { top: 120, to: [100, 18] },
  'city-bus': { top: 100, to: [50, 10] },
  'fire-truck': { top: 100, to: [50, 12] },
  'garbage-truck': { top: 90, to: [50, 12.5] },
  // small and off-road
  'go-kart': { top: 70, to: [50, 3.4] },
  'atv-quad': { top: 90, to: [50, 4] },
  tractor: { top: 40, to: [30, 7] },
  'golf-cart': { top: 25, to: [20, 5] },
  // motorcycles
  'moto-sport': { top: 280, to: [100, 3] },
  'moto-police': { top: 220, to: [100, 3.8] },
  'moto-cruiser': { top: 180, to: [100, 5] },
  'moto-dirt': { top: 120, to: [100, 5.5] },
  'moto-vespa': { top: 90, to: [50, 5] },
  'moto-electric': { top: 80, to: [50, 4] },
  // the simple model: pedalled, kicked and pushed
  bicycle: { top: 30, to: [20, 3.5] },
  'kids-bike': { top: 18, to: [12, 3] },
  'delivery-bike': { top: 25, to: [20, 3.2] },
  'kick-scooter': { top: 15, to: [12, 2.6] },
  'skateboard-ride': { top: 23, to: [15, 1.4] }, // (pushing hard: the skate park's kickers need the speed)
  // boats (physics/boat.ts reads them through `simplePerf`)
  rowboat: { top: 8, to: [5, 3] },
  'boat-kayak': { top: 10, to: [6, 2.5] },
  'boat-swan': { top: 8, to: [5, 3.5] },
  'boat-sail': { top: 16, to: [10, 7] },
  'boat-motor': { top: 60, to: [40, 6] },
  'boat-jetski': { top: 80, to: [50, 3.5] },
};

/** the default performance of a class (a vehicle missing from `PERF`) */
function classPerf(cls: VehicleClass | null, spec: VehicleSpec): VehiclePerf {
  switch (cls) {
    case 'sport':
      return { top: 250, to: [100, 4.8] };
    case 'race':
      return { top: 300, to: [100, 2.9] };
    case 'suv':
      return { top: 170, to: [100, 9.5] };
    case 'van':
      return { top: 145, to: [100, 15] };
    case 'bus':
      return { top: 100, to: [50, 10] };
    case 'truck':
      return { top: 100, to: [50, 12] };
    case 'tractor':
      return { top: 40, to: [30, 7] };
    case 'kart':
      return { top: 70, to: [50, 3.5] };
    case 'quad':
      return { top: 90, to: [50, 4] };
    case 'cart':
      return { top: 25, to: [20, 5] };
    case 'moto':
      switch (spec.engine) {
        case 'sport':
          return { top: 260, to: [100, 3.2] };
        case 'vtwin':
          return { top: 180, to: [100, 5] };
        case 'dirt':
          return { top: 120, to: [100, 5.5] };
        case 'electric':
          return { top: 80, to: [50, 4] };
        default:
          return { top: 90, to: [50, 5] };
      }
    case 'car':
      return { top: 175, to: [100, 11] };
    default:
      // bicycles, scooters, boards: what the catalog says (constant acceleration)
      return { top: spec.maxSpeed * 3.6, to: [spec.maxSpeed * 3.6 * 0.8, (spec.maxSpeed * 0.8) / Math.max(0.3, spec.acceleration)] };
  }
}

/** What a game may add to a vehicle's spec (play state: the vehicle is the game's, never saved). */
export interface VehicleTune {
  /** performance instead of the table's */
  perf?: VehiclePerf;
  /** a governor: the engine stops pulling at this speed, m/s (the parking game) */
  limit?: number;
}

/** a catalog vehicle, possibly tuned by a game (`perf` in its spec wins over the table) */
export type PerfDef = Pick<FurnitureDef, 'id' | 'size' | 'physics'> & { vehicle?: VehicleSpec & VehicleTune };

/** a game's tune of a vehicle: the old way (catalog-like top speed / acceleration) becomes a performance */
export function tuneOf(tune: Partial<VehicleSpec> & VehicleTune): Partial<VehicleSpec> & VehicleTune {
  if (tune.perf || (tune.maxSpeed === undefined && tune.acceleration === undefined)) return tune;
  const max = tune.maxSpeed;
  if (max === undefined) return tune;
  const acc = Math.max(0.3, tune.acceleration ?? max / 4);
  return { ...tune, perf: { top: max * 3.6, to: [max * 3.6 * 0.8, (max * 0.8) / acc] } };
}

/** the governor a game set on a vehicle, m/s (Infinity: none) */
export function limitOf(def: PerfDef): number {
  return def.vehicle?.limit ?? Infinity;
}

/** How fast a vehicle is (a game's tune, else the table, else its class's default). */
export function perfOf(def: PerfDef): VehiclePerf {
  const v = def.vehicle;
  if (!v) return { top: 0, to: [1, 1] };
  if (v.params && !v.perf) return { top: v.params.topSpeed * 3.6, to: [v.params.target.speed * 3.6, v.params.target.time] };
  return v.perf ?? PERF[def.id] ?? classPerf(vehicleClass(def), v);
}

/** top speed, m/s */
export function topSpeedOf(def: PerfDef): number {
  return perfOf(def).top / 3.6;
}

/**
 * The simple model's numbers (bicycles, scooters, boards): top speed (m/s) and a constant acceleration
 * (m/s²) that reaches the table's speed in the table's time.
 */
export function simplePerf(def: PerfDef): { max: number; accel: number } {
  const p = perfOf(def);
  return { max: Math.min(p.top / 3.6, limitOf(def)), accel: p.to[0] / 3.6 / Math.max(0.2, p.to[1]) };
}

/**
 * The simulation parameters of a catalog vehicle. `mass` = the rigid body's mass if known (so that the
 * tyres and the crash solver agree), else the class's. Returns null for vehicles that keep the simple
 * model (bicycles, kick scooters, boards). The engine's torque is a first estimate: `tunedParams`
 * (vehicleSim.ts) fits it to the performance by running the simulation.
 */
export function vehicleParams(def: PerfDef, mass?: number): VehicleParams | null {
  const cls = vehicleClass(def);
  const spec = def.vehicle;
  if (!cls || !spec) return null;
  if (spec.params) return { ...spec.params };
  // Keep tyre and track geometry aligned with the visible wheels. The torque curve
  // is still calibrated by the simulator, not a manufacturer engine map.
  const { track: realTrack, ...own } = MODEL_TUNE[def.id] ?? {};
  const t: ClassTune = { ...TUNE[cls], ...own, ...(realTrack ? { trackShare: realTrack / def.size.w } : {}) };
  const perf = perfOf(def);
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
  const top = Math.max(2, perf.top / 3.6);
  const target = { speed: Math.min(top * 0.97, perf.to[0] / 3.6), time: Math.max(0.5, perf.to[1]) };
  const r = t.wheel;
  const omegaRed = (redline * 2 * Math.PI) / 60;
  // the limiter in top gear sits just above the top speed
  const vTop = top * (transmission === 'gears' ? 1.015 : 1.0);
  const finalDrive = (omegaRed * r) / (gears[n - 1] * vTop);
  const efficiency = 0.9;
  // first guess: the launch a bit stronger than the average acceleration to the target speed
  const launch = Math.max(0.8, (target.speed / target.time) * t.launch);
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
    target,
    drag: 0.5 * 1.2 * t.cd * t.area,
    downforce: ((t.downforce ?? 0) * m) / 1000,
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
    maxPitch: cls === 'kart' || cls === 'race' ? 0.012 : 0.075,
    maxRoll: cls === 'kart' || cls === 'race' ? 0.014 : 0.09,
    twoWheels: cls === 'moto',
    maxLean: spec.lean ?? 0.6,
  };
}

/**
 * The "easy" assist's top speed, m/s: everyday vehicles stop pulling at 120 km/h (the city is small and
 * young drivers crash less), sports and race cars and sports bikes keep enough to be fun and controllable.
 */
export function easyCap(p: Pick<VehicleParams, 'cls' | 'topSpeed'>): number {
  const kmh = p.cls === 'race' ? 200 : p.cls === 'sport' ? 170 : p.cls === 'moto' ? 140 : 120;
  return Math.min(p.topSpeed, kmh / 3.6);
}

/** What the ground is made of under a wheel (from the walk world's surface). */
export type GroundKind = 'ice' | 'asphalt' | 'stone' | 'tile' | 'wood' | 'carpet' | 'metal' | 'grass' | 'dirt' | 'sand' | 'water';

const LOOSE: Record<GroundKind, boolean> = { ice: false, asphalt: false, stone: false, tile: false, wood: false, carpet: false, metal: false, grass: true, dirt: true, sand: true, water: false };

/** Grip multiplier and rolling resistance coefficient of a vehicle's tyres on a kind of ground. */
export function groundTraction(p: Pick<VehicleParams, 'rolling' | 'offroad'>, g: GroundKind): { grip: number; rolling: number } {
  const loose = LOOSE[g];
  const grip = loose ? MATERIALS[g].grip + (1 - MATERIALS[g].grip) * p.offroad * 0.65 : MATERIALS[g].grip;
  const roll = p.rolling * (loose ? 1 + (MATERIALS[g].rolling - 1) * (1 - p.offroad * 0.6) : MATERIALS[g].rolling);
  return { grip, rolling: roll };
}
