import * as THREE from 'three';
import { getFurniture, resolveColors } from '../catalog';
import type { FurnitureDef, WheelPart } from '../catalog/types';
import type { Vec2 } from '../model/types';
import { laneAt, projectLane, type Lane } from '../model/roads/geometry';
import { roadQuery, type RoadQuery } from '../model/roads/query';
import { approachOf, drivesIn } from '../model/roads/rules';
import { roadClock, signalState } from '../model/roads/signals';
import { newStreetLife, type StreetLife } from '../model/roads/users';
import { ASPHALT_Y } from '../model/roads/types';
import { Character } from './Character';
import type { CharacterLook } from './characterTypes';
import type { WalkBox, WalkController, WalkVehicle } from './WalkController';
import { riderRig } from './vehicleSpots';
import { TRAFFIC_TYRES, type DriveIntent } from '../physics/drive';
import { BLINK, HAZARD, LEFT, RIGHT } from '../physics/turnSignal';
import { topSpeedOf } from '../physics/vehicleParams';
import type { ImpactEvent, VehicleState, WalkPhysics } from '../physics/types';
import { crossingDistance, followingLimit, stopLimit, threatens, walkPhase, type Crossing } from '../model/roads/priority';
import type { Mover } from './drive/dodge';
import { Nerves } from './drive/nerves';
import { signalLamps, type SignalLamps } from './drive/signalLamps';
import { budget } from './render/budget';
import { NapGroup } from './render/napping';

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
  /** the lane it follows, how far along it is, and the lane it takes after it */
  lane: Lane;
  s: number;
  next: Lane | null;
  pos: Vec2;
  /** height of the road under it */
  z: number;
  heading: number;
  speed: number;
  box: WalkBox;
  honked: number;
  /** seconds it has waited for a child standing next to it (who may ask for a ride) */
  waited: number;
  /** seconds it has been standing at a stop line */
  stopped: number;
  /** physics: seconds left standing still after being hit (hazard lights blink) */
  crashed: number;
  /** … and how long it has been in the way since it was hit, s */
  stood?: number;
  lamps: SignalLamps;
  intent: DriveIntent;
  /** the neighbor at the wheel (null while the player has the car) */
  driver: Character | null;
  /** the player asked to drive it: −1 = no; else seconds since the driver got out (−0.5 while braking) */
  handing: number;
  /** the player has the car (drives it, or left it parked somewhere) */
  borrowed: boolean;
  passing?: boolean;
  /** seconds until it looks again for a street nearer to the player (none found: flying over the country) */
  retry?: number;
  /** what the walk controller sees: every car can be borrowed */
  vehicle: WalkVehicle;
  /** taken off the streets while the simulation budget is short (`budget.sim`): hidden, no body, not simulated */
  offstage?: boolean;
  /** far away with a short budget the driver decides every few ticks: what it decided last */
  steer?: number;
  pitch?: number;
  /** seconds it has been standing (`life`) */
  idle?: number;
  /** seconds it has been waiting for another car that stands in its way (and may be waiting for this one) */
  jam?: number;
  /** seconds it has been waiting for the player's car that stands near, but not on its way */
  shy?: number;
  /** seconds it has been standing before a crossing for somebody who does not set out */
  polite?: number;
  /** seconds it has been nose to nose with somebody, on and off (two that cannot get past each other) */
  wedged?: number;
  /** the driver would like to move on */
  wants?: boolean;
  /** spreads those decisions over the ticks */
  slot: number;
}

/** the prompt of a car that still has its driver */
const ASK = 'לבקש מהנהג/ת לנסוע ברכב';
/** what the driver says, handing over the keys */
const KIND_WORDS = ['בבקשה, תיהנו! 🚗', 'סעו בזהירות! 😊', 'בכיף, תיהנו מהנסיעה! 🙂'];
/** seconds from the driver getting out until the player sits in the car */
const STEP_OUT = 1.1;
/** at most this many cars and neighbours on the streets */
const MAX_CARS = 12;
const MAX_WALKERS = 10;
/** cars / neighbours further from the player than this reappear nearer (a big city keeps its life around you) */
const BUBBLE = 230;
/** seconds between searches for a nearer street when none was found */
const SPAWN_RETRY = 0.75;
const WALK_BUBBLE = 140;
/**
 * With a short simulation budget (`budget.sim` < 1, render/budget.ts): fewer cars drive (never fewer than
 * MIN_CARS; a car only leaves the streets this far from the player – out of sight – and never the player's
 * own), and beyond THIN_FROM meters the drivers decide every few ticks while their cars roll on.
 */
const MIN_CARS = 3;
const OFFSTAGE = 120;
const THIN_FROM = 110;
/** neighbors on the sidewalks are not drawn beyond this (m); with a short budget, those beyond it may wait */
const WALKER_SEEN = 90;
/** comfortable braking and lateral acceleration (m/s²) */
const BRAKE = 4.2;
const LATERAL = 2.6;
/** lanes shorter than this join two streets: what lies behind them counts as next, m */
const STUB = 4;
/** drivers signal this far before a turn, and only where somebody could see it, m */
const SIGNAL_FROM = 32;
const SIGNAL_SEEN = 120;
/** how long a driver waits for a car that stands in the way before squeezing past it, s */
const PATIENCE = 5;
/** … and before it gives up on a street two cars have closed for each other, s */
const WEDGED = 24;
/** a car that was hit is towed away after this long (whoever keeps pushing it could never go on), s */
const TOWED = 12;
/** half width of the vehicles that keep out of the alleys (vans, pickups), m */
const WIDE = 1.1;

interface Walker {
  character: Character;
  pos: Vec2;
  heading: number;
  /** pedestrian network nodes: came from, going to */
  from: number;
  to: number;
  speed: number;
  pause: number;
  greeted: number;
  stripe?: Crossing;
  waitingFor?: number;
  animTime?: number;
  /** a driver who lent the player their car (removed again when walk mode ends) */
  lent?: boolean;
  /** shaken by a vehicle or a runner that came too close (made when it first happens) */
  nerves?: Nerves;
}

const CAR_COLORS = ['#c0392b', '#2f6f9f', '#e9e4d8', '#3d4a52', '#d9a441', '#5e8c6a', '#8e5aa8'];
/** cars whose body takes one of CAR_COLORS (the taxi stays yellow, the minibus white) */
const RECOLOR = new Set(['car-compact', 'car-family', 'car-pickup']);
const MODELS = ['car-compact', 'car-family', 'car-taxi', 'minibus', 'car-pickup', 'car-family'];

type LanePoint = { x: number; y: number; z: number; hx: number; hy: number };
const tmp: LanePoint = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
const pa: LanePoint = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
const pb: LanePoint = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };

