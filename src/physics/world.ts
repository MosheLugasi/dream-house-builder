import { VehicleSoftBody, type ShellImpact } from './softBody';
import { MATERIALS } from './materials';
import { releaseMotion } from './propResponse';
import { brushScale } from './foliage';
import { Chassis, rampCells } from './chassis';
import { stepWorld } from './stepWorld';
import { VehicleSim } from './vehicleSim';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { FurnitureDef } from '../catalog/types';
import type { WalkBox, WalkWorld } from '../render3d/WalkController';
import { surfaceTop } from '../render3d/walkSurfaces';
import { pointInPolygon } from '../model/geom';
import { CHUNK_N, TERRAIN_CHUNK, type TerrainField } from '../model/terrain/field';
import { applyDrive, applySkid, crashBounce, SKID, forwardSpeed, yawOfQuat, type DriveIntent, type PlanarVelocity, type TyreModel } from './drive';
import { overlapDepth, projectBox, wallBox, type PlanBox } from './footprint';
import { fordDrag, lift, WATER_DENSITY, waterDrag } from './water';
import { bodyGroups, FLOOR_BOUNCE, FLOOR_FRICTION, GROUP, groups, physicsProfile, WET_FLOOR, type PhysicsProfile, type PhysMaterial } from './profile';
import type { ImpactEvent, ImpactKind, VehicleState, WalkerBody, WalkItem, WalkPhysics } from './types';

/**
 * The walk-mode rigid-body world (Rapier). Built from the walk world: walls, floors, sidewalks and the
 * solid boxes of static things become fixed colliders; small things, street furniture and vehicles
 * become bodies whose 3D holders are moved while they are simulated and put back afterwards (play
 * state – the project is never written). Driven four-wheel vehicles use sprung rigid bodies.
 * Parked and traffic vehicles stay planar. Anchored things stand fixed until a hit is hard
 * enough to break them loose.
 *
 * Per frame (`step`, called by the walk controller between the driver's intent and its read-back):
 * sync the fixed boxes of the walk world and the holders moved from outside → sub-steps of ≤ 1/60 s
 * (tyres → solver → contact forces → anchored things breaking loose → vehicle hits) → write the
 * holders of moving bodies and the walk-world boxes back → impact events.
 */

/** longest physics sub-step (s) and how many sub-steps one frame may take */
const STEP = 1 / 60;
const MAX_SUBSTEPS = 4;
/** steps between full passes over the fixed boxes (in between only their poses are followed: syncBoxes) */
const FULL_BOX_SYNC = 60;
/** a velocity change (m/s) of a vehicle body in one sub-step beyond what its tyres did = a hit */
const HIT_DV = 0.9;
/** displaced props far away from the player for this long (s) go back to their places */
const AWAY_RESET = 25;
const AWAY_DIST = 45;

type Role = 'prop' | 'vehicle' | 'traffic';

interface Rec {
  chassis?: Chassis;
  shell?: VehicleSoftBody;
  shellHit?: ShellImpact;
  refitted?: boolean;
  preY?: number;
  /** sprung cars: pitch / roll rates (world x, z) before the solver */
  preRx?: number;
  preRz?: number;
  /** restitution last set on the collider (`crashBounce`) */
  bounce?: number;
  id: string;
  role: Role;
  def: FurnitureDef;
  profile: PhysicsProfile;
  /** collider half extents and centre (body frame) */
  he: { x: number; y: number; z: number };
  c: { x: number; y: number; z: number };
  body: RigidBody;
  collider: Collider;
  holder: THREE.Object3D | null;
  /** world → holder parent (null = the parent is the world) */
  parentInv: THREE.Matrix4 | null;
  /** the walk world's box of the item, kept in step with the body */
  box: WalkBox | null;
  /** holder's local pose at rest */
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  /** world pose at rest */
  worldPos: THREE.Vector3;
  worldQuat: THREE.Quaternion;
  /** anchored and still standing (a fixed body) */
  standing: boolean;
  broken: boolean;
  displaced: boolean;
  /** holder local x / z last written by the physics (detects moves made by somebody else) */
  wx: number;
  wz: number;
  intent: DriveIntent | null;
  /** the player's motor vehicle: a full tyre model instead of `intent` */
  sim: TyreModel | null;
  air: PlanarVelocity | null;
  /** planar bodies: height of the body origin */
  y: number;
  /** velocity after the tyres, before the solver (hits) */
  pre: PlanarVelocity;
  enabled: boolean;
  away: number;
  /** strongest hit of this frame */
  hit: ImpactEvent | null;
  /** anchored: contact impulse taken this frame, and from whom */
  load: number;
  loadFrom: Rec | null;
  loadX: number;
  loadY: number;
  loadZ: number;
  driven: boolean;
  /** made for a placed item of the walk world (else: a mini-game vehicle or the traffic) */
  fromItem: boolean;
}

let poleCache = new Map<string, { x: number; z: number; hw: number; hd: number } | null>();

/** Where the pole of a tall thin item stands: the extent of its geometry near the ground (holder-local). */
function measurePole(holder: THREE.Object3D, key: string): { x: number; z: number; hw: number; hd: number } | null {
  if (poleCache.has(key)) return poleCache.get(key)!;
  if (poleCache.size > 200) poleCache = new Map();
  holder.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  holder.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    const n = Math.min(pos.count, 20000);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      if (v.y > 0.08 && v.y < 0.7) box.expandByPoint(v);
    }
  });
  const out = box.isEmpty() ? null : { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, hw: (box.max.x - box.min.x) / 2, hd: (box.max.z - box.min.z) / 2 };
  poleCache.set(key, out);
  return out;
}

let ready: Promise<void> | null = null;

/** Load Rapier's WebAssembly (once). */
export function startRapier(): Promise<void> {
  return (ready ??= RAPIER.init().catch((err) => {
    ready = null;
    throw err;
  }));
}

export async function createPhysics(): Promise<PhysicsWorld> {
  await startRapier();
  return new PhysicsWorld();
}

export class PhysicsWorld implements WalkPhysics {
  private world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  private queue = new RAPIER.EventQueue(true);
  private recs = new Map<string, Rec>();
  /** the anchored things that took a load this update (what `breakLoose` looks at, not every record) */
  private loaded = new Set<Rec>();
  private byCollider = new Map<number, Rec>();
  private byBody = new Map<number, Rec>();
  private planar: Rec[] = [];
  private staticColliders: Collider[] = [];
  private boxColliders = new Map<WalkBox, BoxEntry>();
  /** fixed boxes of the previous walk world, reused by content when the world is rebuilt */
  private boxPool = new Map<string, BoxEntry>();
  private staticKey = '';
  private terrain: TerrainField | null = null;
  /** heightfields by chunk key (null: a level chunk, nothing needed) */
  private terrainCols = new Map<number, Collider | null>();
  /** chunks under placed items: kept while the world lasts */
  private terrainPinned = new Set<number>();
  /** the chunk the walker was last streamed round */
  private terrainAt = NaN;
  private stamp = 0;
  /** ids whose walk-world boxes are simulated bodies (not fixed colliders) */
  private owned = new Set<string>();
  /** bumped whenever a body is added or removed (which boxes are fixed colliders depends on it) */
  private recsVersion = 0;
  /** the walk world's boxes at the last full pass of syncBoxes, and their colliders (undefined: not fixed) */
  private synced = { list: null as WalkBox[] | null, n: 0, version: -1, skip: null as Set<string> | null, skipN: 0, age: 0 };
  private syncedBoxes: WalkBox[] = [];
  private syncedEntries: (BoxEntry | undefined)[] = [];
  private walkWorld: WalkWorld | null = null;
  private walker: RigidBody;
  private walkerCol: Collider;
  private groundCol: Collider;
  /** pavements and squares (as wet as the street) */
  private raisedCols: Collider[] = [];
  /** the streets are wet, 0..1 (set by the walk controller) */
  wetness = 0;
  private wetSet = 0;
  /** knocked-about things that are in a lake or a stream now */
  private afloat = new Map<Rec, { level: number; density: number }>();
  private walkerPrev = new THREE.Vector3();
  private walkerNow = new THREE.Vector3();
  private walkerOn = false;
  private drivenId: string | null = null;
  private awayTimer = 0;
  /**
   * Bodies just created / put back. They go to sleep once resting (a body created asleep would fall
   * through its floor when woken: it has no contacts yet). One that only settled a few centimetres
   * (placed a little above the ground) takes the settled pose as its home.
   */
  private settle: Rec[] = [];
  private settleFrames = 0;
  private colliderOwner = new Map<number, string>();
  /** pairs that overlapped where they were placed: they never collide (a chair tucked under a table) */
  private ignore = new Map<number, Set<number>>();
  readonly pushable = new Set<string>();
  pushing = 0;
  readonly impacts = new Set<(e: ImpactEvent) => void>();
  /** the time of the simulation (s) */
  time = 0;
  // scratch
  private v3 = new THREE.Vector3();
  private q3 = new THREE.Quaternion();
  private m4 = new THREE.Matrix4();
  private one = new THREE.Vector3(1, 1, 1);
  private tv = { x: 0, y: 0, z: 0 };
  private tq = { x: 0, y: 0, z: 0, w: 1 };
  private vel: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
  private plan: PlanBox = { x: 0, y: 0, hw: 0, hd: 0, rotation: 0, y0: 0, y1: 0 };
  private sp = { x: 0, y: 0, z: 0 };
  private sq = { x: 0, y: 0, z: 0, w: 1 };
  private sv = { x: 0, y: 0, z: 0 };
  private sw = { x: 0, y: 0, z: 0 };
  private bp = { x: 0, y: 0, z: 0 };
  private bq = { x: 0, y: 0, z: 0, w: 1 };
  private zero = { x: 0, y: 0, z: 0 };
  private hooks = {
    filterContactPair: (c1: number, c2: number): RAPIER.SolverFlags | null =>
      this.ignore.get(c1)?.has(c2) || this.ignore.get(c2)?.has(c1) ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE,
    filterIntersectionPair: (): boolean => true,
  };

