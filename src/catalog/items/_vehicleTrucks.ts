/**
 * More drivable vehicles (procedural, see `_vehicleShapes.ts`): pickup, open jeep, convertible sports car,
 * golf cart, go-kart, taxi and police car (on the photographic sedan), ambulance, ice-cream van, fire engine,
 * garbage truck and a city bus.
 *
 * Bodies below the beltline are solid side-profile slabs with wheel arches; above it the cabins are hollow
 * (roof, pillars, glass), so the seated driver shows through the windows. Lamps are per vehicle (they light
 * up after dusk / when braking); the emergency vehicles' beacons flash while their special (Q) is on.
 */
import * as THREE from 'three';
import type { FurnitureDef, VehicleSpec } from '../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, lighten, sym, tint, type Ctx2D } from '../kit';
import { slot } from './_parts';
import { VM, arcBandGeo, carSeat, cylX, lens, memo, plate, steeringWheel, type WheelSpec } from './_vehicleParts';
import { SEDAN, carFamily, sedanCar } from './_vehicleCars';
import { modelCar, preloadCarModels, rearBench, seatFabric, vehicleLamps, type CarModel } from './_vehicleModels';
import { assembleCar, greenhouse, hookLamps, hullOutline, lightBar, pane, rail, side, type CarWheel, type ZY } from './_vehicleShapes';

type Colors = Record<string, string>;

/* ================================================================== shared parts */

const labelMats = new Map<string, THREE.MeshStandardMaterial>();

/** Material with `text` written on it (canvas texture in the browser, plain colour in Node). */
function labelMat(text: string, bg: string, fg: string, aspect: number, glow = false): THREE.MeshStandardMaterial {
  const key = `${text}|${bg}|${fg}|${aspect.toFixed(1)}|${glow}`;
  let m = labelMats.get(key);
  if (m) return m;
  let map: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.height = 96;
    cv.width = Math.round(96 * Math.max(1, Math.min(8, aspect)));
    const c = cv.getContext('2d');
    if (c) {
      c.fillStyle = bg;
      c.fillRect(0, 0, cv.width, cv.height);
      c.fillStyle = fg;
      c.font = '800 64px Arial, "Noto Sans Hebrew", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, cv.width / 2, cv.height / 2 + 3, cv.width - 16);
      map = new THREE.CanvasTexture(cv);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
    }
  }
  m = new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : bg, map, roughness: 0.5, metalness: 0 });
  if (glow) {
    m.emissive.set('#ffffff');
    m.emissiveMap = map;
    m.emissiveIntensity = 0.55;
  }
  // (merged per vehicle on their own, near only: see `CarModel.extras`)
  m.userData.label = true;
  labelMats.set(key, m);
  return m;
}

/** A flat sign `w` x `h` with `text`, facing +Z turned by `rotY`, centred at (x, y, z). */
export function label(k: Kit, text: string, w: number, h: number, bg: string, fg: string, x: number, y: number, z: number, rotY = 0, glow = false): THREE.Mesh {
  const m = k.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), labelMat(text, bg, fg, w / h, glow)), x, y, z);
  m.rotation.y = rotY;
  m.castShadow = false;
  return m;
}

function sideMirror(k: Kit, x: number, y: number, z: number, mat: THREE.Material, s = 1): void {
  const sx = Math.sign(x);
  k.beam([sx * (Math.abs(x) - 0.12 * s), y - 0.04, z], [x, y, z - 0.02], 0.03, 0.025, mat);
  k.rbox(0.07 * s, 0.13 * s, 0.1 * s, 0.03, mat, x, y - 0.065 * s, z);
  const g = k.box(0.06 * s, 0.11 * s, 0.006, M.mirror(), x, y - 0.055 * s, z - 0.052 * s);
  g.castShadow = false;
}

/** Four wheels (two axles; `zr2` adds a second rear axle) */
function wheels4(x: number, zf: number, zr: number, spec: WheelSpec, rim: THREE.Material, zr2?: number, xr = x): CarWheel[] {
  const w: CarWheel[] = [
    { x, z: zf, steer: true, spec, rim },
    { x: -x, z: zf, steer: true, spec, rim },
  ];
  for (const z of zr2 === undefined ? [zr] : [zr, zr2]) w.push({ x: xr, z, steer: false, spec, rim }, { x: -xr, z, steer: false, spec, rim });
  return w;
}

/** Driver position + hands on a `steeringWheel(k, x, z, seatY, tilt, r, col, dz, dy)` */
function driver(x: number, z: number, seatY: number, wheel: [number, number, number, number, number]): VehicleSpec['rider'] {
  const [, r, , dz, dy] = wheel;
  return { x, y: seatY, z, pose: 'sit', hands: { x: r * 0.92, y: seatY + dy, z: z + dz - 0.01 } };
}

/** Driver of a model vehicle: seat cushion [x, top, centre z] and the steering wheel (centre, radius). */
export function modelDriver(seat: [number, number, number], wheel: [number, number, number], r: number): VehicleSpec['rider'] {
  return { x: seat[0], y: seat[1], z: seat[2] - 0.08, pose: 'sit', hands: { x: r * 0.92, y: wheel[1], z: wheel[2] - 0.01 } };
}

/** black wheel-arch flare (off-road look) */
function flare(k: Kit, x: number, z: number, r: number, w = 0.3): void {
  k.geo(arcBandGeo(r + 0.04, r + 0.12, -0.05, Math.PI + 0.05, w, 20), VM.plastic(), x, r, z);
}

/** Top view of a car-like vehicle: body, glass, wheels. */
function plan(ctx: Ctx2D, body: string, w: number, z0: number, z1: number, glass: Array<[number, number]>, wheels: Array<[number, number, number]>, r = 0.2): void {
  for (const [x, z, wr] of wheels) D.rr(ctx, x, z, 0.24, wr * 2, 0.06, '#3b3d42', null);
  D.rr(ctx, 0, (z0 + z1) / 2, w, z1 - z0, r, tint(body, 0.25), INK, LINE_THIN);
  for (const [a, b] of glass) D.rr(ctx, 0, (a + b) / 2, w * 0.78, Math.abs(b - a), 0.06, '#cfe3ea', INK_SOFT, LINE_THIN);
}

/** six-pointed Magen David Adom star (thin, facing ±X), centred at the origin */
function starGeo(r: number): THREE.BufferGeometry {
  return memo(`mda-star|${r}`, () => {
    const s = new THREE.Shape();
    for (let i = 0; i < 12; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 6;
      const rr = i % 2 ? r * 0.58 : r;
      if (i === 0) s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: false });
    g.translate(0, 0, -0.004);
    return g;
  });
}

/* ================================================================== pickup truck */

const PICKUP_WHEEL: WheelSpec = { r: 0.39, w: 0.26, rimR: 0.25, style: 'alloy5' };
const PICKUP = { zf: 1.72, zr: -1.62, x: 0.8, seat: 0.98, hipX: 0.4, hipZ: 0.12, wheel: [0.45, 0.19, 0.3, 0.5, 0.42] as [number, number, number, number, number] };

function pickupStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const chrome = VM.chrome();
  const r = PICKUP_WHEEL.r;
  const arches: Array<[number, number, number]> = [
    [PICKUP.zf, r, r + 0.07],
    [PICKUP.zr, r, r + 0.07],
  ];
  // cab + hood and the bed floor in one side profile, the bed sides and tailgate as panels
  const top: ZY[] = [[2.66, 0.84], [2.62, 1.12], [2.36, 1.19], [1.15, 1.27], [-0.45, 1.27], [-0.5, 0.92], [-2.62, 0.92]];
  side(k, 'pickup-hull', hullOutline(top, 0.44, arches), 1.92, paint, 0.05, 0, false);
  const bedSide: ZY[] = hullOutline([[-0.5, 1.27], [-2.62, 1.27]], 0.86, [[PICKUP.zr, r, r + 0.07]]);
  for (const s of [-1, 1]) side(k, 'pickup-bedside', bedSide, 0.06, paint, 0.015, s * 0.93, false);
  k.rbox(1.9, 0.38, 0.06, 0.02, paint, 0, 0.9, -2.6);
  k.box(1.8, 0.02, 2.05, VM.liner('#2c2e32'), 0, 0.92, -1.55);
  greenhouse(k, { key: 'pickup', w: 1.82, ws: [[1.12, 1.27], [0.45, 1.84]], back: [[-0.38, 1.84], [-0.44, 1.27]], paint });
  // grille, bumpers, door handles, mirrors, steps
  k.rbox(1.3, 0.3, 0.05, 0.03, VM.plastic(), 0, 0.83, 2.65);
  for (let i = 0; i < 4; i++) k.box(1.2, 0.012, 0.02, chrome, 0, 0.88 + i * 0.065, 2.68);
  k.rbox(2.0, 0.2, 0.18, 0.05, chrome, 0, 0.5, 2.64);
  k.rbox(1.96, 0.16, 0.16, 0.05, chrome, 0, 0.52, -2.66);
  for (const s of [-1, 1]) {
    sideMirror(k, s * 1.02, 1.48, 1.0, VM.plastic());
    k.rbox(0.02, 0.03, 0.14, 0.01, chrome, s * 0.965, 1.14, 0.0);
    k.rbox(0.16, 0.04, 1.6, 0.02, VM.plastic(), s * 0.98, 0.42, 0.05);
  }
  // cabin
  const seat = seatFabric(c);
  carSeat(k, PICKUP.hipX, PICKUP.hipZ, PICKUP.seat, seat, 0.5, 0.6);
  carSeat(k, -PICKUP.hipX, PICKUP.hipZ, PICKUP.seat, seat, 0.5, 0.6);
  const [t, wr, col, dz, dy] = PICKUP.wheel;
  steeringWheel(k, PICKUP.hipX, PICKUP.hipZ, PICKUP.seat, t, wr, col, dz, dy);
  k.rbox(1.76, 0.28, 0.4, 0.06, VM.cabin('#2a2c30'), 0, 1.08, 0.92);
  plate(k, '58-311-24', 0.66, 2.75, 'front', 0.42, 0.09);
  plate(k, '58-311-24', 0.74, -2.635, 'rear', 0.42, 0.09);
  return k.g;
}

