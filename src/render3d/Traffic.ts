import * as THREE from 'three';
import { getFurniture, resolveColors } from '../catalog';
import type { FurnitureDef, WheelPart } from '../catalog/types';
import { ROAD_CELL, ROAD_SIDEWALK, type Vec2 } from '../model/types';
import { Character } from './Character';
import type { CharacterLook } from './characterTypes';
import type { WalkBox, WalkController, WalkVehicle } from './WalkController';
import { riderRig } from './vehicleSpots';
import { TRAFFIC_TYRES, type DriveIntent } from '../physics/drive';
import type { ImpactEvent, VehicleState, WalkPhysics } from '../physics/types';
import { dodge } from './drive/dodge';

const DIRS: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const key = (i: number, j: number) => `${i},${j}`;
const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

const dodgeStep = { x: 0, y: 0 };

interface Car {
  id: string;
  def: FurnitureDef;
  holder: THREE.Group;
  body: THREE.Object3D;
  cell: [number, number];
  dir: number;
  pos: Vec2;
  heading: number;
  speed: number;
  target: Vec2;
  box: WalkBox;
  honked: number;
  /** seconds it has waited for a child standing next to it (who may ask for a ride) */
  waited: number;
  /** physics: seconds left standing still after being hit (hazard lights blink) */
  crashed: number;
  hazard: THREE.Group | null;
  intent: DriveIntent;
  /** the neighbor at the wheel (null while the player has the car) */
  driver: Character | null;
  /** the player asked to drive it: −1 = no; else seconds since the driver got out (−0.5 while braking) */
  handing: number;
  /** the player has the car (drives it, or left it parked somewhere) */
  borrowed: boolean;
  /** what the walk controller sees: every car can be borrowed */
  vehicle: WalkVehicle;
}

/** the prompt of a car that still has its driver */
const ASK = 'לבקש מהנהג/ת לנסוע ברכב';
/** what the driver says, handing over the keys */
const KIND_WORDS = ['בבקשה, תיהנו! 🚗', 'סעו בזהירות! 😊', 'בכיף, תיהנו מהנסיעה! 🙂'];
/** seconds from the driver getting out until the player sits in the car */
const STEP_OUT = 1.1;

const hazardMaterial = new THREE.MeshBasicMaterial({ color: '#ffae1a', toneMapped: false });
const hazardGeometry = new THREE.SphereGeometry(0.075, 10, 8);

/** Four blinking orange lamps at the corners of a car (hazard lights after a crash). */
function makeHazards(def: FurnitureDef): THREE.Group {
  const g = new THREE.Group();
  const { w, d, h } = def.size;
  const y = Math.min(h * 0.5, 0.85);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const m = new THREE.Mesh(hazardGeometry, hazardMaterial);
      m.position.set(sx * (w / 2 - 0.12), y, sz * (d / 2 + 0.01));
      m.castShadow = false;
      g.add(m);
    }
  }
  g.visible = false;
  return g;
}

interface Walker {
  character: Character;
  pos: Vec2;
  heading: number;
  from: string;
  to: Vec2;
  toKey: string;
  speed: number;
  pause: number;
  greeted: number;
  /** a driver who lent the player their car (removed again when walk mode ends) */
  lent?: boolean;
}

const CAR_COLORS = ['#c0392b', '#2f6f9f', '#e9e4d8', '#3d4a52', '#d9a441', '#5e8c6a', '#8e5aa8'];
/** cars whose body takes one of CAR_COLORS (the taxi stays yellow, the minibus white) */
const RECOLOR = new Set(['car-compact', 'car-family', 'car-pickup']);

/**
 * Life on the streets while walking around: a few cars that drive along the roads (keeping to the
 * right, turning at junctions, waiting for anyone in their way) and neighbors strolling on the
 * sidewalks. They are not part of the project – they appear wherever there are roads.
 */
