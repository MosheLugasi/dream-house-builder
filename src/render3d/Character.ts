import * as THREE from 'three';

import {
  DEFAULT_LOOK,
  type Activity,
  type BodyBuildStyle,
  type BodyType,
  type CharacterLook,
  type CharacterMotion,
  type Gesture,
  type HairStyle,
  type LegacyLook,
  type Pose,
  type VehicleRig,
  type Prop,
} from './characterTypes';
import { useQualityInfo } from '../store/quality';
import { Animator } from './character/animator';
import { type BodyBuild, acquireBuild, releaseBuild } from './character/assemble';
import { B, BONE_COUNT, SLOTS } from './character/builder';
import { acquireMaterials, releaseMaterials } from './character/materials';
import { humanData, humanTextures, preloadHumans } from './character/human/asset';
import { type HumanBuild, releaseHuman } from './character/human/build';
import { takeHuman } from './character/human/service';
import { acquireHumanMaterials, releaseHumanMaterials } from './character/human/materials';
import { type PropParts, buildProp, disposeProp } from './character/props';
import { specOf } from './character/spec';
import { FACE_COUNT, SHOE_STYLE_OPTIONS, modestLook } from './character/options';
import { bodyShadows } from './character/bodyShadows';
import { indoorView } from './render/indoorView';

export { DEFAULT_LOOK } from './characterTypes';
export type { Activity, BodyBuildStyle, CharacterLook, CharacterMotion, Gesture, HairStyle, LegacyLook, Pose, Prop, VehicleRig } from './characterTypes';

const HAIR_STYLES: HairStyle[] = ['ponytail', 'short', 'long', 'bun', 'curly', 'braids', 'bald', 'bob', 'buzz'];
const BUILD_STYLES: BodyBuildStyle[] = ['regular', 'slim', 'heavy', 'athletic'];
/** face shapes of the realistic bodies (`CharacterLook.face`) */
const FACE_SHAPES = FACE_COUNT;

/** Realistic bodies not built yet cost tens of milliseconds: at most one such build per this many ms. */
let heavyGapMs = 150;
let lastHeavy = -Infinity;

/** Tools / tests: minimum time between two new realistic bodies (default 150 ms; 0 = build at once). */
export function setRealisticBuildGap(ms: number): void {
  heavyGapMs = ms;
}
/** characters that swapped their mesh this frame (the engine prepares their shaders before drawing them) */
const remade = new Set<THREE.Object3D>();
/** level of detail distances (m) for the realistic bodies, before the camera's zoom */
const LOD_NEAR = 6;
const LOD_FAR = 16;
const hasDom = typeof document !== 'undefined';

/**
 * Accept any saved / legacy appearance and return a complete `CharacterLook`.
 * The legacy shape is `{ height, skin, hair, shirt, pants, shoes, longHair, hairStyle?, skirt?, glasses? }`.
 */
export function normalizeLook(input: Partial<CharacterLook> | Partial<LegacyLook> | null | undefined): CharacterLook {
  if (!input || typeof input !== 'object') return { ...DEFAULT_LOOK };
  const any = input as Partial<CharacterLook> & Partial<LegacyLook>;
  // saved legacy data may have been merged over the new defaults: legacy keys win then
  const legacy = 'shirt' in any || 'pants' in any || 'longHair' in any;
  if (typeof any.body === 'string' && !legacy) {
    // (styles no longer offered, e.g. shorts, become their modest equivalent)
    const look = modestLook({ ...DEFAULT_LOOK, ...(any as Partial<CharacterLook>) });
    if (!HAIR_STYLES.includes(look.hairStyle)) look.hairStyle = DEFAULT_LOOK.hairStyle;
    // the realistic body's figure and face (optional: dropped when unknown)
    if (look.build !== undefined && !BUILD_STYLES.includes(look.build)) delete look.build;
    if (look.shoeStyle !== undefined && !SHOE_STYLE_OPTIONS.some((o) => o.id === look.shoeStyle)) delete look.shoeStyle;
    if (look.face !== undefined) {
      if (typeof look.face === 'number' && Number.isFinite(look.face)) look.face = Math.max(0, Math.min(FACE_SHAPES - 1, Math.round(look.face)));
      else delete look.face;
    }
    return look;
  }
  const hairStyle: HairStyle = any.hairStyle && HAIR_STYLES.includes(any.hairStyle) ? any.hairStyle : any.longHair === false ? 'short' : 'ponytail';
  const height = typeof any.height === 'number' && Number.isFinite(any.height) ? THREE.MathUtils.clamp(any.height, 1.0, 2.1) : undefined;
  const feminine = !!any.skirt || hairStyle === 'ponytail' || hairStyle === 'long' || hairStyle === 'bun' || hairStyle === 'braids';
  const child = height === undefined || height < 1.56;
  const body: BodyType = child ? (feminine ? 'girl' : 'boy') : feminine ? 'woman' : 'man';
  const look: CharacterLook = {
    body,
    skin: any.skin ?? DEFAULT_LOOK.skin,
    hair: any.hair ?? DEFAULT_LOOK.hair,
    hairStyle,
    top: any.shirt ?? DEFAULT_LOOK.top,
    topStyle: 'tshirt',
    bottom: any.pants ?? DEFAULT_LOOK.bottom,
    bottomStyle: any.skirt ? 'skirt' : 'pants',
    shoes: any.shoes ?? DEFAULT_LOOK.shoes,
    accessory: any.glasses ? 'glasses' : 'none',
  };
  if (height !== undefined) look.height = height;
  return modestLook(look);
}


