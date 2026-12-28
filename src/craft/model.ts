/**
 * A design turned into physics: what every part weighs and where, and what every part does to the air, the
 * ground and the water. Pure numbers for the simulation (`sim.ts`), the road vehicle parameters (`road.ts`) and
 * the workshop's gauges (`analyse.ts`).
 *
 * Positions are in the design's own frame (z from the body's middle, y from the ground); `cg` says where the
 * balance point is.
 */
import { areaOf, inLine, pairOf, styleOf, type CraftDesign, type EngineDesign } from './design';
import { BALLOON_SKIN, BODY_MATERIALS, ENGINES, FOILS, HELIUM_LIFT, JET_N, PILOT_KG, SEAT_KG, TYRES, isJet, type Foil } from './tables';
import { balloonAxes, boundsOf, cabinHalf, cabinSpan, floatRadius, sailSize, seatPlace, sectionZ, slices, wingAt, wingGeo } from './shape';

export const G = 9.81;
export const RHO = 1.225;
export const RHO_WATER = 1000;

/** something heavy at a place (pairs are two of them) */
export interface MassPoint {
  m: number;
  x: number;
  y: number;
  z: number;
  /** what it belongs to (the weight list) */
  of: MassGroup;
}

export type MassGroup = 'body' | 'cabin' | 'people' | 'wheels' | 'engine' | 'fuel' | 'wings' | 'extra';

/** a strip of a wing, tail or fin */
export interface Panel {
  wing: string;
  x: number;
  y: number;
  /** quarter chord */
  z: number;
  area: number;
  chord: number;
  /** unit normal (lift direction) and chord direction (towards the leading edge) */
  n: [number, number, number];
  c: [number, number, number];
  /** lift slope (finite wing), no-lift angle, … */
  slope: number;
  foil: Foil;
  /** 1 / (π · AR · e) */
  induced: number;
  /** how it answers the stick: share of full deflection for pitch (nose up), roll (right), yaw (right) */
  ctrl: [pitch: number, roll: number, yaw: number];
  /** engines whose propeller stream runs over it */
  blown: number[];
  /** 0…1: how much of the main wings' downwash it flies in */
  wash: number;
  /** strongest lift its structure carries, N */
  strong: number;
  /** a strip of a (nearly) level wing: counts for the lift */
  lifts: boolean;
}

export interface Thruster {
  id: string;
  design: EngineDesign;
  /** W that reach the propeller, rotor or wheels at full power */
  power: number;
  x: number;
  y: number;
  z: number;
  /** thrust (N) at 0, 5, 10 … m/s of forward speed */
  curve: number[];
  /** throttle time constant, s */
  lag: number;
  /** propeller / rotor disc, m² (0 = a jet) */
  disc: number;
  radius: number;
  /** rotors: +1 / −1 = which way it turns (its torque turns the body the other way), torque at full power, N·m */
  spin: number;
  torque: number;
  jet: boolean;
}

export interface ModelWheel {
  id: string;
  x: number;
  y: number;
  z: number;
  r: number;
  w: number;
  mu: number;
  roll: number;
  offroad: number;
  slide: number;
  peak: number;
  steer: boolean;
  drive: boolean;
  retract: boolean;
  /** weight on it standing still, N (0: it hangs in the air) */
  load: number;
  /** spring and damper, N/m, N·s/m */
  k: number;
  c: number;
}

/** a hard point that scrapes the ground */
export interface Bump {
  x: number;
  y: number;
  z: number;
  mu: number;
  part: 'belly' | 'nose' | 'tail' | 'tip' | 'top' | 'skid' | 'float';
}

/** a piece of hull that pushes water away */
export interface Buoy {
  x: number;
  z: number;
  /** bottom and height of the piece, m; plan area, m² */
  y: number;
  h: number;
  area: number;
  /** its length along the hull, m, and how blunt it meets the water (0 = a sharp bow) */
  len: number;
  blunt: number;
  /** the rise of the bottom towards the nose (planing) */
  rise: number;
}