  constructor() {
    const ground = RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(FLOOR_FRICTION).setRestitution(FLOOR_BOUNCE);
    ground.setCollisionGroups(groups(GROUP.GROUND, GROUP.LIGHT | GROUP.HEAVY | GROUP.VEHICLE));
    this.groundCol = this.world.createCollider(ground);
    const wb = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, 0);
    this.walker = this.world.createRigidBody(wb);
    const cap = RAPIER.ColliderDesc.capsule(0.45, 0.22).setTranslation(0, 0.72, 0).setFriction(0.3)
      // (a person's hand or hip gives: things are pushed along, they do not bounce off)
      .setRestitution(0).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    cap.setCollisionGroups(groups(GROUP.WALKER, GROUP.LIGHT));
    this.walkerCol = this.world.createCollider(cap, this.walker);
  }

  // ---- building ------------------------------------------------------------------------------

  /** Rebuild the fixed colliders for a walk world and reconcile the bodies (moved props stay moved). */
  setWorld(w: WalkWorld): void {
    this.walkWorld = w;
    // the walk world is rebuilt often (vehicles parked, buildings furnished as you come near): keep
    // what did not change – the walls / floors / sidewalks, and the fixed boxes (matched by content)
    this.boxPool.clear();
    for (const [b, e] of this.boxColliders) this.boxPool.set(boxKey(b), e);
    this.boxColliders.clear();
    this.synced.list = null;
    const key = staticKey(w);
    if (key !== this.staticKey) this.buildStatic(w, key);
    // the hills under the placed items out in the open country (before their bodies are made: they
    // settle onto it)
    this.setTerrain(w);

    // bodies: reconcile with the items of the new world
    const boxesById = new Map<string, WalkBox[]>();
    for (const b of w.boxes) {
      if (b.id === undefined) continue;
      const list = boxesById.get(b.id);
      if (list) list.push(b);
      else boxesById.set(b.id, [b]);
    }
    const keep = new Set<string>();
    const fresh: Rec[] = [];
    for (const item of w.items ?? []) {
      if (!item.holder || keep.has(item.id)) continue; // (one body per id)
      const old = this.recs.get(item.id);
      if (old && old.holder === item.holder && old.def === item.def) {
        keep.add(item.id);
        this.attachBox(old, boxesById.get(item.id));
        continue;
      }
      if (old) this.remove(old, true);
      const rec = this.createFromItem(item, w);
      if (rec) {
        keep.add(item.id);
        if (!item.holder.userData.streetPose) fresh.push(rec);
        this.attachBox(rec, boxesById.get(item.id));
      }
    }
    for (const v of w.vehicles) {
      if (this.recs.has(v.id)) keep.add(v.id);
    }
    for (const rec of [...this.recs.values()]) {
      // mini-game vehicles are added to each new walk world later by their game: they stay
      if (!rec.fromItem || keep.has(rec.id)) continue;
      this.remove(rec, true);
    }
    this.syncBoxes();
    for (const e of this.boxPool.values()) {
      this.colliderOwner.delete(e.col.handle);
      this.world.removeCollider(e.col, false);
    }
    this.boxPool.clear();
    if (fresh.length) this.findOverlaps(w, fresh);
  }

  // ---- terrain ------------------------------------------------------------------------------

  /**
   * The open country's ground as heightfields, one per 64 m chunk: under every placed item out there,
   * and round the walker (or the vehicle it drives) as it goes (`streamTerrain`). Level chunks need
   * none: the ground plane is there.
   */
  private setTerrain(w: WalkWorld): void {
    const t = w.terrain ?? null;
    if (t !== this.terrain) {
      for (const c of this.terrainCols.values()) if (c) this.world.removeCollider(c, false);
      this.terrainCols.clear();
      this.terrain = t;
      this.terrainAt = NaN;
    }
    this.terrainPinned.clear();
    if (!t) return;
    const C = TERRAIN_CHUNK;
    for (const it of w.items ?? []) {
      if (!it.holder) continue;
      it.holder.getWorldPosition(this.v3);
      const ci = Math.floor(this.v3.x / C);
      const cj = Math.floor(this.v3.z / C);
      const key = ci * 65536 + cj;
      if (this.terrainPinned.has(key)) continue;
      this.terrainPinned.add(key);
      this.terrainChunk(ci, cj);
    }
  }

  private terrainChunk(ci: number, cj: number): void {
    const key = ci * 65536 + cj;
    if (this.terrainCols.has(key)) return;
    const t = this.terrain!;
    if (t.isPlain(ci, cj)) {
      this.terrainCols.set(key, null);
      return;
    }
    const ch = t.chunk(ci, cj);
    if (ch.flat) {
      this.terrainCols.set(key, null);
      return;
    }
    // Rapier's heightfield: rows along z, columns along x, stored column by column
    const V = CHUNK_N + 1;
    const hf = new Float32Array(V * V);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) hf[i * V + j] = ch.h[j * V + i];
    const C = TERRAIN_CHUNK;
    const desc = RAPIER.ColliderDesc.heightfield(CHUNK_N, CHUNK_N, hf, { x: C, y: 1, z: C })
      .setTranslation(ch.x0 + C / 2, 0, ch.y0 + C / 2)
      .setFriction(0.8);
    desc.setCollisionGroups(groups(GROUP.GROUND, GROUP.LIGHT | GROUP.HEAVY | GROUP.VEHICLE));
    this.terrainCols.set(key, this.world.createCollider(desc));
  }

  /** Keep the heightfields of the 3 × 3 chunks round a point, let go of those well behind. */
  private streamTerrain(x: number, z: number): void {
    const C = TERRAIN_CHUNK;
    const ci = Math.floor(x / C);
    const cj = Math.floor(z / C);
    const key = ci * 65536 + cj;
    if (key === this.terrainAt) return;
    this.terrainAt = key;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) this.terrainChunk(ci + di, cj + dj);
    for (const [k, c] of this.terrainCols) {
      if (this.terrainPinned.has(k)) continue;
      const kj = ((k % 65536) + 65536 + 32768) % 65536 - 32768;
      const ki = Math.round((k - kj) / 65536);
      if (Math.max(Math.abs(ki - ci), Math.abs(kj - cj)) <= 2) continue;
      if (c) this.world.removeCollider(c, false);
      this.terrainCols.delete(k);
    }
  }

  private buildStatic(w: WalkWorld, key: string): void {
    this.staticKey = key;
    for (const c of this.staticColliders) {
      this.colliderOwner.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    this.staticColliders = [];
    this.raisedCols = [];
    this.wetSet = 0;
    const addFixed = (desc: RAPIER.ColliderDesc, member: number, filter: number, owner?: string): Collider => {
      desc.setCollisionGroups(groups(member, filter));
      const c = this.world.createCollider(desc);
      this.staticColliders.push(c);
      if (owner) this.colliderOwner.set(c.handle, owner);
      return c;
    };
    const solid = GROUP.LIGHT | GROUP.HEAVY | GROUP.VEHICLE;
    // walls of the buildings (stair entries are open)
    for (const wall of w.walls) {
      if (wall.openY !== undefined) continue;
      const dx = wall.b.x - wall.a.x;
      const dy = wall.b.y - wall.a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) continue;
      const th = Math.atan2(-dy, dx);
      const desc = RAPIER.ColliderDesc.cuboid(len / 2 + wall.half * 0.5, (wall.y1 - wall.y0) / 2, wall.half)
        .setTranslation((wall.a.x + wall.b.x) / 2, (wall.y0 + wall.y1) / 2, (wall.a.y + wall.b.y) / 2)
        .setRotation({ x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) })
        .setFriction(0.5)
        .setRestitution(0.15);
      addFixed(desc, GROUP.STATIC, solid);
    }
    // Ground also supports a driven car when it bottoms out or lands on its roof. The raised pavements only the
    // latter: a car on its wheels is carried over the kerb by them (`road.groundAt`), and its body, leaning in a
    // bend, must not be stopped dead by the kerb's side.
    for (const [x0, y0, x1, y1, top] of w.raised ?? []) {
      const desc = RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, top / 2, (y1 - y0) / 2).setTranslation((x0 + x1) / 2, top / 2, (y0 + y1) / 2).setFriction(FLOOR_FRICTION);
      this.raisedCols[this.raisedCols.length] = addFixed(desc, GROUP.GROUND, GROUP.LIGHT | GROUP.HEAVY | GROUP.ROLLED);
    }
    for (const s of w.surfaces ?? []) {
      for (const cd of rampCells(s)) addFixed(cd.setRestitution(FLOOR_BOUNCE), GROUP.GROUND, GROUP.VEHICLE, s.id);
    }
    // floors of every storey (indoor props fall onto them)
    for (const floors of w.floors) {
      for (const lv of floors.levels) {
        const verts: number[] = [];
        const idx: number[] = [];
        for (const poly of lv.decks ? [...lv.rooms, ...lv.decks] : lv.rooms) {
          if (poly.length < 3) continue;
          const contour = poly.map((p) => new THREE.Vector2(p.x, p.y));
          let tris: number[][];
          try {
            // (may drop a duplicated end point of `contour`: the indices refer to it, not to `poly`)
            tris = THREE.ShapeUtils.triangulateShape(contour, []);
          } catch {
            continue;
          }
          const base = verts.length / 3;
          for (const p of contour) verts.push(p.x, lv.y, p.y);
          // every triangle faces up (+Y)
          for (const [i0, i1, i2] of tris) {
            const a = contour[i0];
            const b = contour[i1];
            const c = contour[i2];
            const ny = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
            if (ny >= 0) idx.push(base + i0, base + i1, base + i2);
            else idx.push(base + i0, base + i2, base + i1);
          }
        }
        if (!idx.length || lv.y < 0.02) continue;
        const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(idx)).setFriction(0.7);
        addFixed(desc, GROUP.GROUND, solid);
      }
    }
  }

  private attachBox(rec: Rec, boxes: WalkBox[] | undefined): void {
    rec.box = boxes && boxes.length === 1 ? boxes[0] : null;
    if (rec.box && (rec.displaced || rec.profile.round || rec.standing)) this.updateBox(rec);
  }

  private createFromItem(item: WalkItem, w: WalkWorld): Rec | null {
    const def = item.def;
    const surface = w.surfaceOwners?.has(item.id) ?? false;
    const opts = { surface, multiBox: item.multiBox, noFootprint: item.noFootprint };
    let profile = physicsProfile(def, item.size, opts);
    if (profile.kind === 'anchored' && item.holder && !item.holder.userData.streetPose) {
      const key = `${def.id}|${item.size.w},${item.size.d},${item.size.h}|${item.holder.userData.body?.scale?.x < 0 ? 1 : 0}`;
      const pole = measurePole(item.holder, key);
      if (pole) profile = physicsProfile(def, item.size, { ...opts, pole });
    }
    if (profile.kind === 'none' || profile.kind === 'static') return null;
    const make = () => {
      const rec = this.create(item.id, profile.kind === 'vehicle' ? 'vehicle' : 'prop', def, profile, item.holder!);
      rec.fromItem = true;
      return rec;
    };
    // floating on a lake or a stream of the open country (boats, lily pads, a pier): it stays there
    if (w.terrain && !item.holder?.userData.streetPose) {
      item.holder!.getWorldPosition(this.v3);
      const water = w.terrain.waterAt(this.v3.x, this.v3.z);
      if (water && this.v3.y > w.groundAt(this.v3.x, this.v3.z) + 0.3) return null;
    }
    // standing on a ramp, a stage or a platform (standable surfaces have no colliders): it stays there
    if (!item.holder?.userData.streetPose && w.surfaces?.length && profile.kind !== 'vehicle') {
      item.holder!.getWorldPosition(this.v3);
      const top = surfaceTop(w.surfaces, this.v3.x, this.v3.z, this.v3.y + 0.05);
      if (top && top.h > w.groundAt(this.v3.x, this.v3.z) + 0.05) return null;
    }
    return make();
  }

  private create(id: string, role: Role, def: FurnitureDef, profile: PhysicsProfile, holder: THREE.Object3D): Rec {
    holder.updateWorldMatrix(true, false);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    holder.matrixWorld.decompose(pos, quat, this.v3);
    const planar = profile.planar;
    const anchored = profile.kind === 'anchored';
    let desc: RAPIER.RigidBodyDesc;
    if (anchored) desc = RAPIER.RigidBodyDesc.fixed();
    else {
      // created awake: a body created asleep falls through its floor when woken (no contacts yet);
      // it is put to sleep after its first step instead (see `settle`)
      desc = RAPIER.RigidBodyDesc.dynamic().setLinearDamping(profile.linearDamping).setAngularDamping(profile.angularDamping);
      if (planar) {
        desc.enabledTranslations(true, false, true).enabledRotations(false, true, false);
        // planar bodies stand upright on the ground
        const yaw = yawOfQuat(quat.x, quat.y, quat.z, quat.w);
        quat.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
      }
    }
    desc.setTranslation(pos.x, pos.y, pos.z).setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    const body = this.world.createRigidBody(desc);
    const cd = (profile.round ? RAPIER.ColliderDesc.cylinder(profile.hy,profile.hx) : planar ? RAPIER.ColliderDesc.roundCuboid(Math.max(0.05, profile.hx - 0.08), Math.max(0.05, profile.hy - 0.08), Math.max(0.05, profile.hz - 0.08), 0.08) : RAPIER.ColliderDesc.cuboid(Math.max(0.02, profile.hx), Math.max(0.02, profile.hy), Math.max(0.02, profile.hz)))
      .setTranslation(profile.cx, profile.cy, profile.cz)
      .setMass(Math.max(0.3, profile.mass))
      .setFriction(profile.friction)
      .setFrictionCombineRule(profile.rolls ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Average)
      .setRestitution(profile.restitution)
      // (bodywork decides how a crash bounces, whatever it hits: `crashBounce`)
      .setRestitutionCombineRule(planar ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Average)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      // an impulse of ~1 m/s × mass within one step reports (sounds); anchored: a fraction of the break impulse
      .setContactForceEventThreshold(anchored ? profile.breakImpulse * 0.12 * 60 : Math.max(30, profile.mass * 1.2 * 60));
    cd.setCollisionGroups(bodyGroups(profile));
    const collider = this.world.createCollider(cd, body);
    // anything knocked about may fly fast: continuous collision keeps thin things (a fallen pole) out of walls
    if (profile.kind !== 'vehicle') body.enableCcd(true);
    const parent = holder.parent;
    let parentInv: THREE.Matrix4 | null = null;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      if (!isIdentity(parent.matrixWorld)) parentInv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    }
    const rec: Rec = {
      id,
      role,
      def,
      profile,
      he: { x: profile.hx, y: profile.hy, z: profile.hz },
      c: { x: profile.cx, y: profile.cy, z: profile.cz },
      body,
      collider,
      holder,
      parentInv,
      box: null,
      homePos: holder.position.clone(),
      homeQuat: holder.quaternion.clone(),
      worldPos: pos,
      worldQuat: quat,
      standing: anchored,
      broken: false,
      displaced: false,
      wx: holder.position.x,
      wz: holder.position.z,
      intent: null,
      sim: null,
      air: null,
      y: pos.y,
      pre: { vx: 0, vz: 0, w: 0 },
      enabled: true,
      away: 0,
      hit: null,
      load: 0,
      loadFrom: null,
      loadX: 0,
      loadY: 0,
      loadZ: 0,
      driven: false,
      fromItem: false,
    };
    this.recs.set(id, rec);
    this.recsVersion++;
    if (!anchored && role !== 'traffic') this.settle.push(rec);
    this.byCollider.set(collider.handle, rec);
    this.byBody.set(body.handle, rec);
    if (planar) this.planar.push(rec);
    if (role !== 'traffic') this.owned.add(id);
    if (profile.pushable) this.pushable.add(id);
    return rec;
  }

  private remove(rec: Rec, restore: boolean): void {
    if (restore && !rec.driven) this.restoreHolder(rec);
    this.byCollider.delete(rec.collider.handle);
    this.ignore.delete(rec.collider.handle);
    this.byBody.delete(rec.body.handle);
    this.world.removeRigidBody(rec.body);
    this.recs.delete(rec.id);
    this.loaded.delete(rec);
    this.recsVersion++;
    this.owned.delete(rec.id);
    this.pushable.delete(rec.id);
    const i = this.planar.indexOf(rec);
    if (i >= 0) this.planar.splice(i, 1);
    // a removed body must never be read again (Rapier panics), even if its id comes back as a new body
    const k = this.settle.indexOf(rec);
    if (k >= 0) this.settle.splice(k, 1);
    if (this.drivenId === rec.id) this.drivenId = null;
  }

  /**
   * Fixed colliders for every solid box of the walk world that is not a simulated body. Called on every
   * step: as long as the box list, the bodies and the surfaces are the same as at the last full pass, only
   * the boxes' poses are compared (a plain loop – the full pass looks every box up in several sets, ~5000
   * boxes in a city); a full pass runs anyway every FULL_BOX_SYNC steps.
   */
  private syncBoxes(): void {
    const w = this.walkWorld;
    if (!w) return;
    const skip = w.surfaceOwners;
    const sy = this.synced;
    if (
      sy.list === w.boxes &&
      sy.n === w.boxes.length &&
      sy.version === this.recsVersion &&
      sy.skip === (skip ?? null) &&
      sy.skipN === (skip?.size ?? 0) &&
      ++sy.age < FULL_BOX_SYNC &&
      this.followBoxes(w.boxes)
    )
      return;
    const stamp = ++this.stamp;
    const seen = this.syncedBoxes;
    const ents = this.syncedEntries;
    seen.length = 0;
    ents.length = 0;
    for (const b of w.boxes) {
      seen.push(b);
      if (b.id !== undefined && (this.owned.has(b.id) || this.recs.has(b.id) || skip?.has(b.id))) {
        ents.push(undefined);
        continue;
      }
      let e = this.boxColliders.get(b);
      if (!e && this.boxPool.size) {
        const k = boxKey(b);
        e = this.boxPool.get(k);
        if (e) {
          this.boxPool.delete(k);
          this.boxColliders.set(b, e);
        }
      }
      if (!e) {
        const desc = RAPIER.ColliderDesc.cuboid(Math.max(0.02, b.hw), Math.max(0.02, (b.y1 - b.y0) / 2), Math.max(0.02, b.hd)).setFriction(0.6).setRestitution(0.15);
        desc.setCollisionGroups(groups(GROUP.STATIC, GROUP.LIGHT | GROUP.HEAVY | GROUP.VEHICLE));
        const col = this.world.createCollider(desc);
        e = { col, x: NaN, y: NaN, r: NaN, stamp };
        this.boxColliders.set(b, e);
        if (b.id) this.colliderOwner.set(col.handle, b.id);
      }
      e.stamp = stamp;
      ents.push(e);
      if (e.x !== b.x || e.y !== b.y || e.r !== b.rotation) this.placeBox(b, e);
    }
    for (const [b, e] of this.boxColliders) {
      if (e.stamp === stamp) continue;
      this.colliderOwner.delete(e.col.handle);
      this.world.removeCollider(e.col, false);
      this.boxColliders.delete(b);
    }
    sy.list = w.boxes;
    sy.n = w.boxes.length;
    sy.version = this.recsVersion;
    sy.skip = skip ?? null;
    sy.skipN = skip?.size ?? 0;
    sy.age = 0;
  }

  /** The boxes of the last full pass, in the same order: move the colliders of those that moved. False: the list changed. */
  private followBoxes(boxes: WalkBox[]): boolean {
    const seen = this.syncedBoxes;
    const ents = this.syncedEntries;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b !== seen[i]) return false;
      const e = ents[i];
      if (e && (e.x !== b.x || e.y !== b.y || e.r !== b.rotation)) this.placeBox(b, e);
    }
    return true;
  }

  private placeBox(b: WalkBox, e: BoxEntry): void {
    e.x = b.x;
    e.y = b.y;
    e.r = b.rotation;
    this.tv.x = b.x;
    this.tv.y = (b.y0 + b.y1) / 2;
    this.tv.z = b.y;
    e.col.setTranslation(this.tv);
    this.tq.x = 0;
    this.tq.y = Math.sin(-b.rotation / 2);
    this.tq.z = 0;
    this.tq.w = Math.cos(-b.rotation / 2);
    e.col.setRotation(this.tq);
  }

  /** bodies placed overlapping something would be shot apart: let those pairs pass through each other */
  private findOverlaps(w: WalkWorld, fresh: Rec[]): void {
    // new bodies first (only they are checked against everything); things already knocked about are
    // not "placed" anywhere: they collide normally
    const isNew = new Set(fresh);
    const others = [...this.recs.values()].filter((r) => !isNew.has(r) && r.role !== 'traffic' && r.body.isEnabled() && !r.displaced);
    const recs = [...fresh.filter((r) => r.body.isEnabled()), ...others];
    const nFresh = recs.length - others.length;
    const boxOf = (r: Rec): PlanBox => {
      const b = { x: 0, y: 0, hw: 0, hd: 0, rotation: 0, y0: 0, y1: 0 };
      const p = r.body.translation();
      const q = r.body.rotation();
      projectBox(p, q, r.he, r.c, b);
      // touching is fine, only real overlaps count
      b.hw -= 0.03;
      b.hd -= 0.03;
      b.y0 += 0.02;
      b.y1 -= 0.02;
      return b;
    };
    const boxes = recs.map(boxOf);
    const fixedToo = new Set<Rec>();
    const pair = (a: number, b: number) => {
      let s = this.ignore.get(a);
      if (!s) this.ignore.set(a, (s = new Set()));
      s.add(b);
    };
    const flag = (c: Collider) => c.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
    const near = (a: PlanBox, b: PlanBox) => Math.abs(a.x - b.x) < a.hw + a.hd + b.hw + b.hd && Math.abs(a.y - b.y) < a.hw + a.hd + b.hw + b.hd;
    for (let i = 0; i < nFresh; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < recs.length; j++) {
        const b = boxes[j];
        if (!near(a, b) || overlapDepth(a, b) <= 0.02) continue;
        pair(recs[i].collider.handle, recs[j].collider.handle);
        flag(recs[i].collider);
        flag(recs[j].collider);
      }
      for (const box of this.boxColliders.keys()) {
        // standing in a piece of fixed scenery (a DJ booth on a stage): part of the scenery as well
        if (near(a, box) && overlapDepth(a, box) > 0.02) fixedToo.add(recs[i]);
      }
    }
    // nothing under it (placed floating, or on a stage the walk world has no box for): it stays put
    for (let i = 0; i < nFresh; i++) if (!fixedToo.has(recs[i]) && !this.supported(recs[i], boxes[i], w)) fixedToo.add(recs[i]);
    if (fixedToo.size) {
      for (const r of fixedToo) {
        if (r.role === 'vehicle') continue;
        this.remove(r, true);
      }
      this.syncBoxes();
    }
    // walls only matter for props standing in them (rare): let those through as well
    if (!recs.length) return;
    const wallCols = this.staticColliders.filter((c) => c.collisionGroups() >>> 16 === GROUP.STATIC);
    let k = 0;
    for (const wall of w.walls) {
      if (wall.openY !== undefined) continue;
      if (Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) < 1e-3) continue;
      const col = wallCols[k++];
      if (!col) break;
      const wb = wallBox(wall.a, wall.b, wall.half, wall.y0, wall.y1);
      for (let i = 0; i < nFresh; i++) {
        if (fixedToo.has(recs[i]) || !near(boxes[i], wb) || overlapDepth(boxes[i], wb) <= 0.02) continue;
        pair(recs[i].collider.handle, col.handle);
        flag(recs[i].collider);
      }
    }
  }

  /** something holds the body up where it was placed: the ground, a sidewalk, a floor, a box under it */
  private supported(r: Rec, b: PlanBox, w: WalkWorld): boolean {
    const bottom = b.y0 - 0.02;
    const x = b.x;
    const z = b.y;
    if (Math.abs(bottom - w.groundAt(x, z)) < 0.08 || bottom < 0.08) return true;
    for (const f of w.floors) for (const lv of f.levels) if (Math.abs(lv.y - bottom) < 0.08 && (lv.rooms.some((poly) => pointInPolygon({ x, y: z }, poly)) || !!lv.decks?.some((poly) => pointInPolygon({ x, y: z }, poly)))) return true;
    for (const box of w.boxes) {
      if (box.id === r.id || Math.abs(box.y1 - bottom) > 0.1) continue;
      const c = Math.cos(-box.rotation);
      const sn = Math.sin(-box.rotation);
      const lx = (x - box.x) * c - (z - box.y) * sn;
      const lz = (x - box.x) * sn + (z - box.y) * c;
      if (Math.abs(lx) <= box.hw + 0.05 && Math.abs(lz) <= box.hd + 0.05) return true;
    }
    return false;
  }

  // ---- vehicles & traffic --------------------------------------------------------------------

  ensureVehicle(v: { id: string; def: FurnitureDef; holder: THREE.Object3D }): boolean {
    const rec = this.recs.get(v.id);
    if (rec && rec.holder === v.holder) return true;
    if (rec) this.remove(rec, false);
    if (!v.def.vehicle) return false;
    const size = v.def.size;
    const profile = physicsProfile(v.def, size);
    if (profile.kind !== 'vehicle') return false;
    this.create(v.id, 'vehicle', v.def, profile, v.holder);
    return true;
  }

  setDriven(id: string | null): void {
    if (this.drivenId === id) return;
    const prev = this.drivenId ? this.recs.get(this.drivenId) : null;
    if (prev) {
      if (prev.chassis) {
        const p = prev.body.translation(), q = prev.body.rotation();
        const yaw = yawOfQuat(q.x, q.y, q.z, q.w);
        prev.chassis.park(prev.profile.mass);
        prev.chassis = undefined;
        const floor = this.walkWorld?.groundAt(p.x, p.z) ?? 0;
        const y = Math.max(floor, surfaceTop(this.walkWorld?.surfaces, p.x, p.z, p.y + 0.3)?.h ?? floor);
        this.place(prev.id, p.x, y, p.z, yaw);
        if (prev.holder) {
          prev.holder.position.y = y;
          prev.holder.rotation.set(0, yaw, 0);
        }
      }
      prev.driven = false;
      prev.intent = null;
      prev.sim = null;
      prev.air = null;
      prev.body.enableCcd(!prev.profile.planar);
      prev.body.setLinearDamping(prev.profile.linearDamping);
      if (!prev.profile.planar) {
        // two-wheelers become ordinary props again (they can fall over)
        prev.body.setEnabledTranslations(true, true, true, true);
        prev.body.setEnabledRotations(true, true, true, true);
        prev.collider.setCollisionGroups(bodyGroups(prev.profile));
        const i = this.planar.indexOf(prev);
        if (i >= 0) this.planar.splice(i, 1);
      }
    }
    this.drivenId = id;
    const rec = id ? this.recs.get(id) : null;
    if (!rec) return;
    rec.driven = true;
    rec.displaced = true;
    rec.body.enableCcd(true);
    // the driver's model has its own air drag and rolling resistance: the body's damping (0.05/s, 2.5 m/s²
    // of extra braking at 180 km/h) would keep it from its real acceleration and top speed
    rec.body.setLinearDamping(0);
    if (!rec.profile.planar) {
      // ridden two-wheelers stay upright like the cars
      const p = rec.body.translation();
      const q = rec.body.rotation();
      const yaw = yawOfQuat(q.x, q.y, q.z, q.w);
      rec.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      rec.body.setTranslation({ x: p.x, y: rec.holder?.position.y ?? p.y, z: p.z }, true);
      rec.body.setEnabledTranslations(true, false, true, true);
      rec.body.setEnabledRotations(false, true, false, true);
      rec.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      rec.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      rec.collider.setCollisionGroups(bodyGroups(rec.profile, true));
      if (!this.planar.includes(rec)) this.planar.push(rec);
    }
    rec.body.wakeUp();
  }

  drive(id: string, intent: DriveIntent | null, y: number): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    rec.intent = intent;
    rec.sim = null;
    rec.air = null;
    rec.y = y;
    if (intent && rec.body.isSleeping() && (Math.abs(intent.speed) > 0.01 || Math.abs(intent.yawRate) > 0.01)) rec.body.wakeUp();
  }

  simulate(id: string, model: TyreModel | null, y: number): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    if (rec.driven && rec.profile.planar && model instanceof VehicleSim && !model.p.twoWheels && !rec.chassis) {
      // Origin of the visual model is not necessarily the centre of mass.
      const holder = rec.holder;
      const wheels = holder?.userData.body?.userData.wheels ?? holder?.userData.wheels;
      const steer = wheels?.find((w: { steer?: THREE.Object3D }) => w.steer)?.steer;
      const frontZ = steer && holder ? holder.worldToLocal(steer.getWorldPosition(new THREE.Vector3())).z :
        rec.def.id === 'car-mustang-gt-2022' ? 1.47 : rec.def.id === 'car-superb-2021' ? 1.53 : model.p.a;
      rec.chassis = new Chassis(rec.body, rec.collider, rec.def.id, model.p, frontZ);
    }
    rec.sim = model;
    rec.intent = null;
    rec.air = null;
    rec.y = y;
    if (model && rec.body.isSleeping()) rec.body.wakeUp();
  }

  fly(id: string, vx: number, vz: number, yawRate: number, y: number): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    rec.air = rec.air ?? { vx: 0, vz: 0, w: 0 };
    rec.air.vx = vx;
    rec.air.vz = vz;
    rec.air.w = yawRate;
    rec.y = y;
    rec.body.wakeUp();
  }

  read(id: string, out: VehicleState): boolean {
    const rec = this.recs.get(id);
    if (!rec) return false;
    const p = rec.body.translation();
    const q = rec.body.rotation();
    const v = rec.body.linvel();
    out.x = p.x;
    out.y = rec.chassis ? p.y : rec.profile.planar || rec.driven ? rec.y : p.y;
    if (rec.chassis) {
      const state = out.chassis ??= { rotation: new THREE.Quaternion(), vy: 0, contacts: 0, supported: false };
      state.rotation.set(q.x, q.y, q.z, q.w);
      state.vy = v.y;
      state.contacts = rec.chassis.contacts;
      state.supported = state.contacts > 0;
      // A grazing bumper at the ramp lip is not a landing. A tipped car can
      // genuinely come to rest on its roof or side with every tyre off the ground.
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      if (!state.supported && upY < 0.5) {
        this.world.contactPairsWith(rec.collider, other => {
          this.world.contactPair(rec.collider, other, manifold => {
            if (manifold.numSolverContacts() && Math.abs(manifold.normal().y) > 0.45) state.supported = true;
          });
        });
      }
    } else out.chassis = undefined;
    out.z = p.z;
    out.yaw = yawOfQuat(q.x, q.y, q.z, q.w);
    out.vx = v.x;
    out.vz = v.z;
    out.yawRate = rec.body.angvel().y;
    return true;
  }

  place(id: string, x: number, y: number, z: number, yaw: number, speed = 0): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    rec.y = y;
    rec.body.setTranslation({ x, y, z }, true);
    rec.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    rec.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
    rec.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    if (rec.holder) {
      rec.wx = rec.holder.position.x;
      rec.wz = rec.holder.position.z;
    }
  }

  setSpeed(id: string, speed: number): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    const q = rec.body.rotation();
    const yaw = yawOfQuat(q.x, q.y, q.z, q.w);
    rec.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
  }

  park(id: string): void {
    const rec = this.recs.get(id);
    if (!rec?.holder) return;
    // the parked place is saved into the project: it is the new home
    rec.holder.updateWorldMatrix(true, false);
    rec.holder.matrixWorld.decompose(rec.worldPos, rec.worldQuat, this.v3);
    rec.homePos.copy(rec.holder.position);
    rec.homeQuat.copy(rec.holder.quaternion);
    rec.wx = rec.holder.position.x;
    rec.wz = rec.holder.position.z;
    rec.displaced = false;
    rec.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    rec.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
  }

  addTraffic(id: string, def: FurnitureDef, holder: THREE.Object3D): void {
    const old = this.recs.get(id);
    if (old) this.remove(old, false);
    const profile = physicsProfile(def, def.size);
    if (profile.kind !== 'vehicle') return;
    const rec = this.create(id, 'traffic', def, { ...profile, planar: true }, holder);
    rec.body.wakeUp();
  }

  removeTraffic(id: string): void {
    const rec = this.recs.get(id);
    if (rec?.role === 'traffic') this.remove(rec, false);
  }

  setEnabled(id: string, on: boolean): void {
    const rec = this.recs.get(id);
    if (!rec || rec.enabled === on) return;
    rec.enabled = on;
    rec.body.setEnabled(on);
  }

  isDisplaced(id: string): boolean {
    const r = this.recs.get(id);
    if (!r?.displaced) return false;
    // nudged a little (a chair pushed by the walker) still counts as in place
    const p = r.body.translation(this.bp);
    const q = r.body.rotation(this.bq);
    this.q3.set(q.x, q.y, q.z, q.w);
    return Math.hypot(p.x - r.worldPos.x, p.y - r.worldPos.y, p.z - r.worldPos.z) > 0.3 || this.q3.angleTo(r.worldQuat) > 0.35;
  }

  /** an anchored thing that was knocked loose (lamp posts stop shining) */
  isBroken(id: string): boolean {
    return this.recs.get(id)?.broken ?? false;
  }

  // ---- stepping ------------------------------------------------------------------------------

  step(dt: number, walker: WalkerBody): void {
    if (!(dt > 0)) return;
    dt = Math.min(dt, STEP * MAX_SUBSTEPS);
    const sprung = this.drivenId && this.recs.get(this.drivenId)?.chassis;
    const n = Math.max(1, Math.ceil(dt / (sprung ? STEP / 2 : STEP) - 1e-6));
    const h = dt / n;
    this.syncBoxes();
    this.syncRecords();
    if (this.terrain) this.streamTerrain(walker.x, walker.z);
    this.wetFloors();

    // the walker shoves light props: a kinematic capsule following the feet
    this.walkerPrev.copy(this.walkerNow);
    this.walkerNow.set(walker.x, walker.y, walker.z);
    if (walker.active !== this.walkerOn || this.walkerPrev.distanceToSquared(this.walkerNow) > 4) {
      this.walkerOn = walker.active;
      this.walkerPrev.copy(this.walkerNow);
      this.walker.setTranslation(walker.active ? this.walkerNow : { x: 0, y: -100, z: 0 }, false);
    }

    for (const r of this.recs.values()) {
      r.hit = null;
      r.load = 0;
      r.loadFrom = null;
    }
    this.loaded.clear();
    this.world.timestep = h;
    for (let i = 0; i < n; i++) {
      this.applyTyres(h);
      if (this.afloat.size) this.float(h);
      if (this.walkerOn) {
        const t = (i + 1) / n;
        this.tv.x = this.walkerPrev.x + (this.walkerNow.x - this.walkerPrev.x) * t;
        this.tv.y = this.walkerPrev.y + (this.walkerNow.y - this.walkerPrev.y) * t;
        this.tv.z = this.walkerPrev.z + (this.walkerNow.z - this.walkerPrev.z) * t;
        this.walker.setNextKinematicTranslation(this.tv);
      }
      stepWorld(this.world, this.queue, this.hooks as unknown as RAPIER.PhysicsHooks);
      this.time += h;
      this.collectForces(h);
      this.breakLoose();
      this.collectHits();
    }
    // Apply the strongest measured impulse once. Shape changes happen outside
    // Rapier's callbacks and only when a deformed frame has come to rest.
    for (const r of this.planar) {
      if (r.shellHit && r.hit) {
        const p = r.profile;
        const shell = r.shell ??= new VehicleSoftBody(p.hx, p.hy, p.hz, p.mass, p.cx, p.cy, p.cz);
        shell.strike(r.shellHit);
        r.hit.shell = shell;
        r.hit.local = { x: r.shellHit.x + p.cx, y: r.shellHit.y + p.cy, z: r.shellHit.z + p.cz };
      }
      r.shellHit = undefined;
      if (!r.shell?.active) continue;
      r.shell.advance(dt);
      if (!r.shell.active) this.refitShell(r, r.shell);
    }
    this.pushing = this.walkerOn ? this.pushLoad() : 0;
    this.writeBack();
    if (this.settle.length) this.settleDown();
    this.awayTimer -= dt;
    if (this.awayTimer <= 0) {
      this.awayTimer = 1;
      this.resetFarAway(walker);
    }
    this.emit();
  }

  /** what the rain leaves of the friction of the streets */
  private floorGrip(): number {
    return 1 - (1 - WET_FLOOR) * Math.max(0, Math.min(1, this.wetness));
  }

  private wetFloors(): void {
    if (Math.abs(this.wetness - this.wetSet) < 0.05) return;
    this.wetSet = this.wetness;
    const f = FLOOR_FRICTION * this.floorGrip();
    this.groundCol.setFriction(f);
    for (const c of this.raisedCols) c.setFriction(f);
  }

  /** Buoyancy at four points of each thing in the water (it floats level, or rolls over until it does) and drag. */
  private float(h: number): void {
    for (const [r, water] of this.afloat) {
      const b = r.body;
      if (this.recs.get(r.id) !== r || !r.enabled || b.isSleeping()) {
        this.afloat.delete(r);
        continue;
      }
      const p = b.translation(this.sp);
      const q = b.rotation(this.sq);
      this.q3.set(q.x, q.y, q.z, q.w);
      const m = r.profile.mass;
      // (the height of the box as it lies)
      const up = this.v3.set(0, 1, 0).applyQuaternion(this.q3);
      const ax = Math.abs(2 * (q.x * q.y + q.z * q.w));
      const az = Math.abs(2 * (q.y * q.z - q.x * q.w));
      const half = Math.max(0.03, r.he.x * ax + r.he.y * Math.abs(up.y) + r.he.z * az);
      let under = 0;
      for (let i = 0; i < 4; i++) {
        const at = this.v3.set(r.c.x + r.he.x * (i & 1 ? 0.62 : -0.62), r.c.y, r.c.z + r.he.z * (i & 2 ? 0.62 : -0.62)).applyQuaternion(this.q3);
        const y = p.y + at.y;
        const share = Math.max(0, Math.min(1, (water.level - (y - half)) / (2 * half)));
        if (!share) continue;
        under += share / 4;
        this.tv.x = this.tv.z = 0;
        this.tv.y = (m / 4) * lift(water.density, share) * h;
        this.bp.x = p.x + at.x;
        this.bp.y = y;
        this.bp.z = p.z + at.z;
        b.applyImpulseAtPoint(this.tv, this.bp, false);
      }
      if (!under) continue;
      const v = b.linvel(this.sv);
      const k = waterDrag(Math.hypot(v.x, v.y, v.z), under, h);
      this.tv.x = v.x * k;
      this.tv.y = v.y * k;
      this.tv.z = v.z * k;
      b.setLinvel(this.tv, false);
      const w = b.angvel(this.sw);
      const kw = Math.exp(-3 * under * h);
      this.tv.x = w.x * kw;
      this.tv.y = w.y * kw;
      this.tv.z = w.z * kw;
      b.setAngvel(this.tv, false);
    }
  }

  /** What the walker shoves along right now: the friction of those things on the ground, N. */
  private pushLoad(): number {
    let load = 0;
    this.world.contactPairsWith(this.walkerCol, (c2) => {
      const r = this.byCollider.get(c2.handle);
      if (!r || r.standing) return;
      this.world.contactPair(this.walkerCol, c2, (m) => {
        // (in front of the walker, not what it stands on)
        if (m.numSolverContacts() && Math.abs(m.normal().y) < 0.7) load += r.profile.mass * 9.81 * r.profile.drag;
      });
    });
    return load;
  }

  private settleDown(): void {
    const last = ++this.settleFrames > 30;
    let keep = 0;
    for (const r of this.settle) {
      // (a record removed – or replaced by a new one with the same id – has no body any more)
      if (r.driven || this.recs.get(r.id) !== r || !r.holder) continue;
      const v = r.body.linvel(this.sv);
      const w = r.body.angvel(this.sw);
      const resting = Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z) + Math.abs(w.x) + Math.abs(w.y) + Math.abs(w.z) < 0.04;
      if (!resting && !last) {
        this.settle[keep++] = r;
        continue;
      }
      const p = r.body.translation(this.sp);
      const q = r.body.rotation(this.sq);
      this.q3.set(q.x, q.y, q.z, q.w);
      const near = Math.abs(p.x - r.worldPos.x) < 0.06 && Math.abs(p.z - r.worldPos.z) < 0.06 && p.y - r.worldPos.y < 0.02 && r.worldPos.y - p.y < 0.6 && this.q3.angleTo(r.worldQuat) < 0.05;
      if (resting && near && r.displaced) {
        // it only settled onto what is under it (placed a little above the ground or a platform): that is where it stands
        r.worldPos.set(p.x, p.y, p.z);
        r.worldQuat.copy(this.q3);
        r.homePos.copy(r.holder.position);
        r.homeQuat.copy(r.holder.quaternion);
        r.y = p.y;
        r.displaced = false;
      }
      if (resting) r.body.sleep();
    }
    this.settle.length = keep;
    if (!keep) this.settleFrames = 0;
  }

  /** holders moved by somebody else (project edits, games), hidden holders, and planar heights */
  private syncRecords(): void {
    for (const r of this.recs.values()) {
      const h = r.holder;
      if (!h || r.role === 'traffic' || h.userData.streetPose) continue;
      if (!r.fromItem && !h.parent && !r.driven) {
        // a mini-game vehicle whose round is over
        this.remove(r, false);
        continue;
      }
      const visible = h.visible && !!h.parent;
      if (visible !== r.enabled) {
        r.enabled = visible;
        r.body.setEnabled(visible);
      }
      if (!visible || r.driven) continue;
      if (Math.abs(h.position.x - r.wx) > 0.01 || Math.abs(h.position.z - r.wz) > 0.01) {
        // moved from outside: that is its new place
        h.updateWorldMatrix(true, false);
        h.matrixWorld.decompose(r.worldPos, r.worldQuat, this.v3);
        if (r.profile.planar) {
          const yaw = yawOfQuat(r.worldQuat.x, r.worldQuat.y, r.worldQuat.z, r.worldQuat.w);
          r.worldQuat.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        }
        r.homePos.copy(h.position);
        r.homeQuat.copy(h.quaternion);
        r.y = r.worldPos.y;
        r.wx = h.position.x;
        r.wz = h.position.z;
        r.displaced = false;
        if (r.standing === false && r.profile.kind === 'anchored') {
          r.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
          r.standing = true;
          r.broken = false;
        }
        r.body.setTranslation(r.worldPos, true);
        r.body.setRotation(r.worldQuat, true);
        r.body.setLinvel(this.zero, true);
        r.body.setAngvel(this.zero, true);
        if (!r.standing && !this.settle.includes(r)) this.settle.push(r);
        if (r.box) this.updateBox(r);
      }
    }
  }

  private applyTyres(h: number): void {
    const v = this.vel;
    const ground = this.walkWorld?.groundAt;
    for (const r of this.planar) {
      if (!r.enabled) continue;
      const b = r.body;
      const sleeping = b.isSleeping();
      if (sleeping && !r.intent && !r.air && !r.sim) continue;
      const lv = b.linvel(this.sv);
      const av = b.angvel(this.sw);
      v.vx = lv.x;
      v.vz = lv.z;
      v.w = av.y;
      const q = b.rotation(this.sq);
      const yaw = yawOfQuat(q.x, q.y, q.z, q.w);
      if (this.walkWorld?.foliage && !r.air && (r.intent || r.sim)) {
        const pos = b.translation(this.sp);
        const p = r.profile;
        const density = this.walkWorld.foliage.sample(pos.x, pos.y, pos.z, yaw, p.hx, p.hz, p.hy + p.cy);
        if (density > 0) {
          const factor = brushScale(density, Math.hypot(v.vx, v.vz), p.mass, h);
          v.vx *= factor;
          v.vz *= factor;
          if (r.chassis) {
            this.tv.x = v.vx;
            this.tv.y = lv.y;
            this.tv.z = v.vz;
            b.setLinvel(this.tv, false);
          }
        }
      }
      if (this.terrain && r.driven && !r.air) this.ford(r, v, lv.y, h);
      if (r.chassis && r.sim instanceof VehicleSim && this.walkWorld) {
        r.chassis.step(this.world, this.walkWorld, r.sim, h, yaw);
        const after = b.linvel(this.sv);
        r.pre.vx = after.x;
        r.pre.vz = after.z;
        r.preY = after.y - 9.81 * h;
        const spin = b.angvel(this.sw);
        r.pre.w = spin.y;
        r.preRx = spin.x;
        r.preRz = spin.z;
        this.setBounce(r, Math.hypot(after.x, after.z));
        continue;
      }
      if (r.air) {
        v.vx = r.air.vx;
        v.vz = r.air.vz;
        v.w = r.air.w;
      } else if (r.sim) r.sim.step(v, yaw, h);
      else if (r.intent) applyDrive(v, yaw, r.intent, h);
      else applySkid(v, h, SKID.decel * this.floorGrip());
      this.tv.x = v.vx;
      this.tv.y = 0;
      this.tv.z = v.vz;
      b.setLinvel(this.tv, false);
      this.tv.x = 0;
      this.tv.y = v.w;
      this.tv.z = 0;
      b.setAngvel(this.tv, false);
      r.pre.vx = v.vx;
      r.pre.vz = v.vz;
      r.pre.w = v.w;
      this.setBounce(r, Math.hypot(v.vx, v.vz));
      // planar bodies ride at their height (the driver's surfaces, or the ground under parked / traffic cars)
      const p = b.translation(this.sp);
      const want = r.driven || r.intent || r.air || r.sim ? r.y : ground ? ground(p.x, p.z) : p.y;
      if (Math.abs(p.y - want) > 1e-3) {
        this.tv.x = p.x;
        this.tv.y = want;
        this.tv.z = p.z;
        b.setTranslation(this.tv, false);
      }
    }
  }

  /** driving through a stream or into a lake: the water holds it back */
  private ford(r: Rec, v: PlanarVelocity, vy: number, h: number): void {
    const p = r.body.translation(this.sp);
    const water = this.terrain!.waterAt(p.x, p.z);
    // (over a bridge or a pier: dry)
    if (!water || p.y > water.level - 0.08) return;
    const size = r.profile;
    const k = fordDrag(water.level - p.y, size.hx * 2, size.hy * 2, 0.16, size.mass, Math.hypot(v.vx, v.vz), h);
    v.vx *= k;
    v.vz *= k;
    if (!r.chassis) return;
    this.tv.x = v.vx;
    this.tv.y = vy;
    this.tv.z = v.vz;
    r.body.setLinvel(this.tv, false);
  }

  /** the faster a vehicle, the less of the crash its bodywork gives back */
  private setBounce(r: Rec, speed: number): void {
    const e = crashBounce(speed);
    if (r.bounce !== undefined && Math.abs(r.bounce - e) < 0.01) return;
    r.bounce = e;
    r.collider.setRestitution(e);
  }

  /**
   * What a sprung car runs into crushes its bodywork about level with its centre of mass: it is stopped or
   * turned, but not levered up. The rigid box would climb over the edge of a low thing (its rounded lower edge
   * is a ramp) or stand on its nose at a wall, so the lift and the pitch / roll the solver made there are
   * held to what crash tests show (a hop of centimetres, a nose-dive of a few degrees).
   * Landings, ramps, kerbs – anything that is ground – are left alone.
   */
  private holdDown(r: Rec): void {
    const v = r.body.linvel(this.sv);
    const w = r.body.angvel(this.sw);
    const speed = Math.hypot(r.pre.vx, r.pre.vz);
    const px = r.preRx ?? w.x;
    const pz = r.preRz ?? w.z;
    const lift = Math.max(r.preY ?? v.y, 0.25 + speed * 0.03);
    const tilt = Math.max(Math.hypot(px, pz), 0.25 + speed * 0.03);
    const rate = Math.hypot(w.x, w.z);
    if (v.y <= lift && rate <= tilt) return;
    let solid = 0;
    let ground = 0;
    this.world.contactPairsWith(r.collider, (c2) => {
      const isGround = (c2.collisionGroups() >>> 16) & GROUP.GROUND;
      this.world.contactPair(r.collider, c2, (m) => {
        for (let i = 0; i < m.numContacts(); i++) {
          if (isGround) ground += m.contactImpulse(i);
          else solid += m.contactImpulse(i);
        }
      });
    });
    if (solid <= 0 || ground > solid) return;
    if (v.y > lift) {
      this.tv.x = v.x;
      this.tv.y = lift;
      this.tv.z = v.z;
      r.body.setLinvel(this.tv, true);
    }
    if (rate > tilt) {
      this.tv.x = (w.x * tilt) / rate;
      this.tv.y = w.y;
      this.tv.z = (w.z * tilt) / rate;
      r.body.setAngvel(this.tv, true);
    }
  }

  private collectForces(h: number): void {
    this.queue.drainContactForceEvents((e) => {
      const a = this.byCollider.get(e.collider1()) ?? null;
      const b = this.byCollider.get(e.collider2()) ?? null;
      const impulse = e.totalForceMagnitude() * h;
      for (const [self, other, otherCol] of [
        [a, b, e.collider2()],
        [b, a, e.collider1()],
      ] as const) {
        if (!self) continue;
        if (self.standing) {
          // an anchored thing takes the load; whoever pushed hardest may break it
          if (!other || other.standing) continue;
          self.load += impulse;
          self.loadFrom = other;
          this.loaded.add(self);
          const p = other.body.translation();
          self.loadX = p.x;
          self.loadY = p.y + other.profile.cy;
          self.loadZ = p.z;
          continue;
        }
        if (self.profile.planar || self.driven) continue; // vehicles are judged by their velocity change
        if (other?.profile.planar) this.holdThrow(self, other);
        const dv = impulse / Math.max(0.5, self.profile.mass);
        if (dv < 1.2 || (self.hit && self.hit.dv >= dv)) continue;
        const p = self.body.translation();
        self.hit = this.event(self, other, otherCol, dv, impulse, p.x, p.y + self.profile.cy, p.z);
      }
    });
  }

  /**
   * A vehicle knocks a thing away at about its own speed: metal and plastic crush, so it leaves hardly faster
   * than the bumper, low, and tumbling no faster than the bumper passes it. (The solver sees rigid boxes: their
   * corners under a bumper or against the road sent things metres up, or away at 1.5 times the car's speed.)
   */
  private holdThrow(r: Rec, by: Rec): void {
    const speed = Math.hypot(by.pre.vx, by.pre.vz);
    if (speed < 2) return;
    const v = r.body.linvel(this.sv);
    const w = r.body.angvel(this.sw);
    const flat = Math.hypot(v.x, v.z);
    const k = Math.min(1, (speed * 1.12 + 0.5) / Math.max(1e-6, flat));
    // light things go higher (a cone: 4-5 m/s up at town speed) than a flower tub
    const up = 0.6 + speed * (0.07 + 0.13 * Math.exp(-r.profile.mass / 25));
    if (k < 1 || v.y > up) {
      this.tv.x = v.x * k;
      this.tv.y = Math.min(v.y, up);
      this.tv.z = v.z * k;
      r.body.setLinvel(this.tv, true);
    }
    const spin = Math.hypot(w.x, w.y, w.z);
    const most = Math.min(5 + 9 * Math.exp(-r.profile.mass / 40), speed / Math.max(0.25, r.he.y + r.he.x));
    if (spin > most) {
      this.tv.x = (w.x * most) / spin;
      this.tv.y = (w.y * most) / spin;
      this.tv.z = (w.z * most) / spin;
      r.body.setAngvel(this.tv, true);
    }
  }

  /** anchored things hit hard enough topple; the hitter keeps part of its speed */
  private breakLoose(): void {
    for (const r of this.loaded) {
      // (a record removed meanwhile has no body any more)
      if (!r.standing || r.load < r.profile.breakImpulse || this.recs.get(r.id) !== r) continue;
      this.releasePost(r);
    }
  }

  // Aircraft run their own flight integrator. Transfer the horizontal impulse
  // once, using the same break thresholds and falling bodies as ground vehicles.
  strikeProp(id: string, vx: number, vz: number, mass: number, height: number): number | null {
    const r = this.recs.get(id);
    if (!r || !r.enabled || r.role !== 'prop') return null;
    const speed = Math.hypot(vx,vz);
    if (r.broken) return 0;
    if (speed < .1) return null;
    if (r.standing) {
      if (mass * speed < r.profile.breakImpulse) return null;
      r.load = mass * speed;
      r.loadFrom = null;
      r.loadY = height;
      this.releasePost(r, vx, vz);
      if (r.hit) {
        for (const fn of this.impacts) fn(r.hit);
        r.hit = null;
      }
    } else {
      if (r.profile.kind !== 'dynamic') return null;
      const v = r.body.linvel();
      if ((v.x * vx + v.z * vz) > speed * Math.min(6,speed*.45)) return 0;
      const k = Math.min(.75, 9 / speed);
      r.body.setLinvel({x:vx*k, y:Math.min(1,speed*.1), z:vz*k},true);
    }
    return Math.min(.65, (r.profile.mass * .85 + (r.broken ? r.profile.breakImpulse*.25/speed : 0)) / Math.max(1,mass));
  }

  private releasePost(r:Rec, vx=0, vz=0) {
    r.standing = false;
    r.broken = true;
    r.displaced = true;
    r.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    r.body.setLinearDamping(r.profile.linearDamping);
    r.body.setAngularDamping(r.profile.angularDamping);
    r.body.recomputeMassPropertiesFromColliders();
    const hitter = r.loadFrom;
    const p = r.body.translation();
    let dx = hitter ? p.x - r.loadX : vx;
    let dz = hitter ? p.z - r.loadZ : vz;
    let speed = Math.hypot(vx,vz);
    if (hitter && (hitter.profile.planar || hitter.driven)) {
      speed = Math.hypot(hitter.pre.vx, hitter.pre.vz);
      if (speed > 0.5) {
        dx = hitter.pre.vx;
        dz = hitter.pre.vz;
      }
      // breaking it costs the hitter some momentum; the rest it keeps (it was stopped dead by the fixed body)
      const transferred = r.profile.mass * speed * 1.1 + r.profile.breakImpulse * 0.3;
      const keep = speed > 0 ? Math.max(0, speed - transferred / Math.max(1, hitter.profile.mass)) / speed : 0;
      this.tv.x = hitter.pre.vx * keep;
      this.tv.y = 0;
      this.tv.z = hitter.pre.vz * keep;
      if (hitter.chassis) this.tv.y = Math.min(0, hitter.preY ?? 0);
      hitter.body.setLinvel(this.tv, true);
      // (nor does it keep the spin the solver gave it while the post still stood fast)
      this.tv.x = hitter.chassis ? (hitter.preRx ?? 0) : 0;
      this.tv.y = hitter.pre.w;
      this.tv.z = hitter.chassis ? (hitter.preRz ?? 0) : 0;
      hitter.body.setAngvel(this.tv, true);
      speed *= keep;
      const ev = this.event(hitter, r, r.collider.handle, Math.hypot(hitter.pre.vx, hitter.pre.vz) * (1 - keep), r.load, r.loadX, r.loadY, r.loadZ);
      ev.broke = true;
      if (!hitter.hit || hitter.hit.dv <= ev.dv) {
        hitter.hit = ev;
        hitter.shellHit = undefined;
      }
    } else if (hitter) {
      const v = hitter.body.linvel();
      speed = Math.hypot(v.x, v.z);
    }
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;

    if (hitter) {
      // the hitter rolls on over the foot instead of bulldozing the falling pole along (or squeezing it
      // through a wall): those two never touch again
      let set = this.ignore.get(r.collider.handle);
      if (!set) this.ignore.set(r.collider.handle, (set = new Set()));
      set.add(hitter.collider.handle);
      r.collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
    }
    // knocked over away from the hitter, pivoting about its foot: it turns about ω = up × dir and its
    // centre of mass (at height cy) moves forward at ω·cy
    const { spin, forward, up } = releaseMotion(r.profile, r.load, speed, r.loadY - p.y);
    this.tv.x = uz * spin;
    this.tv.y = 0;
    this.tv.z = -ux * spin;
    r.body.setAngvel(this.tv, true);
    this.tv.x = ux * forward;
    this.tv.y = up;
    this.tv.z = uz * forward;
    r.body.setLinvel(this.tv, true);
    const ev = this.event(r, hitter, hitter?.collider.handle ?? -1, speed, r.load, p.x, p.y + Math.min(r.profile.cy, Math.max(0, r.loadY - p.y)), p.z);
    ev.broke = true;
    r.hit = ev;
  }

  /** vehicles: a velocity change their tyres did not make is a hit */
  private collectHits(): void {
    for (const r of this.planar) {
      if (!r.enabled || r.body.isSleeping()) continue;
      if (r.chassis) this.holdDown(r);
      const v = r.body.linvel(this.sv);
      const dv = Math.hypot(v.x - r.pre.vx, v.z - r.pre.vz, r.chassis ? v.y - (r.preY ?? v.y) : 0);
      if (dv < HIT_DV || (r.hit && r.hit.dv >= dv)) continue;
      // who was it?
      let other: Rec | null = null;
      let otherCol = -1;
      let best = 0;
      let px = 0;
      let py = 0;
      let pz = 0;
      let spread = 0;
      this.world.contactPairsWith(r.collider, (c2) => {
        let imp = 0;
        this.world.contactPair(r.collider, c2, (m) => {
          const k = m.numSolverContacts();
          let manifoldImpulse = 0;
          for (let i = 0; i < m.numContacts(); i++) manifoldImpulse += m.contactImpulse(i);
          if (!k || manifoldImpulse <= imp) return;
          imp = manifoldImpulse;
          if (imp > best) {
            // the middle of the contact patch (a flat hit touches at both corners: the dent goes between them)
            let n = 0;
            let sx = 0;
            let sy = 0;
            let sz = 0;
            let radius2 = 0;
            for (let i = 0; i < k; i++) {
              const pt = m.solverContactPoint(i);
              if (!pt) continue;
              sx += pt.x;
              sy += pt.y;
              sz += pt.z;
              radius2 += pt.x * pt.x + pt.z * pt.z;
              n++;
            }
            if (n) {
              px = sx / n;
              py = sy / n;
              pz = sz / n;
              spread = Math.sqrt(Math.max(0, radius2 / n - px * px - pz * pz));
            }
          }
        });
        if (imp > best) {
          best = imp;
          other = this.byCollider.get(c2.handle) ?? null;
          otherCol = c2.handle;
        }
      });
      if (best <= 0) {
        const p = r.body.translation();
        px = p.x;
        py = p.y + r.profile.cy;
        pz = p.z;
      }
      const o = other as Rec | null;
      if (o && o.profile.kind === 'dynamic' && r.profile.mass > o.profile.mass * 8 && best > 0) {
        // a light thing (a bin pinned against a wall, a cone) never stops a car: it gets shoved aside
        const keep = Math.min(.97,r.profile.mass/(r.profile.mass+o.profile.mass*1.15));
        this.tv.x = r.pre.vx * keep;
        this.tv.y = r.chassis ? Math.min(v.y, Math.max(0, r.preY ?? 0)) : 0;
        this.tv.z = r.pre.vz * keep;
        r.body.setLinvel(this.tv, true);
        this.tv.x = r.chassis ? (r.preRx ?? 0) : 0;
        this.tv.y = r.pre.w;
        this.tv.z = r.chassis ? (r.preRz ?? 0) : 0;
        r.body.setAngvel(this.tv, true);
        continue;
      }
      r.hit = this.event(r, other, otherCol, dv, dv * r.profile.mass, px, py, pz);
      r.shellHit = undefined;
      if (r.profile.planar && best > 0 && dv > 1.2) {
        const p = r.body.translation(this.sp), q = r.body.rotation(this.sq);
        this.q3.set(q.x, q.y, q.z, q.w).invert();
        const local = this.v3.set(px - p.x, py - p.y, pz - p.z).applyQuaternion(this.q3);
        const x = local.x - r.profile.cx, y = local.y - r.profile.cy, z = local.z - r.profile.cz;
        const material = r.hit.otherMaterial;
        const transfer = material === 'soft' || material === 'fabric' ? 0.28 :
          material === 'rubber' || material === 'plastic' ? 0.55 : material === 'wood' ? 0.82 : 1;
        const impulse = this.v3.set(v.x - r.pre.vx, r.chassis ? v.y - (r.preY ?? v.y) : 0, v.z - r.pre.vz)
          .applyQuaternion(this.q3).multiplyScalar(r.profile.mass * transfer);
        r.shellHit = { x, y, z, jx: impulse.x, jy: impulse.y, jz: impulse.z, spread };
      }
    }
  }

  // Refit a rounded convex outline to the crushed perimeter. Vertical averaging
  // keeps small creases off the collision hull and preserves ground clearance.
  private refitShell(r: Rec, shell: VehicleSoftBody): void {
    const { hx, hy, hz, nx, ny, nz, origin, offset } = shell;
    const radius = 0.08;
    const vertices: number[] = [];
    let change = 0;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (x && z && x < nx - 1 && z < nz - 1) continue;
      const i = (x + z * nx * ny) * 3;
      let dx = 0, dz = 0;
      for (let y = 0; y < ny; y++) {
        dx += offset[i + 3 * nx * y] / ny;
        dz += offset[i + 3 * nx * y + 2] / ny;
      }
      change = Math.max(change, Math.abs(dx), Math.abs(dz));
      const ax = Math.max(0.05, hx - radius), az = Math.max(0.05, hz - radius);
      const px = Math.max(-ax, Math.min(ax, origin[i] * ax / hx + dx));
      const pz = Math.max(-az, Math.min(az, origin[i+2] * az / hz + dz));
      const py = Math.max(0.05, hy - radius);
      vertices.push(px, -py, pz, px, py, pz);
    }
    if (change < 0.008 && !r.refitted) return;
    r.collider.setShape(new RAPIER.RoundConvexPolyhedron(Float32Array.from(vertices), null, radius));
    r.refitted = true;
    r.body.recomputeMassPropertiesFromColliders();
  }

  repairShell(id: string): void {
    const r = this.recs.get(id);
    if (!r?.shell) return;
    r.shell = undefined;
    r.shellHit = undefined;
    if (r.refitted) {
      const { hx, hy, hz } = r.profile;
      r.collider.setShape(new RAPIER.RoundCuboid(Math.max(0.05, hx-0.08), Math.max(0.05, hy-0.08), Math.max(0.05, hz-0.08), 0.08));
      r.body.recomputeMassPropertiesFromColliders();
      r.refitted = false;
    }
  }

  private kindOf(r: Rec): ImpactKind {
    return r.driven ? 'player' : r.role === 'traffic' ? 'traffic' : r.role === 'vehicle' ? 'vehicle' : 'prop';
  }

  private event(self: Rec, other: Rec | null, otherCol: number, dv: number, impulse: number, x: number, y: number, z: number): ImpactEvent {
    const otherId = other?.id ?? this.colliderOwner.get(otherCol) ?? null;
    return {
      id: self.id,
      kind: this.kindOf(self),
      otherId,
      otherKind: other ? this.kindOf(other) : otherCol >= 0 ? 'static' : null,
      dv,
      impulse,
      x,
      y,
      z,
      material: self.profile.material,
      otherMaterial: other?.profile.material ?? 'stone',
      mass: self.profile.mass,
    };
  }

  private emit(): void {
    for (const r of this.recs.values()) {
      const e = r.hit;
      if (!e) continue;
      if (!r.broken && r.profile.kind === 'dynamic' && r.profile.material === 'glass' && e.dv > MATERIALS.glass.fractureSpeed && r.holder) {
        e.broke = r.displaced = r.broken = true;
        r.holder.visible = false;
        r.body.setEnabled(false);
        r.enabled = false;
        if (r.box) r.box.y0 = r.box.y1 = -100;
      }
      r.hit = null;
      for (const fn of this.impacts) {
        try {
          fn(e);
        } catch (err) {
          console.error('impact listener failed', err);
        }
      }
    }
  }

  /** the holders of moving bodies follow them; the walk world's boxes too */
  private writeBack(): void {
    this.world.forEachActiveRigidBody((b) => {
      const r = this.byBody.get(b.handle);
      if (!r || !r.holder) return;
      if (r.box) this.updateBox(r);
      if (r.driven || r.role === 'traffic') return;
      const p = b.translation(this.sp);
      const q = b.rotation(this.sq);
      this.v3.set(p.x, p.y, p.z);
      this.q3.set(q.x, q.y, q.z, q.w);
      const h = r.holder;
      if (r.parentInv) {
        this.m4.compose(this.v3, this.q3, this.one).premultiply(r.parentInv);
        this.m4.decompose(h.position, h.quaternion, this.v3);
      } else if (r.profile.planar) {
        // a pure turn about +Y: keep the Euler angles clean whatever their order (vehicles use 'YXZ')
        h.position.copy(this.v3);
        h.rotation.set(0, yawOfQuat(q.x, q.y, q.z, q.w), 0);
      } else {
        h.position.copy(this.v3);
        h.quaternion.copy(this.q3);
      }
      h.userData.streetPose?.(false);
      if (this.terrain && r.displaced && !r.profile.planar) {
        const water = this.terrain.waterAt(p.x, p.z);
        if (water && p.y < water.level) this.afloat.set(r, { level: water.level, density: WATER_DENSITY[r.profile.material] });
        else this.afloat.delete(r);
      }
      r.wx = h.position.x;
      r.wz = h.position.z;
      if (!r.displaced && (h.position.distanceToSquared(r.homePos) > 0.03 * 0.03 || h.quaternion.angleTo(r.homeQuat) > 0.04)) r.displaced = true;
    });
  }

  private updateBox(r: Rec): void {
    const box = r.box!;
    const pr = r.profile;
    const p = r.body.translation(this.bp);
    const q = r.body.rotation(this.bq);
    projectBox(p, q, r.he, r.c, this.plan);
    box.x = this.plan.x;
    box.y = this.plan.y;
    box.hw = this.plan.hw;
    box.hd = this.plan.hd;
    box.rotation = this.plan.rotation;
    // vehicles keep their full height (their collider floats above the ground)
    box.y0 = pr.kind === 'vehicle' ? p.y : this.plan.y0;
    box.y1 = this.plan.y1;
  }

  private resetFarAway(walker: WalkerBody): void {
    for (const r of this.recs.values()) {
      if (r.holder?.userData.streetPose || !r.displaced || r.driven || r.role === 'traffic') continue;
      const p = r.body.translation();
      const far = Math.hypot(p.x - walker.x, p.z - walker.z) > AWAY_DIST && Math.hypot(r.worldPos.x - walker.x, r.worldPos.z - walker.z) > AWAY_DIST;
      r.away = far ? r.away + 1 : 0;
      if (r.away > AWAY_RESET) this.resetRec(r);
    }
  }

  private resetRec(r: Rec): void {
    r.away = 0;
    if (r.profile.kind === 'anchored' && !r.standing) {
      r.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
      r.standing = true;
    }
    if (r.broken && r.profile.material === 'glass' && r.holder) {
      r.holder.visible = true;
      r.body.setEnabled(true);
      r.enabled = true;
    }
    r.broken = false;
    r.body.setTranslation(r.worldPos, false);
    r.body.setRotation(r.worldQuat, false);
    if (!r.standing) {
      r.body.setLinvel(this.zero, false);
      r.body.setAngvel(this.zero, false);
      r.body.wakeUp();
      this.settle.push(r);
    }
    r.y = r.worldPos.y;
    this.restoreHolder(r);
    if (r.box) this.updateBox(r);
  }

  private restoreHolder(r: Rec): void {
    r.displaced = false;
    const h = r.holder;
    if (!h) return;
    if (r.broken && r.profile.material === 'glass') h.visible = true;
    h.position.copy(r.homePos);
    h.quaternion.copy(r.homeQuat);
    h.userData.streetPose?.(true);
    r.wx = h.position.x;
    r.wz = h.position.z;
  }

  resetAll(): void {
    for (const r of this.recs.values()) {
      this.repairShell(r.id);
      if (r.role === 'traffic' || r.driven) continue;
      this.resetRec(r);
    }
  }

  /** `failed`: the engine itself broke down (physicsFailure): the vehicles stay where they are, and there is nothing to free. */
  dispose(failed = false): void {
    for (const r of this.recs.values()) if (r.role !== 'traffic' && !(failed && r.role === 'vehicle')) this.restoreHolder(r);
    this.recs.clear();
    this.recsVersion++;
    this.synced.list = null;
    this.byBody.clear();
    this.byCollider.clear();
    this.planar = [];
    this.boxColliders.clear();
    this.impacts.clear();
    if (failed) return;
    this.world.free();
    this.queue.free();
  }
}

