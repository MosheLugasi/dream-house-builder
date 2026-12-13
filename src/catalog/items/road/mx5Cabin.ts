/**
 * The MX-5's cockpit: low sport seats with integrated head restraints, the driver-focused dashboard with three
 * round instruments under one hood (big tachometer in the middle), the free-standing centre screen, round vents,
 * three climate knobs, the tall centre tunnel with knee pads and the short-throw gear lever, the handbrake on the
 * passenger side, three pedals, door cards under the painted door tops, the bulkhead behind the seats, and the
 * small three-spoke steering wheel. Also the cockpit rig (the `RoadRig` contract of `_roadDetails.ts`).
 *
 * Driver on the left (+X). Frame and skin: `mx5Body.ts`.
 */
import * as THREE from 'three';
import { Kit, M } from '../../kit';
import { VM, memo, staticPart } from '../_vehicleParts';
import { registerRoadRig, type RoadRig } from '../_roadDetails';
import type { MotorDriver } from '../../../render3d/drive/MotorDriver';
import { DOOR, HALF_W, L, openingAt, topY } from './mx5Body';
import { finish, screenPoint, type XY } from './mx5Coach';
import type { SoftTop } from './mx5Top';

type Mat = THREE.Material;
type Sim = MotorDriver['sim'];
const mix = THREE.MathUtils.lerp;

/** Driver's seat (hip on the seat surface), steering wheel pivot and the eye; mirrored for the passenger. */
export const CAB = {
  x: 0.335,
  hipZ: -0.4,
  seatY: 0.29,
  floor: 0.17,
  bulkhead: -0.7,
  wheel: new THREE.Vector3(0.335, 0.635, 0.045),
  wheelR: 0.183,
  tilt: 0.42,
  /** binnacle: dial face plane z, dial centre height */
  dialZ: 0.262,
  dialY: 0.712,
};

/* ------------------------------------------------------------------ materials */

export function cabinFinish(seats: string) {
  const soft = memo('mx5:soft', () => new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.78 }));
  soft.name = 'mx5|soft';
  const grain = memo('mx5:grain', () => {
    const m = M.leather('#1d1e21').clone();
    m.roughness = 0.62;
    return m;
  });
  grain.name = 'mx5|grain';
  const carpet = memo('mx5:carpet', () => new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.97 }));
  carpet.name = 'mx5|carpet';
  const deco = memo('mx5:deco', () => new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.38, metalness: 0.55 }));
  deco.name = 'mx5|deco';
  const silver = memo('mx5:silver', () => new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.25, metalness: 0.9 }));
  silver.name = 'mx5|silver';
  const piano = memo(
    'mx5:piano',
    () => new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.12, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04 }),
  );
  piano.name = 'mx5|piano';
  const thread = memo('mx5:thread', () => new THREE.MeshStandardMaterial({ color: 0x8d8f94, roughness: 0.6 }));
  thread.name = 'mx5|thread';
  // the seats take the "seats" colour slot (leather); the studio GLB maps it to its "upholstery" slot
  const hide = memo('mx5:hide|' + seats, () => {
    const m = M.leather(seats).clone();
    m.roughness = 0.5;
    m.userData = { ...m.userData, roadFinish: 'upholstery' };
    return m;
  });
  hide.name = 'mx5|hide';
  const insert = memo('mx5:insert|' + seats, () => {
    const m = M.leather(seats).clone();
    m.color.multiplyScalar(0.82);
    m.roughness = 0.66;
    return m;
  });
  insert.name = 'mx5|insert';
  const inside = memo('mx5:inside', () => new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.85, side: THREE.BackSide }));
  inside.name = 'mx5|inside';
  return { soft, grain, carpet, deco, silver, piano, thread, hide, insert, inside };
}

/* ------------------------------------------------------------------ helpers */

/**
 * A surface lofted across x: `profile` is a side-view polyline (z, y), `shift(x)` moves it along z per column.
 * Repeat a profile point to get a crease. Normals face the side the profile turns away from (checked by `up`).
 */
function loftX(profile: XY[], x0: number, x1: number, nx: number, shift: (x: number) => number, up = true): THREE.BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  const nr = profile.length;
  for (let i = 0; i <= nx; i++) {
    const x = mix(x0, x1, i / nx);
    const dz = shift(x);
    for (const [z, y] of profile) pos.push(x, y, z + dz);
  }
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nr - 1; j++) {
      const a = i * nr + j,
        b = a + nr;
      if (up) idx.push(a, b + 1, a + 1, a, b, b + 1);
      else idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** a flat cap of a side-view outline at x (facing ±x) */
function capX(profile: XY[], x: number, dz: number, s: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z + dz, y)));
  const g = new THREE.ShapeGeometry(shape);
  // shape (u, v) = (z, y) in the plane x; ShapeGeometry faces +Z → rotate so it faces ±X
  g.rotateY(-Math.PI / 2);
  g.translate(x, 0, 0);
  if (s > 0) {
    const ix = g.index!.array as Uint16Array;
    for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
    g.computeVertexNormals();
  }
  return g;
}