export interface CraftModel {
  design: CraftDesign;
  style: 'drive' | 'fly' | 'hover';
  mass: number;
  points: MassPoint[];
  groups: Record<MassGroup, number>;
  cg: { y: number; z: number };
  /** about the axes through the centre of gravity: pitch (x), yaw (y), roll (z), kg·m² */
  I: { pitch: number; yaw: number; roll: number };
  panels: Panel[];
  /** main (level) wing area, m², mean chord, middle of its quarter chord line, m */
  wing: { area: number; mac: number; z: number; span: number };
  thrusters: Thruster[];
  /** what turns the wheels, W, and by which engines */
  wheelPower: number;
  wheels: ModelWheel[];
  bumps: Bump[];
  buoys: Buoy[];
  /** drag areas c_d·A, m²: from ahead, from the side, from below; where they act */
  drag: { front: number; side: number; top: number; y: number; z: number };
  /** the shape's drag coefficient and frontal area (gauges) */
  cd: number;
  frontal: number;
  /** volume of the body, m³ (long bodies want to turn sideways to the wind) */
  volume: number;
  balloon: { lift: number; y: number; z: number; drag: number } | null;
  sail: { area: number; y: number; z: number } | null;
  tailRotor: { z: number; y: number; force: number } | null;
  /** kg of fuel / battery and MJ in it */
  fuel: number;
  energy: number;
  bounds: ReturnType<typeof boundsOf>;
}

/** steps of `Thruster.curve`, m/s */
export const CURVE_STEP = 5;
const CURVE_N = 36;

/** Thrust of a propeller of `area` m² that gets `power` W, moving at `v` m/s through a fluid (momentum theory). */
export function propThrust(power: number, area: number, v: number, rho = RHO): number {
  if (!(power > 0) || !(area > 0)) return 0;
  // P = 2ρA·vi·(v + vi)² for the speed vi the propeller adds
  let vi = Math.cbrt(power / (2 * rho * area));
  for (let i = 0; i < 12; i++) {
    const f = 2 * rho * area * vi * (v + vi) * (v + vi) - power;
    const df = 2 * rho * area * ((v + vi) * (v + vi) + 2 * vi * (v + vi));
    vi = Math.max(1e-4, vi - f / df);
  }
  return 2 * rho * area * vi * (v + vi);
}

/** Blades can only grip so much air: the strongest thrust of a propeller whose tips stay below the speed of sound. */
export function bladeLimit(d: number, blades: number, rotor: boolean): number {
  const r = d / 2;
  const area = Math.PI * r * r;
  const chord = rotor ? 0.075 * r + 0.03 : 0.16 * r;
  const solidity = Math.min(0.4, (blades * chord) / (Math.PI * r));
  const tip = rotor ? 210 : 255;
  return 0.13 * RHO * area * solidity * tip * tip;
}

function thrusterOf(e: EngineDesign, x: number, spin: number): Thruster {
  const spec = ENGINES[e.kind];
  const jet = isJet(e.kind);
  const watts = e.kw * 1000;
  const r = e.d / 2;
  const base = { id: e.id, design: e, x, y: e.y, z: e.z, lag: spec.lag, spin: 0, torque: 0, jet };
  if (jet) {
    const full = e.kw * JET_N;
    return { ...base, power: watts, curve: Array.from({ length: CURVE_N }, (_, i) => full * Math.max(0.35, 1 - 0.0011 * i * CURVE_STEP)), disc: 0, radius: 0.1 + 0.02 * Math.sqrt(e.kw) };
  }
  if (e.out === 'wheels') return { ...base, power: watts * 0.9, curve: new Array(CURVE_N).fill(0), disc: 0, radius: 0 };
  if (e.out === 'water') {
    const dw = Math.min(0.55, 0.13 + 0.022 * Math.sqrt(e.kw));
    const area = (Math.PI * dw * dw) / 4;
    const p = watts * 0.52;
    return { ...base, power: p, curve: Array.from({ length: CURVE_N }, (_, i) => propThrust(p, area, i * CURVE_STEP, RHO_WATER)), disc: 0, radius: dw / 2 };
  }
  const rotor = e.out === 'rotor';
  const area = Math.PI * r * r;
  // (a third blade grips more air, and costs a little)
  const p = watts * (rotor ? 0.74 : 0.8) * (1 - 0.012 * (e.blades - 2));
  const limit = bladeLimit(e.d, e.blades, rotor);
  const omega = (rotor ? 210 : 230) / Math.max(0.1, r);
  return {
    ...base,
    y: rotor ? e.y + e.shaft : e.y,
    power: p,
    curve: Array.from({ length: CURVE_N }, (_, i) => Math.min(limit, propThrust(p, area, rotor ? i * CURVE_STEP * 0.12 : i * CURVE_STEP))),
    disc: area,
    radius: r,
    spin: rotor ? spin : 0,
    torque: rotor ? watts / omega : 0,
  };
}

