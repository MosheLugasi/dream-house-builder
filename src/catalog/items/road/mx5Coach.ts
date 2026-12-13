/**
 * Exterior trim of the MX-5 (ND2): the wide pentagonal grille mouth, the narrow headlamps set into the tops
 * of the wings, the slim round-ended tail lamps, twin exhausts, panel gaps, door mirrors and handles, the
 * raked windscreen with its black frame, the roll hoops and the soft top stowed under its cover.
 *
 * Most pieces are laid onto the skin by projecting a 2D outline along a view direction (front, rear, side,
 * top or an oblique ray), so they follow the sculpted surface exactly. Frame and dimensions: `mx5Body.ts`.
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit, M } from '../../kit';
import { VM, memo } from '../_vehicleParts';
import {
  ARCH_R,
  ARCH_Y,
  DOOR,
  DOOR_BOTTOM,
  OPEN_F,
  ZA_F,
  ZA_R,
  ZF,
  ZR,
  castOnto,
  frontZ,
  openingAt,
  rearZ,
  sAtY,
  sRange,
  sec,
  sideX,
  skinNormal,
  skinPoint,
  topY,
} from './mx5Body';

export type XY = [number, number];
export type XYZ = [number, number, number];
type Mat = THREE.Material;
type At = (a: number, b: number) => XYZ;
const mix = THREE.MathUtils.lerp;

/* ------------------------------------------------------------------ finishes */

export function finish() {
  const gloss = memo(
    'mx5:gloss',
    () => new THREE.MeshPhysicalMaterial({ color: 0x07090c, roughness: 0.18, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
  );
  gloss.name = 'mx5|gloss';
  const satin = memo('mx5:satin', () => new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5, metalness: 0.1 }));
  satin.name = 'mx5|satin';
  const seam = memo('mx5:seam', () => new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8 }));
  seam.name = 'mx5|seam';
  const chrome = memo('mx5:chrome', () => new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.1, metalness: 1 }));
  chrome.name = 'mx5|chrome';
  const housing = memo('mx5:housing', () => new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.3, metalness: 0.6 }));
  housing.name = 'mx5|housing';
  const lens = memo(
    'mx5:lens',
    () =>
      new THREE.MeshPhysicalMaterial({
        color: 0xf2f6fa,
        roughness: 0.03,
        metalness: 0,
        transparent: true,
        opacity: 0.22,
        clearcoat: 1,
        depthWrite: false,
      }),
  );
  lens.name = 'mx5|lens';
  const redLens = memo(
    'mx5:redLens',
    () => new THREE.MeshPhysicalMaterial({ color: 0x5e0509, roughness: 0.08, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 }),
  );
  redLens.name = 'mx5|redLens';
  const grille = memo('mx5:grille', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, map: honeycomb(), roughness: 0.45, metalness: 0.2 });
    m.name = 'mx5|grille';
    return m;
  });
  return { gloss, satin, seam, chrome, housing, lens, redLens, grille };
}