/** a round vent: housing, a bright bezel and horizontal vanes */
function vent(k: Kit, x: number, y: number, z: number, r: number, f: ReturnType<typeof cabinFinish>, bezel: Mat, tiltX = 0) {
  const g = new Kit();
  g.geo(new THREE.CylinderGeometry(r, r * 0.92, 0.05, 28, 1, true).rotateX(Math.PI / 2), f.piano, 0, 0, 0.02);
  g.geo(new THREE.CircleGeometry(r * 0.93, 28).rotateY(Math.PI), VM.cabin('#050506'), 0, 0, 0.035);
  g.geo(new THREE.TorusGeometry(r, 0.0065, 8, 32), bezel, 0, 0, -0.004);
  for (let i = -2; i <= 2; i++) {
    const h = r * 0.82 * Math.sqrt(1 - (i / 2.6) ** 2);
    g.box(h * 2, 0.004, 0.022, f.soft, 0, (i * r) / 3 - 0.002, 0.008).rotation.x = 0.25;
  }
  g.rod([0, -r * 0.8, -0.002], [0, r * 0.8, -0.002], 0.004, bezel, 0.004, 6);
  g.g.position.set(x, y, z);
  g.g.rotation.x = tiltX;
  k.g.add(g.g);
}

/* ------------------------------------------------------------------ seats */

/** a low sport seat: deep bolsters, a stitched insert, head restraint integrated into the backrest */
function sportSeat(k: Kit, x: number, f: ReturnType<typeof cabinFinish>, studio: boolean) {
  const { hipZ: z, seatY: y, floor } = CAB;
  const seg = studio ? 4 : 2;
  const base = VM.cabin('#1b1c1f');
  // runners and frame
  for (const s of [-1, 1]) k.box(0.03, 0.025, 0.5, base, x + s * 0.17, floor, z + 0.06);
  k.rbox(0.4, y - 0.1 - floor, 0.42, 0.02, base, x, floor + 0.02, z + 0.07);
  // cushion: insert between two thigh bolsters, the front edge rolled
  k.rbox(0.3, 0.075, 0.44, 0.03, f.insert, x, y - 0.075, z + 0.1, seg);
  for (const s of [-1, 1]) {
    const b = k.rbox(0.085, 0.115, 0.46, 0.04, f.hide, x + s * 0.188, y - 0.09, z + 0.09, seg);
    b.rotation.z = -s * 0.12;
  }
  k.rbox(0.47, 0.08, 0.08, 0.035, f.hide, x, y - 0.1, z + 0.31, seg);
  // backrest: a group reclined about the hip
  const back = new Kit();
  back.rbox(0.3, 0.5, 0.075, 0.03, f.insert, 0, 0.05, -0.04, seg);
  for (const s of [-1, 1]) {
    const b = back.rbox(0.09, 0.5, 0.14, 0.045, f.hide, s * 0.195, 0.03, -0.055, seg);
    b.rotation.y = s * 0.28;
    // the shoulder wings narrow to the head restraint
    const w = back.rbox(0.08, 0.13, 0.11, 0.04, f.hide, s * 0.165, 0.5, -0.07, seg);
    w.rotation.z = s * 0.35;
  }
  // shell of the back and the integrated head restraint with its slot and the (headrest) speaker grilles
  back.rbox(0.44, 0.56, 0.05, 0.025, base, 0, 0.02, -0.12, seg);
  back.rbox(0.25, 0.2, 0.1, 0.045, f.hide, 0, 0.52, -0.08, seg);
  back.rbox(0.13, 0.03, 0.105, 0.012, VM.cabin('#050506'), 0, 0.53, -0.08);
  for (const s of [-1, 1]) back.geo(new THREE.CircleGeometry(0.026, 20), f.deco, s * 0.085, 0.64, -0.0285);
  // stitching along the insert
  for (const s of [-1, 1]) {
    back.rod([s * 0.152, 0.07, 0.0], [s * 0.152, 0.53, 0.0], 0.0018, f.thread, 0.0018, 4);
    k.rod([x + s * 0.152, y + 0.0015, z - 0.11], [x + s * 0.152, y + 0.0015, z + 0.31], 0.0018, f.thread, 0.0018, 4);
  }
  for (const yy of [0.2, 0.36]) back.rod([-0.15, yy, 0.0], [0.15, yy, 0.0], 0.0016, f.thread, 0.0016, 4);
  // reclined about the hip (the face looks towards +Z)
  back.g.position.set(x, y - 0.02, z - 0.03);
  back.g.rotation.x = -0.3;
  k.g.add(back.g);
  // recliner cover
  for (const s of [-1, 1]) k.rbox(0.025, 0.07, 0.09, 0.012, base, x + s * 0.235, y - 0.08, z - 0.06);
}

/* ------------------------------------------------------------------ dashboard */

/** the dashboard profile (z, y) at the centre line, from the windscreen base round the top and down the fascia */
const DASH: XY[] = [
  [0.5, 0.79],
  [0.4, 0.802],
  [0.3, 0.81],
  [0.255, 0.803],
  [0.232, 0.783],
  [0.232, 0.783],
  [0.236, 0.72],
  [0.262, 0.6],
  [0.262, 0.6],
  [0.32, 0.47],
  [0.42, 0.41],
  [0.6, 0.4],
];
const dashShift = (x: number) => -0.1 * (x / 0.7) ** 2;
/** the driver's half of the fascia steps forward round the instrument binnacle */
const pocketShift = (x: number) => dashShift(x) + 0.058 * 0.5 * (1 + Math.cos(Math.PI * Math.min(1, Math.abs(x - CAB.x) / 0.23)));