/**
 * A procedurally built, skinned and animated person. Origin at the feet, facing +Z.
 *
 * One `SkinnedMesh` (≤ 9 material groups) over a 30-bone rig. Geometry is cached per body type + styles and
 * materials per colour, so many characters (neighbours) stay cheap. See `character/animator.ts` for the motion.
 */
export class Character {
  readonly root = new THREE.Group();
  /** eye level above the feet when standing */
  eyeHeight = 1.3;
  /** called at every heel strike while walking / running (for footstep sounds) */
  onFootstep?: (foot: 'left' | 'right') => void;
  /** extra vertical offset of the body applied by the game (jumps, trampolines, standing on equipment) */
  lift = 0;

  private look: CharacterLook;
  /** the look the current mesh and materials were made for (`look` may be newer while its body is being built) */
  private builtLook!: CharacterLook;
  private build!: BodyBuild | HumanBuild;
  /** the realistic body in use (null: the procedural one) */
  private human: HumanBuild | null = null;
  private lod = 0;
  private lodFrame = -1;
  /**
   * The body being replaced, kept on screen (following the new body's pose) until the new one is drawn: a new
   * mesh waits on the shader warm-up's hidden layer while its programs compile (render/ShaderWarmup.ts).
   */
  private leaving: { mesh: THREE.SkinnedMesh; bones: THREE.Bone[]; rest: Float32Array; frames: number; release: () => void } | null = null;
  private mesh!: THREE.SkinnedMesh;
  /** carries `lift`, the flip rotation and the height scale */
  private rig = new THREE.Group();
  private bones: THREE.Bone[] = [];
  private anim!: Animator;
  private scale = 1;
  private prop: Prop = 'none';
  private propParts: PropParts = { right: null, left: null, chest: null };
  private disposed = false;

  constructor(look: CharacterLook | LegacyLook = DEFAULT_LOOK) {
    this.look = normalizeLook(look);
    this.root.name = 'character';
    this.root.add(this.rig);
    this.rebuild();
  }

  /** hold on to a handlebar while standing (kick scooter) */
  get reach(): boolean {
    return this.anim.reach;
  }
  set reach(v: boolean) {
    this.anim.reach = v;
  }

  /** 0..1 position in the walk cycle (0 = left heel strike, 0.5 = right heel strike) */
  get gaitPhase(): number {
    return this.anim.gaitPhase;
  }

  /**
   * Optional: crank angle (radians) of the bicycle being ridden, so the feet follow the real pedals.
   * Leave `null` to let the character pedal in proportion to its speed.
   */
  get pedalAngle(): number | null {
    return this.anim.pedalAngle;
  }
  set pedalAngle(a: number | null) {
    this.anim.pedalAngle = a;
  }

  getLook(): CharacterLook {
    return { ...this.look };
  }

  /** Rebuild the appearance in place (same `root`, motion state kept). Legacy looks are converted. */
  setLook(look: CharacterLook | LegacyLook): void {
    this.look = normalizeLook(look);
    // a realistic body keeps showing until the new one has been built (no procedural flash in between)
    if (this.human && humanData()) {
      const hb = takeHuman(this.look, this.canBuild());
      if (!hb) return;
      this.teardown();
      this.rebuild(hb);
      return;
    }
    this.teardown();
    this.rebuild();
  }