/** A small tile of the ND2's black mesh grille (rhombic cells with lighter rims), repeated across the mouth. */
function honeycomb(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n,
        v = (j + 0.5) / n;
      // distance to the nearest rhombus centre on a staggered lattice
      const d = Math.min(...[[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => Math.abs(u - a) * 1.25 + Math.abs(v - b)));
      const rim = THREE.MathUtils.smoothstep(d, 0.34, 0.44);
      const c = Math.round(Math.min(255, 3.5 * (10 + 62 * rim - 12 * (1 - rim) * (1 - d))));
      data.set([c, c, c + 3, 255], (j * n + i) * 4);
    }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------------ projections */

/** front view (x, y) → nose, lifted h along +z */
export const onFront =
  (s: number, h = 0): At =>
  (x, y) => [s * x, y, frontZ(x, y) + h];
/** rear view (x, y) → tail, lifted h along −z */
export const onRear =
  (s: number, h = 0): At =>
  (x, y) => [s * x, y, rearZ(x, y) - h];
/** side view (z, y) → body side */
export const onSide =
  (s: number, h = 0): At =>
  (z, y) => [s * (sideX(z, y) + h), y, z];
/** top view (x, z) → bonnet, wing tops, deck */
export const onTop =
  (s: number, h = 0): At =>
  (x, z) => [s * x, topY(x, z) + h, z];
/** an oblique ray: (a, b) on the plane z = z0 (front, dir < 0) or z = z0 (rear), cast along `d` */
export function onRay(s: number, z0: number, d: THREE.Vector3, h = 0): At {
  const o = new THREE.Vector3();
  return (a, b) => {
    o.set(a, b, z0);
    const p = castOnto(o, d) ?? o.clone().addScaledVector(d, 0.3);
    p.addScaledVector(d, -h);
    return [s * p.x, p.y, p.z];
  };
}

/**
 * A flat 2D outline laid on the body through `at`: sliced into strips at its vertices and subdivided to
 * `step`, so the patch follows the curvature. `toward` = direction to the viewer (fixes the winding).
 */
export function patchGeo(poly: XY[], at: At, toward: THREE.Vector3, step = 0.018, uvScale = 0): THREE.BufferGeometry {
  const cuts = [...new Set(poly.map((p) => p[0]))].sort((a, b) => a - b);
  const xs: number[] = [];
  for (let i = 0; i < cuts.length; i++) {
    if (i) {
      const n = Math.ceil((cuts[i] - cuts[i - 1]) / step);
      for (let k = 1; k < n; k++) xs.push(mix(cuts[i - 1], cuts[i], k / n));
    }
    xs.push(cuts[i]);
  }
  const pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1],
      b = xs[i],
      m = (a + b) / 2;
    if (b - a < 1e-6) continue;
    const edges = poly
      .flatMap(([x, y], j) => {
        const [u, v] = poly[(j + 1) % poly.length];
        return x < m !== u < m ? [(q: number) => mix(y, v, (q - x) / (u - x))] : [];
      })
      .sort((l, r) => l(m) - r(m));
    for (let e = 0; e + 1 < edges.length; e += 2) {
      const lo = edges[e],
        hi = edges[e + 1];
      const rows = Math.max(1, Math.ceil(Math.max(hi(a) - lo(a), hi(b) - lo(b)) / step));
      const base = pos.length / 3;
      for (const x of [a, b])
        for (let r = 0; r <= rows; r++) {
          const y = mix(lo(x), hi(x), r / rows);
          pos.push(...at(x, y));
          uv.push(x * uvScale, y * uvScale);
        }
      for (let r = 0; r < rows; r++) {
        const p = base + r,
          q = base + rows + 1 + r;
        idx.push(p, q, q + 1, p, q + 1, p + 1);
      }
    }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g = mergeVertices(g, 1e-6);
  g.computeVertexNormals();
  // wind towards the viewer
  const n = g.getAttribute('normal');
  let dot = 0;
  for (let i = 0; i < n.count; i++) dot += n.getX(i) * toward.x + n.getY(i) * toward.y + n.getZ(i) * toward.z;
  if (dot < 0) {
    const ix = g.index!.array as Uint32Array | Uint16Array;
    for (let i = 0; i < ix.length; i += 3) {
      const t = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = t;
    }
    g.computeVertexNormals();
  }
  return g;
}

export function patch(k: Kit, poly: XY[], at: At, toward: THREE.Vector3, mat: Mat, step = 0.018, uvScale = 0) {
  const m = k.geo(patchGeo(poly, at, toward, step, uvScale), mat);
  m.castShadow = false;
  return m;
}

/** a thin round bar along a 2D path laid on the body */
export function trace(k: Kit, points: XY[], at: At, r: number, mat: Mat, closed = false, density = 0.025) {
  const path: THREE.Vector3[] = [];
  const pts = closed ? [...points, points[0]] : points;
  for (let j = 0; j < pts.length; j++) {
    if (!j) {
      path.push(new THREE.Vector3(...at(...pts[0])));
      continue;
    }
    const [x, y] = pts[j - 1],
      [u, v] = pts[j];
    const n = Math.max(1, Math.ceil(Math.hypot(u - x, v - y) / density));
    for (let i = 1; i <= n; i++) path.push(new THREE.Vector3(...at(mix(x, u, i / n), mix(y, v, i / n))));
  }
  return tube3(k, path, r, mat);
}

/** Tessellation of the trim: coarse in the game, fine for the studio GLB (set while a shell is built). */
export const detail = { fine: false };

export function tube3(k: Kit, path: THREE.Vector3[], r: number, mat: Mat, radial = 6) {
  if (path.length < 2) return null;
  const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  const segs = detail.fine ? path.length * 2 : Math.ceil(path.length * 0.75);
  const m = k.geo(new THREE.TubeGeometry(curve, Math.max(4, segs), r, detail.fine ? radial + 2 : Math.max(4, radial - 1), false), mat);
  m.castShadow = false;
  return m;
}