/** photographic crew-cab pickup with a tonneau cover (procedural pickup above while it loads) */
const PICKUP_MODEL: CarModel = {
  file: 'pickup',
  wheelX: 0.885,
  zf: 1.827,
  zr: -1.761,
  radius: 0.39,
  plates: [
    { dir: 'front', y: 0.85, z: 2.844, w: 0.32, h: 0.073 },
    { dir: 'rear', y: 0.805, z: -2.714, w: 0.39, h: 0.085 },
  ],
  plateText: '58-311-24',
};

export const carPickup: FurnitureDef = {
  id: 'car-pickup',
  name: 'טנדר',
  category: 'vehicle',
  tags: ['טנדר', 'פיקאפ', 'משאית קטנה', 'מכונית'],
  size: { w: 2.32, d: 5.7, h: 1.96 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#b8312f'), slot('seats', 'ריפוד', '#5d5a55')],
  noBake: true,
  vehicle: {
    kind: 'car',
    engine: 'petrol',
    maxSpeed: 13,
    acceleration: 2.8,
    wheelbase: PICKUP_MODEL.zf - PICKUP_MODEL.zr,
    maxSteer: 0.5,
    radius: 1.55,
    rider: modelDriver([0.445, 0.89, 0.686], [0.436, 1.155, 1.026], 0.161),
    cameraDistance: 8.5,
    prompt: 'לנהוג בטנדר',
  },
  build: ({ colors: c }) => modelCar('car-pickup', c, PICKUP_MODEL, { key: 'car-pickup', statics: () => pickupStatic(c), wheel: PICKUP_WHEEL, rimMat: VM.wheelAlloy() }, carPickup.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(1.04, 1.06);
      plan(ctx, c.body, 1.92, -2.66, 2.66, [[1.1, 0.45], [-0.38, -0.44]], [
        [0.8, PICKUP.zf, 0.39],
        [-0.8, PICKUP.zf, 0.39],
        [0.8, PICKUP.zr, 0.39],
        [-0.8, PICKUP.zr, 0.39],
      ]);
      D.rr(ctx, 0, -0.42, 1.82, 0.84 + 0.02, 0.05, lighten(c.body, 0.35), INK_SOFT, LINE_THIN);
      D.rr(ctx, 0, -1.56, 1.76, 2.06, 0.03, '#5a5d62', INK, LINE_THIN);
    }),
};

/* ================================================================== open jeep */

const JEEP_WHEEL: WheelSpec = { r: 0.39, w: 0.28, rimR: 0.21, style: 'steel' };
const JEEP = { zf: 1.28, zr: -1.22, x: 0.78, seat: 0.86, floor: 0.62, hipX: 0.38, hipZ: 0.02, wheel: [0.5, 0.18, 0.3, 0.48, 0.42] as [number, number, number, number, number] };

function jeepStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const black = M.metal('#202226', 0.45, 0.7);
  const r = JEEP_WHEEL.r;
  // hood block, tub floor, tub sides with the rear arches, rear wall
  side(k, 'jeep-hood', hullOutline([[2.03, 0.76], [2.0, 1.1], [1.92, 1.17], [0.92, 1.2]], 0.5, [[JEEP.zf, r, r + 0.08]]), 1.72, paint, 0.04, 0, false);
  k.box(1.72, 0.12, 2.94, paint, 0, 0.5, -0.55);
  const tub = hullOutline([[0.94, 1.12], [-2.0, 1.12]], 0.5, [[JEEP.zr, r, r + 0.08]]);
  for (const s of [-1, 1]) side(k, 'jeep-tub', tub, 0.06, paint, 0.02, s * 0.83, false);
  k.rbox(1.72, 0.62, 0.06, 0.02, paint, 0, 0.5, -1.99);
  for (const z of [JEEP.zf, JEEP.zr]) for (const s of [-1, 1]) flare(k, s * 0.82, z, r);
  // seven-slot grille, round lamp housings, bumpers, spare wheel
  k.rbox(1.1, 0.4, 0.04, 0.03, paint, 0, 0.72, 2.03);
  for (let i = -3; i <= 3; i++) k.rbox(0.07, 0.3, 0.02, 0.02, VM.plastic(), i * 0.13, 0.77, 2.05);
  k.rbox(1.92, 0.16, 0.18, 0.03, black, 0, 0.5, 2.1);
  k.rbox(1.8, 0.14, 0.14, 0.03, black, 0, 0.52, -2.07);
  const spare = new THREE.TorusGeometry(r - 0.11, 0.11, 10, 28);
  k.geo(spare, VM.tire(), 0, 1.0, -2.18);
  k.geo(cylX(r - 0.16, 0.12, 20).rotateY(Math.PI / 2), M.paint('#3a3c40', 0.4), 0, 1.0, -2.16);
  // windscreen frame and the roll cage
  pane(k, [0.95, 1.2], [0.86, 1.66], 1.5, VM.carGlass());
  for (const s of [-1, 1]) k.beam([s * 0.8, 1.18, 0.95], [s * 0.8, 1.7, 0.86], 0.06, 0.06, paint, 0.015);
  k.beam([-0.8, 1.7, 0.86], [0.8, 1.7, 0.86], 0.06, 0.06, paint, 0.015);
  for (const z of [-0.36, -1.75]) {
    k.tube(
      [
        [-0.8, 1.12, z],
        [-0.8, 1.72, z],
        [0.8, 1.72, z],
        [0.8, 1.12, z],
      ],
      0.035,
      black,
      { tension: 0.1 },
    );
  }
  for (const s of [-1, 1]) {
    k.rod([s * 0.8, 1.72, 0.86], [s * 0.8, 1.72, -0.36], 0.035, black);
    k.rod([s * 0.8, 1.72, -0.36], [s * 0.8, 1.72, -1.75], 0.035, black);
    sideMirror(k, s * 0.95, 1.18, 0.9, black, 0.9);
  }
  // seats, wheel, dash
  const seat = seatFabric(c);
  carSeat(k, JEEP.hipX, JEEP.hipZ, JEEP.seat, seat, 0.48, JEEP.floor);
  carSeat(k, -JEEP.hipX, JEEP.hipZ, JEEP.seat, seat, 0.48, JEEP.floor);
  rearBench(k, seat, 1.5, -1.2, JEEP.seat, JEEP.floor);
  const [t, wr, col, dz, dy] = JEEP.wheel;
  steeringWheel(k, JEEP.hipX, JEEP.hipZ, JEEP.seat, t, wr, col, dz, dy);
  k.rbox(1.66, 0.22, 0.26, 0.05, VM.cabin('#2a2c30'), 0, 0.96, 0.8);
  plate(k, '71-204-38', 0.72, -2.03, 'rear', 0.4, 0.09);
  return k.g;
}

/** photographic open utility jeep: grille, round lamps, rear spare wheel (procedural jeep above while it loads) */
const JEEP_MODEL: CarModel = {
  file: 'jeep',
  wheelX: 0.67,
  zf: 1.025,
  zr: -0.995,
  radius: 0.36,
  plates: [{ dir: 'rear', y: 0.66, z: -1.515, w: 0.36, h: 0.08 }],
  plateText: '71-204-38',
};

export const carJeep: FurnitureDef = {
  id: 'car-jeep',
  name: "ג'יפ שטח",
  category: 'vehicle',
  tags: ["ג'יפ", 'שטח', 'ספארי', 'מכונית'],
  size: { w: 1.64, d: 3.31, h: 1.85 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#d9b24a'), slot('seats', 'ריפוד', '#3b3c40')],
  noBake: true,
  vehicle: {
    kind: 'car',
    engine: 'petrol',
    maxSpeed: 12,
    acceleration: 3,
    wheelbase: JEEP_MODEL.zf - JEEP_MODEL.zr,
    maxSteer: 0.55,
    radius: 1.3,
    rider: modelDriver([0.27, 0.89, -0.165], [0.28, 1.15, 0.035], 0.182),
    cameraDistance: 6.5,
    prompt: "לנהוג בג'יפ",
  },
  build: ({ colors: c }) => modelCar('car-jeep', c, JEEP_MODEL, { key: 'car-jeep', statics: () => jeepStatic(c), wheel: JEEP_WHEEL, rimMat: M.paint('#3a3c40', 0.4) }, carJeep.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(0.94, 0.81);
      plan(ctx, c.body, 1.74, -2.05, 2.05, [[0.96, 0.84]], [
        [0.8, JEEP.zf, 0.39],
        [-0.8, JEEP.zf, 0.39],
        [0.8, JEEP.zr, 0.39],
        [-0.8, JEEP.zr, 0.39],
      ]);
      D.rr(ctx, 0, -0.5, 1.56, 2.8, 0.05, '#4a4c52', INK, LINE_THIN);
      for (const z of [-0.36, -1.75]) D.line(ctx, -0.8, z, 0.8, z, INK, 0.04);
      D.circle(ctx, 0, -2.18, 0.12, '#3b3d42', INK, LINE_THIN);
    }),
};

/* ================================================================== convertible sports car */

