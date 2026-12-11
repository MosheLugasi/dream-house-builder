/**
 * Aircraft (catalog vehicles with `vehicle.aircraft`): four aeroplanes and three helicopters. They are
 * flown in walk mode by `render3d/flight/` (the flight model is `physics/flight.ts`); the objects come from
 * `models.ts` (photographic models with a procedural stand-in) on the rig of `rig.ts`.
 * They have no rigid body (`physics: { body: 'none' }`): the flight code does their collisions itself.
 */
import type { FurnitureDef, VehicleSpec } from '../../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, sym, tint, type Ctx2D } from '../../kit';
import { slot } from '../_parts';
import { VM, carSeat } from '../_vehicleParts';
import type { AircraftSpec } from '../../../physics/flight';
import { AIRCRAFT_META } from './meta';
import { aircraftObject, preloadAircraftModels, type AircraftModelDef } from './models';
import type { AircraftMeta } from './rig';

type Colors = Record<string, string>;

/* ------------------------------------------------------------------ cabins */

/** two seats, an instrument panel and two control yokes for the models without a cabin */
function lightCabin(seatY: number, z: number, floor: number, panelZ: number, panelY: number): (k: Kit, c: Colors) => void {
  return (k, c) => {
    const seat = VM.seatLeather(c.seats ?? '#8d6b4c');
    for (const x of [0.3, -0.3]) carSeat(k, x, z, seatY, seat, 0.42, floor, false);
    const cab = VM.cabin('#2c2f35');
    k.box(1.0, 0.05, 1.6, cab, 0, floor - 0.05, z + 0.2);
    // panel with a few round dials and the two yokes
    k.rbox(1.02, 0.26, 0.1, 0.03, cab, 0, panelY - 0.13, panelZ, 1);
    const dial = VM.cabin('#d9dde3');
    for (let i = 0; i < 4; i++) {
      const d = k.cyl(0.035, 0.012, dial, 0.42 - i * 0.12, panelY, panelZ - 0.06);
      d.rotation.x = Math.PI / 2;
    }
    for (const x of [0.3, -0.3]) {
      k.rod([x, panelY - 0.05, panelZ - 0.05], [x, panelY - 0.06, panelZ - 0.22], 0.015, VM.trim());
      k.box(0.24, 0.035, 0.03, VM.trim(), x, panelY - 0.075, panelZ - 0.23);
    }
  };
}

function rider(x: number, y: number, z: number): VehicleSpec['rider'] {
  return { x, y, z, pose: 'sit', hands: { x: 0.12, y: y + 0.36, z: z + 0.46 } };
}

/* ------------------------------------------------------------------ plan symbols */

function planePlan(ctx: Ctx2D, c: Colors, m: AircraftMeta, opts: { wingZ: number; chord: number; tailZ: number; tailSpan: number; jet?: boolean; floats?: boolean }): void {
  sym(ctx, () => {
    const [w, , d] = m.size;
    const body = tint(c.body ?? '#f4f4f2', 0.2);
    const accent = c.accent ?? '#1d4fa0';
    const nose = d / 2;
    const tail = -d / 2;
    if (opts.floats) for (const s of [-1, 1]) D.rr(ctx, s * 1.3, 0.1, 0.5, d * 0.78, 0.25, '#d8dde2', INK, LINE_THIN);
    // wing (slightly tapered), tailplane
    D.poly(ctx, [[-w / 2, opts.wingZ + opts.chord * 0.35], [w / 2, opts.wingZ + opts.chord * 0.35], [w / 2, opts.wingZ - opts.chord * 0.55], [-w / 2, opts.wingZ - opts.chord * 0.55]], true, body, INK, LINE_THIN);
    D.poly(ctx, [[-opts.tailSpan / 2, opts.tailZ + 0.35], [opts.tailSpan / 2, opts.tailZ + 0.35], [opts.tailSpan / 2, opts.tailZ - 0.4], [-opts.tailSpan / 2, opts.tailZ - 0.4]], true, body, INK, LINE_THIN);
    // fuselage
    D.poly(ctx, [[0, nose], [0.45, nose - 0.5], [0.6, nose - d * 0.3], [0.5, nose - d * 0.55], [0.12, tail + 0.1], [-0.12, tail + 0.1], [-0.5, nose - d * 0.55], [-0.6, nose - d * 0.3], [-0.45, nose - 0.5]], true, body, INK, LINE_THIN);
    D.rr(ctx, 0, nose - d * 0.2, 0.75, d * 0.16, 0.2, '#cfe3ea', INK_SOFT, LINE_THIN);
    if (opts.jet) for (const s of [-1, 1]) D.rr(ctx, s * 1.15, tail + d * 0.3, 0.55, 2.2, 0.25, body, INK, LINE_THIN);
    else D.line(ctx, -0.9, nose + 0.02, 0.9, nose + 0.02, '#2b2d31', 0.06);
    D.line(ctx, -0.55, nose - d * 0.4, 0.55, nose - d * 0.4, accent, 0.05);
  });
}