const ellipse = (x: number, y: number, rx: number, ry: number, n = 24): XY[] =>
  Array.from({ length: n }, (_, i) => [x + rx * Math.cos((i / n) * Math.PI * 2), y + ry * Math.sin((i / n) * Math.PI * 2)]);
const FWD = new THREE.Vector3(0, 0, 1),
  BACK = new THREE.Vector3(0, 0, -1),
  UP = new THREE.Vector3(0, 1, 0);

/* ------------------------------------------------------------------ nose */

/** half outline of the grille mouth (x ≥ 0), front view */
export const MOUTH: XY[] = [
  [0, 0.47],
  [0.18, 0.472],
  [0.34, 0.479],
  [0.45, 0.492],
  [0.52, 0.51],
  [0.565, 0.531],
  [0.588, 0.534],
  [0.6, 0.515],
  [0.604, 0.46],
  [0.59, 0.38],
  [0.56, 0.31],
  [0.515, 0.272],
  [0.43, 0.252],
  [0.25, 0.245],
  [0, 0.243],
];
/** headlamp outline in the oblique view from ahead and above (ray `HEAD_RAY` from the plane z = ZF + 0.05) */
export const HEAD_RAY = new THREE.Vector3(0, -0.48, -0.877).normalize();
export const HEADLAMP: XY[] = [
  [0.43, 0.668],
  [0.55, 0.697],
  [0.65, 0.718],
  [0.74, 0.75],
  [0.8, 0.79],
  [0.818, 0.83],
  [0.808, 0.862],
  [0.775, 0.878],
  [0.7, 0.85],
  [0.6, 0.79],
  [0.52, 0.742],
  [0.445, 0.688],
];

export function nose(k: Kit, paint: Mat, signal: (s: number) => Mat) {
  const f = finish();
  for (const s of [-1, 1]) {
    // grille: gloss surround, the mesh, a horizontal bar for the number plate
    patch(k, MOUTH, onFront(s, 0.004), FWD, f.grille, 0.022, 34);
    trace(k, MOUTH.slice(1, -1), onFront(s, 0.006), 0.009, f.gloss);
    trace(
      k,
      MOUTH.slice(1, -1).map(([x, y]): XY => [x * 0.985, y + (y > 0.4 ? -0.004 : 0.004)]),
      onFront(s, 0.009),
      0.0035,
      f.satin,
    );
    // lower lip and the corner air curtains with the fog lamps
    patch(
      k,
      [
        [0, 0.229],
        [0.35, 0.231],
        [0.55, 0.24],
        [0.64, 0.258],
        [0.66, 0.27],
        [0.55, 0.262],
        [0.35, 0.243],
        [0, 0.241],
      ],
      onFront(s, 0.003),
      FWD,
      f.satin,
    );
    const pocket: XY[] = [
      [0.645, 0.405],
      [0.69, 0.418],
      [0.73, 0.405],
      [0.748, 0.36],
      [0.735, 0.305],
      [0.705, 0.286],
      [0.66, 0.292],
      [0.638, 0.34],
    ];
    patch(k, pocket, onFront(s, 0.003), FWD, f.gloss);
    trace(k, pocket, onFront(s, 0.005), 0.005, f.satin, true);
    for (const y of [0.325, 0.365]) trace(k, [[0.65, y], [0.735, y + 0.004]], onFront(s, 0.008), 0.004, f.satin);
    // the front indicator: a slim amber strip at the top of the pocket
    trace(k, [[0.66, 0.398], [0.7, 0.408], [0.728, 0.398]], onFront(s, 0.009), 0.0055, signal(s));
    // headlamp: black housing, chrome-lined bowls, the LED projector, the light guide and a clear cover
    const head = onRay(s, ZF + 0.05, HEAD_RAY, 0.002);
    patch(k, HEADLAMP, head, FWD, f.housing, 0.014);
    trace(k, HEADLAMP, onRay(s, ZF + 0.05, HEAD_RAY, 0.004), 0.0045, f.gloss, true);
    const inner = HEADLAMP.map(([x, y]): XY => [0.64 + (x - 0.64) * 0.88, 0.775 + (y - 0.775) * 0.7]);
    patch(k, inner, onRay(s, ZF + 0.05, HEAD_RAY, 0.005), FWD, f.chrome, 0.014);
    for (const [x, y, r] of [
      [0.73, 0.805, 0.03],
      [0.635, 0.758, 0.024],
    ] as const) {
      patch(k, ellipse(x, y, r * 1.15, r), onRay(s, ZF + 0.05, HEAD_RAY, 0.008), FWD, f.gloss, 0.01);
      patch(k, ellipse(x, y, r * 0.75, r * 0.65), onRay(s, ZF + 0.05, HEAD_RAY, 0.011), FWD, VM.lamp(), 0.01);
      trace(k, ellipse(x, y, r * 1.15, r, 18), onRay(s, ZF + 0.05, HEAD_RAY, 0.01), 0.003, f.chrome, true);
    }
    trace(
      k,
      [
        [0.45, 0.68],
        [0.55, 0.703],
        [0.65, 0.725],
        [0.74, 0.758],
        [0.8, 0.798],
      ],
      onRay(s, ZF + 0.05, HEAD_RAY, 0.009),
      0.0055,
      VM.lamp(),
    );
    patch(k, HEADLAMP, onRay(s, ZF + 0.05, HEAD_RAY, 0.016), FWD, f.lens, 0.014);
  }
  // a plain blank oval on the beak (no emblem)
  const badge: XY[] = Array.from({ length: 13 }, (_, i): XY => {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    return [0.038 * Math.cos(a), 0.506 + 0.02 * Math.sin(a)];
  });
  for (const s of [-1, 1]) patch(k, badge, onFront(s, 0.005), FWD, f.housing, 0.008);
}

