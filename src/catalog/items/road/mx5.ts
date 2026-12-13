/**
 * Mazda MX-5 (fourth generation, ND2, 2019+): 2.0 Skyactiv-G, 184 PS, rear-wheel drive, 6-speed manual, two-seat
 * soft-top roadster, shown with the top folded under its cover.
 *
 * Real dimensions (Mazda Europe ND2 2.0 specifications): length 3915, width 1735 without mirrors, height 1230 (roof
 * up; the windscreen frame stands ~5 cm lower), wheelbase 2310, track 1495 / 1505, 205/45 R17 tyres, ground clearance
 * ~135. Original procedural geometry: skin `mx5Body.ts`, trim `mx5Coach.ts`, cockpit `mx5Cabin.ts`, wheels `mx5Wheel.ts`.
 */
import * as THREE from 'three';
import { Kit, sym } from '../../kit';
import type { FurnitureDef, WheelPart } from '../../types';
import { slot } from '../_parts';
import { carPlan } from '../_vehicleCars';
import { driveLamps, ownLamps, vehicleLamps } from '../_vehicleModels';
import { VM, memo, mountWheel, plate, staticPart } from '../_vehicleParts';
import { roadGlass, roadPaint } from '../_roadDetails';
import { loadRoadModel } from '../_roadModel';
import { DOOR, HALF_W, L, OPEN_F, OPEN_R, TRACK_F, TRACK_R, WHEELBASE, ZA_F, ZA_R, ZF, ZR, buildSkin, frontZ, rearZ, sideX } from './mx5Body';
import { cockpitLip, detail, doorHandle, doorLines, doorMirror, hoopsAndTop, MIRROR_GLASS, nose, seams, sideDetails, tail, windscreen } from './mx5Coach';
import { CAB, CENTRE_MIRROR, cabin, cabinFinish, installMx5Rig, sidePanel } from './mx5Cabin';
import { MX5_WHEEL, mx5Brakes, mx5Wheel } from './mx5Wheel';
import { softTop } from './mx5Top';

export const MX5_ID = 'car-mx5-2019';
/** overall width with the door mirrors and the height of the windscreen frame (measured from the model) */
export const MX5_SIZE = { w: 1.921, d: L, h: 1.195 };
const PLATE = { front: 0.375, rear: 0.47, text: '19-505-19' };

const skin = (studio: boolean) => memo('mx5:skin|' + studio, () => buildSkin(studio));

/** Placeholder lens materials for the two blinker sides, swapped for per-car materials after the shell is cloned. */
function signalSlot(s: number) {
  const m = memo('mx5:signal|' + s, () => new THREE.MeshStandardMaterial({ color: 0x63350e, emissive: 0xff7300, emissiveIntensity: 0 }));
  m.name = 'mx5|signal|' + (s > 0 ? 'L' : 'R');
  return m;
}
const wellLiner = () => memo('mx5:liner', () => Object.assign(new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.95 }), { name: 'mx5|liner' }));
const darkInner = () => memo('mx5:inner', () => Object.assign(new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.9 }), { name: 'mx5|innerSkin' }));
const tint = () =>
  memo('road:tint', () => new THREE.MeshBasicMaterial({ color: 0xabc9d6, opacity: 0.065, transparent: true, depthWrite: false, side: THREE.BackSide }));

function fine<T>(on: boolean, make: () => T): T {
  detail.fine = on;
  try {
    return make();
  } finally {
    detail.fine = false;
  }
}

