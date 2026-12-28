/**
 * The moving parts and lamps of an aircraft (`object.userData.aircraft: AircraftRuntime`).
 *
 * Every moving part hangs in a pivot group placed at its hinge / hub (numbers from the model, see
 * `meta.ts`): propellers and rotors spin about their axis (blurred discs take over when they are fast,
 * the blades fade), the control surfaces turn about their hinge lines (positive = trailing edge down /
 * to the right), a retracting gear folds up into the fuselage. The lamps are emissive only (no light
 * sources): red / green / white navigation lights, white wing-tip strobes, a red beacon, a landing light;
 * police / ambulance helicopters also flash their emergency lamps (`userData.beacons`).
 *
 * The flight code sets the pose every frame (`set`); left alone an aircraft runs its engine down by
 * itself. Everything animates in an `onBeforeRender` hook, so parked aircraft cost nothing.
 */
import * as THREE from 'three';
import type { BeaconRuntime } from '../../types';

type V3 = [number, number, number];

export type AircraftRole = 'prop' | 'rotor' | 'tailRotor' | 'aileronL' | 'aileronR' | 'flapL' | 'flapR' | 'elevator' | 'rudder' | 'gear';

export interface PartMeta {
  pivot: V3;
  axis: V3;
  radius: number;
}

export interface AircraftMeta {
  /** footprint without the rotor: [w, h, d] (m) and with it */
  size: V3;
  extent: V3;
  /** the pilot's seat cushion (left front seat: x, top, centre z), null = the model has no cabin */
  seat: V3 | null;
  lights: { left: V3; right: V3; tail: V3; beacon: V3; nose: V3 };
  parts: Partial<Record<AircraftRole, PartMeta>>;
}

export interface AircraftPose {
  /** propeller / rotor speed 0…1 */
  rpm: number;
  /** −1…1: aileron (+ = roll right), elevator (+ = nose up), rudder (+ = nose right) */
  aileron: number;
  elevator: number;
  rudder: number;
  /** 0…1 */
  flaps: number;
  /** 1 = gear down */
  gear: number;
  /** engine on: navigation lights and the beacon */
  running: boolean;
  /** flying: the strobes flash */
  airborne: boolean;
  landingLight: boolean;
}

export interface AircraftRuntime {
  readonly kind: 'plane' | 'helicopter';
  readonly meta: AircraftMeta;
  readonly pose: AircraftPose;
  /** set (part of) the pose for this frame */
  set(p: Partial<AircraftPose>): void;
  /** the pivot group of a moving part */
  part(role: AircraftRole): THREE.Object3D | null;
  /** a see-through copy of a blade material of a part (fades as the blades blur) */
  fade(mat: THREE.Material, role?: AircraftRole): THREE.Material;
}

/* ------------------------------------------------------------------ shared resources */

let discTex: THREE.DataTexture | null = null;
/** a blurred propeller / rotor disc: faint inside, a darker band where the blade tips run */
export function discTexture(): THREE.DataTexture {
  if (discTex) return discTex;
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n - 0.5;
      const y = (j + 0.5) / n - 0.5;
      const r = Math.hypot(x, y) * 2;
      let a = r > 1 ? 0 : 0.35 + 0.35 * r;
      if (r > 0.86 && r <= 0.97) a = 0.95;
      if (r > 0.97 && r <= 1) a = 0.5;
      if (r < 0.12) a = 0.1;
      const k = (j * n + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255;
      data[k + 3] = Math.round(a * 255);
    }
  discTex = new THREE.DataTexture(data, n, n);
  discTex.magFilter = THREE.LinearFilter;
  discTex.minFilter = THREE.LinearFilter;
  discTex.needsUpdate = true;
  return discTex;
}

const lampGeo = new THREE.SphereGeometry(1, 10, 8);
const discGeo = new THREE.CircleGeometry(1, 40);

function lampMat(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: '#1a1a1a', emissive: color, emissiveIntensity: 0, roughness: 0.3, metalness: 0 });
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ rig */

interface Mover {
  role: AircraftRole;
  obj: THREE.Group;
  axis: THREE.Vector3;
  radius: number;
  angle: number;
}

const MAX: Partial<Record<AircraftRole, number>> = { aileronL: 0.35, aileronR: 0.35, elevator: 0.38, rudder: 0.42, flapL: 0.6, flapR: 0.6 };
/** apparent spin speeds at full rpm, rad/s (slow enough to read before the blur takes over) */
const SPIN: Partial<Record<AircraftRole, number>> = { prop: 46, rotor: 15, tailRotor: 52 };

