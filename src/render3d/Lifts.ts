import * as THREE from 'three';
import type { FurnitureDef, LiftRuntime } from '../catalog/types';
import { itemSize } from '../catalog';
import type { FurnitureItem, Level, Vec2 } from '../model/types';
import { inCabin, inDoorway, liftFloors, liftLayout, liftStops, liftWalls, type LiftLayout } from '../model/lift';
import { LIFT_MOTION, LiftMachine, type LiftEvent } from '../model/liftMachine';
import { sound, type Voice } from '../audio/sound';
import { audio } from '../audio';
import { useLift } from '../store/lift';
import type { Occupation, WalkController, WalkWall, WalkWorld } from './WalkController';

/**
 * Lifts in walk mode: one controller (model/liftMachine.ts) per placed lift drives its 3D runtime
 * (`userData.lift`, catalog/items/lifts.ts), opens and closes the landing doors in the walk world,
 * carries the character (and the pets with it) up and down, and feeds the floor picker
 * (store/lift.ts, ui/LiftPanel.tsx). Everything here is play state: nothing is written to the project,
 * and every lift parks closed at its lowest floor when walk mode ends.
 */

/** openY of a closed landing door: nobody ever stands this low */
const CLOSED = -1e6;
/** the landing doors let people through from this far open */
const PASSABLE = 0.7;
/** the walker's radius (WalkController.RADIUS) */
const WALKER = 0.22;
/** sounds fade out over this distance */
const HEAR = 12;
const LIFT_ICON = '🛗';

interface Frame {
  /** site position of the item origin and its plan rotation */
  x: number;
  y: number;
  c: number;
  s: number;
  /** absolute height of the lowest floor served */
  base: number;
  stops: number[];
  /** level indices of the stops, and their names */
  floors: number[];
  names: string[];
  layout: LiftLayout;
  doors: WalkWall[];
}

interface Inst {
  id: string;
  def: FurnitureDef;
  rt: LiftRuntime | null;
  frame: Frame | null;
  machine: LiftMachine | null;
  motor: Voice | null;
  /** what was last shown (the runtime is only touched on changes) */
  shownY: number;
  shownDoors: number;
  lit: number[];
}

/** What a lift needs from the pets (render3d/Interactions.ts). */
export interface PetCarrier {
  /** pets standing at about `floor` inside `test`, and pets following the walker within `follow` m of `near` */
  petsFor(test: (p: Vec2) => boolean, floor: number, near: Vec2, follow: number): Array<{ id: string; inside: boolean }>;
  /** move a pet (play state) to `pos` (null = where it is) at the floor height `floor` */
  movePet(id: string, pos: Vec2 | null, floor: number): void;
}

interface Choice {
  id: string;
  label: string;
  icon: string;
  run: () => void;
}

interface Ride {
  inst: Inst;
  occ: Occupation;
  pets: string[];
}

export class Lifts {
  private insts = new Map<string, Inst>();
  private walk: WalkController | null = null;
  private ride: Ride | null = null;
  private inside: Inst | null = null;
  private panelKey = '';
  pets: PetCarrier | null = null;

  // ---- items ---------------------------------------------------------------------------------

  /** A lift was built (or rebuilt): its runtime is on the built object. */
  register(item: FurnitureItem, def: FurnitureDef, holder: THREE.Object3D): void {
    if (!def.lift) return;
    const body = (holder.userData.body as THREE.Object3D | undefined) ?? holder;
    const rt = (body.userData.lift as LiftRuntime | undefined) ?? null;
    const old = this.insts.get(item.id);
    const inst: Inst = old ?? { id: item.id, def, rt, frame: null, machine: null, motor: null, shownY: NaN, shownDoors: NaN, lit: [] };
    inst.def = def;
    inst.rt = rt;
    // a fresh 3D object starts closed at the bottom: show the controller's state again
    inst.shownY = inst.shownDoors = NaN;
    inst.lit = [];
    this.insts.set(item.id, inst);
  }