function heliPlan(ctx: Ctx2D, c: Colors, m: AircraftMeta): void {
  sym(ctx, () => {
    const rotor = m.parts.rotor!;
    const body = tint(c.body ?? '#f4f4f2', 0.2);
    const cz = rotor.pivot[2];
    const nose = m.lights.nose[2];
    const tail = m.lights.tail[2];
    D.circle(ctx, 0, cz, rotor.radius, null, INK_SOFT, LINE_THIN);
    D.line(ctx, 0, cz - 0.5, 0, tail, INK, 0.18);
    D.rr(ctx, 0, tail + 0.3, 1.6, 0.3, 0.1, body, INK, LINE_THIN);
    D.ellipse(ctx, 0, (nose + cz - 1.4) / 2, 0.95, (nose - cz + 1.4) / 2, body, INK, LINE_THIN);
    D.ellipse(ctx, 0, nose - 0.8, 0.7, 0.6, '#cfe3ea', INK_SOFT, LINE_THIN);
    for (let i = 0; i < 2; i++) {
      const a = i * (Math.PI / 2) + 0.4;
      D.line(ctx, -Math.cos(a) * rotor.radius, cz - Math.sin(a) * rotor.radius, Math.cos(a) * rotor.radius, cz + Math.sin(a) * rotor.radius, '#2b2d31', 0.12);
    }
    D.line(ctx, 0.9, cz + 1.3, 0.9, cz - 1.3, INK, 0.06);
    D.line(ctx, -0.9, cz + 1.3, -0.9, cz - 1.3, INK, 0.06);
  });
}

/* ------------------------------------------------------------------ models */

const M = AIRCRAFT_META;

const TRAINER: AircraftModelDef = {
  file: 'plane_trainer',
  kind: 'plane',
  meta: M.plane_trainer,
  stripes: [
    [0.98, 1.12, 'accent'],
    [1.18, 1.23, 'accent'],
    [2.75, 3.2, 'accent'],
  ],
  interior: lightCabin(0.98, 0.85, 0.66, 1.75, 1.28),
  fallback: { highWing: true, radius: 0.62 },
};

const SPORT: AircraftModelDef = {
  file: 'plane_sport',
  kind: 'plane',
  meta: M.plane_sport,
  stripes: [
    [0.62, 0.95, 'accent'],
    [1.45, 1.55, 'accent'],
    [2.2, 2.8, 'accent'],
  ],
  interior: lightCabin(1.02, 0.95, 0.7, 1.85, 1.3),
  fallback: { radius: 0.6 },
};

const JET: AircraftModelDef = {
  file: 'plane_jet',
  kind: 'plane',
  meta: M.plane_jet,
  stripes: [
    [1.32, 1.42, 'accent'],
    [1.46, 1.5, 'accent'],
    [3.3, 4.0, 'accent'],
  ],
  interior: lightCabin(1.32, 4.55, 1.0, 5.4, 1.62),
  fallback: { jet: true, radius: 0.85 },
};

const SEA: AircraftModelDef = {
  file: 'plane_sea',
  kind: 'plane',
  meta: M.plane_sea,
  stripes: [
    [2.08, 2.22, 'accent'],
    [3.85, 4.3, 'accent'],
  ],
  interior: lightCabin(2.08, 0.85, 1.76, 1.75, 2.38),
  fallback: { highWing: true, floats: true, radius: 0.62 },
};

const HELI_LIGHT: AircraftModelDef = {
  file: 'heli_light',
  kind: 'helicopter',
  meta: M.heli_light,
  stripes: [[1.12, 1.24, 'accent']],
  fallback: { blades: 2 },
};

const HELI_RESCUE: AircraftModelDef = {
  file: 'heli_rescue',
  kind: 'helicopter',
  meta: M.heli_rescue,
  stripes: [
    [0.98, 1.18, 'accent'],
    [2.45, 3.05, 'accent'],
  ],
  beacon: ['#ff2a2a', '#ff2a2a'],
  fallback: { blades: 4 },
};

const HELI_POLICE: AircraftModelDef = {
  file: 'heli_police',
  kind: 'helicopter',
  meta: M.heli_police,
  stripes: [
    [0.95, 1.12, 'accent'],
    [1.16, 1.2, 'accent'],
  ],
  beacon: ['#2a5cff', '#ff2a2a'],
  fallback: { blades: 3 },
};

/* ------------------------------------------------------------------ flight specs */

