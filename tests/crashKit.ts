/** Test harness: a Rapier walk world with placed items, and a car driven into something (no DOM). */
import * as THREE from 'three';
import { getFurniture } from '../src/catalog';
import { emptyWorld, type WalkBox, type WalkWorld } from '../src/render3d/WalkController';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';
import type { ImpactEvent, VehicleState } from '../src/physics/types';
export const def = (id: string) => { const d = getFurniture(id); if (!d) throw new Error('no ' + id); return d; };
export async function makeWorld() {
  const { createPhysics } = await import('../src/physics/world');
  const physics = await createPhysics();
  const scene = new THREE.Scene();
  const world: WalkWorld = emptyWorld();
  world.items = [];
  const place = (id: string, cat: string, x: number, z: number, rot = 0, y = 0, size?: { w: number; d: number; h: number }) => {
    const d = def(cat); const s = size ?? d.size;
    const holder = new THREE.Group();
    const thin = /lamp|sign|flag|traffic-light/.test(cat);
    const body = new THREE.Mesh(new THREE.BoxGeometry(thin ? 0.12 : s.w, s.h, thin ? 0.12 : s.d));
    body.position.y = s.h / 2; holder.add(body); holder.userData.body = body;
    holder.position.set(x, y, z); holder.rotation.y = -rot; scene.add(holder);
    world.items!.push({ id, def: d, size: s, holder });
    world.boxes.push({ id, x, y: z, hw: s.w / 2, hd: s.d / 2, rotation: rot, y0: y, y1: y + s.h } as WalkBox);
    if (d.vehicle) world.vehicles.push({ id, def: d, holder });
    return holder;
  };
  return { physics, scene, world, place };
}
export interface CrashResult { v0: number; v1: number; vMin: number; maxY: number; minUp: number; maxVy: number; dv: number; propMax: number; propY: number; propZ: number; broke: boolean; yaw: number; z: number; x: number; vTop: number; events: ImpactEvent[] }
/** drive a car at the obstacle: `kmh`, the obstacle at z = 14 seen from the car at the origin, offset sideways, coming at `angle` */
export async function crash(opts: { car: string; kmh: number; obstacle: (w: Awaited<ReturnType<typeof makeWorld>>) => THREE.Group | null; angle?: number; offset?: number; seconds?: number; gas?: number; assist?: 'easy' | 'realistic' }): Promise<CrashResult> {
  const w = await makeWorld();
  const a = opts.angle ?? 0;
  const D = 14, off = opts.offset ?? 0;
  const car = w.place('car', opts.car, -Math.sin(a) * D + Math.cos(a) * off, D - Math.cos(a) * D - Math.sin(a) * off);
  car.rotation.order = 'YXZ';
  car.rotation.y = a;
  const prop = opts.obstacle(w);
  w.physics.setWorld(w.world);
  w.physics.ensureVehicle({ id: 'car', def: def(opts.car), holder: car });
  w.physics.setDriven('car');
  const md = MotorDriver.for(def(opts.car))!;
  const v = opts.kmh / 3.6;
  w.physics.place('car', car.position.x, 0, car.position.z, a, v);
  md.reset(v, a);
  const st: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  const events: ImpactEvent[] = [];
  w.physics.impacts.add((e) => events.push({ ...e }));
  const r: CrashResult = { v0: v, v1: v, vMin: v, maxY: 0, minUp: 1, maxVy: 0, dv: 0, propMax: 0, propY: 0, propZ: 0, broke: false, yaw: 0, z: 0, x: 0, vTop: v, events };
  const last = prop ? prop.position.clone() : null;
  const home = prop ? prop.position.clone() : null;
  const dt = 1 / 60; const up = new THREE.Vector3();
  const n = Math.round((opts.seconds ?? 3) * 60);
  for (let i = 0; i < n; i++) {
    md.input({ gas: opts.gas ?? 0, turn: 0, hand: false }, { assist: opts.assist ?? 'realistic', slope: 0, power: 1, pull: 0, ground: null }, car, dt);
    w.physics.simulate('car', md.sim, 0);
    w.physics.step(dt, { x: car.position.x, y: 0, z: car.position.z, active: false });
    w.physics.read('car', st);
    md.vel.vx = st.vx; md.vel.vz = st.vz; md.vel.w = st.yawRate;
    car.position.set(st.x, st.y, st.z); if (st.chassis) car.quaternion.copy(st.chassis.rotation); else car.rotation.y = st.yaw;
    const sp = Math.hypot(st.vx, st.vz);
    r.vMin = Math.min(r.vMin, sp); r.vTop = Math.max(r.vTop, sp); r.maxY = Math.max(r.maxY, st.y); r.maxVy = Math.max(r.maxVy, st.chassis?.vy ?? 0);
    up.set(0, 1, 0).applyQuaternion(car.quaternion); r.minUp = Math.min(r.minUp, up.y);
    if (prop && last) { const pv = prop.position.distanceTo(last) / dt; if (pv < 200) r.propMax = Math.max(r.propMax, pv); r.propY = Math.max(r.propY, prop.position.y - home!.y); last.copy(prop.position); }
    r.v1 = sp;
  }
  for (const e of events) { if (e.kind === 'player') r.dv = Math.max(r.dv, e.dv); if (e.broke) r.broke = true; }
  r.yaw = st.yaw; r.z = st.z; r.x = st.x; if (prop) r.propZ = prop.position.distanceTo(home!);
  w.physics.dispose();
  return r;
}
