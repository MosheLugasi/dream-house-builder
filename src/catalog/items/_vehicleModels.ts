/**
 * Photographic vehicle models (glTF, `public/assets/vehicles/`, CC0 – see `public/assets/CREDITS.md`)
 * and the lamps / part tags every car-like vehicle shares.
 *
 * `build()` has to stay synchronous, so a model vehicle is assembled like this:
 *  - the wheel pivots (`WheelPart`s) are created at once at the model's real axle positions, so whoever
 *    drives the vehicle keeps valid wheel references when the model arrives;
 *  - until the GLB is parsed (and always in Node / the unit tests) the procedural vehicle is shown, scaled
 *    to the model's footprint (its lamps already work);
 *  - then the shared, parsed geometry is attached (one Mesh per material and part, cheap per instance)
 *    with the game's own materials: recolourable clear-coat paint with metallic flakes, tinted glass,
 *    chrome, rubber, emissive lamps. Far away a lighter level of detail (`-lo.glb`) takes over.
 *    `root.userData.ready` resolves once the final look is in place (thumbnails wait for it).
 * Models without a cabin get a procedural one (seats in the `seats` colour, steering wheel, dash).
 *
 * Lamps (all emissive, no light sources): `root.userData.vehicleLights.set(...)` drives brake, reverse,
 * head lamps and smashed lamps; without calls a vehicle derives them itself (night from the sky, braking
 * and reversing from how its wheels turn).
 */
import * as THREE from 'three';
import type { BeaconRuntime, VehicleLightState, VehicleLights, VehiclePart, WheelPart } from '../types';
import { Kit, M } from '../kit';
import { applySoon, hasDom, loadGLB, placeOf, preloadAhead } from '../../assets/loader';
import { PRIORITY } from '../../assets/downloads';
import { VM, carSeat, mountWheel, paintUV, plate, roadWheel, staticPart, steeringWheel, type WheelSpec } from './_vehicleParts';

type Colors = Record<string, string>;

/** A number plate of a model vehicle: centre height / z, facing +Z ('front') or -Z ('rear'). */
export interface PlateSpot {
  dir: 'front' | 'rear';
  y: number;
  z: number;
  w: number;
  h: number;
}

export interface CarModel {
  /** GLB base name under `assets/vehicles/` (`<file>.glb` and the far LOD `<file>-lo.glb`; no hyphens) */
  file: string;
  /** wheel centres: ±x (front axle), front / rear z; tyre radius (the GLB's `vehicle` extras) */
  wheelX: number;
  zf: number;
  zr: number;
  radius: number;
  /** rear axle when it differs: ±x of the (outer) rear wheels, rear tyre radius */
  wheelXRear?: number;
  radiusRear?: number;
  plates: PlateSpot[];
  plateText: string;
  /** procedural cabin (seats, steering wheel, dash, floor) in model coordinates – for models without one */
  interior?(k: Kit, c: Colors): void;
  /** per-vehicle additions (light bars, lettering, roof signs) – always drawn, whatever the level of detail */
  extras?(k: Kit, c: Colors, lamps: VehicleLamps): void;
  /** colours of the extra paint materials (`Paint2`, `Paint3`): a colour slot name or a colour */
  paints?: Record<string, string>;
  /** emergency lamp colours (beacon materials `beaconA` / `beaconB` of the model, and `extras` light bars) */
  beacon?: [string, string];
}

export interface CarFallback {
  /** cache key of the procedural body (colours are appended) */
  key: string;
  statics: () => THREE.Object3D;
  wheel: WheelSpec;
  rimMat: THREE.Material;
}

/* ------------------------------------------------------------------ loading */

interface Part {
  geo: THREE.BufferGeometry;
  mat: string;
  matrix: THREE.Matrix4;
  part?: VehiclePart;
}
interface ModelParts {
  body: Part[];
  wheel: Part[];
  wheelRear: Part[];
}
interface Loaded {
  hi: ModelParts;
  lo: ModelParts | null;
}

const loaded = new Map<string, Loaded>();
const loading = new Map<string, Promise<Loaded>>();
const uvDone = new WeakSet<THREE.BufferGeometry>();

