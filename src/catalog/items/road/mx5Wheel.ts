/**
 * MX-5 (ND2) wheels and brakes: 205/45 R17 tyres on 7J × 17 ten-spoke (five pairs) gunmetal alloys with a
 * 4 × 100 mm hub, 280 mm discs front (ventilated) and rear behind single-piston floating calipers.
 * Axle along X, the outer face towards +X (mirrored for the other side).
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import type { WheelPart } from '../../types';
import { VM, latheX, memo, roadWheel, staticPart, type WheelSpec } from '../_vehicleParts';

export const MX5_WHEEL: WheelSpec = { r: (17 * 0.0254) / 2 + 0.45 * 0.205, w: 0.205, rimR: (17 * 0.0254) / 2, style: 'alloy10' };

function gunmetal() {
  const m = memo('mx5:gunmetal', () => new THREE.MeshPhysicalMaterial({ color: 0x3b3e43, metalness: 0.82, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.1 }));
  m.name = 'mx5|gunmetal';
  return m;
}

function near(model: THREE.Object3D, range = 18) {
  return new THREE.LOD().addLevel(model, 0).addLevel(new THREE.Group(), range, 0.1);
}

export function mx5Wheel(side: 1 | -1, spec = MX5_WHEEL) {
  const { r: radius, w: width, rimR: rim } = spec;
  const assembly = staticPart('mx5-wheel', () => {
    const k = new Kit(),
      hw = width / 2;
    const metal = gunmetal();
    // tyre: rounded shoulders, a slightly bulged sidewall with a rim protector rib, four tread grooves
    const profile: [number, number][] = [
      [rim + 0.004, -hw * 0.84],
      [rim + 0.018, -hw * 0.95],
      [rim + 0.05, -hw * 1.0],
      [radius - 0.03, -hw * 0.99],
      [radius - 0.008, -hw * 0.9],
      [radius, -hw * 0.74],
    ];
    for (const g of [-0.052, -0.017, 0.018, 0.053])
      profile.push([radius, g - 0.0045], [radius - 0.006, g - 0.003], [radius - 0.006, g + 0.003], [radius, g + 0.0045]);
    profile.push(
      [radius, hw * 0.74],
      [radius - 0.008, hw * 0.9],
      [radius - 0.03, hw * 0.99],
      [rim + 0.05, hw * 1.0],
      [rim + 0.026, hw * 0.97],
      [rim + 0.016, hw * 1.0],
      [rim + 0.004, hw * 0.86],
    );
    k.geo(latheX(profile, 60), VM.tire());
    // rim: flange lip, barrel, a dark well behind the spokes
    k.geo(
      latheX(
        [
          [rim + 0.006, hw * 0.86],
          [rim + 0.004, hw * 0.92],
          [rim - 0.006, hw * 0.9],
          [rim - 0.012, hw * 0.8],
          [rim - 0.016, -hw * 0.75],
        ],
        60,
      ),
      metal,
    );
    k.geo(new THREE.CircleGeometry(rim - 0.01, 48).rotateY(Math.PI / 2), VM.trim(), -hw * 0.2, 0, 0);
    // ten spokes in five V pairs, dished out towards the rim
    const spokes: number[] = [],
      idx: number[] = [];
    const stations = 7;
    for (let p = 0; p < 5; p++) {
      const base = (p * 2 * Math.PI) / 5;
      for (const branch of [-1, 1]) {
        const start = spokes.length / 3;
        for (let j = 0; j < stations; j++) {
          const t = j / (stations - 1);
          const r = THREE.MathUtils.lerp(0.058, rim - 0.008, t);
          const az = base + branch * (0.075 + 0.2 * t ** 1.2);
          const half = THREE.MathUtils.lerp(0.0125, 0.0105, t) + 0.006 * Math.max(0, t - 0.82) * 5;
          const face = hw * (0.66 + 0.25 * Math.sin(t * Math.PI * 0.62)) + 0.004;
          const depth = 0.024 - 0.008 * t;
          for (const [a, d] of [
            [-1, -depth],
            [-1, 0],
            [1, 0],
            [1, -depth],
          ]) {
            const v = a * half * (1 - 0.15 * (d === 0 ? 1 : 0));
            spokes.push(face + d, r * Math.cos(az) - v * Math.sin(az), r * Math.sin(az) + v * Math.cos(az));
          }
          if (j)
            for (let u = 0; u < 3; u++) {
              const q = start + j * 4 + u;
              idx.push(q - 4, q, q - 3, q, q + 1, q - 3);
            }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(spokes, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    k.geo(g, metal);
    // hub: a raised boss, 4 lug nuts on the 100 mm circle, a blank centre cap
    k.geo(latheX([[0, hw * 0.74], [0.07, hw * 0.72], [0.074, hw * 0.62], [0.06, hw * 0.55]], 40), metal);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      k.geo(new THREE.CylinderGeometry(0.0085, 0.0095, 0.016, 6).rotateZ(Math.PI / 2), VM.brushed(), hw * 0.75 + 0.006, 0.05 * Math.cos(a), 0.05 * Math.sin(a));
    }
    k.geo(latheX([[0, hw * 0.79], [0.026, hw * 0.785], [0.029, hw * 0.75]], 32), VM.cabin('#16181b'));
    k.geo(new THREE.TorusGeometry(0.028, 0.0018, 6, 32).rotateY(Math.PI / 2), VM.brushed(), hw * 0.765, 0, 0);
    return k.g;
  });
  if (side < 0) assembly.rotation.y = Math.PI;
  const spin = new THREE.Group();
  spin.add(new THREE.LOD().addLevel(assembly, 0).addLevel(roadWheel(spec, side, gunmetal()), 19, 0.1));
  return spin;
}

/** discs on the spinning hubs, calipers on the uprights (behind the axle) */
export function mx5Brakes(root: THREE.Group, wheels: WheelPart[]) {
  wheels.forEach(({ spin, steer }, i) => {
    const side = i % 2 === 0 ? -1 : 1,
      front = !!steer,
      r = 0.14;
    const key = side + '/' + front;
    const disc = staticPart('mx5-rotor' + key, () => {
      const k = new Kit();
      k.geo(new THREE.RingGeometry(0.075, r, 56).rotateY((side * Math.PI) / 2), VM.brushed(), side * 0.03, 0, 0);
      if (front) k.geo(new THREE.RingGeometry(0.075, r, 40).rotateY((-side * Math.PI) / 2), VM.brushed(), side * 0.008, 0, 0);
      k.geo(new THREE.CylinderGeometry(0.072, 0.072, 0.03, 28).rotateZ(Math.PI / 2), VM.cabin('#3a3b3e'), side * 0.02, 0, 0);
      for (let n = 0; n < 4; n++) {
        const a = (n * Math.PI) / 2 + Math.PI / 4;
        k.geo(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 6).rotateZ(Math.PI / 2), VM.brushed(), side * 0.05, 0.05 * Math.cos(a), 0.05 * Math.sin(a));
      }
      return k.g;
    });
    spin.add(near(disc));
    const clamp = near(
      staticPart('mx5-caliper' + key, () => {
        const k = new Kit(),
          dark = VM.cabin('#202226');
        k.rbox(0.05, front ? 0.13 : 0.11, 0.062, 0.02, dark, side * 0.035, -(front ? 0.065 : 0.055), -r + 0.022);
        k.rbox(0.03, 0.05, 0.03, 0.01, dark, side * 0.06, -0.025, -r + 0.03);
        k.box(0.006, 0.006, 0.04, VM.brushed(), side * 0.062, 0.035, -r + 0.02);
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
