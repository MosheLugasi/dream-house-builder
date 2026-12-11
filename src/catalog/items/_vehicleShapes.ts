/**
 * Shape helpers for the procedural vehicles (motorbikes, cars, trucks): side-profile panels extruded across
 * the vehicle, body outlines with wheel arches, glazed cabins and the per-vehicle lamp hook.
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WheelPart } from '../types';
import { Kit, extrudeZ, type V3 } from '../kit';
import { VM, memo, mountWheel, roadWheel, staticPart, type WheelSpec } from './_vehicleParts';
import { driveLamps, vehicleLamps, type VehicleLamps } from './_vehicleModels';

/** a point in the side view: [z, y] */
export type ZY = [number, number];

/**
 * Side-profile panel (fairing, tank, seat, body side): a closed outline in the (z, y) plane, `w` wide across
 * X and centred on x = 0, with rounded edges. `smooth` runs a closed spline through the points.
 */
export function sideGeo(key: string, pts: ZY[], w: number, bevel = 0.02, smooth = true): THREE.BufferGeometry {
  return memo(`veh-side|${key}|${w}|${bevel}|${smooth}`, () => {
    let outline: THREE.Vector2[];
    if (smooth) {
      const c = new THREE.CatmullRomCurve3(
        pts.map(([z, y]) => new THREE.Vector3(z, y, 0)),
        true,
        'centripetal',
      );
      outline = c
        .getSpacedPoints(56)
        .slice(0, -1)
        .map((p) => new THREE.Vector2(p.x, p.y));
    } else outline = pts.map(([z, y]) => new THREE.Vector2(z, y));
    const g = extrudeZ(new THREE.Shape(outline), w, bevel, 12);
    // shape x -> world z, shape y -> world y, extrusion -> world x
    g.rotateY(-Math.PI / 2);
    return toCreasedNormals(g, 0.6);
  });
}

export function side(k: Kit, key: string, pts: ZY[], w: number, mat: THREE.Material, bevel = 0.02, x = 0, smooth = true): THREE.Mesh {
  return k.geo(sideGeo(key, pts, w, bevel, smooth), mat, x, 0, 0);
}

/** A tube following side-view points at a fixed x. */
export function rail(k: Kit, x: number, pts: ZY[], r: number, mat: THREE.Material, tension = 0.4): THREE.Mesh {
  return k.tube(
    pts.map(([z, y]) => [x, y, z] as V3),
    r,
    mat,
    { tension },
  );
}

/**
 * Outline of a body side: the `top` line from the front to the rear, then down to `bottom` and forward
 * along it, rising over every wheel arch ([axle z, axle height, arch radius]).
 */
export function hullOutline(top: ZY[], bottom: number, arches: Array<[number, number, number]>): ZY[] {
  const pts: ZY[] = [...top];
  const zRear = top[top.length - 1][0];
  const zFront = top[0][0];
  pts.push([zRear, bottom]);
  for (const [z0, ya, r] of [...arches].sort((a, b) => a[0] - b[0])) {
    const a0 = Math.asin(Math.max(-1, Math.min(1, (bottom - ya) / r)));
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI - a0 - ((Math.PI - 2 * a0) * i) / n;
      pts.push([z0 + r * Math.cos(a), ya + r * Math.sin(a)]);
    }
  }
  pts.push([zFront, bottom]);
  return pts;
}

/** Beam between two side-view points on both sides (±x). */
function pillar(k: Kit, x: number, a: ZY, b: ZY, w: number, mat: THREE.Material): void {
  for (const s of [-1, 1]) k.beam([s * x, a[1], a[0]], [s * x, b[1], b[0]], w, w, mat, w * 0.3);
}

/** Thin flat pane spanning the side-view segment a → b, `w` wide (windscreens, rear windows). */
export function pane(k: Kit, a: ZY, b: ZY, w: number, mat: THREE.Material, t = 0.012): THREE.Mesh {
  const dz = b[0] - a[0];
  const dy = b[1] - a[1];
  const m = k.add(new THREE.Mesh(new THREE.BoxGeometry(w, Math.hypot(dz, dy), t), mat), 0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2);
  m.rotation.x = Math.atan2(dz, dy);
  return m;
}

export interface Greenhouse {
  key: string;
  /** width at the beltline */
  w: number;
  /** windscreen: bottom (front) and top points */
  ws: [ZY, ZY];
  /** rear window: top and bottom points */
  back: [ZY, ZY];
  /** z of the B / C pillars between the side windows */
  pillars?: number[];
  paint: THREE.Material;
  /** a pane in the rear (false: the cab's back wall is a body panel) */
  rearGlass?: boolean;
}

