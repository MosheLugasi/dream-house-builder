/**
 * Aircraft objects: photographic models (glTF, `public/assets/vehicles/plane_*.glb` / `heli_*.glb`, CC0 –
 * see `public/assets/CREDITS.md`, converted by `tools/assets/process-aircraft.mjs`) on the rig of `rig.ts`.
 *
 * `build()` stays synchronous like the cars': the rig (pivots, discs, lamps) exists at once and a
 * procedural stand-in (`procedural.ts`) fills it until the GLB is parsed (always in Node / the unit tests).
 * The model's meshes then go into the same pivot groups with the game's own materials: recolourable
 * glossy paint with an optional cheat-line livery (`stripes`), glass, metal, rubber, see-through blades
 * that fade as they blur. Far away a lighter level of detail (`-lo.glb`) takes over.
 */
import * as THREE from 'three';
import { Kit, M } from '../../kit';
import { applySoon, hasDom, loadGLB, placeOf, preloadAhead } from '../../../assets/loader';
import { PRIORITY } from '../../../assets/downloads';
import { VM, staticPart } from '../_vehicleParts';
import { buildingForWarmup, tagVehicleParts } from '../_vehicleModels';
import type { VehiclePart } from '../../types';
import { AircraftRig, type AircraftMeta, type AircraftRole } from './rig';
import { proceduralAircraft, type FallbackSpec } from './procedural';

type Colors = Record<string, string>;

export interface AircraftModelDef {
  /** GLB base name under `assets/vehicles/` (`<file>.glb` and `<file>-lo.glb`) */
  file: string;
  kind: 'plane' | 'helicopter';
  meta: AircraftMeta;
  /** livery: horizontal bands [from, to] (m above the ground) painted in a colour slot over the body colour */
  stripes?: Array<[number, number, string]>;
  /** a procedural cabin (seats, panel, yoke) for models without one */
  interior?(k: Kit, c: Colors): void;
  /** always drawn additions (searchlight, lettering) */
  extras?(k: Kit, c: Colors): void;
  /** emergency lamp colours (police / ambulance helicopters) */
  beacon?: [string, string];
  /** how the procedural stand-in looks */
  fallback: FallbackSpec;
}

/* ------------------------------------------------------------------ loading */

interface Part {
  geo: THREE.BufferGeometry;
  cls: string;
  tag: VehiclePart;
}
type Parsed = Map<string, Part[]>;
interface Loaded {
  hi: Parsed;
  lo: Parsed | null;
}

const loaded = new Map<string, Loaded>();
const loading = new Map<string, Promise<Loaded>>();

/** a plain float copy of a (quantized, normalized) attribute */
function floatAttr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const n = a.count;
  const k = a.itemSize;
  const out = new Float32Array(n * k);
  for (let i = 0; i < n; i++) {
    out[i * k] = a.getX(i);
    if (k > 1) out[i * k + 1] = a.getY(i);
    if (k > 2) out[i * k + 2] = a.getZ(i);
    if (k > 3) out[i * k + 3] = a.getW(i);
  }
  return new THREE.BufferAttribute(out, k);
}

function parse(scene: THREE.Object3D): Parsed {
  const out: Parsed = new Map();
  const root = scene.getObjectByName('aircraft') ?? scene;
  scene.updateMatrixWorld(true);
  const rel = new THREE.Matrix4();
  for (const roleNode of root.children) {
    const list: Part[] = [];
    const inv = roleNode.matrixWorld.clone().invert();
    roleNode.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      const tag = (m.userData.vehiclePart as VehiclePart | undefined) ?? 'body';
      // quantized meshes keep their scale and offset in the node's transform: bake it into float vertices
      // (relative to the role's pivot node)
      const geo = m.geometry.clone();
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.getAttribute(name);
        if (a.normalized || !(a.array instanceof Float32Array) || (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) geo.setAttribute(name, floatAttr(a));
      }
      geo.applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld));
      geo.computeBoundingSphere();
      list.push({ geo, cls: mat.name.replace(/\.\d+$/, ''), tag: tag === 'wheel' ? 'trim' : tag });
    });
    if (list.length) out.set(roleNode.name, list);
  }
  return out;
}

