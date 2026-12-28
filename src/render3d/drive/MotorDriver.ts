import { MATERIALS } from '../../physics/materials';
import * as THREE from 'three';
import type { FurnitureDef, WheelPart } from '../../catalog/types';
import type { PlanarVelocity } from '../../physics/drive';
import { physicsProfile } from '../../physics/profile';
import { easyCap, groundTraction, limitOf, type GroundKind, type VehicleParams } from '../../physics/vehicleParams';
import { steerToward, tunedParams, VehicleSim } from '../../physics/vehicleSim';
import type { DriveAssist } from '../../store/driveSettings';

/**
 * The player at the wheel of a motor vehicle (cars, vans, buses, lorries, karts, quads, the tractor and
 * motorcycles): keys → accelerator / brake / reverse / handbrake, speed-sensitive steering, the ground
 * under each wheel, and what is drawn – spinning and steering wheels that keep touching the ground
 * while the body pitches and rolls on its springs. The physics itself is `physics/vehicleSim.ts`.
 * Bicycles, kick scooters and boards keep the simple arcade model of the walk controller.
 */

export type { DriveAssist } from '../../store/driveSettings';

export interface DriverInput {
  /** W/S: +1 / −1 / 0 */
  gas: number;
  /** D/A: +1 right / −1 left */
  turn: number;
  /** Space held (handbrake) */
  hand: boolean;
}

export interface DriverEnv {
  assist: DriveAssist;
  /** slope along the heading, rad */
  slope: number;
  /** engine power left and steering pull (damage) */
  wheels?: readonly number[];
  power: number;
  pull: number;
  /** what the ground under a point is (null: asphalt) */
  ground: ((x: number, z: number) => GroundKind) | null;
  /** 0..1 past the edge of the site heading out: the engine fades and the brakes come on */
  wetness?:number;
  fence?: number;
}

interface WheelLink {
  part: WheelPart;
  /** the node moved up and down with the suspension, and its rest height */
  node: THREE.Object3D;
  baseY: number;
  /** index into the simulation's wheels */
  sim: number;
}

/** wheels of a built vehicle (on the body object or the holder) */
export function wheelsOf(holder: THREE.Object3D): WheelPart[] {
  const body = holder.userData.body as THREE.Object3D | undefined;
  return (body?.userData.wheels ?? holder.userData.wheels ?? []) as WheelPart[];
}

export class MotorDriver {
  readonly sim: VehicleSim;
  readonly p: VehicleParams;
  /** planar velocity of the body (the physics reads it back each frame) */
  readonly vel: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
  /** road-wheel angle, rad (+ = right) */
  steer = 0;
  private links: WheelLink[] | null = null;
  private sampleIdx = 0;
  private grounds: GroundKind[];

  private constructor(
    readonly def: FurnitureDef,
    p: VehicleParams,
  ) {
    this.p = p;
    this.sim = new VehicleSim(p);
    this.grounds = this.sim.wheels.map(() => 'asphalt');
  }

  /** A driver for a vehicle, or null when it keeps the simple model (bicycles, scooters, boards). */
  static for(def: FurnitureDef): MotorDriver | null {
    if (!def.vehicle) return null;
    const mass = physicsProfile(def, def.size).mass;
    const p = tunedParams(def, mass > 0 ? mass : undefined);
    return p ? new MotorDriver(def, p) : null;
  }

  /** Space pulls the handbrake (4 wheels, and motorbikes that do not hop) instead of hopping */
  get handbrake(): boolean {
    return !(this.p.twoWheels && this.def.vehicle?.hop);
  }

  /** a game placed the vehicle / set its speed */
  reset(speed: number, yaw: number): void {
    this.sim.reset(speed);
    this.vel.vx = Math.sin(yaw) * speed;
    this.vel.vz = Math.cos(yaw) * speed;
    this.vel.w = 0;
    this.steer = 0;
  }

  /** forward speed of the body right now, m/s (from its planar velocity and heading) */
  forwardOf(yaw: number): number {
    return this.vel.vx * Math.sin(yaw) + this.vel.vz * Math.cos(yaw);
  }

