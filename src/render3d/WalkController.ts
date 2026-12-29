import { vaultPlan } from './traversal';
import { driverCamera } from './drive/CockpitView';
import { roadRig, type RoadRig } from '../catalog/items/_roadDetails';
import * as THREE from 'three';
import { audio } from '../audio';
import type { Surface } from '../audio/types';
import { report } from '../game/progress';
import type { FurnitureDef, SeatAnchor, WheelPart } from '../catalog/types';
import { closestOnSegment, pointInPolygon } from '../model/geom';
import { stairFraction, type StairType } from '../model/stairs';
import type { Vec2 } from '../model/types';
import type { OpeningAnim } from '../catalog/openings';
import { Character, type Activity, type Pose, type Prop } from './Character';
import { sound } from '../audio/sound';
import { decorateWalkWorld, surfaceBlocks, surfaceSlopeAlong, surfaceTop, type WalkSurface } from './walkSurfaces';
import type { VehicleState, WalkItem, WalkPhysics } from '../physics/types';
import { PLAYER_TYRES, type DriveIntent } from '../physics/drive';
import type { BeaconRuntime } from '../catalog/types';
import { driveRoom, findExitSpot, floorAt, hornOf, leans, pedalled, riderRig, specialLoop, vehicleIcon, wallBetween, type Spot, type SpotWorld } from './vehicleSpots';
import type { FlightHooks } from './flight/FlightSystem';
import { MotorDriver, type DriveAssist } from './drive/MotorDriver';
import type { Mover } from './drive/dodge';
import { hasSignals, simplePerf, type GroundKind } from '../physics/vehicleParams';
import { HAZARD, LEFT, RIGHT, TurnSignal, type Signal } from '../physics/turnSignal';
import { boatParams, newBoatState, stepBoat, type BoatParams, type BoatState, type BoatWater } from '../physics/boat';
import type { BoatSpec } from '../catalog/types';
import { OccluderCull } from './occluders';

export type { WalkSurface } from './walkSurfaces';

/** A solid stretch of wall (site coordinates) between two heights. */
export interface WalkWall {
  a: Vec2;
  b: Vec2;
  half: number;
  y0: number;
  y1: number;
  /** a stair's entry/exit: passable only for someone standing at this height */
  openY?: number;
}

/** Oriented box obstacle (furniture, props, parked vehicles). */
export interface WalkBox {
  climbable?:boolean;
  foliage?: number;
  border?: number;
  id?: string;
  x: number;
  y: number;
  hw: number;
  hd: number;
  rotation: number;
  y0: number;
  y1: number;
}

export interface SeatInstance {
  pos: Vec2;
  /** absolute height of the seat surface */
  height: number;
  /** height of the floor the seat stands on */
  floorY: number;
  dir: Vec2;
  kind: 'sit' | 'lie';
  name: string;
  itemId?: string;
}

export interface WalkDoor {
  center: Vec2;
  y: number;
  anims: OpeningAnim[];
  open: number;
  sliding?: boolean;
  /** somebody who lives here is walking through (render3d/residents/) */
  held?: boolean;
}

export interface WalkStair {
  x: number;
  y: number;
  rotation: number;
  w: number;
  d: number;
  type: StairType;
  y0: number;
  y1: number;
}

/** The floors of one building: where you can stand on each level (site coordinates). */
export interface WalkFloors {
  /** `decks`: balconies, outdoors but standable at the level's height */
  levels: { y: number; rooms: Vec2[][]; decks?: Vec2[][] }[];
}

export interface WalkVehicle {
  id: string;
  def: FurnitureDef;
  holder: THREE.Object3D;
  /** play state (a summoned vehicle, a car borrowed from the traffic): where it is parked is never saved */
  transient?: boolean;
  /**
   * Somebody else drives it (a traffic car): asked when the player wants to get in; returns the seconds
   * until it is free (the car stops, the driver gets out), 0 = now.
   */
  handover?: () => number;
  /** prompt shown instead of the catalog's (Hebrew verb phrase) */
  prompt?: string;
  /** saves the parked place (default: `onVehicleParked`, i.e. a site prop) */
  park?: (x: number, y: number, rotation: number) => void;
  /** the player got out */
  onExit?: () => void;
}

export interface WalkWorld {
  foliage?: import('../physics/foliage').Foliage;
  walls: WalkWall[];
  boxes: WalkBox[];
  seats: SeatInstance[];
  doors: WalkDoor[];
  stairs: WalkStair[];
  floors: WalkFloors[];
  vehicles: WalkVehicle[];
  /** meshes that can block the camera */
  occluders: THREE.Object3D[];
  /** height of the outdoor ground (sidewalks are raised) */
  groundAt: (x: number, y: number) => number;
  /** what the floor is made of at a place (footstep sounds) */
  surfaceAt?: (x: number, y: number, feetY: number) => Surface;
  /**
   * Standable surfaces (ramps, platforms, rails, beams – see walkSurfaces.ts): the walker and the
   * vehicles stand on / ride over them, jump onto them and fly off their lips. Filled by world decorators.
   */
  surfaces?: WalkSurface[];
  /** ids of items whose collision box is replaced by their surfaces (the walker and the vehicles ignore those boxes) */
  surfaceOwners?: Set<string>;
  /** the placed catalog items (the physics makes rigid bodies of the small ones, see src/physics) */
  items?: WalkItem[];
  /** raised ground as rectangles [x0, y0, x1, y1, top] (sidewalks: props stand on them) */
  raised?: Array<[number, number, number, number, number]>;
  /** half-size of the site, its roads included (vehicles are gently kept inside it) */
  half?: number;
  /** the hills, lakes and streams of the open country (its heights are already in `groundAt`) */
  terrain?: import('../model/terrain/field').TerrainField | null;
}

/** Leaving the ground / landing again (jumps, falls, vehicles flying off ramps). */
export interface AirEvent {
  phase: 'takeoff' | 'land';
  /** true for the vehicle being driven, false for the walker */
  vehicle: boolean;
  /** seconds spent in the air (land) */
  airTime: number;
  /** vehicles: total yaw turned in the air, radians (positive = counter-clockwise seen from above) */
  spin: number;
  /** vehicles: heading vs travel direction at landing – 1 forwards, −1 backwards (fakie), ≈0 sideways */
  align: number;
  /** vertical speed at the moment of landing, m/s (positive = downwards) */
  impact: number;
  /** horizontal speed right after landing / at take-off, m/s */
  speed: number;
  /** the surface landed on / taken off from (null = ground or floor) */
  surface: WalkSurface | null;
  /** height of the feet (walker) or of the wheels (vehicle) */
  y: number;
}

export const RADIUS = 0.22;
const GRAVITY = 9.8;
/** how high the walker steps up onto a surface without jumping, and how far it may land below a ledge it grabs */
const STEP_UP = 0.36;
const AIR_MANTLE = 0.3;
/** a drop larger than this (stepping off a surface) is a fall, not a step down */
const DROP = 0.3;
/** how high a vehicle rolls onto a surface / may be below an edge it lands on */
const VEHICLE_STEP = 0.3;
const VEHICLE_AIR_GRACE = 0.25;
/** a vehicle that stands this long with the accelerator down is stuck, s */
const STUCK_AFTER = 1.5;
/** launching from a slope steeper than this (rad) goes straight up (quarter pipes) */
const VERT_LAUNCH = 0.95;
/** air spin rate of two-wheelers and boards, rad/s */
const AIR_SPIN = 10;
/** vertical speed of a hop (ollie / bunny hop) */
const HOP_SPEED = 3.1;
const ACTION_KEYS = ['KeyE', 'KeyF', 'KeyG', 'KeyT'];

/** Where the character is while it is "using" something (riding a swing, playing piano…). */
export interface OccupationFrame {
  action?: import('./characterTypes').BodyAction;
  x: number;
  /** plan y */
  y: number;
  /** absolute height of the floor under the character */
  floor: number;
  /** height of the feet / seat base above that floor */
  lift?: number;
  facing: number;
  pose: Pose;
  /** seat height above the floor */
  seatHeight?: number;
  /** body pitch (swings / slides), radians */
  tilt?: number;
  /** walking speed to animate (treadmill) */
  speed?: number;
}

export interface Occupation {
  activity: Activity;
  prop?: Prop;
  /** per-frame transform; return null to end the occupation */
  frame(dt: number): OccupationFrame | null;
  /** consume a key while occupied (instruments); return true if used */
  key?(code: string, down: boolean): boolean;
  /** movement keys do not end it (instruments use letters) */
  lockMovement?: boolean;
  onEnd?(): void;
  /** where to step when it ends */
  exit?: Vec2;
  label: string;
  /** shown instead of "<label> · Esc to end" (a lift ride cannot be ended) */
  hint?: string;
  /** a fixed third-person camera while it lasts (inside a lift cabin): world eye and target; null = the usual one */
  camera?(): { eye: THREE.Vector3; target: THREE.Vector3 } | null;
}

/**
 * Push a circle (feet at height y) out of walls and furniture boxes. Returns the summed push
 * (zero when nothing was hit) so moving bodies can bounce.
 */
export function collideCircle(world: WalkWorld, pos: Vec2, radius: number, y: number, ignoreBox?: string, skip?: ReadonlySet<string>): Vec2 {
  const push = { x: 0, y: 0 };
  // (the world holds every wall and box of the neighborhood and this runs for the walker, every pet
  // and ball each frame: far-away pieces are rejected with a cheap bounds test, and once a pass pushes
  // nothing the next passes would not either)
  for (let iter = 0; iter < 4; iter++) {
    let hit = false;
    for (const w of world.walls) {
      if (y < w.y0 - 0.15 || y > w.y1 - 0.5) continue;
      if (w.openY !== undefined && Math.abs(y - w.openY) < 0.45) continue;
      const min = w.half + radius;
      if (pos.x < Math.min(w.a.x, w.b.x) - min || pos.x > Math.max(w.a.x, w.b.x) + min) continue;
      if (pos.y < Math.min(w.a.y, w.b.y) - min || pos.y > Math.max(w.a.y, w.b.y) + min) continue;
      const c = closestOnSegment(pos, w.a, w.b);
      if (c.dist >= min) continue;
      hit = true;
      let nx: number;
      let ny: number;
      if (c.dist > 1e-5) {
        nx = (pos.x - c.point.x) / c.dist;
        ny = (pos.y - c.point.y) / c.dist;
      } else {
        const dx = w.b.x - w.a.x;
        const dy = w.b.y - w.a.y;
        const l = Math.hypot(dx, dy) || 1;
        nx = -dy / l;
        ny = dx / l;
      }
      const d = min - c.dist;
      pos.x += nx * d;
      pos.y += ny * d;
      push.x += nx * d;
      push.y += ny * d;
    }
    for (const b of world.boxes) {
      const reach = b.hw + b.hd + radius;
      if (Math.abs(pos.x - b.x) > reach || Math.abs(pos.y - b.y) > reach) continue;
      if (b.id !== undefined && (b.id === ignoreBox || skip?.has(b.id))) continue;
      if (y > b.y1 - 0.1 || y + 1.4 < b.y0) continue;
      const c = Math.cos(-b.rotation);
      const s = Math.sin(-b.rotation);
      const rx = pos.x - b.x;
      const ry = pos.y - b.y;
      const lx = rx * c - ry * s;
      const ly = rx * s + ry * c;
      const cx = Math.max(-b.hw, Math.min(b.hw, lx));
      const cy = Math.max(-b.hd, Math.min(b.hd, ly));
      let dx = lx - cx;
      let dy = ly - cy;
      const d = Math.hypot(dx, dy);
      let amount = 0;
      if (d > 1e-6) {
        if (d >= radius) continue;
        amount = radius - d;
        dx /= d;
        dy /= d;
      } else {
        const px = b.hw - Math.abs(lx);
        const py = b.hd - Math.abs(ly);
        if (px < py) {
          dx = Math.sign(lx) || 1;
          dy = 0;
          amount = px + radius;
        } else {
          dx = 0;
          dy = Math.sign(ly) || 1;
          amount = py + radius;
        }
      }
      const c2 = Math.cos(b.rotation);
      const s2 = Math.sin(b.rotation);
      const wx = dx * c2 - dy * s2;
      const wy = dx * s2 + dy * c2;
      pos.x += wx * amount;
      pos.y += wy * amount;
      push.x += wx * amount;
      push.y += wy * amount;
      hit = true;
    }
    if (!hit) break;
  }
  return push;
}
const WALK_SPEED = 1.9;
const RUN_SPEED = 3.8;
/** how hard the legs push off / turn and how hard they brake, m/s² (a sprinter starts with ~9) */
const LEGS = 13;
const BRAKES = 17;

export const emptyWorld = (): WalkWorld => ({
  walls: [],
  boxes: [],
  seats: [],
  doors: [],
  stairs: [],
  floors: [],
  vehicles: [],
  occluders: [],
  groundAt: () => 0,
});

export function seatsOf(
  def: FurnitureDef,
  x: number,
  y: number,
  rotation: number,
  floorY: number,
  elevation: number,
  itemId?: string,
  /** the seats of the placed item (resized / mirrored); default: the catalog's */
  local: SeatAnchor[] = def.seats ?? [],
): SeatInstance[] {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return local.map((a: SeatAnchor) => {
    const fx = Math.sin(a.facing);
    const fz = Math.cos(a.facing);
    return {
      pos: { x: x + a.x * c - a.z * s, y: y + a.x * s + a.z * c },
      height: floorY + elevation + a.height,
      floorY,
      dir: { x: fx * c - fz * s, y: fx * s + fz * c },
      kind: a.kind ?? 'sit',
      name: def.name,
      itemId,
    };
  });
}

const inRooms = (p: Vec2, rooms: Vec2[][]) => rooms.some((poly) => pointInPolygon(p, poly));