  /**
   * `rig` (vehicles): where the hands hold on and the feet rest, root-local meters – the steering
   * wheel of a car ('sit'), the grips and pegs of a motorcycle ('moto'). Every call replaces it.
   */
  setPose(pose: Pose, seatHeight = 0.45, rig?: VehicleRig): void {
    this.anim.pose = pose;
    this.anim.seatHeight = seatHeight / this.scale;
    const sc = (p: { x: number; y: number; z: number } | null | undefined) => (p ? { x: p.x / this.scale, y: p.y / this.scale, z: p.z / this.scale } : null);
    this.anim.rig = rig ? { grip: sc(rig.grip), pegs: sc(rig.pegs) } : {};
  }

  getPose(): Pose {
    return this.anim.pose;
  }

  getActivity(): Activity {
    return this.anim.activity;
  }

  /** Start an activity (one-shot ones return to the previous looping activity afterwards). */
  setActivity(a: Activity): void {
    this.anim.setActivity(a);
  }

  /** trigger a hit (instrument key, drum…) on a side: -1 right, 1 left, 0 both */
  strike(side = 0): void {
    this.anim.strike(side);
  }

  /** One-shot upper-body animation blended over the current pose. */
  gesture(g: Gesture): void {
    this.anim.gesture(g);
  }

  /** world position of the right hand (palm) */
  handWorld(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.bones[B.handR].localToWorld(out.set(0.02, -0.07 * (this.build.spec.hand / 0.186), 0));
  }

  /** world position of the middle of the head */
  headWorld(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    const u = this.build.spec.headH;
    return this.bones[B.head].localToWorld(out.set(0, 0.36 * u, 0.07 * u));
  }

  setProp(p: Prop): void {
    this.prop = p;
    disposeProp(this.propParts);
    const s = this.build.spec;
    const k = s.H / 1.78;
    const chestFront = s.torso[6][2] + 0.01 * k;
    const parts = buildProp(p, k, chestFront);
    const u = s.hand / 0.186;
    for (const [obj, bone, side] of [[parts.right, B.handR, -1], [parts.left, B.handL, 1]] as [THREE.Object3D | null, number, number][]) {
      if (!obj) continue;
      // grip frame → hand bone: up = thumb side (+Z), forward = along the fingers (−Y); the grip is in front of the palm
      const holder = new THREE.Group();
      holder.position.set(-side * 0.03 * u, -0.078 * u, 0.004 * u);
      holder.rotation.x = Math.PI / 2;
      // the left hand mirrors the right one
      if (side > 0) holder.scale.x = -1;
      holder.add(obj);
      this.bones[bone].add(holder);
      if (obj === parts.right) parts.right = holder;
      else parts.left = holder;
    }
    if (parts.chest) this.bones[B.chest].add(parts.chest);
    this.propParts = parts;
  }

  getProp(): Prop {
    return this.prop;
  }

  /**
   * Advance the animation. `speed` in m/s (0 = idle). `motion` is optional: without it, jumps are derived
   * from `lift` while the activity is 'jump' / 'bounce' / 'flip'.
   */
  update(dt: number, speed: number, motion?: CharacterMotion): void {
    // switch to the realistic body once it has been built (or back, when switched off), or to a new look's body
    if (humanData()) {
      if (!this.human || this.builtLook !== this.look) {
        const hb = takeHuman(this.look, this.canBuild());
        if (hb) {
          this.teardown(true);
          this.rebuild(hb);
        }
      }
    } else if (this.human) {
      this.teardown(true);
      this.rebuild();
    }
    const sc = this.scale;
    this.anim.lift = this.lift / sc;
    const action = motion?.action;
    if (action?.kind === 'cross' && sc !== 1) {
      motion = { ...motion, action: { ...action, railY: action.railY / sc, railZ: action.railZ / sc } };
    }
    this.anim.update(dt, speed / sc, motion);
    if (this.leaving) this.followLeaving();
    // lift + flip (about the middle of the body)
    const flip = this.anim.flipAngle;
    const rig = this.rig;
    if (flip !== 0) {
      const c = this.build.spec.hipY * sc;
      rig.rotation.x = flip;
      rig.position.set(0, this.lift + c - Math.cos(flip) * c, -Math.sin(flip) * c);
    } else {
      rig.rotation.x = 0;
      rig.position.set(0, this.lift, 0);
    }
  }

