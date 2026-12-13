import { endSweep, sideWindow } from './_coachwork';
import * as THREE from 'three';
import { Kit, M } from '../kit';
import type { WheelPart } from '../types';
import type { BodyGeo } from './_vehicleBody';
import { wingMirror } from './_vehicleCars';
import { VM, staticPart, memo, latheX, roadWheel, type WheelSpec } from './_vehicleParts';

// The outer coating reflects the sky. Inside, a lighter tint preserves road contrast.
export function roadGlass() {
  return memo('road:clearGlass', () => {
    const glass = VM.carGlass().clone();
    glass.side = THREE.FrontSide;
    glass.opacity = 0.67;
    return glass;
  });
}
export function roadPaint(color: string) {
  return memo('road:metallic|' + color, () => {
    const paint = VM.paint(color).clone();
    paint.roughness = 0.29;
    paint.clearcoatRoughness = 0.06;
    paint.metalness = Math.min(0.56, paint.metalness * 1.12);
    return paint;
  });
}
function near(model: THREE.Object3D, range = 18) {
  return new THREE.LOD().addLevel(model, 0).addLevel(new THREE.Group(), range, 0.1);
}
export function driverDoor(
  root: THREE.Group,
  body: BodyGeo,
  id: string,
  gt: boolean,
  door: [number, number],
  w: number,
  color: string,
  trim?: (k: Kit) => void,
) {
  const hinge = new THREE.Group();
  hinge.name = 'driver-hinge';
  hinge.position.set(body.sideX(door[1], 0.8), 0, door[1]);
  const leaf = staticPart((trim ? 'studio|' : '') + 'door|' + id + color, () => {
    const k = new Kit(),
      paint = roadPaint(color),
      skin = body.door!;
    k.geo(skin.paint, paint);
    k.geo(skin.glass, roadGlass());
    k.geo(skin.lining, VM.liner());
    const z = gt ? -0.47 : 0.045;
    const y = body.beltAt(z) - 0.093;
    k.rbox(0.034, 0.033, 0.16, 0.014, paint, body.sideX(z, y), y - 0.014, z);
    sideWindow(k, body, gt, 1, gt ? -0.59 : -0.066, gt ? 0.705 : 1.03);
    const mid = (door[0] + door[1]) / 2,
      span = door[1] - door[0];
    if (trim) trim(k);
    else {
      k.rbox(0.065, 0.58, span - 0.085, 0.03, VM.cabin(), 0.812, 0.293, mid);
      k.rbox(0.032, 0.146, span - 0.16, 0.016, VM.cabin('#353943'), 0.78, 0.64, mid);
      k.rbox(0.082, 0.06, 0.53, 0.025, VM.trim(), 0.75, 0.594, mid);
      k.rbox(0.022, 0.025, 0.14, 0.009, M.chrome(), 0.757, 0.736, mid + 0.22);
    }
    doorMirror(k, 1, w, gt, paint);
    return k.g;
  });
  leaf.position.copy(hinge.position).negate();
  hinge.add(leaf);
  root.add(hinge);
  return hinge;
}
export function brakes(root: THREE.Group, wheels: WheelPart[], gt: boolean) {
  wheels.forEach(({ spin, steer, radius }, i) => {
    const side = i % 2 === 0 ? -1 : 1,
      r = (gt ? 0.176 : 0.156) - (steer ? 0 : 0.012);
    const key = [gt, side, !!steer].join('/');
    const disc = staticPart('rotor' + key, () => {
      const k = new Kit();
      k.geo(new THREE.RingGeometry(0.062, r, 56).rotateY((side * Math.PI) / 2), VM.brushed(), side * 0.035, 0, 0);
      for (let i = 0; i < 30; i++) {
        const a = (i * Math.PI) / 15;
        k.geo(
          new THREE.CircleGeometry(0.0035, 6).rotateY((side * Math.PI) / 2),
          VM.trim(),
          side * 0.036,
          (r - 0.014) * Math.cos(a),
          (r - 0.014) * Math.sin(a),
        );
      }
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 0.4;
        k.geo(
          new THREE.CylinderGeometry(0.009, 0.009, 0.012, 6).rotateZ(Math.PI / 2),
          VM.brushed(),
          side * (gt ? 0.119 : 0.109),
          0.044 * Math.cos(a),
          0.044 * Math.sin(a),
        );
      }
      k.geo(
        new THREE.TorusGeometry(radius - 0.062, 0.0025, 6, 60).rotateY(Math.PI / 2),
        VM.cabin('#38393b'),
        side * (gt ? 0.127 : 0.117),
        0,
        0,
      );
      return k.g;
    });
    spin.add(near(disc));
    const clamp = near(
      staticPart('caliper' + key, () => {
        const k = new Kit();
        k.rbox(0.045, 0.146, 0.066, 0.021, VM.cabin(gt ? '#bd1d13' : '#61666b'), side * 0.048, -0.073, -r + 0.017);
        for (const y of [-0.042, 0.034]) k.box(0.008, 0.008, 0.042, VM.brushed(), side * 0.071, y, -r + 0.017);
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
export function dashboard(k: Kit, gt: boolean, z: number, y: number) {
  k.box(1.47, 0.03, 2.28, VM.cabin(), 0, 0.18, -0.14);
  const dark = VM.cabin('#181a20'),
    alloy = VM.brushed(),
    pad = VM.cabin('#292c31');
  // Firewall and the padded cowl close the sight line under the engine cover.
  k.box(1.51, 0.65, 0.045, dark, 0, 0.2, z + 0.89);
  k.rbox(1.57, 0.095, 0.39, 0.032, dark, 0, gt ? 0.833 : 0.842, z + 1.025);
  for (const side of [-1, 1]) {
    k.rbox(0.39, 0.007, 0.051, 0.003, VM.trim(), side * 0.422, gt ? 0.928 : 0.937, z + 0.987);
    for (let i = -9; i <= 9; i++) k.box(0.008, 0.003, 0.04, pad, side * 0.422 + i * 0.019, gt ? 0.935 : 0.944, z + 0.987);
  }
  k.rbox(1.59, 0.27, 0.36, 0.058, pad, 0, y + 0.14, z + 0.847);
  k.rbox(1.54, 0.115, 0.325, 0.046, dark, 0, y + 0.31, z + 0.81);
  k.rbox(1.46, 0.02, 0.02, 0.008, alloy, 0, y + 0.295, z + 0.663);
  k.rbox(0.49, 0.19, 0.164, 0.05, dark, 0.39, y + 0.259, z + 0.658);
  k.rbox(0.253, 0.24, 0.12, 0.022, dark, 0, y + 0.112, z + 0.59);
  for (const x of [-0.69, -0.23, 0.69, ...(gt ? [-0.085, 0, 0.085] : [-0.061, 0.061])]) {
    const Y = y + 0.36;
    if (gt) k.geo(new THREE.TorusGeometry(0.036, 0.005, 7, 28), alloy, x, Y, z + 0.638);
    else k.rbox(0.115, 0.061, 0.014, 0.007, alloy, x, Y - 0.031, z + 0.635);
    for (let i = -2; i <= 2; i++) k.box(gt ? 0.061 : 0.102, 0.008, 0.012, dark, x, Y + i * 0.01, z + 0.623);
  }
  for (const x of [-0.078, 0, 0.078]) k.rod([x, y + 0.155, z + 0.53], [x, y + 0.155, z + 0.51], 0.021, alloy, 0.02, 20);
  k.rbox(0.23, 0.245, 1.02, 0.036, dark, 0, y - 0.213, z + 0.165);
  k.rbox(0.195, 0.018, 0.27, 0.009, alloy, 0, y + 0.029, z + 0.289);
  k.rbox(0.16, 0.018, 0.235, 0.009, dark, 0, y + 0.045, z + 0.289);
  k.rod([0, y + 0.06, z + 0.31], [0, y + 0.176, z + 0.267], 0.028, alloy, 0.016, 12);
  k.rbox(0.061, 0.074, 0.085, 0.029, dark, 0, y + 0.136, z + 0.262);
  k.rbox(0.205, 0.086, 0.288, 0.041, pad, 0, y + 0.025, z - 0.054);
  k.rod([0.39, y + 0.246, z + 0.43], [0.39, y + 0.178, z + 0.72], 0.036, dark, 0.049, 22);
  for (const x of [0.273, 0.43]) k.rbox(0.088, 0.103, 0.022, 0.009, alloy, x, 0.225, z + 0.74).rotation.x = 0.29;
}
function steering(gt: boolean) {
  const wheel = staticPart('steering' + gt, () => {
    const k = new Kit(),
      dark = VM.cabin('#15161a');
    k.geo(new THREE.TorusGeometry(0.17, 0.017, 12, 64), dark);
    for (const side of [-1, 1]) {
      k.rbox(0.119, 0.049, 0.027, 0.012, dark, side * 0.111, -0.027, 0);
      k.rbox(0.076, 0.007, 0.009, 0.003, VM.brushed(), side * 0.112, -0.025, -0.015);
      for (let i = 0; i < 3; i++) k.box(0.011, 0.009, 0.006, VM.cabin('#838790'), side * (0.089 + i * 0.02), -0.002, -0.016);
      k.rbox(0.025, 0.082, 0.015, 0.007, VM.brushed(), side * 0.129, -0.041, 0.047);
      k.rod([side * 0.044, -0.048, 0], [side * (gt ? 0.026 : 0.014), -0.165, 0], 0.013, VM.brushed(), 0.012, 10);
    }
    k.rbox(0.153, 0.096, 0.068, 0.032, dark, 0, -0.068, -0.012);
    k.geo(new THREE.TorusGeometry(0.026, 0.003, 6, 32), VM.brushed(), 0, 0, -0.047);
    return k.g;
  });
  wheel.rotation.order = 'XYZ';
  wheel.rotation.x = 0.34;
  return wheel;
}
export function installCabin(root: THREE.Group, hinge: THREE.Group, gt: boolean, z: number, y: number, w: number, d: number) {
  const wheel = steering(gt);
  wheel.position.set(0.39, y + 0.295, z + 0.451);
  root.add(wheel);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.328, 0.122), VM.cabin('#080d12'));
  panel.position.set(0.39, y + 0.347, z + 0.566);
  panel.rotation.set(0.11, Math.PI, 0);
  const consoleScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.216, 0.119), VM.cabin('#080d12'));
  consoleScreen.position.set(0, y + 0.259, z + 0.525);
  consoleScreen.rotation.y = Math.PI;
  // Both displays share a single canvas upload. The instrument cluster takes the left 640 px.
  for (const screen of [panel, consoleScreen]) {
    const uv = screen.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (screen === panel ? uv.getX(i) * 640 : 640 + uv.getX(i) * 432) / 1072);
  }
  root.add(panel, consoleScreen);
  const mirrors = [-1, 0, 1].map((side) => {
    const geo = new THREE.PlaneGeometry(side ? 0.131 : 0.242, side ? 0.073 : 0.066);
    const uv = geo.attributes.uv;
    // Mirror the rear panorama and sample the corresponding angular sector.
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, 0.5 + side * 0.316 + (0.5 - uv.getX(i)) * (side ? 0.342 : 0.62), 0.5 + (uv.getY(i) - 0.5) * (side ? 0.94 : 0.84));
    const m = new THREE.Mesh(geo, M.chrome());
    m.rotation.y = Math.PI;
    if (side) m.position.set(side * (w / 2 + 0.03375), 1.013, (gt ? 0.565 : 0.884) - 0.037);
    else {
      m.position.set(0.066, y + 0.708, z + 0.465);
      const k = new Kit();
      k.rbox(0.258, 0.08, 0.028, 0.012, VM.trim(), 0.066, y + 0.668, z + 0.482);
      k.rod([0.066, y + 0.744, z + 0.48], [0.066, y + 0.802, z + (gt ? 0.31 : 0.395)], 0.011, VM.trim(), 0.016, 12);
      k.rbox(0.089, 0.046, 0.078, 0.015, VM.trim(), 0.066, y + 0.784, z + (gt ? 0.298 : 0.385)).rotation.x = 0.41;
      root.add(k.g);
    }
    if (side === 1) {
      m.position.sub(hinge.position);
      hinge.add(m);
    } else root.add(m);
    return m;
  });
  const signals = [1, -1].map((side) => {
    const k = new Kit(),
      mat = new THREE.MeshStandardMaterial({ color: 0x63350e, emissive: 0xff7300, emissiveIntensity: 0 });
    for (const end of [-1, 1]) {
      const f = d / 2 - 0.025;
      const at = (i: number): [number, number, number] => {
        const x = (end === 1 ? 0.543 : 0.535) + i * 0.019,
          y = end === 1 ? (gt ? 0.63 : 0.641) + i * 0.002 : (gt ? 0.704 : 0.788) + i * 0.002;
        return [side * x, y, endSweep(x, y, end * f, f, gt) + end * 0.037];
      };
      for (let i = 0; i < 8; i++) k.rod(at(i), at(i + 1), 0.006, mat, 0.006, 6);
    }
    root.add(k.g);
    return mat;
  });
  const rear = root.children.filter((c) => c.name === 'caliper');
  const rig = {
    gt,
    hinge,
    wheel,
    panel,
    consoleScreen,
    mirrors,
    signals,
    eye: new THREE.Vector3(0.39, y + 0.659, z - 0.09),
    open: false,
    signal: 0,
    clock: 0,
    key(code: string, speed: number) {
      if (code === 'KeyO') {
        if (Math.abs(speed) < 0.15) this.open = !this.open;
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
      hinge.rotation.y = THREE.MathUtils.damp(hinge.rotation.y, this.open ? -1.08 : 0, 9, dt);
      if (Math.abs(hinge.rotation.y) < 0.001) hinge.rotation.y = 0;
      wheel.rotation.z = steer * (gt ? 14 : 15);
      rear.forEach((c, i) => c.position.copy(root.userData.wheels[i + 2].spin.position));
      this.clock = (this.clock + dt) % 0.78;
      signals.forEach((m, i) => (m.emissiveIntensity = this.signal & (1 << i) && this.clock < 0.39 ? 5 : 0));
    },
    reset() {
      this.signal = 0;
      this.open = false;
      this.clock = 0;
      this.update(1, 0, 0);
      hinge.rotation.y = 0;
    },
  };
  rigs.set(root, rig);
  return rig;
}
/** `hint`: optional extra keys for the walk-mode drive hint (e.g. a soft top) */
export type RoadRig = ReturnType<typeof installCabin> & { hint?: string };
const rigs = new WeakMap<THREE.Object3D, RoadRig>();
export function roadRig(holder?: THREE.Object3D) {
  return holder ? rigs.get(holder.userData.body ?? holder) : undefined;
}
/** Register the cockpit rig of a road car that builds its own cabin (same contract as `installCabin`'s). */
export function registerRoadRig(root: THREE.Object3D, rig: RoadRig) {
  rigs.set(root, rig);
}

