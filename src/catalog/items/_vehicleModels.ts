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
import { Kit, M, bake } from '../kit';
import { applySoon, hasDom, loadGLB, placeOf, preloadAhead } from '../../assets/loader';
import { PRIORITY } from '../../assets/downloads';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CUSTOM_SLOTS, VM, carSeat, lookOfMaterial, mergePalette, mountWheel, paletteGeometry, plate, roadWheel, slotOfMaterial, staticPart, steeringWheel, type SlotLook, type WheelSpec } from './_vehicleParts';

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
  /** z of a second rear axle (tandem trucks; same wheels as the rear axle) */
  zr2?: number;
  plates: PlateSpot[];
  plateText: string;
  /** procedural cabin (seats, steering wheel, dash, floor) in model coordinates – for models without one */
  interior?(k: Kit, c: Colors): void;
  /**
   * per-vehicle additions (light bars, lettering, roof signs). Plain pieces join the body mesh, pieces in the
   * vehicle's lamp materials one mesh per lamp, labels (`userData.label` materials) are drawn near only.
   */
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

/** a mesh of a model file: geometry, material class, placement in the model, part tag */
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
  /** motorcycles: what turns with the handlebar (fork, bars, nose), in model coordinates */
  steer: Part[];
}
interface Loaded {
  hi: ModelParts;
  lo: ModelParts | null;
}

const loaded = new Map<string, Loaded>();
const loading = new Map<string, Promise<Loaded>>();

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
      out.push({ geo: m.geometry, mat, matrix: m.matrixWorld.clone(), part });
    });
    return out;
  };
  return { body: collect('body'), wheel: collect('wheel'), wheelRear: collect('wheelRear'), steer: collect('steer') };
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

/** Use model scenes that are already at hand for `file` (`body` / `wheel` / `wheelRear` nodes as in the files): tests, tools. */
export function useCarModel(file: string, hi: THREE.Object3D, lo: THREE.Object3D | null = null): void {
  const res: Loaded = { hi: partsOf(hi), lo: lo ? partsOf(lo) : null };
  loaded.set(file, res);
  loading.set(file, Promise.resolve(res));
}

let warmBuild = false;
/** A vehicle is being built only for its shaders (see `buildForWarmup`). */
export function buildingForWarmup(): boolean {
  return warmBuild;
}

/**
 * Build vehicles only for their shaders (`render3d/vehicleWarmup.ts`): they are thrown away, so they do
 * not ask for their models (that would download every model at once on a slow connection).
 */
export function buildForWarmup<T>(build: () => T): T {
  warmBuild = true;
  try {
    return build();
  } finally {
    warmBuild = false;
  }
}

/**
 * Download the vehicle models ahead of need once the page is idle (catalog thumbnails then show them):
 * after everything else, and on a slow connection only when a vehicle needs its model.
 */
export function preloadCarModels(files: string[]): void {
  preloadAhead(() => files.forEach((f) => void loadCarModel(f, true).catch(() => undefined)));
}

/* ------------------------------------------------------------------ merged levels of detail */

/**
 * One level of detail of a model vehicle, merged into as few meshes as the damage code allows (each one a
 * draw call): the body in the palette material (`VM.body`: paint, chrome, rubber, plastics, cabin, the
 * plates' frames; far away also the glass, bumpers and reversing lamps), the two bumpers (they fall off),
 * the glass, the head lamps, the rear lamps (tail + reversing: they light up on their own), the emergency
 * lamps, the plates and one wheel template per axle type (drawn instanced, four wheels in one call).
 */
interface Level {
  body: THREE.BufferGeometry | null;
  bumperFront: THREE.BufferGeometry | null;
  bumperRear: THREE.BufferGeometry | null;
  glass: THREE.BufferGeometry | null;
  head: THREE.BufferGeometry | null;
  /** tail lamps, then (a second group) the reversing lamps */
  rear: THREE.BufferGeometry | null;
  rearMats: Array<'tail' | 'reverse'>;
  beaconA: THREE.BufferGeometry | null;
  beaconB: THREE.BufferGeometry | null;
  plates: THREE.BufferGeometry | null;
  /** wheel templates, centred on the axle, outer face +X */
  wheel: THREE.BufferGeometry;
  wheelRear: THREE.BufferGeometry | null;
}
interface Levels {
  hi: Level;
  lo: Level | null;
}

