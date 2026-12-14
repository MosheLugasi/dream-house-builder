import * as T from 'three';
import { hasDom, applySoon, assetTier, loadGLB, placeOf } from '../../assets/loader';
import { M } from '../kit';
import type { WheelPart } from '../types';
import { buildingForWarmup, tagVehicleParts } from './_vehicleModels';
import { memo } from './_vehicleParts';
import { roadRig } from './_roadDetails';

const wheels = ['wheelFR', 'wheelFL', 'wheelRR', 'wheelRL'];
// Small cabin fittings disappear well before the car's exterior switches detail.
const fittings = new Set(['thread', 'red', 'satin', 'ice', 'jade', 'bright', 'vent']);
const cached = new Map<string, T.Object3D>();
const polished = new WeakMap<T.Material, T.Material>();
function finish(slot: string, source: T.Material) {
  let material = polished.get(source);
  if (material) return material;
  const mat = (source as T.MeshStandardMaterial).clone();
  if (slot === 'optic') mat.depthWrite = false;
  if (slot === 'ice' || slot === 'jade') {
    mat.emissive.copy(mat.color);
    mat.emissiveIntensity = 0.78;
  }
  if (slot === 'hide' || slot === 'softTouch' || slot === 'thread') {
    const leather = M.leather('#ffffff');
    mat.bumpMap = leather.bumpMap;
    mat.bumpScale = 0.12;
  }
  polished.set(source, mat);
  return mat;
}

// Keep the live pivots, lights and dashboard even if the download completes halfway
// through a turn or an entry animation. Validate all parts before changing any mesh.
export function fitRoadModel(root: T.Group, model: T.Object3D, seatColor: string) {
  const rig = roadRig(root)!;
  const body = root.children[0],
    door = rig.hinge.children[0];
  const parts = new Map<string, T.Object3D>([
    ['shell', body],
    ['driverDoor', door],
    ['steering', rig.wheel],
  ]);
  (root.userData.wheels as WheelPart[]).forEach((w, i) => {
    const lod = w.spin.children[0] as T.LOD;
    parts.set(wheels[i], lod.levels[0].object);
  });
  const materials = new Map<string, T.Material>();
  let hook: T.Object3D['onBeforeRender'] | undefined;
  for (const part of parts.values())
    for (const obj of part.children) {
      const m = obj as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
      const mat = m.material;
      const name = mat.userData.flakes ? 'paint' : mat.name || 'surface_' + mat.color.getHexString();
      materials.set(name, mat);
      if (part === body && name === 'paint') hook = m.onBeforeRender;
    }
  materials.set('upholstery', M.leather(seatColor));
  const pending = new Map<T.Object3D, T.Mesh[]>();
  for (const [name, part] of parts) {
    const group = model.getObjectByName(name);
    if (!group?.children.length) throw new Error('Missing road car part ' + name);
    const meshes = group.children.map((obj) => {
      const mesh = obj as T.Mesh<T.BufferGeometry, T.Material>;
      const { slot, cast, receive } = mesh.userData;
      if (!mesh.isMesh || !slot || !mesh.geometry.attributes.position) throw new Error('Invalid ' + name);
      const out = new T.Mesh(mesh.geometry, materials.get(slot) ?? finish(slot, mesh.material));
      out.castShadow = cast;
      out.receiveShadow = receive;
      out.name = slot;
      if (name === 'shell' && slot === 'paint' && hook) out.onBeforeRender = hook;
      return out;
    });
    pending.set(part, meshes);
  }
  if (!pending.get(body)?.some((m) => m.name === 'paint')) throw new Error('Missing vehicle skin');
  for (const [part, meshes] of pending) {
    part.clear();
    const near = new T.Group();
    for (const mesh of meshes) (fittings.has(mesh.name) ? near : part).add(mesh);
    if (near.children.length) part.add(new T.LOD().addLevel(near, 0).addLevel(new T.Group(), 18, 0.1));
  }
  tagVehicleParts(root);
  root.userData.roadModel = 'glb';
}
/** what a road car built without its studio model needs to take it later (light tier, `userData.studio`) */
interface Studio {
  path: string;
  seatColor: string;
}

