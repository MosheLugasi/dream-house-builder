/**
 * Vehicle damage – walk-mode play state, never saved: what a crash does to a car, a van or a bus.
 *
 * Pure (no three.js, tested): the render side (`render3d/drive/VehicleDamage.ts`) turns the results into
 * dents, scuffs, smashed lamps, a hanging bumper and smoke; the driving side reads `condition()`
 * (engine power left, steering pull). Coordinates are the vehicle's own (holder-local): +Z = front,
 * +X = the driver's left, +Y = up, origin on the ground at the footprint centre.
 *
 * Kid-friendly by design: small bumps only scuff the paint, the car never stops working (power never
 * drops below about half, the pull stays gentle), and a repair puts everything back.
 */

export type DamageZone = 'front' | 'rear' | 'left' | 'right';
export const DAMAGE_ZONES: readonly DamageZone[] = ['front', 'rear', 'left', 'right'];

/** lamp slots: front-left, front-right, rear-left, rear-right (left = +X) */
export type LampSlot = 0 | 1 | 2 | 3;

export interface BumperState {
  /** 0 = in place … 1 = hanging down at one end */
  sag: number;
  /** the end that came loose (+1 = left / +X, -1 = right) */
  side: 1 | -1;
  /** fell off */
  off: boolean;
}

export interface DamageState {
  /** how crumpled each side is, 0..1 */
  zones: Record<DamageZone, number>;
  /** smashed lamps (by `LampSlot`) */
  lamps: [boolean, boolean, boolean, boolean];
  bumperFront: BumperState;
  bumperRear: BumperState;
  /** bent front suspension: extra steering angle, rad (+ = pulls to the right) */
  bend: number;
  /** paint scuffs, 0..1 */
  scuff: number;
  /** number of hits that left a dent */
  dents: number;
  /** Tyre and hub damage in VehicleSim order: FL, FR, RL, RR. */
  wheels: [number, number, number, number];
}

/** size of the vehicle (its footprint and height), meters */
export interface DamageDims {
  w: number;
  d: number;
  h: number;
}

/** A collision as the vehicle felt it (contact point in vehicle coordinates). */
export interface DamageImpact {
  x: number;
  y: number;
  z: number;
  /** velocity change of the vehicle, m/s */
  dv: number;
  /** what it hit is made of (soft things barely scratch) */
  otherMaterial?: import('./profile').PhysMaterial;
}

/** A dent to press into the body (vehicle coordinates). */
export interface Dent {
  x: number;
  y: number;
  z: number;
  /** unit direction the panel is pushed in (horizontal, pointing into the vehicle) */
  nx: number;
  nz: number;
  /** meters */
  radius: number;
  depth: number;
  /** 0..1 how creased (rather than smooth) the dent is */
  crumple: number;
  zone: DamageZone;
}

export interface DamageHit {
  zone: DamageZone;
  /** 0..1 deformation of this hit (0: a scuff at most) */
  amount: number;
  /** 0..1 paint scuff of this hit */
  scuff: number;
  dent: Dent | null;
  /** lamps smashed by this hit */
  lamps: LampSlot[];
  /** the bumper of this end came loose or fell off with this hit */
  bumper: 'front' | 'rear' | null;
  bumperOff: boolean;
  /** 0..1 loudness of the crunch */
  crunch: number;
}

