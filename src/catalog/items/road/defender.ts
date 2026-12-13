/**
 * Land Rover Defender 110 (L663, 2020+) D300: five doors, 3.0 inline-six mild-hybrid diesel, eight-speed
 * automatic, permanent four-wheel drive with a two-speed transfer box, air suspension. An original
 * approximation from published dimensions (defenderSpec.ts); no manufacturer marks.
 *
 * Built like the other detailed road cars (`_roadCars.ts`): one baked body (`staticPart`), four wheels,
 * the driver's door on its hinge, brakes, the shared cockpit rig (`installCabin`, re-fitted to this cabin in
 * `defenderCabin.ts`) and the studio GLB swapped in when it has downloaded (`npm run cars`).
 */
import * as THREE from 'three';
import { Kit, sym } from '../../kit';
import type { FurnitureDef, WheelPart } from '../../types';
import { slot } from '../_parts';
import { carPlan } from '../_vehicleCars';
import { driveLamps, ownLamps, vehicleLamps } from '../_vehicleModels';
import { VM, memo, mountWheel, staticPart } from '../_vehicleParts';
import { roadGlass, roadPaint } from '../_roadDetails';
import { loadRoadModel } from '../_roadModel';
import { buildShell, skinX } from './defenderBody';
import { defenderBrakes, defenderWheel } from './defenderParts';
import { exterior, doorTrim, lacquer, cladding, inner, privacyGlass } from './defenderTrim';
import { cabin, doorCard, fitCockpit } from './defenderCabin';
import { DOOR, HEIGHT, ID, LENGTH, MIRROR_X, SEAT, STUDIO_COLORS, TRACK, WHEEL, WHEELBASE, WIDTH, ZF, ZR } from './defenderSpec';

export const defenderShell = () => memo('defender|shell', buildShell);
/** Ebony headliner and pillar trims */
const LINER = '#3f3e3c';

/** what the studio build (`npm run cars`) changes: the recolourable upholstery and close-range parts only in the GLB */
export interface DefenderStudio {
  seat: THREE.Material;
  body?: (k: Kit, paint: THREE.Material) => void;
  door?: (k: Kit, paint: THREE.Material) => void;
}

function well() {
  return memo('defender:well', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x141516, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    m.name = 'defender|well';
    return m;
  });
}
function tint() {
  return memo(
    'road:tint',
    () => new THREE.MeshBasicMaterial({ color: 0xabc9d6, opacity: 0.065, transparent: true, depthWrite: false, side: THREE.BackSide }),
  );
}

function shell(c: Record<string, string>, studio?: DefenderStudio) {
  const s = defenderShell();
  const k = new Kit(),
    paint = roadPaint(c.body);
  // the paint first: the lamp driver hooks the first painted mesh, and the GLB swap moves that hook
  k.geo(s.paint, paint);
  k.geo(s.black, lacquer());
  k.geo(s.clad, cladding());
  k.geo(s.glass, roadGlass());
  k.geo(s.glass, tint());
  k.geo(s.privacy, privacyGlass());
  k.geo(s.privacy, tint());
  k.geo(s.inner, inner());
  k.geo(s.well, well());
  k.geo(s.liner, VM.liner(LINER));
  exterior(k, paint);
  cabin(k, c, !!studio, studio?.seat);
  studio?.body?.(k, paint);
  return k.g;
}

/** The front door: its share of the skin, glass, trim, mirror and door card, on a hinge at the front edge. */
function driverDoor(root: THREE.Group, color: string, studio?: DefenderStudio) {
  const hinge = new THREE.Group();
  hinge.name = 'driver-hinge';
  hinge.position.set(skinX(DOOR[1], 0.8), 0, DOOR[1]);
  const leaf = staticPart((studio ? 'studio|' : '') + 'door|' + ID + color, () => {
    const k = new Kit(),
      paint = roadPaint(color),
      skin = defenderShell().door;
    k.geo(skin.paint, paint);
    k.geo(skin.black, lacquer());
    k.geo(skin.glass, roadGlass());
    k.geo(skin.glass, tint());
    k.geo(skin.inner, inner());
    k.geo(skin.lining, VM.liner(LINER));
    doorTrim(k, paint);
    doorCard(k);
    studio?.door?.(k, paint);
    return k.g;
  });
  leaf.position.copy(hinge.position).negate();
  hinge.add(leaf);
  root.add(hinge);
  return hinge;
}

export function defenderCar(studio?: DefenderStudio): FurnitureDef {
  return {
    id: ID,
    name: 'לנד רובר דיפנדר 110',
    tags: ['Land Rover Defender', 'Defender 110', 'שטח', '4x4', 'ג׳יפ'],
    category: 'vehicle',
    noBake: true,
    resize: false,
    size: { w: 2 * MIRROR_X, d: LENGTH, h: HEIGHT },
    colors: [slot('body', 'צבע הרכב', STUDIO_COLORS.body), slot('seats', 'ריפוד', STUDIO_COLORS.seats)],
    // kerb weight of the D300 110 (EU, with driver 75 kg: 2418 kg; without ≈ 2343 kg)
    physics: { mass: 2340 },
    vehicle: {
      kind: 'car',
      engine: 'diesel',
      wheelbase: WHEELBASE,
      maxSpeed: 16,
      acceleration: 3.4,
      // 12.84 m kerb-to-kerb turning circle on a 3.022 m wheelbase
      maxSteer: 0.54,
      radius: 1.3,
      cameraDistance: 8.2,
      prompt: 'לנהוג בדיפנדר',
      rider: { x: SEAT.x, y: SEAT.y, z: SEAT.z, pose: 'sit', hands: { x: 0.17, y: SEAT.y + 0.33, z: SEAT.z + 0.4 } },
    },
    build: ({ colors }) => {
      const root = new THREE.Group();
      root.name = ID;
      const body = staticPart((studio ? 'studio|' : '') + ID + '|' + colors.body + '|' + colors.seats, () => shell(colors, studio));
      root.add(body);
      const wheels: WheelPart[] = [];
      for (const z of [ZF, ZR])
        for (const s of [-1, 1] as const) wheels.push(mountWheel(root, defenderWheel(s), WHEEL.r, (s * TRACK) / 2, z, z === ZF));
      root.userData.wheels = wheels;
      const hinge = driverDoor(root, colors.body, studio);
      defenderBrakes(root, wheels);
      fitCockpit(root, hinge);
      const lamps = vehicleLamps();
      driveLamps(root, ownLamps(body, lamps) ?? body.children[0], lamps, wheels[2].spin, WHEEL.r);
      if (!studio) loadRoadModel(root, colors.seats);
      return root;
    },
    draw2d: (ctx, c) =>
      sym(ctx, () =>
        carPlan(ctx, c.body, WIDTH, LENGTH, {
          cowl: 1.3,
          roofF: 0.86,
          roofR: -2.12,
          tail: -2.25,
          zf: ZF,
          zr: ZR,
          wheelR: WHEEL.r,
          rf: 0.2,
          rr: 0.12,
        }),
      ),
  };
}

export const defender110 = defenderCar();
