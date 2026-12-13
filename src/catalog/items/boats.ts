/**
 * Boats (catalog vehicles with `vehicle.boat`): a kayak, a swan pedal boat, a motorboat, a jet ski and a
 * small sailing dinghy – with the wooden rowing boat of the fishing lake (`_gameDLake.ts`). They float
 * on the lakes and streams of the open country and on water areas, and are driven by the boat model
 * (`physics/boat.ts`). Each model's y = 0 is its keel; `boat.waterline` is where the water comes to.
 */
import * as THREE from 'three';
import type { FurnitureDef, VehicleSpec } from '../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, darken, lighten, sym, tint } from '../kit';
import { slot } from './_parts';
import { hullGeo } from './_gameDLake';

const GROUP = 'כלי שיט';
const TAGS = ['סירה', 'כלי שיט', 'אגם', 'נחל', 'מים'];

function boat(spec: Omit<VehicleSpec, 'kind' | 'boat'> & { boat: NonNullable<VehicleSpec['boat']> }): VehicleSpec {
  return { kind: 'other', ...spec };
}

/** a hull from the shared rowing-boat lines, painted, with the inside showing */
function hull(k: Kit, L: number, W: number, H: number, color: string, inner?: string): THREE.Mesh {
  const mat = M.paint(color, 0.4);
  const m = new THREE.Mesh(hullGeo(L, W, H), mat);
  m.castShadow = m.receiveShadow = true;
  if (inner) {
    // (the inside: the same lines a little smaller, facing in)
    const im = new THREE.Mesh(hullGeo(L * 0.97, W * 0.94, H * 0.97), M.paint(inner, 0.6));
    (im.material as THREE.Material).side = THREE.BackSide;
    im.position.y = 0.03;
    k.g.add(im);
  } else (mat as THREE.Material).side = THREE.DoubleSide;
  k.g.add(m);
  return m;
}

/** a top-view hull outline for the plan (bow towards +y like the model's +z) */
function hullOutline(ctx: CanvasRenderingContext2D, L: number, W: number, fill: string): void {
  ctx.beginPath();
  ctx.moveTo(-W * 0.4, -L / 2);
  ctx.lineTo(W * 0.4, -L / 2);
  ctx.quadraticCurveTo(W * 0.56, L * 0.1, 0, L / 2);
  ctx.quadraticCurveTo(-W * 0.56, L * 0.1, -W * 0.4, -L / 2);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = LINE_THIN;
  ctx.stroke();
}

/* ------------------------------------------------------------------ kayak */

const KAYAK = { L: 3.3, W: 0.7, H: 0.34 };

export const kayak: FurnitureDef = {
  id: 'boat-kayak',
  name: 'קיאק',
  category: 'vehicle',
  group: GROUP,
  tags: [...TAGS, 'קיאק', 'משוט', 'חתירה'],
  size: { w: KAYAK.W, d: KAYAK.L, h: 0.6 },
  resize: false,
  noBake: true,
  colors: [slot('hull', 'גוף', '#f08a24'), slot('deck', 'סיפון', '#2c7fb8'), slot('paddle', 'משוט', '#f4f1e8')],
  vehicle: boat({
    maxSpeed: 2.2,
    acceleration: 0.9,
    wheelbase: 1.6,
    maxSteer: 0.6,
    radius: 0.9,
    rider: { x: 0, y: 0.16, z: -0.15, pose: 'sit', hands: { x: 0.28, y: 0.42, z: 0.22 } },
    cameraDistance: 5,
    prompt: 'לחתור בקיאק',
    boat: { propulsion: 'paddle', draft: 0.18, waterline: 0.12 },
  }),
  build: ({ colors: c }) => {
    const k = new Kit();
    const { L, W, H } = KAYAK;
    // a closed hull: a long ellipsoid, the deck a lighter cap with the cockpit cut in
    const body = k.sphere(1, M.paint(c.hull, 0.35), 0, H / 2, 0, W / 2, H / 2, L / 2, 24);
    body.castShadow = true;
    const deck = k.sphere(1, M.paint(c.deck, 0.4), 0, H / 2 + 0.015, 0, W / 2 - 0.02, H / 2, L / 2 - 0.04, 24);
    deck.scale.y *= 0.98;
    // cockpit rim and the dark inside
    k.ring(0.22, 0.03, M.rubber('#1d1f22'), 0, H - 0.02, -0.1, 24).scale.set(1, 1.7, 1);
    k.disc(0.2, 0.02, M.matte('#202326'), 0, H - 0.04, -0.1, 24).scale.set(1, 1, 1.75);
    k.box(0.34, 0.06, 0.3, M.plastic('#202326'), 0, 0.1, -0.2);
    // bungee cords on the bow deck
    for (const z of [0.75, 0.95]) k.box(W * 0.6, 0.012, 0.012, M.rubber('#111'), 0, H + 0.01, z);
    // the paddle (a part): stowed along the deck; in use it is held across in front of the rider and
    // rocks from side to side (WalkController.driveBoat)
    const pk = k.part('paddle', 0, 0.42, 0.22);
    pk.g.rotation.y = Math.PI / 2;
    pk.rod([-1.05, 0, 0], [1.05, 0, 0], 0.016, M.metal('#5b6066', 0.5, 0.6), 0.016, 8);
    for (const s of [-1, 1]) {
      const blade = pk.box(0.16, 0.008, 0.34, M.plastic(c.paddle), s * 1.0, -0.004, 0);
      blade.rotation.z = s * 0.4;
    }
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      D.ellipse(ctx, 0, 0, KAYAK.W / 2, KAYAK.L / 2, tint(c.hull, 0.25), INK, LINE_THIN);
      D.ellipse(ctx, 0, -0.1, 0.2, 0.34, '#3a3d42', INK, LINE_THIN);
      D.line(ctx, 0, 0.22 - 1.05, 0, 0.22 + 1.05, '#6b7076', 0.03);
      for (const s of [-1, 1]) D.ellipse(ctx, 0, 0.22 + s * 1.0, 0.18, 0.08, tint(c.paddle, 0.1), INK, LINE_THIN);
    }),
};

