/**
 * Motorised two-wheelers and the quad bike (procedural): a Vespa-style scooter, an electric moped, a sport
 * bike, a cruiser, a dirt bike, a police touring bike and an ATV.
 *
 * Layout of every bike (vehicle space, +Z = front): the front fork, handlebar and front wheel hang in the
 * `steer` node of a `steerPivot` on the steering-head axis (the axis runs through the front axle), so they
 * turn around the real head angle. Bodywork is one baked static part per colour set; the lamp lenses are
 * per vehicle (their materials light up after dusk / when braking, see `driveLamps`). The rider sits astride
 * (`pose: 'moto'`) with `hands` on the grips and `feet` on the pegs / floorboard.
 */
import * as THREE from 'three';
import type { FurnitureDef, VehicleSpec, WheelPart } from '../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, mesh, sym, tint, type Ctx2D, type V3 } from '../kit';
import { slot } from './_parts';
import { VM, arcBandGeo, cylX, latheX, lens, memo, merge, mountWheel, plate, staticPart } from './_vehicleParts';
import { steerPivot } from './_vehicleCycles';
import { modelMoto, preloadCarModels, vehicleLamps, type MotoModel, type VehicleLamps } from './_vehicleModels';
import { hookLamps, rail, side, type ZY } from './_vehicleShapes';

type Colors = Record<string, string>;

/* ================================================================== geometry helpers */

/** Finned air-cooled cylinder (lathe around Y), base at the origin. */
function finnedGeo(r: number, h: number, fins: number): THREE.BufferGeometry {
  return memo(`moto-fins|${r}|${h}|${fins}`, () => {
    const pts: Array<[number, number]> = [[0, 0]];
    for (let i = 0; i < fins; i++) {
      const y = (i / fins) * h;
      const dy = h / fins;
      pts.push([r * 0.78, y], [r, y + dy * 0.15], [r, y + dy * 0.45], [r * 0.78, y + dy * 0.6]);
    }
    pts.push([r * 0.78, h], [r * 0.85, h + 0.02], [0, h + 0.03]);
    return new THREE.LatheGeometry(
      pts.map(([a, b]) => new THREE.Vector2(a, b)),
      16,
    );
  });
}

/* ================================================================== wheels */

interface MotoWheel {
  /** outer radius */
  r: number;
  /** tyre profile radius (half the tyre width) */
  t: number;
  style: 'cast' | 'wire' | 'disc' | 'knobby';
  /** brake disc on the left */
  disc?: boolean;
}

function motoWheelGeos(w: MotoWheel): { tire: THREE.BufferGeometry; metal: THREE.BufferGeometry; brake: THREE.BufferGeometry | null } {
  return memo(`motowheel|${w.r}|${w.t}|${w.style}|${!!w.disc}`, () => {
    const tire: THREE.BufferGeometry[] = [];
    const tor = new THREE.TorusGeometry(w.r - w.t, w.t, 10, 40);
    tor.rotateY(Math.PI / 2);
    tire.push(tor);
    if (w.style === 'knobby') {
      // two staggered rows of tread blocks
      const n = 30;
      for (let i = 0; i < n; i++) {
        for (const s of [-1, 1]) {
          const a = ((i + (s > 0 ? 0.5 : 0)) / n) * Math.PI * 2;
          const b = new THREE.BoxGeometry(w.t * 0.75, 0.026, 0.045);
          b.translate(s * w.t * 0.42, w.r - 0.008, 0);
          b.rotateX(a);
          tire.push(b);
        }
      }
    }
    const rimR = w.r - w.t * 1.7;
    const hw = Math.max(0.035, w.t * 0.75);
    const metal: THREE.BufferGeometry[] = [
      latheX(
        [
          [rimR + 0.014, hw],
          [rimR - 0.012, hw * 0.85],
          [rimR - 0.012, -hw * 0.85],
          [rimR + 0.014, -hw],
        ],
        36,
      ),
      cylX(0.05, hw * 2 + 0.05, 14),
    ];
    if (w.style === 'cast') {
      // five split spokes
      const len = rimR - 0.06;
      for (let i = 0; i < 5; i++) {
        for (const s of [-1, 1]) {
          const b = new THREE.BoxGeometry(0.022, len, 0.03);
          b.translate(0, 0.045 + len / 2, 0);
          b.rotateX((i / 5) * Math.PI * 2 + s * 0.13);
          metal.push(b);
        }
      }
    } else if (w.style === 'disc') {
      // pressed-steel scooter wheel: a shallow dish with five bolts
      metal.push(
        latheX(
          [
            [0.045, hw * 0.9],
            [rimR * 0.55, hw * 0.55],
            [rimR, hw * 0.3],
            [rimR, -hw * 0.3],
            [rimR * 0.55, -hw * 0.55],
            [0.045, -hw * 0.9],
          ],
          28,
        ),
      );
      for (let i = 0; i < 5; i++) {
        const b = cylX(0.012, hw * 1.95, 6);
        const a = (i / 5) * Math.PI * 2;
        b.translate(0, Math.cos(a) * 0.075, Math.sin(a) * 0.075);
        metal.push(b);
      }
    } else {
      // laced wire spokes
      const up = new THREE.Vector3(0, 1, 0);
      const n = 32;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const sd = i % 2 ? 1 : -1;
        const a0 = a + (i % 4 < 2 ? 0.7 : -0.7);
        const p0 = new THREE.Vector3(sd * hw * 0.7, Math.cos(a0) * 0.045, Math.sin(a0) * 0.045);
        const p1 = new THREE.Vector3(0, Math.cos(a) * (rimR - 0.01), Math.sin(a) * (rimR - 0.01));
        const dir = p1.clone().sub(p0);
        const len = dir.length();
        const sp = new THREE.CylinderGeometry(0.0028, 0.0028, len, 3, 1, true);
        sp.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
        sp.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
        metal.push(sp);
      }
    }
    let brake: THREE.BufferGeometry | null = null;
    if (w.disc) {
      const rr = Math.min(rimR - 0.02, w.r * 0.55);
      const d = cylX(rr, 0.006, 28);
      d.translate(-hw - 0.012, 0, 0);
      const carrier = cylX(rr * 0.55, 0.01, 12);
      carrier.translate(-hw - 0.01, 0, 0);
      brake = merge([d, carrier]);
    }
    return { tire: merge(tire), metal: merge(metal), brake };
  });
}

function motoWheel(w: MotoWheel, rimMat: THREE.Material): THREE.Group {
  const { tire, metal, brake } = motoWheelGeos(w);
  const spin = new THREE.Group();
  spin.add(mesh(tire, VM.tire()), mesh(metal, rimMat));
  if (brake) spin.add(mesh(brake, M.steel()));
  return spin;
}

/* ================================================================== bike assembly */

interface MotoDims {
  id: string;
  front: MotoWheel;
  rear: MotoWheel;
  /** axle z of the front / rear wheel */
  zf: number;
  zr: number;
  /** steering head angle from the vertical, rad (the axis runs through the front axle) */
  rake: number;
  /** heights of the bottom / top of the steering head */
  headY: [number, number];
  /** grips: height, z, half spacing */
  bar: { y: number; z: number; half: number };
  /** rider's hips: seat height, z */
  seat: { y: number; z: number };
  /** foot pegs / floorboard: height of the top, z, half spacing */
  pegs: { y: number; z: number; half: number };
}

/** point on the steering axis at height y */
const axis = (d: MotoDims, y: number): ZY => [d.zf - (y - d.front.r) * Math.tan(d.rake), y];

interface MotoParts {
  /** static bodywork (vehicle coordinates) */
  body(k: Kit): void;
  /** static parts turning with the handlebar (vehicle coordinates, straight ahead) */
  front(k: Kit): void;
  /** per-vehicle lamp lenses: on the body (`steer` false) or turning with the bars (`steer` true) */
  lamps(k: Kit, l: VehicleLamps, steer: boolean): void;
  rimMat: THREE.Material;
  beacon?: [string, string];
  /** photographic model that replaces the procedural parts once loaded (the rig `d` must match it) */
  model?: MotoModel;
}

function buildMoto(d: MotoDims, c: Colors, p: MotoParts): THREE.Group {
  const root = new THREE.Group();
  root.name = d.id;
  const key = `${d.id}|${Object.values(c).join(',')}`;
  const body = staticPart(`${key}|body`, () => {
    const k = new Kit();
    p.body(k);
    return k.g;
  });
  root.add(body);
  const { tilt, steer, inv } = steerPivot(axis(d, d.headY[0]), axis(d, d.headY[1]));
  const front = staticPart(`${key}|front`, () => {
    const k = new Kit();
    p.front(k);
    return k.g;
  });
  front.applyMatrix4(inv);
  steer.add(front);
  const fw = motoWheel(d.front, p.rimMat);
  fw.position.set(0, d.front.r, d.zf).applyMatrix4(inv);
  steer.add(fw);
  root.add(tilt);
  const rw = motoWheel(d.rear, p.rimMat);
  rw.position.set(0, d.rear.r, d.zr);
  root.add(rw);
  const wheels: WheelPart[] = [
    { spin: fw, radius: d.front.r, steer },
    { spin: rw, radius: d.rear.r },
  ];
  root.userData.wheels = wheels;

  const lamps = vehicleLamps(p.beacon);
  const kb = new Kit();
  p.lamps(kb, lamps, false);
  root.add(kb.g);
  const ks = new Kit();
  p.lamps(ks, lamps, true);
  ks.g.applyMatrix4(inv);
  steer.add(ks.g);
  const hook = hookLamps(root, [kb.g, ks.g], lamps, rw, d.rear.r);
  if (p.model && hook) {
    const fallback = [body, front, kb.g, ks.g, ...fw.children, ...rw.children];
    const length = d.zf - d.zr + d.front.r + d.rear.r;
    modelMoto({ root, steer, inv, front: fw, rear: rw, fallback, lamps, hook, length }, p.model, { ...c, seats: c.seat ?? c.seats ?? '#26272b' });
  }
  return root;
}

