/**
 * Photographic plant models (glTF with bark / leaf-card textures, `public/assets/plants/`; credits and
 * licences in `public/assets/CREDITS.md`), also used for a few photographic furniture models
 * (`public/assets/furniture/`, `fitBox`). Same pattern as the cars: `build()` returns at once with the
 * procedural plant (always in Node / tests), the shared parsed model replaces it when it has loaded.
 * Geometry and textures are shared by every instance; the colour slots tint the leaf / bark textures.
 */
import * as THREE from 'three';
import { applySoon, hasDom, loadGLB, placeOf, preloadAhead } from '../../assets/loader';
import { PRIORITY } from '../../assets/downloads';
import { addWind } from '../../render3d/effects';
import { leafLight, singleCards } from '../../materials/leafLight';
import { staticPart } from './_vehicleParts';

type Colors = Record<string, string>;

export interface PlantLevel {
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
  matrix: THREE.Matrix4;
}
export interface PlantModel {
  lod0: PlantLevel[];
  lod1: PlantLevel[];
  /** far level (a few big leaf cards), optional */
  lod2: PlantLevel[];
  box: THREE.Box3;
}

const models = new Map<string, PlantModel>();
const pending = new Map<string, Promise<PlantModel>>();

/** `file` is relative to `plants/` unless it names its folder (`furniture/sideboard`) */
export const modelPath = (file: string): string => `${file.includes('/') ? file : `plants/${file}`}.glb`;

/** `ahead`: fetched ahead of need (see `preloadAhead`); a later call without it moves the download forward */
function loadPlant(file: string, ahead = false): Promise<PlantModel> {
  let p = pending.get(file);
  if (p && !ahead) void loadGLB(modelPath(file)).catch(() => undefined);
  if (!p) {
    p = loadGLB(modelPath(file), ahead ? PRIORITY.ahead : undefined).then((g) => {
      g.scene.updateMatrixWorld(true);
      const level = (name: string): PlantLevel[] => {
        const out: PlantLevel[] = [];
        g.scene.getObjectByName(name)?.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) out.push({ geo: m.geometry, mat: m.material as THREE.MeshStandardMaterial, matrix: m.matrixWorld.clone() });
        });
        return out;
      };
      const lod0 = level('LOD0');
      if (!lod0.length) throw new Error(`plant ${file}: no LOD0`);
      const lod1 = level('LOD1');
      const lod2 = level('LOD2');
      const box = new THREE.Box3().setFromObject(g.scene.getObjectByName('LOD0')!, true);
      // leaf cards lack the light that passes through real leaves: lift them a little (the generated
      // trees have it in their textures: `extras.lifted`)
      for (const l of lod0.concat(lod1, lod2)) if (l.mat.alphaTest > 0 && !l.mat.userData.lifted) {
        // Mip filtering averages tiny leaves with transparent texels. Keep the
        // shrub silhouette at road distance without increasing leaf-card count.
        if (file === 'bush') l.mat.alphaTest = 0.19;
        l.mat.color.multiplyScalar(1.3);
        l.mat.userData.lifted = true;
      }
      // leaves let the sun through; cards that come once per side are drawn once, two-sided (each material is
      // shared by the model's levels, which are all made the same way)
      const cards = lod0.concat(lod1, lod2).filter((l) => l.mat.alphaTest > 0);
      for (const mat of new Set(cards.map((l) => l.mat))) {
        const own = cards.filter((l) => l.mat === mat);
        const single = mat.side === THREE.FrontSide ? own.map((l) => singleCards(l.geo)) : [];
        if (single.length && single.every((s) => s)) {
          own.forEach((l, i) => (l.geo = single[i]!));
          mat.side = THREE.DoubleSide;
          mat.userData.crownNormals = true;
        }
        if (!mat.userData.shaderKey) leafLight(mat);
      }
      const res = { lod0, lod1: lod1.length ? lod1 : lod0, lod2, box };
      models.set(file, res);
      return res;
    });
    p.catch(() => undefined);
    pending.set(file, p);
  }
  return p;
}

