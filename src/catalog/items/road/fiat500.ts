// Fiat 500 (third generation, type 312, 2015 facelift), 1.2 8V 69 hp, three-door hatchback. Original geometry from
// the real dimensions (fiat500Shape.ts); no manufacturer logos or wordmarks.
import * as T from 'three';
import { Kit, sym } from '../../kit';
import type { FurnitureDef, WheelPart } from '../../types';
import { slot } from '../_parts';
import { loadRoadModel } from '../_roadModel';
import { roadGlass, roadPaint } from '../_roadDetails';
import { carPlan } from '../_vehicleCars';
import { loftBody, type BodyGeo } from '../_vehicleBody';
import { driveLamps, ownLamps, vehicleLamps } from '../_vehicleModels';
import { VM, memo, mountWheel, staticPart } from '../_vehicleParts';
import { coachwork } from './fiat500Coach';
import { WHEEL, fiatBrakes, fiatDoor, fiatFascia, fiatWheel, installFiatCabin, lowCabin } from './fiat500Cabin';
import { FIAT, GLASS, ZF, ZR, fiatSpec } from './fiat500Shape';

export const fiatLoft = (): BodyGeo => memo('loft|' + FIAT.id, () => loftBody(fiatSpec()));

/** Close-range parts that only live in the GLB (`tools/assets/road/fiat500.mjs`). */
export interface FiatStudio {
  shell(k: Kit, body: BodyGeo, paint: T.Material, fascia: T.Material): void;
  door(k: Kit, paint: T.Material): void;
}

export function fiat500Car(studio?: FiatStudio): FurnitureDef {
  const { id, d, w, h, wheelbase, driverX, hipZ, seatY } = FIAT;
  function shell(c: Record<string, string>) {
    const body = fiatLoft();
    const k = new Kit(),
      paint = roadPaint(c.body);
    k.geo(body.paint, paint);
    k.geo(body.glass, roadGlass());
    const inner = memo('road:inner', () => new T.MeshBasicMaterial({ color: 0x20252a, side: T.BackSide }));
    k.geo(body.paint, inner);
    const tint = memo(
      'road:tint',
      () => new T.MeshBasicMaterial({ color: 0xabc9d6, opacity: 0.065, transparent: true, depthWrite: false, side: T.BackSide }),
    );
    k.geo(body.glass, tint);
    k.geo(body.dark, VM.trim());
    k.geo(body.liner, VM.liner('#d9d5cc'));
    coachwork(k, body, paint);
    const fascia = fiatFascia(c.body);
    if (studio) studio.shell(k, body, paint, fascia);
    else lowCabin(k, fascia, c.seats);
    return k.g;
  }
  return {
    id,
    name: 'פיאט 500',
    tags: ['Fiat 500', 'פיאט', 'עירונית', 'קטנה'],
    category: 'vehicle',
    noBake: true,
    resize: false,
    size: { w: FIAT.mirrors, d, h },
    colors: [slot('body', 'צבע הרכב', '#9fd3c7'), slot('seats', 'ריפוד', '#e7dcc7')],
    // 940 kg: EC kerb mass (865 kg DIN + 75 kg driver)
    physics: { mass: 940 },
    vehicle: {
      kind: 'car',
      engine: 'petrol',
      wheelbase,
      maxSpeed: 13,
      acceleration: 2.2,
      // 9.3 m kerb-to-kerb turning circle
      maxSteer: 0.56,
      radius: 1,
      cameraDistance: 6.4,
      prompt: 'לנהוג בפיאט',
      rider: { x: driverX, y: seatY, z: hipZ, pose: 'sit', hands: { x: 0.16, y: seatY + 0.39, z: hipZ + 0.52 } },
    },
    build: ({ colors }) => {
      const root = new T.Group();
      root.name = id;
      const body = staticPart((studio ? 'studio|' : '') + id + '|' + colors.body + '|' + colors.seats, () => shell(colors));
      root.add(body);
      const wheels: WheelPart[] = [];
      for (const [z, track] of [
        [ZF, FIAT.trackF],
        [ZR, FIAT.trackR],
      ])
        for (const s of [-1, 1] as const) wheels.push(mountWheel(root, fiatWheel(s), WHEEL.r, (s * track) / 2, z, z === ZF));
      root.userData.wheels = wheels;
      const loft = fiatLoft();
      const hinge = fiatDoor(root, loft, colors.body, !!studio, studio?.door);
      fiatBrakes(root, wheels);
      installFiatCabin(root, hinge, loft);
      const lamps = vehicleLamps();
      driveLamps(root, ownLamps(body, lamps) ?? body.children[0], lamps, wheels[2].spin, WHEEL.r);
      if (!studio) loadRoadModel(root, colors.seats);
      return root;
    },
    draw2d: (ctx, c) =>
      sym(ctx, () =>
        carPlan(ctx, c.body, w, d, {
          cowl: GLASS.cowl,
          roofF: GLASS.header,
          roofR: GLASS.rearTop,
          tail: -1.675,
          zf: ZF,
          zr: ZR,
          wheelR: WHEEL.r,
        }),
      ),
  };
}

export const fiat500 = fiat500Car();