/** Two fork legs from the axle up the steering axis; `split` = where the upper tube begins (0..1). */
function fork(k: Kit, d: MotoDims, x: number, lower: THREE.Material, upper: THREE.Material, rLow: number, rUp: number, top = d.headY[1] + 0.03, split = 0.45): void {
  const a = axis(d, d.front.r);
  const b = axis(d, top);
  const m: ZY = [a[0] + (b[0] - a[0]) * split, a[1] + (b[1] - a[1]) * split];
  for (const s of [-1, 1]) {
    k.rod([s * x, a[1], a[0]], [s * x, m[1], m[0]], rLow, lower);
    k.rod([s * x, m[1] - 0.04 * Math.cos(d.rake), m[0] + 0.04 * Math.sin(d.rake)], [s * x, b[1], b[0]], rUp, upper);
    // axle clamp
    k.rbox(0.04, 0.07, 0.07, 0.015, lower, s * x, a[1] - 0.035, a[0]);
  }
  // triple clamps
  for (const y of [d.headY[0], top - 0.02]) {
    const p = axis(d, y);
    const t = k.rbox(x * 2 + 0.07, 0.035, 0.09, 0.015, upper, 0, p[1] - 0.017, p[0]);
    t.rotation.x = -d.rake;
  }
}

/** Handlebar through `pts` (x, y, z from the left grip end to the right), rubber grips at both ends. */
function handlebar(k: Kit, pts: V3[], r: number, mat: THREE.Material, grip = 0.12): void {
  k.tube(pts, r, mat, { tension: 0.3 });
  const n = pts.length;
  for (const [a, b] of [
    [pts[0], pts[1]],
    [pts[n - 1], pts[n - 2]],
  ] as const) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().multiplyScalar(grip);
    k.rod([a[0] - dir.x * 0.08, a[1] - dir.y * 0.08, a[2] - dir.z * 0.08], [a[0] + dir.x, a[1] + dir.y, a[2] + dir.z], r * 1.55, VM.rubber());
    // brake / clutch lever
    k.rod([a[0] + dir.x * 1.1, a[1] + dir.y * 1.1, a[2] + dir.z * 1.1 + 0.03], [a[0] + dir.x * 0.25, a[1] + dir.y * 0.25 - 0.005, a[2] + dir.z * 0.25 + 0.07], 0.006, M.steel());
  }
}

/** Round mirror on a stalk rising from `a` to the mirror centre `b`. */
function mirror(k: Kit, a: V3, b: V3, r = 0.045, frame: THREE.Material = VM.plastic()): void {
  k.rod(a, b, 0.007, M.steel());
  const m = k.sphere(r, frame, b[0], b[1], b[2], 1, 0.75, 0.38, 12);
  m.rotation.x = 0.1;
  k.sphere(r * 0.86, M.mirror(), b[0], b[1], b[2] - r * 0.1, 1, 0.75, 0.32, 12);
}

/** Swing arm (both sides) from the pivot to the rear axle. */
function swingArm(k: Kit, d: MotoDims, pivot: ZY, x: number, mat: THREE.Material, h = 0.06): void {
  for (const s of [-1, 1]) k.beam([s * x, pivot[1], pivot[0]], [s * x, d.rear.r, d.zr], 0.035, h, mat, 0.012);
  k.rod([-x, pivot[1], pivot[0]], [x, pivot[1], pivot[0]], 0.02, mat);
}

function footpegs(k: Kit, d: MotoDims, mat: THREE.Material = M.steel()): void {
  for (const s of [-1, 1]) {
    k.rod([s * (d.pegs.half - 0.06), d.pegs.y - 0.015, d.pegs.z], [s * (d.pegs.half + 0.06), d.pegs.y - 0.015, d.pegs.z], 0.014, VM.rubber());
    k.rod([s * (d.pegs.half - 0.07), d.pegs.y - 0.015, d.pegs.z], [s * 0.12, d.pegs.y + 0.05, d.pegs.z - 0.12], 0.012, mat);
  }
}

/** Chain (left side) from the gearbox sprocket to the rear one. */
function chain(k: Kit, d: MotoDims, from: ZY, x = -0.1): void {
  const m = M.metal('#3c3e42', 0.5, 0.9);
  k.geo(cylX(0.075, 0.012, 16), m, x, d.rear.r, d.zr);
  k.geo(cylX(0.035, 0.012, 10), m, x, from[1], from[0]);
  k.beam([x, from[1] + 0.035, from[0]], [x, d.rear.r + 0.075, d.zr], 0.012, 0.012, m);
  k.beam([x, from[1] - 0.035, from[0]], [x, d.rear.r - 0.075, d.zr], 0.012, 0.012, m);
}

function riderSpec(d: MotoDims): VehicleSpec['rider'] {
  return {
    x: 0,
    y: d.seat.y,
    z: d.seat.z,
    pose: 'moto',
    hands: { x: d.bar.half - 0.05, y: d.bar.y, z: d.bar.z },
    feet: { x: d.pegs.half, y: d.pegs.y, z: d.pegs.z },
  };
}

/* ------------------------------------------------------------------ plan symbol */

function motoPlan(ctx: Ctx2D, d: MotoDims, c: Colors, body: { w: number; z0: number; z1: number }, seat: { w: number; z0: number; z1: number }): void {
  const tw = (w: MotoWheel) => w.t * 2 + 0.01;
  D.rr(ctx, 0, d.zr, tw(d.rear), d.rear.r * 2, tw(d.rear) / 2, '#4a4d52', INK, LINE_THIN);
  D.rr(ctx, 0, d.zf, tw(d.front), d.front.r * 2, tw(d.front) / 2, '#4a4d52', INK, LINE_THIN);
  D.rr(ctx, 0, (body.z0 + body.z1) / 2, body.w, body.z1 - body.z0, body.w * 0.45, tint(c.body, 0.15), INK, LINE_THIN);
  D.rr(ctx, 0, (seat.z0 + seat.z1) / 2, seat.w, seat.z1 - seat.z0, seat.w * 0.4, tint(c.seat ?? '#2b2b2e', 0.2), INK, LINE_THIN);
  ctx.lineWidth = 0.028;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.moveTo(-d.bar.half, d.bar.z);
  ctx.quadraticCurveTo(0, d.bar.z + 0.12, d.bar.half, d.bar.z);
  ctx.stroke();
  for (const s of [-1, 1]) D.rr(ctx, s * d.bar.half, d.bar.z, 0.1, 0.035, 0.015, '#2b2b2e', null);
}

/* ================================================================== sport bike */

const SPORT: MotoDims = {
  id: 'moto-sport',
  front: { r: 0.3, t: 0.06, style: 'cast', disc: true },
  rear: { r: 0.31, t: 0.09, style: 'cast', disc: true },
  zf: 0.7,
  zr: -0.7,
  rake: 0.42,
  headY: [0.7, 0.86],
  bar: { y: 0.87, z: 0.4, half: 0.33 },
  seat: { y: 0.84, z: -0.2 },
  pegs: { y: 0.37, z: -0.24, half: 0.17 },
};