/** merged levels by model file, plates and cabin (variants of a model with other extras share them) */
const levelCache = new Map<string, Levels>();
const cabinIds = new WeakMap<object, number>();
let cabinCount = 0;
function levelKey(model: CarModel): string {
  let id = 0;
  if (model.interior) {
    id = cabinIds.get(model.interior) ?? 0;
    if (!id) cabinIds.set(model.interior, (id = ++cabinCount));
  }
  return `${model.file}|${model.plateText}|${JSON.stringify(model.plates)}|${id}`;
}
/** colours for building geometry whose materials are dropped anyway */
const ANY_COLORS = new Proxy({}, { get: () => '#808080' }) as Colors;

function levelOf(src: ModelParts, model: Pick<CarModel, 'interior' | 'plates' | 'plateText'>, hi: boolean): Level {
  const body: THREE.BufferGeometry[] = [];
  const bf: THREE.BufferGeometry[] = [];
  const br: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const head: THREE.BufferGeometry[] = [];
  const tail: THREE.BufferGeometry[] = [];
  const rev: THREE.BufferGeometry[] = [];
  const beaconA: THREE.BufferGeometry[] = [];
  const beaconB: THREE.BufferGeometry[] = [];
  const plates: THREE.BufferGeometry[] = [];
  for (const p of src.body) {
    const own = (list: THREE.BufferGeometry[]) => list.push(paletteGeometry(p.geo, p.matrix, 'plastic'));
    if (p.mat === 'Headlight') own(head);
    else if (p.mat === 'Taillight') own(tail);
    else if (p.mat === 'beaconA') own(beaconA);
    else if (p.mat === 'beaconB') own(beaconB);
    else if (hi && p.mat === 'Reverse') own(rev);
    else if (hi && p.mat === 'glass') own(glass);
    else {
      const g = paletteGeometry(p.geo, p.matrix, slotOfMaterial(p.mat));
      if (hi && p.part === 'bumper-front') bf.push(g);
      else if (hi && p.part === 'bumper-rear') br.push(g);
      else body.push(g);
    }
  }
  if (hi) {
    // the procedural cabin (models without one) and the number plates: built once, merged in
    const k = new Kit();
    model.interior?.(k, ANY_COLORS);
    for (const s of model.plates) plate(k, model.plateText, s.y, s.z, s.dir, s.w, s.h);
    k.g.updateMatrixWorld(true);
    k.g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      if (/^vehicle\|plate\|/.test(m.material.name)) plates.push(paletteGeometry(m.geometry, m.matrixWorld, 'plastic', true));
      else body.push(paletteGeometry(m.geometry, m.matrixWorld, slotOfMaterial(m.material)));
    });
  }
  const wheel = (list: Part[]) => mergePalette(list.map((p) => paletteGeometry(p.geo, p.matrix, slotOfMaterial(p.mat))));
  const t = mergePalette(tail);
  const r = mergePalette(rev);
  const rearMats: Level['rearMats'] = [];
  if (t) rearMats.push('tail');
  if (r) rearMats.push('reverse');
  return {
    body: mergePalette(body),
    bumperFront: mergePalette(bf),
    bumperRear: mergePalette(br),
    glass: mergePalette(glass),
    head: mergePalette(head),
    rear: t && r ? mergeGeometries([t, r], true) : (t ?? r),
    rearMats,
    beaconA: mergePalette(beaconA),
    beaconB: mergePalette(beaconB),
    plates: mergePalette(plates),
    wheel: wheel(src.wheel)!,
    wheelRear: src.wheelRear.length ? wheel(src.wheelRear) : null,
  };
}

