/**
 * The MX-5's soft top and its two frameless door windows, raised and folded in walk mode (play state only).
 *
 * The car is built with the top folded: both fabric sections and the glass are then hidden inside the body (the
 * sections under the rear deck, the glass down in the doors), the visible cover of the stowed top stays in the shell.
 * Every moving piece is a `Kit`-style part named 'door' turning about its own local Y axis by `userData.open` radians
 * (the walk-mode 'open' action of `Interactions`), each in a frame that points that axis along the real hinge line:
 * the main bow and the roof section fold about the car's X axis, the windows wind down about lines along Z.
 * `installMx5Rig` drives the same parts from the driver's seat (U), with the same formula.
 */
import * as THREE from 'three';
import { lerpKeys, type Key } from '../_vehicleBody';
import { VM, memo, staticPart } from '../_vehicleParts';
import { roadGlass } from '../_roadDetails';
import { DOOR, openingAt, sec, topY } from './mx5Body';
import { finish, screenPoint, tube3 } from './mx5Coach';
import { Kit } from '../../kit';

const mix = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;

/** front edge (on the windscreen header), the joint between the roof and the rear section, the end on the deck */
export const TOP_Z = { front: -0.112, joint: -0.6, end: -1.06 };
/** centre line of the raised top: 1235 mm at its highest (Mazda: height with the top up) */
const CROWN: Key[] = [
  [-1.06, 0.906],
  [-1.0, 0.975],
  [-0.94, 1.043],
  [-0.86, 1.113],
  [-0.78, 1.168],
  [-0.7, 1.205],
  [-0.6, 1.226],
  [-0.48, 1.235],
  [-0.36, 1.232],
  [-0.24, 1.219],
  [-0.112, 1.193],
];
const crown = (z: number) => lerpKeys(CROWN, z);
/** the roof's edge over the side windows: this far under the crown, this far out */
const EDGE_DROP = 0.082,
  EDGE_X = 0.606;
/** the main bow's pivot (on the deck at the back of the cockpit) and the roof section's joint */
const PIVOT_A = new THREE.Vector3(0, 0.862, -1.05);
const JOINT = new THREE.Vector3(0, crown(TOP_Z.joint) - 0.02, TOP_Z.joint);

/**
 * The half section at station z: the roof's crown, its shoulder (xt, yt) and the foot of the side (xe, ye): over the
 * windows the side is only the drip edge, behind them the fabric quarters lean in from the body to the shoulder.
 */
function section(z: number): { xe: number; ye: number; xt: number; yt: number; yc: number; n: number } {
  const yc = crown(z);
  const c = sec(z);
  let xq = Math.min(0.75, Math.max(openingAt(z) + 0.02, c.xr - 0.04));
  const tail = TOP_Z.end + 0.16;
  if (z < tail) xq *= Math.sqrt(Math.max(0, 1 - ((tail - z) / (tail - TOP_Z.end)) ** 2));
  const yq = Math.min(Math.max(topY(Math.max(0, xq), z), topY(0, z)) + 0.004, yc - 0.004);
  const b = 1 - smooth(z, TOP_Z.joint - 0.06, TOP_Z.joint);
  const xt = Math.min(mix(EDGE_X, 0.53, smooth(z, TOP_Z.joint, TOP_Z.end + 0.02) * b), Math.max(0, xq - 0.015 * b) + EDGE_X * (1 - b));
  const yt = Math.max(yc - EDGE_DROP, mix(yc - EDGE_DROP, yq + 0.62 * (yc - yq), b));
  return { xe: mix(EDGE_X + 0.004, xq, b), ye: mix(yt - 0.014, yq, b), xt, yt, yc, n: 4.2 };
}

/** share of the half section (from the centre) that is the roof; the rest is the side down to its foot */
const CAP = 0.62;

/** a point of the raised top: station z, across u ∈ [−1, 1] (foot to foot) */
function topPoint(z: number, u: number, inset = 0): THREE.Vector3 {
  const { xe, ye, xt, yt, yc, n } = section(z);
  const a = Math.abs(u);
  let x: number, y: number;
  if (a <= CAP) {
    const phi = ((a / CAP) * Math.PI) / 2;
    x = xt * Math.sin(phi) ** (2 / n);
    y = yt + (yc - yt) * Math.cos(phi) ** (2 / n);
  } else {
    const t = (a - CAP) / (1 - CAP);
    // a slightly full fabric side
    x = mix(xt, xe, t) + 0.012 * Math.sin(Math.PI * t) * Math.min(1, (xe - xt) / 0.05);
    y = mix(yt, ye, t);
  }
  return new THREE.Vector3(Math.sign(u) * Math.max(0, x - inset), y - inset, z);
}