export interface DamageCondition {
  /** 0..1 overall damage (the HUD offers a repair above a few percent) */
  damage: number;
  /** engine power left, 0..1 */
  power: number;
  /** extra steering angle, rad */
  pull: number;
  /** 0..1 smoke from under the bonnet (steam first, dark smoke when badly damaged) */
  smoke: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** below this velocity change nothing bends (a scuff at most), m/s */
export const DENT_DV = 1.8;
/** velocity change that crumples a side completely in one go, m/s */
const FULL_DV = 13;
/** the most the suspension can be bent, rad */
const MAX_BEND = 0.045;

export function newDamage(): DamageState {
  return {
    zones: { front: 0, rear: 0, left: 0, right: 0 },
    lamps: [false, false, false, false],
    bumperFront: { sag: 0, side: 1, off: false },
    bumperRear: { sag: 0, side: 1, off: false },
    bend: 0,
    scuff: 0,
    dents: 0,
    wheels: [0, 0, 0, 0],
  };
}

/** How hard a hit is for the body, 0..1, from the velocity change and what was hit. */
export function hitSeverity(dv: number, otherMaterial?: DamageImpact['otherMaterial']): number {
  const soft = otherMaterial === 'soft' || otherMaterial === 'fabric' ? 0.3 : otherMaterial === 'rubber' ? 0.42 : otherMaterial === 'plastic' ? 0.6 : otherMaterial === 'wood' ? 0.85 : 1;
  return clamp(((dv - DENT_DV) / (FULL_DV - DENT_DV)) * soft, 0, 1);
}

/** Which side of the vehicle a point (vehicle coordinates) is on. */
export function zoneOf(x: number, z: number, dims: DamageDims): DamageZone {
  const ax = Math.abs(x) / Math.max(0.1, dims.w / 2);
  const az = Math.abs(z) / Math.max(0.1, dims.d / 2);
  if (az >= ax) return z >= 0 ? 'front' : 'rear';
  return x >= 0 ? 'left' : 'right';
}

/** Where the dent goes and which way the panel is pushed, for a contact point. */
export function dentFor(hit: DamageImpact, dims: DamageDims, amount: number): Dent {
  const hw = dims.w / 2;
  const hd = dims.d / 2;
  const zone = zoneOf(hit.x, hit.z, dims);
  // the contact point on the outline of the body, at panel height (the solver's contact points sit on
  // the corners of the collision box: under the sills or on the roof line)
  let x = clamp(hit.x, -hw, hw);
  let z = clamp(hit.z, -hd, hd);
  let nx = 0;
  let nz = 0;
  if (zone === 'front' || zone === 'rear') {
    const s = zone === 'front' ? 1 : -1;
    z = s * hd;
    nz = -s;
    // a corner: pushed in diagonally
    const corner = smooth(0.7, 1, Math.abs(x) / hw);
    nx = -Math.sign(x) * corner * 0.6;
  } else {
    const s = zone === 'left' ? 1 : -1;
    x = s * hw;
    nx = -s;
    const corner = smooth(0.75, 1, Math.abs(z) / hd);
    nz = -Math.sign(z) * corner * 0.6;
  }
  const l = Math.hypot(nx, nz) || 1;
  const scale = clamp(dims.w / 1.8, 0.7, 1.6);
  const y = clamp(hit.y, dims.h * 0.22, dims.h * 0.58);
  return {
    x,
    y,
    z,
    nx: nx / l,
    nz: nz / l,
    radius: (0.3 + 0.5 * amount) * scale,
    depth: (0.035 + 0.2 * amount) * Math.sqrt(scale),
    crumple: clamp(0.25 + amount, 0, 1),
    zone,
  };
}

/**
 * Apply a collision to the damage state (mutates `s`) and say what changed. `lamps`: whether the vehicle
 * has lamps that can break; `bumpers`: whether it has bumpers (karts, motorbikes do not).
 */
export function applyImpact(s: DamageState, dims: DamageDims, hit: DamageImpact, opts: { lamps?: boolean; bumpers?: boolean; dents?: boolean } = {}): DamageHit {
  const amount = hitSeverity(hit.dv, hit.otherMaterial);
  const zone = zoneOf(hit.x, hit.z, dims);
  const scuff = clamp((hit.dv - 1) / 6, 0, 1) * (hit.otherMaterial === 'soft' ? 0.3 : 1);
  s.scuff = clamp(s.scuff + scuff * 0.25, 0, 1);
  const out: DamageHit = { zone, amount, scuff, dent: null, lamps: [], bumper: null, bumperOff: false, crunch: 0 };
  if (amount <= 0) return out;
  s.zones[zone] = clamp(s.zones[zone] + amount * 0.6, 0, 1);
  out.crunch = clamp(0.25 + amount * 0.9, 0, 1);
  if (opts.dents !== false) {
    out.dent = dentFor(hit, dims, amount);
    s.dents++;
  }
  const hw = dims.w / 2;
  const hd = dims.d / 2;
  const fx = hit.x / Math.max(0.1, hw);
  const fz = hit.z / Math.max(0.1, hd);

  // A low, off-centre impact can buckle a rim. A door or roof hit misses the hubs.
  const low = 1 - smooth(0.45, 0.78, hit.y / Math.max(0.1, dims.h));
  const lateral = smooth(0.38, 0.86, Math.abs(fx));
  const axle = 1 - smooth(0.12, 0.52, Math.abs(Math.abs(fz) - 0.59));
  const index = (fz >= 0 ? 0 : 2) + (fx >= 0 ? 0 : 1);
  const hub = smooth(0.12, 0.92, amount) * low * lateral * axle;
  s.wheels[index] = Math.min(1, s.wheels[index] + hub * 0.85);

  // lamps: the ones at the struck corner, both on a hard square hit
  if (opts.lamps !== false) {
    const smash = (slot: LampSlot) => {
      if (!s.lamps[slot]) {
        s.lamps[slot] = true;
        out.lamps.push(slot);
      }
    };
    if (zone === 'front' || zone === 'rear') {
      const base = zone === 'front' ? 0 : 2;
      if (amount >= 0.12) {
        if (fx > 0.2) smash(base as LampSlot);
        else if (fx < -0.2) smash((base + 1) as LampSlot);
        else if (amount >= 0.3) {
          smash(base as LampSlot);
          smash((base + 1) as LampSlot);
        } else smash((base + (fx >= 0 ? 0 : 1)) as LampSlot);
      }
    } else if (amount >= 0.2 && Math.abs(fz) > 0.65) {
      const left = zone === 'left';
      smash(((fz > 0 ? 0 : 2) + (left ? 0 : 1)) as LampSlot);
    }
  }

  // bumpers: hang down at the struck end after a couple of hits, fall off when the end is wrecked
  if (opts.bumpers !== false && (zone === 'front' || zone === 'rear' || Math.abs(fz) > 0.7)) {
    const end = zone === 'front' || (zone !== 'rear' && fz > 0) ? 'front' : 'rear';
    const b = end === 'front' ? s.bumperFront : s.bumperRear;
    const crushed = s.zones[zone === 'left' || zone === 'right' ? end : zone];
    if (!b.off) {
      const before = b.sag;
      if (crushed > 0.3) {
        if (b.sag === 0) b.side = fx >= 0 ? 1 : -1;
        b.sag = clamp(b.sag + amount * 1.6, 0, 1);
      }
      if ((crushed > 0.85 && amount > 0.25) || (amount > 0.93 && Math.abs(fx) > 0.28 && low > 0.5)) b.off = true;
      if (b.sag !== before || b.off) {
        out.bumper = end;
        out.bumperOff = b.off;
      }
    }
  }

  // a knock at a front wheel bends the steering: the car pulls to that side
  const nearFrontWheel = zone === 'front' ? Math.abs(fx) > 0.45 : (zone === 'left' || zone === 'right') && fz > 0.2;
  if (nearFrontWheel && low > 0.25 && amount > 0.15) {
    const side = hit.x >= 0 ? 1 : -1; // +X = left: pulls left = negative steer
    s.bend = clamp(s.bend - side * amount * 0.022, -MAX_BEND, MAX_BEND);
  }
  return out;
}

/** What the damage does to the vehicle. `engineAt`: where the engine is (rear: buses, some vans). */
export function damageCondition(s: DamageState, opts: { engineAt?: 'front' | 'rear'; gentle?: boolean } = {}): DamageCondition {
  const z = s.zones;
  const max = Math.max(z.front, z.rear, z.left, z.right);
  const sum = z.front + z.rear + z.left + z.right;
  const lamps = s.lamps.filter(Boolean).length;
  const damage = clamp(max * 0.75 + (sum - max) * 0.2 + lamps * 0.02 + s.scuff * 0.08 + (s.bumperFront.off || s.bumperRear.off ? 0.05 : 0), 0, 1);
  const engine = opts.engineAt === 'rear' ? z.rear : z.front;
  // the engine coughs once the bonnet is badly crumpled (never below about half the power)
  let lost = 0.5 * smooth(0.35, 1, engine) + 0.12 * smooth(0.4, 1, damage);
  if (opts.gentle) lost *= 0.3;
  const power = clamp(1 - lost, 0.4, 1);
  const pull = opts.gentle ? s.bend * 0.4 : s.bend;
  const smoke = smooth(0.42, 0.95, engine);
  return { damage, power, pull, smoke };
}

/** front / rear share of smashed lamps (the lights contract's `broken`, 0..1) */
export function brokenLamps(s: { lamps: readonly boolean[] }): { front: number; rear: number } {
  return { front: (Number(s.lamps[0]) + Number(s.lamps[1])) / 2, rear: (Number(s.lamps[2]) + Number(s.lamps[3])) / 2 };
}

/** Is anything to repair? */
export function isDamaged(s: DamageState): boolean {
  return damageCondition(s).damage > 0.005 || s.dents > 0;
}

/**
 * Weight of a dent at distance `r` from its centre (smooth, 1 at the centre, 0 at the radius) and
 * its slope d(weight)/dr – used to press the vertices in and tilt their normals.
 */
export function dentFalloff(r: number, radius: number): { w: number; dw: number } {
  if (r >= radius) return { w: 0, dw: 0 };
  const q = 1 - (r * r) / (radius * radius);
  return { w: q * q, dw: (-4 * r * q) / (radius * radius) };
}
