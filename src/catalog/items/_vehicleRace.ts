/**
 * Race cars: an open-wheel single-seater (formula style) and a closed GT endurance car with a racing
 * livery. Both are photographic models (`public/assets/vehicles/formula*.glb`, `gtrace*.glb`, see
 * `_vehicleModels.ts`) with a procedural stand-in while they load. The livery is invented: the stripes are
 * the second paint (`stripe` colour), the start numbers labels; no real brands.
 */
import * as THREE from 'three';
import type { FurnitureDef } from '../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, sym, tint } from '../kit';
import { slot } from './_parts';
import { VM, cylX, steeringWheel, type WheelSpec } from './_vehicleParts';
import { modelCar, preloadCarModels, type CarModel } from './_vehicleModels';
import { hullOutline, pane, side, type ZY } from './_vehicleShapes';
import { label, modelDriver } from './_vehicleTrucks';

type Colors = Record<string, string>;

const carbon = (): THREE.Material => M.plastic('#1c1d21');

/* ================================================================== formula */

const FORMULA_WHEEL: WheelSpec = { r: 0.36, w: 0.34, rimR: 0.23, style: 'alloy10' };
/** hips of the driver (low, between the sidepods) and the steering wheel in front of them */
const FORMULA = { seat: 0.2, hipZ: -0.22, wheelZ: 0.22, wheelY: 0.53 };

/** the cockpit of the model (which has none): seat shell, floor and a small steering wheel */
function formulaCockpit(k: Kit): void {
  const shell = VM.cabin('#202226');
  k.rbox(0.5, 0.06, 0.9, 0.03, shell, 0, FORMULA.seat - 0.06, FORMULA.hipZ + 0.25);
  const back = k.rbox(0.48, 0.5, 0.06, 0.03, shell, 0, FORMULA.seat - 0.04, FORMULA.hipZ - 0.2);
  back.rotation.x = -0.35;
  steeringWheel(k, 0, FORMULA.hipZ, FORMULA.seat, 0.25, 0.13, 0.12, FORMULA.wheelZ - FORMULA.hipZ, FORMULA.wheelY - FORMULA.seat);
}

/** procedural stand-in while the model loads */
function formulaStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const stripe = VM.paint(c.stripe);
  const cf = carbon();
  // nose, tub, sidepods, engine cover with the air box
  k.rbox(0.34, 0.2, 1.5, 0.08, paint, 0, 0.16, 1.85);
  k.rbox(0.78, 0.5, 1.6, 0.14, paint, 0, 0.08, 0.25);
  for (const s of [-1, 1]) k.rbox(0.42, 0.4, 1.5, 0.14, paint, s * 0.56, 0.1, -0.35);
  k.rbox(0.52, 0.42, 1.7, 0.16, paint, 0, 0.18, -1.35);
  k.rbox(0.3, 0.3, 0.6, 0.1, paint, 0, 0.62, -0.6);
  // wings and the halo
  k.box(1.9, 0.03, 0.45, cf, 0, 0.1, 2.55);
  k.box(1.9, 0.012, 0.2, stripe, 0, 0.13, 2.62);
  for (const s of [-1, 1]) {
    k.box(0.02, 0.22, 0.5, cf, s * 0.95, 0.08, 2.55);
    k.box(0.02, 0.5, 0.5, cf, s * 0.5, 0.42, -2.52);
  }
  k.box(1.0, 0.03, 0.36, cf, 0, 0.9, -2.52);
  k.box(1.0, 0.012, 0.36, stripe, 0, 0.93, -2.52);
  k.tube(
    [
      [-0.26, 0.6, -0.35],
      [-0.24, 0.84, -0.2],
      [0, 0.86, 0.25],
      [0.24, 0.84, -0.2],
      [0.26, 0.6, -0.35],
    ],
    0.03,
    cf,
    { tension: 0.3 },
  );
  // suspension arms to the wheels
  for (const s of [-1, 1]) {
    for (const z of [1.69, -1.91]) k.beam([s * 0.25, 0.34, z], [s * 0.7, 0.36, z], 0.02, 0.02, cf);
  }
  formulaCockpit(k);
  return k.g;
}

