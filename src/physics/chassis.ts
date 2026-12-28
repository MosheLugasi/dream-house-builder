import RAPIER, { type Collider, type RigidBody, type World } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { localTop, profileAt, surfaceTop, surfaceSlopeAlong, type WalkSurface } from '../render3d/walkSurfaces';
import type { WalkWorld } from '../render3d/WalkController';
import { GROUP, groups } from './profile';
import type { VehicleSim } from './vehicleSim';
import type { VehicleParams } from './vehicleParams';

const gravity = 9.81;
const vertical = new Vector3(0, 1, 0);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Solid undersides and side walls for the same piecewise profiles used by the walker.
 * Each cell is the intersection of half-spaces below two linear height profiles.
 * Add their intersection on the edges so the convex hull also follows a hip ridge. */
export function rampCells(s: WalkSurface): RAPIER.ColliderDesc[] {
  const keys = (p: WalkSurface['profileZ'], r: number) => [-r, ...(p ?? []).map((v) => v[0]).filter((x) => Math.abs(x) < r), r];
  const xs = keys(s.profileX, s.hw),
    zs = keys(s.profileZ, s.hd);
  const result: RAPIER.ColliderDesc[] = [];
  for (let i = 1; i < xs.length; i++)
    for (let j = 1; j < zs.length; j++) {
      const vs: number[] = [];
      const corners = [
        [xs[i - 1], zs[j - 1]],
        [xs[i], zs[j - 1]],
        [xs[i], zs[j]],
        [xs[i - 1], zs[j]],
      ];
      for (const [n, [x, z]] of corners.entries()) {
        const h = localTop(s, x, z);
        vs.push(x, 0, z, x, h, z);
        if (!s.profileX) continue;
        const [u, v] = corners[(n + 1) % 4];
        const delta = (a: number, b: number) => profileAt(s.profileX!, a) - (s.profileZ ? profileAt(s.profileZ, b) : (s.top ?? 0));
        const start = delta(x, z),
          end = delta(u, v);
        if (start * end < 0) {
          const t = start / (start - end);
          const cx = x + (u - x) * t,
            cz = z + (v - z) * t;
          vs.push(cx, localTop(s, cx, cz), cz);
        }
      }
      if (!vs.some((v, i) => i % 3 === 1 && v > 0.001)) continue;
      const cd = RAPIER.ColliderDesc.convexHull(new Float32Array(vs));
      if (cd)
        result.push(
          cd.setTranslation(s.x, s.y0, s.y).setRotation({ x: 0, y: -Math.sin(s.rotation / 2), z: 0, w: Math.cos(s.rotation / 2) }),
        );
    }
  return result;
}

/** A sprung rigid body with four massless, independently damped wheel probes.
 * All impulses act on the same Rapier body that resolves impacts. The existing
 * drivetrain computes tyre impulses, never prescribing the chassis pose. */
/**
 * Hand-tuned suspension of the detailed road cars (one row per car; others derive it from their class):
 * travel below / above the static ride height (m), body bounce frequency (Hz) and damping ratio.
 */
export const SUSPENSION: Readonly<Record<string, { droop: number; bump: number; hz: number; damping: number }>> = {
  'car-mustang-gt-2022': { droop: 0.095, bump: 0.078, hz: 1.85, damping: 0.56 },
  'car-superb-2021': { droop: 0.132, bump: 0.104, hz: 1.38, damping: 0.44 },
  'car-fiat500-2016': { droop: 0.112, bump: 0.086, hz: 1.62, damping: 0.38 }, // short wheelbase: bouncy, pitches more
  'car-mx5-2019': { droop: 0.1, bump: 0.082, hz: 1.55, damping: 0.4 }, // soft springs, short travel: rolls, stays planted
  'car-defender110-2020': { droop: 0.15, bump: 0.12, hz: 1.15, damping: 0.4 }, // air springs at normal height (+75 / −50 mm modes not modelled)
};