/* ------------------------------------------------------------------ tail */

/** half outline of a tail lamp (x ≥ 0), rear view: a slim capsule that wraps round the corner */
export const TAIL: XY[] = [
  [0.425, 0.792],
  [0.445, 0.822],
  [0.52, 0.838],
  [0.65, 0.844],
  [0.75, 0.837],
  [0.802, 0.818],
  [0.818, 0.786],
  [0.805, 0.753],
  [0.76, 0.736],
  [0.65, 0.734],
  [0.52, 0.746],
  [0.45, 0.765],
];

export function tail(k: Kit, paint: Mat, signal: (s: number) => Mat) {
  const f = finish();
  for (const s of [-1, 1]) {
    patch(k, TAIL, onRear(s, 0.003), BACK, f.redLens, 0.014);
    trace(k, TAIL, onRear(s, 0.005), 0.004, f.gloss, true);
    // two round light rings (tail / brake), an amber indicator segment and the clear reversing segment
    for (const [x, y, r] of [
      [0.705, 0.788, 0.04],
      [0.578, 0.79, 0.035],
    ] as const) {
      trace(k, ellipse(x, y, r, r * 0.95, 28), onRear(s, 0.008), 0.0065, VM.tail(), true);
      patch(k, ellipse(x, y, r * 0.55, r * 0.5), onRear(s, 0.006), BACK, f.housing, 0.01);
    }
    trace(k, [[0.47, 0.774], [0.52, 0.77]], onRear(s, 0.009), 0.0055, signal(s));
    trace(k, [[0.47, 0.81], [0.52, 0.815]], onRear(s, 0.009), 0.005, VM.reverseUnit());
    // number plate recess, black diffuser with twin exhausts, reflectors
    const recess: XY[] = [
      [0, 0.545],
      [0.3, 0.545],
      [0.315, 0.53],
      [0.315, 0.41],
      [0.3, 0.395],
      [0, 0.395],
    ];
    patch(k, recess, onRear(s, 0.002), BACK, f.satin, 0.02);
    const diffuser: XY[] = [
      [0, 0.282],
      [0.52, 0.292],
      [0.62, 0.315],
      [0.66, 0.345],
      [0.6, 0.355],
      [0.5, 0.348],
      [0, 0.345],
    ];
    patch(k, diffuser, onRear(s, 0.003), BACK, f.satin, 0.02);
    for (const x of [0.12, 0.24]) trace(k, [[x, 0.285], [x, 0.343]], onRear(s, 0.006), 0.006, f.satin);
    trace(k, [[0.69, 0.4], [0.7, 0.46]], onRear(s, 0.005), 0.009, f.redLens);
    const [ex, ey] = [0.415, 0.3];
    const ez = rearZ(ex, ey);
    // the tips end flush with the valance (inside the body's length)
    k.rod([s * ex, ey, ez + 0.06], [s * ex, ey, ez - 0.006], 0.042, f.chrome, 0.044, 28);
    k.rod([s * ex, ey, ez - 0.0059], [s * ex, ey, ez - 0.007], 0.036, VM.cabin('#050505'), 0.036, 24);
    k.geo(new THREE.TorusGeometry(0.039, 0.0035, 8, 28), f.chrome, s * ex, ey, ez - 0.007);
  }
  // third brake lamp on the boot lid's lip
  for (const s of [-1, 1]) patch(k, [[0, 0.879], [0.09, 0.879], [0.09, 0.886], [0, 0.886]], onRear(s, 0.003), BACK, VM.tail(), 0.01);
}