/** a grid over stations z0..z1 and u0..u1 (offset along the outward normal by `lift`), relative to `origin` */
function grid(z0: number, z1: number, u0: number, u1: number, nz: number, nu: number, origin: THREE.Vector3, inset = 0, inward = false) {
  const pos: number[] = [],
    idx: number[] = [];
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nu; i++) {
      const p = topPoint(mix(z0, z1, j / nz), mix(u0, u1, i / nu), inset).sub(origin);
      pos.push(p.x, p.y, p.z);
      if (i && j) {
        const a = j * (nu + 1) + i;
        if (inward) idx.push(a - nu - 2, a - 1, a, a - nu - 2, a, a - nu - 1);
        else idx.push(a - nu - 2, a, a - 1, a - nu - 2, a - nu - 1, a);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const lining = () =>
  memo('mx5:headliner', () => Object.assign(new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.96 }), { name: 'mx5|headliner' }));

/** one fabric section (outer skin, headliner, edge seals), in its raised pose relative to `origin` */
function fabric(z0: number, z1: number, origin: THREE.Vector3, studio: boolean, rear: boolean): THREE.Object3D {
  const k = new Kit();
  const f = finish();
  const nz = Math.max(4, Math.round((Math.abs(z1 - z0) / 0.04) * (studio ? 1.6 : 1)));
  const nu = studio ? 40 : 26;
  k.geo(grid(z0, z1, -1, 1, nz, nu, origin), VM.softtop());
  k.geo(grid(z0, z1, -1, 1, nz, nu, origin, 0.012, true), lining());
  const line = (z: number, inset: number) => Array.from({ length: 25 }, (_, i) => topPoint(z, -1 + i / 12, inset).sub(origin));
  if (!rear) {
    // the header bow along the front edge, with its latch handles
    tube3(k, line(z0 + 0.012, 0.004), 0.013, f.satin, 10);
    for (const s of [-1, 1]) {
      const p = topPoint(z0 + 0.03, s * 0.55, 0.016).sub(origin);
      k.rbox(0.05, 0.016, 0.04, 0.006, f.satin, p.x, p.y - 0.012, p.z - 0.005);
    }
    // the bow at the joint and the drip edge over each window
    tube3(k, line(z1 + 0.008, 0.003), 0.006, VM.softtop(), 8);
    for (const s of [-1, 1])
      tube3(k, Array.from({ length: 12 }, (_, i) => topPoint(mix(z0, z1, i / 11), s, -0.002).sub(origin)), 0.007, f.satin, 6);
  } else {
    // rear window: glass a little proud of the fabric, a black bonded frame round it
    const [wz0, wz1, wu] = [-0.775, -0.945, 0.3];
    k.geo(grid(wz0, wz1, -wu, wu, 10, 16, origin, -0.003), roadGlass());
    k.geo(grid(wz0, wz1, -wu, wu, 10, 16, origin, -0.0015), f.gloss);
    const frame: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) frame.push(topPoint(wz0, -wu + (2 * wu * i) / 12, -0.004).sub(origin));
    for (let i = 1; i <= 8; i++) frame.push(topPoint(mix(wz0, wz1, i / 8), wu, -0.004).sub(origin));
    for (let i = 11; i >= 0; i--) frame.push(topPoint(wz1, -wu + (2 * wu * i) / 12, -0.004).sub(origin));
    for (let i = 7; i >= 0; i--) frame.push(topPoint(mix(wz0, wz1, i / 8), -wu, -0.004).sub(origin));
    tube3(k, frame, 0.008, f.gloss, 6);
    // the rubber seal where the fabric meets the body
    for (const s of [-1, 1])
      tube3(k, Array.from({ length: 18 }, (_, i) => topPoint(mix(z0, z1 + 0.004, i / 17), s * 0.995, -0.004).sub(origin)), 0.006, f.satin, 6);
  }
  return k.g;
}

/* ------------------------------------------------------------------ door windows */

/** glass plane: half width x at height y (frameless, leaning in like the ND's) */
const glassX = (y: number) => 0.755 - (y - 0.85) * 0.385;
const GLASS_BOTTOM = 0.82;
/** raised → lowered: the glass turns upright as it winds down into the door (rigid: about a line along Z) */
function windowMotion() {
  const a = new THREE.Vector2(glassX(GLASS_BOTTOM), GLASS_BOTTOM),
    b = new THREE.Vector2(glassX(1.152), 1.152);
  const len = a.distanceTo(b);
  const a2 = new THREE.Vector2(0.779, 0.455),
    b2 = new THREE.Vector2(0.779, 0.455 + len);
  const ang = Math.atan2(b2.y - a2.y, b2.x - a2.x) - Math.atan2(b.y - a.y, b.x - a.x);
  // centre of the rotation taking a → a2 and b → b2
  const c = new THREE.Vector2();
  const cos = Math.cos(ang),
    sin = Math.sin(ang);
  // a2 = c + R(a − c)  ⇒  (I − R) c = a2 − R a
  const ra = new THREE.Vector2(cos * a.x - sin * a.y, sin * a.x + cos * a.y);
  const rhs = a2.clone().sub(ra);
  const m00 = 1 - cos,
    m01 = sin,
    m10 = -sin,
    m11 = 1 - cos;
  const det = m00 * m11 - m01 * m10;
  c.set((rhs.x * m11 - m01 * rhs.y) / det, (m00 * rhs.y - m10 * rhs.x) / det);
  return { centre: c, angle: ang };
}