function dashboard(k: Kit, f: ReturnType<typeof cabinFinish>, paint: Mat, studio: boolean) {
  const nx = studio ? 80 : 44;
  const X = 0.715;
  k.geo(loftX(DASH, -X, X, nx, pocketShift), f.grain);
  for (const s of [-1, 1]) k.geo(capX(DASH, s * X, dashShift(X), s), f.soft);
  // a decoration strip across the passenger side and round the centre stack
  k.geo(
    loftX(
      [
        [0.235, 0.745],
        [0.237, 0.705],
        [0.249, 0.66],
      ],
      -0.68,
      -0.13,
      16,
      (x) => dashShift(x) - 0.006,
    ),
    f.deco,
  );
  // the driver's binnacle hood over the three dials and its dark back face
  const { x: dx, dialZ, dialY } = CAB;
  const hood = new THREE.CylinderGeometry(1, 1, 1, studio ? 40 : 22, 1, true, Math.PI - 1.25, 2.5);
  hood.rotateX(Math.PI / 2).scale(0.19, 0.098, 0.1);
  k.geo(hood, f.grain, dx, dialY - 0.01, dialZ - 0.045);
  k.geo(hood.clone().scale(0.985, 0.985, 1), f.inside, dx, dialY - 0.01, dialZ - 0.045);
  k.geo(new THREE.TorusGeometry(1, 0.06, 6, studio ? 40 : 22, 2.5).rotateZ(Math.PI / 2 - 1.25).scale(0.19, 0.098, 0.1), f.grain, dx, dialY - 0.01, dialZ - 0.095);
  k.rbox(0.36, 0.13, 0.02, 0.01, VM.cabin('#050607'), dx, dialY - 0.075, dialZ + 0.012);
  // dial cups with bright bezels (the faces are the rig's panel, drawn live)
  for (const [ox, oy, r] of DIALS) {
    const x = dx - ox;
    k.geo(new THREE.CylinderGeometry(r + 0.004, r + 0.002, 0.03, 36, 1, true).rotateX(Math.PI / 2), VM.cabin('#0b0c0e'), x, dialY + oy, dialZ - 0.012);
    k.geo(new THREE.TorusGeometry(r + 0.004, 0.0028, 6, 40), f.silver, x, dialY + oy, dialZ - 0.027);
  }
  // steering column shroud with the two stalks
  const { wheel, tilt } = CAB;
  const axis = new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const c0 = wheel.clone().addScaledVector(axis, 0.07),
    c1 = wheel.clone().addScaledVector(axis, 0.22);
  k.rod(c0.toArray(), c1.toArray(), 0.05, f.soft, 0.06, 16);
  for (const s of [-1, 1]) {
    const a = c0.clone().addScaledVector(axis, 0.02).add(new THREE.Vector3(s * 0.05, 0.01, 0));
    k.rod(a.toArray(), [a.x + s * 0.13, a.y + 0.012, a.z - 0.02], 0.006, f.soft, 0.008, 8);
  }
  // free-standing centre screen with its stalk, the commander-style buttons under it
  const sc = SCREEN_AT;
  const screen = new Kit();
  screen.rbox(SCREEN_SIZE[0] + 0.016, SCREEN_SIZE[1] + 0.016, 0.022, 0.008, f.piano, 0, -SCREEN_SIZE[1] / 2 - 0.008, 0.012, studio ? 4 : 2);
  screen.box(0.06, 0.05, 0.03, f.soft, 0, -SCREEN_SIZE[1] / 2 - 0.045, 0.03);
  screen.g.position.copy(sc);
  screen.g.rotation.x = SCREEN_TILT;
  k.g.add(screen.g);
  // centre stack: two round vents, the hazard switch between them, three climate knobs below
  for (const s of [-1, 1]) vent(k, s * 0.085, 0.705, 0.239 + dashShift(0.085), 0.034, f, f.silver, -0.2);
  k.rbox(0.03, 0.022, 0.012, 0.004, VM.cabin('#5a1010'), 0, 0.695, 0.24);
  for (const s of [-1, 0, 1]) {
    const x = s * 0.075,
      y = 0.585,
      z = 0.268 + dashShift(x);
    k.geo(new THREE.CylinderGeometry(0.024, 0.026, 0.026, 28).rotateX(Math.PI / 2 - 0.42), f.silver, x, y, z - 0.008);
    k.geo(new THREE.CylinderGeometry(0.02, 0.02, 0.006, 24).rotateX(Math.PI / 2 - 0.42), f.soft, x, y + 0.004, z - 0.022);
  }
  // outer vents in body-colour rings at both ends of the dash
  for (const s of [-1, 1]) {
    const x = s * 0.6;
    vent(k, x, 0.73, 0.236 + dashShift(x), 0.036, f, paint, -0.05);
  }
  // glovebox seam on the passenger side and the passenger knee roll
  k.rbox(0.38, 0.012, 0.012, 0.005, VM.cabin('#0b0b0c'), -0.39, 0.6, 0.262 + dashShift(0.39));
  // footwell firewall and the lower dash closing panels
  k.box(1.36, 0.42, 0.02, f.carpet, 0, CAB.floor, 0.74);
}

/** the three instrument dials: (offset from the wheel axis towards the car's centre, height, radius) */
const DIALS: Array<[number, number, number]> = [
  [0.104, -0.006, 0.041],
  [0, 0, 0.052],
  [-0.104, -0.006, 0.041],
];
const PANEL = { w: 0.3, h: 0.1125 };
const SCREEN_SIZE: [number, number] = [0.178, 0.099];
const SCREEN_AT = new THREE.Vector3(0, 0.868, 0.275);
const SCREEN_TILT = 0.22;