/** Walking, climbing stairs, sitting, and riding vehicles – with a third/first-person camera. */
export class WalkController {
  readonly character = new Character();
  pos: Vec2 = { x: 0, y: 0 };
  /** height of the feet above the ground */
  y = 0;
  facing = 0;
  private yaw = Math.PI;
  private pitch = 0.32;
  private distance = 3.2;
  private keys = new Set<string>();
  speed = 0;
  /** ground velocity, m/s (zero while seated or busy) */
  velocity: Vec2 = { x: 0, y: 0 };
  /** 0 by day … 1 at night (set by the engine; drives the ambience) */
  night = 0;
  private stepDistance = 0;
  private travelled = 0;
  private rode = 0;
  private lastLevelY = 0;
  private ambienceTimer = 0;
  private nightTimer = 0;
  seat: SeatInstance | null = null;
  occupation: Occupation | null = null;
  private vy = 0;
  private jumpLift = 0;
  private timed: { left: number; restoreProp: Prop } | null = null;
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  /** the camera's wall check only looks at the buildings next to it */
  private occluderCull = new OccluderCull();
  private camDist = 3.2;
  private floorCtx: { floors: WalkFloors; level: number } | null = null;
  // driving
  private vehicle: WalkVehicle | null = null;
  /** waiting for a vehicle to become free (a traffic car stopping, its driver getting out) */
  private pendingMount: { v: WalkVehicle; left: number } | null = null;
  /** the emergency lights + siren / the ice-cream tune (Q) */
  private specialOn = false;
  /** getting in / out moves the camera pivot: the jump is spread over a few frames */
  private camLag = new THREE.Vector3();
  private lastPivot = new THREE.Vector3();
  private camBlend = false;
  private vSpeed = 0;
  private steer = 0;
  // vehicle in the air (ramps, hops) and on surfaces
  private vAir = false;
  private vVy = 0;
  private vAirVel: Vec2 = { x: 0, y: 0 };
  private vSurface: WalkSurface | null = null;
  private spinRate = 0;
  private airSpinTotal = 0;
  private airT = 0;
  /** the surface the walker / vehicle stands on (null = ground, floor, stairs or in the air) */
  surfaceUnder: WalkSurface | null = null;
  /** take-offs and landings of the walker and of the vehicle being driven (mini-games listen) */
  readonly airListeners = new Set<(e: AirEvent) => void>();
  firstPerson = false;
  /** where the player stood before sitting down / an activity (`stepOff`) */
  private cameFrom: { x: number; y: number; h: number } | null = null;
  private passage?: { rig: RoadRig; elapsed: number; exit: boolean };
  private leaveCar(): void {
    if (this.boat && this.vehicle && !this.boatExit(this.vehicle)) {
      this.onToast('🛶 כדי לרדת מהסירה – שוטו אל החוף או אל המזח');
      return;
    }
    const rig = roadRig(this.vehicle?.holder);
    if (!rig || Math.abs(this.vSpeed) > 0.15) return this.dismount();
    if (!this.passage?.exit) this.passage = { rig, elapsed: 0, exit: true };
  }
  private animateCabin(dt: number): void {
    const v = this.vehicle;
    const rig = roadRig(v?.holder);
    if (v && this.motor) this.indicator.update(dt, v.holder.rotation.y, this.vSpeed);
    if (!v || !rig) return;
    // (the lenses and the instruments of the detailed cars follow the lever)
    rig.signal = this.indicator.on;
    rig.clock = this.indicator.clock - dt;
    const p = this.passage;
    if (p && p.rig === rig) {
      p.elapsed += dt;
      if (Math.abs(this.vSpeed) > 0.15) this.passage = undefined;
      else {
        rig.open = p.elapsed < 0.77;
        const t = THREE.MathUtils.smoothstep(p.elapsed, 0.24, 0.76);
        const out = p.exit ? t : 1 - t;
        const step = new THREE.Vector3(1.08 * out, 0.12 * Math.sin(Math.PI * t), -0.13 * out);
        this.character.root.position.add(step.applyQuaternion(v.holder.quaternion));
        this.character.root.rotateY(out * 1.32);
        if (p.elapsed >= 1.09) {
          this.passage = undefined;
          if (p.exit) return this.dismount();
          audio.play('door-close', { volume: 0.7 });
        }
      }
    }
    rig.update(dt, this.vSpeed, this.motor?.steer ?? 0);
  }
  private _world: WalkWorld = emptyWorld();
  /** the walk world; assigning one runs the registered decorators (they add standable surfaces) */
  get world(): WalkWorld {
    return this._world;
  }
  set world(w: WalkWorld) {
    this._world = w;
    this.occluderCull.reset();
    decorateWalkWorld(w);
  }
  onHint: (hint: string) => void = () => {};
  onToggleFirstPerson: () => void = () => {};
  /** called when a vehicle is parked so that its new place can be saved */
  onVehicleParked: (id: string, x: number, y: number, rotation: number) => void = () => {};
  /** B: open the vehicle picker (null = no picker) */
  onVehicleMenu: (() => void) | null = null;
  /** action buttons E/F/G/T → index 0..3 */
  onChoose: ((index: number) => void) | null = null;
  /** other shortcut keys (emotes, photo, time of day…) */
  onShortcut: (code: string) => boolean = () => false;
  /** a running mini-game sees every key first (down and up); true = the key is used up */
  onGameKey: (code: string, down: boolean) => boolean = () => false;
  private lastHint = '';
  /**
   * Rigid-body physics (src/physics, loaded when walk mode starts). While it is null – or for a vehicle
   * it cannot simulate – the vehicles use the arcade collisions (collideCircle) as before.
   */
  physics: WalkPhysics | null = null;
  private pState: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
  private intent: DriveIntent = { speed: 0, yawRate: 0, ...PLAYER_TYRES };
  /** where the vehicle update left the holder and the speed (a change = a game moved it) */
  private vWritten = { x: NaN, z: NaN, yaw: NaN, speed: NaN };
  private stepped = false;
  /** how long the vehicle has been standing with the accelerator down, s */
  private stuckT = 0;
  /** where R straightened the vehicle up without moving it */
  private rescuedAt: Vec2 | null = null;
  /** camera shake after a crash, 0..1 */
  private shake = 0;
  /** 0..1 how fast the vehicle goes (eased): the camera pulls back and the view widens */
  private speedCam = 0;
  /** degrees of view added at speed (taken off again before adding the next) */
  private fovBoost = 0;
  /** the motor vehicle's driving simulation (null: bicycles, scooters, boards keep the simple model) */
  private motor: MotorDriver | null = null;
  /** driving assist from the player's settings ('easy': more grip, traction and stability control) */
  raining = false;
  wetness = 0;
  driveAssist: DriveAssist = 'realistic';
  /** what the ground is under a point (tyre grip); set by the engine */
  groundKind: ((x: number, z: number) => GroundKind) | null = null;
  /** the state of the vehicle being driven: engine power left, steering pull, damage 0..1 (set by the damage system) */
  vehicleCondition: ((id: string) => { power: number; pull: number; damage: number; wheels?: readonly number[] } | null) | null = null;
  /** X while driving: repair the vehicle */
  onRepair: (() => void) | null = null;
  /** aeroplanes and helicopters are flown by the flight system (render3d/flight/), not driven */
  flight: FlightHooks | null = null;
  /** the water at a plan point – lakes and streams of the open country, water areas (boats float on it) */
  waterAt: BoatWater | null = null;
  /** a short message for the player (set by the engine) */
  onToast: (text: string) => void = () => {};
  /** spray behind a boat (set by the engine) */
  onWake: ((at: THREE.Vector3, count: number, spread: number) => void) | null = null;
  /** the boat being driven (physics/boat.ts) */
  private boat: { s: BoatState; p: BoatParams; spec: BoatSpec; bump: number; stroke: number; wake: number; parts: Record<string, THREE.Object3D>; rest: Array<[THREE.Object3D, THREE.Euler]>; at: { x: number; z: number; yaw: number } } | null = null;
  private skip = new Set<string>();
  private skipKey: unknown[] = [];

  constructor(
    private camera: THREE.PerspectiveCamera,
    private dom: HTMLElement,
  ) {
    this.character.root.rotation.order = 'YXZ';
  }

  enable(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.dom.addEventListener('pointerdown', this.onPointerDown);
    this.dom.addEventListener('pointermove', this.onPointerMove);
    this.dom.addEventListener('pointerup', this.onPointerUp);
    this.dom.addEventListener('pointercancel', this.onPointerUp);
    this.dom.addEventListener('wheel', this.onWheel, { passive: false });
  }

  disable(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.dom.removeEventListener('pointerdown', this.onPointerDown);
    this.dom.removeEventListener('pointermove', this.onPointerMove);
    this.dom.removeEventListener('pointerup', this.onPointerUp);
    this.dom.removeEventListener('pointercancel', this.onPointerUp);
    this.dom.removeEventListener('wheel', this.onWheel);
    this.keys.clear();
    this.pendingMount = null;
    this.speedCam = this.fovBoost = 0;
    this.release();
    this.dismount();
    this.standUp();
    this.timed = null;
    audio.silence();
    this.character.setActivity('none');
    this.character.setProp('none');
  }

  clearMovement(): void {
    this.keys.clear();
    this.velocity.x=this.velocity.y=this.speed=0;
    this.pendingMount=null;
  }

  teleport(p: Vec2, lookYaw = Math.PI, y = 0): void {
    this.release();
    this.dismount();
    this.clearMovement();
    this.pos = { ...p };
    this.y = y;
    this.lastLevelY = y;
    this.yaw = lookYaw;
    this.facing = lookYaw + Math.PI; // look where the camera looks
    this.seat = null;
    this.floorCtx = null;
    this.character.setPose('stand');
    this.jumpLift = 0;
    this.vy = 0;
    this.airT = 0;
    this.resolveCollisions(this.pos, RADIUS);
    this.y = this.floorHeight(this.pos, this.y);
    const top = surfaceTop(this.world.surfaces, this.pos.x, this.pos.y, y + STEP_UP);
    if (top && top.h > this.y) this.y = top.h;
  }

  /** height of the feet (includes a jump / fall in progress) */
  get feetY(): number {
    return this.y + this.jumpLift;
  }

  /** the walker (or the vehicle being driven) is in the air */
  get airborne(): boolean {
    return this.vehicle ? this.vAir : this.jumpLift > 0;
  }

  /** vehicles: yaw turned since leaving the ground, radians (positive = counter-clockwise from above) */
  get airSpin(): number {
    return this.airSpinTotal;
  }

  /** seconds since leaving the ground (0 when standing / rolling) */
  get airTime(): number {
    return this.vehicle ? (this.vAir ? this.airT : 0) : this.jumpLift > 0 ? this.airT : 0;
  }

  /** vertical speed of the walker's jump / fall or of the flying vehicle, m/s */
  get verticalSpeed(): number {
    return this.vehicle ? (this.vAir ? this.vVy : 0) : this.jumpLift > 0 ? this.vy : 0;
  }

  /** Set the signed speed of the vehicle being driven (mini-games: stop after a fall, boost…). */
  setVehicleSpeed(v: number): void {
    if (this.vehicle) this.vSpeed = v;
  }

  /** Get on a given vehicle (mini-games put the player on a board / bike). */
  ride(v: WalkVehicle): void {
    this.release();
    this.dismount();
    this.standUp();
    this.timed = null;
    this.pendingMount = null;
    this.mount(v);
  }

  private balanceDelay = 0;

  private recoverBalance(fall: boolean): void {
    if (this.balanceDelay > 0 || this.occupation || this.vehicle || this.seat || this.pendingMount) return;
    const { x, y } = this.pos;
    const floor = this.y, facing = this.facing;
    // A narrow landing has room to crouch but not to fall forward.
    if (fall) {
      const p = { x: x + 0.82 * Math.sin(facing), y: y + 0.82 * Math.cos(facing) };
      const q = { ...p };
      collideCircle(this.world, q, RADIUS, floor);
      if (Math.hypot(q.x - p.x, q.y - p.y) > 0.01 || Math.abs(this.floorHeight(p, floor) - floor) > 0.35) fall = false;
    }
    const duration = fall ? 1.72 : 0.57;
    this.balanceDelay = duration + 0.8;
    let elapsed = 0;
    this.occupy({
      label: fall ? 'קימה אחרי נפילה' : 'שמירה על שיווי משקל',
      activity: 'none', lockMovement: true,
      frame: (dt) => {
        elapsed += dt;
        if (elapsed >= duration) return null;
        return { x, y, floor, facing, pose: 'stand', action: { kind: 'balance', t: elapsed / duration, fall } };
      },
    });
  }

  private landWalker(): void {
    const impact = -this.vy;
    this.jumpLift = 0;
    this.vy = 0;
    audio.footstep(this.world.surfaceAt?.(this.pos.x, this.pos.y, this.y) ?? 'tile', 1);
    if (impact > 4.6) this.recoverBalance(impact > 6.2);
    this.emitAir({ phase: 'land', vehicle: false, airTime: this.airT, spin: 0, align: 1, impact, speed: this.speed, surface: this.surfaceUnder, y: this.y });
    this.airT = 0;
  }

  private emitAir(e: AirEvent): void {
    for (const fn of this.airListeners) {
      try {
        fn(e);
      } catch (err) {
        console.error('air listener failed', err);
      }
    }
  }

  get driving(): boolean {
    return !!this.vehicle;
  }

  get currentVehicle(): WalkVehicle | null {
    return this.vehicle;
  }

  /** the driving simulation of the motor vehicle being driven (null: none, or a bicycle / scooter / board) */
  get motorDriver(): MotorDriver | null {
    return this.vehicle ? this.motor : null;
  }

  /** signed speed of the vehicle being driven, m/s */
  get vehicleSpeed(): number {
    return this.vehicle ? this.vSpeed : 0;
  }

  /** Push some other moving body (a neighbour, a toy) out of walls and furniture. */
  collide(pos: Vec2, radius: number, y: number, ignoreBox?: string): void {
    collideCircle(this.world, pos, radius, y, ignoreBox);
  }

  /** sitting, driving or doing something: nobody walks into them */
  get busy(): boolean {
    return !!this.vehicle || !!this.seat || !!this.occupation;
  }

  /** Somebody else's shoulder: the walker gives way a little (never into a wall). */
  nudge(dx: number, dy: number): void {
    if (this.busy) return;
    this.pos.x += dx;
    this.pos.y += dy;
    this.resolveCollisions(this.pos, RADIUS);
  }