/** thrust left at forward speed `v`, N at full power */
export function thrustAt(t: Pick<Thruster, 'curve'>, v: number): number {
  const f = Math.max(0, Math.min(CURVE_N - 1.001, v / CURVE_STEP));
  const i = Math.floor(f);
  return t.curve[i] + (t.curve[i + 1] - t.curve[i]) * (f - i);
}

/** strips of one half of a wing */
const STRIPS = { wing: 5, tail: 2, canard: 2, fin: 2, spoiler: 2 } as const;

function panelsOf(d: CraftDesign, cgz: number, thrusters: Thruster[]): Panel[] {
  const out: Panel[] = [];
  const level = d.wings.filter((w) => !w.up && w.role !== 'spoiler');
  const elevator = level.some((w) => w.ctrl && (w.role === 'tail' || w.role === 'canard'));
  const mains = level.filter((w) => w.role === 'wing');
  const mainZ = mains.length ? mains.reduce((s, w) => s + w.z * areaOf(w), 0) / mains.reduce((s, w) => s + areaOf(w), 0) : 0;
  for (const w of d.wings) {
    const geo = wingGeo(w);
    const foil = FOILS[w.foil];
    // a fin on a body works like one of about 1.5 times its height; end plates and bodies help the others less
    const ar = Math.max(0.3, geo.ar * (w.up ? 1.55 : 1));
    const sw = Math.tan((Math.abs(w.sweep) * Math.PI) / 180);
    const slope = (2 * Math.PI * ar) / (2 + Math.sqrt(4 + ar * ar * (1 + sw * sw)));
    const n = STRIPS[w.role];
    const mat = BODY_MATERIALS[w.mat];
    // bending: a long thin wing carries less (small tails are stiff)
    const strong = (mat.strength * (w.role === 'wing' ? 1.05e5 : 2.4e5) * geo.area * Math.max(0.03, foil.thick) * 1.0) / Math.max(1, geo.ar) ** 0.9;
    const sides: Array<1 | -1> = w.up && w.x <= 0.02 ? [1] : [1, -1];
    for (const side of sides)
      for (let i = 0; i < n; i++) {
        const s = (i + 0.5) / n;
        const p = wingAt(w, s, side);
        const area = (geo.half / n) * p.chord;
        const di = (w.dihedral * Math.PI) / 180;
        const inc = (w.inc * Math.PI) / 180;
        // level: up, leaning inwards with the dihedral; upright: to the left (+x)
        const flat: [number, number] = w.up ? [Math.cos(di), -side * Math.sin(di)] : [-side * Math.sin(di), Math.cos(di)];
        const nrm: [number, number, number] = [flat[0] * Math.cos(inc), flat[1] * Math.cos(inc), -Math.sin(inc)];
        const chd: [number, number, number] = [flat[0] * Math.sin(inc), flat[1] * Math.sin(inc), Math.cos(inc)];
        const z = p.z + p.chord / 4;
        const ctrl: [number, number, number] = [0, 0, 0];
        if (w.ctrl && w.role !== 'spoiler') {
          const behind = z < cgz ? -1 : 1;
          const vee = !w.up && Math.abs(w.dihedral) > 24;
          if (w.up) ctrl[2] = -behind; // rudder: nose right = the tail pushed to the left (+x)
          else if (w.role === 'tail' || w.role === 'canard') {
            ctrl[0] = behind;
            if (vee) ctrl[2] = side * 0.7 * behind;
          } else {
            if (s > 0.55 || n < 3) ctrl[1] = side; // right wing down = more lift on the left
            if (!elevator) ctrl[0] = z - p.chord * 0.22 < cgz ? -1 : 1;
          }
        }
        const blown = thrusters.flatMap((t, k) =>
          t.design.out === 'prop' && !t.jet && t.z > z - 0.2 && Math.abs(p.x - t.x) < t.radius * 0.95 && Math.abs(p.y - t.y) < t.radius * 1.1 ? [k] : [],
        );
        out.push({
          wing: w.id,
          x: p.x,
          y: p.y,
          z,
          area,
          chord: p.chord,
          n: nrm,
          c: chd,
          slope,
          foil,
          induced: 1 / (Math.PI * ar * 0.82),
          ctrl,
          blown,
          wash: !w.up && w.role !== 'wing' && z < mainZ - 0.3 ? 1 : 0,
          strong: (strong * area) / geo.area,
          lifts: !w.up && w.role !== 'spoiler',
        });
      }
  }
  return out;
}