/* ------------------------------------------------------------------ tunnel, console, pedals, floor, sides */

function tunnel(k: Kit, f: ReturnType<typeof cabinFinish>, studio: boolean) {
  const { floor } = CAB;
  const seg = studio ? 4 : 2;
  // the tunnel body (carpet) and its padded top, rising into the centre stack
  k.rbox(0.25, 0.3, 1.0, 0.05, f.carpet, 0, floor, -0.25, seg);
  k.rbox(0.24, 0.05, 0.86, 0.03, f.soft, 0, floor + 0.29, -0.28, seg);
  k.rbox(0.26, 0.24, 0.12, 0.04, f.soft, 0, floor + 0.21, 0.28, seg).rotation.x = -0.35;
  // knee pads on both flanks
  for (const s of [-1, 1]) {
    const p = k.rbox(0.03, 0.12, 0.3, 0.014, f.grain, s * 0.13, floor + 0.17, 0.08, seg);
    p.rotation.z = s * 0.06;
  }
  // gear lever: a leather boot in a bright ring, the short lever and the round knob
  const g = new THREE.Vector3(0, floor + 0.34, 0.06);
  k.geo(new THREE.TorusGeometry(0.052, 0.006, 8, 32).rotateX(Math.PI / 2), f.silver, g.x, g.y, g.z);
  k.lathe(
    [
      [0.05, 0],
      [0.044, 0.02],
      [0.03, 0.05],
      [0.018, 0.085],
      [0.012, 0.1],
    ],
    f.grain,
    g.x,
    g.y,
    g.z,
    studio ? 28 : 16,
  );
  k.rod([g.x, g.y + 0.09, g.z], [g.x, g.y + 0.16, g.z - 0.012], 0.008, f.silver, 0.008, 10);
  k.geo(new THREE.SphereGeometry(0.03, studio ? 28 : 18, studio ? 18 : 12), f.grain, g.x, g.y + 0.185, g.z - 0.014);
  k.geo(new THREE.CircleGeometry(0.016, 18).rotateX(-Math.PI / 2), f.silver, g.x, g.y + 0.2145, g.z - 0.014);
  // rotary commander behind the lever, a piano panel round it, the arm-rest lid and cup holders behind the seats
  k.rbox(0.16, 0.012, 0.2, 0.01, f.piano, 0, floor + 0.338, -0.16);
  k.geo(new THREE.CylinderGeometry(0.03, 0.032, 0.03, 32), f.silver, 0, floor + 0.35, -0.13);
  k.geo(new THREE.CylinderGeometry(0.024, 0.024, 0.005, 24), f.piano, 0, floor + 0.366, -0.13);
  k.rbox(0.22, 0.05, 0.22, 0.03, f.grain, 0, floor + 0.33, -0.55, seg);
  // the handbrake lever on the passenger side of the tunnel
  const h0 = new THREE.Vector3(-0.09, floor + 0.33, -0.12);
  k.rod(h0.toArray(), [h0.x, h0.y + 0.07, h0.z - 0.27], 0.017, f.grain, 0.02, 12);
  k.rbox(0.03, 0.02, 0.06, 0.008, f.silver, h0.x, h0.y + 0.07, h0.z - 0.28);
  k.rbox(0.05, 0.02, 0.3, 0.01, f.soft, h0.x, h0.y - 0.012, h0.z - 0.13);
}

function floorAndPedals(k: Kit, f: ReturnType<typeof cabinFinish>) {
  const { floor, bulkhead, x } = CAB;
  k.box(1.4, 0.02, 1.48, f.carpet, 0, floor - 0.02, 0.02);
  // driver's mat and the footrest
  k.box(0.38, 0.006, 0.42, VM.cabin('#0e0f10'), x, floor, 0.4);
  k.rbox(0.07, 0.04, 0.22, 0.01, f.carpet, x + 0.2, floor, 0.56).rotation.x = -0.5;
  // clutch, brake and organ-hinged accelerator
  for (const [px, w, low] of [
    [x + 0.115, 0.06, 0.09],
    [x + 0.0, 0.075, 0.09],
    [x - 0.105, 0.045, 0.02],
  ] as const) {
    k.rod([px, floor + low + 0.08, 0.6], [px, floor + low + 0.2, 0.7], 0.008, VM.cabin('#2a2b2e'), 0.008, 6);
    const pad = k.rbox(w, low > 0.05 ? 0.06 : 0.16, 0.012, 0.006, f.silver, px, floor + low, 0.62 - (low > 0.05 ? 0 : 0.02));
    pad.rotation.x = low > 0.05 ? -0.35 : -0.9;
  }
  // bulkhead behind the seats (carpet), with the storage lockers between the seats
  k.box(1.38, 0.62, 0.03, f.carpet, 0, floor, bulkhead - 0.015);
  k.rbox(0.42, 0.32, 0.04, 0.02, f.grain, 0, floor + 0.38, bulkhead + 0.005);
  for (const s of [-1, 1]) k.rbox(0.18, 0.12, 0.012, 0.01, f.piano, s * 0.105, floor + 0.47, bulkhead + 0.012);
}

/**
 * The inner skin of a cockpit side between z0 and z1 (static side or door card), under the painted lip:
 * a padded panel with the arm-rest, inner handle, speaker grille and map pocket on the doors.
 */