export class AircraftRig implements AircraftRuntime {
  readonly pose: AircraftPose = { rpm: 0, aileron: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, running: false, airborne: false, landingLight: false };
  private movers: Mover[] = [];
  private discs: Array<{ role: AircraftRole; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private fades: Array<{ role: AircraftRole; mat: THREE.Material & { opacity: number } }> = [];
  private lamps: Record<'left' | 'right' | 'tail' | 'strobeL' | 'strobeR' | 'beacon' | 'landing', THREE.MeshStandardMaterial>;
  private emergency: THREE.MeshStandardMaterial[] = [];
  private last = 0;
  private driven = 0;
  private t = Math.random() * 10;
  readonly beacons: BeaconRuntime = { on: false };

  constructor(
    readonly root: THREE.Object3D,
    readonly meta: AircraftMeta,
    readonly kind: 'plane' | 'helicopter',
    beacon?: [string, string],
  ) {
    for (const [role, p] of Object.entries(meta.parts) as Array<[AircraftRole, PartMeta]>) {
      const obj = new THREE.Group();
      obj.name = role;
      obj.position.set(...p.pivot);
      root.add(obj);
      this.movers.push({ role, obj, axis: new THREE.Vector3(...p.axis).normalize(), radius: p.radius, angle: Math.random() * 6 });
      if (role === 'prop' || role === 'rotor' || role === 'tailRotor') {
        const mat = new THREE.MeshBasicMaterial({ color: role === 'rotor' ? '#202226' : '#2a2c30', map: discTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(discGeo, mat);
        mesh.position.set(...p.pivot);
        mesh.scale.setScalar(p.radius * 1.02);
        // CircleGeometry faces +Z: turn it to face along the axis
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...p.axis).normalize());
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 2;
        mesh.userData.vehiclePart = 'trim';
        root.add(mesh);
        this.discs.push({ role, mesh, mat });
      }
    }
    const L = meta.lights;
    const heli = kind === 'helicopter';
    this.lamps = {
      left: lampMat('#ff2a1f'),
      right: lampMat('#1fff5a'),
      tail: lampMat('#ffffff'),
      strobeL: lampMat('#ffffff'),
      strobeR: lampMat('#ffffff'),
      beacon: lampMat('#ff2a1f'),
      landing: lampMat('#fff6dc'),
    };
    const lamp = (mat: THREE.Material, at: V3, r: number, dx = 0, dz = 0) => {
      const m = new THREE.Mesh(lampGeo, mat);
      m.position.set(at[0] + dx, at[1], at[2] + dz);
      m.scale.setScalar(r);
      m.castShadow = false;
      m.userData.vehiclePart = 'light-front';
      root.add(m);
      return m;
    };
    const tip = (s: number) => (heli ? 0.01 : 0.05) * s;
    const hook = lamp(this.lamps.left, L.left, 0.07, tip(1), 0.05);
    lamp(this.lamps.right, L.right, 0.07, tip(-1), 0.05);
    lamp(this.lamps.strobeL, L.left, 0.06, tip(1), -0.12);
    lamp(this.lamps.strobeR, L.right, 0.06, tip(-1), -0.12);
    lamp(this.lamps.tail, L.tail, 0.06, 0, -0.03);
    lamp(this.lamps.beacon, [L.beacon[0], L.beacon[1] + 0.05, L.beacon[2]], 0.08);
    const nose = lamp(this.lamps.landing, [L.nose[0], L.nose[1] - (heli ? 0.05 : 0.18), L.nose[2] - 0.05], 0.09);
    nose.scale.set(0.12, 0.08, 0.04);
    if (beacon) {
      // emergency lamps on the roof (police / ambulance): two flashing pods
      for (let i = 0; i < 2; i++) {
        const m = lampMat(beacon[i]);
        this.emergency.push(m);
        const pod = new THREE.Mesh(lampGeo, m);
        pod.position.set(L.beacon[0] + (i ? -0.22 : 0.22), L.beacon[1] + 0.06, L.beacon[2] + 0.35);
        pod.scale.set(0.09, 0.06, 0.14);
        pod.userData.vehiclePart = 'light-front';
        root.add(pod);
      }
    }
    // animate before the aircraft is drawn (never culled: the hook must run even when this lamp is off-screen)
    hook.frustumCulled = false;
    hook.onBeforeRender = () => this.tick();
    root.userData.aircraft = this;
    root.userData.beacons = this.beacons;
  }

  set(p: Partial<AircraftPose>): void {
    Object.assign(this.pose, p);
    this.driven = performance.now();
  }

  part(role: AircraftRole): THREE.Object3D | null {
    return this.movers.find((m) => m.role === role)?.obj ?? null;
  }

  fade(mat: THREE.Material, role: AircraftRole = 'prop'): THREE.Material {
    const m = mat.clone() as THREE.Material & { opacity: number };
    m.transparent = true;
    m.opacity = 1;
    this.fades.push({ role, mat: m });
    return m;
  }

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    if (dt <= 0.0005) return;
    this.last = now;
    this.t += dt;
    const P = this.pose;
    // nobody flies it: the engine runs down, the controls centre
    if (now - this.driven > 400) {
      P.rpm = Math.max(0, P.rpm - dt * (this.kind === 'helicopter' ? 0.12 : 0.35));
      P.running = P.rpm > 0.12;
      P.airborne = false;
      P.aileron *= 0.9;
      P.elevator *= 0.9;
      P.rudder *= 0.9;
      P.landingLight = false;
    }
    for (const m of this.movers) {
      const spin = SPIN[m.role];
      if (spin) {
        m.angle = (m.angle + spin * P.rpm * dt) % (Math.PI * 2);
        m.obj.quaternion.setFromAxisAngle(m.axis, m.angle);
        continue;
      }
      if (m.role === 'gear') {
        const g = Math.min(1, Math.max(0, P.gear));
        m.obj.visible = g > 0.03;
        m.obj.scale.y = Math.max(0.03, g);
        continue;
      }
      let a = 0;
      if (m.role === 'aileronL') a = P.aileron;
      else if (m.role === 'aileronR') a = -P.aileron;
      else if (m.role === 'elevator') a = -P.elevator;
      else if (m.role === 'rudder') a = P.rudder;
      else if (m.role === 'flapL' || m.role === 'flapR') a = P.flaps;
      m.obj.quaternion.setFromAxisAngle(m.axis, a * (MAX[m.role] ?? 0.3));
    }
    for (const d of this.discs) {
      const rotor = d.role !== 'prop';
      d.mat.opacity = (rotor ? 0.34 : 0.42) * smooth(rotor ? 0.3 : 0.18, rotor ? 0.85 : 0.5, P.rpm);
      d.mesh.visible = d.mat.opacity > 0.005;
    }
    for (const f of this.fades) {
      const rotor = f.role !== 'prop';
      f.mat.opacity = 1 - (rotor ? 0.75 : 0.95) * smooth(rotor ? 0.35 : 0.2, rotor ? 0.9 : 0.55, P.rpm);
    }
    // lamps
    const L = this.lamps;
    const nav = P.running ? 2.6 : 0;
    L.left.emissiveIntensity = nav;
    L.right.emissiveIntensity = nav;
    L.tail.emissiveIntensity = nav;
    const ph = this.t % 1.4;
    const strobe = P.airborne || (P.running && P.rpm > 0.6) ? (ph < 0.05 || (ph > 0.16 && ph < 0.21) ? 9 : 0) : 0;
    L.strobeL.emissiveIntensity = strobe;
    L.strobeR.emissiveIntensity = strobe;
    L.beacon.emissiveIntensity = P.running ? 0.4 + 5 * Math.max(0, Math.sin(this.t * 7)) ** 6 : 0;
    L.landing.emissiveIntensity = P.landingLight ? 4 : 0;
    if (this.emergency.length) {
      const on = this.beacons.on;
      const f = Math.floor(this.t * 6) % 4;
      this.emergency[0].emissiveIntensity = on && (f === 0 || f === 2) ? 7 : 0;
      this.emergency[1].emissiveIntensity = on && (f === 1 || f === 3) ? 7 : 0;
    }
  }
}

/** The aircraft runtime of a vehicle object (on the object itself or on its `userData.body`). */
export function aircraftOf(o: THREE.Object3D | null | undefined): AircraftRuntime | null {
  if (!o) return null;
  return (o.userData.aircraft as AircraftRuntime | undefined) ?? ((o.userData.body as THREE.Object3D | undefined)?.userData.aircraft as AircraftRuntime | undefined) ?? null;
}