function partsOf(scene: THREE.Object3D): ModelParts {
  scene.updateMatrixWorld(true);
  const collect = (name: string): Part[] => {
    const out: Part[] = [];
    scene.getObjectByName(name)?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material).name.replace(/\.\d+$/, '');
      // the converter stores the part on the node (`extras.vehiclePart`, which glTF loads into userData)
      let part: VehiclePart | undefined;
      for (let p: THREE.Object3D | null = m; p && !part; p = p.parent) part = p.userData.vehiclePart as VehiclePart | undefined;
      // world-scale UVs for the paint flakes (once per shared geometry)
      if (/^Paint/.test(mat) && !uvDone.has(m.geometry)) {
        paintUV(m.geometry, m.matrixWorld);
        uvDone.add(m.geometry);
      }
      out.push({ geo: m.geometry, mat, matrix: m.matrixWorld.clone(), part });
    });
    return out;
  };
  return { body: collect('body'), wheel: collect('wheel'), wheelRear: collect('wheelRear') };
}

const needed = new Set<string>();

/**
 * Load (once) both levels of detail of a vehicle model. `ahead`: fetched ahead of need (see
 * `preloadAhead`); a later call without it moves the downloads forward.
 */
export function loadCarModel(file: string, ahead = false): Promise<Loaded> {
  let p = loading.get(file);
  if (!ahead && !needed.has(file)) {
    needed.add(file);
    if (p) for (const f of [file, `${file}-lo`]) void loadGLB(`vehicles/${f}.glb`).catch(() => undefined);
  }
  if (!p) {
    const prio = ahead ? PRIORITY.ahead : undefined;
    p = loadGLB(`vehicles/${file}.glb`, prio).then(async (hi) => {
      const lo = await loadGLB(`vehicles/${file}-lo.glb`, needed.has(file) ? undefined : prio).catch(() => null);
      const res: Loaded = { hi: partsOf(hi.scene), lo: lo ? partsOf(lo.scene) : null };
      if (!res.hi.body.length || !res.hi.wheel.length) throw new Error(`vehicle model ${file}: no body / wheel`);
      loaded.set(file, res);
      return res;
    });
    p.catch(() => undefined);
    loading.set(file, p);
  }
  return p;
}

/**
 * Download the vehicle models ahead of need once the page is idle (catalog thumbnails then show them):
 * after everything else, and on a slow connection only when a vehicle needs its model.
 */
export function preloadCarModels(files: string[]): void {
  preloadAhead(() => files.forEach((f) => void loadCarModel(f, true).catch(() => undefined)));
}

/* ------------------------------------------------------------------ lamps */

/** Per-vehicle lamp materials (cloned for each vehicle: each one lights up on its own). */
export interface VehicleLamps {
  head: THREE.MeshPhysicalMaterial;
  tail: THREE.MeshPhysicalMaterial;
  reverse: THREE.MeshPhysicalMaterial;
  /** emergency lamps (absent without `beacon` colours) */
  beaconA?: THREE.MeshPhysicalMaterial;
  beaconB?: THREE.MeshPhysicalMaterial;
}

function beaconMat(color: string): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color).multiplyScalar(0.55),
    emissive: color,
    emissiveIntensity: 0.05,
    roughness: 0.15,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
  });
  m.name = 'vehicle|beacon';
  return m;
}

/**
 * Lamp materials for one vehicle: head / tail / reversing lamps and, with `beacon` colours, emergency
 * lamps. Use them on meshes made per instance (not in a `staticPart`), then call `driveLamps`.
 */
export function vehicleLamps(beacon?: [string, string]): VehicleLamps {
  const l: VehicleLamps = { head: VM.headUnit().clone(), tail: VM.tailUnit().clone(), reverse: VM.reverseUnit().clone() };
  if (beacon) {
    l.beaconA = beaconMat(beacon[0]);
    l.beaconB = beaconMat(beacon[1]);
  }
  // owned by this one vehicle (whoever removes it for good may dispose them; the rest is shared)
  for (const m of [l.head, l.tail, l.reverse, l.beaconA, l.beaconB]) if (m) m.userData.instanceOwned = true;
  return l;
}

/** Night factor of the scene the vehicle is drawn in: the sky's star field fades in with the night. */
const nightCache = new WeakMap<THREE.Object3D, THREE.Points | null>();
function sceneNight(scene: THREE.Object3D): number {
  let stars = nightCache.get(scene);
  if (stars === undefined) {
    stars = null;
    for (const o of scene.children) {
      if ((o as THREE.Points).isPoints && o.renderOrder === -5) stars = o as THREE.Points;
    }
    nightCache.set(scene, stars);
  }
  if (!stars) return 0;
  return stars.visible ? Math.min(1, (stars.material as THREE.PointsMaterial).opacity / 0.95) : 0;
}

