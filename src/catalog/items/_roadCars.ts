import { loadRoadModel } from './_roadModel';
import { quarterGlass, endSweep, hoodRelief, fascias, sideTrim } from './_coachwork';
import { forgedWheel, doorMirror, roadPaint, roadGlass, installCabin, dashboard, brakes, driverDoor } from './_roadDetails';
import * as THREE from 'three';
import { Kit, sym } from '../kit';
import type { FurnitureDef, WheelPart } from '../types';
import { slot } from './_parts';
import { carPlan } from './_vehicleCars';
import { loftBody, type BodySpec } from './_vehicleBody';
import { driveLamps, ownLamps, rearBench, seatFabric, vehicleLamps } from './_vehicleModels';
import { carSeat, VM, memo, mountWheel, plate, staticPart, type WheelSpec } from './_vehicleParts';

// Original lofts in metres. Dimensions from Ford 2022 Mustang technical specifications
// and Škoda 2021 Superb Limousine 2.0 TSI 140 kW. Trim and section curves are approximations.
export function roadCar(
  gt: boolean,
  studio?: (k: Kit, body: ReturnType<typeof loftBody>, paint: THREE.Material) => void,
  trim?: (k: Kit) => void,
): FurnitureDef {
  const id = gt ? 'car-mustang-gt-2022' : 'car-superb-2021';
  const d = gt ? 4.788 : 4.869,
    w = gt ? 1.916 : 1.864,
    h = gt ? 1.379 : 1.469;
  const f = d / 2 - 0.025,
    b = -f;
  const wheelbase = gt ? 2.72 : 2.841;
  const zf = gt ? 1.47 : 1.53,
    zr = zf - wheelbase;
  const track = gt ? 1.6 : 1.58;
  const wheel: WheelSpec = gt ? { r: 0.35, w: 0.255, rimR: 0.241, style: 'alloy5' } : { r: 0.331, w: 0.235, rimR: 0.229, style: 'alloy10' };
  const seatY = gt ? 0.5 : 0.56,
    hipZ = gt ? -0.19 : 0.09;
  const door: [number, number] = gt ? [-0.627, 0.764] : [-0.11, 1.04];
  const spec: BodySpec = {
    door,
    quarter: (z) => quarterGlass(z, gt),
    sweep: (x, y, z) => endSweep(x, y, z, f, gt),
    bonnet: (x, z) => hoodRelief(x, z, gt),
    extraStations: [...door, gt ? -0.855 : -1.31, 1.92, 2.075, -2.13, -2.24],
    halfW: w / 2,
    zRear: b,
    zFront: f,
    front: { rz: gt ? 0.39 : 0.37, rx: 0.021 },
    rear: { rz: 0.295, rx: 0.024 },
    width: [
      [b, 0.982],
      [zr, 1],
      [0, gt ? 0.953 : 0.965],
      [zf, 1],
      [f, 0.982],
    ],
    under: [
      [b, 0.194],
      [zr, 0.16],
      [0, 0.145],
      [zf, 0.15],
      [f, 0.158],
    ],
    belt: gt
      ? [
          [b, 0.94],
          [-1.5, 1.038],
          [-0.5, 0.961],
          [0.8, 0.915],
          [1.54, 0.91],
          [f, 0.76],
        ]
      : [
          [b, 0.976],
          [-1.4, 0.987],
          [0, 0.915],
          [1.13, 0.902],
          [1.83, 0.866],
          [f, 0.763],
        ],
    top: gt
      ? [
          [b, 1.006],
          [-2.23, 1.02],
          [-1.98, 1.038],
          [-1.27, 1.271],
          [-0.72, h - 0.018],
          [-0.33, h],
          [0.04, 1.347],
          [0.86, 0.989],
          [1.59, 0.959],
          [2.18, 0.86],
          [f, 0.795],
        ]
      : [
          [b, 1.04],
          [-2.12, 1.058],
          [-1.44, 1.364],
          [-0.99, 1.448],
          [-0.4, h],
          [0.23, 1.444],
          [0.48, 1.389],
          [1.18, 0.969],
          [1.8, 0.922],
          [f, 0.817],
        ],
    tumble: gt ? 0.56 : 0.456,
    railR: 0.047,
    crown: 0.034,
    shoulder: gt ? 0.065 : 0.044,
    tuck: gt ? 0.069 : 0.056,
    wells: [zf, zr].map((z) => ({ z, r: wheel.r + (gt ? 0.038 : 0.035), yc: wheel.r })),
    wellDepth: 0.335,
    liner: [-1.94, 1.19],
    cladding: 1,
    glassSide: gt
      ? [
          [0.705, -0.59],
          [-0.655, -1.225],
        ]
      : [
          [1.03, -0.066],
          [-0.16, -1.13],
          [-1.184, -1.57],
        ],
    glassTop: gt
      ? [
          [0.785, 0.025],
          [-0.928, -1.866],
        ]
      : [
          [1.114, 0.5],
          [-1.37, -2.054],
        ],
  };

  const loft = () => memo('loft|' + id, () => loftBody(spec));
  function shell(c: Record<string, string>) {
    const body = loft();
    const k = new Kit(),
      paint = roadPaint(c.body),
      dark = VM.trim();
    k.geo(body.paint, paint);
    k.geo(body.glass, roadGlass());
    const inner = memo('road:inner', () => new THREE.MeshBasicMaterial({ color: 0x20252a, side: THREE.BackSide }));
    k.geo(body.paint, inner);
    const tint = memo(
      'road:tint',
      () => new THREE.MeshBasicMaterial({ color: 0xabc9d6, opacity: 0.065, transparent: true, depthWrite: false, side: THREE.BackSide }),
    );
    k.geo(body.glass, tint);
    k.geo(body.dark, dark);
    k.geo(body.liner, VM.liner());
    if (body.lampF) k.geo(body.lampF, VM.lamp());
    if (body.lampR) k.geo(body.lampR, VM.tail());
    if (studio) studio(k, body, paint);
    else {
      const fabric = seatFabric(c);
      for (const side of [-1, 1]) carSeat(k, side * 0.39, hipZ, seatY, fabric, 0.48, 0.21);
      rearBench(k, fabric, 1.31, gt ? -0.93 : -0.87, seatY - 0.035, 0.21);
      dashboard(k, gt, hipZ, seatY);
    }
    k.box(1.35, 0.036, 0.69, VM.cabin(), 0, 0.93, -1.58);
    k.rbox(0.304, 0.021, 0.057, 0.01, VM.tail(), 0, 0.976, -1.812);
    fascias(k, gt, f, paint, body);
    sideTrim(k, gt, body, door, zf, zr, wheel.r, paint);
    doorMirror(k, -1, w, gt, paint);
    const number = gt ? '22-500-22' : '21-190-21';
    plate(k, number, gt ? 0.412 : 0.461, f + 0.01, 'front');
    plate(k, number, gt ? 0.562 : 0.627, b + (gt ? 0.014 : 0.016), 'rear');
    return k.g;
  }

  return {
    id,
    name: gt ? 'פורד מוסטנג GT 2022' : 'סקודה סופרב 2021',
    tags: gt ? ['Ford Mustang GT 2022', 'ספורט', 'V8'] : ['Škoda Superb 2021', 'Skoda', 'משפחתית'],
    category: 'vehicle',
    noBake: true,
    resize: false,
    size: { w: w + 0.229, d, h },
    colors: [slot('body', 'צבע הרכב', gt ? '#b51e34' : '#244664'), slot('seats', 'ריפוד', '#39383c')],
    physics: { mass: gt ? 1702 : 1530 },
    vehicle: {
      kind: 'car',
      engine: gt ? 'sport' : undefined,
      wheelbase,
      maxSpeed: gt ? 19 : 15,
      acceleration: gt ? 5 : 3.6,
      maxSteer: gt ? 0.48 : 0.52,
      radius: 1.2,
      cameraDistance: 7.6,
      prompt: gt ? 'לנהוג במוסטנג' : 'לנהוג בסופרב',
      rider: { x: 0.39, y: seatY, z: hipZ, pose: 'sit', hands: { x: 0.15, y: seatY + 0.345, z: hipZ + 0.469 } },
    },
    build: ({ colors }) => {
      const root = new THREE.Group();
      root.name = id;
      const body = staticPart((studio ? 'studio|' : '') + id + '|' + colors.body + '|' + colors.seats, () => shell(colors));
      root.add(body);
      const wheels: WheelPart[] = [];
      for (const z of [zf, zr])
        for (const s of [-1, 1] as const) wheels.push(mountWheel(root, forgedWheel(gt, s, wheel), wheel.r, (s * track) / 2, z, z === zf));
      root.userData.wheels = wheels;
      const hinge = driverDoor(root, loft(), id, gt, door, w, colors.body, trim);
      brakes(root, wheels, gt);
      installCabin(root, hinge, gt, hipZ, seatY, w, d);
      const lamps = vehicleLamps();
      driveLamps(root, ownLamps(body, lamps) ?? body.children[0], lamps, wheels[2].spin, wheel.r);
      if (!studio) loadRoadModel(root, colors.seats);
      return root;
    },
    draw2d: (ctx, c) =>
      sym(ctx, () =>
        carPlan(ctx, c.body, w, d, {
          cowl: gt ? 0.86 : 1.18,
          roofF: gt ? 0.04 : 0.48,
          roofR: gt ? -0.93 : -1.37,
          tail: gt ? -1.98 : -2.12,
          zf,
          zr,
          wheelR: wheel.r,
        }),
      ),
  };
}
export const mustangGT = roadCar(true);
export const superb = roadCar(false);