const SPORTS_WHEEL: WheelSpec = { r: 0.33, w: 0.25, rimR: 0.235, style: 'alloy10' };
const SPORTS = { zf: 1.36, zr: -1.24, x: 0.79, seat: 0.47, floor: 0.2, hipX: 0.38, hipZ: -0.08, wheel: [0.55, 0.17, 0.25, 0.46, 0.4] as [number, number, number, number, number] };

function sportsStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const r = SPORTS_WHEEL.r;
  const top: ZY[] = [[2.2, 0.42], [2.17, 0.56], [2.0, 0.64], [1.4, 0.72], [0.95, 0.79], [0.88, 0.8], [-0.4, 0.8], [-0.52, 0.86], [-1.7, 0.88], [-2.12, 0.82], [-2.2, 0.62]];
  side(k, 'sports-hull', hullOutline(top, 0.18, [
    [SPORTS.zf, r, r + 0.05],
    [SPORTS.zr, r, r + 0.05],
  ]), 1.86, paint, 0.07, 0, false);
  // cockpit tub, seats with headrest fairings, roll hoops
  k.box(1.5, 0.02, 1.28, VM.cabin('#2a2c30'), 0, 0.79, 0.24);
  const seat = M.leather(c.seats);
  for (const s of [-1, 1]) {
    carSeat(k, s * SPORTS.hipX, SPORTS.hipZ, SPORTS.seat, seat, 0.48, SPORTS.floor, false);
    k.sphere(0.5, paint, s * SPORTS.hipX, 0.86, -0.62, 0.36, 0.13, 0.6, 16);
    k.tube(
      [
        [s * SPORTS.hipX - 0.16, 0.86, -0.42],
        [s * SPORTS.hipX - 0.13, 1.12, -0.42],
        [s * SPORTS.hipX + 0.13, 1.12, -0.42],
        [s * SPORTS.hipX + 0.16, 0.86, -0.42],
      ],
      0.022,
      VM.chrome(),
      { tension: 0.2 },
    );
  }
  const [t, wr, col, dz, dy] = SPORTS.wheel;
  steeringWheel(k, SPORTS.hipX, SPORTS.hipZ, SPORTS.seat, t, wr, col, dz, dy);
  k.rbox(1.5, 0.12, 0.3, 0.05, VM.cabin('#2a2c30'), 0, 0.72, 0.78);
  // raked windscreen with a thin frame
  pane(k, [0.96, 0.8], [0.6, 1.12], 1.4, VM.carGlass());
  for (const s of [-1, 1]) k.beam([s * 0.72, 0.8, 0.96], [s * 0.7, 1.12, 0.6], 0.035, 0.035, VM.trim(), 0.01);
  k.beam([-0.7, 1.12, 0.6], [0.7, 1.12, 0.6], 0.035, 0.035, VM.trim(), 0.01);
  // intakes, splitter, diffuser and exhausts
  k.rbox(1.0, 0.12, 0.04, 0.03, VM.plastic(), 0, 0.32, 2.19);
  for (const s of [-1, 1]) {
    const v = k.rbox(0.02, 0.14, 0.5, 0.04, VM.plastic(), s * 0.94, 0.4, -0.75);
    v.rotation.y = s * 0.05;
    k.geo(cylX(0.045, 0.12, 14).rotateY(Math.PI / 2), VM.chrome(), s * 0.35, 0.3, -2.2);
    sideMirror(k, s * 0.96, 0.92, 0.72, paint, 0.85);
  }
  k.rbox(1.3, 0.1, 0.1, 0.03, VM.plastic(), 0, 0.2, -2.15);
  plate(k, '12-345-67', 0.52, -2.205, 'rear', 0.4, 0.09);
  return k.g;
}

/** photographic convertible roadster (procedural car above while it loads) */
const ROADSTER: CarModel = {
  file: 'roadster',
  wheelX: 0.77,
  zf: 1.208,
  zr: -1.182,
  radius: 0.328,
  plates: [
    { dir: 'front', y: 0.532, z: 2.048, w: 0.32, h: 0.073 },
    { dir: 'rear', y: 0.447, z: -1.93, w: 0.39, h: 0.085 },
  ],
  plateText: '12-345-67',
};

export const carSports: FurnitureDef = {
  id: 'car-sports',
  name: 'מכונית ספורט פתוחה',
  category: 'vehicle',
  tags: ['ספורט', 'קבריולט', 'מהירה', 'מכונית', 'רודסטר'],
  size: { w: 2.1, d: 4.1, h: 1.23 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#d8262b'), slot('seats', 'עור', '#e8ddc8')],
  noBake: true,
  vehicle: {
    kind: 'car',
    engine: 'sport',
    maxSpeed: 19,
    acceleration: 5,
    wheelbase: ROADSTER.zf - ROADSTER.zr,
    maxSteer: 0.45,
    radius: 1.15,
    rider: modelDriver([0.42, 0.52, 0.06], [0.42, 0.87, 0.42], 0.17),
    cameraDistance: 7,
    prompt: 'לנהוג במכונית הספורט',
  },
  build: ({ colors: c }) => modelCar('car-sports', c, ROADSTER, { key: 'car-sports', statics: () => sportsStatic(c), wheel: SPORTS_WHEEL, rimMat: VM.wheelAlloy() }, carSports.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(1.04, 0.92);
      plan(ctx, c.body, 1.86, -2.2, 2.2, [[0.96, 0.62]], [
        [0.8, SPORTS.zf, 0.33],
        [-0.8, SPORTS.zf, 0.33],
        [0.8, SPORTS.zr, 0.33],
        [-0.8, SPORTS.zr, 0.33],
      ], 0.5);
      for (const s of [-1, 1]) D.rr(ctx, s * SPORTS.hipX, 0.0, 0.46, 0.6, 0.1, tint(c.seats, 0.1), INK, LINE_THIN);
    }),
};

/* ================================================================== golf cart */

const GOLF_WHEEL: WheelSpec = { r: 0.22, w: 0.2, rimR: 0.13, style: 'steel' };
const GOLF = { zf: 0.82, zr: -0.82, x: 0.5, seat: 0.64, hipX: 0.27, hipZ: -0.12, wheel: [0.95, 0.16, 0.42, 0.46, 0.34] as [number, number, number, number, number] };

function golfStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const white = M.plastic('#f3f3ef');
  const r = GOLF_WHEEL.r;
  // front cowl in two tiers (a wide lower body, a narrower rounded hood on top), black bumper and grille
  side(k, 'golf-cowl', [[1.2, 0.3], [1.23, 0.5], [1.21, 0.68], [1.1, 0.72], [0.5, 0.72], [0.42, 0.5], [0.46, 0.3]], 1.12, paint, 0.05);
  side(k, 'golf-hood', [[1.13, 0.66], [1.02, 0.8], [0.72, 0.88], [0.52, 0.88], [0.46, 0.66]], 0.92, paint, 0.06);
  k.rbox(1.16, 0.1, 0.08, 0.035, VM.plastic(), 0, 0.27, 1.26);
  k.rbox(0.34, 0.1, 0.03, 0.02, VM.plastic(), 0, 0.42, 1.27);
  for (const z of [GOLF.zf, GOLF.zr]) for (const s of [-1, 1]) k.geo(arcBandGeo(r + 0.03, r + 0.06, 0.1, Math.PI - 0.1, 0.22, 12), paint, s * GOLF.x, r, z);
  k.rbox(1.1, 0.07, 1.04, 0.02, M.rubber('#2e3034'), 0, 0.26, -0.02);
  side(k, 'golf-rear', [[-0.48, 0.28], [-0.48, 0.6], [-1.12, 0.62], [-1.18, 0.5], [-1.14, 0.28]], 1.14, white, 0.05, 0, false);
  // bench seat with backrest, roof on four posts, windscreen
  k.rbox(1.0, 0.12, 0.48, 0.05, M.leather(c.seats), 0, GOLF.seat - 0.12, GOLF.hipZ - 0.06);
  const back = k.rbox(1.0, 0.42, 0.08, 0.04, M.leather(c.seats), 0, GOLF.seat + 0.02, -0.4);
  back.rotation.x = -0.12;
  for (const s of [-1, 1]) {
    k.rod([s * 0.5, 0.8, 0.52], [s * 0.52, 1.86, 0.56], 0.022, white);
    k.rod([s * 0.52, 0.6, -0.52], [s * 0.52, 1.86, -0.58], 0.022, white);
    k.rod([s * 0.52, GOLF.seat + 0.18, -0.36], [s * 0.52, GOLF.seat + 0.18, 0.1], 0.016, white);
  }
  k.rbox(1.24, 0.06, 1.62, 0.03, white, 0, 1.84, -0.02);
  pane(k, [0.53, 0.86], [0.56, 1.8], 1.0, M.glass('#d8e6ec', 0.3), 0.01);
  // golf bag on the rear rack, steering wheel, dash
  k.cyl(0.13, 0.82, M.fabric('#2f5d8c'), 0, 0.62, -0.98);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    k.rod([Math.cos(a) * 0.06, 1.3, -0.98 + Math.sin(a) * 0.06], [Math.cos(a) * 0.08, 1.56, -0.98 + Math.sin(a) * 0.08], 0.01, M.steel());
    k.sphere(0.03, M.metal('#3a3c40', 0.3, 0.9), Math.cos(a) * 0.08, 1.58, -0.98 + Math.sin(a) * 0.08, 1, 0.7, 1.6);
  }
  const [t, wr, col, dz, dy] = GOLF.wheel;
  steeringWheel(k, GOLF.hipX, GOLF.hipZ, GOLF.seat, t, wr, col, dz, dy);
  k.rbox(0.9, 0.08, 0.16, 0.03, VM.plastic(), 0, 0.8, 0.5);
  return k.g;
}