/**
 * A `vehicleLights.set` call rules the lamps for this long (s) and for at least this many lamp updates (slow
 * frames), then the vehicle drives them itself again.
 */
const EXTERNAL_HOLD = 0.5;
const EXTERNAL_FRAMES = 3;

/** The `userData.vehicleLights` of a vehicle root: one external state shared by all its lamp sets. */
interface LightsHub extends VehicleLights {
  ext: { brake: boolean; reverse: boolean; headlights: boolean; front: number; rear: number };
  at: number;
  /** number of `set` calls so far */
  serial: number;
}

const brokenValue = (v: number | boolean | undefined): number => Math.min(1, Math.max(0, +(v ?? 0) || 0));

function lightsHub(root: THREE.Object3D): LightsHub {
  const cur = root.userData.vehicleLights as LightsHub | undefined;
  if (cur?.ext) return cur;
  const hub: LightsHub = {
    ext: { brake: false, reverse: false, headlights: false, front: 0, rear: 0 },
    at: -99,
    serial: 0,
    set(s: VehicleLightState) {
      hub.serial++;
      hub.ext.brake = !!s.brake;
      hub.ext.reverse = !!s.reverse;
      hub.ext.headlights = !!s.headlights;
      hub.ext.front = brokenValue(s.broken?.front);
      hub.ext.rear = brokenValue(s.broken?.rear);
      hub.at = performance.now() / 1000;
    },
  };
  root.userData.vehicleLights = hub;
  return hub;
}

/** Emergency lamps (two alternating colours) switched through `userData.beacons`. */
interface Beacons {
  a: THREE.MeshPhysicalMaterial;
  b: THREE.MeshPhysicalMaterial;
  rt: BeaconRuntime;
}

/** double flash, left / right alternating */
function flash(now: number, side: 0 | 1): boolean {
  const t = (now * 1.6 + side * 0.5) % 1;
  return t < 0.12 || (t > 0.2 && t < 0.32);
}

/** Lens colours as built, to darken smashed lamps. */
interface LensBase {
  mat: THREE.MeshPhysicalMaterial;
  color: THREE.Color;
  rough: number;
  front: boolean;
}

/** Animates one vehicle's lamp set (hooked on a mesh that is drawn whenever the vehicle is). */
class LampDriver {
  private angle: number;
  private time = 0;
  private speed = 0;
  private moved = -99;
  private brakeAt = -99;
  private frame = -1;
  private broken = [0, 0];
  /** the hub's `serial` at the last update, and the updates since it changed */
  private serial = 0;
  private since = 0;
  private lenses: LensBase[];
  beacons?: Beacons;

  constructor(
    readonly lamps: VehicleLamps,
    readonly spin: THREE.Object3D,
    readonly radius: number,
    readonly hub: LightsHub,
  ) {
    this.angle = spin.rotation.x;
    this.lenses = [
      { mat: lamps.head, front: true },
      { mat: lamps.tail, front: false },
      { mat: lamps.reverse, front: false },
    ].map((l) => ({ ...l, color: l.mat.color.clone(), rough: l.mat.roughness }));
  }

  readonly hook: THREE.Object3D['onBeforeRender'] = (renderer, scene) => {
    const frame = renderer.info.render.frame;
    if (frame === this.frame) return;
    this.frame = frame;
    this.update(performance.now() / 1000, sceneNight(scene));
  };