  /** Triangles / material groups of the current look (for budgets and debugging). */
  get stats(): { triangles: number; drawCalls: number; bones: number; height: number; realistic: boolean; lod: number } {
    const h = this.human;
    return {
      triangles: h ? h.triangles[this.lod] : (this.build as BodyBuild).triangles,
      drawCalls: this.mesh.geometry.groups.length,
      bones: BONE_COUNT,
      height: this.build.spec.H * this.scale,
      realistic: !!h,
      lod: this.lod,
    };
  }

  /** The realistic body is in use (else the procedural one, until the realistic data has loaded). */
  get realistic(): boolean {
    return this.human !== null;
  }

  /** Some character swapped its mesh since the last call (the engine then prepares the new shaders at once). */
  static takeMeshChanges(): boolean {
    const c = remade.size > 0;
    remade.clear();
    return c;
  }

  /**
   * The roots of the characters that swapped their mesh since the last call: the engine prepares just
   * their shaders at once (a look at each one's own few objects, not a walk over the whole city).
   */
  static takeRemade(): THREE.Object3D[] {
    if (!remade.size) return [];
    const r = [...remade];
    remade.clear();
    return r;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    remade.delete(this.root);
    disposeProp(this.propParts);
    this.teardown();
    this.dropLeaving();
  }

  /** Take the body down (`keepVisible`: leave it on screen until its successor is drawn, see `leaving`). */
  private teardown(keepVisible = false): void {
    const look = this.builtLook;
    if (!this.mesh) return;
    disposeProp(this.propParts);
    this.propParts = { right: null, left: null, chest: null };
    const mesh = this.mesh;
    const human = this.human;
    const build = this.build;
    this.human = null;
    const release = () => {
      mesh.parent?.remove(mesh);
      bodyShadows.remove(mesh);
      mesh.skeleton.dispose();
      if (human) {
        releaseHumanMaterials(look, human.mats);
        releaseHuman(human);
      } else {
        releaseBuild(build as BodyBuild);
        releaseMaterials(look);
      }
    };
    this.dropLeaving();
    // (its level of detail no longer changes)
    mesh.onBeforeRender = () => {};
    if (keepVisible) this.leaving = { mesh, bones: this.bones, rest: build.rest, frames: 0, release };
    else release();
  }

  private dropLeaving(): void {
    this.leaving?.release();
    this.leaving = null;
  }

  /** The old body mirrors the new one's pose until the new one is on screen (no frames without a body). */
  private followLeaving(): void {
    const l = this.leaving!;
    l.frames++;
    // (layer 31 = waiting for its shaders, see render/ShaderWarmup.ts; nothing else uses it)
    const waiting = this.mesh.layers.mask >>> 0 === (1 << 31) >>> 0;
    if ((l.frames > 2 && !waiting) || l.frames > 900) {
      this.dropLeaving();
      return;
    }
    const rest = this.build.rest;
    for (let i = 0; i < l.bones.length && i < this.bones.length; i++) l.bones[i].quaternion.copy(this.bones[i].quaternion);
    const h = this.bones[0].position;
    l.bones[0].position.set(l.rest[0] + h.x - rest[0], l.rest[1] + h.y - rest[1], l.rest[2] + h.z - rest[2]);
  }

  /** without a worker: a realistic body may be built on this thread now (at most one every `heavyGapMs`) */
  private canBuild(): boolean {
    const now = performance.now();
    if (now - lastHeavy < heavyGapMs) return false;
    lastHeavy = now;
    return true;
  }

  /** Make the mesh for `look`: the realistic body `hb` if given / ready, else the procedural one (for now). */
  private rebuild(hb: HumanBuild | null = null): void {
    const data = humanData();
    if (!data && hasDom) void preloadHumans();
    remade.add(this.root);
    this.builtLook = this.look;
    hb ??= data ? takeHuman(this.look, this.canBuild()) : null;
    if (hb) {
      this.rebuildHuman(hb);
      return;
    }
    const bb = acquireBuild(this.look);
    this.build = bb;
    const all = acquireMaterials(this.look);
    // one material per slot, in group order
    const mats = SLOTS.map((_, i) => all[i]);
    const { bones, inverses } = this.makeBones(bb);
    const mesh = new THREE.SkinnedMesh(bb.geometry, mats);
    this.finish(mesh, bones, inverses, bb);
  }