/* ------------------------------------------------------------------ panel gaps, door hardware */

/** points along the ring at station z from height y0 up over the door top to the cockpit edge (+X half) */
function ringPath(z: number, y0: number, lift = 0.0012): THREE.Vector3[] {
  const [, , s1] = sRange(z);
  const c = sec(z);
  const s0 = sAtY(c, y0);
  const pts: THREE.Vector3[] = [];
  const n = 26;
  for (let i = 0; i <= n; i++) {
    const s = mix(s0, s1, i / n);
    pts.push(skinPoint(z, s).addScaledVector(skinNormal(z, s), lift));
  }
  return pts;
}

export function seams(k: Kit, driverDoor: boolean) {
  const f = finish();
  const r = 0.0024;
  for (const s of [-1, 1] as const) {
    // the door's front and rear shut lines and its bottom edge (the driver's are drawn on the door leaf too)
    if (s < 0 || !driverDoor)
      for (const z of DOOR) tube3(k, ringPath(z, DOOR_BOTTOM).map((p) => new THREE.Vector3(s * p.x, p.y, p.z)), r, f.seam, 5);
    if (s < 0 || !driverDoor) trace(k, [[DOOR[0] + 0.004, DOOR_BOTTOM], [DOOR[1] - 0.004, DOOR_BOTTOM]], onSide(s, 0.0012), r, f.seam);
    // bonnet: along the inner slope of each wing top, across at the cowl
    const hood: XY[] = [];
    for (let i = 0; i <= 24; i++) {
      const z = mix(0.6, 1.6, i / 24);
      hood.push([sec(z).xr * mix(0.93, 0.8, (i / 24) ** 2), z]);
    }
    trace(k, hood, onTop(s, 0.0012), r, f.seam);
    trace(
      k,
      Array.from({ length: 13 }, (_, i): XY => [hood[0][0] * (i / 12), 0.6]),
      onTop(s, 0.0012),
      r,
      f.seam,
    );
    // boot lid: across in front, along both sides, down the tail
    const lidX = 0.56;
    trace(
      k,
      Array.from({ length: 13 }, (_, i): XY => [lidX * (i / 12), -1.115]),
      onTop(s, 0.0012),
      r,
      f.seam,
    );
    const zEnd = rearZ(lidX, 0.872);
    trace(
      k,
      Array.from({ length: 16 }, (_, i): XY => [lidX, mix(-1.115, zEnd + 0.01, i / 15)]),
      onTop(s, 0.0012),
      r,
      f.seam,
    );
    trace(
      k,
      [
        [lidX, 0.87],
        [lidX, 0.852],
        [lidX * 0.9, 0.844],
        [0, 0.844],
      ],
      onRear(s, 0.0012),
      r,
      f.seam,
    );
    // front bumper to wing, behind the headlamp down to the arch
    trace(
      k,
      Array.from({ length: 10 }, (_, i): XY => [mix(1.58, ZA_F + ARCH_R + 0.01, i / 9) + 0.0, mix(0.66, 0.52, i / 9)]),
      onSide(s, 0.0012),
      r,
      f.seam,
    );
  }
}

/** pull handle near the back of a door (drawn on the door leaf for the driver) */
export function doorHandle(k: Kit, s: number, paint: Mat) {
  const f = finish();
  const z = -0.39,
    y = 0.762;
  const pocket: XY[] = ellipse(z, y, 0.085, 0.022, 24);
  patch(k, pocket, onSide(s, 0.001), new THREE.Vector3(s, 0, 0), f.satin, 0.01);
  const x = sideX(z, y);
  k.rbox(0.022, 0.02, 0.15, 0.009, paint, s * (x + 0.008), y - 0.01, z);
  k.rbox(0.008, 0.008, 0.03, 0.003, f.satin, s * (x + 0.016), y - 0.004, z - 0.055);
}