/** The shared parsed model of a plant file (for instanced vegetation: render3d/terrain/). */
export const loadPlantModel = (file: string): Promise<PlantModel> => {
  used.add(file);
  return loadPlant(file);
};
/** the model if it has loaded already */
export const plantModelNow = (file: string): PlantModel | undefined => models.get(file);

const used = new Set<string>();
/** model files the plant items have asked for (tests check that each is committed with its `-lo` copy) */
export function usedPlantFiles(): string[] {
  return [...used];
}

export function preloadPlants(files: string[]): void {
  files.forEach((f) => used.add(f));
  preloadAhead(() => files.forEach((f) => void loadPlant(f, true).catch(() => undefined)));
}

/** A placed copy of the model inside the item: offset, turn and uniform scale relative to the fitted model. */
export interface PlantCopy {
  x: number;
  z: number;
  rot: number;
  scale: number;
}

export interface PlantSpec {
  file: string;
  /** default colours of the colour slots: the model's own textures look like this */
  leaves: string;
  trunk?: string;
  /** other materials tinted by a colour slot: material name → [slot, the model's own colour] */
  tints?: Record<string, [string, string]>;
  /** copies making up the item (a bush clump); default one centred copy */
  copies?: PlantCopy[];
  /** distance at which the lighter level takes over, m */
  lodDistance?: number;
  /**
   * How far the model may outgrow the footprint (canopy overhang): it is fitted to the item's height,
   * but at most `overhang` times the footprint. Default 1 (fits the footprint).
   */
  overhang?: number;
  /** extra horizontal stretch of every copy (a squat bush from an upright one) */
  stretch?: number;
  /** keep the model's origin (the trunk) on the footprint centre instead of centring its bounding box */
  anchorBase?: boolean;
  /** furniture: scale each axis so that the model fills the item's box exactly (resizing then stretches it like any item) */
  fitBox?: boolean;
  /** the leaves sway in the wind (`addWind` amount; the model's height unit is the metre) */
  wind?: number;
  /** false: leaf cards cast no shadow (a hedge's solid core does; saves the cards' fill in the shadow map) */
  cardShadows?: boolean;
}

const tinted = new Map<string, THREE.MeshStandardMaterial>();
/** The model's material with its colour multiplied by (wanted / default), cached per colour. */
function tintMat(base: THREE.MeshStandardMaterial, want: string | undefined, def: string | undefined): THREE.MeshStandardMaterial {
  if (!want || !def || want.toLowerCase() === def.toLowerCase()) return base;
  const key = `${base.uuid}|${want}`;
  let m = tinted.get(key);
  if (!m) {
    const a = new THREE.Color(want);
    const b = new THREE.Color(def);
    const f = (x: number, y: number) => Math.min(1.8, Math.max(0.25, x / Math.max(0.02, y)));
    m = base.clone();
    m.color.setRGB(f(a.r, b.r), f(a.g, b.g), f(a.b, b.b));
    // (a clone does not take its original's shader patch along)
    if (String(base.userData.shaderKey).startsWith('leaf-light')) leafLight(m);
    tinted.set(key, m);
  }
  return m;
}

const windy = new Map<string, THREE.MeshStandardMaterial>();
/** a swaying copy of a leaf material, cached per material and amount */
function windMat(base: THREE.MeshStandardMaterial, amount: number | undefined, flexible: boolean): THREE.MeshStandardMaterial {
  if (!amount) return base;
  const key = `${base.uuid}|${amount}|${flexible}`;
  let m = windy.get(key);
  if (!m) {
    m = addWind(base.clone(), amount, flexible);
    windy.set(key, m);
  }
  return m;
}