/**
 * Glazed cabin above the beltline: roof, pillars, windscreen, side windows and rear window. It is hollow, so
 * the seated driver shows through the glass.
 */
export function greenhouse(k: Kit, g: Greenhouse): void {
  const glass = VM.carGlass();
  const [wb, wt] = g.ws;
  const [bt, bb] = g.back;
  const hw = g.w / 2;
  // roof panel
  const len = wt[0] - bt[0];
  k.rbox(g.w - 0.06, 0.06, len + 0.06, 0.03, g.paint, 0, Math.max(wt[1], bt[1]) - 0.04, (wt[0] + bt[0]) / 2, 2);
  pillar(k, hw - 0.04, wb, wt, 0.07, g.paint);
  pillar(k, hw - 0.04, bt, bb, 0.08, g.paint);
  for (const z of g.pillars ?? []) pillar(k, hw - 0.04, [z, bb[1]], [z, wt[1]], 0.08, g.paint);
  pane(k, wb, wt, g.w - 0.12, glass);
  if (g.rearGlass !== false) pane(k, bt, bb, g.w - 0.14, glass);
  // side windows: one pane per side between the pillars
  const sidePts: ZY[] = [
    [wb[0] - 0.03, wb[1] + 0.01],
    [wt[0] - 0.02, wt[1] - 0.05],
    [bt[0] + 0.02, bt[1] - 0.05],
    [bb[0] + 0.03, bb[1] + 0.01],
  ];
  for (const s of [-1, 1]) k.geo(sideGeo(`${g.key}|sideglass`, sidePts, 0.01, 0, false), glass, s * (hw - 0.04), 0, 0);
}

/** One wheel of a car / truck build. */
export interface CarWheel {
  x: number;
  z: number;
  steer: boolean;
  spec: WheelSpec;
  rim: THREE.Material;
}

export interface CarBuild {
  id: string;
  colors: Record<string, string>;
  /** baked body (vehicle coordinates) – cached per colour set */
  statics(): THREE.Object3D;
  wheels: CarWheel[];
  /** per-vehicle lamp lenses */
  lamps(k: Kit, l: VehicleLamps): void;
  beacon?: [string, string];
}

/** Assemble a four- (or more-) wheeled vehicle: baked body, wheel pivots, lamps. */
export function assembleCar(b: CarBuild): THREE.Group {
  const root = new THREE.Group();
  root.name = b.id;
  root.add(staticPart(`${b.id}|${Object.values(b.colors).join(',')}|body`, b.statics));
  const wheels: WheelPart[] = [];
  for (const w of b.wheels) {
    const spin = new THREE.Group();
    spin.add(roadWheel(w.spec, w.x > 0 ? 1 : -1, w.rim));
    wheels.push(mountWheel(root, spin, w.spec.r, w.x, w.z, w.steer));
  }
  root.userData.wheels = wheels;
  const lamps = vehicleLamps(b.beacon);
  const k = new Kit();
  b.lamps(k, lamps);
  root.add(k.g);
  const rear = wheels[wheels.length - 1];
  hookLamps(root, [k.g], lamps, rear.spin, rear.radius);
  return root;
}

/** Run the lamp hook on the first lens found (never culled: it is tiny and must run every frame). */
export function hookLamps(root: THREE.Object3D, groups: THREE.Object3D[], lamps: VehicleLamps, spin: THREE.Object3D, radius: number): THREE.Object3D['onBeforeRender'] | null {
  let target: THREE.Mesh | null = null;
  for (const g of groups) {
    g.traverse((o) => {
      if (!target && (o as THREE.Mesh).isMesh) target = o as THREE.Mesh;
    });
  }
  if (!target) return null;
  (target as THREE.Mesh).frustumCulled = false;
  return driveLamps(root, target, lamps, spin, radius);
}

/** Emergency light bar: alternating beacon segments on a dark base, centred at (x, y = base bottom, z). */
export function lightBar(k: Kit, l: VehicleLamps, y: number, z: number, w: number, d = 0.24): void {
  k.rbox(w, 0.05, d, 0.02, VM.plastic(), 0, y, z);
  const n = 4;
  const seg = (w - 0.06) / n;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + 0.03 + seg * (i + 0.5);
    k.rbox(seg - 0.02, 0.09, d - 0.04, 0.03, x > 0 ? l.beaconA! : l.beaconB!, x, y + 0.04, z);
  }
}