const needed = new Set<string>();

/**
 * Load (once) both levels of detail of an aircraft model. `ahead`: fetched ahead of need (see
 * `preloadAhead`); a later call without it moves the downloads forward (as for the cars).
 */
export function loadAircraftModel(file: string, ahead = false): Promise<Loaded> {
  let p = loading.get(file);
  if (!ahead && !needed.has(file)) {
    needed.add(file);
    if (p) for (const f of [file, `${file}-lo`]) void loadGLB(`vehicles/${f}.glb`).catch(() => undefined);
  }
  if (!p) {
    const prio = ahead ? PRIORITY.ahead : undefined;
    p = loadGLB(`vehicles/${file}.glb`, prio).then(async (hi) => {
      const lo = await loadGLB(`vehicles/${file}-lo.glb`, needed.has(file) ? undefined : prio).catch(() => null);
      const res: Loaded = { hi: parse(hi.scene), lo: lo ? parse(lo.scene) : null };
      if (!res.hi.get('body')?.length) throw new Error(`aircraft model ${file}: no body`);
      loaded.set(file, res);
      return res;
    });
    p.catch(() => undefined);
    loading.set(file, p);
  }
  return p;
}

/**
 * Download the aircraft models ahead of need once the page is idle: after everything else, and on a slow
 * connection only when an aircraft needs its model.
 */
export function preloadAircraftModels(files: string[]): void {
  preloadAhead(() => files.forEach((f) => void loadAircraftModel(f, true).catch(() => undefined)));
}

/* ------------------------------------------------------------------ materials */

const liveryCache = new Map<string, THREE.Material>();
/** glossy aircraft paint; with stripes: a vertical colour ramp (uv.y = height / 8 m) */
function paintMat(c: Colors, stripes?: AircraftModelDef['stripes']): THREE.Material {
  const body = c.body ?? '#f4f4f2';
  if (!stripes?.length) return VM.enamel(body);
  const key = `${body}|${stripes.map(([a, b, s]) => `${a},${b},${c[s] ?? s}`).join(';')}`;
  let m = liveryCache.get(key);
  if (!m) {
    const n = 256;
    const data = new Uint8Array(n * 4);
    const base = new THREE.Color(body);
    for (let i = 0; i < n; i++) {
      const y = ((i + 0.5) / n) * 8;
      let col = base;
      for (const [a, b, s] of stripes) if (y >= a && y < b) col = new THREE.Color(c[s] ?? s);
      // (the texture holds sRGB bytes)
      const sr = col.clone().convertLinearToSRGB();
      data[i * 4] = Math.round(sr.r * 255);
      data[i * 4 + 1] = Math.round(sr.g * 255);
      data[i * 4 + 2] = Math.round(sr.b * 255);
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, 1, n);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: tex, roughness: 0.36, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.15 });
    m.name = `aircraft-livery|${key}`;
    liveryCache.set(key, m);
  }
  return m;
}

const uvDone = new WeakMap<THREE.BufferGeometry, number>();
/** height-ramp UVs for the livery (once per shared geometry; `dy` = the part's pivot height) */
function liveryUV(g: THREE.BufferGeometry, dy: number): void {
  if (uvDone.get(g) === dy) return;
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = 0.5;
    uv[i * 2 + 1] = (pos.getY(i) + dy) / 8;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  uvDone.set(g, dy);
}

const SPINNING = new Set(['prop', 'rotor', 'tailRotor']);