function massPoints(d: CraftDesign, fuel: number): MassPoint[] {
  const pts: MassPoint[] = [];
  const put = (of: MassGroup, m: number, x: number, y: number, z: number) => {
    if (x > 0.02) {
      pts.push({ of, m: m / 2, x, y, z }, { of, m: m / 2, x: -x, y, z });
    } else pts.push({ of, m, x: 0, y, z });
  };
  const b = d.body;
  const mat = BODY_MATERIALS[b.mat];
  const skin = mat.kg * b.thick * (b.sealed ? 1.06 : 1);
  const sl = slices(b);
  for (const [i, s] of sl.entries()) {
    const caps = (i === 0 || i === sl.length - 1 ? s.area : 0) * skin;
    const m = s.ring * s.dz * skin + caps;
    const h = (s.hi - s.lo) / 2;
    // (the floor carries the frame: a little below the middle)
    const mid = b.y + (s.hi + s.lo) / 2 - h * 0.18;
    put('body', m / 2, s.w * 0.72, mid + h * 0.6, s.z);
    put('body', m / 2, s.w * 0.72, mid - h * 0.6, s.z);
  }
  const { z0, z1 } = cabinSpan(b, d.cabin);
  const c = d.cabin;
  const half = cabinHalf(d);
  const roofY = b.y + sectionZ(b, c.z).hi;
  if (c.kind === 'closed' || c.kind === 'bubble') {
    const area = (z1 - z0) * (2 * half + 2 * c.h) + 4 * half * c.h;
    put('cabin', area * (c.kind === 'closed' ? 0.45 * skin + 5 : Math.min(7, 1.2 + skin)), half * 0.7, roofY + c.h * 0.6, (z0 + z1) / 2);
  } else if (c.kind === 'open') put('cabin', 6, half * 0.5, roofY + 0.15, z1);
  const seat = seatPlace(d);
  put('people', PILOT_KG, 0, seat.y + 0.28, seat.z);
  if (c.kind !== 'none') put('cabin', c.kind === 'saddle' ? 5 : SEAT_KG * c.seats, 0, seat.y - 0.05, c.kind === 'saddle' ? seat.z : z0 + (z1 - z0) * 0.45);
  for (const w of d.wheels) {
    // wheel, tyre, brake and its suspension
    const one = TYRES[w.tyre].kg * 170 * w.r * w.r * (0.35 + 2.2 * w.w) + 1;
    put('wheels', one * pairOf(w), w.x, w.r, w.z);
  }
  for (const e of d.engines) {
    const spec = ENGINES[e.kind];
    const n = pairOf(e);
    put('engine', (spec.base + spec.perKw * e.kw) * n, e.x, e.y, e.z);
    if (e.out === 'prop' && !isJet(e.kind)) put('engine', (0.8 + (0.35 + 0.024 * e.kw) * e.d ** 2 * (e.blades / 2)) * n, e.x, e.y, e.z + (e.push ? -0.3 : 0.3));
    if (e.out === 'rotor' && !isJet(e.kind)) put('engine', (3 + 0.75 * e.d ** 1.75 * (e.blades / 2)) * n, e.x, e.y + e.shaft, e.z);
  }
  if (fuel > 0) put('fuel', fuel, 0, b.y + sectionZ(b, 0).lo + 0.18, 0);
  for (const w of d.wings) {
    const geo = wingGeo(w);
    const kg = geo.area * BODY_MATERIALS[w.mat].kg * 0.62 * (0.75 + FOILS[w.foil].thick * 2) + 1;
    const sides: Array<1 | -1> = w.up && w.x <= 0.02 ? [1] : [1, -1];
    const n = 4;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += wingAt(w, (i + 0.5) / n, 1).chord;
    for (const side of sides)
      for (let i = 0; i < n; i++) {
        const p = wingAt(w, (i + 0.5) / n, side);
        pts.push({ of: 'wings', m: ((kg / sides.length) * p.chord) / sum, x: p.x, y: p.y, z: p.z + p.chord * 0.08 });
      }
  }
  for (const x of d.extras) {
    if (x.kind === 'ballast') put('extra', x.size, x.x, x.y, x.z);
    else if (x.kind === 'fuel') put('fuel', x.size, x.x, x.y, x.z);
    else if (x.kind === 'tailrotor') put('extra', 4 + 3 * x.size ** 2, 0, x.y, x.z);
    else if (x.kind === 'floats') put('extra', 2 * (4 + 5.2 * x.size), Math.max(0.3, x.x), floatRadius(x.size), x.z);
    else if (x.kind === 'skids') put('extra', 2 * (2 + 2.4 * x.size), Math.max(0.3, x.x), 0.06, x.z);
    else if (x.kind === 'sail') put('extra', 5 + 1.6 * x.size, 0, x.y + sailSize(x.size).h * 0.4, x.z);
    else if (x.kind === 'balloon') {
      const { r, l } = balloonAxes(x.size);
      put('extra', 4 * Math.PI * r * ((r + 2 * l) / 3) * BALLOON_SKIN + 4, 0, x.y, x.z);
    }
  }
  return pts;
}