/** the merged levels of a model (once per model, shared by all its vehicles) */
function levelsOf(model: CarModel, m: Loaded): Levels {
  const key = levelKey(model);
  let l = levelCache.get(key);
  if (!l) {
    l = { hi: levelOf(m.hi, model, true), lo: m.lo ? levelOf(m.lo, model, false) : null };
    levelCache.set(key, l);
  }
  return l;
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

function paintColor(model: Pick<CarModel, 'paints'>, name: string, c: Colors): string {
  const v = model.paints?.[name];
  if (!v) return c.body ?? '#9aa0a6';
  return c[v] ?? v;
}

/** the vehicle's merged body material (shared by all vehicles painted alike) */
function bodyMaterial(model: Pick<CarModel, 'paints'>, c: Colors, custom?: readonly SlotLook[]): THREE.MeshPhysicalMaterial {
  return VM.body(c.body ?? '#9aa0a6', c.seats ?? '#3e4148', paintColor(model, 'Paint2', c), paintColor(model, 'Paint3', c), custom);
}

interface Build {
  root: THREE.Group;
  spins: THREE.Object3D[];
  lamps: VehicleLamps;
  hook: THREE.Object3D['onBeforeRender'];
  length: number;
}

const tmpM = new THREE.Matrix4();
const TURN = new THREE.Matrix4().makeRotationY(Math.PI);

/**
 * The wheels of one axle type as one instanced mesh: each instance follows its wheel's spin (and steering)
 * node, which the driving code turns. Updated while drawn (a frame late, which nobody sees), uploaded
 * only when a wheel has moved (parked vehicles cost nothing).
 */
function wheelMesh(geo: THREE.BufferGeometry, mat: THREE.Material, b: Build, which: number[], model: CarModel): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, which.length);
  im.name = 'wheels';
  im.castShadow = true;
  im.receiveShadow = true;
  im.userData.vehiclePart = 'wheel';
  const spins = which.map((i) => b.spins[i]);
  const flip = which.map((i) => i % 2 === 1);
  const arr = im.instanceMatrix.array as Float32Array;
  const sync = (): void => {
    let changed = false;
    for (let k = 0; k < spins.length; k++) {
      const s = spins[k];
      s.updateMatrix();
      tmpM.copy(s.matrix);
      for (let p = s.parent; p && p !== b.root; p = p.parent) {
        p.updateMatrix();
        tmpM.premultiply(p.matrix);
      }
      if (flip[k]) tmpM.multiply(TURN);
      const e = tmpM.elements;
      for (let j = 0; j < 16; j++) {
        const v = Math.fround(e[j]);
        if (arr[k * 16 + j] !== v) {
          arr[k * 16 + j] = v;
          changed = true;
        }
      }
    }
    if (changed) im.instanceMatrix.needsUpdate = true;
  };
  sync();
  im.onBeforeRender = sync;
  // culled as a whole (the instances move a little: steering, springs)
  const r = Math.max(model.radius, model.radiusRear ?? 0);
  const zr = Math.min(model.zr, model.zr2 ?? model.zr);
  im.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, r, (model.zf + zr) / 2), Math.hypot(Math.max(model.wheelX, model.wheelXRear ?? 0) + 0.3, (model.zf - zr) / 2 + r) + 0.2);
  return im;
}

function levelGroup(L: Level, b: Build, model: CarModel, c: Colors, x: Extras | null, near: boolean): THREE.Group {
  const g = new THREE.Group();
  const paint = bodyMaterial(model, c, x?.custom);
  const add = (geo: THREE.BufferGeometry | null, mat: THREE.Material | THREE.Material[], part: VehiclePart, cast: boolean, name: string): THREE.Mesh | null => {
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    m.castShadow = cast;
    m.receiveShadow = true;
    m.name = name;
    m.userData.vehiclePart = part;
    g.add(m);
    return m;
  };
  const body = add(L.body, paint, 'body', true, 'Paint');
  add(L.bumperFront, paint, 'bumper-front', true, 'bumper-front');
  add(L.bumperRear, paint, 'bumper-rear', true, 'bumper-rear');
  add(L.glass, VM.carGlass(), 'glass', false, 'glass');
  add(L.head, b.lamps.head, 'light-front', false, 'Headlight');
  const rearMats = L.rearMats.map((k) => (k === 'tail' ? b.lamps.tail : b.lamps.reverse));
  add(L.rear, rearMats.length > 1 ? rearMats : rearMats[0], 'light-rear', false, 'Taillight');
  add(L.beaconA, b.lamps.beaconA ?? VM.tailUnit(), 'trim', false, 'beaconA');
  add(L.beaconB, b.lamps.beaconB ?? VM.amber(), 'trim', false, 'beaconB');
  add(L.plates, VM.plate(model.plateText), 'trim', false, 'plates');
  const rear = model.zr2 === undefined ? [2, 3] : [2, 3, 4, 5];
  if (L.wheelRear) {
    g.add(wheelMesh(L.wheel, paint, b, [0, 1], model), wheelMesh(L.wheelRear, paint, b, rear, model));
  } else g.add(wheelMesh(L.wheel, paint, b, [0, 1, ...rear], model));
  if (near && x?.labels) g.add(tagVehicleParts(x.labels.clone(true)));
  // the lamp hook must run whichever level of detail is drawn
  const target = body ?? g.children[0];
  if (target) target.onBeforeRender = b.hook;
  return g;
}