export const golfCart: FurnitureDef = {
  id: 'golf-cart',
  name: 'רכב גולף',
  category: 'vehicle',
  tags: ['גולף', 'עגלה חשמלית', 'חשמלי'],
  size: { w: 1.26, d: 2.62, h: 1.92 },
  resize: false,
  colors: [slot('body', 'צבע', '#2f8f5a'), slot('seats', 'מושב', '#f1ece0')],
  noBake: true,
  vehicle: {
    kind: 'car',
    engine: 'electric',
    maxSpeed: 7,
    acceleration: 2.4,
    wheelbase: GOLF.zf - GOLF.zr,
    maxSteer: 0.55,
    radius: 1.0,
    rider: driver(GOLF.hipX, GOLF.hipZ, GOLF.seat, GOLF.wheel),
    cameraDistance: 5.5,
    prompt: 'לנהוג ברכב הגולף',
  },
  build: ({ colors: c }) =>
    assembleCar({
      id: 'golf-cart',
      colors: c,
      statics: () => golfStatic(c),
      wheels: wheels4(GOLF.x, GOLF.zf, GOLF.zr, GOLF_WHEEL, M.paint('#d9dadb', 0.4)),
      lamps: (k, l) => {
        for (const s of [-1, 1]) {
          lens(k, l.head, s * 0.33, 0.57, 1.272, 0.15, 0.08, 0.02, 'front');
          lens(k, l.tail, s * 0.4, 0.52, -1.17, 0.1, 0.06, 0.015, 'rear');
        }
      },
    }),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const z of [GOLF.zf, GOLF.zr]) for (const s of [-1, 1]) D.rr(ctx, s * GOLF.x, z, 0.2, 0.44, 0.06, '#3b3d42', null);
      D.rr(ctx, 0, -0.02, 1.24, 1.62, 0.12, '#f3f3ef', INK, LINE_THIN);
      D.rr(ctx, 0, 0.86, 1.1, 0.7, 0.25, tint(c.body, 0.2), INK, LINE_THIN);
      D.circle(ctx, 0, -0.98, 0.13, '#2f5d8c', INK, LINE_THIN);
    }),
};

/* ================================================================== go-kart */

const KART_FRONT: WheelSpec = { r: 0.135, w: 0.13, rimR: 0.085, style: 'alloy5' };
const KART_REAR: WheelSpec = { r: 0.14, w: 0.2, rimR: 0.085, style: 'alloy5' };
const KART = { zf: 0.55, zr: -0.5, xf: 0.52, xr: 0.56, seat: 0.2, hipX: 0, hipZ: -0.16, wheel: [1.0, 0.15, 0.36, 0.5, 0.3] as [number, number, number, number, number] };

function kartStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = M.plastic(c.body);
  const tube = M.metal('#c9ccd0', 0.35, 0.9);
  // tube frame, floor pan
  for (const s of [-1, 1]) rail(k, s * 0.24, [[0.78, 0.1], [0.5, 0.09], [-0.5, 0.09], [-0.62, 0.12]], 0.016, tube);
  for (const z of [0.55, -0.5]) k.rod([-0.6, 0.12, z], [0.6, 0.12, z], 0.018, tube);
  k.rbox(0.5, 0.02, 1.0, 0.01, M.metal('#2a2c30', 0.5, 0.6), 0, 0.07, 0.1);
  // nose cone, side pods, bucket seat
  side(k, 'kart-nose', [[0.92, 0.1], [0.94, 0.2], [0.7, 0.3], [0.45, 0.28], [0.42, 0.12]], 0.6, paint, 0.04);
  for (const s of [-1, 1]) side(k, 'kart-pod', [[0.32, 0.12], [0.26, 0.24], [-0.28, 0.24], [-0.36, 0.12]], 0.18, paint, 0.03, s * 0.4);
  const seat = M.plastic(c.seats);
  k.rbox(0.38, 0.05, 0.4, 0.04, seat, 0, KART.seat - 0.06, KART.hipZ - 0.04);
  const back = k.rbox(0.38, 0.42, 0.06, 0.05, seat, 0, KART.seat - 0.02, KART.hipZ - 0.24);
  back.rotation.x = -0.35;
  // engine and exhaust (right rear), chain guard, bumper, number plate
  k.rbox(0.18, 0.2, 0.22, 0.03, M.metal('#3a3c40', 0.45, 0.85), -0.32, 0.1, -0.42);
  k.geo(cylX(0.06, 0.04, 16), M.metal('#d23b2b', 0.4, 0.6), -0.43, 0.24, -0.38);
  k.rod([-0.26, 0.25, -0.36], [-0.2, 0.22, -0.7], 0.025, M.steel());
  k.rod([-0.6, 0.18, -0.74], [0.6, 0.18, -0.74], 0.02, tube);
  for (const s of [-1, 1]) k.rod([s * 0.6, 0.18, -0.74], [s * 0.6, 0.12, -0.5], 0.02, tube);
  k.rbox(0.24, 0.18, 0.02, 0.04, M.plastic('#f2f2ee'), 0, 0.32, -0.42);
  const [t, wr, col, dz, dy] = KART.wheel;
  steeringWheel(k, KART.hipX, KART.hipZ, KART.seat, t, wr, col, dz, dy);
  return k.g;
}

export const goKart: FurnitureDef = {
  id: 'go-kart',
  name: 'קארטינג',
  category: 'vehicle',
  tags: ['קארט', 'קארטינג', 'מרוץ', 'מכונית'],
  size: { w: 1.32, d: 1.98, h: 0.62 },
  resize: false,
  colors: [slot('body', 'צבע', '#ffcc1d'), slot('seats', 'מושב', '#26272b')],
  noBake: true,
  vehicle: {
    kind: 'car',
    engine: 'kart',
    maxSpeed: 12,
    acceleration: 5,
    wheelbase: KART.zf - KART.zr,
    maxSteer: 0.5,
    radius: 0.85,
    rider: driver(KART.hipX, KART.hipZ, KART.seat, KART.wheel),
    cameraDistance: 4.5,
    prompt: 'לנהוג בקארטינג',
  },
  build: ({ colors: c }) => {
    const ws: CarWheel[] = [
      { x: KART.xf, z: KART.zf, steer: true, spec: KART_FRONT, rim: VM.wheelAlloy() },
      { x: -KART.xf, z: KART.zf, steer: true, spec: KART_FRONT, rim: VM.wheelAlloy() },
      { x: KART.xr, z: KART.zr, steer: false, spec: KART_REAR, rim: VM.wheelAlloy() },
      { x: -KART.xr, z: KART.zr, steer: false, spec: KART_REAR, rim: VM.wheelAlloy() },
    ];
    return assembleCar({
      id: 'go-kart',
      colors: c,
      statics: () => kartStatic(c),
      wheels: ws,
      lamps: (k, l) => {
        lens(k, l.head, 0, 0.22, 0.94, 0.12, 0.05, 0.015, 'front');
        lens(k, l.tail, 0, 0.36, -0.435, 0.08, 0.03, 0.01, 'rear');
      },
    });
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const [x, z, w] of [
        [KART.xf, KART.zf, 0.13],
        [-KART.xf, KART.zf, 0.13],
        [KART.xr, KART.zr, 0.2],
        [-KART.xr, KART.zr, 0.2],
      ])
        D.rr(ctx, x, z, w, 0.28, 0.04, '#3b3d42', null);
      D.rr(ctx, 0, 0.7, 0.6, 0.5, 0.15, tint(c.body, 0.1), INK, LINE_THIN);
      for (const s of [-1, 1]) D.rr(ctx, s * 0.4, -0.02, 0.18, 0.68, 0.06, tint(c.body, 0.1), INK, LINE_THIN);
      D.rr(ctx, 0, -0.2, 0.38, 0.46, 0.1, tint(c.seats, 0.2), INK, LINE_THIN);
      D.line(ctx, -0.6, -0.74, 0.6, -0.74, INK, 0.03);
    }),
};

/* ================================================================== taxi and police car (photographic sedan) */

function sedanPlan(ctx: Ctx2D, c: Colors): void {
  carFamily.draw2d(ctx, c);
}

/** taxi: the sedan with the lit "מונית" roof sign */
const TAXI_MODEL: CarModel = {
  ...SEDAN,
  extras: (k) => {
    // the roof sign: a lit box reading "מונית" both ways
    k.rbox(0.62, 0.04, 0.22, 0.02, VM.plastic(), 0, 1.44, -0.12);
    k.rbox(0.56, 0.16, 0.18, 0.04, M.glow('#fff4c8', 0.9, '#fff6d8'), 0, 1.48, -0.12);
    label(k, 'מונית', 0.46, 0.12, '#f4c81e', '#161616', 0, 1.56, -0.024, 0, true);
    label(k, 'מונית', 0.46, 0.12, '#f4c81e', '#161616', 0, 1.56, -0.216, Math.PI, true);
  },
};

export const carTaxi: FurnitureDef = {
  id: 'car-taxi',
  name: 'מונית',
  category: 'vehicle',
  tags: ['מונית', 'טקסי', 'מכונית'],
  size: { w: 2.07, d: 4.6, h: 1.66 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#f4c21b'), slot('seats', 'ריפוד', '#3b3d42')],
  noBake: true,
  vehicle: { ...carFamily.vehicle!, prompt: 'לנהוג במונית' },
  build: ({ colors: c }) => sedanCar('car-taxi', c, TAXI_MODEL, carTaxi.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      sedanPlan(ctx, c);
      D.rr(ctx, 0, -0.12, 0.6, 0.22, 0.04, '#fff4c8', INK, LINE_THIN);
    }),
};