export class Traffic {
  readonly group = new THREE.Group();
  /** obstacles for the walk world (kept up to date every frame) */
  readonly boxes: WalkBox[] = [];
  private cars: Car[] = [];
  private walkers: Walker[] = [];
  private roads = new Set<string>();
  private roadKey: unknown = null;
  private groundAt: (x: number, y: number) => number = () => 0;
  /** rigid bodies for the cars (null = they drive kinematically, as before the physics loaded) */
  private physics: WalkPhysics | null = null;
  private state: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  private hidden = false;
  private time = 0;
  private looks: (seed: number) => CharacterLook | null = () => null;
  private lookSeed = 101;
  /** the cars as walk-mode vehicles (the walk world lists them: the player can ask for a ride) */
  readonly vehicles: WalkVehicle[] = [];
  /** a driver says something to the player (shown as a toast) */
  onSay: (text: string) => void = () => {};
  private onImpact = (e: ImpactEvent): void => {
    if (e.kind !== 'traffic' || e.dv < 1.6) return;
    const car = this.cars.find((c) => c.id === e.id);
    // hit hard: it stops where it ends up, hazards on, for a while
    if (car) car.crashed = Math.max(car.crashed, 6 + Math.min(6, e.dv));
  };

  /** Give the cars rigid bodies (or take them away: null). */
  setPhysics(p: WalkPhysics | null): void {
    if (this.physics === p) return;
    if (this.physics) {
      this.physics.impacts.delete(this.onImpact);
      for (const c of this.cars) this.physics.removeTraffic(c.id);
    }
    this.physics = p;
    if (p) {
      p.impacts.add(this.onImpact);
      for (const c of this.cars) if (!c.borrowed) p.addTraffic(c.id, c.def, c.holder);
      this.hidden = false;
    }
    for (const c of this.cars) {
      c.crashed = 0;
      if (c.hazard) c.hazard.visible = false;
    }
  }

  /** Rebuild for a road layout. `looks` supplies appearances for the neighbors. */
  setRoads(roads: [number, number][], groundAt: (x: number, y: number) => number, looks: (seed: number) => CharacterLook | null): void {
    if (roads === this.roadKey) return;
    this.roadKey = roads;
    this.groundAt = groundAt;
    this.roads = new Set(roads.map(([i, j]) => key(i, j)));
    this.looks = looks;
    for (const c of this.cars) {
      this.group.remove(c.holder);
      this.physics?.removeTraffic(c.id);
      c.driver?.dispose();
    }
    for (const w of this.walkers) {
      this.group.remove(w.character.root);
      w.character.dispose();
    }
    this.cars = [];
    this.walkers = [];
    this.boxes.length = 0;
    this.vehicles.length = 0;
    if (roads.length < 6) return;

    // cars: one per ~14 road cells, at most 4
    const carCount = Math.min(4, Math.max(1, Math.floor(roads.length / 14)));
    const models = ['car-compact', 'car-family', 'car-taxi', 'minibus'];
    for (let n = 0; n < carCount; n++) {
      const def = getFurniture(models[n % models.length]);
      if (!def?.vehicle) continue;
      const cell = roads[Math.floor(((n + 0.37) / carCount) * roads.length) % roads.length];
      const dir = this.exits(cell, -1)[0];
      if (dir === undefined) continue;
      const colors = resolveColors(def, RECOLOR.has(def.id) ? { body: CAR_COLORS[(n * 3 + 1) % CAR_COLORS.length] } : undefined);
      const body = def.build({ colors });
      const holder = new THREE.Group();
      holder.add(body);
      holder.userData.body = body;
      holder.rotation.order = 'YXZ';
      this.group.add(holder);
      const start = this.lanePoint(cell, dir, 0.5);
      const hazard = makeHazards(def);
      holder.add(hazard);
      const heading = Math.atan2(DIRS[dir][0], DIRS[dir][1]);
      holder.position.set(start.x, groundAt(start.x, start.y), start.y);
      holder.rotation.y = heading;
      const car: Car = {
        id: `traffic-${n}`,
        def,
        holder,
        body,
        cell: [cell[0], cell[1]],
        dir,
        pos: start,
        heading,
        speed: 0,
        target: this.lanePoint(cell, dir, 1),
        box: { id: `traffic-${n}`, x: start.x, y: start.y, hw: def.size.w / 2, hd: def.size.d / 2, rotation: -heading, y0: 0, y1: def.size.h },
        honked: 0,
        waited: 0,
        crashed: 0,
        hazard,
        intent: { speed: 0, yawRate: 0, ...TRAFFIC_TYRES },
        driver: null,
        handing: -1,
        borrowed: false,
        vehicle: { id: `traffic-${n}`, def, holder, transient: true, prompt: ASK },
      };
      car.vehicle.handover = () => this.handover(car);
      this.seatDriver(car);
      this.cars.push(car);
      this.vehicles.push(car.vehicle);
      this.physics?.addTraffic(car.id, def, holder);
      this.boxes.push(car.box);
    }

    // neighbors on the sidewalks
    const count = Math.min(6, Math.max(2, Math.floor(roads.length / 9)));
    for (let n = 0; n < count; n++) {
      const look = looks(n * 7 + 3);
      if (!look) break;
      const cell = roads[Math.floor(((n + 0.71) / count) * roads.length) % roads.length];
      const corner = n % 4;
      const character = new Character(look);
      this.group.add(character.root);
      const pos = this.corner(cell[0], cell[1], corner);
      const w: Walker = { character, pos: { ...pos }, heading: 0, from: '', to: pos, toKey: `${cell[0]},${cell[1]},${corner}`, speed: 1.1 + (n % 3) * 0.15, pause: n * 0.7, greeted: 0 };
      this.walkers.push(w);
    }
  }