  /** Its 3D object is gone (deleted, or about to be rebuilt): the controller stays until the walk world forgets it. */
  unregister(id: string): void {
    const inst = this.insts.get(id);
    if (inst) inst.rt = null;
  }

  /** A new walk world is being built: only the lifts added to it from now on take part. */
  beginWorld(): void {
    for (const inst of this.insts.values()) inst.frame = null;
  }

  /**
   * The walk world is being built: the shaft walls of a lift standing at `floorY` (site frame of the
   * item: position `p`, plan rotation `rot`) and one landing door per floor. Returns the cabin's floor
   * area on the upper floors it serves (standable even outside the rooms).
   */
  addToWorld(world: WalkWorld, item: FurnitureItem, def: FurnitureDef, p: Vec2, rot: number, floorY: number, levels: Level[] | null, level: number): Array<{ level: number; poly: Vec2[] }> {
    const size = itemSize(def, item);
    const layout = liftLayout(def.lift!.type, size.w, size.d);
    const stops = levels ? liftStops(levels, level, item.liftTop) : [0];
    const floors = levels ? liftFloors(level, levels.length, item.liftTop) : [0];
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const tx = (q: Vec2): Vec2 => ({ x: p.x + q.x * c - q.y * s, y: p.y + q.x * s + q.y * c });
    const top = floorY + stops[stops.length - 1] + 2.6;
    const walls = liftWalls(layout);
    for (const w of walls.solid) world.walls.push({ a: tx(w.a), b: tx(w.b), half: w.half, y0: floorY, y1: top });
    const doors: WalkWall[] = stops.map((y, k) => {
      const wall: WalkWall = { a: tx(walls.door.a), b: tx(walls.door.b), half: walls.door.half, y0: floorY + y, y1: k < stops.length - 1 ? floorY + stops[k + 1] : top, openY: CLOSED };
      world.walls.push(wall);
      return wall;
    });
    const frame: Frame = {
      x: p.x,
      y: p.y,
      c,
      s,
      base: floorY,
      stops,
      floors,
      names: floors.map((i) => levels?.[i]?.name ?? ''),
      layout,
      doors,
    };
    let inst = this.insts.get(item.id);
    if (!inst) {
      inst = { id: item.id, def, rt: null, frame: null, machine: null, motor: null, shownY: NaN, shownDoors: NaN, lit: [] };
      this.insts.set(item.id, inst);
    }
    const same = inst.machine && inst.frame && inst.frame.stops.join() === stops.join() && inst.frame.layout.type === layout.type;
    inst.frame = frame;
    if (!same) {
      inst.machine = new LiftMachine(stops, 0, LIFT_MOTION[layout.type]);
      inst.shownY = inst.shownDoors = NaN;
    }
    this.applyDoors(inst);
    const inner = layout.inner;
    const poly = [tx({ x: inner.x0, y: inner.z0 }), tx({ x: inner.x1, y: inner.z0 }), tx({ x: inner.x1, y: inner.z1 }), tx({ x: inner.x0, y: inner.z1 })];
    return floors.slice(1).map((lv) => ({ level: lv, poly }));
  }

  // ---- walk mode -----------------------------------------------------------------------------

  enterWalk(walk: WalkController): void {
    this.walk = walk;
    for (const inst of this.insts.values()) inst.machine?.reset(0);
  }

  exitWalk(): void {
    if (this.ride) this.walk?.release();
    this.ride = null;
    this.walk = null;
    this.inside = null;
    for (const inst of this.insts.values()) {
      inst.motor?.stop();
      inst.motor = null;
      inst.machine?.reset(0);
      this.show(inst);
      this.applyDoors(inst);
      if (!inst.rt && !inst.frame) this.insts.delete(inst.id);
    }
    this.setPanel(null);
  }

  /** Number keys choose a floor while standing in a cabin. */
  key(code: string): boolean {
    const inst = this.ride?.inst ?? this.inside;
    if (!inst?.machine || !inst.frame) return false;
    const m = /^(?:Digit|Numpad)(\d)$/.exec(code);
    if (!m) return false;
    const stop = inst.frame.floors.indexOf(Number(m[1]));
    if (stop < 0) return false;
    this.request(inst, stop);
    return true;
  }