  /** advance to time `now` (s) under a sky that is `night` (0..1) dark */
  update(now: number, night: number): void {
    const dt = now - this.time;
    this.time = now;
    if (dt > 0 && dt < 0.5) {
      const v = ((this.spin.rotation.x - this.angle) * this.radius) / dt;
      const decel = (Math.abs(this.speed) - Math.abs(v)) / dt;
      this.speed += (v - this.speed) * Math.min(1, dt * 8);
      if (Math.abs(this.speed) > 0.4) this.moved = now;
      // braking hard, or waiting with the foot on the brake after driving
      if ((decel > 2 && Math.abs(this.speed) > 0.3) || (Math.abs(this.speed) < 0.15 && now - this.moved < 4)) this.brakeAt = now;
    }
    this.angle = this.spin.rotation.x;
    const hub = this.hub;
    if (hub.serial !== this.serial) {
      this.serial = hub.serial;
      this.since = 0;
    } else this.since++;
    const ext = hub.serial > 0 && (this.since < EXTERNAL_FRAMES || now - hub.at < EXTERNAL_HOLD) ? hub.ext : null;
    let lit: number;
    let brake: boolean;
    let reverse: boolean;
    if (ext) {
      lit = ext.headlights ? 1 : 0;
      brake = ext.brake;
      reverse = ext.reverse;
    } else {
      // lamps are on after dusk while the vehicle is in use (parked ones stay dark)
      lit = now - this.moved < 90 ? night : 0;
      brake = now - this.brakeAt < 0.25;
      reverse = this.speed < -0.3;
    }
    const bf = ext ? ext.front : 0;
    const br = ext ? ext.rear : 0;
    if (bf !== this.broken[0] || br !== this.broken[1]) this.smash(bf, br);
    const { head, tail, reverse: rev } = this.lamps;
    head.emissiveIntensity = (0.04 + lit * 2.6) * (1 - bf);
    tail.emissiveIntensity = Math.max(0.08 + lit * 1.1, brake ? 2.4 : 0) * (1 - br);
    rev.emissiveIntensity = (reverse ? 2.2 : 0.02) * (1 - br);
    const bc = this.beacons;
    if (bc) {
      bc.a.emissiveIntensity = bc.rt.on && flash(now, 0) ? 5 : 0.05;
      bc.b.emissiveIntensity = bc.rt.on && flash(now, 1) ? 5 : 0.05;
    }
  }

  /** smashed lenses: darker, dull (the emissive part is scaled in `update`) */
  private smash(front: number, rear: number): void {
    this.broken[0] = front;
    this.broken[1] = rear;
    for (const l of this.lenses) {
      const k = l.front ? front : rear;
      l.mat.color.copy(l.color).multiplyScalar(1 - 0.75 * k);
      l.mat.roughness = l.rough + (0.7 - l.rough) * k;
    }
  }
}

/** `root.userData.lampDrivers` entries (tests, tools) */
export interface LampHandle {
  lamps: VehicleLamps;
  update(now: number, night: number): void;
}

/**
 * Animate `lamps` in an onBeforeRender hook on `target` (a mesh that is drawn whenever the vehicle is):
 * from `root.userData.vehicleLights.set(...)` when the driving code calls it, otherwise from the wheel
 * `spin` (speed / braking / reversing) and the scene's night. With beacon lamps the root gets
 * `userData.beacons: BeaconRuntime` for the game to switch. Several lamp sets may share one root.
 * Returns the hook (to move it onto another mesh later).
 */
export function driveLamps(root: THREE.Object3D, target: THREE.Object3D, lamps: VehicleLamps, spin: THREE.Object3D, radius: number): THREE.Object3D['onBeforeRender'] {
  const d = new LampDriver(lamps, spin, radius, lightsHub(root));
  if (lamps.beaconA && lamps.beaconB) {
    const rt = (root.userData.beacons as BeaconRuntime | undefined) ?? { on: false };
    d.beacons = { a: lamps.beaconA, b: lamps.beaconB, rt };
    root.userData.beacons = rt;
  }
  target.onBeforeRender = d.hook;
  // for tests / tools: the lamp sets, advanced without a renderer by `update(now s, night 0..1)`
  ((root.userData.lampDrivers ??= []) as LampHandle[]).push({ lamps, update: (now, night) => d.update(now, night) });
  return d.hook;
}

/* ------------------------------------------------------------------ part tags */

const LAMP_FRONT = /headUnit|^vehicle\|lamp$/;
const LAMP_REAR = /tailUnit|reverseUnit|^vehicle\|tail$/;
const GLASS = /glass|visor|screen/i;
const CABIN = /cabin|fabric|leather|seat|velvet|knit|linen|cloth/i;
const PAINT = /paint|enamel|lacquer/i;

/**
 * Tag every mesh under `root` that has no `userData.vehiclePart` yet (procedural vehicles; models carry
 * theirs): wheels (under a `userData.wheels` spin node), lamps by material, glass, cabin, paint (`body`),
 * the rest `trim`. Returns `root`.
 */
