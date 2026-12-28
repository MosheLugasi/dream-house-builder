/**
 * The moving parts of a player's design: any number of propellers and rotors, control surfaces, folding wheels,
 * and – when it flies, hovers or floats – its wheels. The flight code sees the same interface as a catalog
 * aircraft (`AircraftRuntime`); road vehicles have their wheels turned by the driving code as every car.
 */
import * as THREE from 'three';
import { discTexture, type AircraftMeta, type AircraftPose, type AircraftRole, type AircraftRuntime } from '../../catalog/items/aircraft/rig';
import type { WheelPart } from '../../catalog/types';
import type { CraftState } from '../sim';

interface Spinner {
  obj: THREE.Object3D;
  axis: THREE.Vector3;
  speed: number;
  angle: number;
  kind: 'prop' | 'rotor' | 'tail' | 'water';
}

interface Flap {
  obj: THREE.Object3D;
  axis: THREE.Vector3;
  /** how it answers pitch (nose up), roll (right) and yaw (right) */
  mix: readonly [number, number, number];
}

interface GearLeg {
  obj: THREE.Object3D;
  axis: THREE.Vector3;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const discGeo = new THREE.CircleGeometry(1, 40);
const lampGeo = new THREE.SphereGeometry(1, 10, 8);
const FLAP_ANGLE = 0.42;

export class CraftRig implements AircraftRuntime {
  readonly pose: AircraftPose = { rpm: 0, aileron: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, running: false, airborne: false, landingLight: false };
  private spinners: Spinner[] = [];
  private flaps: Flap[] = [];
  private legs: GearLeg[] = [];
  private discs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; big: boolean }> = [];
  private nav: THREE.MeshStandardMaterial[] = [];
  private strobe: THREE.MeshStandardMaterial | null = null;
  private last = 0;
  private driven = 0;
  private t = 0;
  /** each wheel's own suspension height at rest */
  private rest: number[] = [];
  private hook: THREE.Object3D | null = null;

  constructor(
    readonly root: THREE.Object3D,
    readonly meta: AircraftMeta,
    readonly kind: 'plane' | 'helicopter',
    readonly wheels: readonly WheelPart[],
    /** the lamps' owner: lit materials of this one vehicle */
    private readonly own: (m: THREE.Material) => void,
  ) {
    root.userData.aircraft = this;
    this.rest = wheels.map((w) => (w.steer ?? w.spin).position.y);
  }

  spin(obj: THREE.Object3D, kind: Spinner['kind'], axis: [number, number, number], radius: number, dir: 1 | -1, parent: THREE.Object3D = this.root): void {
    const speed = kind === 'rotor' ? Math.max(9, 60 / Math.max(1, radius)) : kind === 'tail' ? 48 : kind === 'water' ? 30 : 44;
    const a = new THREE.Vector3(...axis).normalize();
    this.spinners.push({ obj, axis: a, speed: speed * dir, angle: this.spinners.length * 1.3, kind });
    if (kind === 'water') return;
    const mat = new THREE.MeshBasicMaterial({ color: '#26282d', map: discTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.own(mat);
    const mesh = new THREE.Mesh(discGeo, mat);
    mesh.userData.sharedGeo = true;
    mesh.position.copy(obj.position);
    mesh.scale.setScalar(radius * 1.01);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), a);
    mesh.renderOrder = 3;
    mesh.visible = false;
    mesh.userData.vehiclePart = 'trim';
    parent.add(mesh);
    this.discs.push({ mesh, mat, big: kind === 'rotor' });
  }

  flap(obj: THREE.Object3D, axis: THREE.Vector3, mix: readonly [number, number, number]): void {
    this.flaps.push({ obj, axis: axis.normalize(), mix });
  }

  leg(obj: THREE.Object3D, axis: [number, number, number]): void {
    this.legs.push({ obj, axis: new THREE.Vector3(...axis) });
  }