export function loadRoadModel(root: T.Group, seatColor: string) {
  if (!hasDom || buildingForWarmup()) return;
  const path = 'vehicles/road/' + root.name + '.glb';
  if (assetTier() === 'lite') {
    // (light downloads – a slow or metered line: parked and passing cars keep their own full geometry and the
    // 2–3 MB studio model is not fetched for them; the car the player actually drives still gets it, later and
    // quietly: `fetchStudio` / `applyStudio` from render3d/drive/StudioSwap.ts)
    root.userData.roadModel = 'local';
    root.userData.studio = { path, seatColor } satisfies Studio;
    return;
  }
  const model = cached.get(path);
  if (model) {
    fitRoadModel(root, model, seatColor);
    return;
  }
  root.userData.roadModel = 'fallback';
  root.userData.ready = loadGLB(path, 2)
    .then(
      ({ scene }) =>
        new Promise<void>((resolve, reject) => {
          applySoon(() => {
            try {
              fitRoadModel(root, scene, seatColor);
              cached.set(path, scene);
              resolve();
            } catch (error) {
              reject(error);
            }
          }, placeOf(root));
        }),
    )
    .catch((error) => console.warn('Using local vehicle geometry', path, error));
}

/** A road car built without its studio model (light tier) that can still take it. */
export function studioPending(root: T.Object3D): boolean {
  return root.userData.roadModel === 'local' && !!root.userData.studio;
}

/**
 * Fetch (once) the studio model of a car built without it, at `prio`; resolves with the parsed model (its
 * textures already on the GPU). Null: the car has no studio model to take.
 */
export function fetchStudio(root: T.Object3D, prio: number): Promise<T.Object3D> | null {
  const s = root.userData.studio as Studio | undefined;
  if (!s) return null;
  const have = cached.get(s.path);
  return have ? Promise.resolve(have) : loadGLB(s.path, prio).then(({ scene }) => scene);
}

/**
 * Swap a fetched studio model into a car built without it (call it from `applySoon`). False if the car can
 * no longer take it (already swapped, or the model does not fit: the car keeps its own geometry).
 */
export function applyStudio(root: T.Group, model: T.Object3D): boolean {
  const s = root.userData.studio as Studio | undefined;
  if (!s || root.userData.roadModel !== 'local') return false;
  root.userData.studio = undefined;
  try {
    // (validates every part before it changes a mesh: on a throw the car is as it was)
    fitRoadModel(root, model, s.seatColor);
  } catch (error) {
    console.warn('Using local vehicle geometry', s.path, error);
    return false;
  }
  cached.set(s.path, model);
  return true;
}

// Local contact occlusion remains visible when directional shadows are disabled.
export function contactShade(root: T.Group, length: number, width: number) {
  if (!hasDom) return;
  const shade = memo('road:contact', () => {
    const data = new Uint8Array(64 * 128 * 4);
    for (let j = 0; j < 128; j++)
      for (let i = 0; i < 64; i++) {
        const u = (i - 31.5) / 31.5,
          v = (j - 63.5) / 63.5;
        const r = (u ** 6 + v ** 6) ** (1 / 6);
        data[(j * 64 + i) * 4 + 3] = Math.round(137 * (1 - T.MathUtils.smoothstep(r, 0.53, 1)));
      }
    const map = new T.DataTexture(data, 64, 128);
    map.magFilter = T.LinearFilter;
    map.needsUpdate = true;
    return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(width * 1.32, length * 1.12), shade);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.011;
  mesh.name = 'contact';
  mesh.userData.vehiclePart = 'trim';
  root.add(mesh);
}