/** the door glass outline (z, y) in its raised pose */
function windowOutline(): [number, number][] {
  const out: [number, number][] = [];
  const rearZ = DOOR[0] + 0.004;
  out.push([rearZ, GLASS_BOTTOM]);
  // bottom edge forwards (hidden in the door), then up the A-pillar, along the roof edge, down the back
  const pillar = Array.from({ length: 9 }, (_, i) => screenPoint(1, 0.08 + (0.92 * i) / 8));
  out.push([pillar[0].z - 0.03, GLASS_BOTTOM]);
  for (const p of pillar) out.push([p.z - 0.03, p.y - 0.004]);
  const zTop = pillar[pillar.length - 1].z - 0.03;
  for (let i = 1; i <= 10; i++) {
    const z = mix(zTop, rearZ, i / 10);
    out.push([z, crown(z) - EDGE_DROP - 0.006]);
  }
  return out;
}

function windowGlass(side: number, pivot: THREE.Vector3): THREE.Object3D {
  const k = new Kit();
  const outline = windowOutline();
  const tris = THREE.ShapeUtils.triangulateShape(
    outline.map(([z, y]) => new THREE.Vector2(z, y)),
    [],
  );
  const pos: number[] = [];
  for (const [z, y] of outline) pos.push(side * glassX(y) - pivot.x, y - pivot.y, z - pivot.z);
  const idx: number[] = [];
  for (const [a, b, c] of tris) side > 0 ? idx.push(a, c, b) : idx.push(a, b, c);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the glass faces out; a faint tint seen from inside
  k.geo(g, roadGlass());
  const inner = g.clone();
  const ix = inner.index!.array as Uint16Array | Uint32Array;
  for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  inner.computeVertexNormals();
  k.geo(inner, roadGlass());
  return k.g;
}

/* ------------------------------------------------------------------ parts */

/** a part turning about `axis` ('x' or 'z') through `at` by `open` radians from its rest (folded) pose */
function hingedPart(at: THREE.Vector3, axis: 'x' | 'z', open: number, content: THREE.Object3D): THREE.Group {
  const frame = axis === 'x' ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2) : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const part = new THREE.Group();
  part.name = 'mx5-top';
  part.userData = { part: 'door', open };
  part.position.copy(at);
  part.quaternion.copy(frame).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -open));
  part.userData.restQ = part.quaternion.clone();
  const inner = new THREE.Group();
  inner.quaternion.copy(frame).invert();
  inner.add(content);
  part.add(inner);
  return part;
}

export interface SoftTop {
  /** every moving piece (rest pose = folded) */
  parts: THREE.Group[];
  /** 0 = folded, 1 = raised (the pose shown) */
  pose(open: number): void;
  /** the pose the parts are in now (0..1), read back from the main bow */
  current(): number;
}

/** Build the top and the windows onto `root` (the driver's window into the door `hinge`). */
export function softTop(root: THREE.Object3D, hinge: THREE.Object3D, studio: boolean): SoftTop {
  const key = 'mx5:top|' + studio;
  const rear = staticPart(key + '|rear', () => fabric(TOP_Z.joint, TOP_Z.end, PIVOT_A, studio, true));
  const front = staticPart(key + '|front', () => fabric(TOP_Z.front, TOP_Z.joint, JOINT, studio, false));
  // the main bow flips back over the deck into the body; the roof folds back onto it
  const a = hingedPart(PIVOT_A, 'x', Math.PI, rear);
  const b = hingedPart(JOINT.clone().sub(PIVOT_A), 'x', Math.PI, front);
  (a.children[0] as THREE.Group).add(b);
  root.add(a);
  const { centre, angle } = windowMotion();
  const windows = [1, -1].map((s) => {
    const pivot = new THREE.Vector3(s * centre.x, centre.y, 0);
    const glass = staticPart(key + '|window' + s, () => windowGlass(s, pivot));
    const w = hingedPart(pivot, 'z', -s * angle, glass);
    if (s > 0) {
      w.position.sub(hinge.position);
      hinge.add(w);
    } else root.add(w);
    return w;
  });
  const parts = [a, b, ...windows];
  const spin = new THREE.Quaternion();
  const AY = new THREE.Vector3(0, 1, 0);
  return {
    parts,
    pose(open: number) {
      for (const p of parts) p.quaternion.copy(p.userData.restQ).multiply(spin.setFromAxisAngle(AY, (p.userData.open as number) * open));
    },
    current() {
      const d = (a.userData.restQ as THREE.Quaternion).clone().invert().multiply(a.quaternion);
      return THREE.MathUtils.clamp((2 * Math.acos(Math.min(1, Math.abs(d.w)))) / Math.PI, 0, 1);
    },
  };
}