/* ------------------------------------------------------------------ swan pedal boat */

export const swanBoat: FurnitureDef = {
  id: 'boat-swan',
  name: 'סירת ברבור (פדלים)',
  category: 'vehicle',
  group: GROUP,
  tags: [...TAGS, 'ברבור', 'פדלים', 'פדלו'],
  size: { w: 1.6, d: 3.0, h: 2.05 },
  resize: false,
  noBake: true,
  colors: [slot('body', 'ברבור', '#f7f5ef'), slot('beak', 'מקור', '#f29a2e'), slot('seat', 'מושב', '#3d8fd1')],
  vehicle: boat({
    maxSpeed: 1.6,
    acceleration: 0.6,
    wheelbase: 1.4,
    maxSteer: 0.6,
    radius: 1.2,
    rider: { x: 0.33, y: 0.62, z: -0.25, pose: 'sit', hands: { x: 0.0, y: 0.85, z: 0.18 } },
    cameraDistance: 6,
    prompt: 'לשוט בסירת הברבור',
    boat: { propulsion: 'pedal', draft: 0.3, waterline: 0.22 },
  }),
  build: ({ colors: c }) => {
    const k = new Kit();
    const white = M.paint(c.body, 0.35);
    // the floating body: a rounded tub, the swan's breast rising at the front
    const tub = k.rbox(1.5, 0.55, 2.3, 0.25, white, 0, 0, -0.1, 3);
    tub.castShadow = true;
    k.sphere(0.62, white, 0, 0.5, 0.75, 1.05, 0.8, 0.95, 20);
    // wings folded along the sides, tail feathers at the back
    for (const s of [-1, 1]) {
      const wing = k.sphere(0.5, white, s * 0.7, 0.62, -0.25, 0.22, 0.42, 1.25, 16);
      wing.rotation.x = -0.18;
    }
    k.sphere(0.32, white, 0, 0.72, -1.15, 1.6, 0.9, 0.9, 14).rotation.x = 0.5;
    // the neck (an S-curve) and the head with its beak
    k.tube(
      [
        [0, 0.7, 0.95],
        [0, 1.15, 1.18],
        [0, 1.6, 1.08],
        [0, 1.82, 1.18],
      ],
      0.13,
      white,
      { seg: 18, radial: 10 },
    );
    k.sphere(0.16, white, 0, 1.86, 1.25, 1, 0.95, 1.25, 14);
    const beak = k.cyl(0.07, 0.24, M.plastic(c.beak), 0, 1.82, 1.36, 0.005, 10);
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 1.83, 1.36);
    for (const s of [-1, 1]) k.sphere(0.028, M.matte('#16181b'), s * 0.11, 1.9, 1.32);
    // the bench for two, the pedals and a small steering tiller between the seats
    k.rbox(1.1, 0.1, 0.5, 0.04, M.plastic(c.seat), 0, 0.5, -0.3);
    k.rbox(1.1, 0.45, 0.08, 0.04, M.plastic(c.seat), 0, 0.55, -0.56);
    k.box(1.2, 0.04, 0.7, M.plastic(darken(c.seat, 0.25)), 0, 0.3, 0.35);
    k.rod([0, 0.35, 0.18], [0, 0.82, 0.18], 0.018, M.blackMetal(), 0.018, 8);
    k.sphere(0.04, M.plastic('#e04a3a'), 0, 0.84, 0.18);
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      D.rr(ctx, 0, -0.1, 1.5, 2.3, 0.35, tint(c.body, 0.1), INK, LINE_THIN);
      for (const s of [-1, 1]) D.ellipse(ctx, s * 0.62, -0.25, 0.16, 0.95, lighten(c.body, 0.05), INK_SOFT, LINE_THIN);
      D.rr(ctx, 0, -0.3, 1.1, 0.5, 0.06, tint(c.seat, 0.3), INK, LINE_THIN);
      D.circle(ctx, 0, 1.18, 0.16, c.body, INK, LINE_THIN);
      D.poly(ctx, [[-0.06, 1.3], [0.06, 1.3], [0, 1.5]], true, c.beak, INK, LINE_THIN);
    }),
};