/** Weight on each wheel standing still on level ground (stiff body, equal springs); 0 = it does not reach the ground. */
function restLoads(wheels: ReadonlyArray<{ x: number; z: number }>, mass: number, cgz: number): number[] {
  const W = mass * G;
  let on = wheels.map((_, i) => i);
  for (let round = 0; round < wheels.length; round++) {
    // load = A + B·(z − cgz) (left and right carry the same)
    const n = on.length;
    if (!n) break;
    const dz = on.map((i) => wheels[i].z - cgz);
    const s1 = dz.reduce((a, b) => a + b, 0);
    const s2 = dz.reduce((a, b) => a + b * b, 0);
    const det = n * s2 - s1 * s1;
    if (det < 1e-3) return wheels.map((_, i) => (on.includes(i) ? W / n : 0));
    const A = (W * s2) / det;
    const B = (-W * s1) / det;
    const load = dz.map((z) => A + B * z);
    if (load.every((l) => l >= -1e-6)) return wheels.map((_, i) => (on.includes(i) ? load[on.indexOf(i)] : 0));
    const worst = load.indexOf(Math.min(...load));
    const z = wheels[on[worst]].z;
    const rest = on.filter((i) => Math.abs(wheels[i].z - z) > 0.01);
    if (!rest.length) return wheels.map((_, i) => (on.includes(i) ? W / n : 0));
    on = rest;
  }
  return wheels.map(() => W / Math.max(1, wheels.length));
}