/** the door mirror head: centre (+X side) and the glass centre facing rearwards */
const MIRROR_Z = 0.395,
  MIRROR_HEAD = new THREE.Vector3(0.872, topY(0.8, MIRROR_Z) + 0.09, MIRROR_Z - 0.02);
export const MIRROR_GLASS = MIRROR_HEAD.clone().add(new THREE.Vector3(0, 0, -0.004));

/** door mirror on the door's front top corner: body-colour cap, black base and arm, glass towards the rear */
export function doorMirror(k: Kit, s: number, paint: Mat, seg = 28) {
  const f = finish();
  const z = MIRROR_Z,
    y0 = topY(0.8, z);
  const xb = 0.78;
  const h = MIRROR_HEAD;
  k.rbox(0.05, 0.03, 0.12, 0.012, f.satin, s * xb, y0 - 0.006, z);
  k.rod([s * (xb + 0.015), y0 + 0.02, z + 0.01], [s * (h.x - 0.012), y0 + 0.075, z - 0.005], 0.016, f.satin, 0.012, 10);
  const cap = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.6), 0, Math.PI * 2, 0, Math.PI / 1.7).rotateX(Math.PI / 2);
  cap.scale(0.082, 0.052, 0.062);
  const head = k.geo(cap, paint, s * h.x, h.y, h.z);
  head.rotation.y = s * 0.08;
  // black back rim and the glass facing rearwards
  const rim = k.geo(new THREE.TorusGeometry(1, 0.06, 6, seg).scale(0.082, 0.052, 1), f.satin, s * h.x, h.y, h.z - 0.002);
  rim.rotation.y = s * 0.08;
  const glass = k.geo(new THREE.CircleGeometry(1, seg).scale(0.074, 0.045, 1), M.mirror(), s * h.x, h.y, h.z - 0.003);
  glass.rotation.y = Math.PI + s * 0.08;
}

/** the driver's (+X) door shut lines and bottom edge, drawn on the door leaf */
export function doorLines(k: Kit) {
  const f = finish();
  const r = 0.0024;
  for (const z of DOOR) tube3(k, ringPath(z + (z > 0 ? -0.003 : 0.003), DOOR_BOTTOM), r, f.seam, 5);
  trace(k, [[DOOR[0] + 0.004, DOOR_BOTTOM], [DOOR[1] - 0.004, DOOR_BOTTOM]], onSide(1, 0.0012), r, f.seam);
}

/** small amber side repeater behind the front wheel and (passenger side) the fuel filler flap */
export function sideDetails(k: Kit, signal: (s: number) => Mat) {
  const f = finish();
  for (const s of [-1, 1]) {
    const rep = ellipse(0.66, 0.605, 0.028, 0.011, 20);
    patch(k, rep, onSide(s, 0.002), new THREE.Vector3(s, 0, 0), signal(s), 0.008);
    trace(k, rep, onSide(s, 0.003), 0.0022, f.satin, true);
  }
  const flap = ellipse(-0.73, 0.71, 0.062, 0.058, 30);
  trace(k, flap, onSide(-1, 0.0012), 0.0022, f.seam, true);
}

/* ------------------------------------------------------------------ windscreen, cowl, wipers */

export const SCREEN = {
  /** base and header half widths, header z and height */
  baseW: 0.69,
  topW: 0.615,
  topZ: -0.118,
  topY: 1.163,
};

/** a point of the windscreen glass: u ∈ [−1, 1] across, v ∈ [0, 1] from the base to the header */
export function screenPoint(u: number, v: number): THREE.Vector3 {
  const xb = u * SCREEN.baseW,
    zb = OPEN_F + 0.004 - 0.118 * u * u;
  const yb = topY(Math.abs(xb), zb) + 0.006;
  const xt = u * SCREEN.topW,
    zt = SCREEN.topZ - 0.075 * u * u,
    yt = SCREEN.topY - 0.016 * u * u;
  const p = new THREE.Vector3(mix(xb, xt, v), mix(yb, yt, v), mix(zb, zt, v));
  // a little convex along its height
  const bow = 0.014 * Math.sin(Math.PI * v) * (1 - 0.4 * u * u);
  return p.add(new THREE.Vector3(0, 0.62, 0.79).multiplyScalar(bow));
}

