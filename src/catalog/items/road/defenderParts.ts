/**
 * Running gear and the driver's door of the Defender: 20" five split-spoke wheels on 255/60 R20 tyres,
 * brake discs and calipers (363 / 350 mm discs of the D300), and the front door on its hinge.
 */
import * as THREE from 'three';
import { Kit, M } from '../../kit';
import type { WheelPart } from '../../types';
import { VM, latheX, memo, roadWheel, staticPart } from '../_vehicleParts';
import { WHEEL } from './defenderSpec';

/** satin dark grey of the wheels and the machined spoke faces */
export function wheelPaint() {
  return memo('defender:wheelGrey', () => {
    const m = new THREE.MeshPhysicalMaterial({ color: 0x3a3d41, metalness: 0.62, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.12 });
    m.name = 'defender|wheelGrey';
    return m;
  });
}
function machined() {
  return memo('defender:machined', () => {
    const m = new THREE.MeshPhysicalMaterial({ color: 0xc4c8cc, metalness: 1, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.06 });
    m.name = 'defender|machined';
    return m;
  });
}

interface SpokeStation {
  /** radius */
  r: number;
  /** tangential offset of the spoke's centre line (m) */
  off: number;
  /** width */
  w: number;
  /** axial position of the outer face */
  x: number;
  /** depth behind the face */
  d: number;
}

/** One spoke as a strip of chamfered sections: the outer face in `face`, the flanks in `flank`. */
function spoke(k: Kit, a: number, st: SpokeStation[], face: THREE.Material, flank: THREE.Material) {
  const c = Math.cos(a),
    s = Math.sin(a);
  // point at radius r, tangential offset t, axial x -> (x, y, z) with the spoke along angle a in the YZ plane
  const P = (r: number, t: number, x: number): [number, number, number] => [x, r * c - t * s, r * s + t * c];
  const fv: number[] = [],
    fi: number[] = [],
    sv: number[] = [],
    si: number[] = [];
  const ch = 0.004;
  st.forEach((q, j) => {
    const h = q.w / 2;
    // face: two corners inset by the chamfer
    fv.push(...P(q.r, q.off - h + ch, q.x), ...P(q.r, q.off + h - ch, q.x));
    // flank ring: back-left, chamfer-left, (face corners), chamfer-right, back-right
    sv.push(
      ...P(q.r, q.off - h, q.x - q.d),
      ...P(q.r, q.off - h, q.x - ch),
      ...P(q.r, q.off - h + ch, q.x),
      ...P(q.r, q.off + h - ch, q.x),
      ...P(q.r, q.off + h, q.x - ch),
      ...P(q.r, q.off + h, q.x - q.d),
    );
    if (!j) return;
    const f = j * 2;
    fi.push(f - 2, f - 1, f + 1, f - 2, f + 1, f);
    const b = j * 6;
    for (const u of [0, 1, 3, 4]) si.push(b - 6 + u, b + u, b - 5 + u, b + u, b + u + 1, b - 5 + u);
  });
  for (const [v, i, m] of [
    [fv, fi, face],
    [sv, si, flank],
  ] as const) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(i);
    g.computeVertexNormals();
    k.geo(g, m);
  }
}

/** 255/60 R20 all-season tyre: tall rounded sidewall, square shoulder, four grooves (axle = X, outward +X) */
export function tyreGeo() {
  return memo('defender:tyre', () => {
    const { r, w, rimR: rim } = WHEEL;
    const hw = w / 2;
    const profile: Array<[number, number]> = [
      [rim + 0.004, -hw * 0.84],
      [rim + 0.028, -hw * 0.97],
      [r - 0.075, -hw],
      [r - 0.034, -hw * 0.965],
      [r - 0.013, -hw * 0.89],
      [r - 0.002, -hw * 0.78],
      [r, -hw * 0.72],
    ];
    for (const g of [-0.064, -0.022, 0.022, 0.064]) profile.push([r, g - 0.005], [r - 0.008, g - 0.004], [r - 0.008, g + 0.004], [r, g + 0.005]);
    profile.push(
      [r, hw * 0.72],
      [r - 0.002, hw * 0.78],
      [r - 0.013, hw * 0.89],
      [r - 0.034, hw * 0.965],
      [r - 0.075, hw],
      [rim + 0.03, hw * 0.985],
      [rim + 0.016, hw * 0.94],
      [rim + 0.004, hw * 0.87],
    );
    return latheX(profile, 64);
  });
}

/** staggered shoulder lugs, a little proud of the shoulder */
export function lugs(k: Kit, n = 44) {
  const { r, w } = WHEEL;
  const hw = w / 2;
  const lug = memo('defender:lug', () => new THREE.BoxGeometry(0.026, 0.016, 0.034));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    for (const sx of [-1, 1]) {
      const off = (i % 2 ? 0.006 : -0.004) * sx;
      const m = k.geo(lug, VM.tire(), sx * (hw * 0.86 + off), (r - 0.019) * Math.cos(a), (r - 0.019) * Math.sin(a));
      m.rotation.x = -a + Math.PI / 2;
      m.rotation.z = sx * 0.55;
    }
  }
}