// Dish and split spokes are formed in the YZ plane. Mirror the whole assembly
// once for the passenger side so the machined faces always point outwards.
export function forgedWheel(gt: boolean, side: 1 | -1, spec: WheelSpec) {
  const { r: radius, w: width, rimR: rim } = spec;
  const assembly = staticPart('road-wheel|' + gt, () => {
    const k = new Kit(),
      hw = width / 2;
    const alloy = gt ? VM.wheelAlloy() : VM.alloy();
    const graphite = memo(
      'road:graphite' + gt,
      () => new THREE.MeshStandardMaterial({ color: gt ? 0x303237 : 0x41454c, metalness: 0.69, roughness: 0.29 }),
    );
    const profile: [number, number][] = [
      [rim, -hw * 0.8],
      [rim + 0.016, -hw * 0.98],
      [radius - 0.056, -hw],
      [radius - 0.014, -hw * 0.88],
      [radius, -hw * 0.67],
    ];
    for (const groove of [-0.055, -0.018, 0.018, 0.055])
      profile.push([radius, groove - 0.004], [radius - 0.005, groove - 0.003], [radius - 0.005, groove + 0.003], [radius, groove + 0.004]);
    profile.push(
      [radius, hw * 0.67],
      [radius - 0.009, hw * 0.83],
      [radius - 0.029, hw * 0.94],
      [radius - 0.057, hw],
      [rim + 0.013, hw * 0.975],
      [rim, hw * 0.859],
    );
    k.geo(latheX(profile, 56), VM.tire());
    k.geo(
      latheX(
        [
          [rim + 0.003, hw * 0.86],
          [rim - 0.007, hw * 0.875],
          [rim - 0.012, hw * 0.78],
          [rim - 0.015, -hw * 0.72],
        ],
        56,
      ),
      alloy,
    );
    k.geo(new THREE.CircleGeometry(rim, 48).rotateY(Math.PI / 2), VM.trim(), 0.012, 0, 0);
    k.geo(new THREE.CircleGeometry(rim, 48).rotateY(-Math.PI / 2), VM.trim(), -hw * 0.71, 0, 0);
    const blade = (base: number, branch: number, highlight: boolean) => {
      const arc = gt ? 0.168 : 0.214;
      const pts: [number, number][] = gt
        ? [
            [0.047, 0.017],
            [0.088, 0.021],
            [0.145, 0.017],
            [rim - 0.014, 0.022],
          ]
        : [
            [0.046, 0.026],
            [0.092, 0.024],
            [0.17, 0.018],
            [rim - 0.013, 0.031],
          ];
      const vertices: number[] = [],
        idx: number[] = [];
      pts.forEach(([r, b], j) => {
        const t = j / (pts.length - 1);
        const az = base + branch * arc * t + (gt ? 0.078 : 0) * Math.sin(t * Math.PI);
        const x = hw * (0.72 + 0.21 * Math.sin(t * Math.PI * 0.85)) + (highlight ? 0.0015 : 0);
        for (const [a, depth] of [
          [-1, -0.023],
          [-1, 0],
          [1, 0],
          [1, -0.023],
        ]) {
          const v = (highlight ? (a * 0.39 + 0.53) * branch : a) * b;
          vertices.push(x + depth, r * Math.cos(az) - v * Math.sin(az), r * Math.sin(az) + v * Math.cos(az));
        }
        if (!j) return;
        for (const u of highlight ? [1] : [0, 1, 2]) {
          const q = j * 4 + u;
          if (highlight && branch < 0) idx.push(q - 4, q - 3, q, q, q - 3, q + 1);
          else idx.push(q - 4, q, q - 3, q, q + 1, q - 3);
        }
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(idx);
      geometry.computeVertexNormals();
      k.geo(geometry, highlight ? VM.brushed() : graphite);
    };
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5;
      for (const branch of [-1, 1]) {
        blade(a, branch, false);
        blade(a, branch, true);
      }
    }
    k.rod([0.03, 0, 0], [hw * 0.79, 0, 0], 0.072, graphite, 0.057, 32);
    k.rod([hw * 0.79, 0, 0], [hw * 0.85, 0, 0], 0.03, alloy, 0.03, 32);
    k.geo(new THREE.CircleGeometry(0.024, 28).rotateY(Math.PI / 2), VM.trim(), hw * 0.86, 0, 0);
    return k.g;
  });
  if (side < 0) assembly.rotation.y = Math.PI;
  const spin = new THREE.Group();
  spin.add(new THREE.LOD().addLevel(assembly, 0).addLevel(roadWheel(spec, side, gt ? VM.wheelAlloy() : VM.alloy()), 19, 0.1));
  return spin;
}

export function doorMirror(k: Kit, s: number, w: number, gt: boolean, paint: THREE.Material) {
  const z = gt ? 0.565 : 0.884,
    x = w / 2 + 0.03375;
  wingMirror(k, s, w / 2 - 0.067, 0.963, z, paint, 0.95);
  k.rod([s * (x - 0.169), 0.944, z + 0.032], [s * (x - 0.019), 0.979, z], 0.026, VM.trim(), 0.021, 12);
  k.rbox(0.16, 0.032, 0.071, 0.015, VM.trim(), s * x, 0.958, z);
  const cap = new THREE.SphereGeometry(1, 20, 12).scale(0.079, 0.046, 0.071);
  k.geo(cap, paint, s * x, 1.015, z + 0.038);
  k.rbox(0.119, 0.009, 0.017, 0.004, VM.brushed(), s * x, 0.99, z + 0.089).rotation.y = s * 0.24;
}