export function sidePanel(k: Kit, s: number, z0: number, z1: number, f: ReturnType<typeof cabinFinish>, door: boolean, studio: boolean) {
  const nz = studio ? 28 : 14,
    ny = studio ? 14 : 8;
  const pos: number[] = [],
    idx: number[] = [];
  const yLow = CAB.floor + 0.01;
  const wallX = (z: number) => Math.min(openingAt(z) > 0.3 ? openingAt(z) : HALF_W - 0.12, 0.745) - 0.03;
  for (let i = 0; i <= nz; i++) {
    const z = mix(z0, z1, i / nz);
    const yTop = topY(Math.max(0.3, openingAt(z) > 0.3 ? openingAt(z) : 0.72), z) - 0.08;
    for (let j = 0; j <= ny; j++) {
      const t = j / ny;
      const y = mix(yLow, yTop, t);
      // arm-rest bulge on the doors and a gentle outward lean near the top
      let inset = 0.012 * Math.sin(Math.PI * t);
      if (door) {
        const along = THREE.MathUtils.smoothstep(z, DOOR[0] + 0.05, DOOR[0] + 0.2) * (1 - THREE.MathUtils.smoothstep(z, DOOR[1] - 0.3, DOOR[1] - 0.12));
        inset += 0.032 * along * Math.exp(-(((y - 0.5) / 0.045) ** 2));
      }
      pos.push(s * (wallX(z) - inset), y, z);
      if (i && j) {
        const a = i * (ny + 1) + j,
          b = a - (ny + 1);
        if (s > 0) idx.push(b - 1, a - 1, a, b - 1, a, b);
        else idx.push(b - 1, a, a - 1, b - 1, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  k.geo(g, door ? f.grain : f.soft);
  if (!door) return;
  const x = (z: number) => s * (wallX(z) - 0.004);
  // inner handle (bright) in its pocket near the front, speaker grille low in front, the arm-rest top
  const hz = DOOR[1] - 0.2;
  k.rbox(0.012, 0.03, 0.1, 0.008, f.piano, x(hz) - s * 0.004, 0.64, hz);
  k.rbox(0.012, 0.012, 0.075, 0.005, f.silver, x(hz) - s * 0.01, 0.648, hz);
  const sp = k.geo(new THREE.CircleGeometry(0.062, 28).rotateY((s * Math.PI) / 2), VM.cabin('#0c0d0f'), x(0.3) - s * 0.002, 0.31, 0.3);
  sp.name = 'speaker';
  k.geo(new THREE.TorusGeometry(0.064, 0.004, 6, 28).rotateY(Math.PI / 2), f.silver, x(0.3) - s * 0.004, 0.31, 0.3);
  k.rbox(0.05, 0.016, 0.42, 0.008, f.soft, x(-0.12) - s * 0.03, 0.535, -0.12);
  k.rbox(0.03, 0.014, 0.06, 0.006, f.piano, x(-0.12) - s * 0.035, 0.552, 0.02);
  // map pocket lip
  k.rbox(0.025, 0.02, 0.5, 0.008, f.soft, x(0.0) - s * 0.012, 0.36, -0.02);
}

/** Everything in the cockpit that stays put (the driver's door card is on the door, see `sidePanel`). */
export function cabin(k: Kit, seats: string, paint: Mat, studio = false) {
  const f = cabinFinish(seats);
  for (const s of [-1, 1]) sportSeat(k, s * CAB.x, f, studio);
  dashboard(k, f, paint, studio);
  tunnel(k, f, studio);
  floorAndPedals(k, f);
  // passenger door card, the quarter trims behind the doors and the kick panels under the dash
  sidePanel(k, -1, DOOR[0], DOOR[1], f, true, studio);
  for (const s of [-1, 1]) {
    sidePanel(k, s, CAB.bulkhead, DOOR[0], f, false, studio);
    sidePanel(k, s, DOOR[1], 0.74, f, false, studio);
  }
  // rear-view mirror on the windscreen
  const fin = finish();
  const cm = CENTRE_MIRROR;
  // (the ND's is a small frameless one, about 15 × 4.5 cm, close under the header)
  k.rbox(0.152, 0.045, 0.022, 0.011, fin.satin, cm.x, cm.y - 0.0225, cm.z + 0.013, studio ? 4 : 2);
  k.rod([cm.x, cm.y + 0.012, cm.z + 0.018], screenPoint(0.03, 0.93).add(new THREE.Vector3(0, 0, -0.01)).toArray(), 0.006, fin.satin, 0.011, 8);
  // sun visors folded against the windscreen header
  for (const s of [-1, 1]) {
    const p = screenPoint(s * 0.45, 0.97);
    const v = k.rbox(0.36, 0.012, 0.13, 0.006, fin.satin, p.x, p.y - 0.035, p.z - 0.075);
    v.rotation.x = -0.55;
  }
}

/* ------------------------------------------------------------------ steering wheel */

/** the small three-spoke wheel, authored in its own frame (rim in the xy plane, the driver towards −z) */
/** the airbag cover: a soft rounded trapezoid, wider at the top, its face towards the driver (−z) */
function hubCover(studio: boolean): THREE.BufferGeometry {
  const corners: XY[] = [
    [-0.077, 0.036],
    [0.077, 0.036],
    [0.059, -0.072],
    [-0.059, -0.072],
  ];
  const r = 0.03;
  const shape = new THREE.Shape();
  corners.forEach((c, i) => {
    const a = corners[(i + 3) % 4],
      b = corners[(i + 1) % 4];
    const towards = (p: XY, t: number): XY => {
      const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
      return [c[0] + ((p[0] - c[0]) * t) / d, c[1] + ((p[1] - c[1]) * t) / d];
    };
    const p0 = towards(a, r),
      p1 = towards(b, r);
    if (!i) shape.moveTo(...p0);
    else shape.lineTo(...p0);
    shape.quadraticCurveTo(c[0], c[1], ...p1);
  });
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.009,
    bevelSegments: studio ? 5 : 2,
    curveSegments: studio ? 8 : 3,
  });
  g.translate(0, 0, -0.068 + 0.014);
  return g;
}

export function steeringWheel(k: Kit, studio = false) {
  const f = cabinFinish('#1d1d1f');
  const r = CAB.wheelR;
  k.geo(new THREE.TorusGeometry(r, 0.0165, studio ? 16 : 10, studio ? 96 : 48), f.grain);
  // thumb grips: slightly fatter at 9 and 3
  for (const s of [-1, 1]) {
    const g = new THREE.TorusGeometry(r, 0.019, studio ? 14 : 8, 12, 0.5).rotateZ(-0.25 + (s < 0 ? Math.PI : 0));
    k.geo(g, f.grain);
  }
  // airbag hub (a plain blank oval badge), two side spokes drooping slightly with flush switch panels, a bright
  // lower spoke; the spokes are flat and wide like the ND's
  const seg = studio ? 4 : 2;
  k.geo(hubCover(studio), f.soft);
  k.geo(new THREE.CircleGeometry(1, 28).scale(0.022, 0.012, 1).rotateY(Math.PI), f.deco, 0, -0.012, -0.07);
  for (const s of [-1, 1]) {
    const sp = new Kit();
    sp.rbox(0.105, 0.05, 0.022, 0.012, f.soft, 0, -0.025, 0, seg);
    sp.rbox(0.07, 0.03, 0.004, 0.006, f.piano, -s * 0.008, -0.016, -0.0125);
    for (const [bx, by] of [
      [-0.02, -0.001],
      [0.004, -0.001],
      [-0.008, -0.019],
    ])
      sp.geo(new THREE.CircleGeometry(0.006, 12).rotateY(Math.PI), f.deco, -s * 0.008 + bx * s, by, -0.0151);
    sp.rbox(0.09, 0.004, 0.004, 0.002, f.silver, 0, -0.027, -0.0115);
    sp.g.position.set(s * 0.122, -0.02, -0.024);
    sp.g.rotation.z = s * -0.16;
    k.g.add(sp.g);
  }
  k.rbox(0.05, 0.085, 0.02, 0.01, f.soft, 0, -0.182, -0.022, seg);
  k.rbox(0.03, 0.07, 0.004, 0.006, f.silver, 0, -0.175, -0.033);
}

/* ------------------------------------------------------------------ instruments */

function face(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const g = ctx.createRadialGradient(cx, cy - r * 0.2, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#15181d');
  g.addColorStop(1, '#050607');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}
function label(ctx: CanvasRenderingContext2D, str: string, x: number, y: number, size: number, color = '#f2f4f6', weight = 'bold') {
  ctx.fillStyle = color;
  ctx.font = weight + ' ' + size + 'px system-ui';
  ctx.fillText(str, x, y);
}
function scale(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  limit: number,
  major: number,
  minor: number,
  red: number,
  text: (n: number) => string,
  size: number,
  from = 0.75,
  span = 1.5,
) {
  const angle = (n: number) => Math.PI * (from + (span * n) / limit);
  ctx.lineCap = 'butt';
  for (let n = 0; n <= limit + 1e-6; n += minor) {
    const a = angle(n),
      c = Math.cos(a),
      s = Math.sin(a);
    const big = Math.abs(n / major - Math.round(n / major)) < 1e-6;
    ctx.strokeStyle = n >= red ? '#ff3b30' : '#eef1f4';
    ctx.lineWidth = big ? 4 : 1.6;
    const r0 = big ? r * 0.8 : r * 0.87;
    ctx.beginPath();
    ctx.moveTo(cx + c * r * 0.95, cy + s * r * 0.95);
    ctx.lineTo(cx + c * r0, cy + s * r0);
    ctx.stroke();
    if (big) label(ctx, text(n), cx + c * r * 0.64, cy + s * r * 0.64, size, n >= red ? '#ff3b30' : '#eef1f4');
  }
  if (red < limit) {
    ctx.strokeStyle = '#d11f1f';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.965, angle(red), angle(limit));
    ctx.stroke();
  }
  return angle;
}
function needle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, a: number) {
  ctx.strokeStyle = '#ff2a1a';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(a) * r * 0.16, cy - Math.sin(a) * r * 0.16);
  ctx.lineTo(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86);
  ctx.stroke();
  ctx.fillStyle = '#1b1d21';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.11, 0, Math.PI * 2);
  ctx.fill();
}