function attachModel(b: Build, m: Loaded, model: CarModel, c: Colors): void {
  const x = model.extras ? extrasOf(model, c, b.lamps) : null;
  const lv = x ? withExtras(model, levelsOf(model, m), x) : levelsOf(model, m);
  const hi = levelGroup(lv.hi, b, model, c, x, true);
  let body: THREE.Object3D = hi;
  if (lv.lo) {
    const lod = new THREE.LOD();
    lod.addLevel(hi, 0);
    lod.addLevel(levelGroup(lv.lo, b, model, c, x, false), lodDistance(b.length));
    body = lod;
  }
  body.name = 'model';
  b.root.add(body);
  if (x) b.root.add(extrasMeshes(x, b.lamps));
  b.root.userData.model = model.file;
}

/* ------------------------------------------------------------------ per-vehicle additions */

type LampRole = keyof VehicleLamps;
const LAMP_ROLES: LampRole[] = ['head', 'tail', 'reverse', 'beaconA', 'beaconB'];
const LAMP_PART: Record<LampRole, VehiclePart> = { head: 'light-front', tail: 'light-rear', reverse: 'light-rear', beaconA: 'trim', beaconB: 'trim' };

/** A model's `extras` in one colour set, sorted into the merged meshes of its vehicles. */
interface Extras {
  key: string;
  /** plain pieces as palette geometry (custom looks `custom`), merged into the body of every level */
  body: THREE.BufferGeometry | null;
  custom: SlotLook[];
  /** glass: merged with the model's glass near, into the body (palette) far */
  glass: THREE.BufferGeometry | null;
  glassFar: THREE.BufferGeometry | null;
  /** pieces in a lamp material of the vehicle, by lamp */
  lamps: Partial<Record<LampRole, THREE.BufferGeometry>>;
  /** labels (near level only) and lit / see-through pieces, merged by material */
  labels: THREE.Group | null;
  other: THREE.Group | null;
}

const extrasCache = new Map<string, Extras>();
const MAX_EXTRAS = 24;
const fnIds = new WeakMap<object, number>();
let fnCount = 0;
function fnId(f: object): number {
  let id = fnIds.get(f) ?? 0;
  if (!id) fnIds.set(f, (id = ++fnCount));
  return id;
}

/**
 * The per-vehicle additions of a model (`CarModel.extras`) for one colour set: plain pieces join the body
 * mesh (one draw call), lamp pieces one mesh per lamp, labels and lit pieces one mesh per material.
 */