interface BoxEntry {
  col: Collider;
  x: number;
  y: number;
  r: number;
  stamp: number;
}

const r3 = (v: number) => Math.round(v * 1000);
const boxKey = (b: WalkBox) => `${b.id ?? ''}|${r3(b.x)}|${r3(b.y)}|${r3(b.hw)}|${r3(b.hd)}|${r3(b.rotation)}|${r3(b.y0)}|${r3(b.y1)}`;

/** Content of the walk world's walls, floors and raised ground (rebuild the fixed colliders only when it changes). */
function staticKey(w: WalkWorld): string {
  const parts: number[] = [];
  for (const wall of w.walls) if (wall.openY === undefined) parts.push(r3(wall.a.x), r3(wall.a.y), r3(wall.b.x), r3(wall.b.y), r3(wall.half), r3(wall.y0), r3(wall.y1));
  parts.push(-1);
  for (const f of w.floors) for (const lv of f.levels) {
    parts.push(r3(lv.y));
    for (const poly of lv.rooms) for (const p of poly) parts.push(r3(p.x), r3(p.y));
    for (const poly of lv.decks ?? []) for (const p of poly) parts.push(r3(p.x), r3(p.y));
  }
  parts.push(-2);
  for (const r of w.raised ?? []) parts.push(...r.map(r3));
  return parts.join(',') + JSON.stringify(w.surfaces?.map(s => [s.x,s.y,s.y0,s.rotation,s.hw,s.hd,s.top,s.profileX,s.profileZ,s.id]));
}

function isIdentity(m: THREE.Matrix4): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(e[i] - (i % 5 === 0 ? 1 : 0)) > 1e-9) return false;
  return true;
}

export type { PhysMaterial };