/** canvas pixel of a point on the panel (panel-local x across from the driver's left, y up) */
const px = (x: number, y: number): [number, number] => [((x + PANEL.w / 2) / PANEL.w) * 640, (1 - (y + PANEL.h / 2) / PANEL.h) * 240];

/** Live instruments: TFT (left), big tachometer with digital speed and gear (centre), speedometer (right); centre screen. */
export function drawCluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim, blink: number[]) {
  const { rpm, gear } = sim;
  ctx.fillStyle = '#020203';
  ctx.fillRect(0, 0, 1072, 240);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // panel-local x runs from the driver's left to right: DIALS[0] (towards the car's centre) is on the right
  const rx = DIALS[0][0],
    lx = DIALS[2][0];
  // centre: tachometer 0–9 (× 1000), red from 7.5
  {
    const [cx, cy] = px(0, 0),
      r = (DIALS[1][2] / PANEL.w) * 640;
    face(ctx, cx, cy, r);
    const angle = scale(ctx, cx, cy, r, 9, 1, 0.25, 7.5, (n) => String(n), 22, 0.72, 1.42);
    label(ctx, String(Math.round(speed)), cx, cy + r * 0.38, 34);
    label(ctx, 'km/h', cx, cy + r * 0.6, 13, '#9aa3ad', 'normal');
    label(ctx, gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear), cx + r * 0.42, cy - r * 0.08, 22, '#ffd34d');
    label(ctx, '×1000', cx, cy - r * 0.3, 11, '#9aa3ad', 'normal');
    needle(ctx, cx, cy, r, angle(Math.min(9.3, rpm / 1000)));
    if (rpm > 7100) {
      ctx.fillStyle = '#ffb000';
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.55, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // right: speedometer 0–260
  {
    const [cx, cy] = px(rx, DIALS[2][1]),
      r = (DIALS[2][2] / PANEL.w) * 640;
    face(ctx, cx, cy, r);
    const angle = scale(ctx, cx, cy, r, 260, 40, 10, 999, (n) => String(n), 15, 0.72, 1.42);
    label(ctx, 'km/h', cx, cy + r * 0.45, 11, '#9aa3ad', 'normal');
    needle(ctx, cx, cy, r, angle(Math.min(270, speed)));
  }
  // left: the multi-information display (fuel, coolant, g-meter)
  {
    const [cx, cy] = px(lx, DIALS[0][1]),
      r = (DIALS[0][2] / PANEL.w) * 640;
    face(ctx, cx, cy, r);
    ctx.strokeStyle = '#2d3a46';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i < 6 ? '#e8eef3' : '#2c3640';
      ctx.fillRect(cx - r * 0.55 + i * r * 0.14, cy - r * 0.45, r * 0.1, r * 0.16);
    }
    label(ctx, 'FUEL', cx, cy - r * 0.62, 11, '#9aa3ad', 'normal');
    const g = Math.hypot(sim.aLat, sim.aLong) / 9.81;
    const dot = (r * 0.3) / Math.max(1, g);
    ctx.strokeStyle = '#3b4955';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.25, r * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#7fd4ff';
    ctx.beginPath();
    ctx.arc(cx - (sim.aLat / 9.81) * dot, cy + r * 0.25 - (sim.aLong / 9.81) * dot, 5, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, g.toFixed(2) + ' G', cx, cy + r * 0.72, 13, '#e8eef3');
  }
  // indicator arrows between the dials
  blink.forEach((v, i) => {
    if (!v) return;
    const [x, y] = px(i ? 0.06 : -0.06, 0.044);
    label(ctx, i ? '▶' : '◀', x, y, 18, '#3dff6e');
  });
  // centre screen (right part of the canvas): a calm map with the car's arrow, speed and the gear
  const x0 = 640;
  ctx.fillStyle = '#0b1a24';
  ctx.fillRect(x0, 0, 432, 240);
  ctx.strokeStyle = '#1f3a4c';
  ctx.lineWidth = 10;
  for (const [a, b, c, d] of [
    [0, 60, 432, 120],
    [120, 0, 200, 240],
    [300, 0, 260, 240],
    [0, 200, 432, 170],
  ])
    ((ctx.beginPath(), ctx.moveTo(x0 + a, b)), ctx.lineTo(x0 + c, d), ctx.stroke());
  ctx.strokeStyle = '#4aa8ff';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(x0 + 216, 240);
  ctx.lineTo(x0 + 216, 130);
  ctx.lineTo(x0 + 280, 100);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x0 + 216, 140);
  ctx.lineTo(x0 + 202, 172);
  ctx.lineTo(x0 + 216, 164);
  ctx.lineTo(x0 + 230, 172);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x0, 0, 432, 34);
  label(ctx, Math.round(speed) + ' km/h', x0 + 70, 18, 18);
  label(ctx, gear < 0 ? 'R' : 'G' + Math.max(1, gear), x0 + 380, 18, 18, '#ffd34d');
}