export function buildModel(d: CraftDesign): CraftModel {
  const b = d.body;
  // ---- fuel: every engine brings a small tank (or battery), more can be added
  let own = 0;
  let energy = 0;
  let extraFuel = 0;
  for (const x of d.extras) if (x.kind === 'fuel') extraFuel += x.size;
  let kwAll = 0;
  let perKg = 0;
  for (const e of d.engines) {
    const spec = ENGINES[e.kind];
    if (!spec.energy) continue;
    const n = pairOf(e);
    own += n * (e.kind === 'electric' ? 12 + 0.8 * e.kw : 4 + (isJet(e.kind) ? 0.5 : 0.22) * e.kw);
    kwAll += e.kw * n;
    perKg += spec.energy * e.kw * n;
  }
  own = Math.min(own, 320);
  const fuel = kwAll > 0 ? own + extraFuel : extraFuel;
  if (kwAll > 0) energy = (perKg / kwAll) * fuel;
  const points = massPoints(d, kwAll > 0 ? own : 0);
  // ---- weight and balance
  let mass = 0;
  let sy = 0;
  let sz = 0;
  const groups: Record<MassGroup, number> = { body: 0, cabin: 0, people: 0, wheels: 0, engine: 0, fuel: 0, wings: 0, extra: 0 };
  for (const p of points) {
    mass += p.m;
    sy += p.m * p.y;
    sz += p.m * p.z;
    groups[p.of] += p.m;
  }
  const cg = { y: sy / mass, z: sz / mass };
  const I = { pitch: 0, yaw: 0, roll: 0 };
  for (const p of points) {
    const dy = p.y - cg.y;
    const dz = p.z - cg.z;
    // (every lump is about 30 cm big itself)
    const o = p.m * 0.015;
    I.pitch += p.m * (dy * dy + dz * dz) + o;
    I.yaw += p.m * (p.x * p.x + dz * dz) + o;
    I.roll += p.m * (p.x * p.x + dy * dy) + o;
  }
  // ---- engines
  const thrusters: Thruster[] = [];
  let turn = 1;
  for (const e of d.engines) {
    if (pairOf(e) === 2) {
      thrusters.push(thrusterOf(e, e.x, 1), thrusterOf(e, -e.x, -1));
    } else {
      thrusters.push(thrusterOf(e, 0, turn));
      if (e.out === 'rotor') turn = -turn;
    }
  }
  const wheelPower = thrusters.reduce((s, t) => s + (t.design.out === 'wheels' && !t.jet ? t.power : 0), 0);
  // ---- wings
  const panels = panelsOf(d, cg.z, thrusters);
  const wing = { area: 0, mac: 0, z: 0, span: 0 };
  for (const p of panels) {
    if (!p.lifts || p.wash) continue; // (a tail in the wash of the wing carries hardly anything)
    wing.area += p.area;
    wing.mac += p.area * p.chord;
    wing.z += p.area * p.z;
  }
  if (wing.area > 0) {
    wing.mac /= wing.area;
    wing.z /= wing.area;
  }
  for (const w of d.wings) if (!w.up) wing.span = Math.max(wing.span, w.span);
  // ---- wheels
  const flat = d.wheels.flatMap((w) => (pairOf(w) === 2 ? [{ w, x: w.x }, { w, x: -w.x }] : [{ w, x: 0 }]));
  const loads = restLoads(
    flat.map((f) => ({ x: f.x, z: f.w.z })),
    mass,
    cg.z,
  );
  const wheels: ModelWheel[] = flat.map(({ w, x }, i) => {
    const t = TYRES[w.tyre];
    // springs: about 1.9 Hz under the weight they carry (at least a fair share)
    const carry = Math.max(loads[i] / G, (mass / Math.max(1, flat.length)) * 0.4);
    const om = 2 * Math.PI * 1.9;
    // wide tyres grip a little more, narrow ones on a heavy vehicle less
    const press = loads[i] / Math.max(1e-3, w.w * w.r);
    const mu = t.mu * Math.max(0.72, Math.min(1.12, 1.1 - press / 400000));
    return { id: w.id, x, y: w.r, z: w.z, r: w.r, w: w.w, mu, roll: t.roll * Math.sqrt(0.3 / w.r), offroad: Math.min(1, t.offroad * (0.75 + w.r * 0.6)), slide: t.slide, peak: t.peak, steer: w.steer, drive: w.drive, retract: w.retract, load: loads[i], k: carry * om * om, c: 2 * 0.42 * om * carry };
  });
  // ---- the shape in the air
  const sl = slices(b);
  let frontal = 0.02;
  let wet = 0;
  let side = 0;
  let sideY = 0;
  let sideZ = 0;
  let top = 0;
  let volume = 0;
  for (const s of sl) {
    frontal = Math.max(frontal, s.area);
    wet += s.ring * s.dz;
    const h = s.hi - s.lo;
    side += h * s.dz;
    sideY += h * s.dz * (b.y + (s.hi + s.lo) / 2);
    sideZ += h * s.dz * s.z;
    top += 2 * s.w * s.dz;
    volume += s.area * s.dz;
  }
  const first = sl[sl.length - 1];
  const last = sl[0];
  const nose = Math.min(1, first.area / frontal);
  const tail = Math.min(1, last.area / frontal);
  // a blunt nose piles the air up, a blunt tail drags a wake along, long skins rub
  let cd = (0.0042 * wet) / frontal + 0.46 * nose ** 1.5 * (1 - 0.5 * b.round) + 0.2 * tail ** 1.1 + 0.02;
  let cda = cd * frontal;
  const { z0: c0, z1: c1 } = cabinSpan(b, d.cabin);
  const half = cabinHalf(d);
  const cb = d.cabin;
  if (cb.kind === 'closed' || cb.kind === 'bubble') {
    const a = 2 * half * cb.h;
    const steep = cb.h / Math.max(0.05, cb.front * (c1 - c0));
    const drop = cb.h / Math.max(0.05, cb.rear * (c1 - c0));
    cda += a * (0.05 + 0.15 * Math.min(2, steep) + 0.09 * Math.min(2, drop)) * (cb.kind === 'bubble' ? 0.6 : 1);
    frontal += a * 0.85;
    side += cb.h * (c1 - c0) * 0.8;
    sideY += cb.h * (c1 - c0) * 0.8 * (b.y + sectionZ(b, cb.z).hi + cb.h / 2);
    sideZ += cb.h * (c1 - c0) * 0.8 * ((c0 + c1) / 2);
  } else {
    cda += cb.kind === 'open' ? 0.17 : cb.kind === 'saddle' ? 0.3 : 0.36;
    frontal += cb.kind === 'open' ? 0.2 : 0.45;
  }
  for (const w of d.wheels) {
    const s = sectionZ(b, w.z);
    const hidden = w.x < s.w && w.r * 2 > b.y + s.lo;
    const share = w.retract ? 0 : hidden ? 0.16 : 0.85;
    cda += pairOf(w) * 2 * w.r * w.w * share * 0.8;
  }
  for (const x of d.extras) {
    if (x.kind === 'floats') cda += 2 * Math.PI * floatRadius(x.size) ** 2 * 0.22;
    if (x.kind === 'skids') cda += 0.09;
    if (x.kind === 'sail') cda += 0.12;
  }
  for (const e of d.engines) if (e.x > sectionZ(b, e.z).w) cda += 2 * 0.09;
  cd = cda / frontal;
  // ---- hard points
  const bumps: Bump[] = [];
  const point = (x: number, y: number, z: number, part: Bump['part'], mu = 0.45) => {
    bumps.push({ x, y, z, mu, part });
    if (x > 0.02) bumps.push({ x: -x, y, z, mu, part });
  };
  for (const [t, part] of [[0, 'tail'], [0.25, 'belly'], [0.5, 'belly'], [0.75, 'belly'], [1, 'nose']] as const) {
    const z = (t - 0.5) * b.len;
    const s = sectionZ(b, z);
    point(s.w * 0.75, b.y + s.lo, z, part);
  }
  const roof = cb.kind === 'closed' || cb.kind === 'bubble' ? cb.h : cb.kind === 'none' ? 0 : 0.45;
  point(half * 0.7, b.y + sectionZ(b, cb.z).hi + roof, cb.z, 'top');
  for (const w of d.wings) {
    const p = wingAt(w, 1, 1);
    if (w.up && w.x <= 0.02) point(0, p.y, p.z, 'tip');
    else point(Math.abs(p.x), p.y, p.z, 'tip');
  }
  // ---- what floats
  const buoys: Buoy[] = [];
  const hull = b.sealed ? 1 : b.mat === 'wood' ? 0.32 : b.mat === 'plastic' || b.mat === 'fibre' ? 0.05 : 0;
  if (hull > 0) {
    const n = 8;
    const hs = slices(b, n);
    for (const [i, s] of hs.entries()) {
      const next = hs[Math.min(n - 1, i + 1)];
      const prev = hs[Math.max(0, i - 1)];
      const rise = (next.lo - prev.lo) / Math.max(0.05, next.z - prev.z);
      const h = (s.hi - s.lo) * hull;
      const area = (s.area / (s.hi - s.lo)) * s.dz;
      // left and right half: a wide hull is stiff against rolling
      for (const sd of [1, -1]) buoys.push({ x: sd * s.w * 0.55, z: s.z, y: b.y + s.lo, h, area: area / 2, len: s.dz, blunt: i === n - 1 ? 1 : Math.max(0, (s.area - next.area) / Math.max(0.02, frontal)), rise });
    }
  }
  for (const x of d.extras) {
    if (x.kind === 'floats') {
      const r = floatRadius(x.size);
      const n = 5;
      for (const sd of [1, -1])
        for (let i = 0; i < n; i++) {
          const f = (i + 0.5) / n - 0.5;
          const taper = i === n - 1 ? 0.55 : i === 0 ? 0.8 : 1;
          buoys.push({ x: sd * Math.max(0.3, x.x), z: x.z + f * x.size, y: 0, h: 2 * r, area: ((Math.PI * r * r) / (2 * r)) * (x.size / n) * taper, len: x.size / n, blunt: i === n - 1 ? 0.3 : 0.08, rise: i === n - 1 ? 0.22 : 0.02 });
        }
      for (const f of [-0.5, 0, 0.45]) point(Math.max(0.3, x.x), 0, x.z + f * x.size, 'float', 0.35);
    }
    if (x.kind === 'skids') for (const f of [-0.5, 0.5]) point(Math.max(0.3, x.x), 0, x.z + f * x.size, 'skid', 0.4);
  }
  // ---- the odd ones
  const gas = { lift: 0, y: 0, z: 0, drag: 0 };
  let sail: CraftModel['sail'] = null;
  let tailRotor: CraftModel['tailRotor'] = null;
  const rotorWatts = thrusters.reduce((s, t) => s + (t.design.out === 'rotor' ? t.power : 0), 0);
  for (const x of d.extras) {
    if (x.kind === 'balloon') {
      const { r } = balloonAxes(x.size);
      const lift = x.size * HELIUM_LIFT * G;
      gas.lift += lift;
      gas.y += x.y * lift;
      gas.z += x.z * lift;
      gas.drag += Math.PI * r * r * 0.06;
    } else if (x.kind === 'sail') sail = { area: x.size, y: x.y + sailSize(x.size).h * 0.42, z: x.z };
    else if (x.kind === 'tailrotor') {
      const area = (Math.PI * x.size * x.size) / 4;
      tailRotor = { z: x.z, y: x.y, force: Math.min(bladeLimit(x.size, 2, false) * 0.6, propThrust(rotorWatts * 0.14, area, 0)) };
    }
  }
  const balloon = gas.lift > 0 ? { ...gas, y: gas.y / gas.lift, z: gas.z / gas.lift } : null;
  return {
    design: d,
    style: styleOf(d),
    mass,
    points,
    groups,
    cg,
    I,
    panels,
    wing,
    thrusters,
    wheelPower,
    wheels,
    bumps,
    buoys,
    drag: { front: cda, side: side * 0.75, top: top * 0.9, y: sideY / side, z: sideZ / side },
    cd,
    frontal,
    volume,
    balloon,
    sail,
    tailRotor,
    fuel,
    energy,
    bounds: boundsOf(d),
  };
}