/* ------------------------------------------------------------------ motorboat */

const MOTOR = { L: 4.8, W: 1.9, H: 0.78 };

export const motorBoat: FurnitureDef = {
  id: 'boat-motor',
  name: 'סירת מנוע',
  category: 'vehicle',
  group: GROUP,
  tags: [...TAGS, 'מנוע', 'מהירה', 'סירת מנוע'],
  size: { w: MOTOR.W + 0.05, d: MOTOR.L + 0.92, h: 1.5 }, // (with the outboard, the bow rail)
  resize: false,
  noBake: true,
  colors: [slot('hull', 'גוף', '#f5f6f7'), slot('stripe', 'פס', '#1f5fa8'), slot('seat', 'מושבים', '#d8c8a8')],
  vehicle: boat({
    maxSpeed: 14,
    acceleration: 3,
    wheelbase: 3,
    maxSteer: 0.5,
    radius: 1.6,
    rider: { x: -0.4, y: 0.64, z: -0.15, pose: 'sit', hands: { x: 0.17, y: 0.98, z: 0.3 } },
    cameraDistance: 8,
    prompt: 'לנהוג בסירת המנוע',
    engine: 'petrol',
    boat: { propulsion: 'motor', draft: 0.35, waterline: 0.24 },
  }),
  build: ({ colors: c }) => {
    const k = new Kit();
    const { L, W, H } = MOTOR;
    hull(k, L, W, H, c.hull, '#e9e6df');
    // a stripe along the topsides
    const band = new THREE.Mesh(hullGeo(L * 1.004, W * 1.01, H * 0.62), M.paint(c.stripe, 0.4));
    band.position.y = H * 0.25;
    band.scale.y = 0.45;
    k.g.add(band);
    // the deck: a fore-deck over the bow and the floor of the cockpit
    k.box(W * 0.74, 0.05, 1.4, M.paint(c.hull, 0.35), 0, H - 0.02, L / 2 - 1.15);
    k.box(W * 0.82, 0.04, 2.4, M.wood('#b48a5e', 0.6), 0, 0.25, -0.75);
    // console with the wheel and a windscreen
    k.rbox(0.6, 0.72, 0.5, 0.06, M.paint(c.hull, 0.35), -0.4, 0.25, 0.45, 2);
    const wheel = k.ring(0.15, 0.018, M.rubber('#1b1c1f'), -0.4, 0.98, 0.3, 20);
    wheel.rotation.x = -0.9;
    const glass = k.box(1.4, 0.38, 0.03, M.glass('#bfe3ef', 0.3), 0, H + 0.02, 0.72);
    glass.rotation.x = -0.45;
    // seats: two at the console, a bench at the stern
    for (const x of [-0.4, 0.4]) {
      k.cushion(0.46, 0.14, 0.46, M.leather(c.seat), x, 0.5, -0.2);
      k.cushion(0.46, 0.4, 0.1, M.leather(c.seat), x, 0.62, -0.42);
    }
    k.cushion(W * 0.78, 0.16, 0.5, M.leather(c.seat), 0, 0.45, -1.7);
    // rails along the fore-deck, a cleat, the outboard motor on the transom
    for (const s of [-1, 1]) k.tube([[s * W * 0.36, H + 0.18, L / 2 - 1.9], [s * W * 0.3, H + 0.18, L / 2 - 0.7], [0, H + 0.18, L / 2 - 0.12]], 0.015, M.chrome(), { seg: 16, radial: 6 });
    const motor = k.part('outboard', 0, 0.3, -L / 2 - 0.08);
    motor.rbox(0.42, 0.5, 0.5, 0.08, M.paint('#26282c', 0.3), 0, 0.35, -0.12, 2);
    motor.box(0.14, 0.62, 0.16, M.paint('#2f3236', 0.35), 0, -0.3, -0.12);
    motor.cyl(0.12, 0.05, M.metal('#9aa0a6', 0.3, 0.9), 0, -0.14, -0.2, 0.12, 12).rotation.x = Math.PI / 2;
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      hullOutline(ctx, MOTOR.L, MOTOR.W, tint(c.hull, 0.1));
      D.rr(ctx, -0.4, 0.45, 0.6, 0.5, 0.05, '#d9dde0', INK, LINE_THIN);
      for (const x of [-0.4, 0.4]) D.rr(ctx, x, -0.25, 0.46, 0.5, 0.06, tint(c.seat, 0.3), INK, LINE_THIN);
      D.rr(ctx, 0, -1.7, 1.4, 0.5, 0.06, tint(c.seat, 0.3), INK, LINE_THIN);
      D.rr(ctx, 0, -MOTOR.L / 2 - 0.15, 0.42, 0.4, 0.06, '#3a3d42', INK, LINE_THIN);
      D.line(ctx, -0.7, 0.72, 0.7, 0.72, '#7fb8cc', 0.05);
    }),
};