/** index of the lane segment that holds arc length s */
function segOf(l: Lane, s: number): number {
  let lo = 0;
  let hi = l.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (l.cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Life on the streets while walking around: cars that follow the traffic lanes (keeping to the right,
 * round the curves and roundabouts, over the bridges and up the ramps, stopping at red lights and stop
 * signs, giving way where they must and waiting for anyone in their way) and neighbours strolling on
 * the sidewalks, crossing at the crossings. They are not part of the project – they appear wherever
 * there are roads (grid streets and the street network alike: model/roads).
 */
/** The lanes from which every way ends somewhere without going on (or leads into a `closed` one). */
function blindLanes(lanes: Lane[], closed?: Uint8Array): Set<number> {
  const out = new Set<number>();
  const open = lanes.map((l) => l.next.length);
  const list = lanes.filter((l) => !l.next.length || closed?.[l.id]);
  for (let l = list.pop(); l; l = list.pop()) {
    if (out.has(l.id)) continue;
    out.add(l.id);
    for (const p of l.prev) if (--open[p] === 0) list.push(lanes[p]);
  }
  return out;
}

/** Which side a driver signals for a way through a junction (by lane id): turns, exits of roundabouts, ramps. */
export function turnSides(lanes: Lane[], junction: (id: string) => { ends: unknown[]; kind: string; ring?: unknown } | undefined): Uint8Array {
  const out = new Uint8Array(lanes.length);
  for (const l of lanes) {
    if (l.kind !== 'link' || !l.node) continue;
    const j = junction(l.node);
    if (!j || (j.ends.length < 3 && j.kind !== 'taper')) continue;
    if (j.ring) {
      if (l.prev.some((p) => lanes[p].kind === 'ring')) out[l.id] = RIGHT;
      continue;
    }
    laneAt(l, 0, pa);
    laneAt(l, l.len, pb);
    // + = to the right (y runs south)
    const by = Math.atan2(pa.hx * pb.hy - pa.hy * pb.hx, pa.hx * pb.hx + pa.hy * pb.hy);
    if (j.kind === 'taper') out[l.id] = l.turn === 1 ? RIGHT : l.turn === -1 ? LEFT : 0;
    else if (Math.abs(by) > 0.6 && Math.abs(by) < 2.5) out[l.id] = by > 0 ? RIGHT : LEFT;
  }
  return out;
}

export class Traffic {
  readonly group = new NapGroup();
  /** obstacles for the walk world (kept up to date every frame) */
  readonly boxes: WalkBox[] = [];
  private cars: Car[] = [];
  private walkers: Walker[] = [];
  private q: RoadQuery = roadQuery({ roads: [] });
  private roadKey: unknown = null;
  private groundAt: (x: number, y: number) => number = () => 0;
  /** rigid bodies for the cars (null = they drive kinematically, as before the physics loaded) */
  private physics: WalkPhysics | null = null;
  private state: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  private hidden = false;
  /** the player's vehicle this tick (null = on foot) */
  private mover: Mover | null = null;
  private moverY = 0;
  private time = 0;
  /** ticks so far (the far drivers' turns with a short budget) */
  private tick = 0;
  /** seconds until a car taken off the streets may look for a way back */
  private backT = 0;
  private looks: (seed: number) => CharacterLook | null = () => null;
  private lookSeed = 101;
  /** road lanes, weighted by length (spawning) */
  private roadLanes: Lane[] = [];
  private roadLength = 0;
  /** lanes that lead to a dead end without a place to turn: nobody drives into them */
  private blind: ReadonlySet<number> = new Set();
  /** the lanes that lead a van into an alley sooner or later */
  private slim: ReadonlySet<number> = new Set();
  /** lanes that have the right of way into a junction (node id → lanes) */
  private priority = new Map<string, Lane[]>();
  /** the side to signal for every way through a junction, by lane id */
  private sides: Uint8Array = new Uint8Array(0);
  /** lanes of the narrow alleys (by lane id) */
  private tight = new Uint8Array(0);
  /** lane id → meters from its end back to the painted stop line */
  private lines = new Map<number, number>();
  private rnd = 1;
  /** the cars as walk-mode vehicles (the walk world lists them: the player can ask for a ride) */
  readonly vehicles: WalkVehicle[] = [];
  /** a driver says something to the player (shown as a toast) */
  onSay: (text: string) => void = () => {};
  private onImpact = (e: ImpactEvent): void => {
    if (e.dv >= 3 || e.broke) {
      for (const w of this.walkers) {
        if (w.stripe || w.pause > 0 || Math.abs(w.character.root.position.y - e.y) > 2.5) continue;
        const dx = e.x - w.pos.x,
          dz = e.z - w.pos.y;
        if (dx * dx + dz * dz > 100) continue;
        w.heading = Math.atan2(dx, dz);
        w.pause = 0.55 + this.random() * 0.45;
      }
    }
    if (e.kind !== 'traffic' || e.dv < 1.6) return;
    const car = this.cars.find((c) => c.id === e.id);
    // hit hard: it stops where it ends up, hazards on, for a while
    if (car) car.crashed = Math.max(car.crashed, 6 + Math.min(6, e.dv));
  };

  /** deterministic pseudo random 0…1 */
  private random(): number {
    this.rnd = (this.rnd * 16807) % 2147483647;
    return (this.rnd - 1) / 2147483646;
  }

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
      for (const c of this.cars) if (c.offstage) p.setEnabled(c.id, false);
      this.hidden = false;
    }
    for (const c of this.cars) {
      c.crashed = 0;
      c.lamps.show(0);
    }
  }

  /**
   * Rebuild for a road layout: grid cells (`roads`) and, through `query`, the street network
   * (default: the grid cells alone). `looks` supplies appearances for the neighbors.
   */
  setRoads(
    roads: [number, number][],
    groundAt: (x: number, y: number) => number,
    looks: (seed: number) => CharacterLook | null,
    query?: RoadQuery,
  ): void {
    const q = query ?? roadQuery({ roads });
    if (q === this.roadKey) return;
    this.roadKey = q;
    this.q = q;
    this.groundAt = groundAt;
    this.looks = looks;
    this.rnd = 12345;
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
    this.priority.clear();
    const lanes = q.geom.lanes;
    this.blind = blindLanes(lanes);
    this.roadLanes = lanes.filter((l) => l.kind === 'road' && l.len > 12 && !this.blind.has(l.id));
    if (!this.roadLanes.length) this.roadLanes = lanes.filter((l) => l.kind === 'road' && l.len > 12 && l.next.length);
    this.roadLength = this.roadLanes.reduce((s, l) => s + l.len, 0);
    for (const l of lanes) {
      if (l.kind !== 'road') continue;
      for (const n of l.next) {
        const link = lanes[n];
        if (link.kind === 'link' && link.node && link.control?.kind !== 'stop') {
          let list = this.priority.get(link.node);
          if (!list) this.priority.set(link.node, (list = []));
          if (!list.includes(l)) list.push(l);
          // (nobody is ever "on" the few centimeters between two streets)
          if (l.len < STUB) for (const b of l.prev) if (lanes[b].kind === 'road' && !list.includes(lanes[b])) list.push(lanes[b]);
        }
      }
    }
    this.sides = turnSides(lanes, (id) => q.geom.junctionById.get(id));
    this.tight = new Uint8Array(lanes.length);
    for (const l of lanes) if (l.kind === 'road' && l.edge && q.geom.edgeById.get(l.edge)?.spec.lanes.every((x) => x.w < 2.6)) this.tight[l.id] = 1;
    this.slim = blindLanes(lanes, this.tight);
    // where the painted stop lines are
    this.lines.clear();
    for (const l of lanes) {
      const j = l.kind === 'road' && l.next.length ? q.geom.junctionById.get(lanes[l.next[0]].node ?? '') : undefined;
      const end = j?.ends.find((e) => e.edge.id === l.edge && drivesIn(e));
      const a = j && end && approachOf(j, end);
      if (a && a.kind !== 'free') this.lines.set(l.id, a.line);
    }
    if (q.cells.size < 6 && this.roadLength < 120) return;

    // cars: one per ~260 m of lane
    const carCount = Math.min(MAX_CARS, Math.max(1, Math.floor(this.roadLength / 260)));
    for (let n = 0; n < carCount; n++) {
      const def = getFurniture(MODELS[n % MODELS.length]) ?? getFurniture('car-compact');
      if (!def?.vehicle) continue;
      const spot = this.spawnSpot(((n + 0.37) / carCount) * this.roadLength, null, def.size.w / 2 > WIDE);
      if (!spot) continue;
      const colors = resolveColors(def, RECOLOR.has(def.id) ? { body: CAR_COLORS[(n * 3 + 1) % CAR_COLORS.length] } : undefined);
      const body = def.build({ colors });
      const holder = new THREE.Group();
      holder.add(body);
      holder.userData.body = body;
      holder.rotation.order = 'YXZ';
      this.group.add(holder);
      const lamps = signalLamps(holder, def);
      laneAt(spot.lane, spot.s, tmp);
      const heading = Math.atan2(tmp.hx, tmp.hy);
      const car: Car = {
        id: `traffic-${n}`,
        def,
        holder,
        body,
        lane: spot.lane,
        s: spot.s,
        next: null,
        pos: { x: tmp.x, y: tmp.y },
        z: tmp.z,
        heading,
        speed: 0,
        box: { id: `traffic-${n}`, x: tmp.x, y: tmp.y, hw: def.size.w / 2, hd: def.size.d / 2, rotation: -heading, y0: 0, y1: def.size.h },
        honked: 0,
        waited: 0,
        stopped: 0,
        crashed: 0,
        lamps,
        intent: { speed: 0, yawRate: 0, ...TRAFFIC_TYRES },
        driver: null,
        handing: -1,
        borrowed: false,
        vehicle: { id: `traffic-${n}`, def, holder, transient: true, prompt: ASK },
        slot: n,
      };
      car.next = this.chooseNext(car.lane, car.box.hw > WIDE);
      car.vehicle.handover = () => this.handover(car);
      this.seatDriver(car);
      this.place(car, 0, 0);
      this.cars.push(car);
      this.vehicles.push(car.vehicle);
      this.physics?.addTraffic(car.id, def, holder);
      this.boxes.push(car.box);
    }

    // neighbors on the sidewalks
    const ped = q.geom.ped;
    const nodes = ped.adj.length;
    const count = Math.min(MAX_WALKERS, Math.max(2, Math.floor(nodes / 22)));
    for (let n = 0; n < count && nodes > 1; n++) {
      const look = looks(n * 7 + 3);
      if (!look) break;
      const at = Math.floor(((n + 0.71) / count) * nodes) % nodes;
      if (!ped.adj[at].length) continue;
      const character = new Character(look);
      this.group.add(character.root);
      const pos = { x: ped.pts[at * 3], y: ped.pts[at * 3 + 1] };
      const w: Walker = { character, pos, heading: 0, from: -1, to: at, speed: 1.1 + (n % 3) * 0.15, pause: n * 0.7, greeted: 0 };
      this.walkers.push(w);
    }
  }

  /**
   * A place on a road lane `along` meters into the list of lanes (wrapping), clear of the other cars
   * and – when `near` is given – between 45 and BUBBLE·0.8 meters from it.
   */
  private spawnSpot(along: number, near: Vec2 | null, wide = false): { lane: Lane; s: number } | null {
    if (!this.roadLanes.length) return null;
    for (let attempt = 0; attempt < 40; attempt++) {
      let a = (((along + attempt * 97.3) % this.roadLength) + this.roadLength) % this.roadLength;
      let lane = this.roadLanes[0];
      for (const l of this.roadLanes) {
        if (a < l.len) {
          lane = l;
          break;
        }
        a -= l.len;
      }
      if (wide && this.slim.has(lane.id) && attempt < 30) continue;
      const s = Math.max(4, Math.min(lane.len - 6, a));
      laneAt(lane, s, tmp);
      if (near) {
        const d = Math.hypot(tmp.x - near.x, tmp.y - near.y);
        if (d < 45 || d > BUBBLE * 0.8) continue;
      }
      if (this.cars.some((c) => Math.hypot(c.pos.x - tmp.x, c.pos.y - tmp.y) < 14 && Math.abs(c.z - tmp.z) < 2)) continue;
      return { lane, s };
    }
    return null;
  }

  /** Where to go after a lane: mostly straight on, sometimes a turn (U-turns only where nothing else goes). */
  private chooseNext(lane: Lane, wide = false): Lane | null {
    let opts = lane.next.map((id) => this.q.geom.lanes[id]);
    if (!opts.length) return null;
    if (wide) {
      // (two vans do not get past each other in an alley)
      const roomy = opts.filter((l) => !this.slim.has(l.id) && !this.isUTurn(l));
      if (roomy.length) opts = roomy;
    }
    // (an avenue or a one-way street that just ends: the cars went in and stood there for good, one behind the other)
    const through = opts.filter((l) => !this.blind.has(l.id));
    if (through.length) opts = through;
    if (opts.length === 1) return opts[0];
    const fine = opts.filter((l) => !this.isUTurn(l));
    const pool = fine.length ? fine : opts;
    const straight = pool.filter((l) => (l.turn ?? 0) === 0 && l.kind !== 'ring');
    if (straight.length && this.random() < 0.55) return straight[Math.floor(this.random() * straight.length)];
    return pool[Math.floor(this.random() * pool.length)];
  }

  private isUTurn(l: Lane): boolean {
    if (l.kind !== 'link') return false;
    const n = l.pts.length / 3;
    if (n < 3) return false;
    const h0 = Math.atan2(l.pts[3] - l.pts[0], l.pts[4] - l.pts[1]);
    const h1 = Math.atan2(l.pts[(n - 1) * 3] - l.pts[(n - 2) * 3], l.pts[(n - 1) * 3 + 1] - l.pts[(n - 2) * 3 + 1]);
    return Math.abs(wrap(h1 - h0)) > 2.6;
  }

  /** move the 3D car (and its obstacle box) to where it is; spin the wheels */
  private place(car: Car, steer: number, dt: number, pitch = 0): void {
    const y = this.rideY(car);
    car.holder.position.set(car.pos.x, y, car.pos.y);
    car.holder.rotation.y = car.heading;
    car.holder.rotation.x = -pitch;
    for (const w of (car.body.userData.wheels ?? []) as WheelPart[]) {
      w.spin.rotation.x += (car.speed * dt) / Math.max(0.05, w.radius);
      if (w.steer) w.steer.rotation.y = steer;
    }
    car.box.x = car.pos.x;
    car.box.y = car.pos.y;
    car.box.rotation = -car.heading;
    car.box.y0 = y;
    car.box.y1 = y + car.def.size.h;
  }

  /** the height the car rides at: the ground, or on a bridge / ramp the road's height */
  private rideY(car: Car): number {
    return car.z > 0.2 ? car.z + ASPHALT_Y : this.groundAt(car.pos.x, car.pos.y);
  }

  /** Put a car on a lane (position, heading, speed 0) – physics body included. */
  private putOn(car: Car, lane: Lane, s: number): void {
    car.lane = lane;
    car.s = s;
    car.next = this.chooseNext(lane, car.box.hw > WIDE);
    laneAt(lane, s, tmp);
    car.pos = { x: tmp.x, y: tmp.y };
    car.z = tmp.z;
    car.heading = Math.atan2(tmp.hx, tmp.hy);
    car.passing = false;
    car.speed = 0;
    car.stopped = 0;
    car.jam = car.wedged = car.stood = 0;
    car.holder.rotation.set(0, car.heading, 0);
    this.place(car, 0, 0);
    this.physics?.place(car.id, car.pos.x, this.rideY(car), car.pos.y, car.heading, 0);
  }

  /** After a crash: drive on from where it is, or – knocked off its lane and nobody watching – back onto it. */
  private recover(car: Car, me: Vec2): void {
    car.lamps.show(0);
    const pr = projectLane(car.lane, car.pos.x, car.pos.y);
    laneAt(car.lane, pr.s, tmp);
    const off = pr.d > 2 || Math.abs(wrap(Math.atan2(tmp.hx, tmp.hy) - car.heading)) > 1;
    if (!off) return;
    if (Math.hypot(me.x - car.pos.x, me.y - car.pos.y) < 18) {
      car.crashed = 2; // still being looked at: wait a little longer
      return;
    }
    this.putOn(car, car.lane, Math.max(1, Math.min(car.lane.len - 2, pr.s)));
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

  /** the pedestrian node nearest to a point (-1: none) */
  private nearestNode(p: Vec2, z: number): number {
    const ped = this.q.geom.ped;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < ped.adj.length; i++) {
      if (!ped.adj[i].length || Math.abs(ped.pts[i * 3 + 2] - z) > 2) continue;
      const d = Math.hypot(ped.pts[i * 3] - p.x, ped.pts[i * 3 + 1] - p.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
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
    // to the nearest sidewalk
    const to = this.nearestNode(pos, car.z);
    this.walkers.push({ character: ch, pos, heading, from: -1, to, speed: 1.15, pause: 2.6, greeted: 30, lent: true });
    this.onSay(KIND_WORDS[Math.floor(Math.random() * KIND_WORDS.length)]);
  }

  /** the car is the player's now: the walk controller drives it (no traffic body any more) */
  private lend(car: Car): void {
    car.handing = -1;
    car.borrowed = true;
    car.speed = 0;
    car.vehicle.prompt = undefined;
    car.lamps.show(0);
    this.physics?.removeTraffic(car.id);
  }

  /** Back into the traffic (far from the player, or walk mode ends): on a lane, with a new driver. */
  private giveBack(car: Car, me: Vec2 | null): void {
    // the lane it is on (or the nearest one), away from the player
    let spot: { lane: Lane; s: number } | null = null;
    const near = this.q.nearestLane(car.pos.x, car.pos.y, car.holder.position.y, 40, (l) => l.kind === 'road');
    if (near && (!me || Math.hypot(car.pos.x - me.x, car.pos.y - me.y) > 30))
      spot = { lane: near.lane, s: Math.max(2, Math.min(near.lane.len - 4, near.s)) };
    spot ??= this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE);
    car.borrowed = false;
    car.handing = -1;
    car.crashed = 0;
    car.vehicle.prompt = ASK;
    if (spot) {
      if (this.physics) this.physics.addTraffic(car.id, car.def, car.holder);
      this.putOn(car, spot.lane, spot.s);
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

  // ---- for the driving game ---------------------------------------------------------------------

  private street = newStreetLife();

  /** Everyone on the streets as the rules of the road see them (reused objects, refreshed by the call). */
  life(dt: number): StreetLife {
    const out = this.street;
    out.nCars = out.nWalkers = 0;
    if (!this.group.visible) return out;
    for (const c of this.cars) {
      if (c.offstage) continue;
      const o = (out.cars[out.nCars++] ??= { x: 0, y: 0, z: 0, heading: 0, speed: 0, hl: 0, hw: 0, blocking: false });
      c.idle = Math.abs(c.speed) < 0.3 ? (c.idle ?? 0) + dt : 0;
      o.x = c.pos.x;
      o.y = c.pos.y;
      o.z = c.holder.position.y;
      o.heading = c.heading;
      o.speed = c.speed;
      o.hl = c.def.size.d / 2;
      o.hw = c.def.size.w / 2;
      // a crash, a driver who got out, or a car that has stood for long away from any stop line
      o.blocking = c.crashed > 0 || c.borrowed || c.handing !== -1 || (c.idle > 9 && c.lane.len - c.s > 26);
    }
    for (const w of this.walkers) {
      const o = (out.walkers[out.nWalkers++] ??= { x: 0, y: 0, z: 0, crossing: false });
      o.x = w.pos.x;
      o.y = w.pos.y;
      o.z = w.character.root.position.y;
      o.crossing = !!w.stripe && w.waitingFor === undefined;
    }
    return out;
  }

  /**
   * The same traffic again: everyone back to a starting place that depends only on the streets, `seed` and
   * `near` (the start of a course, kept clear), so that drivers who take turns meet comparable streets.
   */
  restart(seed: number, near: Vec2): void {
    this.rnd = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
    this.tick = 0;
    const cars = this.cars.filter((c) => !c.borrowed && c.handing === -1);
    for (const c of cars) if (!c.offstage) c.pos = { x: 1e5, y: 1e5 };
    cars.forEach((c, i) => {
      if (c.offstage) return;
      c.crashed = c.idle = c.retry = c.waited = c.honked = c.jam = c.wedged = c.stood = 0;
      c.lamps.show(0);
      const along = ((i + 0.37) / this.cars.length) * this.roadLength;
      const spot = this.spawnSpot(along, near, c.box.hw > WIDE) ?? this.spawnSpot(along, null, c.box.hw > WIDE);
      if (spot) this.putOn(c, spot.lane, spot.s);
    });
    const ped = this.q.geom.ped;
    const n = ped.adj.length;
    this.walkers.forEach((w, i) => {
      if (w.lent || !n) return;
      const at = Math.floor(((i + 0.71) / this.walkers.length) * n) % n;
      if (!ped.adj[at].length) return;
      w.stripe = w.waitingFor = undefined;
      w.from = -1;
      w.to = at;
      w.pos = { x: ped.pts[at * 3], y: ped.pts[at * 3 + 1] };
      w.pause = i * 0.7;
      w.heading = w.greeted = 0;
    });
  }

  // ---- the simulation budget --------------------------------------------------------------------

  /**
   * As many cars on the streets as the simulation budget allows (all of them at full budget, never fewer
   * than MIN_CARS): the farthest one out of sight leaves, one at a time; when there is budget again they
   * come back on a street near the player (as cars left far behind do).
   */
  private balance(me: Vec2, dt: number, sim: number): void {
    const total = this.cars.length;
    const want = Math.min(total, Math.max(MIN_CARS, Math.round(total * sim)));
    let on = 0;
    for (const c of this.cars) if (!c.offstage) on++;
    if (on > want) {
      let far: Car | null = null;
      let fd = OFFSTAGE;
      for (const c of this.cars) {
        if (c.offstage || c.borrowed || c.handing !== -1 || c.crashed > 0) continue;
        const d = Math.hypot(me.x - c.pos.x, me.y - c.pos.y);
        if (d > fd) {
          fd = d;
          far = c;
        }
      }
      if (far) this.setOffstage(far, true);
    } else if (on < want && (this.backT -= dt) <= 0) {
      const car = this.cars.find((c) => c.offstage);
      const spot = car && this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE);
      if (car && spot) {
        this.setOffstage(car, false);
        this.putOn(car, spot.lane, spot.s);
      } else this.backT = SPAWN_RETRY;
    }
  }

  private setOffstage(car: Car, off: boolean): void {
    car.offstage = off;
    car.holder.visible = !off;
    this.physics?.setEnabled(car.id, !off && !this.hidden);
    if (!off) return;
    car.speed = 0;
    car.crashed = 0;
    car.lamps.show(0);
    // (far from everything: no box to bump into, no ride to ask for)
    car.pos = { x: 1e5, y: 1e5 };
    car.holder.position.set(1e5, -1e4, 1e5);
    car.box.x = car.box.y = 1e5;
    car.box.y0 = car.box.y1 = -1e4;
  }

  // ---- driving ----------------------------------------------------------------------------------

  /** Follow the lane: arc length from the position (into the next lane past the end). */
  private track(car: Car): void {
    const l = car.lane;
    const k = segOf(l, car.s);
    const pr = projectLane(l, car.pos.x, car.pos.y, k - 2, k + 4);
    car.s = Math.max(car.s - 0.5, pr.s);
    if (car.s >= l.len - 0.3 && car.next) {
      const n = car.next;
      const p = projectLane(n, car.pos.x, car.pos.y, 0, 6);
      car.lane = n;
      car.s = Math.max(0, p.s);
      car.next = this.chooseNext(n, car.box.hw > WIDE);
      if (n.kind !== 'road' || n.len >= STUB) car.stopped = 0;
    }
    laneAt(car.lane, car.s, tmp);
    car.z = tmp.z;
  }

  /** a point `d` meters ahead along the route (past the next lane: its end) */
  private ahead(car: Car, d: number, out: LanePoint): LanePoint {
    const rest = car.lane.len - car.s;
    if (d <= rest || !car.next) return laneAt(car.lane, Math.max(0, Math.min(car.lane.len, car.s + d)), out);
    return laneAt(car.next, Math.min(car.next.len, d - rest), out);
  }

  /** speed allowed by the curves ahead (lateral acceleration) */
  private curveSpeed(car: Car, look: number): number {
    this.ahead(car, 1, pa);
    let v = Infinity;
    let prev = Math.atan2(pa.hx, pa.hy);
    for (let d = 5; d <= look; d += 4) {
      this.ahead(car, d, pb);
      const h = Math.atan2(pb.hx, pb.hy);
      const k = Math.abs(wrap(h - prev)) / 4;
      prev = h;
      if (k > 1e-3) v = Math.min(v, Math.sqrt(LATERAL / k) + (d - 5) * 0.35);
    }
    return v;
  }

  /** the next meters of the car's own way touch the other car */
  private inTheWay(car: Car, x: number, y: number, heading: number, hw: number, hd: number): boolean {
    const fx = Math.sin(heading);
    const fy = Math.cos(heading);
    for (let d = 1; d <= 7; d += 1.5) {
      const p = this.ahead(car, d, pa);
      const rx = p.x - x;
      const ry = p.y - y;
      if (Math.abs(rx * fx + ry * fy) < hd + car.box.hw + 0.25 && Math.abs(-rx * fy + ry * fx) < hw + car.box.hw + 0.25) return true;
    }
    return false;
  }

  /**
   * Up to the player's bumper. (`me` is the driver's seat, meters away from the tail of a bus: who stopped by that
   * alone pushed it slowly over the stop line.)
   */
  private upTo(car: Car, carY: number): boolean {
    const m = this.mover;
    if (!m || Math.abs(this.moverY - carY) > 2.2) return false;
    const fx = Math.sin(car.heading);
    const fy = Math.cos(car.heading);
    const rx = m.x - car.pos.x;
    const ry = m.y - car.pos.y;
    const c = Math.abs(Math.cos(m.heading - car.heading));
    const side = Math.sqrt(1 - c * c);
    const along = rx * fx + ry * fy;
    if (along < 0 || Math.abs(-rx * fy + ry * fx) > car.box.hw + m.hw * c + m.hd * side) return false;
    return along - car.box.hd - m.hd * c - m.hw * side < 1.2 + Math.abs(car.speed) * 0.9;
  }

  /**
   * The player's car is near the front, but no reason to stop for: it comes the other way beside us (a narrow
   * alley), or it stands where we do not have to go – after a moment, in case it moves on.
   */
  private passesPlayer(car: Car, dt: number): boolean {
    const m = this.mover;
    if (!m) return false;
    const fx = Math.sin(car.heading);
    const fy = Math.cos(car.heading);
    const across = Math.abs(-(m.x - car.pos.x) * fy + (m.y - car.pos.y) * fx);
    if (Math.cos(m.heading - car.heading) < -0.94 && across > m.hw + car.box.hw - 0.05) return true;
    if (Math.abs(m.speed) > 0.3 || this.inTheWay(car, m.x, m.y, m.heading, m.hw, m.hd)) {
      car.shy = 0;
      return false;
    }
    car.shy = (car.shy ?? 0) + dt;
    return car.shy > PATIENCE / 2;
  }

  /** the lamps of a car that blinks are lit now (every car in its own rhythm) */
  private blink(car: Car): boolean {
    return (this.time + car.slot * 0.17) % BLINK < BLINK / 2;
  }

  /** what the driver signals: the turn ahead or being driven, the way out of the roundabout */
  private signal(car: Car, stub: Lane | null): number {
    const l = car.lane;
    if (l.kind === 'link') return this.sides[l.id];
    const rest = l.len - car.s + (stub?.len ?? 0);
    const n = stub ? stub.next[0] : car.next?.id;
    return n !== undefined && rest < SIGNAL_FROM && rest > 0 ? this.sides[n] : 0;
  }

  /** a few centimeters of lane between two streets (an avenue that runs into the grid): seen through */
  private stub(car: Car): Lane | null {
    const n = car.next;
    return n && n.kind === 'road' && n.len < STUB && n.next.length ? n : null;
  }

  /** Must the car stop before the next lane (a link with a red light, a stop sign, priority)? */
  private mustStop(car: Car, room: number, wet: number, stub: Lane | null): boolean {
    const n = stub ? this.q.geom.lanes[stub.next[0]] : car.next;
    const c = n?.control;
    if (!n || !c || car.lane.kind === 'link') return false;
    const t = roadClock.t;
    const rest = car.lane.len - car.s + (stub?.len ?? 0);
    if (c.kind === 'signal') {
      const st = signalState(c.group ?? 0, t);
      // (past the line when the lights changed: clear the junction)
      if (st === 'green' || (room < -1.2 && car.speed > 1)) return false;
      // yellow: go on if too close to stop comfortably
      if (st === 'yellow' && room < (car.speed * car.speed) / (2 * (BRAKE - wet * 1.15)) + 1) return false;
      return true;
    }
    if (c.kind === 'stop') {
      // a full stop at the line, then go when the junction is clear
      if (car.stopped < 1.2) return true;
      return this.junctionBusy(car, c.node, 22);
    }
    if (c.kind === 'yield') {
      if (rest > 14) return false;
      if (c.watch) return this.watched(car, c.watch, 32);
      return this.junctionBusy(car, c.node, 26);
    }
    if (c.kind === 'ring') {
      if (rest > 12) return false;
      return this.watched(car, c.watch ?? [], 13);
    }
    return false;
  }

  /** a car (not this one) on a link of the node, or coming on a lane with priority within `reach` */
  private junctionBusy(car: Car, node: string, reach: number): boolean {
    const pri = this.priority.get(node) ?? [];
    if (this.playerComing(car, node)) return true;
    for (const o of this.cars) {
      if (o === car || o.borrowed) continue;
      if (o.lane.kind === 'link' && o.lane.node === node) return true;
      if (o.lane !== car.lane && pri.includes(o.lane) && o.lane.len - o.s < reach && o.speed > 0.5) return true;
    }
    return false;
  }

  /**
   * The player drives through this junction or is about to: they are given way like anyone else who has it.
   * (A player who slows down to stop is not waited for, so nobody waits for each other forever.)
   */
  private playerComing(car: Car, node: string): boolean {
    const m = this.mover;
    const j = m && Math.abs(m.speed) > 1.2 ? this.q.geom.junctionById.get(node) : undefined;
    if (!m || !j || Math.abs(this.moverY - j.z) > 2.5) return false;
    const dx = j.x - m.x;
    const dy = j.y - m.y;
    const d = Math.hypot(dx, dy);
    // (behind this car in the same street: no reason to wait)
    if ((m.x - car.pos.x) * Math.sin(car.heading) + (m.y - car.pos.y) * Math.cos(car.heading) < 0) return false;
    if (j.ring) {
      if (d > j.ring.r + 1) return false;
      // in the ring, coming round from the left (falling angles) towards this entry
      const a = wrap(Math.atan2(-dy, -dx) - Math.atan2(car.pos.y - j.y, car.pos.x - j.x));
      return a > -0.15 && a * j.ring.lane < 4 + Math.abs(m.speed) * 2;
    }
    const r = Math.max(5, ...j.ends.map((e) => e.trim));
    if (d < r) return true;
    const dir = m.speed < 0 ? -1 : 1;
    const towards = ((dx * Math.sin(m.heading) + dy * Math.cos(m.heading)) * dir) / d;
    return towards > 0.9 && (d - r) / Math.abs(m.speed) < 2.6;
  }

  /** a car near the end of one of the watched lanes */
  private watched(car: Car, lanes: number[], reach: number): boolean {
    if (car.next?.node && this.playerComing(car, car.next.node)) return true;
    for (const o of this.cars) {
      if (o === car || o.borrowed) continue;
      if (lanes.includes(o.lane.id) && o.lane.len - o.s < reach) return true;
      // (already in the ring right at the entry)
      if (o.lane.id === car.next?.next[0] && o.s < 4) return true;
    }
    return false;
  }

  /** Speed limit from leaders on this lane and the next two */
  private followingSpeed(car: Car, wet: number): number {
    let limit = Infinity;
    const rest = car.lane.len - car.s;
    for (const o of this.cars) {
      if (o === car || o.borrowed) continue;
      let d = Infinity;
      if (o.lane === car.lane && o.s > car.s) d = o.s - car.s;
      else if (car.next && o.lane === car.next) d = rest + o.s;
      else if (car.next && o.lane.id === car.next.next[0]) d = rest + car.next.len + o.s;
      if (d < 85) limit = Math.min(limit, followingLimit(d - car.box.hd - o.box.hd, Math.max(0, o.speed), wet));
    }
    return limit;
  }

  update(
    dt: number,
    walker: WalkController,
    onSound: (at: THREE.Vector3, speed?: number, heading?: number) => void,
    obstacle?: { x: number; z: number },
  ): void {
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
        for (const c of this.cars) phys.setEnabled(c.id, !hidden && !c.offstage);
      }
      if (hidden) return;
    }
    const myY = walker.y;
    const wet = walker.wetness ?? 0;
    this.mover = walker.vehicleMover;
    this.moverY = myY;
    // the simulation budget: how many cars drive, how often the far ones decide, how near drivers move
    const sim = budget.sim;
    this.balance(me, dt, sim);
    const thin = !phys || sim >= 0.85 ? 1 : sim >= 0.45 ? 2 : 3;
    this.tick++;
    const animate = 15 + 20 * sim;
    for (const car of this.cars) {
      if (car.offstage) continue;
      const toMe = Math.hypot(me.x - car.pos.x, me.y - car.pos.y);
      if (car.driver) {
        // the driver is only animated nearby (and only drawn where you could see them through a window)
        car.driver.root.visible = toMe < 70;
        if (toMe < animate) car.driver.update(dt, 0);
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
        car.box.y0 = h.position.y;
        car.box.y1 = h.position.y + car.def.size.h;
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
        if (phys) phys.drive(car.id, null, this.rideY(car));
        else {
          car.speed = Math.max(0, car.speed - 8 * dt);
          car.pos.x += Math.sin(car.heading) * car.speed * dt;
          car.pos.y += Math.cos(car.heading) * car.speed * dt;
        }
        car.lamps.show(this.blink(car) ? HAZARD : 0);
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
        phys.drive(car.id, null, this.rideY(car));
        car.lamps.show(car.crashed > 0 && this.blink(car) ? HAZARD : 0);
        // (only while it stands: pushed along or still rolling it is not in the way yet)
        if (Math.abs(car.speed) < 0.5) car.stood = (car.stood ?? 0) + dt;
        const spot = (car.stood ?? 0) > TOWED && this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE);
        if (spot) {
          car.crashed = 0;
          car.lamps.show(0);
          this.putOn(car, spot.lane, spot.s);
          continue;
        }
        if (car.crashed <= 0) this.recover(car, me);
        this.place(car, 0, dt);
        continue;
      }
      if (car.speed > 2) car.stood = 0;
      // far behind the player in a big city: it turns up again on a street nearer to them
      // (no street in reach – the player flies over the open country –: the search, up to 40 tries over
      // every lane, waits a moment before the next look instead of running for every car on every tick)
      if (toMe > BUBBLE && this.roadLength > BUBBLE * 4 && (car.retry = (car.retry ?? 0) - dt) <= 0) {
        const spot = this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE);
        if (spot) {
          car.retry = 0;
          this.putOn(car, spot.lane, spot.s);
          continue;
        }
        car.retry = SPAWN_RETRY;
      }
      this.track(car);
      // dead end without a way on (a one-way street ending): turn up somewhere else out of sight
      if (!car.next && car.lane.len - car.s < car.box.hd + 1.5 && (toMe > 60 || (car.stopped > 8 && toMe > 25))) {
        const spot = this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE) ?? this.spawnSpot(this.random() * this.roadLength, null, car.box.hw > WIDE);
        if (spot) this.putOn(car, spot.lane, spot.s);
        continue;
      }
      // (far away with a short budget: the decision of a few ticks ago holds, the body rolls on with it)
      if (thin > 1 && toMe > THIN_FROM && (this.tick + car.slot) % thin !== 0) {
        this.place(car, car.steer ?? 0, dt, car.pitch ?? 0);
        continue;
      }

      // anything in the way? (the player, on foot or driving, and other cars – at its own height)
      const fx = Math.sin(car.heading);
      const fy = Math.cos(car.heading);
      const carY = car.holder.position.y;
      if (toMe > 17) car.passing = false;
      if (!car.passing && toMe < 10 && car.speed > 4 && Math.abs(myY - carY) < 3 && (me.x - car.pos.x) * fx + (me.y - car.pos.y) * fy > 0) {
        car.passing = true;
        onSound(car.holder.position, car.speed, car.heading);
      }
      let blocked = false;
      const inFront = (p: Vec2, y: number, margin: number) => {
        if (Math.abs(y - carY) > 2.2) return false;
        const rx = p.x - car.pos.x;
        const ry = p.y - car.pos.y;
        const along = rx * fx + ry * fy;
        const across = Math.abs(-rx * fy + ry * fx);
        return along > 0 && along < 5 + car.speed * 0.9 + margin && across < 1.5 + margin * 0.3;
      };
      const m = this.mover;
      // nose to nose with the player's car, both standing (their queue behind them at a light is another matter)
      let facing = false;
      if ((inFront(me, myY, walker.driving ? 1.5 : 0) || this.upTo(car, carY)) && !(walker.driving && this.passesPlayer(car, dt))) {
        blocked = true;
        facing = !!m && Math.abs(m.speed) < 0.3 && Math.abs(car.speed) < 0.3 && Math.cos(m.heading - car.heading) < 0.3;
      }
      let crossingRoom = Infinity;
      for (const w of this.walkers) {
        const stripe = w.stripe;
        if (!stripe || (w.waitingFor !== undefined && !walkPhase(stripe, roadClock.t, w.speed))) continue;
        const dist = crossingDistance(stripe, car.pos.x, car.pos.y, carY, fx, fy, car.box.hw);
        // (somebody at the kerb who waits for us as we wait for them: after a while we go)
        if (dist > 0 && dist < 65 && (w.waitingFor === undefined || (dist > car.box.hd + 1 && (car.polite ?? 0) < PATIENCE)))
          crossingRoom = Math.min(crossingRoom, dist - car.box.hd - 1.55);
      }
      if (car.speed > 2) car.polite = 0;
      else if (crossingRoom < 1) car.polite = (car.polite ?? 0) + dt;
      // stopped for a child who walks up to it: the driver waits a little (they may ask for a ride)
      const askReach = Math.max(car.def.size.w, car.def.size.d) / 2 + 1.6;
      const waiting = !walker.driving && Math.abs(myY - carY) < 1.5 && toMe < askReach && car.speed < 1.5 && car.waited < 10;
      if (waiting) car.waited += dt;
      else if (toMe > askReach + 2) car.waited = 0;
      if (obstacle && inFront({ x: obstacle.x, y: obstacle.z }, carY, 2)) blocked = true;
      let jammed = false;
      // (cars crossing in front, inside junctions: a short cone; the ones ahead on the route: the gap)
      for (const other of this.cars) {
        if (other === car) continue;
        if (inFront(other.pos, other.holder.position.y, 0.6) && (other.borrowed || Math.abs(wrap(other.heading - car.heading)) > 0.4))
          // (one that stands – at its stop line, waiting for this very car to pass – only if it is in the way)
          if (other.borrowed || Math.abs(other.speed) > 0.3) blocked = true;
          else if (this.inTheWay(car, other.pos.x, other.pos.y, other.heading, other.box.hw, other.box.hd)) {
            // (two who wait for each other: after a while one of them squeezes past)
            jammed = true;
            if ((car.jam ?? 0) < (car.slot < other.slot ? PATIENCE : PATIENCE * 2)) blocked = true;
          }
      }
      car.jam = jammed ? (car.jam ?? 0) + dt : 0;
      const stuck = jammed || facing || (car.wants && Math.abs(car.speed) < 0.3);
      car.wedged = stuck ? (car.wedged ?? 0) + (facing ? dt * 2 : dt) : Math.max(0, (car.wedged ?? 0) - dt / 2);
      // (out of sight it turns up elsewhere; at last also before the player's eyes: better than a street that is
      // closed for good)
      const seen = m ? (car.pos.x - m.x) * Math.sin(m.heading) + (car.pos.y - m.y) * Math.cos(m.heading) > -4 : true;
      if ((car.jam > PATIENCE && toMe > 70) || car.wedged > (seen && toMe < 70 ? WEDGED : WEDGED / 2)) {
        const spot = this.spawnSpot(this.random() * this.roadLength, me, car.box.hw > WIDE);
        if (spot) {
          this.putOn(car, spot.lane, spot.s);
          continue;
        }
      }
      car.honked -= dt;
      // (no honking at the child it waits for)
      if (waiting) car.honked = Math.max(car.honked, 2);
      blocked ||= waiting;
      if (blocked && car.speed < 0.3 && car.honked <= 0 && toMe < 7) {
        car.honked = 6;
        onSound(car.holder.position);
      }

      // how fast: the lane's speed, the curves, the stop line, the car ahead
      const spec = car.def.vehicle!;
      let target = Math.min(car.lane.speed, (car.next?.speed ?? 99) + 3, topSpeedOf(car.def) * 0.85);
      target = Math.min(target, this.curveSpeed(car, 6 + car.speed * 2.2));
      const stub = this.stub(car);
      const rest = car.lane.len - car.s + (stub?.len ?? 0);
      // Use bumper clearance, including the longer overhang of the minibus.
      const room = rest - car.box.hd - Math.max(0.65, (this.lines.get(stub?.id ?? car.lane.id) ?? 0) + 0.25);
      if (!car.next || this.mustStop(car, room, wet, stub)) target = Math.min(target, stopLimit(room, wet));
      target = Math.min(target * (1 - 0.13 * wet), this.followingSpeed(car, wet), stopLimit(crossingRoom, wet));
      if (jammed) target = Math.min(target, 1.6);
      if (blocked) target = 0;
      car.wants = target > 1;
      if (Math.abs(car.speed) < 0.15 && room < 0.8) car.stopped += dt;
      else if (room >= 0.8) car.stopped = 0;
      car.speed += Math.max(-(9 - 2 * wet) * dt, Math.min(2.5 * dt, target - car.speed));
      if (car.speed < 0.02 && target <= 0) car.speed = 0;

      // steering: pure pursuit of a point ahead on the route
      const look = Math.max(4, 2.5 + Math.abs(car.speed) * 0.7);
      const p = this.ahead(car, look, pa);
      if (this.tight[car.lane.id]) {
        // (an alley: as far to the right as the kerb allows, so that two can pass)
        const over = Math.max(0, Math.min(0.2, 1.15 - car.box.hw));
        p.x -= fy * over;
        p.y += fx * over;
      }
      const alpha = wrap(Math.atan2(p.x - car.pos.x, p.y - car.pos.y) - car.heading);
      const dist = Math.max(1, Math.hypot(p.x - car.pos.x, p.y - car.pos.y));
      const curvature = (2 * Math.sin(alpha)) / dist;
      const yawRate = car.speed * curvature;
      const steer = Math.max(-0.6, Math.min(0.6, Math.atan(curvature * spec.wheelbase)));
      // nose up / down on the ramps
      const z0 = this.ahead(car, -1, pa).z;
      const z1 = this.ahead(car, 1.5, pb).z;
      const pitch = Math.atan2(z1 - z0, 2.5);
      car.steer = steer;
      car.pitch = pitch;
      const side = toMe < SIGNAL_SEEN ? this.signal(car, stub) : 0;
      car.lamps.show(side && this.blink(car) ? side : 0);
      if (phys) {
        // the tyres push towards what the driver wants; the solver handles whoever is in the way
        car.intent.speed = car.speed;
        car.intent.yawRate = yawRate;
        phys.drive(car.id, car.intent, this.rideY(car));
      } else {
        car.heading += yawRate * dt;
        car.pos.x += Math.sin(car.heading) * car.speed * dt;
        car.pos.y += Math.cos(car.heading) * car.speed * dt;
      }
      this.place(car, steer, dt, pitch);
    }

    this.updateWalkers(dt, walker);
  }

  private updateWalkers(dt: number, walker: WalkController): void {
    const me = walker.pos;
    const ped = this.q.geom.ped;
    const P = ped.pts;
    const mover = walker.vehicleMover;
    // (a short simulation budget: fewer neighbors out walking – those out of sight wait where they are –
    // and the near ones are animated in full over a shorter distance)
    const sim = budget.sim;
    const keep = Math.max(2, Math.round(this.walkers.length * sim));
    const fullAnim = 12 + 20 * sim;
    const farStep = 1 / (15 * Math.max(0.4, sim));
    let kept = 0;
    for (const w of this.walkers) {
      const toMe = Math.hypot(me.x - w.pos.x, me.y - w.pos.y);
      if (kept >= keep && !w.lent && toMe > WALKER_SEEN) {
        w.character.root.visible = false;
        continue;
      }
      kept++;
      w.greeted -= dt;
      let speed = 0;
      if (!w.stripe && toMe < 2.6 && Math.abs(walker.y - this.walkerY(w)) < 1 && !walker.driving && w.greeted <= 0) {
        // stop, turn to the player and wave
        w.greeted = 14;
        w.pause = 2.4;
        w.heading = Math.atan2(me.x - w.pos.x, me.y - w.pos.y);
        w.character.gesture('wave');
      }
      // far away in a big city: stroll on near the player instead
      if (toMe > WALK_BUBBLE && !w.lent && ped.adj.length > 200) {
        const at = this.nodeNear(me);
        if (at >= 0) {
          w.stripe = undefined;
          w.waitingFor = undefined;
          w.from = -1;
          w.to = at;
          w.pos = { x: P[at * 3], y: P[at * 3 + 1] };
        }
      }
      const shaken = w.nerves?.update(w.pos, dt) ?? null;
      if (w.nerves?.busy) {
        if (shaken !== null) w.heading += wrap(shaken - w.heading) * Math.min(1, dt * 7);
      } else if (w.pause > 0) w.pause -= dt;
      else if (w.to >= 0) {
        const tx = P[w.to * 3];
        const ty = P[w.to * 3 + 1];
        const dx = tx - w.pos.x;
        const dy = ty - w.pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.25) {
          const next = w.waitingFor ?? this.nextNode(w.to, w.from);
          const stripe = next < 0 ? undefined : ped.stripes.get(w.to < next ? `${w.to},${next}` : `${next},${w.to}`);
          w.stripe = stripe;
          if (stripe && (!walkPhase(stripe, roadClock.t, w.speed) || !this.safeToCross(stripe, walker))) {
            w.waitingFor = next;
            w.pause = 0.24;
            w.heading = Math.atan2(P[next * 3] - w.pos.x, P[next * 3 + 1] - w.pos.y);
          } else {
            w.waitingFor = undefined;
            w.from = w.to;
            w.to = next;
            if (stripe) w.heading = Math.atan2(P[next * 3] - w.pos.x, P[next * 3 + 1] - w.pos.y);
            else if (this.random() < 0.08) w.pause = 1 + this.random() * 3;
          }
        } else {
          speed = w.speed * (w.stripe ? 1.16 : 1) * (1 + 0.1 * (walker.wetness ?? 0));
          w.heading += wrap(Math.atan2(dx, dy) - w.heading) * Math.min(1, dt * 6);
          const step = Math.min(d, speed * dt);
          w.pos.x += Math.sin(w.heading) * step;
          w.pos.y += Math.cos(w.heading) * step;
        }
      }
      // the player's vehicle coming: a quick step aside (kid-friendly: nobody is ever run over)
      if (toMe < (mover ? 45 : 1.5) && Math.abs(walker.y - this.walkerY(w)) < 1.7) {
        const nerves = (w.nerves ??= new Nerves());
        let moved = nerves.busy;
        if (mover) {
          if (nerves.shy(w.pos, mover, dt, dodgeStep)) {
            w.pos.x += dodgeStep.x;
            w.pos.y += dodgeStep.y;
            speed = Math.max(speed, 2.5);
            moved = true;
          }
        } else if (!walker.busy) {
          // on foot: people are no ghosts – both give way, a runner makes them stagger
          const back = nerves.bump(w.pos, me, walker.velocity, dt);
          if (back) {
            walker.nudge(back.x, back.y);
            moved = true;
          }
        }
        // (not through a fence or a wall)
        if (moved) walker.collide(w.pos, 0.22, this.walkerY(w));
      }
      w.character.root.position.set(w.pos.x, this.walkerY(w), w.pos.y);
      w.character.root.rotation.y = w.heading;
      // far away neighbors are not animated (and not drawn)
      const visible = toMe < WALKER_SEEN;
      w.character.root.visible = visible;
      w.animTime = visible ? (w.animTime ?? 0) + dt : 0;
      if (visible && (toMe < fullAnim || w.animTime >= farStep)) {
        const action = w.nerves?.action;
        w.character.update(w.animTime, speed, action && { action });
        w.animTime = 0;
      }
    }
    // drivers who lent their car stroll around for a while; not too many at once
    if (this.walkers.length > MAX_WALKERS + 3) {
      const i = this.walkers.findIndex((w) => w.lent && Math.hypot(me.x - w.pos.x, me.y - w.pos.y) > 40);
      if (i >= 0) {
        const [w] = this.walkers.splice(i, 1);
        this.group.remove(w.character.root);
        w.character.dispose();
      }
    }
  }

  /** feet height of a neighbour: the ground, or – on a bridge – between the nodes */
  private walkerY(w: Walker): number {
    const P = this.q.geom.ped.pts;
    const zt = w.to >= 0 ? P[w.to * 3 + 2] : 0;
    const zf = w.from >= 0 ? P[w.from * 3 + 2] : zt;
    if (Math.max(zt, zf) < 0.4) return this.groundAt(w.pos.x, w.pos.y);
    if (w.from < 0 || w.to < 0) return zt;
    const ax = P[w.from * 3];
    const ay = P[w.from * 3 + 1];
    const L = Math.hypot(P[w.to * 3] - ax, P[w.to * 3 + 1] - ay) || 1;
    const f = Math.max(0, Math.min(1, Math.hypot(w.pos.x - ax, w.pos.y - ay) / L));
    return zf + (zt - zf) * f;
  }

  private nextNode(at: number, avoid: number): number {
    const adj = this.q.geom.ped.adj[at];
    if (!adj?.length) return -1;
    const usable = adj.filter((n) => n !== avoid);
    const list = usable.length ? usable : adj;
    return list[Math.floor(this.random() * list.length)];
  }

  private safeToCross(stripe: Crossing, walker: WalkController): boolean {
    const me = walker.vehicleMover;
    if (me && threatens(stripe, me.x, me.y, walker.y, me.heading, me.speed, me.hw, me.hd)) return false;
    for (const c of this.cars) {
      if (c.vehicle === walker.currentVehicle) continue;
      if (threatens(stripe, c.pos.x, c.pos.y, c.box.y0, c.heading, c.speed, c.box.hw, c.box.hd)) return false;
    }
    return true;
  }

  /** a pedestrian node 40–110 m from a point (or -1) */
  private nodeNear(p: Vec2): number {
    const ped = this.q.geom.ped;
    const n = ped.adj.length;
    for (let tries = 0; tries < 30; tries++) {
      const i = Math.floor(this.random() * n);
      if (!ped.adj[i].length) continue;
      const d = Math.hypot(ped.pts[i * 3] - p.x, ped.pts[i * 3 + 1] - p.y);
      if (d > 40 && d < 110) return i;
    }
    return -1;
  }
}