export function tagVehicleParts<T extends THREE.Object3D>(root: T): T {
  const spins = new Set<THREE.Object3D>(((root.userData.wheels as WheelPart[] | undefined) ?? []).map((w) => w.spin));
  const box = new THREE.Box3();
  const visit = (o: THREE.Object3D, inWheel: boolean): void => {
    const wheel = inWheel || spins.has(o);
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.vehiclePart) m.userData.vehiclePart = wheel ? 'wheel' : guessPart(root, m, box);
    for (const c of o.children) visit(c, wheel);
  };
  visit(root, false);
  return root;
}

function guessPart(root: THREE.Object3D, m: THREE.Mesh, box: THREE.Box3): VehiclePart {
  const mat = Array.isArray(m.material) ? m.material[0] : m.material;
  const name = mat?.name ?? '';
  if (LAMP_FRONT.test(name)) return 'light-front';
  if (LAMP_REAR.test(name)) return 'light-rear';
  if (/amber/.test(name)) {
    // indicators: front or rear by where they sit
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.copy(m.geometry.boundingBox!);
    for (let p: THREE.Object3D | null = m; p && p !== root; p = p.parent) box.applyMatrix4(p.matrix);
    return box.max.z + box.min.z >= 0 ? 'light-front' : 'light-rear';
  }
  if (GLASS.test(name) || (mat?.transparent && mat.opacity < 0.8)) return 'glass';
  if (CABIN.test(name)) return 'interior';
  if (PAINT.test(name)) return 'body';
  return 'trim';
}

/* ------------------------------------------------------------------ assembly */

/** distance (m) at which the light level of detail takes over, by vehicle length */
const lodDistance = (length: number) => Math.max(24, length * 4);

function paintColor(model: CarModel, name: string, c: Colors): string {
  const v = model.paints?.[name];
  if (!v) return c.body;
  return c[v] ?? v;
}

function materialFor(name: string, c: Colors, lamps: VehicleLamps, model: CarModel): THREE.Material {
  switch (name) {
    case 'Paint':
      return VM.paint(c.body);
    case 'Paint2':
    case 'Paint3':
      return VM.paint(paintColor(model, name, c));
    case 'glass':
      return VM.carGlass();
    case 'Headlight':
      return lamps.head;
    case 'Taillight':
      return lamps.tail;
    case 'Reverse':
      return lamps.reverse;
    case 'marker':
      return VM.tailUnit();
    case 'beaconA':
      return lamps.beaconA ?? VM.tailUnit();
    case 'beaconB':
      return lamps.beaconB ?? VM.amber();
    case 'amber':
      return VM.amber();
    case 'chrome':
      return VM.chrome();
    case 'steel':
      return VM.wheelAlloy();
    case 'brass':
      return VM.brass();
    case 'brushed':
      return VM.brushed();
    case 'rubber':
      return VM.rubber();
    case 'interior':
      return VM.cabin('#2a2c30');
    case 'seat':
      return VM.seatLeather(c.seats ?? '#3e4148');
    case 'softtop':
      return VM.softtop();
    case 'white':
      return M.plastic('#e8e8e4');
    default:
      return VM.plastic();
  }
}

/** part of a mesh of the older models (one mesh per material, no tags) */
function partByMaterial(name: string): VehiclePart {
  if (name === 'Headlight') return 'light-front';
  if (name === 'Taillight' || name === 'Reverse') return 'light-rear';
  if (name === 'glass') return 'glass';
  if (name === 'interior' || name === 'seat') return 'interior';
  if (/^Paint/.test(name)) return 'body';
  return 'trim';
}

function partsGroup(parts: Part[], c: Colors, lamps: VehicleLamps, model: CarModel, wheel: boolean): THREE.Group {
  const g = new THREE.Group();
  for (const p of parts) {
    const mat = materialFor(p.mat, c, lamps, model);
    const m = new THREE.Mesh(p.geo, mat);
    m.matrixAutoUpdate = false;
    m.matrix.copy(p.matrix);
    m.castShadow = !mat.transparent;
    m.receiveShadow = true;
    m.name = p.mat;
    m.userData.vehiclePart = wheel ? 'wheel' : (p.part ?? partByMaterial(p.mat));
    g.add(m);
  }
  return g;
}

function wheelLevel(parts: Part[], side: 1 | -1, c: Colors, lamps: VehicleLamps, model: CarModel): THREE.Group {
  const g = partsGroup(parts, c, lamps, model, true);
  if (side < 0) g.rotation.y = Math.PI;
  return g;
}