  /** inside a room of some building (not out in a garden or on the street) */
  get indoors(): boolean {
    return this.isIndoors();
  }

  private isIndoors(): boolean {
    for (const floors of this.world.floors) {
      for (const lv of floors.levels) {
        if (Math.abs(lv.y - this.y) < 1.2 && inRooms(this.pos, lv.rooms)) return true;
      }
    }
    return false;
  }

  /** H: the horn or the bell of the vehicle being driven */
  honk(): void {
    const spec = this.vehicle?.def.vehicle;
    if (!spec) return;
    const h = hornOf(spec);
    audio.play(h.sfx, { pitch: h.pitch });
  }

  /** the vehicle being driven has emergency lights + a siren, or plays a tune (Q) */
  get hasSpecial(): boolean {
    return !!this.vehicle?.def.vehicle?.special;
  }

  get specialActive(): boolean {
    return this.specialOn;
  }

  /** the turn signals of the vehicle being driven (keys , . / and the arrows beside the speedometer) */
  readonly indicator = new TurnSignal();

  /** what it blinks: 0 nothing, 1 left, 2 right, 3 both; null = it has no turn signals */
  get signalling(): Signal | null {
    return this.vehicle && this.motor && hasSignals(this.vehicle.def) ? this.indicator.on : null;
  }

  /** The lever of the turn signals: the same side again switches them off. */
  indicate(side: Signal): void {
    if (this.signalling !== null) this.indicator.press(side);
  }

  /** Q: switch the siren and the flashing lights (or the ice-cream tune) on / off */
  toggleSpecial(on = !this.specialOn): void {
    const v = this.vehicle;
    const spec = v?.def.vehicle;
    if (!v || !spec?.special) on = false;
    if (on === this.specialOn) return;
    this.specialOn = on;
    const loop = spec ? specialLoop(spec) : null;
    if (loop) audio.setLoop(loop, on);
    if (v) {
      const body = v.holder.userData.body as THREE.Object3D | undefined;
      const beacons = (body?.userData.beacons ?? v.holder.userData.beacons) as BeaconRuntime | undefined;
      if (beacons) beacons.on = on;
    }
  }

  /** the label of the Q action while driving (null = this vehicle has none) */
  specialAction(): { label: string; icon: string; run: () => void } | null {
    const spec = this.vehicle?.def.vehicle;
    if (!spec?.special) return null;
    const tune = spec.special === 'ice-cream';
    const label = tune ? (this.specialOn ? 'לכבות את המנגינה' : 'מנגינת גלידה') : this.specialOn ? 'לכבות את הסירנה' : 'אורות וסירנה';
    return { label, icon: tune ? '🍦' : '🚨', run: () => this.toggleSpecial() };
  }

  /** "🔧 תיקון" while driving a damaged vehicle (also X) */
  repairAction(): { label: string; icon: string; run: () => void } | null {
    if (this.flight?.active) return this.flight.repairAction();
    const v = this.vehicle;
    if (!v || !this.onRepair || (this.vehicleCondition?.(v.id)?.damage ?? 0) <= 0.04) return null;
    return { label: 'תיקון', icon: '🔧', run: () => this.onRepair?.() };
  }

  /** "🛟 חילוץ" while the vehicle cannot get anywhere (also R) */
  rescueAction(): { label: string; icon: string; run: () => void } | null {
    if (this.flight?.active) return this.flight.rescueAction();
    return this.vehicle && this.stuckT > STUCK_AFTER ? { label: 'חילוץ הרכב', icon: '🛟', run: () => this.unstick() } : null;
  }

  /** The accelerator is down but the vehicle does not move: after a moment the player is told how to get out. */
  private watchStuck(dt: number, trying: boolean): void {
    if (!trying || Math.abs(this.vSpeed) > 0.35) {
      this.stuckT = 0;
      return;
    }
    const before = this.stuckT;
    this.stuckT += dt;
    if (before <= STUCK_AFTER && this.stuckT > STUCK_AFTER) this.onToast('🛟 הרכב נתקע? לחצו R לחילוץ');
  }

  /** the vehicle being driven as the people and animals around see it (they step out of its way) */
  get vehicleMover(): Mover | null {
    const v = this.vehicle;
    if (!v) return null;
    const h = v.holder;
    return { x: h.position.x, y: h.position.z, heading: h.rotation.y, speed: this.vSpeed, hw: v.def.size.w / 2, hd: v.def.size.d / 2 };
  }

  /** what Space does right now: brakes, hops, or nothing (a boat, a horse-less cart) */
  get spaceDoes(): 'brake' | 'hop' | null {
    const v = this.vehicle;
    if (!v) return 'hop';
    if (this.flight?.active || this.motor?.handbrake) return 'brake';
    return this.agile(v) ? 'hop' : null;
  }