function sportBody(k: Kit, c: Colors): void {
  const d = SPORT;
  const paint = VM.paint(c.body);
  const accent = VM.paint(c.trim);
  const dark = M.metal('#2a2c30', 0.45, 0.8);
  const black = VM.plastic();
  // engine: crankcase and the forward-tilted cylinder block
  k.rbox(0.34, 0.3, 0.46, 0.06, dark, 0, 0.24, 0.06);
  const cyl = k.rbox(0.36, 0.26, 0.22, 0.05, dark, 0, 0.46, 0.26);
  cyl.rotation.x = -0.45;
  // frame spars from the head down to the swing-arm pivot
  for (const s of [-1, 1]) k.beam([s * 0.13, 0.8, 0.46], [s * 0.15, 0.5, -0.1], 0.04, 0.09, VM.alloy(), 0.015);
  swingArm(k, d, [-0.1, 0.43], 0.1, VM.alloy(), 0.07);
  k.rod([0, 0.36, -0.28], [0, 0.66, -0.16], 0.03, M.metal('#c43b2a', 0.4, 0.6));
  chain(k, d, [0.0, 0.34]);
  footpegs(k, d);
  // fairing with the belly pan, nose and screen
  side(k, 'sport-fairing', [[0.92, 0.86], [0.8, 0.98], [0.6, 1.0], [0.42, 0.92], [0.3, 0.7], [0.1, 0.48], [-0.04, 0.34], [0.04, 0.24], [0.32, 0.24], [0.36, 0.4], [0.52, 0.66], [0.76, 0.75]], 0.36, paint, 0.035);
  side(k, 'sport-stripe', [[0.86, 0.83], [0.36, 0.66], [0.12, 0.42], [0.14, 0.36], [0.4, 0.6], [0.86, 0.79]], 0.37, accent, 0.004, 0, false);
  k.sphere(0.5, paint, 0, 0.87, 0.82, 0.17, 0.12, 0.2, 18);
  const screen = k.rbox(0.3, 0.2, 0.012, 0.03, M.glass('#9fb6c2', 0.45), 0, 0.88, 0.69);
  screen.rotation.x = -0.95;
  // tank, seat and the tail
  side(k, 'sport-tank', [[0.44, 0.92], [0.3, 1.04], [0.05, 1.03], [-0.05, 0.9], [0.0, 0.8], [0.38, 0.78]], 0.34, paint, 0.045);
  side(k, 'sport-seat', [[0.0, 0.88], [-0.36, 0.86], [-0.44, 0.82], [-0.1, 0.78], [0.02, 0.8]], 0.28, M.leather(c.seat), 0.035);
  side(k, 'sport-tail', [[-0.3, 0.86], [-0.86, 1.0], [-0.97, 0.98], [-0.9, 0.88], [-0.46, 0.72], [-0.26, 0.72]], 0.22, paint, 0.03);
  side(k, 'sport-hump', [[-0.42, 0.88], [-0.78, 1.0], [-0.84, 0.99], [-0.6, 0.9]], 0.2, accent, 0.03);
  // number plate hanger
  k.beam([0, 0.8, -0.86], [0, 0.62, -1.0], 0.05, 0.02, black);
  plate(k, '7-213', 0.57, -1.0, 'rear', 0.17, 0.13);
  // side-slung silencer
  k.rod([0.12, 0.3, 0.12], [0.16, 0.3, -0.2], 0.03, M.steel());
  k.rod([0.16, 0.3, -0.2], [0.2, 0.46, -0.66], 0.06, M.metal('#2b2d31', 0.25, 0.6), 0.05);
  k.geo(cylX(0.04, 0.02, 12), M.steel(), 0.2, 0.47, -0.67).rotation.y = Math.PI / 2 - 0.1;
  // mirrors and dash
  for (const s of [-1, 1]) mirror(k, [s * 0.2, 0.96, 0.66], [s * 0.3, 1.02, 0.62], 0.04, paint);
  const dash = k.rbox(0.2, 0.05, 0.12, 0.02, black, 0, 0.92, 0.55);
  dash.rotation.x = -0.6;
}

function sportFront(k: Kit, c: Colors): void {
  const d = SPORT;
  const gold = M.metal('#c9a043', 0.28, 1);
  fork(k, d, 0.085, M.metal('#2a2c30', 0.4, 0.8), gold, 0.024, 0.032, d.headY[1] + 0.02, 0.55);
  // clip-ons below the top clamp
  const ht = axis(d, d.headY[1] - 0.02);
  for (const s of [-1, 1]) {
    handlebarStub(k, [s * 0.085, ht[1] - 0.02, ht[0]], [s * d.bar.half, d.bar.y, d.bar.z]);
  }
  const fender = k.geo(arcBandGeo(d.front.r + 0.02, d.front.r + 0.034, 0.35, 1.95, 0.13), VM.paint(c.body), 0, d.front.r, d.zf);
  fender.castShadow = true;
  for (const s of [-1, 1]) k.rbox(0.05, 0.09, 0.08, 0.02, M.metal('#b8322a', 0.4, 0.5), s * 0.11, d.front.r + 0.02, d.zf - 0.1);
}

/** A clip-on: a short bar from the fork tube out to the grip, with the grip at its end. */
function handlebarStub(k: Kit, a: V3, b: V3): void {
  k.rod(a, b, 0.012, M.metal('#2a2c30', 0.4, 0.8));
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  k.rod([b[0] - dir.x * 0.11, b[1] - dir.y * 0.11, b[2] - dir.z * 0.11], [b[0] + dir.x * 0.02, b[1] + dir.y * 0.02, b[2] + dir.z * 0.02], 0.019, VM.rubber());
}

/** photographic sport bike: its rig (the procedural bike above is drawn while it loads) */
const SPORT_MODEL: MotoModel = { file: 'motosport', plates: [], plateText: '7-213', paints: { Paint2: 'trim' } };
const SPORT_RIG: MotoDims = {
  ...SPORT,
  rear: { ...SPORT.rear, r: 0.322 },
  zf: 0.742,
  zr: -0.708,
  rake: 0.4,
  headY: [0.84, 1.03],
  bar: { y: 0.98, z: 0.42, half: 0.34 },
  seat: { y: 0.88, z: -0.3 },
  pegs: { y: 0.47, z: -0.27, half: 0.26 },
};

export const motoSport: FurnitureDef = {
  id: 'moto-sport',
  name: 'אופנוע ספורט',
  category: 'vehicle',
  tags: ['אופנוע', 'מרוץ', 'מהיר'],
  size: { w: 0.78, d: 2.09, h: 1.18 },
  resize: false,
  colors: [slot('body', 'צבע', '#d22f2f'), slot('trim', 'פס', '#f4f4f2'), slot('seat', 'מושב', '#26272b')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'sport',
    maxSpeed: 20,
    acceleration: 5,
    wheelbase: SPORT_RIG.zf - SPORT_RIG.zr,
    maxSteer: 0.45,
    radius: 0.6,
    lean: 0.6,
    rider: riderSpec(SPORT_RIG),
    cameraDistance: 5,
    prompt: 'לרכוב על האופנוע',
  },
  build: ({ colors: c }) =>
    buildMoto(SPORT_RIG, c, {
      body: (k) => sportBody(k, c),
      front: (k) => sportFront(k, c),
      lamps: (k, l, steer) => {
        if (steer) return;
        for (const s of [-1, 1]) lens(k, l.head, s * 0.07, 0.86, 0.935, 0.09, 0.05, 0.02, 'front', s * 0.25);
        lens(k, l.tail, 0, 0.95, -0.975, 0.12, 0.045, 0.015, 'rear');
      },
      rimMat: M.paint('#202124', 0.35),
      model: SPORT_MODEL,
    }),
  draw2d: (ctx, c) => sym(ctx, () => motoPlan(ctx, SPORT, c, { w: 0.42, z0: -0.98, z1: 0.95 }, { w: 0.28, z0: -0.44, z1: 0.02 })),
};

/* ================================================================== cruiser */

const CRUISER: MotoDims = {
  id: 'moto-cruiser',
  front: { r: 0.33, t: 0.055, style: 'wire', disc: true },
  rear: { r: 0.32, t: 0.1, style: 'wire' },
  zf: 0.88,
  zr: -0.78,
  rake: 0.56,
  headY: [0.8, 0.98],
  bar: { y: 1.07, z: 0.28, half: 0.42 },
  seat: { y: 0.68, z: -0.24 },
  pegs: { y: 0.37, z: 0.42, half: 0.3 },
};