/** hi / lo wheel template for wheel `i` (0, 1 front; 2, 3 rear) */
function wheelParts(m: ModelParts, i: number): Part[] {
  return i >= 2 && m.wheelRear.length ? m.wheelRear : m.wheel;
}

interface Build {
  root: THREE.Group;
  spins: THREE.Object3D[];
  lamps: VehicleLamps;
  hook: THREE.Object3D['onBeforeRender'];
  length: number;
}

function attachModel(b: Build, m: Loaded, model: CarModel, c: Colors): void {
  const { root, spins, lamps } = b;
  const hi = partsGroup(m.hi.body, c, lamps, model, false);
  hi.add(tagVehicleParts(staticPart(`model-cabin|${model.file}|${c.seats ?? ''}`, () => cabin(model, c))));
  let body: THREE.Object3D = hi;
  const far = lodDistance(b.length);
  if (m.lo) {
    const lod = new THREE.LOD();
    lod.addLevel(hi, 0);
    lod.addLevel(partsGroup(m.lo.body, c, lamps, model, false), far);
    body = lod;
  }
  body.name = 'model';
  root.add(body);
  spins.forEach((s, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    if (m.lo) {
      const lod = new THREE.LOD();
      lod.addLevel(wheelLevel(wheelParts(m.hi, i), side, c, lamps, model), 0);
      lod.addLevel(wheelLevel(wheelParts(m.lo, i), side, c, lamps, model), far);
      s.add(lod);
    } else s.add(wheelLevel(wheelParts(m.hi, i), side, c, lamps, model));
  });
  // the lamp hook must run whichever level of detail is drawn
  for (const lvl of body instanceof THREE.LOD ? body.levels.map((l) => l.object) : [body]) {
    const target = lvl.children.find((o) => o.name === 'Paint') ?? lvl.children[0];
    if (target) target.onBeforeRender = b.hook;
  }
  root.userData.model = model.file;
}

function cabin(model: CarModel, c: Colors): THREE.Object3D {
  const k = new Kit();
  model.interior?.(k, c);
  for (const p of model.plates) plate(k, model.plateText, p.y, p.z, p.dir, p.w, p.h);
  return k.g;
}

const fallbackScale = new Map<string, THREE.Vector3>();

/** Shared lamp materials of a procedural body -> this vehicle's own (so the stand-in's lamps work too). */
function ownLamps(body: THREE.Object3D, lamps: VehicleLamps): THREE.Mesh | null {
  const swap = new Map<THREE.Material, THREE.Material>([
    [VM.headUnit(), lamps.head],
    [VM.lamp(), lamps.head],
    [VM.tailUnit(), lamps.tail],
    [VM.tail(), lamps.tail],
    [VM.reverseUnit(), lamps.reverse],
  ]);
  let paint: THREE.Mesh | null = null;
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const own = swap.get(m.material);
    if (own) m.material = own;
    if (!paint && PAINT.test(m.material.name)) paint = m;
  });
  return paint;
}

/**
 * Build a vehicle from a photographic model (see the module comment). `size` is the item's declared size,
 * which the procedural fallback is fitted into.
 */