  /** hold a movement key without a keyboard (the on-screen controls press whole keys: `press`, `letGo`) */
  setVirtualKey(code: string, down: boolean): void {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  /** E: sit / stand up / get on or off a vehicle. */
  interact(): void {
    if (this.occupation) {
      this.release();
      return;
    }
    if (this.vehicle) {
      // flying: E lands first (the pilot gets out once the aircraft stands)
      if (this.flight?.active && !this.flight.canExit()) this.flight.autoLand();
      else this.leaveCar();
      return;
    }
    if (this.seat) {
      this.standUp();
      return;
    }
    if (this.pendingMount) {
      this.pendingMount = null;
      return;
    }
    const v = this.nearestVehicle();
    const seat = this.nearestSeat();
    if (v && (!seat || this.distTo(v.holder.position.x, v.holder.position.z) < Math.hypot(seat.pos.x - this.pos.x, seat.pos.y - this.pos.y))) {
      this.getIn(v);
    } else if (seat) {
      this.rememberSpot();
      this.seat = seat;
      report('sat');
      audio.play('sit', { volume: 0.7 });
      this.character.setPose(seat.kind, seat.height - seat.floorY);
      this.pos = { ...seat.pos };
      this.y = seat.floorY;
      this.facing = Math.atan2(seat.dir.x, seat.dir.y);
    }
  }

  private distTo(x: number, y: number): number {
    return Math.hypot(x - this.pos.x, y - this.pos.y);
  }

  /** camera-forward direction on the ground */
  forward(): Vec2 {
    return { x: -Math.sin(this.yaw), y: -Math.cos(this.yaw) };
  }

  /** what E does with vehicles right now (for the action buttons) */
  vehicleAction(): { label: string; icon: string; run: () => void } | null {
    if (this.vehicle && this.flight?.active && !this.flight.canExit()) return this.flight.action();
    if (this.vehicle) return { label: 'לרדת מהרכב', icon: vehicleIcon(this.vehicle.def), run: () => this.leaveCar() };
    if (this.seat || this.occupation) return null;
    const v = this.nearestVehicle();
    return v ? { label: v.prompt ?? v.def.vehicle!.prompt, icon: vehicleIcon(v.def), run: () => this.getIn(v) } : null;
  }

  /** Get out of the vehicle being driven (if any) onto a free spot next to it. */
  getOut(): void {
    this.dismount();
  }

  /** get in now, or once its driver has stepped out (traffic cars) */
  private getIn(v: WalkVehicle): void {
    const wait = v.handover?.() ?? 0;
    if (wait > 0) {
      this.pendingMount = { v, left: wait };
      this.faceTo({ x: v.holder.position.x, y: v.holder.position.z });
      this.velocity.x = this.velocity.y = 0;
    } else this.mount(v);
  }

  /** Get on a vehicle right away (a summoned one: the walker is put in the driver's seat). */
  drive(v: WalkVehicle): void {
    this.release();
    this.dismount();
    this.standUp();
    this.timed = null;
    this.pendingMount = null;
    this.mount(v);
    // straight behind it, at the vehicle's camera distance
    this.camDist = this.distance;
    this.camBlend = false;
    this.camLag.set(0, 0, 0);
  }

  sitOn(s: SeatInstance): void {
    this.release();
    this.dismount();
    this.rememberSpot();
    this.seat = s;
    report('sat');
    audio.play('sit', { volume: 0.7 });
    this.character.setPose(s.kind, s.height - s.floorY);
    this.pos = { ...s.pos };
    this.y = s.floorY;
    this.facing = Math.atan2(s.dir.x, s.dir.y);
  }

  occupy(o: Occupation): void {
    this.release();
    this.dismount();
    this.standUp();
    this.rememberSpot();
    this.timed = null;
    this.occupation = o;
    this.character.setActivity(o.activity);
    this.character.setProp(o.prop ?? 'none');
  }

  release(): void {
    const o = this.occupation;
    if (!o) return;
    this.occupation = null;
    this.character.root.rotation.x = 0;
    this.character.lift = 0;
    this.character.setPose('stand');
    this.character.setActivity('none');
    this.character.setProp('none');
    const from = this.pos;
    const to = (this.pos = { ...(o.exit ?? from) });
    o.onEnd?.();
    // (an exit far away – the end of a slide, the gate of a ride – is where the item or the game wants it)
    if (this.pos !== to || Math.hypot(to.x - from.x, to.y - from.y) > 3) this.resolveCollisions(this.pos, RADIUS);
    else this.stepOff(from, [to]);
  }

  /** Before sitting down / starting an activity: where to go back to if there is no room beside it. */
  private rememberSpot(): void {
    if (!this.seat && !this.occupation) this.cameFrom = { x: this.pos.x, y: this.pos.y, h: this.y };
  }

  /**
   * Leave a seat, a bed or an activity at `from` for the first of `spots` with room for the player and no
   * wall on the way (a bed along the wall had the player get up in the next room, or outside the house) –
   * otherwise back to where they came from.
   */
  private stepOff(from: Vec2, spots: Vec2[]): void {
    for (const s of spots) {
      const p = { ...s };
      this.resolveCollisions(p, RADIUS);
      if (Math.hypot(p.x - s.x, p.y - s.y) > 0.7 || wallBetween(this.world, from, p, this.y)) continue;
      const q = { ...p };
      this.resolveCollisions(q, RADIUS);
      if (Math.hypot(p.x - q.x, p.y - q.y) > 0.05) continue;
      this.pos = p;
      return;
    }
    const b = this.cameFrom;
    this.pos = b && Math.abs(b.h - this.y) < 0.6 && Math.hypot(b.x - from.x, b.y - from.y) < 3 ? { x: b.x, y: b.y } : { ...spots[0] };
    this.resolveCollisions(this.pos, RADIUS);
  }

  /** play an activity for a while (cancelled by walking away) */
  playFor(activity: Activity, seconds: number, prop?: Prop): void {
    const restore = this.character.getProp();
    this.character.setActivity(activity);
    if (prop) this.character.setProp(prop);
    this.timed = { left: seconds, restoreProp: prop ? restore : this.character.getProp() };
  }

  endTimed(): void {
    if (!this.timed) return;
    const t = this.timed;
    this.timed = null;
    this.character.setActivity(this.seat?.kind === 'sit' && this.character.getProp() === 'book' ? 'read' : 'none');
    this.character.setProp(t.restoreProp);
  }

  /** face towards a plan point */
  faceTo(p: Vec2): void {
    this.facing = Math.atan2(p.x - this.pos.x, p.y - this.pos.y);
  }

  jump(): void {
    if (this.vehicle) {
      this.hop();
      return;
    }
    if (this.occupation || this.jumpLift > 0.001) return;
    if (this.seat) {
      this.standUp();
      return;
    }
    const start={...this.pos};
    const plan=vaultPlan(this.world,start,this.y,this.facing,(point,y,obstacle)=>{
      const check={x:point.x,y:point.y};
      collideCircle(this.world,check,RADIUS,y,obstacle.id);
      return Math.hypot(check.x-point.x,check.y-point.y)<.015 && !(this.world.surfaces && surfaceBlocks(this.world.surfaces,point.x,point.y,y,.16));
    });
    if(plan && this.groundKind?.(plan.end.x,plan.end.y)!=='water'){
      let time=0;
      const action:Occupation={
        label:plan.climb?'טיפוס מעל הגדר':'דילוג מעל הגדר', activity:'none',lockMovement:true,
        exit:start,
        frame:(dt)=>{
          time+=dt;
          if(time>=plan.duration){
            const check={...plan.end};
            collideCircle(this.world,check,RADIUS,plan.landing);
            if(Math.hypot(check.x-plan.end.x,check.y-plan.end.y)<.03){
              action.exit=plan.end;
              this.y=plan.landing;
              audio.footstep(this.world.surfaceAt?.(check.x,check.y,this.y)??'grass',.85);
            }
            return null;
          }
          return plan.sample(time/plan.duration);
        },
      };
      this.occupy(action);
      sound.sfx('whoosh',.34);
      return;
    }
    this.vy = 3.4;
    this.jumpLift = 0.001;
    this.airT = 0;
    this.character.setActivity('jump');
    sound.sfx('whoosh', 0.4);
    this.emitAir({ phase: 'takeoff', vehicle: false, airTime: 0, spin: 0, align: 1, impact: 0, speed: this.speed, surface: this.surfaceUnder, y: this.y });
  }

  standUp(): void {
    if (!this.seat) return;
    const s = this.seat;
    this.seat = null;
    this.character.setPose('stand');
    if (this.character.getActivity() === 'read' || this.character.getActivity() === 'sleep') this.character.setActivity('none');
    const at = (x: number, y: number, d: number): Vec2 => ({ x: s.pos.x + x * d, y: s.pos.y + y * d });
    const { x, y } = s.dir;
    // out of bed on either side; off a chair forwards, else sideways
    this.stepOff(s.pos, s.kind === 'lie' ? [at(y, -x, 0.9), at(-y, x, 0.9)] : [at(x, y, 0.5), at(y, -x, 0.5), at(-y, x, 0.5)]);
  }

  nearestSeat(): SeatInstance | null {
    let best: SeatInstance | null = null;
    let bestScore = Infinity;
    for (const s of this.world.seats) {
      if (Math.abs(s.floorY - this.y) > 0.6) continue;
      // knocked over / pushed away by the physics: nothing to sit on there now
      if (s.itemId && this.physics?.isDisplaced(s.itemId)) continue;
      const d = this.distTo(s.pos.x, s.pos.y);
      // a bed's anchor is the middle of the mattress, so it must be reachable from the bed's edge
      const reach = s.kind === 'lie' ? 1.75 : 1.15;
      if (d > reach) continue;
      const score = d / reach;
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  /** The upper bunk over a bed, if it has one. */
  bunkOver(s: SeatInstance): SeatInstance | null {
    if (s.kind !== 'lie') return null;
    return this.world.seats.find((t) => t.kind === 'lie' && t.itemId === s.itemId && t.height > s.height + 0.5 && Math.hypot(t.pos.x - s.pos.x, t.pos.y - s.pos.y) < 0.4) ?? null;
  }

  private nearestVehicle(): WalkVehicle | null {
    let best: WalkVehicle | null = null;
    let bestD = Infinity;
    for (const v of this.world.vehicles) {
      const spec = v.def.vehicle;
      // (hidden ones too: the traffic while a mini-game runs)
      if (!spec || !v.holder.visible || v.holder.parent?.visible === false) continue;
      // on the same level (a parked car on a ramp deck, not one on the street below a balcony)
      if (Math.abs(v.holder.position.y - this.y) > 0.6) continue;
      const d = this.distTo(v.holder.position.x, v.holder.position.z);
      if (d < Math.max(v.def.size.w, v.def.size.d) / 2 + 1.1 && d < bestD) {
        // not through a wall (a car parked outside the kitchen window)
        if (wallBetween(this.world, this.pos, { x: v.holder.position.x, y: v.holder.position.z }, this.y)) continue;
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  // ---- vehicles ------------------------------------------------------------------------------

  /** a vehicle object may publish `userData.stance = 'side'` (boards): the rider stands sideways, no handlebar */
  private stanceOf(v: WalkVehicle): 'side' | null {
    const body = v.holder.userData.body as THREE.Object3D | undefined;
    return (body?.userData.stance ?? v.holder.userData.stance) === 'side' ? 'side' : null;
  }

  private mount(v: WalkVehicle): void {
    this.vehicle = v;
    this.pState.chassis = undefined;
    this.vSpeed = 0;
    this.steer = 0;
    this.seat = null;
    this.vAir = false;
    this.vVy = 0;
    this.vSurface = null;
    this.spinRate = 0;
    const spec = v.def.vehicle!;
    this.pendingMount = null;
    this.specialOn = false;
    this.character.setPose(spec.rider.pose === 'stand' ? 'stand' : spec.rider.pose, spec.rider.y, riderRig(spec));
    this.character.reach = spec.rider.pose === 'stand' && !this.stanceOf(v);
    // (the camera eases out to the vehicle's distance and glides to the seat: no jump)
    this.distance = spec.cameraDistance ?? 6;
    this.camBlend = true;
    // (the physics may have tipped a parked bike over or written the turn as a quaternion: stand it up)
    const q = v.holder.quaternion;
    const heading = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    v.holder.rotation.order = 'YXZ';
    v.holder.rotation.set(0, heading, 0);
    this.yaw = heading + Math.PI;
    this.vWritten.x = NaN;
    if (this.flight?.owns(v)) {
      // an aircraft: no driving simulation, no rigid body (the flight system flies it)
      this.motor?.restore();
      this.motor = null;
      this.flight.mount(v);
      audio.play('door-close', { volume: 0.7 });
      return;
    }
    if (spec.boat) {
      // a boat: its own model, no engine simulation, no rigid body
      this.motor?.restore();
      this.motor = null;
      const parts: Record<string, THREE.Object3D> = {};
      const rest: Array<[THREE.Object3D, THREE.Euler]> = [];
      v.holder.traverse((o) => {
        if (typeof o.userData.part !== 'string') return;
        parts[o.userData.part] = o;
        rest.push([o, o.rotation.clone()]);
      });
      this.boat = { s: newBoatState(v.holder.position.x, v.holder.position.z, heading), p: boatParams(spec.boat, simplePerf(v.def), v.def.size.d), spec: spec.boat, bump: 0, stroke: 0, wake: 0, parts, rest, at: { x: NaN, z: NaN, yaw: NaN } };
      audio.play('sit', { volume: 0.7 });
      audio.play('splash', { volume: 0.25 });
      return;
    }
    this.motor?.restore();
    this.motor = MotorDriver.for(v.def);
    this.motor?.reset(0, heading);
    this.indicator.reset();
    if (this.physics?.ensureVehicle(v)) this.physics.setDriven(v.id);
    const rig = roadRig(v.holder);
    if (rig) this.passage = { rig, elapsed: 0, exit: false };
    else audio.play(spec.kind === 'car' || spec.kind === 'bus' || spec.kind === 'truck' ? 'door-close' : 'sit', { volume: 0.7 });
  }

  private dismount(): void {
    const v = this.vehicle;
    if (!v) return;
    this.passage = undefined;
    this.indicator.reset();
    roadRig(v.holder)?.reset();
    this.toggleSpecial(false);
    const swims = !!this.flight?.active && this.flight.afloat;
    if (this.flight?.active) this.flight.dismount();
    this.vehicle = null;
    this.motor?.restore();
    this.motor = null;
    if (this.boat) {
      // (the paddle back on the deck, the outboard straight, the sail as it was)
      for (const [o, r] of this.boat.rest) o.rotation.copy(r);
      this.boat = null;
    }
    this.keys.delete('Space');
    audio.setVehicle(null);
    v.holder.rotation.x = 0;
    v.holder.rotation.z = 0;
    this.velocity.x = this.velocity.y = 0;
    if (this.physics) {
      this.physics.setDriven(null);
      this.physics.park(v.id);
    }
    const phi = v.holder.rotation.y;
    const spec = v.def.vehicle!;
    // (out of a boat: from the water's surface, onto the shore or a pier)
    const water = spec.boat || swims ? this.waterAt?.(v.holder.position.x, v.holder.position.z) : null;
    const vy = water ? water.level : this.vAir ? this.world.groundAt(v.holder.position.x, v.holder.position.z) : v.holder.position.y;
    // step out next to the door (the driver's side first), never into a wall, a car, water or off a deck
    const ignore = new Set<string>([v.id]);
    const owners = this.world.surfaceOwners;
    if (owners) for (const id of owners) ignore.add(id);
    const spot = findExitSpot(
      this.world,
      { x: v.holder.position.x, z: v.holder.position.z, y: vy, phi, w: v.def.size.w, d: v.def.size.d, riderZ: spec.rider.z, side: spec.exitSide ?? 1 },
      ignore,
    );
    if (spot) {
      this.pos = { x: spot.x, y: spot.z };
      this.y = spot.y;
      // look along the vehicle (like stepping out of a car), not into its side
      this.facing = phi;
    } else {
      // nowhere free: next to the door as before, the collisions push the walker out
      const side = (spec.exitSide ?? 1) * (v.def.size.w / 2 + 0.45);
      this.pos = { x: v.holder.position.x + Math.cos(phi) * side, y: v.holder.position.z - Math.sin(phi) * side };
      this.facing = phi;
      this.y = this.vSurface && !this.vAir ? v.holder.position.y : this.world.groundAt(this.pos.x, this.pos.y);
    }
    this.vAir = false;
    this.vVy = 0;
    this.vSurface = null;
    this.character.setPose('stand');
    this.character.reach = false;
    this.distance = 3.2;
    this.camBlend = true;
    if (!spot) this.resolveCollisions(this.pos, RADIUS);
    if (v.park) v.park(v.holder.position.x, v.holder.position.z, -phi);
    else if (!v.transient) this.onVehicleParked(v.id, v.holder.position.x, v.holder.position.z, -phi);
    v.onExit?.();
  }

  /** two-wheelers and boards hop (bunny hop / ollie) and spin in the air; cars do not */
  private agile(v: WalkVehicle): boolean {
    const k = v.def.vehicle!.kind;
    return k === 'bicycle' || k === 'scooter' || !!v.def.vehicle!.hop || !!this.stanceOf(v);
  }

  /** Space while riding a two-wheeler / board: a hop (ollie) */
  private hop(): void {
    const v = this.vehicle;
    if (!v || this.vAir || !this.agile(v) || this.motor?.handbrake) return;
    const phi = v.holder.rotation.y;
    const slope = this.vSurface ? surfaceSlopeAlong(this.vSurface, v.holder.position.x, v.holder.position.z, Math.sin(phi), Math.cos(phi)) : 0;
    const horiz = this.vSpeed * Math.cos(Math.atan(slope));
    this.takeOff(v, { x: Math.sin(phi) * horiz, y: Math.cos(phi) * horiz }, Math.max(0, this.vVy) + HOP_SPEED);
    sound.sfx('whoosh', 0.35);
  }

  private takeOff(v: WalkVehicle, vel: Vec2, vy: number): void {
    this.vAir = true;
    this.vAirVel = { ...vel };
    this.vVy = vy;
    this.airT = 0;
    this.airSpinTotal = 0;
    this.spinRate = 0;
    const from = this.vSurface;
    this.vSurface = null;
    this.emitAir({ phase: 'takeoff', vehicle: true, airTime: 0, spin: 0, align: 1, impact: 0, speed: Math.hypot(vel.x, vel.y), surface: from, y: v.holder.position.y });
  }

  /**
   * Beyond the edge of the site (the city ends 20 m past it): 0..1, how far into the 50 m where a vehicle
   * heading further out loses its engine and brakes to a stop (0 inside, or turning back).
   */
  private fence(x: number, z: number, yaw: number): number {
    const half = this.world.half;
    if (!half) return 0;
    const out = Math.max(Math.abs(x), Math.abs(z)) - (half + 20);
    if (out <= 0) return 0;
    // heading out: along the outward normal of the nearer edge
    const nx = Math.abs(x) >= Math.abs(z) ? Math.sign(x) : 0;
    const nz = nx ? 0 : Math.sign(z);
    if (Math.sin(yaw) * nx + Math.cos(yaw) * nz <= 0) return 0;
    return Math.min(1, out / 50);
  }

  private updateVehicle(dt: number): void {
    if (this.flight?.active) {
      this.flyAircraft(dt);
      return;
    }
    if (this.boat) {
      this.driveBoat(dt);
      return;
    }
    const v = this.vehicle!;
    const spec = v.def.vehicle!;
    const k = this.keys;
    const gas = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const turn = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    // bicycles, scooters and boards: their real top speed and pace (physics/vehicleParams#simplePerf)
    const { max, accel: pace } = simplePerf(v.def);
    const speedBefore = this.vSpeed;
    this.watchStuck(dt, gas !== 0 && !this.vAir);
    const holder = v.holder;
    const surfs = this.world.surfaces?.length ? this.world.surfaces : undefined;
    const body = holder.userData.body as THREE.Object3D | undefined;
    const twoWheels = leans(spec);
    const agile = this.agile(v);
    let phi = holder.rotation.y;
    const y0 = holder.position.y;
    let p: Vec2;
    let hy: number;
    let theta = 0;
    // rigid-body physics: the controller decides how fast and where to, the solver resolves the crashes
    const phys = this.physics && this.physics.ensureVehicle(v) ? this.physics : null;
    const st = this.pState;
    const motor = this.motor;
    {
      const w = this.vWritten;
      // a game moved the vehicle (respawn) or changed its speed: tell the body (and the engine / gearbox)
      const moved = Number.isNaN(w.x) || Math.abs(holder.position.x - w.x) > 1e-3 || Math.abs(holder.position.z - w.z) > 1e-3 || Math.abs(holder.rotation.y - w.yaw) > 1e-4;
      const respeed = !moved && this.vSpeed !== w.speed;
      if (phys) {
        phys.setDriven(v.id);
        if (moved) phys.place(v.id, holder.position.x, y0, holder.position.z, phi, this.vSpeed);
        else if (respeed) phys.setSpeed(v.id, this.vSpeed);
      }
      if (motor && (moved || respeed)) motor.reset(this.vSpeed, phi);
    }

    // Once the motor uses a sprung chassis the solver owns the entire jump, too.
    const rigid = !!(phys && motor && !motor.p.twoWheels);
    if (!this.vAir || rigid) {
      // slope under the wheels along the heading (standable surfaces, or the hills of the open country)
      const slope = this.vSurface ? surfaceSlopeAlong(this.vSurface, holder.position.x, holder.position.z, Math.sin(phi), Math.cos(phi)) : this.terrainSlope(holder.position.x, holder.position.z, Math.sin(phi), Math.cos(phi));
      theta = rigid ? 0 : Math.atan(slope);
      const coast = (body?.userData.coast as number | undefined) ?? 1;
      if (motor) {
        // the simulation decides the speed (below)
      } else if (gas > 0) {
        const fence = this.fence(holder.position.x, holder.position.z, phi);
        const lim = max * (1 - fence);
        if (this.vSpeed < lim) this.vSpeed = Math.min(lim, this.vSpeed + pace * dt * (this.vSpeed < 0 ? 2.5 : 1));
        else if (fence > 0) this.vSpeed = Math.max(lim, this.vSpeed - pace * 2.5 * dt);
      } else if (gas < 0) {
        if (this.vSpeed > 0) this.vSpeed -= pace * 2.5 * dt;
        else if (this.vSpeed > -max * 0.3) this.vSpeed = Math.max(-max * 0.3, this.vSpeed - pace * 0.7 * dt);
      } else this.vSpeed -= Math.sign(this.vSpeed) * Math.min(Math.abs(this.vSpeed), (0.6 + Math.abs(this.vSpeed) * 0.25) * coast * dt);
      if (motor) {
        // (gravity along a ramp is part of the simulation)
      } else if (surfs) {
        // gravity along a ramp; faster than the top speed (downhill) only with some drag
        this.vSpeed -= GRAVITY * Math.sin(theta) * dt;
        if (Math.abs(this.vSpeed) > max) this.vSpeed -= Math.sign(this.vSpeed) * Math.min(Math.abs(this.vSpeed) - max, 1.5 * dt);
        this.vSpeed = Math.max(-max * 1.6, Math.min(max * 1.6, this.vSpeed));
      } else this.vSpeed = Math.max(-max * 0.3, Math.min(max, this.vSpeed));

      // steering eases in and gets gentler at speed
      const limit = spec.maxSteer * (1 - 0.55 * Math.min(1, Math.abs(this.vSpeed) / max));
      if (!motor) this.steer += (turn * limit - this.steer) * Math.min(1, dt * 6);
      const yawRate = -(this.vSpeed / spec.wheelbase) * Math.tan(this.steer);
      let horiz = this.vSpeed * Math.cos(theta);
      if (motor) {
        // engine, gearbox, brakes, handbrake and tyres (physics/vehicleSim.ts); the solver handles the crashes
        const cond = this.vehicleCondition?.(v.id);
        motor.input({ gas, turn, hand: k.has('Space') }, { assist: this.driveAssist, slope: theta, wheels: cond?.wheels, power: cond?.power ?? 1, pull: cond?.pull ?? 0, ground: this.groundKind, wetness: this.wetness, fence: this.fence(holder.position.x, holder.position.z, phi) }, holder, dt);
        this.steer = motor.steer;
        if (phys) {
          phys.simulate(v.id, motor.sim, y0);
          this.stepPhysics(dt);
          phys.read(v.id, st);
          p = { x: st.x, y: st.z };
          phi = st.yaw;
          motor.vel.vx = st.vx;
          motor.vel.vz = st.vz;
          motor.vel.w = st.yawRate;
        } else {
          motor.sim.step(motor.vel, phi, dt);
          phi += motor.vel.w * dt;
          p = { x: holder.position.x + motor.vel.vx * dt, y: holder.position.z + motor.vel.vz * dt };
          const before = { ...p };
          this.resolveCollisions(p, spec.radius, v.id);
          if (Math.hypot(p.x - before.x, p.y - before.y) > 1e-4) {
            // bumped into something
            motor.vel.vx *= 0.5;
            motor.vel.vz *= 0.5;
            motor.vel.w *= 0.5;
          }
        }
        horiz = motor.forwardOf(phi);
        this.vSpeed = horiz / Math.max(0.3, Math.cos(theta));
      } else if (phys) {
        this.intent.speed = horiz;
        this.intent.yawRate = yawRate;
        phys.drive(v.id, this.intent, y0);
        this.stepPhysics(dt);
        phys.read(v.id, st);
        p = { x: st.x, y: st.z };
        phi = st.yaw;
        // what is left of the speed after a crash (along the heading; the tyres soak up the sideways slide)
        horiz = st.vx * Math.sin(phi) + st.vz * Math.cos(phi);
        this.vSpeed = horiz / Math.max(0.3, Math.cos(theta));
      } else {
        phi += yawRate * dt;
        p = { x: holder.position.x + Math.sin(phi) * horiz * dt, y: holder.position.z + Math.cos(phi) * horiz * dt };
        const before = { ...p };
        this.resolveCollisions(p, spec.radius, v.id);
        if (Math.hypot(p.x - before.x, p.y - before.y) > 1e-4) this.vSpeed *= 0.6; // bumped into something
      }
      if (rigid && st.chassis) {
        const state = st.chassis;
        hy = st.y;
        const top = surfaceTop(surfs, p.x, p.y, hy + VEHICLE_STEP);
        // Ignore a momentary loss of all four contacts at the suspension limit.
        const clearance = hy - (top?.h ?? this.world.groundAt(p.x, p.y));
        const flying = !state.supported && (this.vAir || Math.abs(state.vy) > 0.25 || clearance > 0.2);
        if (flying && !this.vAir) this.takeOff(v, { x: st.vx, y: st.vz }, state.vy);
        if (this.vAir) {
          this.airT += dt;
          this.airSpinTotal += dt * st.yawRate;
          if (!flying) {
            this.vAir = false;
            const impact = Math.max(0, -this.vVy);
            if (impact > 2) sound.sfx('clack', Math.min(1, impact / 6));
            this.emitAir({ phase: 'land', vehicle: true, airTime: this.airT, spin: this.airSpinTotal,
              align: this.vSpeed / Math.max(0.01, Math.hypot(st.vx, st.vz)), impact, speed: Math.abs(this.vSpeed), surface: top?.s ?? null, y: hy });
          }
        }
        this.vSurface = flying ? null : top?.s ?? null;
        this.vVy = state.vy;
      } else {
        let ground = this.world.groundAt(p.x, p.y);
        if (surfs) {
          // too high to roll onto (the side of a box, a rail): solid
          const dir = Math.sign(horiz) || 1;
          const fx = p.x + Math.sin(phi) * dir * spec.radius * 0.8;
          const fy = p.y + Math.cos(phi) * dir * spec.radius * 0.8;
          if (surfaceBlocks(surfs, p.x, p.y, y0, VEHICLE_STEP, 1.2, this.vSurface) || surfaceBlocks(surfs, fx, fy, y0, VEHICLE_STEP, 1.2, this.vSurface)) {
            p = { x: holder.position.x, y: holder.position.z };
            this.vSpeed *= -0.25;
            ground = this.world.groundAt(p.x, p.y);
            phys?.place(v.id, p.x, y0, p.y, phi, this.vSpeed);
            motor?.reset(this.vSpeed, phi);
          }
          let surf: WalkSurface | null = null;
          const top = surfaceTop(surfs, p.x, p.y, y0 + VEHICLE_STEP);
          if (top && top.h >= ground) {
            ground = top.h;
            surf = top.s;
          }
          // the ground falls away (below the plane we are rolling on) faster than gravity would pull us
          // down: fly – ramp lips, the coping of a quarter pipe, edges of boxes. A concave ramp never launches.
          const tangentVy = slope * horiz;
          const predicted = y0 + tangentVy * dt - 0.5 * GRAVITY * dt * dt;
          if (ground < predicted - 0.03 && (tangentVy > 0.6 || y0 - ground > DROP)) {
            const motion = Math.sign(horiz) || 1;
            const along = this.vSurface ? surfaceSlopeAlong(this.vSurface, holder.position.x, holder.position.z, Math.sin(phi) * motion, Math.cos(phi) * motion) : 0;
            let vel: Vec2 = { x: Math.sin(phi) * horiz, y: Math.cos(phi) * horiz };
            // off a near-vertical wall (quarter pipe): straight up, drifting back over the ramp
            if (Math.atan(along) > VERT_LAUNCH) vel = { x: -Math.sin(phi) * motion * 0.45, y: -Math.cos(phi) * motion * 0.45 };
            this.takeOff(v, vel, Math.max(0, tangentVy));
            hy = y0;
          } else {
            hy = ground;
            this.vSurface = surf;
            this.vVy = surf ? surfaceSlopeAlong(surf, p.x, p.y, Math.sin(phi), Math.cos(phi)) * horiz : 0;
          }
        } else {
          hy = ground;
          this.vSurface = null;
          this.vVy = 0;
        }
      }
    } else {
      // ---- in the air: ballistic, spins with A/D
      this.airT += dt;
      if (motor) {
        motor.sim.controls.throttle = gas > 0 ? 1 : 0;
        motor.sim.free(dt);
      }
      this.vVy -= GRAVITY * dt;
      if (agile) {
        const want = -turn * AIR_SPIN;
        this.spinRate += (want - this.spinRate) * Math.min(1, dt * 12);
        this.airSpinTotal += this.spinRate * dt;
        if (!phys) phi += this.spinRate * dt;
      }
      if (phys) {
        phys.fly(v.id, this.vAirVel.x, this.vAirVel.y, agile ? this.spinRate : 0, y0);
        this.stepPhysics(dt);
        phys.read(v.id, st);
        p = { x: st.x, y: st.z };
        phi = st.yaw;
        // hitting something in the air costs the speed
        this.vAirVel.x = st.vx;
        this.vAirVel.y = st.vz;
      } else {
        p = { x: holder.position.x + this.vAirVel.x * dt, y: holder.position.z + this.vAirVel.y * dt };
        const before = { ...p };
        this.resolveCollisions(p, spec.radius, v.id);
        if (Math.hypot(p.x - before.x, p.y - before.y) > 1e-4) {
          this.vAirVel.x *= 0.3;
          this.vAirVel.y *= 0.3;
        }
      }
      hy = y0 + this.vVy * dt;
      if (surfs && surfaceBlocks(surfs, p.x, p.y, hy, VEHICLE_AIR_GRACE, 1.2)) {
        // flew into the side of something
        p = { x: holder.position.x, y: holder.position.z };
        this.vAirVel.x = this.vAirVel.y = 0;
        phys?.place(v.id, p.x, y0, p.y, phi, 0);
      }
      let ground = this.world.groundAt(p.x, p.y);
      let surf: WalkSurface | null = null;
      const top = surfaceTop(surfs, p.x, p.y, hy + VEHICLE_AIR_GRACE);
      if (top && top.h >= ground) {
        ground = top.h;
        surf = top.s;
      }
      if (hy <= ground || this.airT > 8) {
        phi = this.land(p, phi, ground, surf, agile);
        hy = ground;
        phys?.place(v.id, p.x, ground, p.y, phi, this.vSpeed);
        motor?.reset(this.vSpeed * Math.cos(Math.atan(surf ? surfaceSlopeAlong(surf, p.x, p.y, Math.sin(phi), Math.cos(phi)) : 0)), phi);
        theta = Math.atan(surf ? surfaceSlopeAlong(surf, p.x, p.y, Math.sin(phi), Math.cos(phi)) : 0);
      }
    }

    this.velocity.x = (p.x - holder.position.x) / Math.max(dt, 1e-3);
    this.velocity.y = (p.y - holder.position.z) / Math.max(dt, 1e-3);
    this.rode += Math.hypot(p.x - holder.position.x, p.y - holder.position.z);
    holder.position.set(p.x, hy, p.y);
    holder.rotation.y = phi;
    this.vWritten.x = p.x;
    this.vWritten.z = p.y;
    this.vWritten.yaw = phi;

    if (rigid && st.chassis) {
      holder.quaternion.copy(st.chassis.rotation);
      this.vWritten.yaw = holder.rotation.y;
    } else {
      // two-wheelers lean into the turn; cars roll outwards and pitch a little; everything follows a ramp
      const accel = (this.vSpeed - speedBefore) / Math.max(dt, 1e-3);
      const lean = spec.lean ?? 0.4;
      let roll = twoWheels
        ? Math.max(-lean, Math.min(lean, this.steer * this.vSpeed * (spec.kind === 'motorcycle' ? 0.11 : 0.085)))
        : Math.max(-0.045, Math.min(0.045, -this.steer * this.vSpeed * 0.006));
      let pitch = twoWheels ? 0 : Math.max(-0.03, Math.min(0.03, -accel * 0.004));
      if (motor) {
        // the body on its springs (pitch when braking / accelerating, roll in corners); motorbikes lean
        roll = motor.p.twoWheels ? motor.sim.lean : motor.sim.roll;
        pitch = motor.p.twoWheels ? 0 : motor.sim.pitch;
      }
      if (this.vAir) {
        roll = 0;
        pitch = holder.rotation.x;
      } else if (surfs) pitch -= theta;
      holder.rotation.z += (roll - holder.rotation.z) * Math.min(1, dt * (motor ? 20 : 6));
      holder.rotation.x += (pitch - holder.rotation.x) * Math.min(1, dt * (this.vSurface || motor ? 14 : 5));
    }
    if (this.rode > 5) {
      report(pedalled(spec) ? 'cycled' : 'drove', this.rode);
      this.rode = 0;
    }
    if (motor) {
      const sim = motor.sim;
      audio.setVehicle({ model: v.def.id, kind: spec.kind, engine: spec.engine, ...(spec.voice && { aircraft: spec.voice }), speed: this.vAir ? 0 : Math.abs(this.vSpeed), throttle: sim.controls.throttle, rpm: spec.voice ? 0.25 + 0.75 * sim.controls.throttle : sim.rev, gear: sim.gear, skid: this.vAir ? 0 : sim.skid });
      motor.drawWheels(holder, dt, this.vAir, rigid && !!st.chassis);
    } else {
      audio.setVehicle({ kind: spec.kind, engine: spec.engine, speed: this.vAir ? 0 : Math.abs(this.vSpeed), throttle: Math.max(0, gas * Math.sign(this.vSpeed || 1)) });
      for (const w of (body?.userData.wheels ?? holder.userData.wheels ?? []) as WheelPart[]) {
        w.spin.rotation.x += (this.vSpeed * dt) / Math.max(0.05, w.radius);
        if (w.steer) w.steer.rotation.y = -this.steer;
      }
    }

    // rider
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const r = spec.rider;
    const seatOffset = rigid && st.chassis ? new THREE.Vector3(r.x, 0, r.z).applyQuaternion(holder.quaternion) : null;
    this.pos = seatOffset ? { x: p.x + seatOffset.x, y: p.y + seatOffset.z } :
      { x: p.x + r.x * c + r.z * s, y: p.y - r.x * s + r.z * c };
    this.y = holder.position.y + (seatOffset?.y ?? 0) + (spec.rider.pose === 'stand' ? r.y : 0);
    this.facing = this.stanceOf(v) ? phi - Math.PI / 2 : phi;
    this.speed = Math.abs(this.vSpeed);
    this.surfaceUnder = this.vAir ? null : this.vSurface;

    // chase camera swings behind the vehicle (not while it spins in the air)
    if (!this.dragging && !this.vAir && Math.abs(this.vSpeed) > 0.4) {
      let diff = phi + Math.PI - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 2.2);
    }
    this.vWritten.speed = this.vSpeed;
  }

  /** Is there a shore or a pier to step out onto from the boat? */
  boatExit(v: WalkVehicle): boolean {
    const spec = v.def.vehicle!;
    const water = this.waterAt?.(v.holder.position.x, v.holder.position.z);
    const ignore = new Set<string>([v.id]);
    for (const id of this.world.surfaceOwners ?? []) ignore.add(id);
    const q = { x: v.holder.position.x, z: v.holder.position.z, y: water ? water.level : v.holder.position.y, phi: v.holder.rotation.y, w: v.def.size.w, d: v.def.size.d, riderZ: spec.rider.z, side: spec.exitSide ?? 1 };
    return !!findExitSpot(this.world, q, ignore);
  }

  /** one frame on a boat: the boat model moves it over the water, the rider goes along */
  private driveBoat(dt: number): void {
    const v = this.vehicle!;
    const b = this.boat!;
    const k = this.keys;
    const gas = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const turn = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const water: BoatWater = this.waterAt ?? (() => null);
    const h = v.holder;
    if (Number.isFinite(b.at.x) && (Math.abs(h.position.x - b.at.x) > 1e-3 || Math.abs(h.position.z - b.at.z) > 1e-3 || Math.abs(h.rotation.y - b.at.yaw) > 1e-4)) {
      // a game moved the boat (a respawn): start from there
      b.s.x = h.position.x;
      b.s.z = h.position.z;
      b.s.yaw = h.rotation.y;
      b.s.speed = this.vSpeed;
    }
    const before = { x: b.s.x, z: b.s.z };
    const res = stepBoat(b.s, b.p, { gas, turn }, water, dt);
    b.bump -= dt;
    if (res === 'shore' && b.bump <= 0) {
      b.bump = 0.7;
      audio.play('splash', { volume: 0.3, pitch: 0.8 });
      this.shakeCamera(0.25);
    }
    // keep clear of piers, rocks and other boats (their boxes)
    const p = { x: b.s.x, y: b.s.z };
    this.resolveCollisions(p, Math.min(1.2, v.def.vehicle!.radius * 0.8), v.id);
    if (Math.hypot(p.x - b.s.x, p.y - b.s.z) > 1e-4) {
      b.s.x = p.x;
      b.s.z = p.y;
      b.s.speed *= 0.6;
    }
    const w = water(b.s.x, b.s.z);
    const level = w ? w.level : h.position.y + b.spec.waterline;
    h.position.set(b.s.x, level - b.spec.waterline + b.s.heave, b.s.z);
    h.rotation.order = 'YXZ';
    h.rotation.set(b.s.pitch, b.s.yaw, b.s.roll);
    b.at = { x: h.position.x, z: h.position.z, yaw: h.rotation.y };
    // paddles dip, the outboard turns, the sail swings out to leeward
    const moving = Math.abs(b.s.speed) > 0.15 || gas !== 0 || turn !== 0;
    b.stroke += dt * (moving ? 3.2 : 0);
    const paddle = b.parts.paddle;
    if (paddle) paddle.rotation.set(0, 0, moving ? Math.sin(b.stroke) * 0.45 : paddle.rotation.z * 0.9); // (held across)
    if (b.parts.outboard) b.parts.outboard.rotation.y = turn * 0.45;
    if (b.parts.sail) {
      const rel = Math.atan2(Math.sin(0.6 - b.s.yaw), Math.cos(0.6 - b.s.yaw));
      b.parts.sail.rotation.y += (Math.max(-1.1, Math.min(1.1, -rel * 0.55)) - b.parts.sail.rotation.y) * Math.min(1, dt * 1.5);
    }
    // the sounds of it: paddle strokes, an engine, spray
    if (b.spec.propulsion === 'motor') {
      audio.setVehicle({ kind: 'other', engine: v.def.vehicle!.engine, speed: Math.abs(b.s.speed), throttle: Math.max(0, gas) });
    } else if (moving && Math.floor(b.stroke / Math.PI) !== Math.floor((b.stroke - dt * 3.2) / Math.PI)) {
      audio.play('splash', { volume: 0.12, pitch: 1.4 });
    }
    b.wake -= dt;
    if (this.onWake && b.wake <= 0 && Math.abs(b.s.speed) > 1) {
      b.wake = b.spec.propulsion === 'motor' ? 0.06 : 0.25;
      const back = -Math.sign(b.s.speed) * b.p.bow;
      const at = new THREE.Vector3(b.s.x + Math.sin(b.s.yaw) * back, level + 0.05, b.s.z + Math.cos(b.s.yaw) * back);
      this.onWake(at, b.spec.propulsion === 'motor' ? Math.min(10, 2 + Math.abs(b.s.speed) * 0.5) : 2, 0.3 + Math.abs(b.s.speed) * 0.03);
    }
    this.velocity.x = (b.s.x - before.x) / Math.max(dt, 1e-3);
    this.velocity.y = (b.s.z - before.z) / Math.max(dt, 1e-3);
    this.pos = { x: h.position.x, y: h.position.z };
    this.y = h.position.y;
    this.facing = b.s.yaw;
    this.speed = 0;
    this.surfaceUnder = null;
    this.vSurface = null;
    this.vAir = false;
    this.vSpeed = b.s.speed;
    this.steer = turn * 0.4;
    this.rode += Math.hypot(this.velocity.x, this.velocity.y) * dt;
    if (this.rode > 5) {
      report('drove', this.rode);
      this.rode = 0;
    }
  }

  /** one frame of an aeroplane / helicopter: the flight system moves it, the pilot goes along */
  private flyAircraft(dt: number): void {
    const v = this.vehicle!;
    this.flight!.update(dt, this.keys);
    if (this.vehicle !== v) return;
    const h = v.holder;
    this.velocity.x = (h.position.x - this.pos.x) / Math.max(dt, 1e-3);
    this.velocity.y = (h.position.z - this.pos.y) / Math.max(dt, 1e-3);
    this.pos = { x: h.position.x, y: h.position.z };
    this.y = h.position.y;
    this.facing = h.rotation.y;
    this.speed = 0;
    this.surfaceUnder = null;
    this.vSpeed = Math.hypot(this.velocity.x, this.velocity.y);
  }

  /** Advance the physics once per frame (the vehicle update does it between its intent and read-back). */
  private stepPhysics(dt: number): void {
    if (this.stepped || !this.physics) return;
    this.stepped = true;
    this.physics.wetness = this.wetness;
    this.physics.step(dt, { x: this.pos.x, y: this.y + this.jumpLift, z: this.pos.y, active: !this.busy });
  }

  /** A crash shakes the camera a little (0..1). */
  shakeCamera(amount: number): void {
    this.shake = Math.min(1, Math.max(this.shake, amount));
  }

  /**
   * R while driving: stop dead and straighten up. A vehicle that stands with something in front of it (or
   * around it, or at the edge of the world) is also taken to the nearest free place, on a road if there is one –
   * so is one that could not move although nothing is in its way (hung up on something), or a second R in one place.
   */
  unstick(): void {
    const v = this.vehicle;
    if (!v) return;
    const at = v.holder.position;
    const again = !!this.rescuedAt && Math.hypot(at.x - this.rescuedAt.x, at.z - this.rescuedAt.y) < 2;
    const hung = this.stuckT > STUCK_AFTER || again;
    this.stuckT = 0;
    if (Math.abs(this.vSpeed) < 1.5 && !this.vAir) {
      const spot = this.rescueSpot(v, hung);
      this.rescuedAt = spot ? null : { x: at.x, y: at.z };
      if (spot) {
        v.holder.position.set(spot.x, spot.y, spot.z);
        v.holder.rotation.y = spot.heading;
      }
    }
    this.vSpeed = 0;
    this.steer = 0;
    this.spinRate = 0;
    if (this.pState.chassis) {
      const p = v.holder.position;
      p.y = Math.max(this.world.groundAt(p.x, p.z), surfaceTop(this.world.surfaces, p.x, p.z, p.y + 0.3)?.h ?? 0);
      this.vAir = false;
      this.vVy = 0;
    }
    v.holder.rotation.x = 0;
    v.holder.rotation.z = 0;
    this.physics?.place(v.id, v.holder.position.x, v.holder.position.y, v.holder.position.z, v.holder.rotation.y, 0);
    this.motor?.reset(0, v.holder.rotation.y);
    this.vWritten.speed = 0;
  }

  /** The nearest place where the vehicle has room for itself and to drive off (null: where it is will do; `away`: it will not). */
  private rescueSpot(v: WalkVehicle, away = false): Spot | null {
    const at = v.holder.position;
    const phi = v.holder.rotation.y;
    const { w, d } = v.def.size;
    const R = 34;
    const w0 = this.world;
    const world: SpotWorld = {
      groundAt: w0.groundAt,
      floors: w0.floors,
      surfaceAt: w0.surfaceAt,
      surfaceOwners: w0.surfaceOwners,
      // (only what is around; plants give way to a car)
      walls: w0.walls.filter((o) => Math.min(o.a.x, o.b.x) < at.x + R && Math.max(o.a.x, o.b.x) > at.x - R && Math.min(o.a.y, o.b.y) < at.z + R && Math.max(o.a.y, o.b.y) > at.z - R),
      boxes: w0.boxes.filter((b) => !b.foliage && Math.abs(b.x - at.x) < R + b.hw + b.hd && Math.abs(b.y - at.z) < R + b.hw + b.hd),
      surfaces: w0.surfaces?.filter((o) => Math.abs(o.x - at.x) < R + o.hw + o.hd && Math.abs(o.y - at.z) < R + o.hw + o.hd),
    };
    const ignore = new Set([v.id]);
    const free = (x: number, z: number, heading: number): number | null => {
      if (this.fence(x, z, heading) > 0) return null;
      const y = floorAt(world, x, z, at.y, 0.6);
      if (Math.abs(y - at.y) > 1.5) return null;
      // the vehicle itself and a car's length ahead of the bonnet
      return driveRoom(world, x, z, heading, w + 0.1, d / 2 + 0.1, d / 2 + 3.5, y, ignore, undefined, v.def.size.h) ? y : null;
    };
    if (!away && free(at.x, at.z, phi) !== null) return null;
    const road = (x: number, z: number, y: number) => surfaceTop(world.surfaces, x, z, y + 0.1)?.s.tag === 'road' || this.groundKind?.(x, z) === 'asphalt';
    let fallback: Spot | null = null;
    for (const r of [0, 1.5, 3, 4.5, 6, 8, 10, 13, 16]) {
      if (away && r < 3) continue;
      const n = r ? 12 : 1;
      for (let k = 0; k < n; k++) {
        const x = at.x + Math.sin(phi + (k * Math.PI * 2) / n) * r;
        const z = at.z + Math.cos(phi + (k * Math.PI * 2) / n) * r;
        for (const turn of [0, 0.5, -0.5, 1, -1, 1.57, -1.57, Math.PI]) {
          const y = free(x, z, phi + turn);
          if (y === null) continue;
          if (road(x, z, y)) return { x, z, y, heading: phi + turn };
          fallback ??= { x, z, y, heading: phi + turn };
          break;
        }
      }
    }
    return fallback;
  }

  /**
   * A flying vehicle touches down: keep the speed along the surface, report how it landed. Agile ones
   * landing within ~45° of their travel direction (forwards or backwards) are straightened out.
   * Returns the heading after the landing.
   */
  private land(p: Vec2, phi: number, ground: number, surf: WalkSurface | null, agile: boolean): number {
    const vel = this.vAirVel;
    const hs = Math.hypot(vel.x, vel.y);
    const slopeAt = (h: number) => (surf ? surfaceSlopeAlong(surf, p.x, p.y, Math.sin(h), Math.cos(h)) : 0);
    let slope = slopeAt(phi);
    let align = 1;
    if (hs > 0.8) align = (vel.x * Math.sin(phi) + vel.y * Math.cos(phi)) / hs;
    else if (surf && Math.abs(slope) > 0.2) align = -Math.sign(slope); // vert landing: facing downhill = forwards
    let heading = phi;
    if (agile && Math.abs(align) >= 0.7 && hs > 0.8) {
      const motion = Math.atan2(vel.x, vel.y);
      let d = (align > 0 ? motion : motion + Math.PI) - phi;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      heading = phi + d;
      slope = slopeAt(heading);
    }
    const th = Math.atan(slope);
    // speed along the board after the impact: the velocity projected on the surface along the heading
    let along = (vel.x * Math.sin(heading) + vel.y * Math.cos(heading)) * Math.cos(th) + this.vVy * Math.sin(th);
    if (Math.abs(align) < 0.5) along *= 0.3; // sideways: the wheels scrub
    const impact = -this.vVy;
    const airTime = this.airT;
    this.vAir = false;
    this.vSurface = surf;
    this.vSpeed = along;
    this.vVy = surf ? slope * along * Math.cos(th) : 0;
    this.spinRate = 0;
    if (impact > 2) sound.sfx('clack', Math.min(1, impact / 6));
    this.emitAir({ phase: 'land', vehicle: true, airTime, spin: this.airSpinTotal, align, impact, speed: Math.abs(along), surface: surf, y: ground });
    return heading;
  }


  // ---- input ---------------------------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // a dialog is open over the game (album, projects, character…): its keys are not for the walker
    if (document.querySelector('.modal-backdrop')) return;
    const side = e.code === 'Comma' ? LEFT : e.code === 'Period' ? RIGHT : e.code === 'Slash' ? HAZARD : 0;
    if (side && this.signalling !== null) {
      if (!e.repeat) this.indicate(side);
      return e.preventDefault();
    }
    sound.unlock();
    audio.unlock();
    if (this.press(e.code, e.repeat)) e.preventDefault();
  };
  private onKeyUp = (e: KeyboardEvent): void => this.letGo(e.code);

  /** A key goes down (`repeat`: it has been down for a while). True: it was meant for the game alone. */
  press(code: string, repeat = false): boolean {
    if (!repeat && this.onGameKey(code, true)) {
      this.gameKeys.add(code);
      return true;
    }
    if (!repeat && roadRig(this.vehicle?.holder)?.key(code, this.vSpeed)) return true;
    if (this.occupation?.key) {
      // (held on: still the key of what the character does – a swing is pushed for as long as W is down)
      if (repeat && !code.startsWith('Arrow')) {
        if (this.occupationKeys.has(code)) return true;
      } else if (this.occupation.key(code, true)) {
        this.occupationKeys.add(code);
        return true;
      }
    }
    if (code === 'Escape' && this.occupation) {
      this.release();
      return false;
    }
    const ai = ACTION_KEYS.indexOf(code);
    if (ai >= 0 || code === 'Enter') {
      if (repeat) return false;
      // while driving, E gets off; otherwise the action buttons decide
      if (this.vehicle || !this.onChoose) this.interact();
      else this.onChoose(ai >= 0 ? ai : 0);
      return false;
    }
    if (code === 'KeyV') {
      if (!repeat) this.onToggleFirstPerson();
      return false;
    }
    if (this.vehicle && this.flight?.active) {
      // flying: 0–5 power, R level; Z / X yaw, Space brakes and the arrows are held keys
      if (this.flight.key(code, repeat)) return true;
      if (code === 'KeyX' || code === 'KeyZ' || code === 'Space' || code.startsWith('Arrow')) {
        this.keys.add(code);
        return true;
      }
    }
    if (code === 'Space') {
      // cars, lorries, quads, most motorbikes: the handbrake (held); bikes and boards hop
      if (this.vehicle && this.motor?.handbrake) this.keys.add('Space');
      else if (!repeat) this.jump();
      return true;
    }
    if (code === 'KeyX' && this.vehicle) {
      if (!repeat) this.onRepair?.();
      return false;
    }
    if (code === 'KeyH' && this.vehicle) {
      if (!repeat) this.honk();
      return false;
    }
    if (code === 'KeyQ' && this.hasSpecial) {
      if (!repeat) this.toggleSpecial();
      return false;
    }
    if (code === 'KeyB' && this.onVehicleMenu && !this.occupation) {
      if (!repeat) this.onVehicleMenu();
      return false;
    }
    if (code === 'KeyR' && this.vehicle) {
      if (!repeat) this.unstick();
      return false;
    }
    if (!repeat && !this.vehicle && this.onShortcut(code)) return true;
    this.keys.add(code);
    return code.startsWith('Arrow');
  }

  letGo(code: string): void {
    this.occupationKeys.delete(code);
    this.gameKeys.delete(code);
    if (this.onGameKey(code, false)) {
      this.keys.delete(code);
      return;
    }
    if (this.occupation?.key) this.occupation.key(code, false);
    this.keys.delete(code);
  }
  /** keys that went down for the occupation (instrument, swing) and are still held */
  private readonly occupationKeys = new Set<string>();
  /** … and for a running mini-game */
  private readonly gameKeys = new Set<string>();
  private onBlur = (): void => {
    // (a swing, a game: whatever holds a key has to hear that it is up)
    for (const code of new Set([...this.occupationKeys, ...this.gameKeys, ...this.keys])) this.letGo(code);
    this.keys.clear();
  };
  private onPointerDown = (e: PointerEvent): void => {
    sound.unlock();
    audio.unlock();
    this.dragging = true;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.dom.setPointerCapture(e.pointerId);
  };
  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.yaw -= dx * 0.005;
    this.pitch = Math.max(-0.5, Math.min(1.2, this.pitch + dy * 0.004));
  };
  private onPointerUp = (): void => {
    this.dragging = false;
  };
  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.distance = Math.max(1.2, Math.min(18, this.distance * Math.exp(e.deltaY * 0.001)));
  };

  // ---- collisions & floors -------------------------------------------------------------------

  private resolveCollisions(pos: Vec2, radius: number, ignoreBox?: string): void {
    collideCircle(this.world, pos, radius, this.vehicle ? 0 : this.y, ignoreBox, this.skipIds());
  }

  /** boxes the walker passes: surfaces replace them, or the physics lets the walker shove them */
  private skipIds(): ReadonlySet<string> | undefined {
    const owners = this.world.surfaceOwners;
    const push = this.physics?.pushable;
    if (!push?.size) return owners;
    const key = this.skipKey;
    if (key[0] !== this._world || key[1] !== owners?.size || key[2] !== push.size || key[3] !== push) {
      this.skipKey = [this._world, owners?.size, push.size, push];
      this.skip.clear();
      for (const id of push) this.skip.add(id);
      if (owners) for (const id of owners) this.skip.add(id);
    }
    return this.skip;
  }

  /** Surfaces too high to step onto are solid: undo (or slide along) a walker move into one. */
  private blockBySurfaces(prev: Vec2, mx: number, my: number): void {
    const list = this.world.surfaces;
    if (!list?.length) return;
    const feet = this.y + this.jumpLift;
    const step = this.jumpLift > 0 ? AIR_MANTLE : STEP_UP;
    const blocked = (p: Vec2, ax: number, ay: number) =>
      !!(surfaceBlocks(list, p.x, p.y, feet, step) || surfaceBlocks(list, p.x + ax * RADIUS, p.y + ay * RADIUS, feet, step));
    if (!blocked(this.pos, mx, my)) return;
    // already stuck inside something (spawned there): let them walk out
    if (surfaceBlocks(list, prev.x, prev.y, feet, step)) return;
    const tryX = { x: this.pos.x, y: prev.y };
    if (Math.abs(tryX.x - prev.x) > 1e-5 && !blocked(tryX, Math.sign(mx), 0)) {
      this.pos = tryX;
      return;
    }
    const tryY = { x: prev.x, y: this.pos.y };
    if (Math.abs(tryY.y - prev.y) > 1e-5 && !blocked(tryY, 0, Math.sign(my))) {
      this.pos = tryY;
      return;
    }
    this.pos = { ...prev };
  }

  /** Height on a staircase at this position, if the walker is on one. */
  private slopeDrop = 0;

  private stairHeight(p: Vec2, y: number): number | null {
    for (const s of this.world.stairs) {
      if (y < s.y0 - 0.35 || y > s.y1 + 0.35) continue;
      const c = Math.cos(-s.rotation);
      const sn = Math.sin(-s.rotation);
      const dx = p.x - s.x;
      const dy = p.y - s.y;
      const f = stairFraction(s.type, s.w, s.d, dx * c - dy * sn, dx * sn + dy * c);
      if (f !== null) return s.y0 + f * (s.y1 - s.y0);
    }
    return null;
  }

  /** Rise of the open country's ground per metre along a (unit) direction (0 on level ground). */
  private terrainSlope(x: number, y: number, dx: number, dy: number): number {
    const t = this.world.terrain;
    if (!t) return 0;
    const e = 0.75;
    return (t.heightAt(x + dx * e, y + dy * e) - t.heightAt(x - dx * e, y - dy * e)) / (2 * e);
  }

  /**
   * The open country stops the walker at deep water (lakes, the deep middle of a stream) and at cliffs
   * too steep to climb; there it slides along instead, like at a wall.
   */
  private blockByTerrain(prev: Vec2): void {
    const t = this.world.terrain;
    if (!t) return;
    const deep = (p: Vec2) => {
      const w = t.waterAt(p.x, p.y);
      if (!w || w.depth <= 0.75) return false;
      // (a pier over it carries you)
      const top = surfaceTop(this.world.surfaces, p.x, p.y, this.y + STEP_UP);
      return !top || top.h < w.level;
    };
    // (someone already in deep water – put there by a game – may always wade out)
    if (deep(prev)) return;
    const bad = (p: Vec2) => {
      if (deep(p)) return true;
      const g0 = t.heightAt(prev.x, prev.y);
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      return d > 1e-4 && (t.heightAt(p.x, p.y) - g0) / d > 1.7;
    };
    if (!bad(this.pos)) return;
    // slide along: keep whichever of the two axis moves is allowed
    const a = { x: this.pos.x, y: prev.y };
    const b = { x: prev.x, y: this.pos.y };
    if (!bad(a)) this.pos = a;
    else if (!bad(b)) this.pos = b;
    else this.pos = { ...prev };
  }

  /** Height of the floor under a position for someone currently at height y. */
  private floorHeight(p: Vec2, y: number): number {
    const stair = this.stairHeight(p, y);
    if (stair !== null) {
      this.floorCtx = null;
      return stair;
    }
    for (const floors of this.world.floors) {
      let best = -1;
      for (let i = 0; i < floors.levels.length; i++) {
        const lv = floors.levels[i];
        if (lv.y > y + 0.4) continue;
        // an upper floor carries you where it has rooms or balconies, or where the level below forms a terrace
        const here = inRooms(p, lv.rooms) || (!!lv.decks && inRooms(p, lv.decks)) || (i > 0 && inRooms(p, floors.levels[i - 1].rooms));
        if (here && (best < 0 || lv.y > floors.levels[best].y)) best = i;
      }
      if (best > 0) {
        this.floorCtx = { floors, level: best };
        return floors.levels[best].y;
      }
      if (best === 0) {
        this.floorCtx = null;
        return floors.levels[0].y;
      }
    }
    this.floorCtx = null;
    return this.world.groundAt(p.x, p.y);
  }

  // ---- frame ---------------------------------------------------------------------------------

  update(dt: number): void {
    dt = Math.min(dt, 0.05);
    this.stepped = false;
    this.balanceDelay = Math.max(0, this.balanceDelay - dt);
    const k = this.keys;
    // camera forward on the ground plane
    const fx = -Math.sin(this.yaw);
    const fy = -Math.cos(this.yaw);

    const moveKey = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((c) => k.has(c));
    // (walking down a hillside lowers the feet a little every tick: that is no fall)
    this.slopeDrop = this.world.terrain ? Math.min(1.5, Math.max(this.speed, Math.hypot(this.velocity.x, this.velocity.y)) * dt * 1.8) : 0;
    if (moveKey && this.occupation && !this.occupation.lockMovement) this.release();
    if (moveKey && this.timed) this.endTimed();
    if (this.timed) {
      this.timed.left -= dt;
      if (this.timed.left <= 0) this.endTimed();
    }
    let occ: OccupationFrame | null = null;
    if (this.occupation) {
      occ = this.occupation.frame(dt);
      if (!occ) this.release();
    }

    if (this.pendingMount && !this.vehicle) {
      // waiting for a car to stop and its driver to get out
      const pm = this.pendingMount;
      pm.left -= dt;
      const v = pm.v;
      const reach = Math.max(v.def.size.w, v.def.size.d) / 2 + 2.5;
      if (moveKey || occ || this.distTo(v.holder.position.x, v.holder.position.z) > reach || pm.left < -6) this.pendingMount = null;
      // (the owner says when it is free: a car first stops, then its driver gets out)
      else if (pm.left <= 0 && (v.handover?.() ?? 0) <= 0) this.mount(v);
    }

    if (occ) {
      this.velocity.x = this.velocity.y = 0;
      this.pos = { x: occ.x, y: occ.y };
      this.y = occ.floor;
      this.facing = occ.facing;
      this.character.setPose(occ.pose, occ.seatHeight ?? 0.45);
      this.speed = 0;
    } else if (this.vehicle) {
      this.updateVehicle(dt);
    } else {
      let fwd = 0;
      let strafe = 0;
      if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) strafe += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) strafe -= 1;
      const wantsMove = fwd !== 0 || strafe !== 0;
      if (wantsMove && this.seat) this.standUp();
      const surface = !this.seat && this.y - this.world.groundAt(this.pos.x, this.pos.y) < 0.3 && (wantsMove || this.speed>.08) ? this.groundKind?.(this.pos.x,this.pos.y) : undefined;
      const sliding=surface==='ice' && !this.airborne;
      // a body in motion takes a step or two to stop
      const gliding = !wantsMove && !this.airborne && Math.hypot(this.velocity.x, this.velocity.y) > 0.25;
      if ((wantsMove || sliding || gliding) && !this.seat) {
        const rx = -fy;
        const ry = fx;
        let mx = fx * fwd + rx * strafe;
        let my = fy * fwd + ry * strafe;
        const l = Math.hypot(mx, my) || 1;
        mx /= l;
        my /= l;
        const target = k.has('ShiftLeft') || k.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
        const brush = this.world.foliage?.sample(this.pos.x, this.y + this.jumpLift, this.pos.y, 0, RADIUS, RADIUS, 1.7) ?? 0;
        // uphill is slower (the hills of the open country)
        const grade = this.floorCtx || this.jumpLift > 0 ? 0 : this.terrainSlope(this.pos.x, this.pos.y, mx, my);
        const climb = grade > 0 ? Math.max(0.42, 1 - grade * 0.55) : 1;
        // shoving something along takes strength (`pushing`: its friction, N)
        const load = 1 - Math.min(0.62, (this.physics?.pushing ?? 0) / 420);
        const goal = target * (surface==='sand'?.71:surface==='grass'?.93:1) * climb * load * (1 - 0.56 * brush);
        // Reversing at speed on ice, as opposed to simply coasting.
        const braking = sliding && wantsMove ? -(mx * this.velocity.x + my * this.velocity.y) : 0;
        const prev = { ...this.pos };
        const upstairs = this.floorCtx;
        if(sliding){
          const response=1-Math.exp(-dt*(wantsMove?2.2:1.35));
          const vx=this.velocity.x+(mx*target-this.velocity.x)*response;
          const vy=this.velocity.y+(my*target-this.velocity.y)*response;
          this.pos.x+=vx*dt;this.pos.y+=vy*dt;
          this.speed=Math.hypot(vx,vy);
          if(!wantsMove){mx=vx;my=vy}
        }else{
          // legs push off and brake with so much force and no more: no instant top speed, turn or stop
          const wx = wantsMove ? mx * goal : 0;
          const wy = wantsMove ? my * goal : 0;
          const dx = wx - this.velocity.x;
          const dy = wy - this.velocity.y;
          const change = Math.hypot(dx, dy);
          const k = change > 1e-6 ? Math.min(1, ((wantsMove ? LEGS : BRAKES) * dt) / change) : 1;
          const vx = this.velocity.x + dx * k;
          const vy = this.velocity.y + dy * k;
          this.speed = Math.hypot(vx, vy);
          this.pos.x += vx * dt;
          this.pos.y += vy * dt;
          if (gliding && this.speed > 1e-3) {
            mx = vx / this.speed;
            my = vy / this.speed;
          }
        }
        this.resolveCollisions(this.pos, RADIUS);
        this.blockBySurfaces(prev, mx, my);
        if (!upstairs) this.blockByTerrain(prev);
        // never step off the edge of an upper floor
        if (upstairs && this.stairHeight(this.pos, this.y) === null) {
          const lv = upstairs.floors.levels;
          const ok = inRooms(this.pos, lv[upstairs.level].rooms) || inRooms(this.pos, lv[upstairs.level].decks ?? []) || inRooms(this.pos, lv[upstairs.level - 1].rooms);
          if (!ok) this.pos = prev;
        }
        const moved = Math.hypot(this.pos.x - prev.x, this.pos.y - prev.y);
        this.velocity.x = (this.pos.x - prev.x) / Math.max(dt, 1e-3);
        this.velocity.y = (this.pos.y - prev.y) / Math.max(dt, 1e-3);
        if (this.jumpLift <= 0) {
          const running = target === RUN_SPEED;
          this.stepDistance += moved;
          if (this.stepDistance > (running ? 1.05 : 0.72)) {
            this.stepDistance = 0;
            audio.footstep(this.world.surfaceAt?.(this.pos.x, this.pos.y, this.y) ?? 'tile', running ? 0.9 : 0.5);
          }
        }
        this.travelled += moved;
        if (braking > 1.65) this.recoverBalance(braking > 2.8);
        if (this.travelled > 5) {
          report('walked', this.travelled);
          this.travelled = 0;
        }
        const want = Math.atan2(mx, my);
        let diff = want - this.facing;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.facing += diff * Math.min(1, dt * 12);
      } else {
        this.speed += (0 - this.speed) * Math.min(1, dt * 10);
        this.velocity.x = this.velocity.y = 0;
      }
      if (!this.seat) {
        let targetY = this.floorHeight(this.pos, this.y);
        this.surfaceUnder = null;
        const surfs = this.world.surfaces;
        if (surfs?.length) {
          // standable surfaces: step up onto low ones, land on / grab the edge of others, fall off edges
          const feet = this.y + this.jumpLift;
          const top = surfaceTop(surfs, this.pos.x, this.pos.y, this.jumpLift > 0 ? feet + AIR_MANTLE : this.y + STEP_UP);
          if (top && top.h >= targetY - 0.01) {
            targetY = top.h;
            this.surfaceUnder = top.s;
          }
          if (this.jumpLift > 0) {
            // in the air the feet keep their height; only the floor under them changes
            if (Math.abs(targetY - this.y) > 1e-4) {
              this.jumpLift = feet - targetY;
              this.y = targetY;
              if (this.jumpLift <= 0) {
                // landed on (or grabbed the edge of) something: climb the last bit
                this.y = feet;
                this.landWalker();
              }
            }
          } else if (targetY < this.y - DROP - this.slopeDrop) {
            // stepped off an edge: fall
            this.jumpLift = this.y - targetY;
            this.y = targetY;
            this.vy = 0;
            this.airT = 0;
            this.emitAir({ phase: 'takeoff', vehicle: false, airTime: 0, spin: 0, align: 1, impact: 0, speed: this.speed, surface: null, y: this.y + this.jumpLift });
          }
        }
        if (this.jumpLift <= 0) {
          this.y += (targetY - this.y) * Math.min(1, dt * 18);
          if (Math.abs(targetY - this.y) < 0.002) this.y = targetY;
        }
        // arrived on another storey?
        if (this.floorCtx || this.y - this.world.groundAt(this.pos.x, this.pos.y) < 0.3) {
          // (out of doors is "the ground floor", however high the hill)
          const levelY = this.floorCtx ? this.floorCtx.floors.levels[this.floorCtx.level].y : 0;
          if (Math.abs(levelY - this.lastLevelY) > 1.5) {
            this.lastLevelY = levelY;
            report('climbed-stairs');
          }
        }
      }
      // jumping
      if (this.jumpLift > 0) {
        this.airT += dt;
        this.vy -= GRAVITY * dt;
        this.jumpLift += this.vy * dt;
        if (this.jumpLift <= 0) this.landWalker();
      }
    }
    // the rest of the world moves on (props tumbling, the walker shoving light things)
    this.stepPhysics(dt);

    // character
    const ch = this.character;
    ch.root.position.set(this.pos.x, this.y, this.pos.y);
    ch.root.rotation.y = this.facing;
    ch.root.rotation.x = occ?.tilt ?? 0;
    // the rider leans with a bike
    ch.root.rotation.z = this.vehicle ? this.vehicle.holder.rotation.z : 0;
    // (in an aircraft the pilot pitches and banks with it)
    if (this.vehicle && this.flight?.active) this.flight.placeRider(ch.root);
    else if (this.vehicle && this.pState.chassis) ch.root.quaternion.copy(this.vehicle.holder.quaternion);
    ch.lift = occ ? (occ.lift ?? 0) : this.jumpLift;
    const animSpeed = occ ? (occ.speed ?? 0) : this.jumpLift > 0 ? 0 : this.vehicle && this.vehicle.def.vehicle!.rider.pose === 'stand' ? 0 : this.speed;
    ch.update(dt, animSpeed, occ?.action ? { action: occ.action } : undefined);
    this.animateCabin(dt);
    ch.root.visible = !this.firstPerson;

    // doors
    for (const d of this.world.doors) {
      const near = d.held || (Math.abs(d.y - this.y) < 1.5 && this.distTo(d.center.x, d.center.y) < (this.vehicle ? 3 : 1.5));
      const next = d.open + ((near ? 1 : 0) - d.open) * Math.min(1, dt * 5);
      if (Math.abs(next - d.open) > 1e-4) {
        const vol = Math.max(0, 1 - this.distTo(d.center.x, d.center.y) / 9);
        if (d.open < 0.04 && next >= 0.04 && vol > 0) audio.play(d.sliding ? 'door-slide' : 'door-open', { volume: vol });
        if (d.open > 0.06 && next <= 0.06 && vol > 0) audio.play(d.sliding ? 'door-slide' : 'door-close', { volume: vol * 0.8 });
        d.open = next;
        for (const a of d.anims) {
          if (a.kind === 'swing') a.leaf.rotation.y = a.angle * d.open;
          else a.leaf.position.x = a.leaf.userData.baseX + a.dx * d.open;
        }
      }
    }

    // ambience follows where we are
    this.ambienceTimer -= dt;
    if (this.ambienceTimer <= 0) {
      this.ambienceTimer = 0.4;
      const indoors = this.isIndoors();
      audio.setAmbience({ outdoor: indoors ? 0.12 : 1, night: this.night, wind: this.raining ? 0.62 : 0.3, rain: this.raining ? 0.85 : 0 });
      if (!indoors && this.night > 0.6 && this.speed > 0.5) {
        this.nightTimer += 0.4;
        if (this.nightTimer >= 5) {
          report('night-walk', this.nightTimer);
          this.nightTimer = 0;
        }
      }
    }

    // camera
    const seat = this.seat;
    let headY = this.y + ch.eyeHeight + this.jumpLift;
    if (occ) {
      const l = this.y + (occ.lift ?? 0);
      headY = occ.pose === 'lie' ? l + (occ.seatHeight ?? 0.5) + 0.35 : occ.pose === 'stand' ? l + ch.eyeHeight : l + (occ.seatHeight ?? 0.45) + ch.eyeHeight * 0.52;
    } else if (seat) headY = seat.kind === 'lie' ? seat.height + 0.35 : seat.height + ch.eyeHeight * 0.52;
    else if (this.vehicle && this.vehicle.def.vehicle!.rider.pose !== 'stand') headY = this.y + this.vehicle.def.vehicle!.rider.y + ch.eyeHeight * 0.5;
    const head = new THREE.Vector3(this.pos.x, headY, this.pos.y);
    if (this.firstPerson && this.vehicle && this.pState.chassis) {
      const r = this.vehicle.def.vehicle!.rider;
      head.set(r.x, r.y + ch.eyeHeight * 0.5, r.z).applyQuaternion(this.vehicle.holder.quaternion).add(this.vehicle.holder.position);
    }
    // at speed the camera falls back a little and the view widens (from ~30 km/h, full at ~170)
    const fast = this.vehicle && !this.firstPerson ? Math.min(1, Math.max(0, (Math.abs(this.vSpeed) - 8) / 40)) : 0;
    this.speedCam += (fast - this.speedCam) * Math.min(1, dt * 1.5);
    const cabin = this.firstPerson && this.vehicle ? roadRig(this.vehicle.holder) : undefined;
    const boost = cabin ? 68 - (this.camera.fov - this.fovBoost) : Math.round(this.speedCam * 12 * 10) / 10;
    if (boost !== this.fovBoost) {
      this.camera.fov += boost - this.fovBoost;
      this.fovBoost = boost;
      this.camera.updateProjectionMatrix();
    }
    const fixedCam = occ && !this.firstPerson ? (this.occupation?.camera?.() ?? null) : null;
    if (this.vehicle && this.flight?.active) {
      // the chase camera of the aircraft (the mouse still orbits it)
      const view = { yaw: this.yaw, pitch: this.pitch, distance: this.distance, dragging: this.dragging, firstPerson: this.firstPerson };
      this.flight.camera(this.camera, dt, view);
      this.yaw = view.yaw;
      this.pitch = view.pitch;
    } else if (fixedCam) {
      this.camera.position.copy(fixedCam.eye);
      this.camera.lookAt(fixedCam.target);
      this.camDist = Math.min(this.camDist, fixedCam.eye.distanceTo(fixedCam.target));
    } else if (cabin && this.vehicle) {
      driverCamera(this.camera, this.vehicle.holder, cabin, this.yaw - this.vehicle.holder.rotation.y, this.pitch - 0.155);
    } else if (this.firstPerson) {
      const look = new THREE.Vector3(fx * Math.cos(this.pitch), -Math.sin(this.pitch), fy * Math.cos(this.pitch));
      if (this.vehicle && this.pState.chassis) {
        look.applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.vehicle.holder.rotation.y).applyQuaternion(this.vehicle.holder.quaternion);
        this.camera.up.set(0, 1, 0).applyQuaternion(this.vehicle.holder.quaternion);
      }
      this.camera.position.copy(head).addScaledVector(new THREE.Vector3(fx, 0, fy), 0.05);
      this.camera.lookAt(head.clone().add(look));
      this.camera.up.set(0, 1, 0);
    } else {
      const pivot = head.clone().add(new THREE.Vector3(0, 0.12, 0));
      // getting in / out of a vehicle: glide from the old pivot instead of jumping
      if (this.camBlend) {
        this.camBlend = false;
        this.camLag.add(this.lastPivot).sub(pivot);
        if (this.camLag.lengthSq() > 64) this.camLag.set(0, 0, 0);
      }
      this.lastPivot.copy(pivot);
      if (this.camLag.lengthSq() > 1e-6) {
        pivot.add(this.camLag);
        this.camLag.multiplyScalar(Math.exp(-dt * 5));
      } else this.camLag.set(0, 0, 0);
      const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
      let dist = this.distance * (1 + this.speedCam * 0.35);
      this.raycaster.set(pivot, dir);
      this.raycaster.far = dist + 0.3;
      const hits = this.raycaster.intersectObjects(this.occluderCull.near(this.world.occluders, pivot, dir, dist + 0.3, performance.now()), true);
      const blocked = hits.length > 0 && hits[0].distance - 0.25 < dist;
      if (blocked) dist = Math.max(0.35, hits[0].distance - 0.25);
      // a wall in the way: snap in at once (never see through it); otherwise glide in and out
      this.camDist = blocked && dist < this.camDist ? dist : this.camDist + (dist - this.camDist) * Math.min(1, dt * (dist < this.camDist ? 5 : 3));
      this.camera.position.copy(pivot).addScaledVector(dir, this.camDist);
      // never under the hillside behind
      if (this.world.terrain) {
        const cp = this.camera.position;
        const low = this.world.groundAt(cp.x, cp.z) + 0.45;
        if (cp.y < low) cp.y = low;
      }
      this.camera.lookAt(pivot);
      // squeezed against a wall: hide the body instead of filling the screen with the back of a head
      if (this.camDist < 0.95) ch.root.visible = false;
    }
    if (this.shake > 0.002) {
      // a crash: a short, decaying wobble
      const t = performance.now() * 0.001;
      const a = this.shake * this.shake;
      this.camera.position.x += (Math.sin(t * 61) + Math.sin(t * 23.7)) * 0.05 * a;
      this.camera.position.y += (Math.sin(t * 53.3) + Math.sin(t * 31.1)) * 0.04 * a;
      this.camera.position.z += (Math.sin(t * 47.9) + Math.sin(t * 19.3)) * 0.05 * a;
      this.camera.rotateZ(Math.sin(t * 41) * 0.025 * a);
      this.shake *= Math.exp(-dt * 4.5);
    } else this.shake = 0;