export class Chassis {
  readonly loads: number[];
  readonly travel: number[];
  contacts = 0;
  private readonly points: Vector3[];
  private readonly normals: Vector3[];
  private readonly q = new Quaternion();
  private readonly up = new Vector3();
  private readonly ahead = new Vector3();
  private readonly side = new Vector3();
  private readonly impulse = new Vector3();
  private readonly tmp = new Vector3();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly zOffset: number;
  private readonly droop: number;
  private readonly bump: number;
  private readonly frequency: number;
  private readonly damping: number;
  private readonly angularDamping: number;
  private readonly originalGroups: number;
  private rolled = false;

  constructor(
    private body: RigidBody,
    private collider: Collider,
    id: string,
    p: VehicleParams,
    frontZ: number,
  ) {
    const s = SUSPENSION[id];
    const wheels = p.wheels?.length ?? 4;
    this.loads = new Array<number>(wheels).fill(0);
    this.travel = new Array<number>(wheels).fill(0);
    this.points = this.loads.map(() => new Vector3());
    this.normals = this.loads.map(() => new Vector3());
    this.zOffset = p.cgZ ?? frontZ - p.a;
    this.droop = s?.droop ?? clamp(p.wheelRadius * 0.38, 0.07, 0.19);
    this.bump = s?.bump ?? this.droop * 0.82;
    this.frequency = 2 * Math.PI * (s?.hz ?? p.springHz);
    this.damping = s?.damping ?? p.damping;
    this.angularDamping = body.angularDamping();
    this.originalGroups = collider.collisionGroups();
    body.setEnabledTranslations(true, true, true, true);
    body.setEnabledRotations(true, true, true, true);
    body.setAngularDamping(0.035);
    collider.setCollisionGroups(this.originalGroups | GROUP.GROUND);
    const c = collider.translationWrtParent()!;
    const m = p.mass;
    const pitch = p.pitchInertia ?? m * ((p.a + p.b) ** 2 / 5 + p.cgHeight ** 2 / 3);
    const roll = p.rollInertia ?? m * (p.track ** 2 / 7 + p.cgHeight ** 2 / 3);
    collider.setMassProperties(
      m,
      { x: -c.x, y: p.cgHeight - c.y, z: this.zOffset - c.z },
      { x: pitch, y: p.inertia, z: roll },
      { x: 0, y: 0, z: 0, w: 1 },
    );
    body.recomputeMassPropertiesFromColliders();
  }

  park(mass: number) {
    const b = this.body;
    b.setAngularDamping(this.angularDamping);
    this.collider.setCollisionGroups(this.originalGroups);
    this.collider.setMass(mass);
    b.recomputeMassPropertiesFromColliders();
    b.setEnabledTranslations(true, false, true, true);
    b.setEnabledRotations(false, true, false, true);
  }