const SPEC = {
  trainer: { kind: 'plane', mass: 1050, wing: 16.2, thrust: 2700, vMax: 58, roll: 1.6, pitch: 0.8, yaw: 0.5, wheelbase: 2.6, tailStrike: 0.22 },
  sport: { kind: 'plane', mass: 900, wing: 10.5, thrust: 4300, vMax: 80, roll: 3.2, pitch: 1.3, yaw: 0.8, wheelbase: 2.2, aerobatic: true, tailStrike: 0.2 },
  jet: { kind: 'plane', mass: 6000, wing: 24, thrust: 25500, vMax: 120, jet: true, flaps: 0.8, roll: 1.3, pitch: 0.55, yaw: 0.35, wheelbase: 5.2, retract: true, tailStrike: 0.2 },
  sea: { kind: 'plane', mass: 1250, wing: 16.2, thrust: 2900, vMax: 52, roll: 1.4, pitch: 0.75, yaw: 0.5, wheelbase: 2.6, floats: true, tailStrike: 0.2 },
  heliLight: { kind: 'helicopter', mass: 620, maxTilt: 0.32, yaw: 1.5, vMax: 45, rotor: 3.85, climb: 5 },
  heliRescue: { kind: 'helicopter', mass: 2800, maxTilt: 0.28, yaw: 1.1, vMax: 65, rotor: 5.1, climb: 6 },
  heliPolice: { kind: 'helicopter', mass: 2100, maxTilt: 0.3, yaw: 1.3, vMax: 62, rotor: 5.4, climb: 7 },
} satisfies Record<string, AircraftSpec>;