  /** the realistic body: one skinned mesh, its level of detail chosen by the distance to the camera */
  private rebuildHuman(hb: HumanBuild): void {
    this.human = hb;
    this.build = hb;
    const mats = acquireHumanMaterials(this.look, hb.mats);
    const { bones, inverses } = this.makeBones(hb);
    this.lod = 0;
    const mesh = new THREE.SkinnedMesh(hb.lods[0], mats);
    mesh.onBeforeRender = (renderer, _scene, camera) => this.pickLod(renderer, camera);
    this.finish(mesh, bones, inverses, hb);
  }

  /** choose the level of detail for the next frame (by the distance to the camera, zoom and device tier) */
  private pickLod(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    const frame = renderer.info.render.frame;
    const h = this.human;
    if (frame === this.lodFrame || !h) return;
    this.lodFrame = frame;
    const e = this.mesh.matrixWorld.elements;
    const c = camera.matrixWorld.elements;
    let d = Math.hypot(e[12] - c[12], e[13] - c[13], e[14] - c[14]);
    const cam = camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera) d *= cam.fov / 50 / (cam.zoom || 1);
    d /= this.scale;
    if (!humanTextures.skin) d *= 1.5;
    // the low preset (weak devices) takes the lighter levels sooner
    if (useQualityInfo.getState().preset === 'low') d *= 1.7;
    // a little hysteresis keeps the level from flickering at the boundary
    const cur = this.lod;
    const near = LOD_NEAR * (cur === 0 ? 1.1 : 0.95);
    const far = LOD_FAR * (cur <= 1 ? 1.1 : 0.95);
    const lod = d < near ? 0 : d < far ? 1 : 2;
    if (lod !== cur) {
      this.lod = lod;
      this.mesh.geometry = h.lods[lod];
    }
  }

  private makeBones(bb: { rest: Float32Array; parents: Int8Array }): { bones: THREE.Bone[]; inverses: THREE.Matrix4[] } {
    const bones: THREE.Bone[] = [];
    const inverses: THREE.Matrix4[] = [];
    for (let i = 0; i < BONE_COUNT; i++) {
      const bone = new THREE.Bone();
      const p = bb.parents[i];
      const x = bb.rest[i * 3];
      const y = bb.rest[i * 3 + 1];
      const z = bb.rest[i * 3 + 2];
      if (p >= 0) {
        bone.position.set(x - bb.rest[p * 3], y - bb.rest[p * 3 + 1], z - bb.rest[p * 3 + 2]);
        bones[p].add(bone);
      } else bone.position.set(x, y, z);
      bones.push(bone);
      inverses.push(new THREE.Matrix4().makeTranslation(-x, -y, -z));
    }
    return { bones, inverses };
  }

  private finish(mesh: THREE.SkinnedMesh, bones: THREE.Bone[], inverses: THREE.Matrix4[], bb: BodyBuild | HumanBuild): void {
    const geometry = mesh.geometry;
    mesh.name = 'character-body';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bodyShadows.add(mesh);
    mesh.add(bones[0]);
    mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    // the pose changes every frame: keep the generous static bounds of the geometry
    mesh.boundingSphere = geometry.boundingSphere!.clone();
    mesh.boundingBox = geometry.boundingBox!.clone();
    // (behind the walls of the room the camera is in: up to nine draw calls each)
    mesh.intersectsFrustum = function (frustum) {
      const e = this.matrixWorld.elements;
      if (indoorView.listing && !indoorView.sees(e[12], e[13] + 0.9, e[14], 1.6)) return false;
      return THREE.SkinnedMesh.prototype.intersectsFrustum.call(this, frustum);
    };
    // optional stature: scale the body type uniformly
    const h = this.look.height;
    this.scale = h && Number.isFinite(h) ? THREE.MathUtils.clamp(h / bb.spec.H, 0.7, 1.35) : 1;
    this.rig.scale.setScalar(this.scale);
    this.rig.add(mesh);
    this.mesh = mesh;
    this.bones = bones;
    this.eyeHeight = bb.eyeHeight * this.scale;
    if (this.anim) {
      // seat heights are stored in unscaled body units
      const seat = this.anim.seatHeight;
      this.anim.rebind(bones, bb);
      this.anim.seatHeight = seat;
    } else {
      this.anim = new Animator(bones, bb);
      this.anim.onFootstep = (foot) => this.onFootstep?.(foot);
    }
    if (this.prop !== 'none') this.setProp(this.prop);
    // show a sensible pose even before the first update
    this.anim.update(0, 0);
  }
}

/** Natural stature (meters) of a body type. */
export function bodyHeight(body: BodyType): number {
  return specOf(body).H;
}

