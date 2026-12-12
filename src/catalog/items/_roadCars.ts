import * as THREE from 'three';
import { Kit, M, sym } from '../kit';
import type { FurnitureDef, WheelPart } from '../types';
import { slot } from './_parts';
import { carPlan, wingMirror } from './_vehicleCars';
import { loftBody, type BodySpec } from './_vehicleBody';
import { driveLamps, frontCabin, ownLamps, rearBench, seatFabric, vehicleLamps } from './_vehicleModels';
import { VM, memo, mountWheel, plate, roadWheel, staticPart, type WheelSpec } from './_vehicleParts';

// Original lofts in metres. Dimensions from Ford 2022 Mustang technical specifications
// and Škoda 2021 Superb Limousine 2.0 TSI 140 kW. Trim and section curves are approximations.
function roadCar(gt: boolean): FurnitureDef {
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
  const wheel: WheelSpec = gt
    ? { r: 0.35, w: 0.255, rimR: 0.241, style: 'alloy5' }
    : { r: 0.331, w: 0.235, rimR: 0.229, style: 'alloy10' };
  const seatY = gt ? 0.5 : 0.56,
    hipZ = gt ? -0.19 : 0.09;
  const spec: BodySpec = {
    halfW: w / 2,
    zRear: b,
    zFront: f,
    front: { rz: 0.31, rx: 0.16 },
    rear: { rz: 0.23, rx: 0.12 },
    width: [
      [b, 0.96],
      [zr, 1],
      [0, gt ? 0.969 : 0.994],
      [zf, 1],
      [f, 0.975],
    ],
    under: [
      [b, 0.235],
      [zr, 0.16],
      [0, 0.145],
      [zf, 0.15],
      [f, 0.185],
    ],
    belt: gt
      ? [
          [b, 0.94],
          [-1.5, 1.025],
          [-0.5, 0.957],
          [0.8, 0.915],
          [1.54, 0.91],
          [f, 0.76],
        ]
      : [
          [b, 0.976],
          [-1.4, 1.014],
          [0, 0.944],
          [1.13, 0.93],
          [1.83, 0.898],
          [f, 0.78],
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
          [b, 1.023],
          [-2.12, 1.063],
          [-1.44, 1.385],
          [-0.99, 1.448],
          [-0.4, h],
          [0.23, 1.444],
          [0.48, 1.398],
          [1.18, 1.004],
          [1.8, 0.95],
          [f, 0.825],
        ],
    tumble: gt ? 0.43 : 0.32,
    railR: 0.047,
    crown: 0.034,
    shoulder: 0.067,
    wells: [zf, zr].map((z) => ({ z, r: wheel.r + 0.046, yc: wheel.r })),
    wellDepth: 0.335,
    liner: [-1.94, 1.19],
    cladding: 1,
    glassSide: gt
      ? [
          [0.705, -0.59],
          [-0.675, -1.29],
        ]
      : [
          [1.03, -0.066],
          [-0.16, -1.13],
          [-1.19, -1.526],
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
    lamps: [
      { mat: 'lampF', rows: [4, 5], z: [f - 0.182, f] },
      { mat: 'lampR', rows: [4, 5], z: [b, b + (gt ? 0.1 : 0.394)] },
    ],
  };

  function shell(c: Record<string, string>) {
    const body = memo('loft|' + id, () => loftBody(spec));
    const k = new Kit(),
      paint = VM.paint(c.body),
      dark = VM.trim(),
      bright = M.chrome();
    k.geo(body.paint, paint);
    k.geo(body.glass, VM.carGlass());
    k.geo(body.dark, dark);
    k.geo(body.liner, VM.liner());
    if (body.lampF) k.geo(body.lampF, VM.lamp());
    if (body.lampR) k.geo(body.lampR, VM.tail());
    const fabric = seatFabric(c);
    frontCabin(k, fabric, { hipX: 0.39, hipZ, seatY, floor: 0.21, floorZ: [-1.28, 1], width: 1.47 });
    rearBench(k, fabric, 1.31, gt ? -0.93 : -0.87, seatY - 0.035, 0.21);
    const dash = hipZ + 0.76;
    k.rbox(1.51, 0.21, 0.34, 0.055, VM.cabin(), 0, 0.67, dash);
    k.rbox(0.29, 0.155, 0.04, 0.015, dark, 0, 0.704, dash - 0.17);
    k.box(0.254, 0.116, 0.01, VM.cabin('#34516c'), 0, 0.723, dash - 0.193);
    k.rbox(0.41, 0.12, 0.26, 0.055, dark, 0.39, 0.8, dash - 0.095);
    for (const z of gt ? [0.764, -0.627] : [1.04, -0.11, -1.14]) k.geo(body.seam(z, [1, -1], 0.22, z < 0 && z > -0.8), dark);

    // Faceted grille with a recessed centre. The liftback has vertical slats, the GT a mesh.
    function panel(points: number[][], mat: THREE.Material, z: number) {
      const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
      k.geo(
        new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelSize: 0.003, bevelThickness: 0.002, bevelSegments: 2 }),
        mat,
        0,
        0,
        z,
      );
    }
    const grille = gt
      ? [
          [-0.54, 0.744],
          [0.54, 0.744],
          [0.445, 0.514],
          [0.29, 0.457],
          [-0.29, 0.457],
          [-0.445, 0.514],
        ]
      : [
          [-0.455, 0.78],
          [0, 0.747],
          [0.455, 0.78],
          [0.387, 0.564],
          [0, 0.53],
          [-0.387, 0.564],
        ];
    panel(grille, gt ? dark : bright, f - 0.011);
    panel(
      grille.map(([x, y]) => [x * 0.955, 0.65 + (y - 0.65) * 0.88]),
      VM.cabin('#101318'),
      f - 0.003,
    );
    if (gt) {
      for (let j = 0; j < 6; j++)
        for (let i = -9; i <= 9; i++) {
          const x = (i + (j % 2) * 0.5) * 0.045,
            y = 0.506 + j * 0.037;
          if (Math.abs(x) > 0.354 + j * 0.027) continue;
          for (const s of [-1, 1]) k.rod([x, y, f + 0.012], [x + 0.0225 * s, y + 0.037, f + 0.012], 0.0035, dark, 0.0035, 4);
        }
    } else
      for (let i = -10; i <= 10; i++)
        k.box(0.012, 0.174, 0.009, VM.cabin('#53585e'), i * 0.036, 0.566 + Math.abs(i) * 0.002, f + 0.015);
    k.rbox(1.43, 0.137, 0.04, 0.026, dark, 0, 0.239, f - 0.018);
    k.rbox(1.52, 0.115, 0.055, 0.02, dark, 0, 0.253, b + 0.019);
    // Split lower intakes, painted bumper and diffuser. Keep the body ends inside the catalog footprint.
    k.rbox(1.48, 0.075, 0.062, 0.031, paint, 0, 0.373, f - 0.017);
    k.rbox(1.49, 0.101, 0.07, 0.035, paint, 0, 0.392, b + 0.021);
    k.rbox(1.39, 0.032, 0.038, 0.014, gt ? dark : bright, 0, 0.223, f - 0.007);
    for (const y of [0.266, 0.301, 0.336]) k.box(1.268, 0.009, 0.012, VM.cabin('#42454a'), 0, y, f + 0.008);
    for (const x of [-0.32, -0.16, 0.16, 0.32]) k.rbox(0.017, 0.102, 0.155, 0.007, dark, x, 0.229, b + 0.06);
    // Rear parcel shelf and third brake light
    k.box(1.4, 0.036, 0.714, VM.cabin(), 0, 0.939, -1.59);
    k.rbox(0.304, 0.025, 0.057, 0.012, VM.tail(), 0, 0.978, -1.812);
    if (gt) {
      k.rbox(1.52, 0.232, 0.045, 0.02, VM.cabin('#111115'), 0, 0.713, b + 0.013);
      k.rbox(1.55, 0.038, 0.146, 0.016, paint, 0, 1.009, b + 0.092);
      k.rbox(1.56, 0.034, 0.086, 0.014, dark, 0, 0.168, f - 0.025);
    } else k.box(1.48, 0.019, 0.018, bright, 0, 0.842, b - 0.002);
    for (const s of [-1, 1]) {
      k.rbox(0.066, 0.157, 0.049, 0.014, paint, s * 0.465, 0.232, f - 0.006).rotation.z = s * 0.38;
      k.rbox(0.202, 0.026, 0.018, 0.007, VM.tail(), s * 0.589, 0.42, b - 0.012);
      k.rbox(0.197, 0.025, 0.016, 0.008, gt ? VM.amber() : bright, s * 0.605, 0.316, f + 0.014);
      // Side crease follows the curved flanks and runs above the wheel openings.
      for (let i = 0; i < 32; i++) {
        const point = (j: number): [number, number, number] => {
          const z = b + 0.24 + ((d - 0.62) * j) / 32;
          const y = body.beltAt(z) - 0.085;
          return [s * body.sideX(z, y), y, z];
        };
        k.rod(point(i), point(i + 1), 0.006, paint, 0.006, 6);
      }
      const mirrorZ = gt ? 0.565 : 0.884;
      wingMirror(k, s, w / 2 - 0.067, 0.963, mirrorZ, paint, 0.95);
      for (const z of gt ? [-0.47] : [0.045, -0.981]) k.rbox(0.026, 0.033, 0.155, 0.012, paint, s * body.sideX(z, 0.86), 0.85, z);
      k.rbox(0.059, 0.063, 1.9, 0.012, gt ? dark : bright, s * (w / 2 - 0.092), 0.17, 0.1);
      k.rbox(0.345, 0.117, 0.047, 0.02, dark, s * 0.612, 0.619, f - 0.022).rotation.z = s * 0.112;
      k.rbox(0.294, 0.026, 0.024, 0.01, VM.lamp(), s * 0.612, 0.697, f + 0.002).rotation.z = s * 0.112;
      if (gt) {
        for (let i = 0; i < 3; i++) {
          k.box(0.024, 0.059, 0.013, VM.lamp(), s * (0.542 + i * 0.047), 0.63, f + 0.014).rotation.z = -s * 0.34;
          k.rbox(0.066, 0.179, 0.032, 0.014, VM.tail(), s * (0.476 + 0.101 * i), 0.74, b - 0.006).rotation.z = -s * 0.148;
        }
        k.rbox(0.152, 0.024, 0.328, 0.012, dark, s * 0.414, 0.944, 1.56).rotation.x = 0.077;
        for (const x of [0.528, 0.638]) {
          k.rod([s * x, 0.307, b + 0.074], [s * x, 0.307, b - 0.013], 0.049, bright, 0.049, 20);
          k.rod([s * x, 0.307, b - 0.013], [s * x, 0.307, b - 0.018], 0.041, dark, 0.041, 20);
        }
      } else {
        for (const y of [0.752, 0.869]) k.rbox(0.424, 0.043, 0.03, 0.009, VM.tail(), s * 0.55, y, b + 0.004).rotation.z = s * 0.053;
        k.box(0.043, 0.133, 0.026, VM.tail(), s * 0.746, 0.779, b);
        k.rbox(0.221, 0.014, 0.02, 0.005, VM.lamp(), s * 0.591, 0.634, f + 0.01);
      }
      k.box(0.092, 0.032, 0.02, VM.reverseUnit(), s * 0.374, gt ? 0.334 : 0.803, b - 0.006);
    }
    const number = gt ? '22-500-22' : '21-190-21';
    plate(k, number, 0.411, f + 0.013, 'front');
    plate(k, number, 0.563, b - 0.011, 'rear');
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
      rider: { x: 0.39, y: seatY, z: hipZ, pose: 'sit', hands: { x: 0.15, y: seatY + 0.42, z: hipZ + 0.5 } },
    },
    build: ({ colors }) => {
      const root = new THREE.Group();
      root.name = id;
      const body = staticPart(id + '|' + colors.body + '|' + colors.seats, () => shell(colors));
      root.add(body);
      const wheels: WheelPart[] = [];
      for (const z of [zf, zr])
        for (const s of [-1, 1] as const)
          wheels.push(mountWheel(root, roadWheel(wheel, s, gt ? VM.wheelAlloy() : VM.alloy()), wheel.r, (s * track) / 2, z, z === zf));
      root.userData.wheels = wheels;
      const lamps = vehicleLamps();
      driveLamps(root, ownLamps(body, lamps) ?? body.children[0], lamps, wheels[2].spin, wheel.r);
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