  /**
   * Action buttons for the lifts: calling it at a landing, opening its doors from inside. During a
   * ride: none (not even "end"). null = nothing to do with lifts (`busy`: the walker uses something).
   */
  choices(busy: boolean): Choice[] | null {
    const walk = this.walk;
    if (!walk) return null;
    if (this.ride) return walk.occupation === this.ride.occ ? [] : null;
    if (busy) return null;
    const inside = this.inside;
    if (inside?.machine) {
      const m = inside.machine;
      if (m.standing && m.doors < 0.98) return [{ id: `${inside.id}:lift-open`, label: 'לפתוח את דלת המעלית', icon: '🚪', run: () => this.open(inside) }];
      return null;
    }
    for (const inst of this.insts.values()) {
      const f = inst.frame;
      const m = inst.machine;
      if (!f || !m) continue;
      const l = this.local(f, walk.pos);
      if (Math.abs(l.x) > f.layout.w / 2 + 0.35 || l.z < f.layout.front || l.z > f.layout.d / 2 + 1.5) continue;
      for (let k = 0; k < f.stops.length; k++) {
        if (Math.abs(walk.y - (f.base + f.stops[k])) > 0.6) continue;
        if (m.standing && m.floor === k && m.doors > 0.98) return null;
        if (m.requested(k) || (m.floor === k && m.phase === 'opening')) return [{ id: `${inst.id}:lift-wait`, label: 'המעלית בדרך…', icon: '⏳', run: () => {} }];
        return [{ id: `${inst.id}:lift-call`, label: 'לקרוא למעלית', icon: LIFT_ICON, run: () => this.request(inst, k) }];
      }
    }
    return null;
  }

  /** Before the walker moves: the controllers, the doors, the ride. */
  update(dt: number): void {
    const walk = this.walk;
    if (!walk) return;
    // the lift was taken out of the world under the rider (the project changed): get off where you are
    if (this.ride && !this.ride.inst.frame) this.alight();
    let inside: Inst | null = null;
    for (const inst of this.insts.values()) {
      const f = inst.frame;
      const m = inst.machine;
      if (!f || !m) continue;
      const cabinY = f.base + m.y;
      const l = this.local(f, walk.pos);
      const level = Math.abs(walk.y - cabinY) < 0.45;
      // somebody in the doorway: the doors wait (or open again)
      m.obstructed = m.standing && m.doors > 0 && ((level && inDoorway(f.layout, l.x, l.z, 0.2)) || this.petInDoorway(inst));
      if (this.ride?.inst !== inst && level && !walk.driving && inCabin(f.layout, l.x, l.z)) inside = inst;
      const events = m.update(dt);
      for (const e of events) this.onEvent(inst, e);
      // the motor hums while it travels
      if (inst.motor) {
        const v = Math.min(1, Math.abs(m.v) / m.motion.speed);
        inst.motor.setVolume(this.volume(inst) * (0.06 + 0.14 * v));
      }
      if (this.ride?.inst === inst) for (const id of this.ride.pets) this.pets?.movePet(id, null, f.base + m.y);
      this.show(inst);
      this.applyDoors(inst);
    }
    this.inside = this.ride ? null : inside;
    this.updatePanel();
  }

  // ---- internals -----------------------------------------------------------------------------

  private request(inst: Inst, stop: number): void {
    const m = inst.machine;
    if (!m) return;
    sound.sfx('click', 0.35);
    m.request(stop);
  }

  private open(inst: Inst): void {
    const m = inst.machine;
    if (!m || !m.standing) return;
    sound.sfx('click', 0.35);
    m.request(m.floor);
  }

  private onEvent(inst: Inst, e: LiftEvent): void {
    const vol = this.volume(inst);
    switch (e.type) {
      case 'opening':
      case 'closing':
        if (vol > 0.02) audio.play('door-slide', { volume: vol * 0.55, pitch: inst.def.lift!.type === 'platform' ? 1.25 : 0.9 });
        break;
      case 'depart':
        inst.motor?.stop();
        inst.motor = vol > 0.01 || this.walkerIn(inst, e.floor) ? sound.loop('motor') : null;
        this.board(inst, e.floor);
        break;
      case 'arrive':
        inst.motor?.stop();
        inst.motor = null;
        if (vol > 0.02) sound.sfx('chime', Math.min(1, vol * 0.9));
        if (this.ride?.inst === inst) this.alight();
        break;
    }
  }