function levelGroup(lv: PlantLevel[], c: Colors, spec: PlantSpec): THREE.Group {
  const g = new THREE.Group();
  const flexible = spec.file === 'bush' || spec.file === 'hedge' || spec.file === 'flowers';
  for (const l of lv) {
    const isLeaf = l.mat.name === 'leaves' || l.mat.alphaTest > 0;
    const own = spec.tints?.[l.mat.name];
    const mat = own
      ? windMat(tintMat(l.mat, c[own[0]], own[1]), l.mat.alphaTest > 0 || spec.file === 'hedge' ? spec.wind : undefined, flexible)
      : isLeaf
          ? windMat(tintMat(l.mat, c.leaves, spec.leaves), spec.wind, flexible)
          : tintMat(l.mat, c.trunk, spec.trunk);
    const m = new THREE.Mesh(l.geo, mat);
    m.matrixAutoUpdate = false;
    m.matrix.copy(l.matrix);
    m.castShadow = spec.cardShadows !== false || !(l.mat.alphaTest > 0);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function attach(root: THREE.Group, m: PlantModel, c: Colors, spec: PlantSpec, size: { w: number; d: number; h: number }): void {
  const copies = spec.copies ?? [{ x: 0, z: 0, rot: 0, scale: 1 }];
  const sz = m.box.getSize(new THREE.Vector3());
  const ctr = m.box.getCenter(new THREE.Vector3());
  if (spec.anchorBase) {
    // the trunk stays on the centre: the widest reach from it counts
    ctr.x = ctr.z = 0;
    sz.x = 2 * Math.max(-m.box.min.x, m.box.max.x);
    sz.z = 2 * Math.max(-m.box.min.z, m.box.max.z);
  }
  // fit the model (centred on its footprint) into the item's size; copies scale relative to that
  if (spec.fitBox) {
    const lod = new THREE.LOD();
    lod.addLevel(levelGroup(m.lod0, c, spec), 0);
    lod.addLevel(levelGroup(m.lod1, c, spec), spec.lodDistance ?? 30);
    lod.scale.set(size.w / sz.x, size.h / sz.y, size.d / sz.z);
    lod.position.set(-ctr.x * lod.scale.x, -m.box.min.y * lod.scale.y, -ctr.z * lod.scale.z);
    root.add(lod);
    return;
  }
  const st = spec.stretch ?? 1;
  const fit = Math.min(size.h / sz.y, (spec.overhang ?? 1) * Math.min(size.w / (sz.x * st), size.d / (sz.z * st))) * 0.98;
  for (const cp of copies) {
    const lod = new THREE.LOD();
    lod.addLevel(levelGroup(m.lod0, c, spec), 0);
    lod.addLevel(levelGroup(m.lod1, c, spec), spec.lodDistance ?? 30);
    if (m.lod2.length) lod.addLevel(levelGroup(m.lod2, c, spec), (spec.lodDistance ?? 30) * 2.4);
    const s = fit * cp.scale;
    const holder = new THREE.Group();
    holder.add(lod);
    lod.position.set(-ctr.x * s, -m.box.min.y * s, -ctr.z * s);
    lod.scale.set(s * st, s, s * st);
    lod.position.x *= st;
    lod.position.z *= st;
    holder.rotation.y = cp.rot;
    holder.position.set(cp.x, 0, cp.z);
    root.add(holder);
  }
  if ((spec.overhang ?? 1) <= 1) {
    // a clump of copies must still stay on the footprint
    const b = new THREE.Box3().setFromObject(root, true);
    const k = Math.min(1, size.w / 2 / Math.max(-b.min.x, b.max.x), size.d / 2 / Math.max(-b.min.z, b.max.z)) * 0.99;
    if (k < 1) for (const ch of root.children) {
      ch.position.multiplyScalar(k);
      ch.scale.multiplyScalar(k);
    }
  }
}

/**
 * Plant item: the photographic model when loaded, else the procedural `fallback` (baked and cached per
 * colour set, like a normal baked item). Use with `noBake: true`.
 */
export function modelPlant(id: string, c: Colors, spec: PlantSpec, size: { w: number; d: number; h: number }, fallback: () => THREE.Object3D): THREE.Group {
  const root = new THREE.Group();
  root.name = id;
  used.add(spec.file);
  const ready = models.get(spec.file);
  if (ready) {
    attach(root, ready, c, spec, size);
    return root;
  }
  const fb = staticPart(`plant|${id}|${Object.values(c).join(',')}`, fallback);
  root.add(fb);
  if (hasDom) {
    // (swapped in within the 3D view's frame budget, nearest plants first: see assets/apply.ts)
    loadPlant(spec.file)
      .then((m) =>
        applySoon(() => {
          root.remove(fb);
          attach(root, m, c, spec, size);
        }, placeOf(root)),
      )
      .catch(() => undefined);
  }
  return root;
}