function cruiserBody(k: Kit, c: Colors): void {
  const d = CRUISER;
  const paint = VM.paint(c.body);
  const chrome = VM.chrome();
  const frame = M.metal('#1d1e21', 0.4, 0.8);
  const hb = axis(d, d.headY[0]);
  const ht = axis(d, d.headY[1]);
  // frame: backbone, down tubes and the cradle under the engine
  rail(k, 0, [ht, [0.2, 0.86], [-0.3, 0.72], [-0.62, 0.62]], 0.03, frame);
  for (const s of [-1, 1]) rail(k, s * 0.08, [hb, [0.46, 0.4], [0.36, 0.17], [-0.2, 0.17], [-0.34, 0.5], [-0.3, 0.72]], 0.022, frame);
  swingArm(k, d, [-0.26, 0.3], 0.13, frame, 0.05);
  for (const s of [-1, 1]) k.rod([s * 0.15, 0.32, -0.74], [s * 0.15, 0.66, -0.52], 0.025, chrome);
  // V-twin: crankcase, two finned cylinders, primary cover, air cleaner
  k.rbox(0.26, 0.22, 0.42, 0.06, chrome, 0, 0.16, 0.08);
  const fins = finnedGeo(0.085, 0.24, 7);
  const front = k.geo(fins, M.metal('#3a3c40', 0.45, 0.9), 0, 0.34, 0.2);
  front.rotation.x = 0.45;
  const back = k.geo(fins, M.metal('#3a3c40', 0.45, 0.9), 0, 0.34, -0.02);
  back.rotation.x = -0.45;
  k.sphere(0.07, chrome, 0, 0.6, 0.33, 1, 0.6, 1.2);
  k.sphere(0.07, chrome, 0, 0.6, -0.14, 1, 0.6, 1.2);
  k.geo(cylX(0.11, 0.05, 20), chrome, 0.15, 0.48, 0.1);
  k.geo(cylX(0.13, 0.04, 20), chrome, -0.14, 0.24, -0.05);
  // teardrop tank with a chrome console
  const tank = k.sphere(0.5, paint, 0, 0.86, 0.2, 0.34, 0.2, 0.62, 20);
  tank.rotation.x = 0.1;
  k.rbox(0.06, 0.02, 0.32, 0.01, chrome, 0, 0.955, 0.18);
  // low scooped seat with a pillion pad and a backrest
  side(k, 'cruiser-seat', [[0.04, 0.76], [-0.18, 0.66], [-0.36, 0.7], [-0.48, 0.8], [-0.56, 0.79], [-0.5, 0.64], [-0.12, 0.6], [0.04, 0.66]], 0.36, M.leather(c.seat), 0.05);
  rail(k, 0, [[-0.5, 0.78], [-0.58, 1.08], [-0.62, 1.1], [-0.62, 0.76]], 0.012, chrome);
  // valanced rear fender over the fat tyre, saddlebags
  k.geo(arcBandGeo(d.rear.r + 0.03, d.rear.r + 0.05, 0.35, 2.95, 0.28, 24), paint, 0, d.rear.r, d.zr);
  for (const s of [-1, 1]) {
    k.rbox(0.15, 0.28, 0.44, 0.06, M.leather(c.seat), s * 0.27, 0.42, -0.74);
    k.rbox(0.165, 0.06, 0.46, 0.03, M.leather(c.seat), s * 0.27, 0.68, -0.74);
  }
  // twin chrome exhausts (right)
  for (const [y0, z0, y1] of [
    [0.5, 0.33, 0.3],
    [0.42, -0.1, 0.4],
  ] as const) {
    rail(k, 0.12, [[z0, y0], [z0 - 0.05, y0 - 0.12]], 0.03, chrome);
    k.tube(
      [
        [0.12, y0 - 0.12, z0 - 0.05],
        [0.2, y1 - 0.02, -0.25],
        [0.24, y1, -0.8],
        [0.24, y1 + 0.04, -1.12],
      ],
      0.038,
      chrome,
      { tension: 0.3 },
    );
  }
  // forward controls
  for (const s of [-1, 1]) {
    k.rod([s * 0.1, 0.3, 0.3], [s * d.pegs.half, d.pegs.y - 0.02, d.pegs.z], 0.014, chrome);
    k.rod([s * (d.pegs.half - 0.05), d.pegs.y - 0.015, d.pegs.z], [s * (d.pegs.half + 0.07), d.pegs.y - 0.015, d.pegs.z], 0.02, VM.rubber());
  }
  // belt (left) and number plate on the fender side
  chain(k, d, [0.0, 0.24], -0.14);
  plate(k, '9-470', 0.5, -1.14, 'rear', 0.17, 0.12);
}

function cruiserFront(k: Kit, c: Colors): void {
  const d = CRUISER;
  const chrome = VM.chrome();
  fork(k, d, 0.11, chrome, VM.paint(c.body), 0.026, 0.04, d.headY[1] + 0.03, 0.5);
  // risers and the wide pulled-back bars
  const t = axis(d, d.headY[1] + 0.03);
  for (const s of [-1, 1]) k.rod([s * 0.05, t[1], t[0]], [s * 0.05, t[1] + 0.07, t[0] + 0.01], 0.016, chrome);
  const y = d.bar.y;
  const z = d.bar.z;
  const h = d.bar.half;
  handlebar(
    k,
    [
      [-h, y, z],
      [-h + 0.08, y + 0.01, z + 0.05],
      [-0.2, y + 0.01, t[0] + 0.02],
      [0, y - 0.01, t[0] + 0.03],
      [0.2, y + 0.01, t[0] + 0.02],
      [h - 0.08, y + 0.01, z + 0.05],
      [h, y, z],
    ],
    0.014,
    chrome,
  );
  for (const s of [-1, 1]) mirror(k, [s * (h - 0.1), y + 0.01, z + 0.07], [s * (h - 0.06), y + 0.17, z + 0.05], 0.045, chrome);
  // big round headlight bucket and the short fender
  k.geo(latheX([[0.0, -0.06], [0.1, -0.03], [0.115, 0.04], [0.11, 0.07]], 24), chrome, 0, 0.9, t[0] + 0.16).rotation.y = -Math.PI / 2;
  k.geo(arcBandGeo(d.front.r + 0.02, d.front.r + 0.035, 0.45, 2.2, 0.13), VM.paint(c.body), 0, d.front.r, d.zf);
}

/** photographic cruiser: its rig (the procedural bike above is drawn while it loads) */
const CRUISER_MODEL: MotoModel = { file: 'motocruiser', plates: [], plateText: '3-488', paints: { Paint2: '#f2efe6' } };
const CRUISER_RIG: MotoDims = {
  ...CRUISER,
  front: { ...CRUISER.front, r: 0.33 },
  rear: { ...CRUISER.rear, r: 0.34 },
  zf: 0.806,
  zr: -0.774,
  rake: 0.61,
  headY: [0.77, 0.93],
  bar: { y: 0.95, z: 0.35, half: 0.42 },
  seat: { y: 0.74, z: -0.3 },
  pegs: { y: 0.32, z: -0.01, half: 0.24 },
};

export const motoCruiser: FurnitureDef = {
  id: 'moto-cruiser',
  name: 'אופנוע כביש (צ׳ופר)',
  category: 'vehicle',
  tags: ['אופנוע', 'צ׳ופר', 'קרוזר', 'הארלי'],
  size: { w: 0.86, d: 2.42, h: 1.28 },
  resize: false,
  colors: [slot('body', 'צבע', '#1c1d22'), slot('seat', 'עור', '#5a3a26')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'vtwin',
    maxSpeed: 16,
    acceleration: 3.6,
    wheelbase: CRUISER_RIG.zf - CRUISER_RIG.zr,
    maxSteer: 0.45,
    radius: 0.7,
    lean: 0.45,
    rider: riderSpec(CRUISER_RIG),
    cameraDistance: 5.5,
    prompt: 'לרכוב על האופנוע',
  },
  build: ({ colors: c }) =>
    buildMoto(CRUISER_RIG, c, {
      body: (k) => cruiserBody(k, c),
      front: (k) => cruiserFront(k, c),
      lamps: (k, l, steer) => {
        const t = axis(CRUISER, CRUISER.headY[1] + 0.03);
        if (steer) lens(k, l.head, 0, 0.9, t[0] + 0.23, 0.2, 0.2, 0.035, 'front');
        else lens(k, l.tail, 0, 0.58, -1.1, 0.1, 0.05, 0.02, 'rear', 0);
      },
      rimMat: VM.chrome(),
      model: CRUISER_MODEL,
    }),
  draw2d: (ctx, c) => sym(ctx, () => motoPlan(ctx, CRUISER, c, { w: 0.36, z0: -1.12, z1: 0.6 }, { w: 0.36, z0: -0.56, z1: 0.04 })),
};

/* ================================================================== dirt bike */

const DIRT: MotoDims = {
  id: 'moto-dirt',
  front: { r: 0.37, t: 0.05, style: 'knobby', disc: true },
  rear: { r: 0.35, t: 0.065, style: 'knobby', disc: true },
  zf: 0.76,
  zr: -0.72,
  rake: 0.47,
  headY: [0.88, 1.06],
  bar: { y: 1.14, z: 0.34, half: 0.4 },
  seat: { y: 0.95, z: -0.12 },
  pegs: { y: 0.43, z: -0.06, half: 0.17 },
};

function dirtBody(k: Kit, c: Colors): void {
  const d = DIRT;
  const paint = M.plastic(c.body);
  const white = M.plastic('#f2f2ee');
  const alu = VM.alloy();
  const hb = axis(d, d.headY[0]);
  const ht = axis(d, d.headY[1]);
  // twin-spar frame, engine cradle and the rear subframe
  for (const s of [-1, 1]) {
    rail(k, s * 0.1, [ht, [0.1, 0.86], [-0.14, 0.62], [-0.14, 0.42]], 0.022, alu);
    rail(k, s * 0.05, [hb, [0.36, 0.42], [0.24, 0.24], [-0.1, 0.24], [-0.14, 0.42]], 0.016, alu);
    rail(k, s * 0.09, [[-0.12, 0.8], [-0.62, 0.9]], 0.014, alu);
  }
  swingArm(k, d, [-0.12, 0.47], 0.1, alu, 0.07);
  k.rod([0, 0.44, -0.24], [0, 0.82, -0.14], 0.035, M.metal('#e8c32a', 0.4, 0.6));
  // single-cylinder engine
  k.rbox(0.24, 0.24, 0.36, 0.05, M.metal('#3a3c40', 0.45, 0.85), 0, 0.26, 0.06);
  const cyl = k.geo(finnedGeo(0.075, 0.2, 6), M.metal('#9a9da2', 0.4, 0.9), 0, 0.46, 0.14);
  cyl.rotation.x = 0.25;
  // radiator shrouds over the slim tank, the long flat seat, number boards, up-swept fender
  side(k, 'dirt-shroud', [[0.42, 1.03], [0.14, 1.01], [-0.06, 0.97], [0.0, 0.74], [0.26, 0.64], [0.42, 0.82]], 0.38, paint, 0.03);
  side(k, 'dirt-seat', [[0.2, 1.01], [-0.8, 0.98], [-0.82, 0.94], [0.14, 0.94], [0.22, 0.97]], 0.24, M.leather(c.seat), 0.025, 0, false);
  side(k, 'dirt-side', [[-0.26, 0.94], [-0.76, 0.97], [-0.8, 0.86], [-0.46, 0.64], [-0.24, 0.7]], 0.3, white, 0.02);
  side(k, 'dirt-rfender', [[-0.74, 0.97], [-1.1, 1.02], [-1.12, 0.99], [-0.76, 0.9]], 0.18, paint, 0.012, 0, false);
  // big number on the side boards
  for (const s of [-1, 1]) {
    const n = k.rbox(0.004, 0.12, 0.05, 0.002, M.plastic('#222326'), s * 0.153, 0.77, -0.5);
    n.rotation.x = 0.2;
    k.rbox(0.004, 0.12, 0.05, 0.002, M.plastic('#222326'), s * 0.153, 0.77, -0.6).rotation.x = 0.2;
  }
  // high exhaust (right)
  k.tube(
    [
      [0.06, 0.56, 0.3],
      [0.12, 0.42, 0.38],
      [0.16, 0.36, 0.2],
      [0.16, 0.6, -0.2],
      [0.16, 0.8, -0.5],
    ],
    0.026,
    M.steel(),
    { tension: 0.4 },
  );
  k.rod([0.16, 0.78, -0.46], [0.16, 0.9, -0.88], 0.05, M.metal('#b9bcc0', 0.3, 0.9), 0.045);
  chain(k, d, [0.0, 0.3]);
  footpegs(k, d);
  plate(k, '5-128', 0.88, -1.0, 'rear', 0.16, 0.12);
}