    // hints
    let hint = '';
    if (this.occupation) hint = this.occupation.hint ?? `${this.occupation.label} · ${this.occupation.lockMovement ? 'Esc' : 'E / Esc'} לסיום`;
    else if (this.pendingMount && !this.vehicle) hint = 'רגע… הנהג/ת יוצא/ת מהרכב';
    else if (this.onChoose && !this.vehicle) hint = '';
    // (short: it must fit one line between the action buttons and the emotes)
    else if (this.vehicle && this.flight?.active) hint = this.flight.hint();
    else if (this.vehicle) {
      const hand = this.motor?.handbrake ? (this.motor.p.twoWheels ? ' · רווח בלם אחורי' : ' · רווח בלם יד') : '';
      // (the repair is offered as an action button: "🔧 תיקון", also X)
      const extra = roadRig(this.vehicle.holder)?.hint;
      hint = `W/S גז ובלם · A/D היגוי${hand}${this.signalling === null ? '' : ' · ת/ץ איתות'} · H צופר${this.hasSpecial ? (this.vehicle.def.vehicle!.special === 'ice-cream' ? ' · Q מנגינה' : ' · Q סירנה') : ''}${extra ? ' · ' + extra : ''} · R ייצוב · E לרדת`;
    }
    else if (this.seat) hint = 'לחצו E כדי לקום';
    else {
      const v = this.nearestVehicle();
      const near = this.nearestSeat();
      if (v) hint = `לחצו E כדי ${v.prompt ?? v.def.vehicle!.prompt}`;
      else if (near) hint = near.kind === 'lie' ? `לחצו E כדי לשכב (${near.name})` : `לחצו E כדי לשבת (${near.name})`;
    }
    if (hint !== this.lastHint) {
      this.lastHint = hint;
      this.onHint(hint);
    }
  }
}