const FORMULA_MODEL: CarModel = {
  file: 'formula',
  wheelX: 0.84,
  wheelXRear: 0.8,
  zf: 1.69,
  zr: -1.91,
  radius: 0.36,
  plates: [],
  plateText: '',
  paints: { Paint2: 'stripe' },
  interior: (k) => formulaCockpit(k),
  extras: (k, _c, lamps) => {
    // the rain light under the rear wing, and the start number on the sidepods
    k.box(0.16, 0.06, 0.03, lamps.tail, 0, 0.42, -2.6);
    for (const s of [-1, 1]) label(k, '5', 0.34, 0.26, '#f4f6f8', '#121316', s * 0.815, 0.3, -0.45, (s * Math.PI) / 2);
  },
};

export const raceFormula: FurnitureDef = {
  id: 'race-formula',
  name: 'מכונית מירוץ פורמולה',
  category: 'vehicle',
  tags: ['מירוץ', 'פורמולה', 'מהירה', 'מכונית', 'ספורט', 'מסלול'],
  size: { w: 2.0, d: 5.62, h: 1.05 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#1e5bd6'), slot('stripe', 'פסים', '#f4f6f8')],
  noBake: true,
  physics: { mass: 760 },
  vehicle: {
    kind: 'car',
    engine: 'sport',
    maxSpeed: 25,
    acceleration: 7.5,
    wheelbase: FORMULA_MODEL.zf - FORMULA_MODEL.zr,
    maxSteer: 0.34,
    radius: 1.3,
    rider: { x: 0, y: FORMULA.seat, z: FORMULA.hipZ, pose: 'sit', hands: { x: 0.12, y: FORMULA.wheelY, z: FORMULA.wheelZ - 0.01 } },
    cameraDistance: 7.5,
    prompt: 'לנהוג במכונית הפורמולה',
  },
  build: ({ colors: c }) => modelCar('race-formula', c, FORMULA_MODEL, { key: 'race-formula', statics: () => formulaStatic(c), wheel: FORMULA_WHEEL, rimMat: VM.wheelAlloy() }, raceFormula.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const [x, z, w] of [
        [0.84, 1.69, 0.3],
        [-0.84, 1.69, 0.3],
        [0.8, -1.91, 0.38],
        [-0.8, -1.91, 0.38],
      ] as const)
        D.rr(ctx, x, z, w, 0.72, 0.06, '#2b2d31', null);
      D.rr(ctx, 0, 2.55, 1.9, 0.42, 0.04, '#2b2d31', INK, LINE_THIN);
      D.rr(ctx, 0, -2.52, 1.0, 0.36, 0.04, tint(c.stripe, 0.1), INK, LINE_THIN);
      D.rr(ctx, 0, 1.6, 0.36, 1.8, 0.16, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -0.6, 1.5, 1.8, 0.4, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -1.6, 0.6, 1.4, 0.25, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -0.1, 0.42, 0.7, 0.2, '#202226', INK_SOFT, LINE_THIN);
    }),
};

/* ================================================================== GT endurance car */

const GT_WHEEL: WheelSpec = { r: 0.345, w: 0.31, rimR: 0.25, style: 'alloy10' };
const GT = { zf: 1.625, zr: -1.155, x: 0.9, r: 0.345 };