function dirtFront(k: Kit, c: Colors): void {
  const d = DIRT;
  fork(k, d, 0.09, M.metal('#2a2c30', 0.4, 0.8), M.metal('#d9a93a', 0.28, 1), 0.024, 0.033, d.headY[1] + 0.03, 0.5);
  const t = axis(d, d.headY[1] + 0.03);
  const y = d.bar.y;
  const z = d.bar.z;
  const h = d.bar.half;
  for (const s of [-1, 1]) k.rod([s * 0.04, t[1], t[0]], [s * 0.04, y - 0.01, t[0] + 0.01], 0.015, VM.alloy());
  handlebar(
    k,
    [
      [-h, y, z],
      [-h + 0.12, y - 0.005, z + 0.04],
      [0, y - 0.02, t[0] + 0.02],
      [h - 0.12, y - 0.005, z + 0.04],
      [h, y, z],
    ],
    0.014,
    VM.alloy(),
  );
  k.rbox(0.2, 0.035, 0.05, 0.015, M.plastic(c.body), 0, y + 0.0, t[0] + 0.03);
  // beak fender off the lower clamp, number board with the headlight
  side(k, 'dirt-ffender', [[0.42, 0.92], [0.72, 0.87], [1.06, 0.8], [1.1, 0.77], [0.66, 0.81], [0.44, 0.86]], 0.2, M.plastic(c.body), 0.014);
  const b = axis(d, 0.92);
  const board = k.rbox(0.25, 0.28, 0.03, 0.06, M.plastic('#f2f2ee'), 0, 0.8, b[0] + 0.1);
  board.rotation.x = -d.rake;
}

/** photographic dirt bike: its rig (the procedural bike above is drawn while it loads) */
const DIRT_MODEL: MotoModel = { file: 'motodirt', plates: [], plateText: '5-917' };
const DIRT_RIG: MotoDims = {
  ...DIRT,
  front: { ...DIRT.front, r: 0.35 },
  rear: { ...DIRT.rear, r: 0.345 },
  zf: 0.687,
  zr: -0.793,
  rake: 0.37,
  headY: [0.96, 1.15],
  bar: { y: 1.2, z: 0.345, half: 0.41 },
  seat: { y: 1.0, z: -0.35 },
  pegs: { y: 0.56, z: -0.34, half: 0.26 },
};

export const motoDirt: FurnitureDef = {
  id: 'moto-dirt',
  name: 'אופנוע שטח',
  category: 'vehicle',
  tags: ['אופנוע', 'שטח', 'מוטוקרוס', 'קפיצות'],
  size: { w: 0.84, d: 2.29, h: 1.22 },
  resize: false,
  colors: [slot('body', 'צבע', '#f08a1c'), slot('seat', 'מושב', '#26272b')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'dirt',
    maxSpeed: 14,
    acceleration: 4.6,
    wheelbase: DIRT_RIG.zf - DIRT_RIG.zr,
    maxSteer: 0.55,
    radius: 0.6,
    lean: 0.55,
    hop: true,
    rider: riderSpec(DIRT_RIG),
    cameraDistance: 5,
    prompt: 'לרכוב על אופנוע השטח',
  },
  build: ({ colors: c }) =>
    buildMoto(DIRT_RIG, c, {
      body: (k) => dirtBody(k, c),
      front: (k) => dirtFront(k, c),
      lamps: (k, l, steer) => {
        if (steer) {
          const b = axis(DIRT, 0.92);
          const m = lens(k, l.head, 0, 0.83, b[0] + 0.125, 0.1, 0.07, 0.02, 'front');
          m.rotation.x = -DIRT.rake;
        } else lens(k, l.tail, 0, 0.99, -1.0, 0.07, 0.035, 0.012, 'rear');
      },
      rimMat: M.metal('#2a2c30', 0.35, 0.9),
      model: DIRT_MODEL,
    }),
  draw2d: (ctx, c) => sym(ctx, () => motoPlan(ctx, DIRT, c, { w: 0.38, z0: -1.1, z1: 0.42 }, { w: 0.24, z0: -0.8, z1: 0.2 })),
};

/* ================================================================== police touring bike */

const POLICE: MotoDims = {
  id: 'moto-police',
  front: { r: 0.31, t: 0.06, style: 'cast', disc: true },
  rear: { r: 0.32, t: 0.085, style: 'cast', disc: true },
  zf: 0.74,
  zr: -0.74,
  rake: 0.46,
  headY: [0.72, 0.9],
  bar: { y: 1.0, z: 0.32, half: 0.36 },
  seat: { y: 0.84, z: -0.2 },
  pegs: { y: 0.39, z: -0.12, half: 0.19 },
};

function policeBody(k: Kit, c: Colors): void {
  const d = POLICE;
  const paint = VM.paint(c.body);
  const blue = VM.paint(c.trim);
  const dark = M.metal('#2a2c30', 0.45, 0.8);
  // boxer twin: the cylinders stick out on both sides
  k.rbox(0.3, 0.28, 0.42, 0.06, dark, 0, 0.24, 0.08);
  for (const s of [-1, 1]) {
    k.geo(cylX(0.075, 0.2, 14), M.metal('#9a9da2', 0.4, 0.9), s * 0.22, 0.42, 0.18);
    k.geo(cylX(0.085, 0.06, 14), dark, s * 0.33, 0.42, 0.18);
  }
  swingArm(k, d, [-0.12, 0.42], 0.11, dark, 0.07);
  footpegs(k, d);
  // full fairing with blue stripes, tall screen
  side(k, 'police-fairing', [[0.92, 0.86], [0.82, 1.04], [0.62, 1.1], [0.42, 1.02], [0.3, 0.78], [0.12, 0.5], [0.1, 0.36], [0.3, 0.36], [0.52, 0.68], [0.78, 0.74]], 0.6, paint, 0.07);
  side(k, 'police-stripe', [[0.9, 0.86], [0.3, 0.62], [0.16, 0.48], [0.18, 0.42], [0.36, 0.56], [0.9, 0.8]], 0.62, blue, 0.004, 0, false);
  const screen = k.rbox(0.46, 0.42, 0.012, 0.06, M.glass('#b8cad4', 0.35), 0, 0.97, 0.7);
  screen.rotation.x = -0.5;
  // tank, seat, tail, panniers with blue lids, the beacon mast
  side(k, 'police-tank', [[0.44, 1.0], [0.22, 1.05], [0.0, 0.97], [0.02, 0.8], [0.36, 0.8]], 0.4, paint, 0.07);
  side(k, 'police-seat', [[0.02, 0.89], [-0.4, 0.87], [-0.64, 0.95], [-0.72, 0.93], [-0.56, 0.79], [-0.04, 0.79]], 0.34, M.leather(c.seat), 0.04);
  side(k, 'police-tail', [[-0.5, 0.86], [-0.92, 0.98], [-0.96, 0.9], [-0.6, 0.72]], 0.3, paint, 0.04);
  for (const s of [-1, 1]) {
    k.rbox(0.2, 0.34, 0.5, 0.06, paint, s * 0.31, 0.38, -0.62);
    k.rbox(0.21, 0.08, 0.51, 0.04, blue, s * 0.31, 0.68, -0.62);
  }
  k.rod([0, 0.9, -0.86], [0, 1.4, -0.9], 0.016, dark);
  k.rbox(0.3, 0.04, 0.06, 0.015, dark, 0, 1.4, -0.9);
  k.rod([0.16, 0.36, -0.1], [0.2, 0.48, -0.66], 0.055, M.steel(), 0.05);
  // mirrors in the fairing, dash
  for (const s of [-1, 1]) k.sphere(0.06, paint, s * 0.33, 0.98, 0.56, 1, 0.7, 0.6, 12);
  plate(k, 'משטרה', 0.62, -0.97, 'rear', 0.2, 0.12);
}