function vehicle(aircraft: AircraftSpec, m: AircraftMeta, seat: VehicleSpec['rider'], prompt: string, extra: Partial<VehicleSpec> = {}): VehicleSpec {
  const plane = aircraft.kind === 'plane';
  return {
    kind: 'other',
    maxSpeed: aircraft.vMax,
    acceleration: 2,
    wheelbase: plane ? aircraft.wheelbase : 2.4,
    maxSteer: 0.5,
    radius: Math.max(m.size[0], m.size[2]) / 2,
    rider: seat,
    // (the walk camera zooms out to 18 m at most)
    cameraDistance: Math.min(18, plane ? Math.max(14, m.size[0] * 1.45) : Math.max(13, m.extent[0] * 1.45)),
    prompt,
    exitSide: 1,
    aircraft,
    ...extra,
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
/** the catalog footprint: the whole aircraft with its lamps; a helicopter's holds the rotor disc */
function footprint(m: AircraftMeta): FurnitureDef['size'] {
  const rotor = m.parts.rotor;
  if (!rotor) return { w: r2(m.extent[0] + 0.3), d: r2(m.extent[2] + 0.3), h: r2(m.extent[1] + 0.2) };
  const rr = rotor.radius * 1.02 + 0.05;
  const w = 2 * Math.max(rr + Math.abs(rotor.pivot[0]), m.size[0] / 2 + 0.15);
  const d = 2 * Math.max(Math.abs(rotor.pivot[2]) + rr, m.lights.nose[2] + 0.3, 0.3 - m.lights.tail[2], m.size[2] / 2 + 0.15);
  return { w: r2(w), d: r2(d), h: r2(m.extent[1] + 0.2) };
}

function aircraftDef(o: {
  id: string;
  name: string;
  tags: string[];
  model: AircraftModelDef;
  colors: FurnitureDef['colors'];
  spec: AircraftSpec;
  rider: VehicleSpec['rider'];
  prompt: string;
  extra?: Partial<VehicleSpec>;
  plan: (ctx: Ctx2D, c: Colors) => void;
}): FurnitureDef {
  const m = o.model.meta;
  const def: FurnitureDef = {
    id: o.id,
    name: o.name,
    category: 'vehicle',
    group: 'כלי טיס',
    tags: ['כלי טיס', 'טיסה', ...o.tags],
    size: footprint(m),
    resize: false,
    colors: o.colors,
    noBake: true,
    physics: { body: 'none' },
    vehicle: vehicle(o.spec, m, o.rider, o.prompt, o.extra),
    build: ({ colors }) => aircraftObject(o.id, colors, o.model),
    draw2d: (ctx, c) => o.plan(ctx, c),
  };
  return def;
}

export const planeTrainer = aircraftDef({
  id: 'plane-trainer',
  name: 'מטוס אימון',
  tags: ['מטוס', 'מטוס קל', 'ססנה', 'כנף גבוהה'],
  model: TRAINER,
  colors: [slot('body', 'צבע', '#f5f5f2'), slot('accent', 'פסים', '#1f4f9e'), slot('seats', 'ריפוד', '#8d6b4c')],
  spec: SPEC.trainer,
  rider: rider(0.3, 0.98, 0.85),
  prompt: 'לטוס במטוס האימון',
  plan: (ctx, c) => planePlan(ctx, c, M.plane_trainer, { wingZ: 0.95, chord: 1.5, tailZ: -3.6, tailSpan: 3.4 }),
});

export const planeSport = aircraftDef({
  id: 'plane-sport',
  name: 'מטוס ספורט אקרובטי',
  tags: ['מטוס', 'אקרובטיקה', 'לולאה', 'מטוס ספורט', 'כנף נמוכה'],
  model: SPORT,
  colors: [slot('body', 'צבע', '#d8262f'), slot('accent', 'פסים', '#f6f6f2'), slot('seats', 'ריפוד', '#2f3238')],
  spec: SPEC.sport,
  rider: rider(0.3, 1.02, 0.95),
  prompt: 'לטוס במטוס הספורט',
  plan: (ctx, c) => planePlan(ctx, c, M.plane_sport, { wingZ: 1.25, chord: 1.6, tailZ: -3.5, tailSpan: 3.3 }),
});

export const planeJet = aircraftDef({
  id: 'plane-jet',
  name: 'מטוס סילון עסקי',
  tags: ['מטוס', 'סילון', 'ג\'ט', 'מטוס מנהלים'],
  model: JET,
  colors: [slot('body', 'צבע', '#f6f7f8'), slot('accent', 'פסים', '#16305f'), slot('seats', 'ריפוד', '#c9a77c')],
  spec: SPEC.jet,
  rider: rider(0.32, 1.32, 4.55),
  prompt: 'לטוס במטוס הסילון',
  plan: (ctx, c) => planePlan(ctx, c, M.plane_jet, { wingZ: 0.6, chord: 2.2, tailZ: -5.8, tailSpan: 5.2, jet: true }),
});

export const planeSea = aircraftDef({
  id: 'plane-sea',
  name: 'מטוס ימי',
  tags: ['מטוס', 'מטוס ימי', 'מצופים', 'ים', 'אגם'],
  model: SEA,
  colors: [slot('body', 'צבע', '#f3c623'), slot('accent', 'פסים', '#1e5aa8'), slot('seats', 'ריפוד', '#8d6b4c')],
  spec: SPEC.sea,
  rider: rider(0.3, 2.08, 0.85),
  prompt: 'לטוס במטוס הימי',
  plan: (ctx, c) => planePlan(ctx, c, M.plane_sea, { wingZ: 0.95, chord: 1.5, tailZ: -3.6, tailSpan: 3.4, floats: true }),
});

export const heliLight = aircraftDef({
  id: 'heli-light',
  name: 'מסוק קטן',
  tags: ['מסוק', 'הליקופטר', 'רוטור'],
  model: HELI_LIGHT,
  colors: [slot('body', 'צבע', '#c8202a'), slot('accent', 'פס', '#f5f5f2'), slot('seats', 'ריפוד', '#c9a77c')],
  spec: SPEC.heliLight,
  rider: rider(0.3, 1.25, 2.75),
  prompt: 'לטוס במסוק',
  plan: (ctx, c) => heliPlan(ctx, c, M.heli_light),
});

export const heliRescue = aircraftDef({
  id: 'heli-rescue',
  name: 'מסוק חילוץ',
  tags: ['מסוק', 'הליקופטר', 'חילוץ', 'הצלה', 'מד"א', 'אמבולנס אווירי', 'חירום'],
  model: HELI_RESCUE,
  colors: [slot('body', 'צבע', '#f6f6f2'), slot('accent', 'פסים', '#d8242b'), slot('seats', 'ריפוד', '#3f5f8a')],
  spec: SPEC.heliRescue,
  rider: rider(0.33, 1.1, 3.35),
  prompt: 'לטוס במסוק החילוץ',
  extra: { special: 'ambulance' },
  plan: (ctx, c) => heliPlan(ctx, c, M.heli_rescue),
});

export const heliPolice = aircraftDef({
  id: 'heli-police',
  name: 'מסוק משטרה',
  tags: ['מסוק', 'הליקופטר', 'משטרה', 'שוטר', 'חירום'],
  model: HELI_POLICE,
  colors: [slot('body', 'צבע', '#1d3f8f'), slot('accent', 'פסים', '#f5f5f2'), slot('seats', 'ריפוד', '#2f3238')],
  spec: SPEC.heliPolice,
  rider: rider(0.3, 1.05, 3.5),
  prompt: 'לטוס במסוק המשטרה',
  extra: { special: 'police' },
  plan: (ctx, c) => heliPlan(ctx, c, M.heli_police),
});

export const AIRCRAFT: FurnitureDef[] = [planeTrainer, planeSport, planeJet, planeSea, heliLight, heliRescue, heliPolice];

// (downloaded once the page is idle: the picker's thumbnails and the airfields then show the real models)
preloadAircraftModels([TRAINER, SPORT, JET, SEA, HELI_LIGHT, HELI_RESCUE, HELI_POLICE].map((m) => m.file));