/* ------------------------------------------------------------------ the rig */

/**
 * Wheel, displays, live mirrors, blinkers and the door for the cockpit view and walk mode (contract of
 * `installCabin` in `_roadDetails.ts`, with this car's own instruments and footprint).
 * `mirrorAt` = the door mirror glass centres (+X side; mirrored for −X), `centreMirror` = the rear-view glass.
 */
export function installMx5Rig(
  root: THREE.Group,
  hinge: THREE.Group,
  signals: THREE.MeshStandardMaterial[],
  mirrorAt: THREE.Vector3,
  centreMirror: THREE.Vector3,
  top: SoftTop | null = null,
) {
  const wheel = staticPart('mx5-steering', () => {
    const k = new Kit();
    steeringWheel(k);
    return k.g;
  });
  wheel.rotation.order = 'XYZ';
  wheel.rotation.x = CAB.tilt;
  wheel.position.copy(CAB.wheel);
  root.add(wheel);
  // three dial faces as one mesh: uv into the cluster's 640 px of the shared 1072 × 240 canvas
  const discs = DIALS.map(([ox, oy, r]) => {
    const g = new THREE.CircleGeometry(r, 40);
    g.translate(ox, oy, 0);
    return g;
  });
  const panelGeo = mergeDiscs(discs);
  const uv = panelGeo.attributes.uv,
    p = panelGeo.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const [cx, cy] = px(p.getX(i), p.getY(i));
    uv.setXY(i, cx / 1072, 1 - cy / 240);
  }
  const panel = new THREE.Mesh(panelGeo, VM.cabin('#080d12'));
  panel.position.set(CAB.x, CAB.dialY, CAB.dialZ - 0.0105);
  panel.rotation.set(0, Math.PI, 0);
  const consoleScreen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN_SIZE[0], SCREEN_SIZE[1]), VM.cabin('#080d12'));
  const su = consoleScreen.geometry.attributes.uv;
  for (let i = 0; i < su.count; i++) su.setX(i, (640 + su.getX(i) * 432) / 1072);
  consoleScreen.position.copy(SCREEN_AT).add(new THREE.Vector3(0, 0, -0.0015).applyEuler(new THREE.Euler(SCREEN_TILT, 0, 0)));
  consoleScreen.rotation.set(-SCREEN_TILT, Math.PI, 0, 'YXZ');
  root.add(panel, consoleScreen);
  const mirrors = [-1, 0, 1].map((side) => {
    const geo = new THREE.PlaneGeometry(side ? 0.13 : 0.142, side ? 0.078 : 0.036);
    const uvm = geo.attributes.uv;
    for (let i = 0; i < uvm.count; i++)
      uvm.setXY(i, 0.5 + side * 0.316 + (0.5 - uvm.getX(i)) * (side ? 0.342 : 0.62), 0.5 + (uvm.getY(i) - 0.5) * (side ? 0.94 : 0.84));
    const m = new THREE.Mesh(geo, M.chrome());
    m.rotation.y = Math.PI;
    if (side) {
      m.position.set(side * mirrorAt.x, mirrorAt.y, mirrorAt.z - 0.0015);
      m.rotation.y = Math.PI + side * 0.08;
    } else {
      m.position.copy(centreMirror);
      m.rotation.x = -0.12;
      m.rotation.order = 'YXZ';
    }
    if (side === 1) {
      m.position.sub(hinge.position);
      hinge.add(m);
    } else root.add(m);
    return m;
  });
  const rear = root.children.filter((c) => c.name === 'caliper');
  const rig = {
    gt: false,
    hinge,
    wheel,
    panel: panel as unknown as RoadRig['panel'],
    consoleScreen,
    mirrors: mirrors as unknown as RoadRig['mirrors'],
    signals,
    eye: new THREE.Vector3(CAB.x, CAB.seatY + 0.705, CAB.hipZ - 0.07),
    open: false,
    signal: 0,
    clock: 0,
    footprint: [L, HALF_W * 2] as [number, number],
    /** U: raise / fold the soft top (stopped); null = not moving */
    topTarget: null as number | null,
    hint: top ? 'U גג' : undefined,
    cluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim) {
      drawCluster(
        ctx,
        speed,
        sim,
        signals.map((m) => m.emissiveIntensity),
      );
    },
    key(code: string, speed: number) {
      if (code === 'KeyO') {
        if (Math.abs(speed) < 0.15) this.open = !this.open;
        return true;
      }
      if (code === 'KeyU' && top) {
        // (the ND's top is worked by hand from the driver's seat, with the car standing)
        if (Math.abs(speed) < 0.5) this.topTarget = top.current() > 0.5 ? 0 : 1;
        return true;
      }
      const val = code === 'Comma' ? 1 : code === 'Period' ? 2 : code === 'Slash' ? 3 : 0;
      if (!val) return false;
      this.signal = this.signal === val ? 0 : val;
      this.clock = 0;
      return true;
    },
    update(dt: number, speed: number, steer: number) {
      if (Math.abs(speed) > 0.15) this.open = false;
      hinge.rotation.y = THREE.MathUtils.damp(hinge.rotation.y, this.open ? -1.1 : 0, 9, dt);
      if (Math.abs(hinge.rotation.y) < 0.001) hinge.rotation.y = 0;
      // ND: 15.5 : 1 overall steering ratio (about 2.6 turns lock to lock)
      wheel.rotation.z = steer * 15.5;
      rear.forEach((c, i) => c.position.copy(root.userData.wheels[i + 2].spin.position));
      this.clock = (this.clock + dt) % 0.78;
      signals.forEach((m, i) => (m.emissiveIntensity = this.signal & (1 << i) && this.clock < 0.39 ? 5 : 0));
      if (top && this.topTarget !== null) {
        const now = top.current();
        const next = now + (this.topTarget - now) * Math.min(1, dt * 3.5);
        const done = Math.abs(next - this.topTarget) < 2e-3;
        top.pose(done ? this.topTarget : next);
        if (done) this.topTarget = null;
      }
    },
    reset() {
      this.signal = 0;
      this.open = false;
      this.clock = 0;
      this.update(1, 0, 0);
      hinge.rotation.y = 0;
    },
  };
  registerRoadRig(root, rig);
  return rig;
}

function mergeDiscs(discs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [],
    nrm: number[] = [],
    idx: number[] = [];
  for (const d of discs) {
    const base = pos.length / 3;
    const p = d.attributes.position;
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i)), nrm.push(0, 0, 1);
    for (const i of d.index!.array) idx.push(base + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  return g;
}

/** the rear-view mirror glass centre (on the windscreen, under the header) */
export const CENTRE_MIRROR = screenPoint(0.03, 0.92).add(new THREE.Vector3(0, -0.042, -0.05));