/** `studio` adds close-range parts that only live in the GLB; `doorTrim` adds them to the driver's door. */
export function mx5(studio?: (k: Kit, paint: THREE.Material) => void, doorTrim?: (k: Kit) => void): FurnitureDef {
  const r = MX5_WHEEL.r;
  function shell(c: Record<string, string>) {
    const body = skin(!!studio);
    const k = new Kit(),
      paint = roadPaint(c.body);
    k.geo(body.paint, paint);
    k.geo(body.inner, darkInner());
    k.geo(body.under, VM.trim());
    k.geo(body.wells, wellLiner());
    // the rolled lip round the cockpit: the passenger side whole, the driver's side outside the door
    k.geo(cockpitLip(body.stations, OPEN_R, OPEN_F, -1), paint);
    k.geo(cockpitLip(body.stations, OPEN_R, DOOR[0], 1), paint);
    k.geo(cockpitLip(body.stations, DOOR[1], OPEN_F, 1), paint);
    nose(k, paint, signalSlot);
    tail(k, paint, signalSlot);
    seams(k, true);
    doorHandle(k, -1, paint);
    doorMirror(k, -1, paint, studio ? 40 : 24);
    sideDetails(k, signalSlot);
    windscreen(k, roadGlass(), tint());
    hoopsAndTop(k);
    cabin(k, c.seats, paint, !!studio);
    // number plates: on a black plinth in the grille, in the recess of the bumper at the back
    // (both stay within the body's length: the plinth's face sits just ahead of the grille at the plate's top)
    const zf = Math.max(frontZ(0, PLATE.front - 0.055), frontZ(0, PLATE.front + 0.055)) + 0.003;
    const deep = Math.max(0.02, zf - frontZ(0.27, PLATE.front) + 0.01);
    k.rbox(0.54, 0.125, deep, 0.008, VM.trim(), 0, PLATE.front - 0.0625, zf - deep / 2);
    plate(k, PLATE.text, PLATE.front, zf, 'front', 0.52, 0.11);
    plate(k, PLATE.text, PLATE.rear, rearZ(0, PLATE.rear) + 0.0025, 'rear', 0.52, 0.11);
    if (studio) studio(k, paint);
    return k.g;
  }

  /** the driver's door: outer skin, its inner lining, the lip, handle, mirror, shut lines and the door card */
  function door(c: Record<string, string>) {
    const body = skin(!!studio);
    const k = new Kit(),
      paint = roadPaint(c.body);
    k.geo(body.door.paint, paint);
    k.geo(body.door.lining, VM.cabin('#141518'));
    k.geo(cockpitLip(body.stations, DOOR[0], DOOR[1], 1), paint);
    doorHandle(k, 1, paint);
    doorMirror(k, 1, paint, studio ? 40 : 24);
    doorLines(k);
    sidePanel(k, 1, DOOR[0] + 0.006, DOOR[1] - 0.006, cabinFinish(c.seats), true, !!studio);
    if (doorTrim) doorTrim(k);
    return k.g;
  }

  return {
    id: MX5_ID,
    name: 'מאזדה MX-5 מיאטה',
    tags: ['Mazda MX-5', 'Miata', 'MX-5 ND', 'רודסטר', 'ספורט', 'גג נפתח'],
    category: 'vehicle',
    noBake: true,
    resize: false,
    size: { ...MX5_SIZE },
    colors: [slot('body', 'צבע הרכב', '#8e0c19'), slot('seats', 'ריפוד', '#1e1e21')],
    // ND2 2.0 manual: 1060 kg kerb (EU, without driver)
    physics: { mass: 1060 },
    // walk mode: raise / fold the soft top (the parts in `mx5Top.ts`; also U from the driver's seat)
    actions: [{ kind: 'open', label: 'להרים את הגג|לקפל את הגג', at: { x: 0, y: 1, z: -0.45 } }],
    vehicle: {
      kind: 'car',
      engine: 'sport',
      wheelbase: WHEELBASE,
      maxSpeed: 17,
      acceleration: 4.6,
      // 9.4 m turning circle: about 0.53 rad at the inner front wheel
      maxSteer: 0.53,
      radius: 1.05,
      cameraDistance: 6.4,
      prompt: 'לנהוג במיאטה',
      rider: {
        x: CAB.x,
        y: CAB.seatY,
        z: CAB.hipZ,
        pose: 'sit',
        hands: { x: 0.17, y: CAB.wheel.y + 0.025, z: CAB.wheel.z + 0.012 },
        // (the floor pan is well above the road: keeps the feet in the footwell)
        feet: { x: 0.12, y: CAB.floor, z: 0.45 },
      },
    },
    build: ({ colors }) => {
      const root = new THREE.Group();
      root.name = MX5_ID;
      const key = (studio ? 'studio|' : '') + MX5_ID + '|' + colors.body + '|' + colors.seats;
      const body = staticPart(key, () => fine(!!studio, () => shell(colors)));
      root.add(body);
      // per-car blinker lenses (the rig flashes them)
      const signals = [1, -1].map((s) => {
        const m = signalSlot(s).clone();
        m.name = signalSlot(s).name;
        return m;
      });
      body.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.material === signalSlot(1)) m.material = signals[0];
        else if (m.material === signalSlot(-1)) m.material = signals[1];
      });
      const wheels: WheelPart[] = [];
      for (const [z, track] of [
        [ZA_F, TRACK_F],
        [ZA_R, TRACK_R],
      ])
        for (const s of [-1, 1] as const) wheels.push(mountWheel(root, mx5Wheel(s), r, (s * track) / 2, z, z === ZA_F));
      root.userData.wheels = wheels;
      mx5Brakes(root, wheels);
      // driver's door, hinged at its front edge
      const hinge = new THREE.Group();
      hinge.name = 'driverDoor';
      hinge.position.set(sideX(DOOR[1], 0.55) - 0.03, 0, DOOR[1] - 0.02);
      const leaf = staticPart(key + '|door', () => fine(!!studio, () => door(colors)));
      leaf.position.copy(hinge.position).negate();
      hinge.add(leaf);
      root.add(hinge);
      // the soft top and the door windows (folded / wound down; raised in walk mode: play state)
      const top = studio ? null : softTop(root, hinge, false);
      installMx5Rig(root, hinge, signals, MIRROR_GLASS, CENTRE_MIRROR, top);
      const lamps = vehicleLamps();
      driveLamps(root, ownLamps(body, lamps) ?? body.children[0], lamps, wheels[2].spin, r);
      if (!studio) loadRoadModel(root, colors.seats);
      return root;
    },
    draw2d: (ctx, c) =>
      sym(ctx, () =>
        carPlan(ctx, c.body, HALF_W * 2, L, {
          cowl: OPEN_F,
          roofF: -0.78,
          roofR: -1.06,
          tail: -0.74,
          zf: ZA_F,
          zr: ZA_R,
          wheelR: r,
          rf: 0.42,
          rr: 0.34,
        }),
      ),
  };
}

export const mx5Miata = mx5();
export { ZF, ZR };