function policeFront(k: Kit, c: Colors): void {
  const d = POLICE;
  fork(k, d, 0.09, M.metal('#2a2c30', 0.4, 0.8), M.metal('#2a2c30', 0.4, 0.8), 0.026, 0.034, d.headY[1] + 0.03, 0.5);
  const t = axis(d, d.headY[1] + 0.03);
  const y = d.bar.y;
  const z = d.bar.z;
  const h = d.bar.half;
  for (const s of [-1, 1]) k.rod([s * 0.05, t[1], t[0]], [s * 0.05, y - 0.01, t[0] - 0.02], 0.016, M.blackMetal());
  handlebar(
    k,
    [
      [-h, y, z],
      [-h + 0.12, y, z + 0.04],
      [0, y - 0.01, t[0] - 0.02],
      [h - 0.12, y, z + 0.04],
      [h, y, z],
    ],
    0.014,
    M.blackMetal(),
  );
  k.geo(arcBandGeo(d.front.r + 0.02, d.front.r + 0.034, 0.35, 1.95, 0.13), VM.paint(c.body), 0, d.front.r, d.zf);
}

export const motoPolice: FurnitureDef = {
  id: 'moto-police',
  name: 'אופנוע משטרה',
  category: 'vehicle',
  tags: ['אופנוע', 'משטרה', 'שוטר', 'סירנה', 'חירום'],
  size: { w: 0.86, d: 2.14, h: 1.52 },
  resize: false,
  colors: [slot('body', 'צבע', '#f4f6f8'), slot('trim', 'פסים', '#1f4fa8'), slot('seat', 'מושב', '#26272b')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'sport',
    special: 'police',
    maxSpeed: 17,
    acceleration: 4.2,
    wheelbase: POLICE.zf - POLICE.zr,
    maxSteer: 0.45,
    radius: 0.65,
    lean: 0.5,
    rider: riderSpec(POLICE),
    cameraDistance: 5.5,
    prompt: 'לרכוב על אופנוע המשטרה',
  },
  build: ({ colors: c }) =>
    buildMoto(POLICE, c, {
      body: (k) => policeBody(k, c),
      front: (k) => policeFront(k, c),
      lamps: (k, l, steer) => {
        if (steer) return;
        lens(k, l.head, 0, 0.88, 0.945, 0.2, 0.08, 0.025, 'front');
        lens(k, l.tail, 0, 0.94, -0.965, 0.14, 0.05, 0.015, 'rear');
        // emergency lamps: on the mast and in the fairing
        k.sphere(0.05, l.beaconA!, 0.1, 1.47, -0.9, 1, 0.8, 1, 12);
        k.sphere(0.05, l.beaconB!, -0.1, 1.47, -0.9, 1, 0.8, 1, 12);
        lens(k, l.beaconA!, 0.17, 0.8, 0.9, 0.07, 0.04, 0.012, 'front', 0.5);
        lens(k, l.beaconB!, -0.17, 0.8, 0.9, 0.07, 0.04, 0.012, 'front', -0.5);
      },
      rimMat: M.paint('#3a3c40', 0.35),
      beacon: ['#ff2a2a', '#2a5cff'],
    }),
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const s of [-1, 1]) D.rr(ctx, s * 0.31, -0.62, 0.2, 0.5, 0.06, tint(c.body, 0.1), INK, LINE_THIN);
      motoPlan(ctx, POLICE, c, { w: 0.6, z0: -0.96, z1: 0.94 }, { w: 0.34, z0: -0.72, z1: 0.02 });
      D.circle(ctx, 0.1, -0.9, 0.05, '#ff6a6a', INK, LINE_THIN);
      D.circle(ctx, -0.1, -0.9, 0.05, '#6a8cff', INK, LINE_THIN);
    }),
};

/* ================================================================== Vespa-style scooter */

const VESPA: MotoDims = {
  id: 'moto-vespa',
  front: { r: 0.23, t: 0.055, style: 'disc' },
  rear: { r: 0.23, t: 0.055, style: 'disc' },
  zf: 0.62,
  zr: -0.66,
  rake: 0.4,
  headY: [0.55, 0.98],
  bar: { y: 1.0, z: 0.3, half: 0.32 },
  seat: { y: 0.8, z: -0.26 },
  pegs: { y: 0.29, z: 0.12, half: 0.12 },
};

function vespaBody(k: Kit, c: Colors): void {
  const paint = VM.paint(c.body);
  const cream = VM.paint(c.trim);
  const chrome = VM.chrome();
  // floorboard with rubber strips, the curved leg shield
  k.rbox(0.36, 0.06, 0.6, 0.025, paint, 0, 0.21, 0.08);
  for (let i = -2; i <= 2; i++) k.box(0.018, 0.008, 0.5, VM.rubber(), i * 0.06, 0.27, 0.08);
  side(k, 'vespa-shield', [[0.3, 0.22], [0.37, 0.22], [0.44, 0.5], [0.47, 0.8], [0.4, 0.95], [0.33, 0.95], [0.38, 0.8], [0.37, 0.5]], 0.46, paint, 0.03);
  k.rbox(0.03, 0.36, 0.02, 0.01, chrome, 0, 0.5, 0.465).rotation.x = -0.25;
  // the rounded rear body with its side cowls
  side(k, 'vespa-rear', [[-0.02, 0.27], [-0.06, 0.62], [-0.26, 0.74], [-0.7, 0.74], [-0.86, 0.6], [-0.84, 0.42], [-0.7, 0.34], [-0.34, 0.27]], 0.34, paint, 0.08);
  for (const s of [-1, 1]) {
    k.sphere(0.5, paint, s * 0.17, 0.52, -0.6, 0.15, 0.2, 0.36, 20);
    k.rbox(0.004, 0.03, 0.26, 0.01, chrome, s * 0.245, 0.5, -0.62);
  }
  // two-tone seat, rear carrier, spare wheel cover look
  side(k, 'vespa-seat', [[-0.06, 0.77], [-0.14, 0.83], [-0.72, 0.83], [-0.8, 0.78], [-0.72, 0.74], [-0.12, 0.74]], 0.28, M.leather(c.seat), 0.04);
  rail(k, 0.12, [[-0.74, 0.8], [-0.92, 0.8], [-0.95, 0.74]], 0.01, chrome);
  rail(k, -0.12, [[-0.74, 0.8], [-0.92, 0.8], [-0.95, 0.74]], 0.01, chrome);
  k.rbox(0.26, 0.012, 0.18, 0.005, chrome, 0, 0.8, -0.86);
  plate(k, '3-581', 0.47, -0.925, 'rear', 0.16, 0.11);
  k.rbox(0.06, 0.03, 0.14, 0.01, cream, 0, 0.25, -0.3);
}

function vespaFront(k: Kit, c: Colors): void {
  const d = VESPA;
  const paint = VM.paint(c.body);
  const chrome = VM.chrome();
  const hb = axis(d, d.headY[0]);
  const ht = axis(d, d.headY[1]);
  k.rod([0, hb[1], hb[0]], [0, ht[1], ht[0]], 0.025, paint);
  // single-sided link fork (left) and the mudguard that turns with the wheel
  k.tube(
    [
      [-0.07, d.front.r, d.zf],
      [-0.07, d.front.r + 0.1, d.zf - 0.08],
      [-0.03, hb[1], hb[0]],
    ],
    0.022,
    paint,
    { tension: 0.3 },
  );
  k.geo(arcBandGeo(d.front.r + 0.025, d.front.r + 0.045, -0.15, 2.3, 0.15, 20), paint, 0, d.front.r, d.zf);
  // the handlebar head with the headlight
  side(k, 'vespa-head', [[0.18, 0.97], [0.24, 1.05], [0.42, 1.06], [0.5, 0.99], [0.44, 0.93], [0.24, 0.92]], 0.3, paint, 0.04);
  for (const s of [-1, 1]) {
    k.rod([s * 0.13, d.bar.y, d.bar.z + 0.04], [s * (d.bar.half - 0.1), d.bar.y, d.bar.z + 0.005], 0.016, paint);
    k.rod([s * (d.bar.half - 0.11), d.bar.y, d.bar.z], [s * (d.bar.half + 0.02), d.bar.y, d.bar.z - 0.005], 0.02, VM.rubber());
    mirror(k, [s * 0.2, d.bar.y + 0.02, d.bar.z + 0.03], [s * 0.3, d.bar.y + 0.2, d.bar.z + 0.02], 0.05, chrome);
  }
  k.geo(new THREE.TorusGeometry(0.068, 0.01, 8, 24), chrome, 0, 1.0, 0.505);
}

/** photographic scooter: its rig (the procedural bike above is drawn while it loads) */
const VESPA_MODEL: MotoModel = { file: 'motoscooter', plates: [], plateText: '9-062', paints: { Paint2: 'trim' } };
const VESPA_RIG: MotoDims = {
  ...VESPA,
  front: { ...VESPA.front, r: 0.245 },
  rear: { ...VESPA.rear, r: 0.245 },
  zf: 0.677,
  zr: -0.653,
  rake: 0.4,
  headY: [0.75, 0.95],
  bar: { y: 0.945, z: 0.38, half: 0.36 },
  seat: { y: 0.79, z: -0.35 },
  pegs: { y: 0.33, z: 0.1, half: 0.12 },
};