  /** Directions a car in `cell` may take, never back the way it came unless it is a dead end. */
  private exits(cell: [number, number], from: number): number[] {
    const out: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (d === (from + 2) % 4 && from >= 0) continue;
      if (this.roads.has(key(cell[0] + DIRS[d][0], cell[1] + DIRS[d][1]))) out.push(d);
    }
    if (!out.length && from >= 0 && this.roads.has(key(cell[0] + DIRS[(from + 2) % 4][0], cell[1] + DIRS[(from + 2) % 4][1]))) out.push((from + 2) % 4);
    return out;
  }

  /** A point in the right-hand lane of `cell` when travelling in direction `dir`; t = 0 centre … 1 the far edge. */
  private lanePoint(cell: [number, number], dir: number, t: number): Vec2 {
    const [dx, dy] = DIRS[dir];
    const cx = (cell[0] + 0.5) * ROAD_CELL;
    const cy = (cell[1] + 0.5) * ROAD_CELL;
    const lane = 1.5;
    // right of the travel direction (forward x up = right): (dx,dy) -> (-dy, dx)
    return { x: cx + dx * ROAD_CELL * 0.5 * t - dy * lane, y: cy + dy * ROAD_CELL * 0.5 * t + dx * lane };
  }

  /** Sidewalk corner n (0 NW, 1 NE, 2 SE, 3 SW) of a road cell. */
  private corner(i: number, j: number, n: number): Vec2 {
    const m = ROAD_SIDEWALK / 2;
    const x0 = i * ROAD_CELL + m;
    const x1 = (i + 1) * ROAD_CELL - m;
    const y0 = j * ROAD_CELL + m;
    const y1 = (j + 1) * ROAD_CELL - m;
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ][n];
  }

  /** Where a neighbor standing on a corner can go next. */
  private nextCorner(k: string, avoid: string): { key: string; pos: Vec2 } {
    const [i, j, n] = k.split(',').map(Number);
    const options: [number, number, number][] = [
      [i, j, (n + 1) % 4],
      [i, j, (n + 3) % 4],
    ];
    // the matching corner of the neighbouring road cells (continuous sidewalk)
    const west = n === 0 || n === 3;
    const north = n === 0 || n === 1;
    const ni = i + (west ? -1 : 1);
    const nj = j + (north ? -1 : 1);
    if (this.roads.has(key(ni, j))) options.push([ni, j, n === 0 ? 1 : n === 1 ? 0 : n === 2 ? 3 : 2]);
    if (this.roads.has(key(i, nj))) options.push([i, nj, n === 0 ? 3 : n === 3 ? 0 : n === 1 ? 2 : 1]);
    const usable = options.filter((o) => o.join(',') !== avoid);
    const pick = (usable.length ? usable : options)[Math.floor(Math.random() * (usable.length || options.length))];
    return { key: pick.join(','), pos: this.corner(pick[0], pick[1], pick[2]) };
  }

  /** move the 3D car (and its obstacle box) to where it is; spin the wheels */
  private place(car: Car, steer: number, dt: number): void {
    car.holder.position.set(car.pos.x, this.groundAt(car.pos.x, car.pos.y), car.pos.y);
    car.holder.rotation.y = car.heading;
    for (const w of (car.body.userData.wheels ?? []) as WheelPart[]) {
      w.spin.rotation.x += (car.speed * dt) / Math.max(0.05, w.radius);
      if (w.steer) w.steer.rotation.y = steer;
    }
    car.box.x = car.pos.x;
    car.box.y = car.pos.y;
    car.box.rotation = -car.heading;
  }

  /** After a crash: drive on from where it is, or – knocked off its lane and nobody watching – back onto it. */
  private recover(car: Car, me: Vec2): void {
    if (car.hazard) car.hazard.visible = false;
    const i = Math.floor(car.pos.x / ROAD_CELL);
    const j = Math.floor(car.pos.y / ROAD_CELL);
    const lane = this.lanePoint(car.cell, car.dir, 0);
    const [dx, dy] = DIRS[car.dir];
    const across = Math.abs((car.pos.x - lane.x) * dy - (car.pos.y - lane.y) * dx);
    const off = !this.roads.has(key(i, j)) || across > 2 || Math.abs(wrap(Math.atan2(dx, dy) - car.heading)) > 1;
    if (!off) return;
    if (Math.hypot(me.x - car.pos.x, me.y - car.pos.y) < 18) {
      car.crashed = 2; // still being looked at: wait a little longer
      return;
    }
    car.pos = { ...lane };
    car.heading = Math.atan2(dx, dy);
    car.speed = 0;
    car.target = this.lanePoint(car.cell, car.dir, 1);
    this.physics?.place(car.id, lane.x, this.groundAt(lane.x, lane.y), lane.y, car.heading, 0);
  }

  // ---- borrowing a car ------------------------------------------------------------------------

  /** a neighbor sits at the wheel (hands on it) */
  private seatDriver(car: Car): void {
    const look = this.looks(this.lookSeed++ * 13 + 5);
    if (!look) return;
    const spec = car.def.vehicle!;
    const r = spec.rider;
    const ch = new Character(look);
    ch.setPose(r.pose === 'stand' ? 'stand' : r.pose, r.y, riderRig(spec));
    ch.root.position.set(r.x, 0, r.z);
    car.holder.add(ch.root);
    ch.update(0.016, 0);
    car.driver = ch;
  }

  /** The player asks for the car: it stops, the driver gets out. Seconds until it is free (0 = now). */
  private handover(car: Car): number {
    if (car.borrowed) return 0;
    if (car.handing < 0) {
      car.handing = -0.5;
      car.crashed = 0;
    }
    if (car.handing < 0) return 1 + Math.abs(car.speed) * 0.3 + STEP_OUT;
    return Math.max(0.01, STEP_OUT - car.handing);
  }

  /** the driver steps out on the driver's side, waves and wishes a good ride, then strolls off */
  private stepOut(car: Car, me: Vec2): void {
    car.handing = 0;
    const ch = car.driver;
    car.driver = null;
    if (!ch) {
      this.onSay(KIND_WORDS[0]);
      return;
    }
    const phi = car.holder.rotation.y;
    const lx = car.def.size.w / 2 + 0.55;
    const lz = car.def.vehicle!.rider.z;
    const pos = { x: car.pos.x + lx * Math.cos(phi) + lz * Math.sin(phi), y: car.pos.y - lx * Math.sin(phi) + lz * Math.cos(phi) };
    car.holder.remove(ch.root);
    this.group.add(ch.root);
    ch.setPose('stand');
    ch.root.rotation.set(0, 0, 0);
    const heading = Math.atan2(me.x - pos.x, me.y - pos.y);
    ch.gesture('wave');
    // to the nearest sidewalk corner of the road it stopped on
    const i = Math.floor(pos.x / ROAD_CELL);
    const j = Math.floor(pos.y / ROAD_CELL);
    let best = { key: `${car.cell[0]},${car.cell[1]},0`, pos: this.corner(car.cell[0], car.cell[1], 0) };
    let bestD = Infinity;
    for (const [ci, cj] of [[i, j], car.cell]) {
      if (!this.roads.has(key(ci, cj))) continue;
      for (let n = 0; n < 4; n++) {
        const c = this.corner(ci, cj, n);
        const d = Math.hypot(c.x - pos.x, c.y - pos.y);
        if (d < bestD) {
          bestD = d;
          best = { key: `${ci},${cj},${n}`, pos: c };
        }
      }
    }
    this.walkers.push({ character: ch, pos, heading, from: '', to: best.pos, toKey: best.key, speed: 1.15, pause: 2.6, greeted: 30, lent: true });
    this.onSay(KIND_WORDS[Math.floor(Math.random() * KIND_WORDS.length)]);
  }

  /** the car is the player's now: the walk controller drives it (no traffic body any more) */
  private lend(car: Car): void {
    car.handing = -1;
    car.borrowed = true;
    car.speed = 0;
    car.vehicle.prompt = undefined;
    if (car.hazard) car.hazard.visible = false;
    this.physics?.removeTraffic(car.id);
  }

  /** Back into the traffic (far from the player, or walk mode ends): on a lane, with a new driver. */
  private giveBack(car: Car, me: Vec2 | null): void {
    // the road cell it is on, or the nearest one (away from the player)
    let cell: [number, number] = [Math.floor(car.pos.x / ROAD_CELL), Math.floor(car.pos.y / ROAD_CELL)];
    if (!this.roads.has(key(cell[0], cell[1]))) {
      let bestD = Infinity;
      for (const k of this.roads) {
        const [i, j] = k.split(',').map(Number);
        const cx = (i + 0.5) * ROAD_CELL;
        const cy = (j + 0.5) * ROAD_CELL;
        if (me && Math.hypot(cx - me.x, cy - me.y) < 30) continue;
        const d = Math.hypot(cx - car.pos.x, cy - car.pos.y);
        if (d < bestD) {
          bestD = d;
          cell = [i, j];
        }
      }
    }
    const dir = this.exits(cell, -1)[0] ?? 0;
    car.cell = cell;
    car.dir = dir;
    car.pos = this.lanePoint(cell, dir, 0.5);
    car.heading = Math.atan2(DIRS[dir][0], DIRS[dir][1]);
    car.speed = 0;
    car.target = this.lanePoint(cell, dir, 1);
    car.borrowed = false;
    car.handing = -1;
    car.crashed = 0;
    car.vehicle.prompt = ASK;
    car.holder.rotation.set(0, car.heading, 0);
    this.place(car, 0, 0);
    if (this.physics) {
      this.physics.addTraffic(car.id, car.def, car.holder);
      this.physics.place(car.id, car.pos.x, this.groundAt(car.pos.x, car.pos.y), car.pos.y, car.heading, 0);
    }
    if (!car.driver) this.seatDriver(car);
  }

  /** Walk mode ends: every borrowed car back on the road, the drivers who lent them go home. */
  returnAll(): void {
    for (const car of this.cars) if (car.borrowed || car.handing !== -1) this.giveBack(car, null);
    this.walkers = this.walkers.filter((w) => {
      if (!w.lent) return true;
      this.group.remove(w.character.root);
      w.character.dispose();
      return false;
    });
  }

  update(dt: number, walker: WalkController, onHonk: () => void, obstacle?: { x: number; z: number }): void {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const me = walker.pos;
    const phys = this.physics;
    const st = this.state;
    if (phys) {
      // a mini-game took the traffic off the streets: no bodies either
      const hidden = !this.group.visible;
      if (hidden !== this.hidden) {
        this.hidden = hidden;
        for (const c of this.cars) phys.setEnabled(c.id, !hidden);
      }
      if (hidden) return;
    }
    for (const car of this.cars) {
      const toMe = Math.hypot(me.x - car.pos.x, me.y - car.pos.y);
      if (car.driver) {
        // the driver is only animated nearby (and only drawn where you could see them through a window)
        car.driver.root.visible = toMe < 70;
        if (toMe < 35) car.driver.update(dt, 0);
      }
      if (car.borrowed) {
        // the player's car: it is where the player drove / left it; back into the traffic once left far behind
        const h = car.holder;
        car.pos.x = h.position.x;
        car.pos.y = h.position.z;
        car.heading = h.rotation.y;
        car.speed = 0;
        car.box.x = car.pos.x;
        car.box.y = car.pos.y;
        car.box.rotation = -car.heading;
        if (walker.currentVehicle !== car.vehicle && toMe > 45) this.giveBack(car, me);
        continue;
      }
      if (phys && phys.read(car.id, st)) {
        car.pos.x = st.x;
        car.pos.y = st.z;
        car.heading = st.yaw;
        car.speed = st.vx * Math.sin(st.yaw) + st.vz * Math.cos(st.yaw);
      }
      if (car.handing !== -1) {
        // the player asked for a ride: brakes and hazard lights, then the driver gets out
        if (phys) phys.drive(car.id, null, this.groundAt(car.pos.x, car.pos.y));
        else {
          car.speed = Math.max(0, car.speed - 8 * dt);
          car.pos.x += Math.sin(car.heading) * car.speed * dt;
          car.pos.y += Math.cos(car.heading) * car.speed * dt;
        }
        if (car.hazard) car.hazard.visible = Math.sin(this.time * Math.PI * 3) > 0;
        if (car.handing < 0) {
          if (Math.abs(car.speed) < 0.35) this.stepOut(car, me);
        } else {
          car.handing += dt;
          if (car.handing >= STEP_OUT) this.lend(car);
        }
        this.place(car, 0, dt);
        continue;
      }
      if (phys && car.crashed > 0) {
        // hit: brakes on, hazard lights, then back to its lane
        car.crashed -= dt;
        phys.drive(car.id, null, this.groundAt(car.pos.x, car.pos.y));
        if (car.hazard) car.hazard.visible = car.crashed > 0 && Math.sin(this.time * Math.PI * 3) > 0;
        if (car.crashed <= 0) this.recover(car, me);
        this.place(car, 0, dt);
        continue;
      }
      // arrived at the edge of the cell: move on to the next one and choose where to go
      if (Math.hypot(car.target.x - car.pos.x, car.target.y - car.pos.y) < 1.2) {
        const next: [number, number] = [car.cell[0] + DIRS[car.dir][0], car.cell[1] + DIRS[car.dir][1]];
        if (this.roads.has(key(next[0], next[1]))) {
          car.cell = next;
          const exits = this.exits(next, car.dir);
          // prefer going straight, sometimes turn
          const straight = exits.includes(car.dir) && Math.random() < 0.6;
          car.dir = straight ? car.dir : (exits[Math.floor(Math.random() * exits.length)] ?? (car.dir + 2) % 4);
        } else car.dir = (car.dir + 2) % 4;
        car.target = this.lanePoint(car.cell, car.dir, 1);
      }
      // anything in the way? (the player, on foot or driving, and other cars)
      const fx = Math.sin(car.heading);
      const fy = Math.cos(car.heading);
      let blocked = false;
      const ahead = (p: Vec2, margin: number) => {
        const rx = p.x - car.pos.x;
        const ry = p.y - car.pos.y;
        const along = rx * fx + ry * fy;
        const across = Math.abs(-rx * fy + ry * fx);
        return along > 0 && along < 5 + car.speed * 0.9 + margin && across < 1.5 + margin * 0.3;
      };
      if (walker.y < 1 && ahead(me, walker.driving ? 1.5 : 0)) blocked = true;
      // stopped for a child who walks up to it: the driver waits a little (they may ask for a ride)
      const askReach = Math.max(car.def.size.w, car.def.size.d) / 2 + 1.6;
      const waiting = !walker.driving && walker.y < 1 && toMe < askReach && car.speed < 1.5 && car.waited < 10;
      if (waiting) car.waited += dt;
      else if (toMe > askReach + 2) car.waited = 0;
      if (obstacle && ahead({ x: obstacle.x, y: obstacle.z }, 2)) blocked = true;
      for (const other of this.cars) if (other !== car && ahead(other.pos, 2)) blocked = true;
      car.honked -= dt;
      // (no honking at the child it waits for)
      if (waiting) car.honked = Math.max(car.honked, 2);
      blocked ||= waiting;
      if (blocked && car.speed < 0.3 && car.honked <= 0 && Math.hypot(me.x - car.pos.x, me.y - car.pos.y) < 7) {
        car.honked = 6;
        onHonk();
      }
      const cruise = Math.min(7, car.def.vehicle!.maxSpeed * 0.5);
      const want = wrap(Math.atan2(car.target.x - car.pos.x, car.target.y - car.pos.y) - car.heading);
      const targetSpeed = blocked ? 0 : cruise * (Math.abs(want) > 0.5 ? 0.5 : 1);
      car.speed += Math.max(-9 * dt, Math.min(2.5 * dt, targetSpeed - car.speed));
      const steer = Math.max(-0.5, Math.min(0.5, want));
      const yawRate = (car.speed / car.def.vehicle!.wheelbase) * Math.tan(steer) * 1.6;
      if (phys) {
        // the tyres push towards what the driver wants; the solver handles whoever is in the way
        car.intent.speed = car.speed;
        car.intent.yawRate = yawRate;
        phys.drive(car.id, car.intent, this.groundAt(car.pos.x, car.pos.y));
      } else {
        car.heading += yawRate * dt;
        car.pos.x += Math.sin(car.heading) * car.speed * dt;
        car.pos.y += Math.cos(car.heading) * car.speed * dt;
      }
      this.place(car, steer, dt);
    }

    for (const w of this.walkers) {
      const toMe = Math.hypot(me.x - w.pos.x, me.y - w.pos.y);
      w.greeted -= dt;
      let speed = 0;
      if (toMe < 2.6 && walker.y < 1 && !walker.driving && w.greeted <= 0) {
        // stop, turn to the player and wave
        w.greeted = 14;
        w.pause = 2.4;
        w.heading = Math.atan2(me.x - w.pos.x, me.y - w.pos.y);
        w.character.gesture('wave');
      }
      if (w.pause > 0) w.pause -= dt;
      else {
        const dx = w.to.x - w.pos.x;
        const dy = w.to.y - w.pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.25) {
          const next = this.nextCorner(w.toKey, w.from);
          w.from = w.toKey;
          w.toKey = next.key;
          w.to = next.pos;
          if (Math.random() < 0.15) w.pause = 1 + Math.random() * 3;
        } else {
          speed = w.speed;
          w.heading += wrap(Math.atan2(dx, dy) - w.heading) * Math.min(1, dt * 6);
          w.pos.x += Math.sin(w.heading) * speed * dt;
          w.pos.y += Math.cos(w.heading) * speed * dt;
        }
      }
      // the player's vehicle coming: a quick step aside (kid-friendly: nobody is ever run over)
      const mover = walker.vehicleMover;
      if (mover && toMe < 20 && dodge(w.pos, mover, dt, dodgeStep)) {
        w.pos.x += dodgeStep.x;
        w.pos.y += dodgeStep.y;
        speed = Math.max(speed, 2.5);
      }
      w.character.root.position.set(w.pos.x, this.groundAt(w.pos.x, w.pos.y), w.pos.y);
      w.character.root.rotation.y = w.heading;
      // far away neighbors are not animated (and not drawn)
      const visible = toMe < 90;
      w.character.root.visible = visible;
      if (visible) w.character.update(dt, speed);
    }
    // drivers who lent their car stroll around for a while; not too many at once
    if (this.walkers.length > 9) {
      const i = this.walkers.findIndex((w) => w.lent && Math.hypot(me.x - w.pos.x, me.y - w.pos.y) > 40);
      if (i >= 0) {
        const [w] = this.walkers.splice(i, 1);
        this.group.remove(w.character.root);
        w.character.dispose();
      }
    }
  }
}