/** police car: the sedan with a light bar, "משטרה" on the doors and a blue stripe */
const POLICE_MODEL: CarModel = {
  ...SEDAN,
  beacon: ['#ff2a2a', '#2a5cff'],
  extras: (k, _c, lamps) => {
    for (const s of [-1, 1]) k.rbox(0.05, 0.03, 0.2, 0.01, VM.plastic(), s * 0.55, 1.42, -0.1);
    lightBar(k, lamps, 1.45, -0.1, 1.2, 0.26);
    // "משטרה" on both front doors
    for (const s of [-1, 1]) {
      label(k, 'משטרה', 0.72, 0.17, '#f4f6f8', '#1f4fa8', s * 0.955, 0.84, 0.15, (s * Math.PI) / 2);
      // blue stripe along the doors
      k.box(0.012, 0.09, 2.1, M.plastic('#1f4fa8'), s * 0.95, 0.62, 0.1);
    }
  },
};

export const carPolice: FurnitureDef = {
  id: 'car-police',
  name: 'ניידת משטרה',
  category: 'vehicle',
  tags: ['משטרה', 'ניידת', 'שוטר', 'סירנה', 'חירום'],
  size: { w: 2.07, d: 4.6, h: 1.62 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#f4f6f8'), slot('seats', 'ריפוד', '#3b3d42')],
  noBake: true,
  vehicle: { ...carFamily.vehicle!, special: 'police', maxSpeed: 16, acceleration: 3.4, prompt: 'לנהוג בניידת' },
  build: ({ colors: c }) => sedanCar('car-police', c, POLICE_MODEL, carPolice.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      sedanPlan(ctx, c);
      D.rr(ctx, 0.3, -0.1, 0.6, 0.26, 0.04, '#ff6a6a', INK, LINE_THIN);
      D.rr(ctx, -0.3, -0.1, 0.6, 0.26, 0.04, '#6a8cff', INK, LINE_THIN);
    }),
};

/* ================================================================== van cab + box body (ambulance, ice-cream van) */

const VAN_WHEEL: WheelSpec = { r: 0.38, w: 0.25, rimR: 0.22, style: 'steel' };
const VANBOX = { zf: 2.25, zr: -1.45, x: 0.88, front: 3.12, cabRear: 1.25, rear: -3.12, belt: 1.32, roof: 2.26, boxTop: 2.8, seat: 1.0, hipX: 0.48, hipZ: 1.72, wheel: [0.7, 0.2, 0.3, 0.46, 0.42] as [number, number, number, number, number] };

function vanCab(k: Kit, c: Colors, key: string, paint: THREE.Material): void {
  const V = VANBOX;
  const r = VAN_WHEEL.r;
  side(k, `${key}-cab`, hullOutline([[V.front, 0.6], [V.front - 0.02, 1.12], [2.95, 1.23], [2.46, V.belt], [V.cabRear, V.belt]], 0.45, [[V.zf, r, r + 0.07]]), 2.06, paint, 0.05, 0, false);
  greenhouse(k, { key, w: 2.0, ws: [[2.44, V.belt], [1.94, V.roof - 0.04]], back: [[V.cabRear + 0.04, V.roof - 0.02], [V.cabRear + 0.04, V.belt]], paint, rearGlass: false });
  k.rbox(1.3, 0.24, 0.05, 0.03, VM.plastic(), 0, 0.8, V.front - 0.01);
  k.rbox(2.08, 0.22, 0.16, 0.05, VM.plastic(), 0, 0.46, V.front - 0.02);
  for (const s of [-1, 1]) sideMirror(k, s * 1.18, 1.72, 2.2, VM.plastic(), 1.2);
  const seat = seatFabric(c);
  carSeat(k, V.hipX, V.hipZ, V.seat, seat, 0.5, 0.62);
  carSeat(k, -V.hipX, V.hipZ, V.seat, seat, 0.5, 0.62);
  const [t, wr, col, dz, dy] = V.wheel;
  steeringWheel(k, V.hipX, V.hipZ, V.seat, t, wr, col, dz, dy);
  k.rbox(1.9, 0.3, 0.36, 0.06, VM.cabin('#2a2c30'), 0, 1.12, 2.3);
  plate(k, '30-417-62', 0.66, V.front + 0.06, 'front', 0.46, 0.1);
}

/** The box body behind the cab: a side slab with the rear wheel arch. */
function vanBox(k: Kit, key: string, paint: THREE.Material, w = 2.2): void {
  const V = VANBOX;
  const r = VAN_WHEEL.r;
  side(k, `${key}-box`, hullOutline([[V.cabRear, V.boxTop], [V.rear, V.boxTop]], 0.52, [[V.zr, r, r + 0.08]]), w, paint, 0.06, 0, false);
  k.rbox(2.0, 0.14, 0.2, 0.04, VM.plastic(), 0, 0.44, V.rear - 0.04);
}

function vanWheels(rim: THREE.Material): CarWheel[] {
  return wheels4(VANBOX.x, VANBOX.zf, VANBOX.zr, VAN_WHEEL, rim);
}

function vanPlan(ctx: Ctx2D, body: string, roof: string): void {
  const V = VANBOX;
  for (const z of [V.zf, V.zr]) for (const s of [-1, 1]) D.rr(ctx, s * 0.92, z, 0.24, 0.76, 0.05, '#3b3d42', null);
  D.rr(ctx, 0, (V.front + V.cabRear) / 2, 2.06, V.front - V.cabRear, 0.25, tint(body, 0.2), INK, LINE_THIN);
  D.rr(ctx, 0, 2.2, 1.7, 0.5, 0.05, '#cfe3ea', INK_SOFT, LINE_THIN);
  D.rr(ctx, 0, (V.cabRear + V.rear) / 2, 2.2, V.cabRear - V.rear, 0.08, roof, INK, LINE_THIN);
  for (const s of [-1, 1]) D.rr(ctx, s * 1.18, 2.2, 0.12, 0.16, 0.03, '#4a4d52', null);
}

function ambulanceStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const white = VM.paint(c.body);
  const red = M.plastic(c.trim);
  vanCab(k, c, 'ambulance', white);
  vanBox(k, 'ambulance', white);
  const V = VANBOX;
  // red band all round, the Magen David Adom stars, rear doors and windows
  k.box(2.24, 0.22, V.cabRear - V.rear + 0.04, red, 0, 1.12, (V.cabRear + V.rear) / 2);
  side(k, 'ambulance-cabband', [[V.front + 0.01, 1.0], [V.front + 0.01, 1.18], [V.cabRear, 1.18], [V.cabRear, 1.0]], 2.1, red, 0.004, 0, false);
  const star = starGeo(0.34);
  for (const s of [-1, 1]) {
    const m = k.geo(star, red, s * 1.115, 2.0, -0.9);
    m.rotation.y = Math.PI / 2;
    k.box(0.012, 0.9, 0.012, M.plastic('#c9ccd0'), s * 1.1, 1.4, 0.8);
    k.box(0.012, 0.5, 0.7, VM.carGlass(), s * 1.105, 1.85, 0.35);
  }
  k.geo(star, red, 0, 2.05, V.rear - 0.065);
  k.box(0.012, 1.9, 0.02, M.plastic('#9a9ca0'), 0, 0.6, V.rear - 0.065);
  for (const s of [-1, 1]) k.box(0.7, 0.4, 0.012, VM.carGlass(), s * 0.45, 1.5, V.rear - 0.07);
  k.geo(star, red, 0, 2.5, V.cabRear + 0.01).scale.setScalar(0.5);
  return k.g;
}

/** photographic box-body ambulance: white, red band (`trim`), the red Magen David on the sides and back */
const AMBULANCE_MODEL: CarModel = {
  file: 'ambulance',
  wheelX: 1.06,
  zf: 2.4,
  zr: -2.5,
  radius: 0.39,
  plates: [{ dir: 'rear', y: 0.66, z: -3.668, w: 0.46, h: 0.1 }],
  plateText: '101-101',
  paints: { Paint2: 'trim' },
  beacon: ['#ff2a2a', '#2a5cff'],
  extras: (k, c) => {
    const red = M.plastic(c.trim);
    const star = starGeo(0.36);
    for (const s of [-1, 1]) {
      const m = k.geo(star, red, s * 1.252, 2.25, -2.1);
      m.rotation.y = Math.PI / 2;
    }
    k.geo(starGeo(0.3), red, 0, 1.5, -3.656);
  },
};

export const ambulance: FurnitureDef = {
  id: 'ambulance',
  name: 'אמבולנס',
  category: 'vehicle',
  tags: ['אמבולנס', 'מד"א', 'חירום', 'סירנה', 'רפואה'],
  size: { w: 2.78, d: 7.8, h: 2.98 },
  resize: false,
  colors: [slot('body', 'צבע', '#f6f6f2'), slot('trim', 'פס', '#d8242b'), slot('seats', 'ריפוד', '#3f5f8a')],
  noBake: true,
  physics: { mass: 3500 },
  vehicle: {
    kind: 'truck',
    engine: 'diesel',
    special: 'ambulance',
    maxSpeed: 14,
    acceleration: 2.8,
    wheelbase: AMBULANCE_MODEL.zf - AMBULANCE_MODEL.zr,
    maxSteer: 0.5,
    radius: 2.1,
    rider: modelDriver([0.514, 1.285, 1.55], [0.515, 1.68, 1.795], 0.162),
    cameraDistance: 11,
    prompt: 'לנהוג באמבולנס',
  },
  build: ({ colors: c }) => modelCar('ambulance', c, AMBULANCE_MODEL, { key: 'ambulance', statics: () => ambulanceStatic(c), wheel: VAN_WHEEL, rimMat: M.paint('#e8e8e6', 0.5) }, ambulance.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(1.1, 1.19);
      vanPlan(ctx, c.body, '#fbfbf9');
      D.line(ctx, -0.5, -0.9, 0.5, -0.9, c.trim, 0.08);
      D.line(ctx, 0, -1.4, 0, -0.4, c.trim, 0.08);
    }),
};

function iceCreamStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const pink = VM.paint(c.body);
  const white = VM.paint(c.trim);
  vanCab(k, c, 'icecream', white);
  vanBox(k, 'icecream', pink);
  const V = VANBOX;
  // serving window on the kerb side (-X) with a striped awning and a counter
  k.box(0.02, 0.9, 1.9, M.plastic('#2b2d31'), -1.1, 1.3, -0.75);
  k.box(0.02, 0.86, 1.86, VM.carGlass(), -1.112, 1.32, -0.75);
  k.rbox(0.3, 0.05, 2.0, 0.02, white, -1.22, 1.24, -0.75);
  for (let i = 0; i < 8; i++) {
    const m = k.box(0.5, 0.02, 0.25, M.plastic(i % 2 ? '#ffffff' : '#ff7fb0'), -1.32, 2.42, -1.625 + i * 0.25);
    m.rotation.z = -0.35;
  }
  // dots and a big cone on the sides
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const m = k.geo(new THREE.CircleGeometry(0.08, 16), M.plastic(['#ffd23f', '#7ad3f2', '#ffffff', '#b38cff', '#7ee08a', '#ff9b5c'][i]), s * 1.112, 0.82 + (i % 2) * 0.16, -2.7 + i * 0.32);
      m.rotation.y = (s * Math.PI) / 2;
    }
  }
  // the giant ice cream on the roof: waffle cone + three scoops
  const cone = k.cyl(0.04, 0.7, M.wood('#d9a05b', 0.7), 0, V.boxTop, -0.9, 0.26, 12);
  cone.rotation.x = 0;
  k.sphere(0.27, M.plastic('#ff9cc4'), 0, V.boxTop + 0.86, -0.9, 1, 0.92, 1, 16);
  k.sphere(0.22, M.plastic('#fff3d6'), 0, V.boxTop + 1.1, -0.9, 1, 0.92, 1, 16);
  k.sphere(0.06, M.plastic('#e0303a'), 0, V.boxTop + 1.33, -0.9);
  k.rbox(2.0, 0.12, 0.5, 0.04, white, 0, V.boxTop - 0.02, -0.9);
  label(k, 'גלידה', 1.1, 0.3, '#ffffff', '#e8458b', 0, 2.2, V.rear - 0.07, Math.PI);
  for (const s of [-1, 1]) label(k, 'גלידה', 1.4, 0.36, '#ffffff', '#e8458b', s * 1.116, 2.3, -2.3, (s * Math.PI) / 2);
  return k.g;
}

/** the ice-cream van's decorations on the photographic high-roof panel van (serving hatch on the kerb side) */
function iceCreamDecor(k: Kit, c: Colors): void {
  const X = 1.022;
  const roof = 2.51;
  const white = VM.paint(c.trim);
  // serving window on the kerb side (-X): frame, glass, counter and a striped awning
  k.box(0.02, 0.86, 1.7, M.plastic('#2b2d31'), -X, 1.18, -1.05);
  k.box(0.02, 0.8, 1.64, VM.carGlass(), -X - 0.008, 1.21, -1.05);
  k.rbox(0.28, 0.05, 1.8, 0.02, white, -X - 0.13, 1.14, -1.05);
  for (let i = 0; i < 8; i++) {
    const m = k.box(0.46, 0.02, 0.24, M.plastic(i % 2 ? '#ffffff' : '#ff7fb0'), -X - 0.2, 2.16, -1.89 + i * 0.24);
    m.rotation.z = -0.35;
  }
  // dots along the sills
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const m = k.geo(new THREE.CircleGeometry(0.07, 16), M.plastic(['#ffd23f', '#7ad3f2', '#ffffff', '#b38cff', '#7ee08a', '#ff9b5c'][i]), s * (X + 0.004), 0.78 + (i % 2) * 0.14, -2.35 + i * 0.36);
      m.rotation.y = (s * Math.PI) / 2;
    }
  }
  // the giant ice cream on the roof: waffle cone + two scoops and a cherry
  k.rbox(1.6, 0.1, 0.56, 0.04, white, 0, roof - 0.01, -1.0);
  k.cyl(0.04, 0.66, M.wood('#d9a05b', 0.7), 0, roof + 0.08, -1.0, 0.25, 12);
  k.sphere(0.26, M.plastic('#ff9cc4'), 0, roof + 0.9, -1.0, 1, 0.92, 1, 16);
  k.sphere(0.21, M.plastic('#fff3d6'), 0, roof + 1.13, -1.0, 1, 0.92, 1, 16);
  k.sphere(0.06, M.plastic('#e0303a'), 0, roof + 1.35, -1.0);
  label(k, 'גלידה', 0.9, 0.24, '#ffffff', '#e8458b', 0, 2.2, -2.79, Math.PI);
  label(k, 'גלידה', 1.3, 0.34, '#ffffff', '#e8458b', X + 0.006, 1.65, -1.2, Math.PI / 2);
  label(k, 'גלידה', 1.1, 0.26, '#ffffff', '#e8458b', -X - 0.006, 0.86, -1.05, -Math.PI / 2);
}

/** photographic high-roof panel van, painted and dressed as an ice-cream van */
const ICE_CREAM_MODEL: CarModel = {
  file: 'panelvan',
  wheelX: 0.907,
  zf: 1.702,
  zr: -1.698,
  radius: 0.435,
  plates: [{ dir: 'rear', y: 0.804, z: -2.763, w: 0.49, h: 0.112 }],
  plateText: '35-777-12',
  extras: (k, c) => iceCreamDecor(k, c),
};

export const iceCreamTruck: FurnitureDef = {
  id: 'ice-cream-truck',
  name: 'משאית גלידה',
  category: 'vehicle',
  tags: ['גלידה', 'משאית', 'מנגינה', 'קיץ'],
  size: { w: 2.88, d: 5.72, h: 3.95 },
  resize: false,
  colors: [slot('body', 'צבע', '#ffb3d1'), slot('trim', 'לבן', '#fbfbf7'), slot('seats', 'ריפוד', '#5aa9d6')],
  noBake: true,
  physics: { mass: 3200 },
  vehicle: {
    kind: 'truck',
    engine: 'diesel',
    special: 'ice-cream',
    maxSpeed: 11,
    acceleration: 2.4,
    wheelbase: ICE_CREAM_MODEL.zf - ICE_CREAM_MODEL.zr,
    maxSteer: 0.5,
    radius: 1.6,
    rider: modelDriver([0.469, 0.912, 1.182], [0.469, 1.409, 1.472], 0.172),
    cameraDistance: 9.5,
    prompt: 'לנהוג במשאית הגלידה',
  },
  build: ({ colors: c }) => modelCar('ice-cream-truck', c, ICE_CREAM_MODEL, { key: 'ice-cream-truck', statics: () => iceCreamStatic(c), wheel: VAN_WHEEL, rimMat: M.paint('#e8e8e6', 0.5) }, iceCreamTruck.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(1.0, 0.87);
      vanPlan(ctx, c.trim, tint(c.body, 0.2));
      D.circle(ctx, 0, -0.9, 0.27, '#ff9cc4', INK, LINE_THIN);
      D.circle(ctx, 0, -0.9, 0.15, '#fff3d6', INK, LINE_THIN);
    }),
};

/* ================================================================== cab-over trucks (fire engine, garbage truck) */

const TRUCK_WHEEL: WheelSpec = { r: 0.5, w: 0.32, rimR: 0.29, style: 'steel' };
interface CabOver {
  front: number;
  rear: number;
  belt: number;
  roof: number;
  w: number;
  zf: number;
}
const TRUCK_SEAT = { seat: 1.62, hipX: 0.55, floor: 1.2, wheel: [0.95, 0.22, 0.3, 0.44, 0.38] as [number, number, number, number, number] };

function cabOver(k: Kit, c: Colors, key: string, o: CabOver, paint: THREE.Material): void {
  const r = TRUCK_WHEEL.r;
  side(k, `${key}-cab`, hullOutline([[o.front, 0.62], [o.front + 0.02, o.belt - 0.1], [o.front - 0.03, o.belt], [o.rear, o.belt]], 0.55, [[o.zf, r, r + 0.08]]), o.w, paint, 0.06, 0, false);
  greenhouse(k, { key, w: o.w - 0.06, ws: [[o.front - 0.04, o.belt], [o.front - 0.2, o.roof - 0.04]], back: [[o.rear + 0.04, o.roof - 0.02], [o.rear + 0.04, o.belt]], pillars: [o.front - 0.95], paint, rearGlass: false });
  k.rbox(1.6, 0.3, 0.05, 0.03, VM.plastic(), 0, 0.9, o.front + 0.02);
  for (let i = 0; i < 3; i++) k.box(1.5, 0.02, 0.02, VM.chrome(), 0, 0.95 + i * 0.09, o.front + 0.05);
  k.rbox(o.w + 0.04, 0.24, 0.2, 0.05, VM.plastic(), 0, 0.5, o.front);
  for (const s of [-1, 1]) {
    sideMirror(k, s * (o.w / 2 + 0.2), 2.3, o.front - 0.25, VM.plastic(), 1.5);
    // steps under the doors
    k.rbox(0.3, 0.04, 0.5, 0.01, M.metal('#b9bcc0', 0.4, 0.9), s * (o.w / 2 - 0.1), 0.62, o.front - 0.6);
  }
  const seat = seatFabric(c);
  carSeat(k, TRUCK_SEAT.hipX, o.front - 0.72, TRUCK_SEAT.seat, seat, 0.5, TRUCK_SEAT.floor);
  carSeat(k, -TRUCK_SEAT.hipX, o.front - 0.72, TRUCK_SEAT.seat, seat, 0.5, TRUCK_SEAT.floor);
  const [t, wr, col, dz, dy] = TRUCK_SEAT.wheel;
  steeringWheel(k, TRUCK_SEAT.hipX, o.front - 0.72, TRUCK_SEAT.seat, t, wr, col, dz, dy);
  k.rbox(o.w - 0.2, 0.3, 0.3, 0.05, VM.cabin('#2a2c30'), 0, o.belt - 0.2, o.front - 0.22);
}