/** The near wheel (tyre with sidewall and tread, split-spoke rim, hub); outward = +X before mirroring. */
function wheelModel() {
  return staticPart('defender-wheel', () => {
    const k = new Kit();
    const { r, w, rimR: rim } = WHEEL;
    const hw = w / 2;
    const grey = wheelPaint(),
      face = machined();
    k.geo(tyreGeo(), VM.tire());
    lugs(k);
    // rim flange and barrel
    k.geo(
      latheX(
        [
          [rim + 0.005, hw * 0.87],
          [rim + 0.003, hw * 0.925],
          [rim - 0.008, hw * 0.94],
          [rim - 0.016, hw * 0.9],
          [rim - 0.02, hw * 0.6],
          [rim - 0.024, -hw * 0.72],
        ],
        64,
      ),
      grey,
    );
    k.geo(
      latheX(
        [
          [rim - 0.007, hw * 0.942],
          [rim - 0.004, hw * 0.935],
        ],
        64,
      ),
      face,
    );
    // dark backing so the brake shows between the spokes but nothing beyond it
    k.geo(new THREE.CircleGeometry(rim - 0.018, 48).rotateY(Math.PI / 2), VM.trim(), 0.006, 0, 0);
    k.geo(new THREE.CircleGeometry(rim - 0.018, 48).rotateY(-Math.PI / 2), VM.trim(), -hw * 0.7, 0, 0);
    // five split spokes: a pair joined at the hub, opening towards the rim, gently concave
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5 + Math.PI / 2;
      for (const side of [-1, 1]) {
        const st: SpokeStation[] = [0, 0.25, 0.5, 0.75, 1].map((t) => {
          const rr = 0.078 + (rim - 0.093) * t;
          return {
            r: rr,
            off: side * (0.016 + 0.022 * t ** 1.3),
            w: 0.038 - 0.01 * t,
            x: hw * (0.86 - 0.1 * Math.sin(Math.PI * t) + 0.05 * t),
            d: 0.03,
          };
        });
        spoke(k, a, st, face, grey);
      }
    }
    // hub: centre bore cap (blank), five nuts on the 120 mm circle
    k.rod([0.04, 0, 0], [hw * 0.86, 0, 0], 0.088, grey, 0.084, 40);
    k.geo(new THREE.CircleGeometry(0.084, 40).rotateY(Math.PI / 2), grey, hw * 0.86, 0, 0);
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5 + Math.PI / 2 + Math.PI / 5;
      k.rod([hw * 0.86, 0.06 * Math.cos(a), 0.06 * Math.sin(a)], [hw * 0.86 + 0.012, 0.06 * Math.cos(a), 0.06 * Math.sin(a)], 0.0105, M.chrome(), 0.0095, 6);
    }
    k.rod([hw * 0.86, 0, 0], [hw * 0.86 + 0.014, 0, 0], 0.036, VM.trim(), 0.034, 32);
    k.geo(new THREE.CircleGeometry(0.03, 32).rotateY(Math.PI / 2), face, hw * 0.86 + 0.0145, 0, 0);
    return k.g;
  });
}

/** Spin node of one wheel (near model, simpler wheel beyond 19 m). */
export function defenderWheel(side: 1 | -1) {
  const near = wheelModel();
  if (side < 0) near.rotation.y = Math.PI;
  const spin = new THREE.Group();
  spin.add(new THREE.LOD().addLevel(near, 0).addLevel(roadWheel(WHEEL, side, wheelPaint()), 19, 0.1));
  return spin;
}

/** cast-iron disc face, a little polished by the pads */
function discMat() {
  return memo('defender:disc', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x6b6e72, metalness: 0.75, roughness: 0.42 });
    m.name = 'defender|disc';
    return m;
  });
}

function near(model: THREE.Object3D, range = 18) {
  return new THREE.LOD().addLevel(model, 0).addLevel(new THREE.Group(), range, 0.1);
}

/** Ventilated discs (front 363 mm, rear 350 mm) and the calipers; rear calipers on the root named 'caliper'. */
export function defenderBrakes(root: THREE.Group, wheels: WheelPart[]) {
  wheels.forEach(({ spin, steer }, i) => {
    const side = i % 2 === 0 ? -1 : 1,
      r = steer ? 0.181 : 0.175;
    const key = side + '/' + !!steer;
    const disc = staticPart('defender-rotor' + key, () => {
      const k = new Kit();
      k.geo(new THREE.RingGeometry(0.075, r, 60).rotateY((side * Math.PI) / 2), discMat(), side * 0.035, 0, 0);
      k.geo(new THREE.RingGeometry(0.068, r - 0.004, 60).rotateY((-side * Math.PI) / 2), VM.cabin('#4a4c4f'), side * 0.009, 0, 0);
      // vented edge
      k.geo(new THREE.CylinderGeometry(r, r, 0.026, 60, 1, true).rotateZ(Math.PI / 2), VM.cabin('#5b5e61'), side * 0.022, 0, 0);
      // the hat
      k.rod([side * 0.035, 0, 0], [side * 0.05, 0, 0], 0.075, VM.cabin('#5d6064'), 0.075, 32);
      return k.g;
    });
    spin.add(near(disc));
    const clamp = near(
      staticPart('defender-caliper' + key, () => {
        const k = new Kit();
        const body = VM.cabin('#2e3033');
        k.rbox(0.048, 0.17, 0.072, 0.022, body, side * 0.046, -0.085, -r + 0.02);
        k.rbox(0.03, 0.12, 0.05, 0.012, body, side * 0.012, -0.06, -r + 0.02);
        for (const y of [-0.05, 0.04]) k.rod([side * 0.068, y, -r + 0.02], [side * 0.074, y, -r + 0.02], 0.008, VM.brushed(), 0.008, 8);
        return k.g;
      }),
    );
    clamp.name = 'caliper';
    if (steer) steer.add(clamp);
    else {
      clamp.position.copy(spin.position);
      root.add(clamp);
    }
  });
}