/* ------------------------------------------------------------------ jet ski */

export const jetSki: FurnitureDef = {
  id: 'boat-jetski',
  name: 'אופנוע ים',
  category: 'vehicle',
  group: GROUP,
  tags: [...TAGS, 'אופנוע ים', 'ג׳ט סקי', 'מהיר'],
  size: { w: 1.15, d: 3.25, h: 1.15 },
  resize: false,
  noBake: true,
  colors: [slot('body', 'גוף', '#e8edf0'), slot('trim', 'עיטור', '#e23b3b'), slot('seat', 'מושב', '#24272b')],
  vehicle: boat({
    maxSpeed: 18,
    acceleration: 5,
    wheelbase: 2,
    maxSteer: 0.55,
    radius: 1.1,
    rider: { x: 0, y: 0.8, z: -0.4, pose: 'moto', hands: { x: 0.32, y: 1.0, z: 0.3 }, feet: { x: 0.3, y: 0.36, z: -0.25 } },
    cameraDistance: 6,
    prompt: 'לרכוב על אופנוע הים',
    engine: 'sport',
    boat: { propulsion: 'motor', draft: 0.25, waterline: 0.2 },
  }),
  build: ({ colors: c }) => {
    const k = new Kit();
    const body = M.paint(c.body, 0.3);
    const trim = M.paint(c.trim, 0.3);
    // hull, the upper body over it, the nose cowl
    const h = hull(k, 3.0, 1.1, 0.45, c.body);
    h.material = body;
    k.rbox(0.95, 0.28, 2.4, 0.14, trim, 0, 0.38, -0.15, 3);
    k.sphere(0.5, body, 0, 0.62, 0.75, 0.9, 0.5, 1.4, 18);
    // footwells either side of the seat
    for (const s of [-1, 1]) k.box(0.2, 0.03, 1.3, M.rubber('#2a2c30'), s * 0.36, 0.38, -0.35);
    // the saddle, the handlebar on its column, the grips
    k.rbox(0.4, 0.2, 1.25, 0.09, M.leather(c.seat), 0, 0.62, -0.5, 3);
    k.rod([0, 0.82, 0.48], [0, 0.98, 0.3], 0.04, M.paint('#2a2c30', 0.4), 0.04, 10);
    k.rod([-0.34, 1.0, 0.3], [0.34, 1.0, 0.3], 0.017, M.blackMetal(), 0.017, 8);
    for (const s of [-1, 1]) k.cyl(0.026, 0.12, M.rubber('#141518'), s * 0.36, 1.0, 0.3, 0.026, 10).rotation.z = Math.PI / 2;
    k.box(0.14, 0.04, 0.08, M.screen(), 0, 0.99, 0.38);
    // the jet nozzle at the stern
    k.cyl(0.09, 0.2, M.metal('#5c6167', 0.4, 0.8), 0, 0.12, -1.52, 0.11, 12).rotation.x = Math.PI / 2;
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      hullOutline(ctx, 3.0, 1.1, tint(c.body, 0.1));
      D.rr(ctx, 0, -0.15, 0.95, 2.3, 0.2, tint(c.trim, 0.35), INK, LINE_THIN);
      D.rr(ctx, 0, -0.5, 0.4, 1.25, 0.12, tint(c.seat, 0.3), INK, LINE_THIN);
      D.line(ctx, -0.34, 0.3, 0.34, 0.3, INK, 0.035);
    }),
};

