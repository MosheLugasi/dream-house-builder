import * as THREE from 'three';
import { audio } from '../../audio';
import type { FurnitureDef } from '../../catalog/types';
import { applyImpact, brokenLamps, damageCondition, newDamage, type DamageCondition, type DamageState } from '../../physics/damage';
import type { ImpactEvent } from '../../physics/types';
import { vehicleClass, type VehicleClass } from '../../physics/vehicleParams';
import { skidOf } from '../../physics/vehicleSim';
import { useMiniGame } from '../../game/minigames/store';
import { useWalk } from '../../store/walk';
import { useDriveSettings } from '../../store/driveSettings';
import type { Particles } from '../fx';
import type { WalkController, WalkVehicle } from '../WalkController';
import { roadRig } from '../../catalog/items/_roadDetails';
import { signalLamps, type SignalLamps } from './signalLamps';
import { tyreRate, markStrength } from './tyreWake';
import { SkidMarks } from './SkidMarks';
import { VehicleDamageView } from './VehicleDamage';
import { StudioSwap } from './StudioSwap';

/**
 * Walk-mode driving effects around the simulation (`physics/vehicleSim.ts`): damage from crashes
 * (`physics/damage.ts` decides, `VehicleDamage.ts` shows), tyre marks and tyre smoke, bonnet smoke,
 * crunches and breaking glass, the lights contract of the vehicles, repairs (X / "🔧 תיקון", a garage
 * spot, far-away traffic cars mend themselves). Everything here is play state: nothing is written to the
 * project, and `reset()` (walk mode over) puts every vehicle back as built.
 */

interface Wreck {
  v: WalkVehicle;
  cls: VehicleClass;
  state: DamageState;
  view: VehicleDamageView;
  /** seconds since the player was near (traffic cars mend themselves far away) */
  away: number;
  smokeT: number;
}

/** what a vehicle's lights contract (Team C models) accepts */
interface LightsApi {
  set(s: { brake: boolean; reverse: boolean; headlights: boolean; broken?: { front: number; rear: number } }): void;
}

/** a vehicle followed for its lights (speed from its movement) */
interface Lamped {
  api: LightsApi;
  x: number;
  z: number;
  speed: number;
  moved: number;
  brake: number;
}

const tmp = new THREE.Vector3();
const shards: THREE.Vector3[] = [];

/** repair spots: catalog items that look like a garage or a petrol station */
export function isRepairSpot(def: FurnitureDef): boolean {
  return /garage|gas-station|petrol|fuel|car-wash|mechanic/.test(def.id) || (def.tags ?? []).some((t) => t === 'מוסך' || t === 'תחנת דלק');
}

/**
 * The door mirror heads of the detailed road cars (vehicle-local centre height and z; one row per car), so a side hit
 * can knock one off. The cut box spans the outer 0.19 m of `def.size.w` (the width over the mirrors).
 */
export const DOOR_MIRRORS: Readonly<Record<string, { y: number; z: number }>> = {
  'car-mustang-gt-2022': { y: 1, z: 0.565 },
  'car-superb-2021': { y: 1, z: 0.884 },
  'car-fiat500-2016': { y: 1.002, z: 0.61 },
  'car-mx5-2019': { y: 0.923, z: 0.375 },
  'car-defender110-2020': { y: 1.3, z: 0.93 },
};