  /** the walker stands in the cabin at floor `stop` */
  private walkerIn(inst: Inst, stop: number): boolean {
    const walk = this.walk;
    const f = inst.frame;
    if (!walk || !f) return false;
    const l = this.local(f, walk.pos);
    return Math.abs(walk.y - (f.base + f.stops[stop])) < 0.6 && inCabin(f.layout, l.x, l.z);
  }

  /** The cabin leaves: whoever is inside goes with it. */
  private board(inst: Inst, stop: number): void {
    const walk = this.walk;
    const f = inst.frame;
    const m = inst.machine;
    if (!walk || !f || !m || this.ride || !this.walkerIn(inst, stop)) return;
    if (walk.driving || walk.seat) return;
    const inner = f.layout.inner;
    const l = this.local(f, walk.pos);
    const at = {
      x: Math.max(inner.x0 + WALKER, Math.min(inner.x1 - WALKER, l.x)),
      z: Math.max(inner.z0 + WALKER, Math.min(inner.z1 - WALKER, l.z)),
    };
    // people turn to face the doors
    const doorFacing = Math.atan2(-f.s, f.c);
    let facing = walk.facing;
    const occ: Occupation = {
      activity: 'none',
      label: `${LIFT_ICON} במעלית`,
      lockMovement: true,
      hint: `${LIFT_ICON} נוסעים… · מספר = קומה נוספת`,
      // (Esc cannot stop a lift between floors; numbers add floors)
      key: (code, down) => {
        if (code === 'Escape') return true;
        if (!/^(?:Digit|Numpad)\d$/.test(code)) return false;
        if (down) this.key(code);
        return true;
      },
      frame: (dt) => {
        let d = doorFacing - facing;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        facing += d * Math.min(1, dt * 2.5);
        const p = this.plan(f, at.x, at.z);
        return { x: p.x, y: p.y, floor: f.base + m.y, facing, pose: 'stand' };
      },
      onEnd: () => {
        if (this.ride?.occ === occ) this.ride = null;
      },
    };
    // the camera: up in a back corner of the cabin, looking down at the rider and the doors
    const eyeAt = { x: at.x > 0 ? inner.x0 + 0.14 : inner.x1 - 0.14, z: inner.z0 + 0.14 };
    const eye = new THREE.Vector3();
    const target = new THREE.Vector3();
    occ.camera = () => {
      const y = f.base + m.y;
      const e = this.plan(f, eyeAt.x, eyeAt.z);
      const t = this.plan(f, at.x * 0.5, at.z + 0.15);
      eye.set(e.x, y + Math.min(2.0, f.layout.cabin.h - 0.15 + (f.layout.type === 'platform' ? 0.9 : 0)), e.y);
      target.set(t.x, y + 1.0, t.y);
      return { eye, target };
    };
    walk.occupy(occ);
    // pets in the cabin ride along, and so do the ones following the character (they hop in)
    const pets: string[] = [];
    if (this.pets) {
      const floorY = f.base + f.stops[stop];
      const found = this.pets.petsFor((p) => {
        const q = this.local(f, p);
        return inCabin(f.layout, q.x, q.z);
      }, floorY, walk.pos, 3);
      const spots = [
        { x: at.x > 0 ? inner.x0 + 0.22 : inner.x1 - 0.22, z: inner.z0 + 0.25 },
        { x: at.x > 0 ? inner.x0 + 0.22 : inner.x1 - 0.22, z: (inner.z0 + inner.z1) / 2 },
        { x: -at.x * 0.5, z: inner.z0 + 0.22 },
      ];
      for (const pet of found) {
        const spot = pet.inside ? null : spots[pets.length % spots.length];
        this.pets.movePet(pet.id, spot ? this.plan(f, spot.x, spot.z) : null, floorY);
        pets.push(pet.id);
      }
    }
    this.ride = { inst, occ, pets };
  }