/* ------------------------------------------------------------------ sailing dinghy */

const SAIL = { L: 4.3, W: 1.65, H: 0.6, mast: 5.6 };

export const sailBoat: FurnitureDef = {
  id: 'boat-sail',
  name: 'סירת מפרש',
  category: 'vehicle',
  group: GROUP,
  tags: [...TAGS, 'מפרש', 'שיט', 'רוח'],
  size: { w: SAIL.W, d: SAIL.L + 0.56, h: SAIL.mast + 0.3 }, // (with the rudder)
  resize: false,
  noBake: true,
  colors: [slot('hull', 'גוף', '#2f6f9f'), slot('sail', 'מפרש', '#fbfaf4'), slot('trim', 'עיטור', '#e9d39a')],
  vehicle: boat({
    maxSpeed: 4.5,
    acceleration: 0.8,
    wheelbase: 2.6,
    maxSteer: 0.5,
    radius: 1.6,
    rider: { x: 0.35, y: 0.36, z: -1.2, pose: 'sit', hands: { x: 0.0, y: 0.62, z: -1.75 } },
    cameraDistance: 8.5,
    prompt: 'להפליג בסירת המפרש',
    boat: { propulsion: 'sail', draft: 0.4, waterline: 0.16 },
  }),
  build: ({ colors: c }) => {
    const k = new Kit();
    const { L, W, H, mast } = SAIL;
    hull(k, L, W, H, c.hull, '#efe9dc');
    k.box(W * 0.84, 0.035, L * 0.6, M.wood(c.trim, 0.6), 0, 0.22, -0.35);
    k.box(W * 0.7, 0.05, 1.1, M.paint('#f4f2ec', 0.4), 0, H - 0.04, L / 2 - 0.85);
    // thwart, tiller and rudder
    k.box(W * 0.9, 0.04, 0.22, M.wood(c.trim, 0.6), 0, 0.36, 0.2);
    k.box(0.04, 0.5, 0.36, M.paint('#e9e7e1', 0.4), 0, 0, -L / 2 - 0.1);
    k.rod([0, 0.55, -L / 2], [0, 0.6, -1.6], 0.02, M.wood('#8a6a46', 0.6), 0.02, 8);
    // the mast and – turning with the wind – boom and sail (a part)
    k.cyl(0.04, mast, M.metal('#c9ccd0', 0.3, 0.9), 0, 0.2, 0.9, 0.03, 10);
    const rig = k.part('sail', 0, 0, 0.9);
    rig.rod([0, 1.0, 0], [0, 1.0, -2.2], 0.03, M.metal('#c9ccd0', 0.3, 0.9), 0.03, 8);
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(2.15, 0);
    shape.quadraticCurveTo(1.2, (mast - 1.3) * 0.5, 0.02, mast - 1.25);
    shape.lineTo(0, 0);
    const sg = new THREE.ShapeGeometry(shape, 10);
    // (drawn in x–y: turn it to lie along the boom, behind the mast)
    sg.rotateY(Math.PI / 2);
    const sail = new THREE.Mesh(sg, M.cloth(c.sail));
    (sail.material as THREE.Material).side = THREE.DoubleSide;
    sail.position.set(0, 1.05, -0.02);
    sail.castShadow = true;
    rig.g.add(sail);
    // a little jib in front of the mast
    const jib = new THREE.Shape();
    jib.moveTo(0, 0);
    jib.lineTo(1.2, 0);
    jib.lineTo(0, 3.2);
    jib.lineTo(0, 0);
    const jg = new THREE.ShapeGeometry(jib);
    jg.rotateY(-Math.PI / 2);
    const jm = new THREE.Mesh(jg, M.cloth(c.sail));
    (jm.material as THREE.Material).side = THREE.DoubleSide;
    jm.position.set(0, H + 0.05, 2.05);
    jm.rotation.y = Math.PI;
    k.g.add(jm);
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      hullOutline(ctx, SAIL.L, SAIL.W, tint(c.hull, 0.3));
      D.circle(ctx, 0, 0.9, 0.06, '#9aa0a6', INK, LINE_THIN);
      D.line(ctx, 0, 0.9, 0, -1.3, '#9aa0a6', 0.04);
      D.line(ctx, 0.04, 0.85, 0.04, -1.25, tint(c.sail, 0.0), 0.05);
      D.rr(ctx, 0, 0.2, SAIL.W * 0.8, 0.2, 0.03, tint(c.trim, 0.3), INK, LINE_THIN);
    }),
};

export const BOATS: FurnitureDef[] = [kayak, swanBoat, motorBoat, jetSki, sailBoat];