export class DriveSystem {
  readonly group = new THREE.Group();
  readonly skids = new SkidMarks();
  private prepared?: VehicleDamageView;
  /** the look (`userData.roadModel`) the prepared damage view was made for */
  private preparedFor: unknown;
  private wrecks = new Map<string, Wreck>();
  /** light asset tier: the studio model of the car the player drives, fetched late and swapped in quietly */
  private studio = new StudioSwap();
  /** the amber lamps of the vehicle the player drives (null: its model has its own, or nobody drives) */
  private lamps: SignalLamps | null = null;
  private lampsOf: THREE.Object3D | null = null;
  private lit = false;
  private lamped = new Map<THREE.Object3D, Lamped | null>();
  private time = 0;
  private spotT = 0;
  private wake = [0, 0.5, 0.25, 0.75];
  /** something new was added to the scene (the engine prepares its shaders: `takeAdded`) */
  added = false;
  /** where: the dented cars and the group of the parts that fell off */
  private addedTo = new Set<THREE.Object3D>();
  /** places where a slow drive-by repairs the vehicle (garages, petrol stations), site coordinates */
  repairSpots: (() => Array<{ x: number; y: number }>) | null = null;

  constructor(
    private readonly walk: WalkController,
    private readonly particles: Particles,
  ) {
    this.group.name = 'drive-fx';
    this.group.add(this.skids.mesh);
  }

  // ---- crashes ---------------------------------------------------------------------------------

  /** a physics impact (every body that took a hit reports separately) */
  onImpact = (e: ImpactEvent, listener: THREE.Vector3): void => {
    if (e.kind === 'prop') return;
    const w = this.wreckOf(e.id);
    if (!w) return;
    const view = w.view;
    if (view.repairing) view.restore();
    if (e.shell) view.bindShell(e.shell);
    if (e.local) tmp.set(e.local.x - view.cx, e.local.y, e.local.z - view.cz);
    else view.toVehicle(tmp.set(e.x, e.y, e.z), tmp);
    const opts = optionsOf(w.cls);
    const hit = applyImpact(w.state, view.dims, { x: tmp.x, y: tmp.y - view.bottom, z: tmp.z, dv: e.dv, otherMaterial: e.otherMaterial }, opts);
    if (hit.amount > 0.3 && (hit.zone === 'left' || hit.zone === 'right')) {
      const mirror = DOOR_MIRRORS[w.v.def.id];
      if (mirror) {
        const { y, z } = mirror,
          width = w.v.def.size.w;
        if (Math.abs(tmp.z - z) < 0.28 + hit.amount * 0.5 && Math.abs(tmp.y - y) < 0.55) {
          const velocity = this.walk.currentVehicle === w.v ? this.walk.motorDriver?.vel : null;
          view.dropMirror(tmp.x > 0 ? 1 : -1, z, width, velocity?.vx ?? 0, velocity?.vz ?? 0, y);
          this.markAdded(view.holder);
        }
      }
    }
    if (hit.dent) {
      const d = hit.dent;
      view.dent({ ...d, y: d.y + view.bottom }, Math.max(0.35, hit.scuff));
      this.markAdded(view.holder);
    } else if (hit.scuff > 0.15) {
      view.scrape(tmp.x, tmp.y, tmp.z, hit.scuff * 0.6);
      this.markAdded(view.holder);
    }
    const near = Math.max(0, 1 - Math.hypot(e.x - listener.x, e.y - listener.y, e.z - listener.z) / 40);
    if (hit.crunch > 0 && near > 0.03) audio.play('crunch', { volume: Math.min(1, hit.crunch * near * 1.1), pitch: 0.85 + Math.random() * 0.3 });
    if (hit.lamps.length) {
      shards.length = 0;
      view.smash(hit.lamps, shards);
      for (const at of shards) {
        const rear = hit.lamps[shards.indexOf(at)] >= 2;
        this.particles.emit('crumb', at, { count: 14, spread: 0.18, jitter: 2.6, vy: 1.4, size: 0.028, life: 1.1, gravity: 9, floorY: view.holder.position.y + 0.01, ...(rear ? { r: 0.95, g: 0.25, b: 0.2 } : { r: 0.86, g: 0.93, b: 1 }) });
        this.particles.emit('spark', at, { count: 5, spread: 0.12, jitter: 1.6, vy: 0.8, size: 0.035, life: 0.35, gravity: 4, r: 1, g: 1, b: 1 });
      }
      if (near > 0.03) audio.play('glass', { volume: Math.min(1, 0.5 + 0.5 * near) * near });
      view.showLamps(w.state.lamps);
    }
    if (hit.bumper) {
      const body = this.walk.currentVehicle === w.v ? this.walk.motorDriver?.vel : null;
      view.bumpers(w.state.bumperFront, w.state.bumperRear, { x: body?.vx ?? 0, z: body?.vz ?? 0 });
      this.markAdded(view.holder);
      if (hit.bumperOff && near > 0.03) audio.play('kick', { volume: 0.6 * near, pitch: 0.7 });
    }
  };