export const motoVespa: FurnitureDef = {
  id: 'moto-vespa',
  name: 'קטנוע וספה',
  category: 'vehicle',
  tags: ['קטנוע', 'וספה', 'אופנוע', 'רטרו'],
  size: { w: 0.82, d: 1.9, h: 1.24 },
  resize: false,
  colors: [slot('body', 'צבע', '#8fd3c1'), slot('trim', 'עיטור', '#f3ead4'), slot('seat', 'מושב', '#7a4b2e')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'moped',
    maxSpeed: 11,
    acceleration: 3,
    wheelbase: VESPA_RIG.zf - VESPA_RIG.zr,
    maxSteer: 0.55,
    radius: 0.5,
    lean: 0.4,
    rider: riderSpec(VESPA_RIG),
    cameraDistance: 4.5,
    prompt: 'לרכוב על הקטנוע',
  },
  build: ({ colors: c }) =>
    buildMoto(VESPA_RIG, c, {
      body: (k) => vespaBody(k, c),
      front: (k) => vespaFront(k, c),
      lamps: (k, l, steer) => {
        if (steer) lens(k, l.head, 0, 1.0, 0.5, 0.12, 0.12, 0.03, 'front');
        else lens(k, l.tail, 0, 0.62, -0.93, 0.1, 0.06, 0.02, 'rear');
      },
      rimMat: M.paint('#d9dadb', 0.4),
      model: VESPA_MODEL,
    }),
  draw2d: (ctx, c) => sym(ctx, () => motoPlan(ctx, VESPA, c, { w: 0.44, z0: -0.94, z1: 0.5 }, { w: 0.28, z0: -0.8, z1: -0.06 })),
};

/* ================================================================== electric moped */

const ELECTRIC: MotoDims = {
  id: 'moto-electric',
  front: { r: 0.22, t: 0.05, style: 'cast', disc: true },
  rear: { r: 0.22, t: 0.055, style: 'cast' },
  zf: 0.6,
  zr: -0.62,
  rake: 0.42,
  headY: [0.55, 0.96],
  bar: { y: 1.0, z: 0.3, half: 0.32 },
  seat: { y: 0.78, z: -0.24 },
  pegs: { y: 0.3, z: 0.12, half: 0.13 },
};

function electricBody(k: Kit, c: Colors): void {
  const paint = VM.paint(c.body);
  const accent = VM.paint(c.trim);
  const black = VM.plastic();
  // flat floor over the battery, an angular front shield, the boxy rear with a glowing accent line
  k.rbox(0.34, 0.1, 0.58, 0.03, black, 0, 0.2, 0.08);
  k.rbox(0.36, 0.02, 0.56, 0.01, M.rubber('#2e3034'), 0, 0.29, 0.08);
  side(k, 'emoped-shield', [[0.3, 0.2], [0.38, 0.2], [0.46, 0.62], [0.46, 0.86], [0.36, 0.96], [0.32, 0.86], [0.36, 0.6]], 0.44, paint, 0.025, 0, false);
  side(k, 'emoped-rear', [[-0.02, 0.24], [-0.04, 0.6], [-0.18, 0.72], [-0.78, 0.72], [-0.9, 0.6], [-0.86, 0.46], [-0.6, 0.36], [-0.3, 0.24]], 0.38, paint, 0.05, 0, false);
  side(k, 'emoped-line', [[-0.2, 0.62], [-0.8, 0.62], [-0.82, 0.58], [-0.22, 0.58]], 0.39, accent, 0.004, 0, false);
  side(k, 'emoped-seat', [[-0.08, 0.76], [-0.14, 0.81], [-0.7, 0.81], [-0.78, 0.77], [-0.7, 0.72], [-0.12, 0.72]], 0.3, M.leather(c.seat), 0.03, 0, false);
  // hub motor cover, grab rail, plate
  k.geo(cylX(0.1, 0.1, 18), M.metal('#3a3c40', 0.4, 0.8), 0, 0.22, -0.62);
  rail(k, 0, [[-0.66, 0.8], [-0.9, 0.82], [-0.92, 0.78]], 0.012, black);
  plate(k, '6-902', 0.44, -0.905, 'rear', 0.16, 0.11);
}

function electricFront(k: Kit, c: Colors): void {
  const d = ELECTRIC;
  const paint = VM.paint(c.body);
  fork(k, d, 0.075, M.metal('#2a2c30', 0.4, 0.8), paint, 0.02, 0.026, d.headY[1], 0.5);
  k.geo(arcBandGeo(d.front.r + 0.02, d.front.r + 0.035, 0.1, 2.1, 0.13, 16), paint, 0, d.front.r, d.zf);
  side(k, 'emoped-head', [[0.2, 0.96], [0.26, 1.03], [0.46, 1.03], [0.52, 0.98], [0.46, 0.92], [0.26, 0.92]], 0.28, paint, 0.03, 0, false);
  for (const s of [-1, 1]) {
    k.rod([s * 0.12, d.bar.y, d.bar.z + 0.04], [s * (d.bar.half - 0.1), d.bar.y, d.bar.z + 0.005], 0.014, VM.plastic());
    k.rod([s * (d.bar.half - 0.11), d.bar.y, d.bar.z], [s * (d.bar.half + 0.02), d.bar.y, d.bar.z - 0.005], 0.019, VM.rubber());
    mirror(k, [s * 0.2, d.bar.y + 0.02, d.bar.z + 0.03], [s * 0.29, d.bar.y + 0.18, d.bar.z + 0.02], 0.04);
  }
  // digital dash
  const dash = k.rbox(0.16, 0.012, 0.09, 0.01, M.screen('#0d2a33'), 0, 1.03, 0.33);
  dash.rotation.x = -0.35;
  k.geo(new THREE.TorusGeometry(0.075, 0.012, 8, 28), M.glow('#d9f6ff', 1.2), 0, 0.98, 0.525);
}

export const motoElectric: FurnitureDef = {
  id: 'moto-electric',
  name: 'קטנוע חשמלי',
  category: 'vehicle',
  tags: ['קטנוע', 'חשמלי', 'אופנוע', 'שקט'],
  size: { w: 0.72, d: 1.92, h: 1.22 },
  resize: false,
  colors: [slot('body', 'צבע', '#f4f5f4'), slot('trim', 'פס', '#1fb4c4'), slot('seat', 'מושב', '#2b2c30')],
  noBake: true,
  vehicle: {
    kind: 'motorcycle',
    engine: 'electric',
    maxSpeed: 10,
    acceleration: 3.4,
    wheelbase: ELECTRIC.zf - ELECTRIC.zr,
    maxSteer: 0.55,
    radius: 0.5,
    lean: 0.4,
    rider: riderSpec(ELECTRIC),
    cameraDistance: 4.5,
    prompt: 'לרכוב על הקטנוע החשמלי',
  },
  build: ({ colors: c }) =>
    buildMoto(ELECTRIC, c, {
      body: (k) => electricBody(k, c),
      front: (k) => electricFront(k, c),
      lamps: (k, l, steer) => {
        if (steer) lens(k, l.head, 0, 0.98, 0.53, 0.12, 0.12, 0.025, 'front');
        else lens(k, l.tail, 0, 0.64, -0.92, 0.24, 0.035, 0.012, 'rear');
      },
      rimMat: M.paint('#2a2c30', 0.35),
    }),
  draw2d: (ctx, c) => sym(ctx, () => motoPlan(ctx, ELECTRIC, c, { w: 0.42, z0: -0.92, z1: 0.48 }, { w: 0.3, z0: -0.78, z1: -0.08 })),
};

/* ================================================================== quad bike (ATV) */

const QUAD = {
  r: 0.27,
  t: 0.1,
  x: 0.46,
  zf: 0.6,
  zr: -0.6,
  seat: { y: 0.86, z: -0.18 },
  bar: { y: 1.02, z: 0.32, half: 0.4 },
  pegs: { y: 0.36, z: 0.04, half: 0.27 },
  head: [
    [0.44, 0.66],
    [0.36, 0.92],
  ] as [ZY, ZY],
};
const QUAD_WHEEL: MotoWheel = { r: QUAD.r, t: QUAD.t, style: 'knobby' };

function quadWheelGeos(): { tire: THREE.BufferGeometry; rim: THREE.BufferGeometry } {
  return memo('quad-wheel', () => {
    const tire = motoWheelGeos(QUAD_WHEEL).tire.clone();
    // balloon tyre: wider than its height
    tire.scale(1.15, 1, 1);
    const rimR = QUAD.r - QUAD.t * 1.5;
    const rim = merge([
      latheX(
        [
          [rimR, 0.09],
          [rimR - 0.02, 0.085],
          [rimR - 0.02, -0.085],
          [rimR, -0.09],
        ],
        24,
      ),
      latheX(
        [
          [0.03, 0.07],
          [rimR - 0.02, 0.05],
          [rimR - 0.02, 0.04],
          [0.03, 0.06],
        ],
        20,
      ),
    ]);
    return { tire, rim };
  });
}