export function modelCar(id: string, c: Colors, model: CarModel, fb: CarFallback, size: { w: number; d: number; h: number }): THREE.Group {
  const root = new THREE.Group();
  root.name = id;
  const spins: THREE.Group[] = [];
  const wheels: WheelPart[] = [];
  const xr = model.wheelXRear ?? model.wheelX;
  const rr = model.radiusRear ?? model.radius;
  const at: Array<[number, number, number, boolean]> = [
    [model.wheelX, model.zf, model.radius, true],
    [-model.wheelX, model.zf, model.radius, true],
    [xr, model.zr, rr, false],
    [-xr, model.zr, rr, false],
  ];
  for (const [x, z, r, steer] of at) {
    const spin = new THREE.Group();
    wheels.push(mountWheel(root, spin, r, x, z, steer));
    spins.push(spin);
  }
  root.userData.wheels = wheels;

  // lamps exist from the start: the driving code may switch them before the model arrives
  const lamps = vehicleLamps(model.beacon);
  const hook = driveLamps(root, new THREE.Object3D(), lamps, spins[2], rr);
  const b: Build = { root, spins, lamps, hook, length: size.d };
  if (model.extras) {
    const k = new Kit();
    model.extras(k, c, lamps);
    root.add(tagVehicleParts(k.g));
  }

  const ready = loaded.get(model.file);
  if (ready) {
    attachModel(b, ready, model, c);
    root.userData.ready = Promise.resolve();
    return root;
  }

  // procedural stand-in, fitted to the model's footprint
  const key = `${fb.key}|${Object.values(c).join(',')}`;
  const body = staticPart(key, fb.statics);
  let s = fallbackScale.get(fb.key);
  if (!s) {
    const bb = new THREE.Box3().setFromObject(body, true);
    const half = (a: number, b2: number) => Math.max(Math.abs(a), Math.abs(b2));
    s = new THREE.Vector3(
      Math.min(1, (size.w / 2 - 0.01) / half(bb.min.x, bb.max.x)),
      Math.min(1, (size.h - 0.01) / bb.max.y),
      Math.min(1, (size.d / 2 - 0.01) / half(bb.min.z, bb.max.z)),
    );
    fallbackScale.set(fb.key, s);
  }
  body.scale.copy(s);
  body.name = 'fallback';
  const paint = ownLamps(body, lamps);
  const first = paint ?? (body.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined);
  if (first) first.onBeforeRender = hook;
  root.add(body);
  spins.forEach((sp, i) => {
    const w = roadWheel(fb.wheel, i % 2 === 0 ? 1 : -1, fb.rimMat);
    w.scale.setScalar((i < 2 ? model.radius : rr) / fb.wheel.r);
    w.name = 'fallback';
    sp.add(w);
  });

  root.userData.ready = hasDom
    ? loadCarModel(model.file)
        // (swapped in within the 3D view's frame budget, nearest vehicles first: see assets/apply.ts)
        .then((m) => new Promise<void>((resolve) => applySoon(() => {
          try {
            root.remove(body);
            for (const sp of spins) for (const ch of [...sp.children]) if (ch.name === 'fallback') sp.remove(ch);
            attachModel(b, m, model, c);
          } finally {
            resolve();
          }
        }, placeOf(root))))
        .catch(() => undefined)
    : Promise.resolve();
  return root;
}

/* ------------------------------------------------------------------ cabins */

/** A front seat pair, the steering wheel on the left (+X) and a floor pan. */
export function frontCabin(k: Kit, seatMat: THREE.Material, o: { hipX: number; hipZ: number; seatY: number; floor: number; floorZ: [number, number]; width: number; wheel?: [number, number, number, number, number] }): void {
  carSeat(k, o.hipX, o.hipZ, o.seatY, seatMat, 0.48, o.floor);
  carSeat(k, -o.hipX, o.hipZ, o.seatY, seatMat, 0.48, o.floor);
  const [tilt, r, col, dz, dy] = o.wheel ?? [0.42, 0.17, 0.3, 0.5, 0.42];
  steeringWheel(k, o.hipX, o.hipZ, o.seatY, tilt, r, col, dz, dy);
  const cab = VM.cabin('#2f3136');
  const fl = k.box(o.width, 0.03, o.floorZ[1] - o.floorZ[0], cab, 0, o.floor - 0.03, (o.floorZ[0] + o.floorZ[1]) / 2);
  fl.castShadow = false;
  // centre console between the front seats
  k.rbox(0.2, o.seatY - o.floor - 0.05, 0.55, 0.04, cab, 0, o.floor, o.hipZ + 0.2, 1);
}

/** Rear bench: cushion, inclined backrest and the box under it. */
export function rearBench(k: Kit, seatMat: THREE.Material, w: number, z: number, seatY: number, floor: number): void {
  k.rbox(w, 0.13, 0.48, 0.045, seatMat, 0, seatY - 0.13, z, 1);
  k.box(w - 0.04, Math.max(0.02, seatY - 0.13 - floor), 0.42, VM.cabin('#2f3136'), 0, floor, z);
  const b = k.rbox(w, 0.58, 0.1, 0.04, seatMat, 0, seatY - 0.04, z - 0.27, 1);
  b.rotation.x = -0.14;
}

/** Seat material of the cabins (fabric in the `seats` colour). */
export function seatFabric(c: Colors): THREE.Material {
  return M.fabric(c.seats ?? '#3e4148', 14);
}