export function materialFor(cls: string, c: Colors, model: AircraftModelDef): THREE.Material {
  switch (cls) {
    case 'Paint':
      return paintMat(c, model.stripes);
    case 'Paint2':
      return VM.enamel(c.accent ?? '#1d3f8f');
    case 'Glass':
      return VM.glass();
    case 'GlassDark':
      return M.glass('#28323a', 0.62);
    case 'Metal':
      return VM.alloy();
    case 'DarkMetal':
      return M.metal('#3b3d41', 0.5, 0.8);
    case 'Float':
      return VM.brushed();
    case 'Rubber':
      return M.rubber('#1d1d1f');
    case 'Blade':
      return M.paint('#2a2c30', 0.5);
    case 'Tip':
      return M.paint(c.tips ?? '#f2f2ee', 0.45);
    case 'Seat':
      return VM.seatLeather(c.seats ?? '#9a7552');
    case 'Stretcher':
      return M.plastic('#2f63a8');
    default:
      return VM.cabin('#3a3d44');
  }
}

/* ------------------------------------------------------------------ assembly */

function meshesOf(parts: Part[], role: string, c: Colors, model: AircraftModelDef, rig: AircraftRig): THREE.Group {
  const g = new THREE.Group();
  const dy = model.meta.parts[role as AircraftRole]?.pivot[1] ?? 0;
  for (const p of parts) {
    let mat = materialFor(p.cls, c, model);
    if (p.cls === 'Paint' && model.stripes?.length) liveryUV(p.geo, dy);
    if (SPINNING.has(role) && (p.cls === 'Blade' || p.cls === 'Tip')) mat = rig.fade(mat, role as AircraftRole);
    const m = new THREE.Mesh(p.geo, mat);
    m.castShadow = !/Glass/.test(p.cls);
    m.receiveShadow = true;
    m.userData.vehiclePart = p.tag;
    g.add(m);
  }
  return g;
}

/** body + moving parts of one level of detail (the parts go into the rig's pivot groups) */
function attach(root: THREE.Group, rig: AircraftRig, m: Loaded, c: Colors, model: AircraftModelDef): void {
  const far = Math.max(40, model.meta.extent[2] * 6);
  for (const [role, hiParts] of m.hi) {
    const hi = meshesOf(hiParts, role, c, model, rig);
    const loParts = m.lo?.get(role);
    let obj: THREE.Object3D = hi;
    if (loParts) {
      const lod = new THREE.LOD();
      lod.addLevel(hi, 0);
      lod.addLevel(meshesOf(loParts, role, c, model, rig), far);
      obj = lod;
    }
    obj.name = 'model';
    if (role === 'body') root.add(obj);
    else (rig.part(role as AircraftRole) ?? root).add(obj);
  }
}

function removeFallback(root: THREE.Object3D): void {
  const drop: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.name === 'fallback') drop.push(o);
  });
  for (const o of drop) o.removeFromParent();
}

/** Build an aircraft object (catalog `build`). */
export function aircraftObject(id: string, c: Colors, model: AircraftModelDef): THREE.Group {
  const root = new THREE.Group();
  root.name = id;
  const rig = new AircraftRig(root, model.meta, model.kind, model.beacon);
  root.userData.wheels = [];
  if (model.interior || model.extras) {
    const k = new Kit();
    model.interior?.(k, c);
    model.extras?.(k, c);
    root.add(tagVehicleParts(k.g));
  }
  const ready = loaded.get(model.file);
  if (ready) {
    attach(root, rig, ready, c, model);
    root.userData.ready = Promise.resolve();
    return root;
  }
  // procedural stand-in, in the same pivots
  const key = `${model.file}|${Object.values(c).join(',')}`;
  const fb = proceduralAircraft(model, key, (cls) => materialFor(cls, c, model));
  const body = staticPart(key, fb.body);
  body.name = 'fallback';
  root.add(body);
  for (const [role, g] of fb.parts()) {
    g.name = 'fallback';
    (rig.part(role) ?? root).add(g);
  }
  root.userData.ready = hasDom && !buildingForWarmup()
    ? loadAircraftModel(model.file)
        // (swapped in within the 3D view's frame budget, nearest first: see assets/apply.ts)
        .then((m) => new Promise<void>((resolve) => applySoon(() => {
          try {
            removeFallback(root);
            attach(root, rig, m, c, model);
          } finally {
            resolve();
          }
        }, placeOf(root))))
        .catch(() => undefined)
    : Promise.resolve();
  return root;
}