const FIRE: CabOver & { zr: number; zr2: number; x: number; end: number; top: number } = { front: 3.98, rear: 2.3, belt: 1.62, roof: 2.95, w: 2.4, zf: 2.85, zr: -1.45, zr2: -2.75, x: 0.98, end: -3.98, top: 2.72 };

function fireStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const red = VM.paint(c.body);
  const alu = M.metal('#c4c7cb', 0.35, 0.9);
  const F = FIRE;
  const r = TRUCK_WHEEL.r;
  cabOver(k, c, 'fire', F, red);
  // equipment body with roller-shutter lockers, a white band, the ladder on top
  side(k, 'fire-body', hullOutline([[F.rear - 0.04, F.top], [F.end, F.top]], 0.6, [
    [F.zr, r, r + 0.08],
    [F.zr2, r, r + 0.08],
  ]), 2.46, red, 0.05, 0, false);
  k.box(2.5, 0.14, F.rear - F.end, M.plastic('#f4f4f0'), 0, 1.0, (F.rear + F.end) / 2);
  side(k, 'fire-cabband', [[F.front + 0.03, 1.0], [F.front + 0.03, 1.14], [F.rear, 1.14], [F.rear, 1.0]], 2.44, M.plastic('#f4f4f0'), 0.004, 0, false);
  for (const s of [-1, 1]) {
    for (const [z0, z1] of [
      [2.15, 0.85],
      [0.75, -0.8],
      [-3.4, -3.85],
    ]) {
      k.rbox(0.03, 1.4, z0 - z1, 0.02, alu, s * 1.235, 1.2, (z0 + z1) / 2);
      for (let i = 1; i < 8; i++) k.box(0.034, 0.008, z0 - z1 - 0.04, M.metal('#8e9196', 0.4, 0.9), s * 1.235, 1.2 + i * 0.17, (z0 + z1) / 2);
    }
  }
  // ladder: two rails, rungs, the turntable at the rear
  for (const s of [-1, 1]) k.beam([s * 0.42, F.top + 0.22, 3.4], [s * 0.42, F.top + 0.22, -3.3], 0.05, 0.12, alu);
  for (let z = 3.3; z > -3.3; z -= 0.32) k.rod([-0.42, F.top + 0.22, z], [0.42, F.top + 0.22, z], 0.018, alu);
  for (const z of [2.2, -1.2]) k.rbox(0.9, 0.12, 0.2, 0.03, M.metal('#3a3c40', 0.4, 0.8), 0, F.top, z);
  k.cyl(0.55, 0.2, M.metal('#3a3c40', 0.4, 0.8), 0, F.top, -3.0, 0.5, 24);
  // hose reel and nozzle locker at the rear, rear step
  k.geo(cylX(0.32, 0.5, 20), M.plastic('#f2d02a'), 0, 1.75, F.end - 0.02).rotation.y = Math.PI / 2;
  k.rbox(2.2, 0.06, 0.35, 0.02, alu, 0, 0.55, F.end - 0.1);
  plate(k, '911-112', 0.75, F.front + 0.12, 'front', 0.46, 0.1);
  return k.g;
}

/** photographic fire engine (pumper): red with a white band, warning lamps, chrome and brass fittings */
const FIRE_MODEL: CarModel = {
  file: 'firetruck',
  wheelX: 1.07,
  zf: 3.3,
  zr: -1.65,
  radius: 0.51,
  plates: [{ dir: 'front', y: 0.62, z: 4.44, w: 0.46, h: 0.1 }],
  plateText: '911-112',
  paints: { Paint2: '#f2efe6', Paint3: '#f2c21a' },
  beacon: ['#ff2a2a', '#2a5cff'],
};

export const fireTruck: FurnitureDef = {
  id: 'fire-truck',
  name: 'כבאית',
  category: 'vehicle',
  tags: ['כבאית', 'כבאים', 'סולם', 'חירום', 'סירנה', 'משאית'],
  size: { w: 3.1, d: 9.3, h: 3.04 },
  resize: false,
  colors: [slot('body', 'צבע', '#d0201f'), slot('seats', 'ריפוד', '#2b2d31')],
  noBake: true,
  vehicle: {
    kind: 'truck',
    engine: 'truck',
    special: 'fire',
    maxSpeed: 12,
    acceleration: 2.1,
    wheelbase: FIRE_MODEL.zf - FIRE_MODEL.zr,
    maxSteer: 0.45,
    radius: 2.6,
    rider: modelDriver([0.593, 1.425, 3.4], [0.593, 1.82, 3.645], 0.162),
    cameraDistance: 13.5,
    prompt: 'לנהוג בכבאית',
  },
  build: ({ colors: c }) => modelCar('fire-truck', c, FIRE_MODEL, { key: 'fire-truck', statics: () => fireStatic(c), wheel: TRUCK_WHEEL, rimMat: M.paint('#e8e8e6', 0.5) }, fireTruck.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(1.06, 1.09);
      const F = FIRE;
      for (const z of [F.zf, F.zr, F.zr2]) for (const s of [-1, 1]) D.rr(ctx, s * F.x, z, 0.3, 1.0, 0.06, '#3b3d42', null);
      D.rr(ctx, 0, (F.front + F.rear) / 2, 2.4, F.front - F.rear, 0.18, tint(c.body, 0.15), INK, LINE_THIN);
      D.rr(ctx, 0, (F.rear + F.end) / 2, 2.46, F.rear - F.end, 0.06, tint(c.body, 0.25), INK, LINE_THIN);
      D.rr(ctx, 0, 0.05, 0.94, 6.7, 0.04, '#d6d8db', INK, LINE_THIN);
      for (let z = 3.3; z > -3.3; z -= 0.32) D.line(ctx, -0.42, z, 0.42, z, INK_SOFT, LINE_THIN);
    }),
};

const GARBAGE: CabOver & { zr: number; zr2: number; x: number; end: number; top: number } = { front: 3.93, rear: 2.28, belt: 1.62, roof: 2.92, w: 2.4, zf: 2.83, zr: -1.07, zr2: -2.32, x: 0.98, end: -3.55, top: 3.0 };

function garbageStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const green = VM.paint(c.body);
  const white = VM.paint(c.trim);
  const G = GARBAGE;
  const r = TRUCK_WHEEL.r;
  cabOver(k, c, 'garbage', G, white);
  // compactor body with the slanted rear loader
  side(k, 'garbage-body', hullOutline([[G.rear - 0.05, G.top], [-2.7, G.top + 0.05], [-3.55, 2.45], [G.end, 1.3], [G.end + 0.1, 0.8]], 0.62, [
    [G.zr, r, r + 0.08],
    [G.zr2, r, r + 0.08],
  ]), 2.44, green, 0.08, 0, false);
  k.box(2.48, 0.16, G.rear + 2.7, white, 0, 2.2, (G.rear - 2.7) / 2);
  side(k, 'garbage-cabband', [[G.front + 0.03, 1.0], [G.front + 0.03, 1.15], [G.rear, 1.15], [G.rear, 1.0]], 2.44, green, 0.004, 0, false);
  // hopper mouth, lifting arms with a wheelie bin, rear step and grab handles
  k.rbox(2.0, 0.55, 0.06, 0.04, M.metal('#2a2c30', 0.5, 0.6), 0, 1.0, G.end - 0.01);
  for (const s of [-1, 1]) {
    k.beam([s * 0.8, 0.8, G.end - 0.05], [s * 0.8, 1.6, G.end - 0.25], 0.08, 0.08, M.blackMetal());
    k.rod([s * 1.1, 1.0, G.end + 0.2], [s * 1.1, 1.8, G.end + 0.05], 0.02, M.steel());
  }
  k.rbox(0.6, 0.95, 0.6, 0.06, M.plastic('#3a8a3a'), 0, 0.42, G.end - 0.36);
  k.rbox(0.64, 0.05, 0.64, 0.02, M.plastic('#2e6f2e'), 0, 1.37, G.end - 0.36);
  k.rbox(2.2, 0.06, 0.35, 0.02, M.metal('#b9bcc0', 0.4, 0.9), 0, 0.55, G.end - 0.15);
  // recycling emblem on both sides
  for (const s of [-1, 1]) {
    const m = k.geo(new THREE.RingGeometry(0.2, 0.32, 24), M.plastic('#f4f4f0'), s * 1.225, 1.7, -0.5);
    m.rotation.y = (s * Math.PI) / 2;
  }
  plate(k, '62-118-73', 0.75, G.front + 0.12, 'front', 0.46, 0.1);
  return k.g;
}

/** photographic refuse collection truck: white cab, green compactor body, tandem rear axle */
const GARBAGE_MODEL: CarModel = {
  file: 'garbage',
  wheelX: 1.075,
  zf: 3.163,
  zr: -1.437,
  zr2: -2.787,
  radius: 0.5,
  plates: [
    { dir: 'front', y: 1.06, z: 4.275, w: 0.46, h: 0.1 },
    { dir: 'rear', y: 0.825, z: -3.575, w: 0.46, h: 0.1 },
  ],
  plateText: '62-118-73',
  paints: { Paint2: 'trim' },
};