  private alight(): void {
    const ride = this.ride;
    if (!ride) return;
    const f = ride.inst.frame;
    const m = ride.inst.machine;
    if (f && m) for (const id of ride.pets) this.pets?.movePet(id, null, f.base + m.y);
    this.ride = null;
    if (this.walk?.occupation === ride.occ) this.walk.release();
  }

  private petInDoorway(inst: Inst): boolean {
    const f = inst.frame;
    const m = inst.machine;
    if (!f || !m || !this.pets || !this.walk) return false;
    return this.pets.petsFor((p) => {
      const q = this.local(f, p);
      return inDoorway(f.layout, q.x, q.z, 0.2);
    }, f.base + m.y, this.walk.pos, 0).length > 0;
  }

  /** move the 3D cabin, doors, indicator and buttons to the controller's state */
  private show(inst: Inst): void {
    const rt = inst.rt;
    const m = inst.machine;
    if (!rt || !m) return;
    if (m.y !== inst.shownY) {
      inst.shownY = m.y;
      rt.setCabin(m.y);
    }
    if (m.doors !== inst.shownDoors) {
      inst.shownDoors = m.doors;
      rt.setDoors(
        m.stops.map((_, k) => m.landingOpen(k)),
        m.doors,
      );
    }
    rt.setDisplay(m.shown, m.direction);
    if (m.queue.length !== inst.lit.length || m.queue.some((q, i) => q !== inst.lit[i])) {
      inst.lit = m.queue.slice();
      rt.setLit(inst.lit, inst.lit);
    }
  }

  /** open landing doors let people through at that floor only */
  private applyDoors(inst: Inst): void {
    const f = inst.frame;
    const m = inst.machine;
    if (!f || !m) return;
    f.doors.forEach((w, k) => (w.openY = m.landingOpen(k) >= PASSABLE ? f.base + f.stops[k] : CLOSED));
  }

  private volume(inst: Inst): number {
    const walk = this.walk;
    const f = inst.frame;
    const m = inst.machine;
    if (!walk || !f || !m) return 0;
    const d = Math.hypot(walk.pos.x - f.x, walk.pos.y - f.y, (walk.y - f.base - m.y) * 1.5);
    return Math.max(0, 1 - d / HEAR);
  }

  private local(f: Frame, p: Vec2): { x: number; z: number } {
    const dx = p.x - f.x;
    const dy = p.y - f.y;
    return { x: dx * f.c + dy * f.s, z: -dx * f.s + dy * f.c };
  }

  private plan(f: Frame, x: number, z: number): Vec2 {
    return { x: f.x + x * f.c - z * f.s, y: f.y + x * f.s + z * f.c };
  }

  // ---- the floor picker ----------------------------------------------------------------------

  private updatePanel(): void {
    const inst = this.ride?.inst ?? this.inside;
    this.setPanel(inst);
  }

  private setPanel(inst: Inst | null): void {
    const f = inst?.frame;
    const m = inst?.machine;
    if (!inst || !f || !m) {
      if (this.panelKey !== '') {
        this.panelKey = '';
        useLift.setState({ id: null, buttons: [], lit: [], riding: false });
      }
      return;
    }
    const riding = this.ride?.inst === inst;
    const key = `${inst.id}|${m.shown}|${m.direction}|${m.queue.join(',')}|${riding}`;
    if (key === this.panelKey) return;
    const fresh = !this.panelKey.startsWith(`${inst.id}|`);
    this.panelKey = key;
    useLift.setState({
      id: inst.id,
      title: inst.def.name,
      at: m.shown,
      dir: m.direction,
      lit: m.queue.slice(),
      riding,
      ...(fresh
        ? {
            buttons: f.floors.map((level, k) => ({ level, name: f.names[k] })),
            request: (stop: number) => this.request(inst, stop),
            open: () => this.open(inst),
          }
        : {}),
    });
  }
}