  /** Keys and surroundings → the simulation's controls and environment (before the physics step). */
  input(k: DriverInput, env: DriverEnv, holder: THREE.Object3D, dt: number): void {
    const sim = this.sim;
    const c = sim.controls;
    const yaw = holder.rotation.y;
    const u = this.forwardOf(yaw);
    const s = this.vel.vx * Math.cos(yaw) - this.vel.vz * Math.sin(yaw);
    const easy = env.assist === 'easy';
    sim.env.easy = easy;
    sim.env.cap = Math.min(easy ? easyCap(this.p) : Infinity, limitOf(this.def));
    c.throttle = 0;
    c.brake = 0;
    if (k.gas > 0) {
      if (u < -0.6) c.brake = 1;
      else {
        c.throttle = 1;
        c.direction = 1;
      }
    } else if (k.gas < 0) {
      if (u > 0.6) c.brake = 1;
      else {
        c.throttle = 0.85;
        c.direction = -1;
      }
    } else if (Math.abs(u) < 1.2) c.brake = 1; // (nearly) standing: foot on the brake, no idle creep
    else if (easy) c.brake = 0.1; // easy: lifting off slows down like before
    else if (Math.abs(u) < 3) c.brake = 0.06; // (the long gearing hardly engine-brakes at a crawl)
    const fence = env.fence ?? 0;
    if (fence > 0 && c.direction > 0) {
      c.throttle *= 1 - fence;
      c.brake = Math.max(c.brake, fence > 0.4 ? (fence - 0.4) * 1.5 : 0);
    }
    c.handbrake = k.hand && this.handbrake;
    this.steer = steerToward(this.p, this.steer, k.turn, u, s, dt, easy, this.vel.w);
    c.steer = this.steer;
    sim.env.slope = env.slope;
    sim.env.power = env.power;
    sim.env.pull = env.pull;
    // the ground under the wheels: two wheels a frame
    if (env.ground) {
      const n = sim.wheels.length;
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      for (let j = 0; j < Math.min(2, n); j++) {
        const i = this.sampleIdx++ % n;
        const w = sim.wheels[i];
        const x = holder.position.x + w.x * cy + w.z * sy;
        const z = holder.position.z - w.x * sy + w.z * cy;
        this.grounds[i] = env.ground(x, z);
      }
    }
    for (let i = 0; i < sim.wheels.length; i++) {
      const t = groundTraction(this.p, this.grounds[i]);
      const surface = this.grounds[i];
      const loss =
        surface === 'water'
          ? 0
          : surface === 'grass' || surface === 'dirt'
            ? 0.34
            : surface === 'stone' || surface === 'metal' || surface === 'tile'
              ? 0.31
              : 0.21;
      const hub = sim.wheels.length === 4 ? (env.wheels?.[i] ?? 0) : 0;
      sim.env.grip[i] = t.grip * (1 - loss * (env.wetness ?? 0)) * (1 - 0.48 * hub);
      sim.env.rolling[i] = t.rolling + 0.085 * hub;
    }
  }

  /** the ground under each wheel (last sampled) */
  groundUnder(i: number): GroundKind {
    return this.grounds[i] ?? 'asphalt';
  }

  /** Spin and steer the drawn wheels, keep them on the ground while the body moves on its springs. */
  drawWheels(holder: THREE.Object3D, dt: number, airborne: boolean, sprung = false): void {
    const links = (this.links ??= this.link(holder));
    for (const l of links) {
      const w = this.sim.wheels[l.sim];
      l.part.spin.rotation.x += (airborne ? this.forwardOf(holder.rotation.y) / Math.max(0.05, l.part.radius) : w.omega * (this.p.wheelRadius / Math.max(0.05, l.part.radius))) * dt;
      if (l.part.steer) {
        const base = this.p.a + this.p.b;
        // (own designs may steer with any wheel: each points around the middle of the turn)
        const reach = this.p.wheels ? w.z + this.p.b : base;
        l.part.steer.rotation.y = sprung && Math.abs(this.steer) > 1e-4 ? -Math.atan(reach / (base / Math.tan(this.steer) + w.x)) : -this.steer;
      }
      l.node.position.y = l.baseY + (airborne && !sprung ? -0.04 : w.travel) - (!airborne && this.groundUnder(l.sim)==='sand' ? MATERIALS.sand.sink : 0);
    }
  }

  /** wheels back to their rest heights (getting out) */
  restore(): void {
    for (const l of this.links ?? []) l.node.position.y = l.baseY;
  }

  /** match the drawn wheels to the simulated ones by where they are (left / right, front / back) */
  private link(holder: THREE.Object3D): WheelLink[] {
    const out: WheelLink[] = [];
    const sw = this.sim.wheels;
    holder.updateWorldMatrix(true, true);
    const at = new THREE.Vector3();
    for (const part of wheelsOf(holder)) {
      const node = part.steer ?? part.spin;
      holder.worldToLocal(node.getWorldPosition(at));
      const x = at.x;
      const z = at.z;
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < sw.length; i++) {
        // same side and the nearer axle
        const d = Math.abs(z - sw[i].z) + (Math.sign(x) !== Math.sign(sw[i].x) && sw[i].x !== 0 ? 10 : 0) + Math.abs(x - sw[i].x) * 0.1;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      const baseY = typeof node.userData.restY === 'number' ? (node.userData.restY as number) : node.position.y;
      node.userData.restY = baseY;
      out.push({ part, node, baseY, sim: best });
    }
    return out;
  }
}
