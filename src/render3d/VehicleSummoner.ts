import * as THREE from 'three';
import type { FurnitureDef } from '../catalog/types';
import { makeItemHolder } from './ItemLayer';
import type { Spot } from './vehicleSpots';
import type { WalkBox, WalkVehicle, WalkWorld } from './WalkController';

/**
 * The vehicle picked in walk mode ("🚗 כלי רכב", B): one at a time, play state only (never written to
 * the project), gone when walk mode ends. It joins the walk world as a vehicle and as an obstacle box
 * that follows it (the physics gives it a body when it is driven, like any catalog vehicle).
 */
export class VehicleSummoner {
  readonly group = new THREE.Group();
  private current: { v: WalkVehicle; box: WalkBox } | null = null;
  private seq = 0;

  constructor() {
    this.group.name = 'summoned-vehicles';
  }

  /** the summoned vehicle (null = none) */
  get vehicle(): WalkVehicle | null {
    return this.current?.v ?? null;
  }

  /** Build `def` at `spot` (the previous summoned vehicle goes away). */
  spawn(def: FurnitureDef, spot: Spot, colors?: Record<string, string>): WalkVehicle | null {
    this.clear();
    const holder = makeItemHolder({ catalogId: def.id, colors }, { levelHeight: 2.7, rise: 0, lights: false });
    if (!holder) return null;
    const id = `summoned-${++this.seq}`;
    holder.name = id;
    holder.userData.itemId = id;
    // (its look: the far stand-in is shared by every summon of the same vehicle in the same colours)
    holder.userData.farKey = `summoned:${def.id}:${def.rev ?? ''}:${colors ? JSON.stringify(colors) : ''}`;
    holder.rotation.order = 'YXZ';
    holder.position.set(spot.x, spot.y, spot.z);
    holder.rotation.y = spot.heading;
    this.group.add(holder);
    const { w, d, h } = def.size;
    const box: WalkBox = { id, x: spot.x, y: spot.z, hw: w / 2, hd: d / 2, rotation: -spot.heading, y0: spot.y, y1: spot.y + h };
    const v: WalkVehicle = { id, def, holder, transient: true };
    this.current = { v, box };
    return v;
  }

  /** Add the summoned vehicle to a (re)built walk world. */
  extend(world: WalkWorld): void {
    const c = this.current;
    if (!c) return;
    if (!world.vehicles.includes(c.v)) world.vehicles.push(c.v);
    if (!world.boxes.includes(c.box)) world.boxes.push(c.box);
  }

  /** Keep the obstacle box on the vehicle (it is driven / pushed around). */
  update(): void {
    const c = this.current;
    if (!c) return;
    const h = c.v.holder;
    c.box.x = h.position.x;
    c.box.y = h.position.z;
    c.box.rotation = -h.rotation.y;
    c.box.y0 = h.position.y;
    c.box.y1 = h.position.y + c.v.def.size.h;
  }

  /** Remove the summoned vehicle (from the scene and from `world`, if given). */
  clear(world?: WalkWorld): void {
    const c = this.current;
    if (!c) return;
    this.current = null;
    if (world) {
      const vi = world.vehicles.indexOf(c.v);
      if (vi >= 0) world.vehicles.splice(vi, 1);
      const bi = world.boxes.indexOf(c.box);
      if (bi >= 0) world.boxes.splice(bi, 1);
    }
    this.group.remove(c.v.holder);
    // shared geometry / materials stay (catalog caches); the lamps made for this vehicle go
    const own = !!(c.v.holder.userData.body as THREE.Object3D | undefined)?.userData.craft;
    c.v.holder.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) if (mat.userData.instanceOwned) mat.dispose();
      // (a design of the player's own: its shapes are its alone, too)
      if (own && !o.userData.sharedGeo) (o as THREE.Mesh).geometry.dispose();
    });
  }
}