/** does it lift itself out of the water (sealed hull, floats, wood…)? kg of water it can push away */
export const buoyancy = (m: Pick<CraftModel, 'buoys'>): number => m.buoys.reduce((s, b) => s + b.area * b.h * RHO_WATER, 0);
export const floats = (m: Pick<CraftModel, 'buoys' | 'mass'>): boolean => buoyancy(m) > m.mass * 1.15;

/** ridden like a motorcycle: all wheels in one line, on the road */
export const leans = (m: Pick<CraftModel, 'design' | 'style'>): boolean => m.style === 'drive' && inLine(m.design);

export interface Stability {
  /** how far the balance point is ahead of the point where the lift acts, in wing chords (+ = steady) */
  margin: number;
  /** where that point is, m */
  neutral: number;
  /** does the tail turn back into the wind? > 0: yes (per m² of body side) */
  yaw: number;
}

/** Does it straighten itself out? (the strips' lift slopes against the body, which wants to turn sideways) */
export function stabilityOf(m: CraftModel): Stability {
  const dw = m.wing.span > 0.1 ? Math.min(0.75, (2 * m.wing.area * 4.6) / (Math.PI * m.wing.span ** 2)) : 0;
  let a = 0;
  let az = 0;
  let side = 0;
  let sz = 0;
  for (const p of m.panels) {
    const up = p.slope * p.area * p.n[1] ** 2 * (p.wash ? 1 - dw : 1);
    a += up;
    az += up * p.z;
    const sd = p.slope * p.area * p.n[0] ** 2;
    side += sd;
    sz += sd * (m.cg.z - p.z);
  }
  const body = 1.4 * m.volume;
  const neutral = a > 0 ? az / a + body / a : m.cg.z;
  return { neutral, margin: a > 0 ? (m.cg.z - neutral) / Math.max(0.2, m.wing.mac) : 0, yaw: (sz - body - m.drag.side * (m.drag.z - m.cg.z) * 0.3) / Math.max(1, m.drag.side) };
}