function extrasOf(model: CarModel, c: Colors, lamps: VehicleLamps): Extras {
  const key = `${fnId(model.extras!)}|${Object.values(c).join(',')}`;
  const hit = extrasCache.get(key);
  if (hit) return hit;
  const k = new Kit();
  model.extras!(k, c, lamps);
  k.g.updateMatrixWorld(true);
  const role = new Map<THREE.Material, LampRole>();
  for (const r of LAMP_ROLES) if (lamps[r]) role.set(lamps[r]!, r);
  const meshes: THREE.Mesh[] = [];
  k.g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const body: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const glassFar: THREE.BufferGeometry[] = [];
  const lampGeos: Partial<Record<LampRole, THREE.BufferGeometry[]>> = {};
  const custom: SlotLook[] = [];
  const labels = new THREE.Group();
  const other = new THREE.Group();
  for (const m of meshes) {
    const mat = m.material;
    if (Array.isArray(mat)) {
      other.attach(m);
      continue;
    }
    const r = role.get(mat);
    if (r) {
      (lampGeos[r] ??= []).push(paletteGeometry(m.geometry, m.matrixWorld, 'plastic'));
      continue;
    }
    if (mat === VM.carGlass()) {
      glass.push(paletteGeometry(m.geometry, m.matrixWorld, 'plastic'));
      glassFar.push(paletteGeometry(m.geometry, m.matrixWorld, 'glass'));
      continue;
    }
    if (mat.userData.label) {
      labels.attach(m);
      continue;
    }
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial || mat.transparent || (std.emissiveIntensity > 0 && std.emissive.getHex() !== 0)) {
      other.attach(m);
      continue;
    }
    const look = lookOfMaterial(mat);
    let i = custom.findIndex((l) => l.join() === look.join());
    if (i < 0) {
      if (custom.length >= CUSTOM_SLOTS) {
        other.attach(m);
        continue;
      }
      i = custom.push(look) - 1;
    }
    body.push(paletteGeometry(m.geometry, m.matrixWorld, i, false, /^vehicle\|paint\|/.test(mat.name)));
  }
  const x: Extras = {
    key,
    body: mergePalette(body),
    custom,
    glass: mergePalette(glass),
    glassFar: mergePalette(glassFar),
    lamps: {},
    labels: labels.children.length ? bake(labels, 'extras-labels') : null,
    other: other.children.length ? bake(other, 'extras') : null,
  };
  for (const r of LAMP_ROLES) {
    const g = lampGeos[r] && mergePalette(lampGeos[r]!);
    if (g) x.lamps[r] = g;
  }
  if (extrasCache.size >= MAX_EXTRAS) extrasCache.delete(extrasCache.keys().next().value!);
  extrasCache.set(key, x);
  return x;
}

/** a model's levels with one colour set of its extras merged in (cached with the extras) */
const extraLevels = new WeakMap<Extras, Map<string, Levels>>();
function withExtras(model: CarModel, base: Levels, x: Extras): Levels {
  let byModel = extraLevels.get(x);
  if (!byModel) extraLevels.set(x, (byModel = new Map()));
  const key = levelKey(model);
  let l = byModel.get(key);
  if (l) return l;
  const join = (...g: Array<THREE.BufferGeometry | null>) => mergePalette(g.filter((v): v is THREE.BufferGeometry => !!v));
  l = {
    hi: { ...base.hi, body: join(base.hi.body, x.body), glass: join(base.hi.glass, x.glass) },
    lo: base.lo ? { ...base.lo, body: join(base.lo.body, x.body, x.glassFar) } : null,
  };
  byModel.set(key, l);
  return l;
}

/** the extras drawn at every distance: lamp pieces (this vehicle's lamps) and lit / see-through pieces */
function extrasMeshes(x: Extras, lamps: VehicleLamps): THREE.Group {
  const g = new THREE.Group();
  g.name = 'extras';
  for (const r of LAMP_ROLES) {
    const geo = x.lamps[r];
    const mat = lamps[r];
    if (!geo || !mat) continue;
    const m = new THREE.Mesh(geo, mat);
    m.name = `extras-${r}`;
    m.matrixAutoUpdate = false;
    m.castShadow = false;
    m.receiveShadow = true;
    m.userData.vehiclePart = LAMP_PART[r];
    g.add(m);
  }
  if (x.other) g.add(tagVehicleParts(x.other.clone(true)));
  return g;
}

/** The extras as plain meshes, while the procedural stand-in is shown (lamps of this vehicle kept). */
function plainExtras(model: CarModel, c: Colors, lamps: VehicleLamps): THREE.Group {
  const k = new Kit();
  model.extras!(k, c, lamps);
  k.g.updateMatrixWorld(true);
  const own: THREE.Mesh[] = [];
  k.g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (Array.isArray(m.material) ? m.material : [m.material]).some((x) => x.userData.instanceOwned)) own.push(m);
  });
  const g = new THREE.Group();
  g.name = 'fallback-extras';
  for (const m of own) g.attach(m);
  g.add(staticPart(`extras|${fnId(model.extras!)}|${Object.values(c).join(',')}`, () => k.g));
  return tagVehicleParts(g);
}