  /** navigation lamps (red left, green right, white tail) and the hook that animates everything before it is drawn */
  lamps(spots: { left: [number, number, number]; right: [number, number, number]; tail: [number, number, number] } | null): void {
    const lamp = (color: string, at: [number, number, number], r: number) => {
      const mat = new THREE.MeshStandardMaterial({ color: '#1a1a1a', emissive: color, emissiveIntensity: 0, roughness: 0.3 });
      this.own(mat);
      const m = new THREE.Mesh(lampGeo, mat);
      m.userData.sharedGeo = true;
      m.position.set(...at);
      m.scale.setScalar(r);
      m.userData.vehiclePart = 'light-front';
      this.root.add(m);
      this.nav.push(mat);
      return m;
    };
    if (spots) {
      this.hook = lamp('#ff2a1f', spots.left, 0.045);
      lamp('#1fff5a', spots.right, 0.045);
      lamp('#ffffff', spots.tail, 0.04);
      this.strobe = this.nav[2];
    } else {
      // (nothing to light up: an unseen speck runs the clock)
      const m = new THREE.Mesh(lampGeo, STILL);
      m.userData.sharedGeo = true;
      m.scale.setScalar(0.004);
      m.position.set(0, 0.3, 0);
      m.userData.vehiclePart = 'trim';
      this.root.add(m);
      this.hook = m;
    }
    this.hook.frustumCulled = false;
    this.hook.onBeforeRender = () => this.tick();
  }

  set(p: Partial<AircraftPose>): void {
    Object.assign(this.pose, p);
    this.driven = performance.now();
  }

  part(): THREE.Object3D | null {
    return null;
  }

  fade(mat: THREE.Material, _role?: AircraftRole): THREE.Material {
    return mat;
  }

  /** wheels of a design that is moved by `sim.ts`: springs, rolling and steering */
  roll(x: CraftState): void {
    this.wheels.forEach((w, i) => {
      const s = x.wheels[i];
      if (!s) return;
      const node = w.steer ?? w.spin;
      node.position.y = this.rest[i] + Math.min(w.radius * 0.5, s.travel);
      if (w.steer) w.steer.rotation.y = -x.steer;
      w.spin.rotation.x = s.spin % (Math.PI * 2);
    });
  }

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    if (dt <= 0.0005) return;
    this.last = now;
    this.t += dt;
    const P = this.pose;
    if (now - this.driven > 400) {
      // nobody at the controls: it runs down
      P.rpm = Math.max(0, P.rpm - dt * (this.kind === 'helicopter' ? 0.14 : 0.35));
      P.running = P.rpm > 0.12;
      P.airborne = false;
      P.aileron *= 0.9;
      P.elevator *= 0.9;
      P.rudder *= 0.9;
    }
    for (const s of this.spinners) {
      s.angle = (s.angle + s.speed * P.rpm * dt) % (Math.PI * 2);
      s.obj.quaternion.setFromAxisAngle(s.axis, s.angle);
    }
    for (const f of this.flaps) {
      const a = Math.max(-1, Math.min(1, f.mix[0] * P.elevator + f.mix[1] * P.aileron + f.mix[2] * P.rudder));
      f.obj.quaternion.setFromAxisAngle(f.axis, a * FLAP_ANGLE);
    }
    for (const l of this.legs) {
      const g = Math.min(1, Math.max(0, P.gear));
      l.obj.visible = g > 0.04;
      l.obj.quaternion.setFromAxisAngle(l.axis, (1 - g) * 1.6);
    }
    for (const d of this.discs) {
      d.mat.opacity = (d.big ? 0.32 : 0.4) * smooth(d.big ? 0.3 : 0.18, d.big ? 0.85 : 0.5, P.rpm);
      d.mesh.visible = d.mat.opacity > 0.005;
    }
    const lit = P.running ? 2.4 : 0;
    for (const m of this.nav) m.emissiveIntensity = lit;
    if (this.strobe && P.airborne) this.strobe.emissiveIntensity = this.t % 1.3 < 0.07 ? 9 : 1;
  }
}

const STILL = new THREE.MeshBasicMaterial({ color: '#2a2c30' });

export const craftRigOf = (o: THREE.Object3D | null | undefined): CraftRig | null => {
  const r = (o?.userData.aircraft ?? (o?.userData.body as THREE.Object3D | undefined)?.userData.aircraft) as unknown;
  return r instanceof CraftRig ? r : null;
};