/** procedural stand-in while the model loads */
function gtStatic(c: Colors): THREE.Object3D {
  const k = new Kit();
  const paint = VM.paint(c.body);
  const top: ZY[] = [[2.5, 0.3], [2.45, 0.5], [2.0, 0.66], [1.2, 0.78], [0.35, 0.84], [-0.15, 1.2], [-0.95, 1.22], [-1.7, 0.98], [-2.3, 0.94], [-2.5, 0.72]];
  side(k, 'gtrace-hull', hullOutline(top, 0.22, [
    [GT.zf, GT.r, GT.r + 0.05],
    [GT.zr, GT.r, GT.r + 0.05],
  ]), 2.0, paint, 0.1, 0, true);
  pane(k, [0.36, 0.86], [-0.14, 1.19], 1.5, VM.carGlass());
  k.box(0.36, 0.012, 4.2, VM.paint(c.stripe), 0, 0.8, 0.2);
  // splitter, diffuser, the rear wing on two posts, exhausts
  const cf = carbon();
  k.box(1.9, 0.03, 0.3, cf, 0, 0.1, 2.38);
  k.box(1.6, 0.18, 0.3, cf, 0, 0.1, -2.36);
  k.box(1.9, 0.04, 0.32, cf, 0, 1.32, -2.25);
  for (const s of [-1, 1]) {
    k.box(0.04, 0.38, 0.12, cf, s * 0.45, 0.94, -2.2);
    k.geo(cylX(0.05, 0.12, 14).rotateY(Math.PI / 2), VM.chrome(), s * 0.36, 0.22, -2.48);
  }
  return k.g;
}

const GT_MODEL: CarModel = {
  file: 'gtrace',
  wheelX: GT.x,
  zf: GT.zf,
  zr: GT.zr,
  radius: GT.r,
  plates: [],
  plateText: '',
  paints: { Paint2: 'stripe' },
  interior: (k) => steeringWheel(k, 0.43, -0.42, 0.38, 0.42, 0.17, 0.18, 0.34, 0.36),
  extras: (k) => {
    // start numbers on the door panels and on the bonnet stripe
    for (const s of [-1, 1]) label(k, '27', 0.42, 0.36, '#f4f6f8', '#121316', s * 1.026, 0.46, -0.37, (s * Math.PI) / 2);
    const bonnet = label(k, '27', 0.35, 0.3, '#f4f6f8', '#121316', 0, 0.766, 1.5);
    bonnet.rotation.set(-Math.PI / 2 + 0.04, 0, 0);
  },
};

export const raceGt: FurnitureDef = {
  id: 'race-gt',
  name: 'מכונית מירוץ GT',
  category: 'vehicle',
  tags: ['מירוץ', 'GT', 'מהירה', 'מכונית', 'ספורט', 'מסלול', 'ראלי'],
  size: { w: 2.41, d: 5.04, h: 1.41 },
  resize: false,
  colors: [slot('body', 'צבע הרכב', '#f4f6f8'), slot('stripe', 'פסי מירוץ', '#d8262b'), slot('seats', 'מושבים', '#2b2d31')],
  noBake: true,
  physics: { mass: 1250 },
  vehicle: {
    kind: 'car',
    engine: 'sport',
    maxSpeed: 23,
    acceleration: 6.5,
    wheelbase: GT.zf - GT.zr,
    maxSteer: 0.42,
    radius: 1.25,
    rider: modelDriver([0.43, 0.38, -0.34], [0.43, 0.74, -0.08], 0.17),
    cameraDistance: 7.5,
    prompt: 'לנהוג במכונית המירוץ',
  },
  build: ({ colors: c }) => modelCar('race-gt', c, GT_MODEL, { key: 'race-gt', statics: () => gtStatic(c), wheel: GT_WHEEL, rimMat: VM.wheelAlloy() }, raceGt.size),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const z of [GT.zf, GT.zr]) for (const s of [-1, 1]) D.rr(ctx, s * GT.x, z, 0.3, 0.7, 0.06, '#2b2d31', null);
      D.rr(ctx, 0, 0, 2.1, 5.0, 0.45, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -0.45, 1.6, 1.4, 0.2, '#cfe3ea', INK_SOFT, LINE_THIN);
      D.rr(ctx, 0, 0.2, 0.36, 4.6, 0, tint(c.stripe, 0.1), null);
      D.rr(ctx, 0, -2.25, 1.9, 0.3, 0.04, '#2b2d31', INK, LINE_THIN);
    }),
};

export const RACE_CARS: FurnitureDef[] = [raceFormula, raceGt];

preloadCarModels(['formula', 'gtrace']);