  step(world: World, road: WalkWorld, sim: VehicleSim, h: number, yaw: number) {
    const b = this.body,
      p = sim.p;
    const pos = b.translation(),
      lv = b.linvel(),
      av = b.angvel();
    this.q.copy(b.rotation());
    const up = this.up.set(0, 1, 0).applyQuaternion(this.q);
    const rolled = up.y < 0.6;
    if (rolled !== this.rolled) {
      this.rolled = rolled;
      this.collider.setCollisionGroups(this.originalGroups | GROUP.GROUND | (rolled ? GROUP.ROLLED << 16 : 0));
    }
    const forward = this.ahead.set(Math.sin(yaw), 0, Math.cos(yaw));
    const left = this.side.set(forward.z, 0, -forward.x);
    const easy = sim.env.easy;
    this.contacts = 0;
    const omega = this.frequency * (easy ? 1.12 : 1);
    const speed = lv.x * forward.x + lv.z * forward.z;
    const n = this.loads.length;
    for (let i = 0; i < n; i++) {
      const own = p.wheels?.[i];
      const radius = own?.r ?? p.wheelRadius;
      const wheel = sim.wheels[i],
        hub = this.points[i],
        normal = this.normals[i];
      hub
        .set(wheel.x, radius, wheel.z + this.zOffset)
        .applyQuaternion(this.q)
        .add(pos);
      normal.copy(vertical);
      let compression = -Infinity;
      // A circular tyre sweeps over a kerb before its centre reaches the edge.
      // Use the profile directly for ramps and query Rapier for sidewalks/decks.
      if (up.y > 0.2)
        for (const fraction of [0, -0.48, 0.48, -0.81, 0.81]) {
          const offset = fraction * radius;
          const x = hub.x + forward.x * offset,
            z = hub.z + forward.z * offset;
          const ceiling = hub.y + 0.045;
          let height = road.groundAt(x, z);
          const top = surfaceTop(road.surfaces, x, z, ceiling);
          const ramp = top && top.h >= height ? top.s : null;
          if (ramp && top) height = top.h;
          let nx = 0,
            nz = 0;
          if (ramp) {
            nx = -surfaceSlopeAlong(ramp, x, z, 1, 0);
            nz = -surfaceSlopeAlong(ramp, x, z, 0, 1);
          } else if (road.terrain && road.terrain.heightAt(x, z) > 0.002) {
            // the hills of the open country
            const n = road.terrain.normalAt(x, z);
            nx = n[0] / n[1];
            nz = n[2] / n[1];
          }
          if (!fraction) {
            Object.assign(this.ray.origin, { x, y: ceiling, z });
            const hit = world.castRayAndGetNormal(
              this.ray,
              radius + this.droop + 0.15,
              false,
              undefined,
              groups(GROUP.VEHICLE, GROUP.GROUND),
              undefined,
              b,
            );
            if (hit && hit.normal.y > 0.35 && ceiling - hit.timeOfImpact > height + 0.001) {
              height = ceiling - hit.timeOfImpact;
              nx = hit.normal.x / hit.normal.y;
              nz = hit.normal.z / hit.normal.y;
            }
          }
          const depth = (height + radius * Math.sqrt(1 - fraction * fraction) - hub.y) / up.y;
          if (depth <= compression) continue;
          compression = depth;
          normal.set(nx, 1, nz).normalize();
        }
      this.travel[i] = clamp(compression, -this.droop, this.bump);
      this.loads[i] = 0;
      if (compression < -this.droop) continue;
      hub.addScaledVector(up, compression).addScaledVector(normal, -radius);
      const velocity = b.velocityAtPoint(hub);
      const rate = clamp(-normal.dot(velocity), -6, 10);
      const share = own ? Math.max(own.load, 0.35 / n) : (i < 2 ? p.b : p.a) / (2 * (p.a + p.b));
      const corner = p.mass * share;
      const spring = omega * omega * (compression + Math.max(0, compression - this.bump) * 3);
      const damper = 2 * omega * this.damping * rate * (rate < 0 ? 1.13 : 0.94);
      const force = corner * (gravity + spring + damper);
      this.loads[i] = clamp(force, 0, corner * gravity * 12);
      this.contacts++;
    }
    const v = { vx: lv.x, vz: lv.z, w: av.y };
    if (this.contacts) {
      sim.env.slope = 0; // gravity and the road normal already generate the slope force
      sim.contactStep(v, yaw, h, this.loads);
      let sx = 0,
        sz = 0,
        turn = 0;
      for (let i = 0; i < n; i++) {
        const jx = sim.jx[i],
          jz = sim.jz[i],
          up = this.normals[i];
        sx += jx;
        sz += jz;
        turn += sim.wheels[i].z * jx - sim.wheels[i].x * jz;
        if (!this.loads[i]) continue;
        const j = this.impulse.copy(left).multiplyScalar(jx).addScaledVector(forward, jz);
        j.addScaledVector(up, this.loads[i] * h - j.dot(up));
        b.applyImpulseAtPoint(j, this.points[i], true);
      }
      // Only aero drag and the driver's stability aid remain after the tyre impulses.
      const j = this.impulse.set((v.vx - lv.x) * p.mass, -p.downforce * speed * speed * h, (v.vz - lv.z) * p.mass);
      j.addScaledVector(left, -sx).addScaledVector(forward, -sz);
      b.applyImpulse(j, true);
      if (easy) {
        const torque = this.tmp.crossVectors(up, vertical).multiplyScalar(p.mass * 8 * h);
        torque.y = (v.w - av.y) * p.inertia - turn;
        b.applyTorqueImpulse(torque, true);
      }
    } else sim.free(h);
    for (let i = 0; i < n; i++) sim.wheels[i].travel = this.travel[i];
  }
}