  private markAdded(holder: THREE.Object3D): void {
    this.added = true;
    this.addedTo.add(holder);
    this.addedTo.add(this.group);
  }

  /** The roots of what was added since the last call (the engine prepares their shaders, not the whole scene's). */
  takeAdded(): THREE.Object3D[] {
    this.added = false;
    const r = [...this.addedTo];
    this.addedTo.clear();
    return r;
  }

  private wreckOf(id: string): Wreck | null {
    const cur = this.wrecks.get(id);
    if (cur && cur.v.holder.parent) return cur;
    if (cur) this.drop(id);
    const v = this.walk.world.vehicles.find((x) => x.id === id) ?? (this.walk.currentVehicle?.id === id ? this.walk.currentVehicle : null);
    if (!v || !v.holder.parent) return null;
    const cls = vehicleClass(v.def);
    if (!cls) return null; // bicycles, scooters, boards: nothing to dent
    const view = this.prepared?.holder === v.holder ? this.prepared :
      new VehicleDamageView(v.holder, this.group, (x, z) => this.walk.world.groundAt(x, z));
    if (view === this.prepared) this.prepared = undefined;
    const w: Wreck = { v, cls, state: newDamage(), view, away: 0, smokeT: 0 };
    this.wrecks.set(id, w);
    return w;
  }

  private drop(id: string): void {
    const w = this.wrecks.get(id);
    if (!w) return;
    this.walk.physics?.repairShell(id);
    w.view.restore();
    this.wrecks.delete(id);
  }

  // ---- what the driving code asks --------------------------------------------------------------

  /** state of a vehicle for the driving simulation (null: as new) */
  condition(id: string): (DamageCondition & { wheels?: readonly number[] }) | null {
    const w = this.wrecks.get(id);
    if (!w || w.view.repairing) return null;
    // a mini-game or the easy setting: damage shows but barely slows the car
    const gentle = !!useMiniGame.getState().active || useDriveSettings.getState().assist === 'easy';
    const c = damageCondition(w.state, { engineAt: w.cls === 'bus' ? 'rear' : 'front', gentle });
    return gentle ? c : { ...c, wheels: w.state.wheels };
  }

  /** Repair a vehicle (default: the one being driven); false = nothing to repair. */
  repair(id = this.walk.currentVehicle?.id, how: 'key' | 'garage' | 'quiet' = 'key'): boolean {
    const w = id ? this.wrecks.get(id) : undefined;
    const c = w ? damageCondition(w.state) : null;
    if (!w || !c || (c.damage < 0.01 && w.state.dents === 0 && w.state.scuff < 0.01)) {
      if (how === 'key') useWalk.getState().toast('🚗 הרכב במצב מצוין – אין מה לתקן');
      return false;
    }
    this.walk.physics?.repairShell(w.v.id);
    w.state = newDamage();
    w.view.repair();
    if (how !== 'quiet') {
      audio.play('repair', { volume: 0.8 });
      useWalk.getState().toast(how === 'garage' ? '🔧 המוסך תיקן את הרכב – כמו חדש!' : '🔧 הרכב תוקן – כמו חדש!');
      w.view.toWorld(0, w.view.bottom + w.view.dims.h * 0.7, 0, tmp);
      this.particles.emit('confetti', tmp, { count: 26, spread: w.view.dims.w * 0.8 });
    }
    return true;
  }