function screenGrid(u0: number, u1: number, v0: number, v1: number, nu: number, nv: number, lift = 0): THREE.BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  const n = new THREE.Vector3(0, 0.62, 0.79);
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const p = screenPoint(mix(u0, u1, i / nu), mix(v0, v1, j / nv)).addScaledVector(n, lift);
      pos.push(p.x, p.y, p.z);
      if (i && j) {
        const a = j * (nu + 1) + i;
        idx.push(a - nu - 2, a, a - 1, a - nu - 2, a - nu - 1, a);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function flipped(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ix = g.index!.array as Uint16Array | Uint32Array;
  for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  g.computeVertexNormals();
  return g;
}

export function windscreen(k: Kit, glass: Mat, tint: Mat) {
  const f = finish();
  k.geo(screenGrid(-1, 1, 0, 1, 28, 8), glass);
  k.geo(screenGrid(-1, 1, 0, 1, 28, 8), tint);
  // black ceramic band round the edge (inside face)
  const band = (u0: number, u1: number, v0: number, v1: number) => {
    k.geo(screenGrid(u0, u1, v0, v1, 14, 2, -0.002), f.satin);
    k.geo(flipped(screenGrid(u0, u1, v0, v1, 14, 2, -0.0025)), f.satin);
  };
  band(-1, 1, 0, 0.09);
  band(-1, 1, 0.9, 1);
  band(-1, -0.93, 0.09, 0.9);
  band(0.93, 1, 0.09, 0.9);
  // A-pillars, the header with its two roof latches, the rubber seal along the base
  for (const s of [-1, 1]) {
    const pillar = Array.from({ length: 10 }, (_, i) => screenPoint(s, i / 9).add(new THREE.Vector3(s * 0.012, 0.004, -0.008)));
    tube3(k, pillar, 0.022, f.gloss, 10);
    const top = screenPoint(s * 0.62, 1);
    k.rbox(0.07, 0.02, 0.05, 0.008, f.satin, top.x, top.y - 0.03, top.z - 0.05);
  }
  const header = Array.from({ length: 21 }, (_, i) => screenPoint(-1 + i / 10, 1).add(new THREE.Vector3(0, 0.008, -0.02)));
  tube3(k, header, 0.024, f.gloss, 10);
  const seal = Array.from({ length: 21 }, (_, i) => screenPoint(-1 + i / 10, 0).add(new THREE.Vector3(0, 0.002, 0.004)));
  tube3(k, seal, 0.008, f.satin);
  // cowl panel and the two parked wipers
  for (const s of [-1, 1]) {
    const cowl: XY[] = [];
    for (let i = 0; i <= 10; i++) cowl.push([0.66 * (i / 10), OPEN_F + 0.012 - 0.11 * (i / 10) ** 2]);
    for (let i = 10; i >= 0; i--) cowl.push([0.66 * (i / 10), OPEN_F + 0.075 - 0.09 * (i / 10) ** 2]);
    patch(k, cowl, onTop(s, 0.002), UP, f.satin, 0.02);
    for (let j = 0; j < 9; j++) {
      const x = 0.08 + j * 0.06;
      trace(k, [[x, OPEN_F + 0.05 - 0.1 * (x / 0.66) ** 2], [x + 0.03, OPEN_F + 0.05 - 0.1 * (x / 0.66) ** 2]], onTop(s, 0.004), 0.003, f.seam);
    }
  }
  for (const [x0, len] of [
    [0.3, 0.52],
    [-0.36, 0.5],
  ] as const) {
    const a = new THREE.Vector3(x0, topY(Math.abs(x0), OPEN_F + 0.045) + 0.02, OPEN_F + 0.045);
    const b = new THREE.Vector3(x0 + len, 0, 0);
    b.y = topY(Math.min(0.66, Math.abs(b.x)), OPEN_F - 0.02) + 0.025;
    b.z = OPEN_F - 0.01 - 0.09 * (b.x / 0.66) ** 2;
    k.rod([a.x, a.y, a.z], [b.x, b.y, b.z], 0.007, f.satin, 0.005, 8);
    k.rod([a.x + len * 0.1, a.y + 0.01, a.z - 0.004], [b.x, b.y + 0.008, b.z - 0.004], 0.004, f.seam, 0.004, 6);
    k.geo(new THREE.CylinderGeometry(0.016, 0.019, 0.025, 14), f.satin, a.x, a.y - 0.008, a.z);
  }
}

/* ------------------------------------------------------------------ roll hoops, stowed soft top */

export const HOOP = { z: -0.735, top: 1.0, x: 0.325, half: 0.19 };

export function hoopsAndTop(k: Kit) {
  const f = finish();
  const top = VM.softtop();
  for (const s of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI;
      const x = s * HOOP.x + HOOP.half * Math.cos(a);
      const y = HOOP.top - 0.11 + 0.11 * Math.sin(a);
      pts.unshift(new THREE.Vector3(x, y, HOOP.z));
    }
    pts.unshift(new THREE.Vector3(s * HOOP.x + HOOP.half, 0.78, HOOP.z + 0.01));
    pts.push(new THREE.Vector3(s * HOOP.x - HOOP.half, 0.78, HOOP.z + 0.01));
    tube3(k, pts, 0.03, f.satin, 12);
    // trim cover between the hoop's legs
    k.rbox(HOOP.half * 2 - 0.02, 0.12, 0.05, 0.02, f.satin, s * HOOP.x, 0.79, HOOP.z + 0.015);
  }
  // mesh wind blocker between the hoops
  const mesh = memo(
    'mx5:windblock',
    () => new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.7, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  );
  mesh.name = 'mx5|windblock';
  k.rbox(0.24, 0.16, 0.012, 0.03, mesh, 0, 0.82, HOOP.z + 0.005);
  // the folded top lies in its well, its outer skin forming the cover from the hoops to the deck
  const cover: XY[] = [];
  const zA = HOOP.z - 0.045,
    zB = -1.07;
  for (let i = 0; i <= 18; i++) {
    const z = mix(zA, zB, i / 18);
    cover.push([Math.max(0.05, openingAt(z) - 0.004), z]);
  }
  cover.push([0, zB], [0, zA]);
  const coverAt = (s: number) => (x: number, z: number): XYZ => {
    const edge = Math.max(0.05, openingAt(z));
    const yEdge = topY(edge, z);
    const t = Math.min(1, x / edge);
    // a soft, slightly domed fabric surface sitting a little below the body edge
    return [s * x, yEdge - 0.012 + 0.018 * (1 - t * t) - 0.02 * Math.max(0, (z - (zA - 0.06)) / 0.06), z];
  };
  for (const s of [-1, 1]) {
    patch(k, cover, coverAt(s), UP, top, 0.03);
    // the stowed top's front bow and a stitched seam across
    trace(k, Array.from({ length: 11 }, (_, i): XY => [(openingAt(zA - 0.01) - 0.01) * (i / 10), zA - 0.01]), (x, z) => {
      const p = coverAt(s)(x, z);
      return [p[0], p[1] + 0.012, p[2]];
    }, 0.016, top);
    trace(k, Array.from({ length: 11 }, (_, i): XY => [(openingAt(-0.95) - 0.02) * (i / 10), -0.95]), (x, z) => {
      const p = coverAt(s)(x, z);
      return [p[0], p[1] + 0.002, p[2]];
    }, 0.0025, f.seam);
  }
}

/* ------------------------------------------------------------------ the inner lip of the cockpit opening */

/** a rolled painted edge from the opening down into the cockpit (static half; the driver's door adds its own) */
export function cockpitLip(stations: number[], from: number, to: number, side: number): THREE.BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  const rows = [0, 0.004, 0.012, 0.026, 0.05, 0.085];
  const zs = stations.filter((z) => z >= from && z <= to && openingAt(z) > 0.05);
  zs.forEach((z, i) => {
    const o = openingAt(z);
    const y = topY(o, z);
    rows.forEach((d, j) => {
      const x = o - 0.006 * Math.sin(Math.min(1, d / 0.012) * (Math.PI / 2)) - 0.004 * Math.min(1, d / 0.05);
      pos.push(side * x, y - d - (j === 0 ? 0 : 0.002), z);
    });
    if (i)
      for (let j = 0; j < rows.length - 1; j++) {
        const a = (i - 1) * rows.length + j,
          b = i * rows.length + j;
        if (side > 0) idx.push(a, b, b + 1, a, b + 1, a + 1);
        else idx.push(a, b + 1, b, a, a + 1, b + 1);
      }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export const ARCHES = { ZA_F, ZA_R, ARCH_R, ARCH_Y, ZF, ZR };