function quadBody(k: Kit, c: Colors): void {
  const paint = M.plastic(c.body);
  const black = VM.plastic();
  const frame = M.metal('#25272b', 0.45, 0.8);
  // chassis rails, engine, suspension arms to the wheels
  for (const s of [-1, 1]) rail(k, s * 0.14, [[0.7, 0.5], [0.4, 0.32], [-0.4, 0.32], [-0.72, 0.5]], 0.022, frame);
  k.rbox(0.3, 0.3, 0.46, 0.06, M.metal('#3a3c40', 0.45, 0.85), 0, 0.22, 0.0);
  for (const s of [-1, 1]) {
    k.beam([s * 0.14, 0.36, 0.56], [s * (QUAD.x - 0.08), QUAD.r, QUAD.zf], 0.03, 0.03, frame);
    k.beam([s * 0.14, 0.26, 0.64], [s * (QUAD.x - 0.08), QUAD.r - 0.03, QUAD.zf], 0.025, 0.025, frame);
    k.rod([s * 0.2, 0.56, 0.5], [s * (QUAD.x - 0.12), QUAD.r + 0.02, QUAD.zf - 0.02], 0.025, M.metal('#d23b2b', 0.4, 0.6));
  }
  k.rod([-QUAD.x + 0.1, QUAD.r, QUAD.zr], [QUAD.x - 0.1, QUAD.r, QUAD.zr], 0.035, frame);
  k.beam([0, 0.42, -0.1], [0, QUAD.r, QUAD.zr], 0.06, 0.06, frame);
  // molded fenders: a rounded deck over each axle (it carries the rack) with a flared, arched guard
  // over every wheel, swept down in front of and behind it; footwells, the centre body and seat
  const guard = memo('quad-guard', () => arcBandGeo(QUAD.r + 0.115, QUAD.r + 0.155, 0.2, Math.PI - 0.12, 0.27, 22));
  const lip = memo('quad-guard-lip', () => arcBandGeo(QUAD.r + 0.1, QUAD.r + 0.16, 0.2, Math.PI - 0.12, 0.035, 22));
  for (const [z, front] of [
    [QUAD.zf, true],
    [QUAD.zr, false],
  ] as const) {
    for (const s of [-1, 1]) {
      k.geo(guard, paint, s * 0.43, QUAD.r, z);
      k.geo(lip, black, s * 0.56, QUAD.r, z);
    }
    const f = front ? 1 : -1;
    const deck: ZY[] = [
      [z + f * 0.34, 0.6],
      [z + f * 0.3, 0.7],
      [z + f * 0.12, 0.74],
      [z - f * 0.2, 0.73],
      [z - f * 0.33, 0.66],
      [z - f * 0.3, 0.58],
      [z, 0.6],
      [z + f * 0.28, 0.55],
    ];
    side(k, `quad-deck|${front}`, deck, 0.66, paint, 0.07);
  }
  for (const s of [-1, 1]) k.rbox(0.26, 0.04, 0.5, 0.02, black, s * 0.3, 0.32, 0.0);
  side(k, 'quad-tank', [[0.4, 0.86], [0.22, 0.96], [0.0, 0.94], [-0.06, 0.74], [0.3, 0.68]], 0.42, paint, 0.06);
  side(k, 'quad-seat', [[0.02, 0.92], [-0.62, 0.92], [-0.7, 0.86], [-0.6, 0.8], [0.0, 0.8]], 0.36, M.leather(c.seat), 0.04);
  // racks front and rear
  for (const [z0, z1, y] of [
    [0.6, 0.98, 0.76],
    [-0.98, -0.6, 0.77],
  ] as const) {
    for (const s of [-1, 1]) k.rod([s * 0.38, y, z0], [s * 0.38, y, z1], 0.012, M.blackMetal());
    for (let i = 0; i < 4; i++) {
      const z = z0 + ((z1 - z0) * i) / 3;
      k.rod([-0.38, y, z], [0.38, y, z], 0.01, M.blackMetal());
    }
  }
  // front fascia with the headlight housings, bumper, exhaust
  side(k, 'quad-nose', [[0.95, 0.56], [0.98, 0.66], [0.8, 0.7], [0.72, 0.5], [0.92, 0.5]], 0.5, paint, 0.04);
  k.rod([-0.3, 0.4, 1.05], [0.3, 0.4, 1.05], 0.025, M.blackMetal());
  for (const s of [-1, 1]) k.rod([s * 0.3, 0.4, 1.05], [s * 0.22, 0.5, 0.85], 0.022, M.blackMetal());
  k.rod([0.14, 0.4, -0.3], [0.16, 0.56, -0.86], 0.045, M.steel(), 0.04);
  plate(k, '4-317', 0.6, -1.01, 'rear', 0.16, 0.11);
}

function quadBar(k: Kit, c: Colors): void {
  const [hb, ht] = QUAD.head;
  k.rod([0, hb[1], hb[0]], [0, ht[1], ht[0]], 0.022, M.blackMetal());
  const { y, z, half: h } = QUAD.bar;
  handlebar(
    k,
    [
      [-h, y, z],
      [-h + 0.12, y, z + 0.03],
      [0, y - 0.03, ht[0]],
      [h - 0.12, y, z + 0.03],
      [h, y, z],
    ],
    0.015,
    M.blackMetal(),
  );
  k.rbox(0.18, 0.04, 0.06, 0.015, M.plastic(c.body), 0, y - 0.04, ht[0] + 0.01);
}

export const atvQuad: FurnitureDef = {
  id: 'atv-quad',
  name: 'טרקטורון',
  category: 'vehicle',
  tags: ['טרקטורון', 'שטח', 'ארבע גלגלים', 'אופנוע'],
  size: { w: 1.16, d: 2.16, h: 1.1 },
  resize: false,
  colors: [slot('body', 'צבע', '#3c8a3a'), slot('seat', 'מושב', '#26272b')],
  noBake: true,
  vehicle: {
    kind: 'quad',
    engine: 'quad',
    maxSpeed: 12,
    acceleration: 3.6,
    wheelbase: QUAD.zf - QUAD.zr,
    maxSteer: 0.5,
    radius: 0.85,
    hop: true,
    rider: {
      x: 0,
      y: QUAD.seat.y,
      z: QUAD.seat.z,
      pose: 'moto',
      hands: { x: QUAD.bar.half - 0.05, y: QUAD.bar.y, z: QUAD.bar.z },
      feet: { x: QUAD.pegs.half, y: QUAD.pegs.y, z: QUAD.pegs.z },
    },
    cameraDistance: 5.5,
    prompt: 'לנהוג בטרקטורון',
  },
  build: ({ colors: c }) => {
    const root = new THREE.Group();
    root.name = 'atv-quad';
    const key = `atv-quad|${Object.values(c).join(',')}`;
    root.add(
      staticPart(`${key}|body`, () => {
        const k = new Kit();
        quadBody(k, c);
        return k.g;
      }),
    );
    const wheels: WheelPart[] = [];
    const g = quadWheelGeos();
    const rimMat = M.paint('#2a2c30', 0.4);
    for (const [z, steer] of [
      [QUAD.zf, true],
      [QUAD.zr, false],
    ] as const) {
      for (const s of [-1, 1]) {
        const spin = new THREE.Group();
        const t = mesh(g.tire, VM.tire());
        const r = mesh(g.rim, rimMat);
        if (s < 0) r.rotation.y = Math.PI;
        spin.add(t, r);
        wheels.push(mountWheel(root, spin, QUAD.r, s * QUAD.x, z, steer));
      }
    }
    // the handlebar turns with the front wheels (a steer-only "wheel": it never visibly spins)
    const { tilt, steer, inv } = steerPivot(QUAD.head[0], QUAD.head[1]);
    const bar = staticPart(`${key}|bar`, () => {
      const k = new Kit();
      quadBar(k, c);
      return k.g;
    });
    bar.applyMatrix4(inv);
    steer.add(bar);
    const idle = new THREE.Group();
    idle.name = 'bar-spin';
    steer.add(idle);
    root.add(tilt);
    wheels.push({ spin: idle, radius: 1e6, steer });
    root.userData.wheels = wheels;
    const lamps = vehicleLamps();
    const k = new Kit();
    for (const s of [-1, 1]) {
      lens(k, lamps.head, s * 0.15, 0.6, 1.035, 0.12, 0.06, 0.02, 'front');
      lens(k, lamps.tail, s * 0.3, 0.66, -1.0, 0.07, 0.04, 0.012, 'rear');
    }
    root.add(k.g);
    hookLamps(root, [k.g], lamps, wheels[2].spin, QUAD.r);
    return root;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      for (const z of [QUAD.zf, QUAD.zr]) for (const s of [-1, 1]) D.rr(ctx, s * QUAD.x, z, 0.24, QUAD.r * 2, 0.08, '#4a4d52', INK, LINE_THIN);
      D.rr(ctx, 0, 0.6, 1.08, 0.74, 0.16, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -0.64, 1.08, 0.72, 0.16, tint(c.body, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, -0.3, 0.36, 0.74, 0.12, tint(c.seat, 0.2), INK, LINE_THIN);
      D.rr(ctx, 0, 0.18, 0.42, 0.42, 0.12, tint(c.body, 0.1), INK_SOFT, LINE_THIN);
      D.line(ctx, -QUAD.bar.half, QUAD.bar.z, QUAD.bar.half, QUAD.bar.z, INK, 0.028);
    }),
};

export const MOTOS: FurnitureDef[] = [motoVespa, motoElectric, motoSport, motoCruiser, motoDirt, motoPolice, atvQuad];

preloadCarModels(['motosport', 'motocruiser', 'motodirt', 'motoscooter']);