const fallbackScale = new Map<string, THREE.Vector3>();

/** Shared lamp materials of a procedural body -> this vehicle's own (so the stand-in's lamps work too). */
export function ownLamps(body: THREE.Object3D, lamps: VehicleLamps): THREE.Mesh | null {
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
  if (model.zr2 !== undefined) at.push([xr, model.zr2, rr, false], [-xr, model.zr2, rr, false]);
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
  const extras = model.extras ? plainExtras(model, c, lamps) : null;
  if (extras) root.add(extras);
  spins.forEach((sp, i) => {
    const w = roadWheel(fb.wheel, i % 2 === 0 ? 1 : -1, fb.rimMat);
    w.scale.setScalar((i < 2 ? model.radius : rr) / fb.wheel.r);
    w.name = 'fallback';
    sp.add(w);
  });

  root.userData.ready = hasDom && !warmBuild
    ? loadCarModel(model.file)
        // (swapped in within the 3D view's frame budget, nearest vehicles first: see assets/apply.ts)
        .then((m) => new Promise<void>((resolve) => applySoon(() => {
          try {
            root.remove(body);
            if (extras) root.remove(extras);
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

/* ------------------------------------------------------------------ motorcycles */

/**
 * A photographic motorcycle (GLB with `body`, `steer` and the two wheel templates `wheel` / `wheelRear`,
 * see `tools/assets/process-vehicle.mjs`). It replaces the procedural bike of the same rig once loaded.
 */
export interface MotoModel {
  file: string;
  plates: PlateSpot[];
  plateText: string;
  /** colours of the extra paint materials (`Paint2`, `Paint3`): a colour slot name or a colour */
  paints?: Record<string, string>;
}

/** The parts of a procedural bike that the model takes over (see `buildMoto`). */
export interface MotoRig {
  root: THREE.Group;
  /** steering node and the inverse of its axis frame (vehicle -> steer coordinates) */
  steer: THREE.Object3D;
  inv: THREE.Matrix4;
  front: THREE.Object3D;
  rear: THREE.Object3D;
  /** procedural pieces to remove (body, front, lamp lenses, wheel meshes) */
  fallback: THREE.Object3D[];
  lamps: VehicleLamps;
  hook: THREE.Object3D['onBeforeRender'];
  length: number;
}

interface MotoLevel {
  body: Level;
  steer: Level;
}
const motoCache = new Map<string, { hi: MotoLevel; lo: MotoLevel | null }>();

function motoLevels(model: MotoModel, m: Loaded): { hi: MotoLevel; lo: MotoLevel | null } {
  const key = `${model.file}|${model.plateText}|${JSON.stringify(model.plates)}`;
  let l = motoCache.get(key);
  if (!l) {
    const one = (src: ModelParts, hi: boolean): MotoLevel => ({
      body: levelOf(src, model, hi),
      steer: levelOf({ ...src, body: src.steer }, { plates: [], plateText: '' }, hi),
    });
    l = { hi: one(m.hi, true), lo: m.lo ? one(m.lo, false) : null };
    motoCache.set(key, l);
  }
  return l;
}

/** One level of a bike's body or steering group: palette body (bumpers included), glass, lamps, plate. */
function motoGroup(L: Level, rig: MotoRig, paint: THREE.Material, model: MotoModel): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry | null, mat: THREE.Material | THREE.Material[], part: VehiclePart, cast: boolean, name: string): THREE.Mesh | null => {
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    m.name = name;
    m.userData.vehiclePart = part;
    g.add(m);
    return m;
  };
  const parts = [L.body, L.bumperFront, L.bumperRear].filter((x): x is THREE.BufferGeometry => !!x);
  const body = add(parts.length > 1 ? mergePalette(parts) : (parts[0] ?? null), paint, 'body', true, 'Paint');
  add(L.glass, VM.carGlass(), 'glass', false, 'glass');
  add(L.head, rig.lamps.head, 'light-front', false, 'Headlight');
  const rearMats = L.rearMats.map((k) => (k === 'tail' ? rig.lamps.tail : rig.lamps.reverse));
  add(L.rear, rearMats.length > 1 ? rearMats : rearMats[0], 'light-rear', false, 'Taillight');
  add(L.plates, VM.plate(model.plateText), 'trim', false, 'plates');
  // the lamp hook must run whichever level of detail is drawn (as for the cars)
  if (body) body.onBeforeRender = rig.hook;
  return g;
}

/** hi / lo of one node of the bike (an LOD when the model has a far level) */
function motoNode(parts: Array<THREE.Object3D | null>, length: number): THREE.Object3D {
  const [hi, lo] = parts;
  if (!lo) return hi!;
  const lod = new THREE.LOD();
  lod.addLevel(hi!, 0);
  lod.addLevel(lo, lodDistance(length));
  return lod;
}

function wheelOnly(geo: THREE.BufferGeometry, paint: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, paint);
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = 'wheel';
  m.userData.vehiclePart = 'wheel';
  return m;
}

function attachMoto(rig: MotoRig, m: Loaded, model: MotoModel, c: Colors): void {
  const lv = motoLevels(model, m);
  const paint = bodyMaterial(model, c);
  for (const f of rig.fallback) f.removeFromParent();
  const levels = [lv.hi, lv.lo];
  const body = motoNode(levels.map((L) => (L ? motoGroup(L.body, rig, paint, model) : null)), rig.length);
  body.name = 'model';
  rig.root.add(body);
  const steer = motoNode(
    levels.map((L) => {
      if (!L) return null;
      const g = motoGroup(L.steer, rig, paint, model);
      g.applyMatrix4(rig.inv);
      return g;
    }),
    rig.length,
  );
  steer.name = 'model';
  rig.steer.add(steer);
  for (const [spin, rear] of [
    [rig.front, false],
    [rig.rear, true],
  ] as const) {
    const w = motoNode(levels.map((L) => (L ? wheelOnly((rear && L.body.wheelRear) || L.body.wheel, paint) : null)), rig.length);
    w.name = 'model';
    spin.add(w);
  }
  rig.root.userData.model = model.file;
}

/** Swap a procedural bike for its model: now when loaded already, else once it has loaded (with a DOM). */
export function modelMoto(rig: MotoRig, model: MotoModel, c: Colors): void {
  const ready = loaded.get(model.file);
  if (ready) {
    attachMoto(rig, ready, model, c);
    rig.root.userData.ready = Promise.resolve();
    return;
  }
  rig.root.userData.ready = hasDom && !warmBuild
    ? loadCarModel(model.file)
        .then((m) => new Promise<void>((resolve) => applySoon(() => {
          try {
            attachMoto(rig, m, model, c);
          } finally {
            resolve();
          }
        }, placeOf(rig.root))))
        .catch(() => undefined)
    : Promise.resolve();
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

/* ------------------------------------------------------------------ shader warm-up */

/**
 * One small mesh per shader the merged photographic vehicles draw with (they are not in the scene): the
 * palette body (also instanced: the wheels), glass, the lamp lenses (head / tail / reversing / beacon) and
 * a number plate. Compiled ahead (`ShaderWarmup.prepare`), a summoned car does not wait for its shaders;
 * every colour set shares these programs.
 */
export function vehicleWarmKit(): THREE.Object3D[] {
  const geo = paletteGeometry(new THREE.BoxGeometry(0.1, 0.1, 0.1), null, 'Paint');
  const body = VM.body('#808080');
  const lamps = vehicleLamps(['#ff2a2a', '#2a5cff']);
  const out: THREE.Object3D[] = [new THREE.Mesh(geo, body), new THREE.InstancedMesh(geo, body, 1), new THREE.Mesh(geo, VM.carGlass())];
  for (const m of [lamps.head, lamps.tail, lamps.reverse, lamps.beaconA!]) out.push(new THREE.Mesh(geo, m));
  const plateMat = VM.plate('12-345-67');
  out.push(new THREE.Mesh(geo, plateMat));
  // lit signs (taxi roof sign): a label with an emissive map
  out.push(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: plateMat.map, emissive: 0xffffff, emissiveMap: plateMat.map })));
  return out;
}