export const garbageTruck: FurnitureDef = {
  id: 'garbage-truck',
  name: 'משאית זבל',
  category: 'vehicle',
  tags: ['משאית', 'זבל', 'אשפה', 'מחזור', 'ניקיון'],
  size: { w: 2.97, d: 8.68, h: 3.22 },
  resize: false,
  colors: [slot('body', 'צבע', '#2f8a3c'), slot('trim', 'תא נהג', '#f4f4f0'), slot('seats', 'ריפוד', '#2b2d31')],
  noBake: true,
  vehicle: {
    kind: 'truck',
    engine: 'truck',
    maxSpeed: 10,
    acceleration: 1.9,
    wheelbase: GARBAGE_MODEL.zf - (GARBAGE_MODEL.zr + GARBAGE_MODEL.zr2!) / 2,
    maxSteer: 0.45,
    radius: 2.4,
    rider: modelDriver([0.58, 1.5, 2.62], [0.58, 1.745, 3.433], 0.156),
    cameraDistance: 13,
    prompt: 'לנהוג במשאית הזבל',
  },
  build: ({ colors: c }) => modelCar('garbage-truck', c, GARBAGE_MODEL, { key: 'garbage-truck', statics: () => garbageStatic(c), wheel: TRUCK_WHEEL, rimMat: M.paint('#e8e8e6', 0.5) }, garbageTruck.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      const G = GARBAGE_MODEL;
      for (const z of [G.zf, G.zr, G.zr2!]) for (const s of [-1, 1]) D.rr(ctx, s * G.wheelX, z, 0.3, 1.0, 0.06, '#3b3d42', null);
      D.rr(ctx, 0, 3.07, 2.3, 2.42, 0.18, tint(c.trim, 0.1), INK, LINE_THIN);
      D.rr(ctx, 0, -0.9, 2.56, 5.6, 0.2, tint(c.body, 0.2), INK, LINE_THIN);
    }),
};

/* ================================================================== city bus */

const BUS_WHEEL: WheelSpec = { r: 0.5, w: 0.3, rimR: 0.29, style: 'steel' };
const CITY = { zf: 3.05, zr: -2.05, x: 1.0, front: 4.85, rear: -4.85, belt: 1.15, roof: 2.98, w: 2.5, seat: 0.98, hipX: 0.72, hipZ: 4.0, wheel: [1.05, 0.24, 0.3, 0.42, 0.4] as [number, number, number, number, number] };

function cityBusStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const white = VM.paint(c.trim);
  const glass = VM.carGlass();
  const B = CITY;
  const r = BUS_WHEEL.r;
  const hw = B.w / 2;
  // lower body to the window line, then the roof on pillars with glass between them
  side(k, 'citybus-lower', hullOutline([[B.front, B.belt], [B.rear, B.belt]], 0.32, [
    [B.zf, r, r + 0.08],
    [B.zr, r, r + 0.08],
  ]), B.w, paint, 0.08, 0, false);
  k.rbox(B.w, 0.42, B.front - B.rear, 0.08, white, 0, B.roof - 0.4, 0);
  k.rbox(1.6, 0.26, 2.2, 0.08, M.plastic('#e8e8e4'), 0, B.roof - 0.02, -1.6);
  // window band: glass panes on the sides, pillars between them
  for (const s of [-1, 1]) k.box(0.012, B.roof - 0.42 - B.belt, B.front - B.rear - 0.3, glass, s * (hw - 0.03), B.belt, 0);
  for (let z = B.rear + 0.15; z < B.front - 0.3; z += 1.15) {
    for (const s of [-1, 1]) k.box(0.05, B.roof - 0.42 - B.belt, 0.09, paint, s * (hw - 0.03), B.belt, z);
  }
  // doors on the kerb side (-X): two double doors with darker glass
  for (const z of [3.85, -0.25]) {
    k.box(0.03, B.roof - 0.5 - 0.36, 1.2, M.metal('#2a2c30', 0.5, 0.6), -hw + 0.012, 0.36, z);
    k.box(0.034, B.roof - 0.6 - 0.42, 0.52, glass, -hw + 0.01, 0.42, z - 0.28);
    k.box(0.034, B.roof - 0.6 - 0.42, 0.52, glass, -hw + 0.01, 0.42, z + 0.28);
  }
  // big windscreen with the destination sign, rear window
  pane(k, [B.front + 0.02, B.belt], [B.front - 0.06, B.roof - 0.48], B.w - 0.1, glass);
  k.rbox(B.w - 0.04, 0.3, 0.1, 0.03, M.plastic('#202226'), 0, B.roof - 0.42, B.front - 0.02);
  label(k, '5 בונים חלום', 1.6, 0.22, '#141518', '#ffb31a', 0, B.roof - 0.27, B.front + 0.035, 0, true);
  pane(k, [B.rear - 0.02, B.roof - 0.5], [B.rear - 0.02, B.belt + 0.5], B.w - 0.3, glass);
  k.rbox(B.w + 0.04, 0.26, 0.16, 0.05, VM.plastic(), 0, 0.36, B.front + 0.02);
  k.rbox(B.w + 0.04, 0.26, 0.16, 0.05, VM.plastic(), 0, 0.36, B.rear - 0.02);
  for (const s of [-1, 1]) sideMirror(k, s * (hw + 0.22), 2.4, B.front - 0.05, VM.plastic(), 1.5);
  // seats: driver's cab and rows of double seats
  const seat = seatFabric(c);
  carSeat(k, B.hipX, B.hipZ, B.seat, seat, 0.5, 0.42);
  const [t, wr, col, dz, dy] = B.wheel;
  steeringWheel(k, B.hipX, B.hipZ, B.seat, t, wr, col, dz, dy);
  k.rbox(1.0, 0.36, 0.5, 0.06, VM.cabin('#2a2c30'), 0.6, 0.9, B.front - 0.32);
  for (let z = 2.6; z > -4.4; z -= 0.86) {
    if (Math.abs(z + 0.25) < 0.7) continue;
    for (const s of [-1, 1]) {
      if (s < 0 && z > 3.2) continue;
      const row = new Kit();
      rearBench(row, seat, 0.9, z, 0.92, 0.42);
      k.sub(row, s * 0.62, 0, 0);
    }
  }
  k.box(B.w - 0.1, 0.02, B.front - B.rear - 0.2, VM.cabin('#3a3d42'), 0, 0.42, 0);
  plate(k, '23-456-78', 0.62, B.rear - 0.1, 'rear', 0.46, 0.1);
  return k.g;
}

/** photographic low-floor city bus (scaled to 10.7 m), dual rear wheels, route sign "5 בונים חלום" */
const BUS_MODEL: CarModel = {
  file: 'citybus',
  wheelX: 0.982,
  zf: 3.236,
  zr: -3.1,
  radius: 0.474,
  wheelXRear: 0.859,
  plates: [{ dir: 'rear', y: 0.49, z: -5.271, w: 0.43, h: 0.099 }],
  plateText: '23-456-78',
  extras: (k) => label(k, '5 בונים חלום', 0.86, 0.1, '#141518', '#ffb31a', 0, 2.49, 5.27, 0, true),
};

export const cityBus: FurnitureDef = {
  id: 'city-bus',
  name: 'אוטובוס עירוני',
  category: 'vehicle',
  tags: ['אוטובוס', 'תחבורה ציבורית', 'קו'],
  size: { w: 2.72, d: 10.74, h: 3.02 },
  resize: false,
  colors: [slot('body', 'צבע', '#1f7fc4'), slot('trim', 'גג', '#f4f4f0'), slot('seats', 'ריפוד', '#c8372b')],
  noBake: true,
  physics: { mass: 11000 },
  vehicle: {
    kind: 'bus',
    engine: 'diesel',
    maxSpeed: 11,
    acceleration: 1.8,
    wheelbase: BUS_MODEL.zf - BUS_MODEL.zr,
    maxSteer: 0.5,
    radius: 3.0,
    rider: modelDriver([0.506, 0.814, 4.318], [0.506, 1.058, 4.573], 0.151),
    cameraDistance: 15,
    prompt: 'לנהוג באוטובוס',
  },
  build: ({ colors: c }) => modelCar('city-bus', c, BUS_MODEL, { key: 'city-bus', statics: () => cityBusStatic(c), wheel: BUS_WHEEL, rimMat: M.paint('#d9dadb', 0.5) }, cityBus.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      ctx.scale(0.89, 1.08);
      const B = CITY;
      for (const z of [B.zf, B.zr]) for (const s of [-1, 1]) D.rr(ctx, s * 1.02, z, 0.3, 1.0, 0.06, '#3b3d42', null);
      D.rr(ctx, 0, 0, B.w, B.front - B.rear, 0.2, tint(c.trim, 0.05), INK, LINE_THIN);
      D.rr(ctx, 0, -1.6, 1.6, 2.2, 0.1, '#e8e8e4', INK_SOFT, LINE_THIN);
      D.line(ctx, -1.15, B.front - 0.1, 1.15, B.front - 0.1, '#cfe3ea', 0.08);
      for (const s of [-1, 1]) D.line(ctx, s * 1.2, B.rear + 0.2, s * 1.2, B.front - 0.3, tint(c.body, 0.1), 0.06);
    }),
};

export const TRUCKS: FurnitureDef[] = [carPickup, carJeep, carSports, carTaxi, carPolice, golfCart, goKart, ambulance, iceCreamTruck, fireTruck, garbageTruck, cityBus];

preloadCarModels(['roadster', 'pickup', 'jeep', 'ambulance', 'panelvan', 'firetruck', 'garbage', 'citybus']);