  // ---- per frame -------------------------------------------------------------------------------

  update(dt: number, ctx: { night: number; listener: THREE.Vector3 }): void {
    this.time += dt;
    this.skids.update(dt);
    const walk = this.walk;
    const me = walk.currentVehicle;
    const myBody = me ? ((me.holder.userData.body ?? me.holder) as THREE.Group) : null;
    // (prepared for another car, or for the meshes before the studio model came in)
    if (this.prepared && (this.prepared.holder !== me?.holder || this.preparedFor !== myBody?.userData.roadModel)) this.prepared = undefined;
    this.studio.update(dt, myBody, walk.vehicleSpeed, () => !!me && this.wrecks.has(me.id));
    if (me && myBody && !this.wrecks.has(me.id) && Math.abs(walk.vehicleSpeed) > 0.4) {
      // the detailed road cars (studio model or, on the light tier, their own geometry): the copies their
      // dents bend are made a mesh per tick while driving, not all at once in the first crash
      const model = myBody.userData.roadModel;
      if (model === 'glb' || model === 'local') {
        this.prepared ??= new VehicleDamageView(me.holder, this.group, (x, z) => walk.world.groundAt(x, z));
        this.preparedFor = model;
        this.prepared.warm();
      }
    }
    if (me && walk.world.foliage && Math.abs(walk.vehicleSpeed) > 2 && Math.random() < dt * 12) {
      const { position: p, rotation: q } = me.holder;
      const size = me.def.size;
      const reach = Math.sign(walk.vehicleSpeed) * size.d * 0.45;
      tmp.set(p.x + Math.sin(q.y) * reach, p.y + 0.48, p.z + Math.cos(q.y) * reach);
      const leaves = walk.world.foliage.sample(tmp.x, p.y, tmp.z, q.y, size.w * 0.45, 0.35, size.h);
      if (leaves > 0)
        this.particles.emit('crumb', tmp, { count: 3, size: 0.047, r: 0.24, g: 0.46, b: 0.08, gravity: 4, life: 0.72, vy: 1.1, jitter: 1.5, spread: 0.42 });
    }
    // damaged vehicles
    for (const [id, w] of this.wrecks) {
      if (!w.v.holder.parent) {
        // gone (dismissed, a round over, traffic rebuilt): a new one comes fresh
        this.drop(id);
        continue;
      }
      w.view.update(dt);
      if (w.view.repaired) {
        this.wrecks.delete(id);
        continue;
      }
      const hp = w.v.holder.position;
      const far = Math.hypot(hp.x - walk.pos.x, hp.z - walk.pos.y);
      // a traffic car out of sight for a while is mended (somebody took it to the garage)
      if (w.v !== me && w.v.transient && far > 55) {
        w.away += dt;
        if (w.away > 20) this.repair(id, 'quiet');
      } else w.away = 0;
      // steam, then smoke from under the bonnet
      const c = damageCondition(w.state, { engineAt: w.cls === 'bus' ? 'rear' : 'front' });
      if (c.smoke > 0 && far < 60) {
        w.smokeT -= dt;
        if (w.smokeT <= 0) {
          w.smokeT = 0.32 - 0.22 * c.smoke;
          const end = w.cls === 'bus' ? -1 : 1;
          const v = w.view;
          v.toWorld((Math.random() - 0.5) * v.dims.w * 0.3, v.bottom + v.dims.h * (w.cls === 'bus' ? 0.5 : 0.62), end * v.dims.d * 0.3, tmp);
          const dark = c.smoke > 0.55;
          this.particles.emit('smoke', tmp, dark ? { count: 1, spread: 0.2, size: 0.3, alpha: 0.42, r: 0.22, g: 0.22, b: 0.22, life: 2.6 } : { count: 1, spread: 0.2, size: 0.22, alpha: 0.3, r: 0.9, g: 0.9, b: 0.9, life: 1.8 });
        }
      }
    }
    // the vehicle being driven: tyre marks, tyre smoke, a repair at a garage
    const motor = walk.motorDriver;
    if (me && motor && !walk.airborne) {
      const h = me.holder;
      const sim = motor.sim;
      const width = Math.max(0.12, Math.min(0.34, motor.p.wheelRadius * 0.62));
      for (let i = 0; i < sim.wheels.length; i++) {
        const wh = sim.wheels[i];
        const s = skidOf(wh);
        if (wh.load <= 0) continue;
        const ground = motor.groundUnder(i);
        const speed = walk.vehicleSpeed;
        const wet = ground === 'water' ? 1 : walk.wetness;
        const rate = tyreRate(ground, speed, wet, s);
        this.wake[i] = (this.wake[i] ?? 0) + dt * rate;
        if (this.wake[i] < 1 && s < 0.14) continue;
        tmp.set(wh.x, 0, wh.z);
        h.localToWorld(tmp);
        if (s >= 0.14 && ground !== 'water') {
          this.skids.mark(i, tmp.x, h.position.y, tmp.z, width, markStrength(s, wet, ground), ground);
        }
        if (this.wake[i] < 1) continue;
        this.wake[i] %= 1;
        const yaw = h.rotation.y;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);
        const loose = ground === 'sand' || ground === 'dirt' || ground === 'grass';
        const spray = wet > 0.28;
        const back = Math.max(-4, Math.min(4, speed * (spray ? 0.22 : 0.08)));
        const side = Math.sign(wh.x) * (spray ? 1.3 : 0.25);
        const vx = -back * fx + side * fz, vz = -back * fz - side * fx;
        tmp.y = h.position.y + 0.075;
        if (spray) {
          const lift = 0.65 + Math.min(1.9, Math.abs(speed) * 0.068) * wet;
          this.particles.emit('water', tmp, {
            count: lift > 1.55 ? 3 : 2, size: 0.045, alpha: 0.63, jitter: 1.12,
            vx, vz, vy: lift, floorY: h.position.y, gravity: 9.81, life: 0.58,
          });
        } else if (loose) {
          const sand = ground === 'sand';
          this.particles.emit('smoke', tmp, {
            size: 0.24, spread: 0.12, alpha: 0.14 + 0.14 * Math.min(1, s), life: 1.1,
            r: sand ? 0.78 : 0.43, g: sand ? 0.63 : 0.34, b: sand ? 0.42 : 0.2, vx, vz, vy: 0.33,
          });
        } else {
          this.particles.emit('smoke', tmp, { size: 0.26, alpha: 0.28, r: 0.92, g: 0.92, b: 0.92, life: 1.6, vx, vz, vy: 0.35 });
        }
      }
      this.spotT -= dt;
      if (this.spotT <= 0) {
        this.spotT = 0.5;
        const w = this.wrecks.get(me.id);
        if (w && !w.view.repairing && Math.abs(walk.vehicleSpeed) < 1.5 && this.repairSpots && damageCondition(w.state).damage > 0.02) {
          const p = h.position;
          if (this.repairSpots().some((s) => Math.hypot(s.x - p.x, s.y - p.z) < 6)) this.repair(me.id, 'garage');
        }
      }
    }
    this.updateLights(dt, ctx.night);
    this.updateSignals(me);
  }

  /** the turn signals: lamps, and the relay's tick-tock */
  private updateSignals(me: WalkVehicle | null): void {
    const { signalling, indicator } = this.walk;
    const holder = signalling === null ? null : me!.holder;
    if (holder !== this.lampsOf) {
      this.lamps?.show(0);
      this.lampsOf = holder;
      this.lamps = holder && !roadRig(holder) ? signalLamps(holder, me!.def) : null;
      if (this.lamps) this.markAdded(holder!);
    }
    const lit = signalling !== null && indicator.lit;
    this.lamps?.show(lit ? indicator.on : 0);
    if (lit !== this.lit) {
      this.lit = lit;
      if (signalling) audio.play(lit ? 'switch-on' : 'switch-off', { volume: 0.2, pitch: 1.35 });
    }
  }

  /** the lights contract: brake / reverse / headlights / smashed lamps, every frame (player and traffic) */
  private updateLights(dt: number, night: number): void {
    const walk = this.walk;
    const me = walk.currentVehicle;
    for (const v of walk.world.vehicles) this.light(v, v === me, dt, night);
    if (me && !walk.world.vehicles.includes(me)) this.light(me, true, dt, night);
  }

  private light(v: WalkVehicle, mine: boolean, dt: number, night: number): void {
    if (!mine && !v.transient) return;
    let l = this.lamped.get(v.holder);
    if (l === undefined) {
      const body = (v.holder.userData.body as THREE.Object3D | undefined) ?? v.holder.children[0];
      const api = (body?.userData.vehicleLights ?? v.holder.userData.vehicleLights) as LightsApi | undefined;
      l = api ? { api, x: v.holder.position.x, z: v.holder.position.z, speed: 0, moved: -99, brake: -99 } : null;
      this.lamped.set(v.holder, l);
    }
    if (!l) return;
    const p = v.holder.position;
    const sp = dt > 0 ? Math.hypot(p.x - l.x, p.z - l.z) / dt : 0;
    l.x = p.x;
    l.z = p.z;
    const decel = dt > 0 ? (l.speed - sp) / dt : 0;
    l.speed += (sp - l.speed) * Math.min(1, dt * 8);
    if (l.speed > 0.4) l.moved = this.time;
    if ((decel > 2 && l.speed > 0.3) || (l.speed < 0.15 && this.time - l.moved < 4)) l.brake = this.time;
    const w = this.wrecks.get(v.id);
    const broken = w ? brokenLamps(w.state) : { front: 0, rear: 0 };
    let brake = this.time - l.brake < 0.25;
    let reverse = false;
    const motor = mine ? this.walk.motorDriver : null;
    if (motor) {
      brake = motor.sim.controls.brake > 0.05 || motor.sim.controls.handbrake;
      reverse = motor.sim.gear < 0;
    }
    const headlights = night > 0.3 && (mine || this.time - l.moved < 90);
    try {
      l.api.set({ brake, reverse, headlights, broken });
    } catch (err) {
      console.warn('vehicle lights failed', err);
      this.lamped.set(v.holder, null);
    }
  }

  /** Walk mode is over (or the world was rebuilt): every vehicle as built, no marks. */
  reset(): void {
    this.prepared = undefined;
    for (const id of [...this.wrecks.keys()]) this.drop(id);
    this.skids.clear();
    this.wake.fill(0);
    this.lamped.clear();
    this.lamps?.show(0);
    this.lamps = this.lampsOf = null;
    for (const o of [...this.group.children]) if (o !== this.skids.mesh) o.removeFromParent();
  }

  /** damage of a vehicle 0..1 (HUD) */
  damageOf(id: string): number {
    const w = this.wrecks.get(id);
    return w && !w.view.repairing ? damageCondition(w.state).damage : 0;
  }

  /** share of a vehicle's headlamps that are smashed, 0..1 (its headlight beam dims) */
  headlampsOut(id: string): number {
    const w = this.wrecks.get(id);
    return w && !w.view.repairing ? brokenLamps(w.state).front : 0;
  }

  dispose(): void {
    this.reset();
    this.skids.dispose();
  }
}

/** what can break on a class of vehicle */
function optionsOf(cls: VehicleClass): { lamps: boolean; bumpers: boolean; dents: boolean } {
  switch (cls) {
    case 'moto':
      return { lamps: true, bumpers: false, dents: false };
    case 'kart':
    case 'quad':
    case 'cart':
    case 'tractor':
      return { lamps: true, bumpers: false, dents: true };
    default:
      return { lamps: true, bumpers: true, dents: true };
  }
}
