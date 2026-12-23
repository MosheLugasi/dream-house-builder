import * as THREE from 'three';
import { CulledBatch } from './render/CulledBatch';
import { CountingIndex } from './render/GpuGeometry';
import { Nap, napClock, NapGroup, setNap } from './render/napping';

/**
 * Draws the meshes of placed items through a few `BatchedMesh`es instead of one draw call per mesh. A
 * neighborhood has thousands of item meshes (trees, lamps, benches, fences, the games district, the city
 * buildings…); drawn one by one they cost ~10 000 draw calls per frame (scene + shadow map), batched a
 * few hundred.
 *
 * One batch per material – except that materials which differ only in their colour share a batch: the
 * catalog makes one material per colour (`matte #f2c14e`, `matte #4a3a2e`, …), about a thousand of them in
 * the city. Such a batch draws with the material of its first member and gives every instance its own
 * colour (instance colour = member colour / that material's colour): half the batches, half the draw
 * calls, half the per-batch work in both passes. Materials with an emission, physical materials or their
 * own shader code (a closure) keep batches of their own.
 *
 * The items keep their normal scene graph – picking, interactions, mini-games and physics keep using
 * the holders – only the rendering moves: a batched mesh is hidden (`visible = false`) and an instance
 * of the batch draws it. Before every render the batches follow the originals:
 *  - moved (matrixWorld changed: an item carried, pushed, a door swinging) → the instance moves,
 *  - hidden (the mesh's parent chain invisible or detached) → the instance hides,
 *  - material swapped (a lamp switched on / off) or changed → the instance moves to the right batch,
 *  - recoloured → the instance colour follows,
 *  - made visible by someone else → the mesh is given back to normal rendering.
 * Culling whole batches: each batch knows the sphere around its instances, so the renderer skips a
 * batch out of view as a whole. Most materials are used all over the site, though, and the shadow maps see
 * a small part of it (the sun's square around the walker, a lamp's reach): every batch with a shadow-casting
 * instance anywhere was an empty draw there (its program, uniforms and state: ~200 per frame). So the
 * instances are also counted in square cells of the ground (`SHADOW_CELL`), and before the shadow maps are
 * drawn `cullShadows` lets only the batches with instances in the cells those maps see cast shadows.
 * (Splitting the batches themselves by cell was tried: it halves the shadow draws as well, but every
 * material is then drawn once per cell in view – driving down a long street, 2.5 × the main-pass draws.)
 * Tiny far-away instances (a few pixels) are skipped as well. Items near the camera are followed every
 * frame, far ones a slice per frame (round robin): ~4 400 items and ~28 000 instances in the city.
 */

interface Batch {
  key: string;
  /** around all instances it has had (the renderer culls the whole batch with it) */
  sphere: THREE.Sphere;
  /** the batch's own shadow flag (`mesh.castShadow` is switched off where no shadow map sees it) */
  casts: boolean;
  /** an instance too big for the cells: always casts */
  huge: boolean;
  /** `cullShadows` round in which a shadow map saw one of its cells */
  seen: number;
  /** … and one of them was not a camera (a lamp's sphere) */
  seenBySphere: number;
  /** the key without the material part (shadow flags, attribute layout) */
  rest: string;
  mesh: CulledBatch;
  /** geometry id in this batch per shared source geometry, with a reference count */
  geos: Map<THREE.BufferGeometry, { id: number; refs: number }>;
  /** vertex / index capacity */
  vcap: number;
  icap: number;
  /** materials that differ only in colour share this batch (instance colours) */
  merged: boolean;
  /** the colour of the batch's material when the instance colours were computed */
  rep: THREE.Color;
  insts: Set<Inst>;
  /** members' materials → does it still draw like the batch's (looked at every `lookEvery` frames, not per instance) */
  looks: Map<THREE.Material, { next: number; same: boolean }>;
  /**
   * instances shown (not hidden by their holders, not too small on the screen). A batch with none is not
   * drawn at all: an empty multi-draw still costs its program, uniforms and state in every pass (in the
   * open country hundreds of them drew nothing, main and shadow pass alike).
   */
  shown: number;
}

interface Inst {
  mesh: THREE.Mesh;
  batch: Batch;
  id: number;
  material: THREE.Material;
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  /** world-space bounding sphere of the instance */
  center: THREE.Vector3;
  radius: number;
  /** the shadow cell it is counted in (NaN: none) */
  cell: number;
  visible: boolean;
  far: boolean;
  /** merged batches: the member material's version and colour when placed */
  version: number;
  color: THREE.Color | null;
}

interface Item {
  root: THREE.Object3D;
  insts: Inst[];
  /** meshes under the root when it was batched (models that load later change it: then re-batch) */
  meshes: number;
  /** levels of detail under the root (see `Lod`) */
  lods: Lod[];
  /** three's own levels of detail (plants): updated from here, for the renderer passes by what is batched */
  levels: THREE.LOD[];
  /** position of the root and the reach of its instances (for near / far) */
  center: THREE.Vector3;
  radius: number;
  /** instances shown / far levels of detail when it was last followed (diagnostics) */
  shown: number;
  farLods: number;
  /** followed (and its matrices worked out) every n-th frame, by its distance and whether anything in it moves */
  nap: Nap;
  /** something in it moved: followed every frame until this one */
  lively: number;
  /** what it draws by itself (glass, sprites): where those were, to notice them moving */
  loose: Loose[];
  /** something in it is drawn by itself: the renderer has to look at it */
  own: boolean;
}

interface Loose {
  obj: THREE.Object3D;
  at: Float64Array;
}

/**
 * An item with two levels of detail (the city buildings): a node with `userData.lodDistance` and two child
 * groups `lod-near` / `lod-far`. Beyond the distance the far group is shown instead of the near one.
 */
interface Lod {
  node: THREE.Object3D;
  near: THREE.Object3D;
  far: THREE.Object3D;
  dist: number;
  isFar: boolean;
}

function findLods(root: THREE.Object3D): Lod[] {
  const out: Lod[] = [];
  root.traverse((o) => {
    const dist = o.userData?.lodDistance;
    if (typeof dist !== 'number') return;
    const near = o.children.find((c) => c.name === 'lod-near');
    const far = o.children.find((c) => c.name === 'lod-far');
    if (near && far) out.push({ node: o, near, far, dist, isFar: far.visible && !near.visible });
  });
  return out;
}

const countMeshes = (root: THREE.Object3D): number => {
  let n = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) n++;
  });
  return n;
};

/** once something in an item moved, it is followed every frame for this many frames */
const LIVELY = 60;

/** Did an (affine) matrix change? Its place first, then enough of its axes that no turn or stretch goes unseen. */
const movedMatrix = (a: ArrayLike<number>, b: ArrayLike<number>): boolean =>
  a[12] !== b[12] || a[14] !== b[14] || a[13] !== b[13] || a[0] !== b[0] || a[2] !== b[2] || a[1] !== b[1] || a[5] !== b[5] || a[6] !== b[6] || a[8] !== b[8] || a[10] !== b[10];

const DEFAULT_ON_BEFORE_RENDER = THREE.Object3D.prototype.onBeforeRender;
const DEFAULT_ON_AFTER_RENDER = THREE.Object3D.prototype.onAfterRender;
const DEFAULT_CACHE_KEY = THREE.Material.prototype.customProgramCacheKey;
const _sphere = new THREE.Sphere();
/** a bounding sphere no camera sees */
const NOWHERE = new THREE.Sphere(new THREE.Vector3(0, -1e7, 0), 0);
const _box = new THREE.Box3();
const _frustum = new THREE.Frustum();
const _m4 = new THREE.Matrix4();
const _corner = new THREE.Vector3();

/** side of the ground cells the shadow casters are counted in (m) */
export const SHADOW_CELL = 64;
/** instances wider than this (bounding radius, m) are not counted in cells: their batch always casts */
const CELL_REACH = 2 * SHADOW_CELL;
const cellKey = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);

/** The instances in one shadow cell: per batch how many, and how far up, down and out they reach. */
interface Cell {
  batches: Map<Batch, number>;
  lo: number;
  hi: number;
  reach: number;
}

/** What a shadow map sees: an (orthographic) shadow camera, or the sphere a point light reaches. */
export type ShadowVolume = { camera: THREE.Camera } | { sphere: THREE.Sphere };
const _v = new THREE.Vector3();
const _c = new THREE.Color();

/** Attribute layout of a geometry (a batch can only hold geometries with the same one). */
export function layout(g: THREE.BufferGeometry): string {
  // (geometries without an index get a trivial one: both kinds share batches)
  return Object.keys(g.attributes)
    .sort()
    .map((k) => {
      const at = g.attributes[k] as THREE.BufferAttribute;
      return `${k}${at.itemSize}${at.array?.constructor?.name ?? ''}${at.normalized ? 'n' : ''}${(at as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? 'x' : ''}`;
    })
    .join(',');
}

/** The geometry as a batch takes it: with an index (one that just counts when it has none), shared per source. */
const indexed = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
export function withIndex(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (g.index) return g;
  let w = indexed.get(g);
  if (!w) {
    w = new THREE.BufferGeometry();
    for (const k of Object.keys(g.attributes)) w.setAttribute(k, g.attributes[k]);
    w.boundingSphere = g.boundingSphere;
    w.setIndex(new CountingIndex(g.attributes.position.count));
    indexed.set(g, w);
  }
  return w;
}

/** Whether a mesh can be drawn by a batch instead of on its own. */
function batchable(m: THREE.Mesh): boolean {
  if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || (m as unknown as THREE.BatchedMesh).isBatchedMesh) return false;
  if (Array.isArray(m.material) || !m.visible) return false;
  const mat = m.material as THREE.Material;
  // sorted, blended or specially drawn things stay on their own
  if (mat.transparent || mat.blending !== THREE.NormalBlending || m.renderOrder !== 0) return false;
  if (m.customDepthMaterial || m.customDistanceMaterial) return false;
  // a mesh with its own render hook (rides that tick while on screen, vehicle lamps…) must keep rendering
  // (but for the depth offset of thin layers on the ground, which the batch applies itself: buildSite.ts#setDepthLayer)
  if (m.userData.depthLayer === undefined && (m.onBeforeRender !== DEFAULT_ON_BEFORE_RENDER || m.onAfterRender !== DEFAULT_ON_AFTER_RENDER)) return false;
  const g = m.geometry;
  // (draw groups do not matter with a single material: the batch draws the whole geometry)
  if (!g.attributes.position || Object.keys(g.morphAttributes).length) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  if (!(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !(mat as THREE.MeshLambertMaterial).isMeshLambertMaterial && !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial && !(mat as THREE.MeshPhongMaterial).isMeshPhongMaterial) return false;
  return true;
}

// ---- materials that differ only in colour ------------------------------------------------------------

type AnyMat = THREE.Material & Record<string, unknown>;
const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'emissiveMap', 'bumpMap', 'envMap', 'lightMap', 'displacementMap', 'specularMap'] as const;
const NUM_PROPS = ['roughness', 'metalness', 'opacity', 'envMapIntensity', 'emissiveIntensity', 'alphaTest', 'shininess', 'reflectivity', 'refractionRatio', 'bumpScale', 'displacementScale', 'displacementBias', 'aoMapIntensity', 'lightMapIntensity', 'side'] as const;
const FLAGS = ['vertexColors', 'flatShading', 'fog', 'toneMapped', 'depthWrite', 'depthTest', 'colorWrite', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'dithering', 'alphaToCoverage', 'premultipliedAlpha', 'wireframe', 'combine', 'normalMapType', 'transparent', 'blending'] as const;

const fnIds = new WeakMap<object, number>();
let nextFn = 1;
const fnId = (f: unknown): number => {
  if (typeof f !== 'function') return 0;
  let id = fnIds.get(f);
  if (!id) fnIds.set(f, (id = nextFn++));
  return id;
};

/** A material whose colour may differ from its batch's: plain, no emission, no shader closure of its own. */
function mergeable(mat: THREE.Material): boolean {
  const m = mat as THREE.MeshStandardMaterial;
  if ((m as unknown as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial || !m.color || m.userData.noMerge) return false;
  const c = m.color;
  // (the instance colour is the ratio to the batch's colour)
  if (!(c.r > 1e-4 && c.g > 1e-4 && c.b > 1e-4)) return false;
  const e = m.emissive;
  if (e && (e.r > 0 || e.g > 0 || e.b > 0)) return false;
  if (m.emissiveMap) return false;
  return true;
}

/** Everything of a material but its colour that decides how it draws (merged batches only). */
function materialKey(mat: THREE.Material): string {
  if (!mergeable(mat)) return mat.uuid;
  const m = mat as AnyMat;
  const parts: unknown[] = [mat.type];
  for (const k of FLAGS) parts.push(m[k]);
  for (const k of NUM_PROPS) parts.push(m[k]);
  for (const k of TEX_SLOTS) parts.push((m[k] as THREE.Texture | null | undefined)?.uuid ?? '');
  const ns = m.normalScale as THREE.Vector2 | undefined;
  if (ns) parts.push(ns.x, ns.y);
  const sp = m.specular as THREE.Color | undefined;
  if (sp) parts.push(sp.getHexString());
  // own shader code: a closure may hold per-material uniforms – unless the author vouches for it
  parts.push((mat.userData.shaderKey as string | undefined) ?? fnId(mat.onBeforeCompile));
  if (mat.customProgramCacheKey !== DEFAULT_CACHE_KEY) parts.push(mat.customProgramCacheKey());
  if (m.defines) parts.push(JSON.stringify(m.defines));
  return parts.join('|');
}

/** Does a member still draw like its batch's material (but for the colour)? */
function sameLook(a: THREE.Material, b: THREE.Material): boolean {
  if (a === b) return true;
  const x = a as AnyMat;
  const y = b as AnyMat;
  for (const k of TEX_SLOTS) if (x[k] !== y[k]) return false;
  for (const k of NUM_PROPS) if (x[k] !== y[k]) return false;
  return x.transparent === y.transparent && x.onBeforeCompile === y.onBeforeCompile || (!!a.userData.shaderKey && a.userData.shaderKey === b.userData.shaderKey && x.transparent === y.transparent);
}

/** The items in the order of their turns; `turns` is kept apart so that most frames touch only it. */
interface Order {
  ids: string[];
  items: Item[];
  turns: Uint8Array;
  /** the groups they are in */
  groups: NapGroup[];
}

export class StaticBatches {
  readonly group = new THREE.Group();
  private batches = new Map<string, Batch>();
  private items = new Map<string, Item>();
  /** the items as a list, with their turns (null: to be made again) */
  private order: Order | null = null;
  private total = { shown: 0, far: 0 };
  /** item roots → id (to find the item of an object whose model was swapped in) */
  private roots = new Map<THREE.Object3D, string>();
  /** items to batch again (a model arrived) */
  private dirty = new Set<string>();
  /** screen-size culling: hide instances smaller than this (bounding radius / distance) */
  minSize = 0.0018;
  enabled = true;
  /** merge materials that differ only in colour (off: one batch per material, as before) */
  mergeColors = true;
  /** things standing still close by are looked at this often (frames); what the eye is right beside, always */
  naps = 4;
  /** items farther than this (m, beyond their reach) are followed a slice per frame */
  nearDistance = 70;
  /** … in this many slices */
  slices = 8;
  /** a member's material is compared with its batch's this often (frames): a lamp glows a few frames late at most */
  lookEvery = 4;
  private frame = 0;
  /** shadow cells (key → instances) and the current `cullShadows` round */
  private cells = new Map<number, Cell>();
  private round = 0;
  /** batches allowed to cast in the last `cullShadows` round (diagnostics) */
  shadowBatches = 0;
  private recount = 0;
  /** where the camera was at the last `sync` */
  private eye = new THREE.Vector3(1e9, 0, 0);
  private shownMemo = new Map<THREE.Object3D, boolean>();
  /** instances and draw calls of the last frame (diagnostics) */
  stats = { meshes: 0, batches: 0, culled: 0, lodFar: 0, merged: 0, followed: 0 };
  /** scales the level-of-detail distances (lower = the far models sooner) */
  lodScale = 1;
  /** keep the batches' geometry on this graphics card only (null, as in tests: three's own way, with a copy in memory) */
  gl: WebGL2RenderingContext | null = null;
  /** a new batch was made (the engine prepares its shader before it is drawn: render/ShaderWarmup.ts) */
  onCreate: ((mesh: THREE.BatchedMesh) => void) | null = null;

  constructor() {
    this.group.name = 'static-batches';
  }

  /** Draw (the suitable meshes of) an item through the batches. */
  add(id: string, root: THREE.Object3D): void {
    this.remove(id);
    if (!this.enabled) return;
    const item: Item = { root, insts: [], meshes: countMeshes(root), lods: findLods(root), levels: [], center: new THREE.Vector3(), radius: 0, shown: 0, farLods: 0, nap: new Nap(), lively: 0, loose: [], own: false };
    root.updateWorldMatrix(true, true);
    root.traverse((o) => {
      if ((o as THREE.LOD).isLOD) item.levels.push(o as THREE.LOD);
      const m = o as THREE.Mesh;
      const inst = m.isMesh && batchable(m) ? this.place(m, m.material as THREE.Material) : null;
      if (inst) item.insts.push(inst);
      else if (m.isMesh || (o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Light).isLight) {
        item.own = true;
        if (item.loose.length < 24) item.loose.push({ obj: o, at: new Float64Array(o.matrixWorld.elements) });
      }
    });
    item.nap.moved(root);
    setNap(root, item.nap);
    this.items.set(id, item);
    this.order = null;
    this.roots.set(root, id);
    this.measure(item);
  }

  /** Look at everything in the next frame (the project or the view changed: things are shown, hidden, moved). */
  wake(): void {
    napClock.wake = true;
  }

  /** Batches made elsewhere, of things that are no items (the streets' furniture): sent, culled and kept out of shadow maps like the others. */
  private guests = new Map<CulledBatch, { sphere: THREE.Sphere; casts: boolean }>();

  addGuest(mesh: CulledBatch): void {
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    this.guests.set(mesh, { sphere: mesh.boundingSphere!.clone(), casts: mesh.castShadow });
    this.onCreate?.(mesh as unknown as THREE.BatchedMesh);
  }

  removeGuest(mesh: CulledBatch): void {
    this.guests.delete(mesh);
  }

  /** The graphics card lost everything it had (the browser gave its memory to somebody else): send it again. */
  restore(): void {
    for (const b of this.batches.values()) b.mesh.forget();
    for (const m of this.guests.keys()) m.forget();
  }

  /** bytes of geometry the batches hold on the graphics card, and use (diagnostics) */
  gpuBytes(): { held: number; used: number } {
    const sum = { held: 0, used: 0 };
    for (const mesh of [...[...this.batches.values()].map((b) => b.mesh), ...this.guests.keys()]) {
      const n = mesh.gpuBytes;
      sum.held += n.held;
      sum.used += n.used;
    }
    return sum;
  }

  /** Give an item's meshes back to normal rendering (and drop its instances). */
  remove(id: string): void {
    const item = this.items.get(id);
    if (!item) return;
    this.total.shown -= item.shown;
    this.total.far -= item.farLods;
    for (const inst of item.insts) {
      this.unplace(inst);
      inst.mesh.visible = true;
    }
    this.items.delete(id);
    setNap(item.root, null);
    item.nap.turns = null;
    this.order = null;
    if (this.roots.get(item.root) === id) this.roots.delete(item.root);
    this.dirty.delete(id);
  }

  /** Something under an item changed its meshes (a model swapped in): batch that item again (`now`: at once, else at the next sync). */
  refresh(obj: THREE.Object3D, now = false): void {
    for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
      const id = this.roots.get(o);
      if (id !== undefined) {
        if (now) {
          this.dirty.delete(id);
          this.add(id, o);
        } else this.dirty.add(id);
        return;
      }
    }
  }

  private measure(item: Item): void {
    const e = item.root.matrixWorld.elements;
    item.center.set(e[12], e[13], e[14]);
    let r = 0;
    for (const inst of item.insts) r = Math.max(r, inst.center.distanceTo(item.center) + inst.radius);
    item.radius = r;
  }

  private batchFor(mesh: THREE.Mesh, material: THREE.Material): Batch {
    const mkey = this.mergeColors ? materialKey(material) : material.uuid;
    const layer = (mesh.userData.depthLayer as number | undefined) ?? 0;
    const rest = `|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}${layer ? `d${layer}` : ''}|${layout(mesh.geometry)}`;
    const key = mkey + rest;
    let b = this.batches.get(key);
    if (!b) {
      const g = mesh.geometry;
      const verts = Math.max(1024, g.attributes.position.count * 4);
      const index = Math.max(2048, (g.index ? g.index.count : g.attributes.position.count) * 4);
      const bm = new CulledBatch(16, verts, index, material);
      if (this.gl) bm.useGpu(this.gl);
      bm.castShadow = mesh.castShadow;
      bm.receiveShadow = mesh.receiveShadow;
      // (instances are culled one by one, the whole batch first by the sphere around them all)
      const sphere = new THREE.Sphere();
      bm.frustumCulled = true;
      bm.boundingSphere = sphere;
      bm.perObjectFrustumCulled = true;
      bm.sortObjects = false;
      if (layer) bm.pushBack(layer);
      bm.name = `batch:${material.name || material.type}`;
      const merged = mkey !== material.uuid;
      b = { key, sphere, casts: mesh.castShadow, huge: false, seen: 0, seenBySphere: 0, rest, mesh: bm, geos: new Map(), vcap: verts, icap: index, merged, rep: (material as THREE.MeshStandardMaterial).color?.clone() ?? new THREE.Color(1, 1, 1), insts: new Set(), looks: new Map(), shown: 0 };
      this.batches.set(key, b);
      this.group.add(bm);
      this.onCreate?.(bm as unknown as THREE.BatchedMesh);
    }
    return b;
  }

  private place(mesh: THREE.Mesh, material: THREE.Material): Inst | null {
    const b = this.batchFor(mesh, material);
    const bm = b.mesh;
    const src = mesh.geometry;
    let geo = b.geos.get(src);
    if (!geo) {
      const add = withIndex(src);
      const nv = add.attributes.position.count;
      const ni = add.index!.count;
      const full = () => bm.unusedVertexCount < nv || bm.unusedIndexCount < ni;
      // (deleted geometries leave holes: compact first, grow if that is not enough)
      if (full() && b.geos.size) bm.optimize();
      if (full()) {
        const usedV = b.vcap - bm.unusedVertexCount;
        const usedI = b.icap - bm.unusedIndexCount;
        b.vcap = Math.max((usedV + nv) * 2, 1024);
        b.icap = Math.max((usedI + ni) * 2, 2048);
        bm.setGeometrySize(b.vcap, b.icap);
      }
      let id: number;
      try {
        id = bm.addGeometry(add);
      } catch {
        return null;
      }
      geo = { id, refs: 0 };
      b.geos.set(src, geo);
    }
    if (bm.instanceCount >= bm.maxInstanceCount) bm.setInstanceCount(bm.maxInstanceCount * 2);
    let id: number;
    try {
      id = bm.addInstance(geo.id);
    } catch {
      return null;
    }
    geo.refs++;
    if (!src.boundingSphere) src.computeBoundingSphere();
    const color = b.merged ? (material as THREE.MeshStandardMaterial).color.clone() : null;
    const inst: Inst = { mesh, batch: b, id, material, geometry: src, matrix: new THREE.Matrix4(), center: new THREE.Vector3(), radius: 0, cell: NaN, visible: true, far: false, version: material.version, color };
    // (a merged batch always has instance colours: its shader program never changes when one is set)
    if (b.merged) this.setColor(inst);
    b.insts.add(inst);
    b.shown++;
    this.setMatrix(inst);
    mesh.visible = false;
    return inst;
  }

  private setColor(inst: Inst): void {
    const rep = inst.batch.rep;
    const c = inst.color!;
    inst.batch.mesh.setColorAt(inst.id, _c.setRGB(c.r / rep.r, c.g / rep.g, c.b / rep.b));
  }

  private unplace(inst: Inst): void {
    const b = inst.batch;
    this.leaveCell(inst);
    b.mesh.deleteInstance(inst.id);
    b.insts.delete(inst);
    if (inst.visible) b.shown--;
    const geo = b.geos.get(inst.geometry);
    if (geo && --geo.refs <= 0) {
      b.mesh.deleteGeometry(geo.id);
      b.geos.delete(inst.geometry);
    }
    if (b.geos.size === 0) {
      this.group.remove(b.mesh);
      b.mesh.dispose();
      if (this.batches.get(b.key) === b) this.batches.delete(b.key);
    }
  }

  private setMatrix(inst: Inst): void {
    const w = inst.mesh.matrixWorld;
    inst.matrix.copy(w);
    inst.batch.mesh.setMatrixAt(inst.id, w);
    _sphere.copy(inst.geometry.boundingSphere!).applyMatrix4(w);
    inst.center.copy(_sphere.center);
    inst.radius = _sphere.radius;
    inst.batch.mesh.setSphereAt(inst.id, _sphere.center, _sphere.radius);
    inst.batch.sphere.union(_sphere);
    this.enterCell(inst);
  }

  /** Count the instance in the shadow cell of its middle (after it moved: in the new one). */
  private enterCell(inst: Inst): void {
    const c = inst.center;
    const r = inst.radius;
    if (r > CELL_REACH) {
      this.leaveCell(inst);
      inst.batch.huge = true;
      return;
    }
    const key = cellKey(Math.floor(c.x / SHADOW_CELL), Math.floor(c.z / SHADOW_CELL));
    let cell = this.cells.get(key);
    if (key !== inst.cell) {
      this.leaveCell(inst);
      if (!cell) this.cells.set(key, (cell = { batches: new Map(), lo: Infinity, hi: -Infinity, reach: 0 }));
      cell.batches.set(inst.batch, (cell.batches.get(inst.batch) ?? 0) + 1);
      inst.cell = key;
    }
    // (the reach only grows: a cell is seen a little early rather than a shadow missing)
    cell!.lo = Math.min(cell!.lo, c.y - r);
    cell!.hi = Math.max(cell!.hi, c.y + r);
    cell!.reach = Math.max(cell!.reach, r);
  }

  private leaveCell(inst: Inst): void {
    const key = inst.cell;
    if (Number.isNaN(key)) return;
    inst.cell = NaN;
    const cell = this.cells.get(key);
    if (!cell) return;
    const n = (cell.batches.get(inst.batch) ?? 1) - 1;
    if (n > 0) cell.batches.set(inst.batch, n);
    else cell.batches.delete(inst.batch);
    if (!cell.batches.size) this.cells.delete(key);
  }

  /**
   * Before the shadow maps are drawn: only batches with instances in the cells that `volumes` see cast
   * shadows (each still culls its instances one by one). Every shadow map drawn this frame must be among
   * `volumes` (an orthographic camera with up-to-date matrices, or a point light's sphere); a batch that
   * casts nowhere costs nothing.
   */
  cullShadows(volumes: readonly ShadowVolume[]): void {
    const round = ++this.round;
    const C = SHADOW_CELL;
    for (const v of volumes) {
      let x0: number, x1: number, z0: number, z1: number;
      let frustum: THREE.Frustum | null = null;
      let sphere: THREE.Sphere | null = null;
      if ('camera' in v) {
        const cam = v.camera;
        frustum = _frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
        x0 = z0 = Infinity;
        x1 = z1 = -Infinity;
        for (let i = 0; i < 8; i++) {
          _corner.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1).unproject(cam);
          x0 = Math.min(x0, _corner.x);
          x1 = Math.max(x1, _corner.x);
          z0 = Math.min(z0, _corner.z);
          z1 = Math.max(z1, _corner.z);
        }
      } else {
        sphere = v.sphere;
        x0 = sphere.center.x - sphere.radius;
        x1 = sphere.center.x + sphere.radius;
        z0 = sphere.center.z - sphere.radius;
        z1 = sphere.center.z + sphere.radius;
      }
      if (!(x1 - x0 < 1e5 && z1 - z0 < 1e5)) {
        // (a volume without bounds: everything casts)
        for (const b of this.batches.values()) b.seen = b.seenBySphere = round;
        continue;
      }
      // cells whose instances may reach into the volume (an instance reaches out of its cell by its radius)
      const ix0 = Math.floor((x0 - CELL_REACH) / C);
      const ix1 = Math.floor((x1 + CELL_REACH) / C);
      const iz0 = Math.floor((z0 - CELL_REACH) / C);
      const iz1 = Math.floor((z1 + CELL_REACH) / C);
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const cell = this.cells.get(cellKey(ix, iz));
          if (!cell) continue;
          const r = cell.reach;
          _box.min.set(ix * C - r, cell.lo, iz * C - r);
          _box.max.set((ix + 1) * C + r, cell.hi, (iz + 1) * C + r);
          if (frustum ? !frustum.intersectsBox(_box) : !sphere!.intersectsBox(_box)) continue;
          for (const b of cell.batches.keys()) {
            b.seen = round;
            if (sphere) b.seenBySphere = round;
          }
        }
      }
    }
    let n = 0;
    let lamps = false;
    for (const v of volumes) if ('sphere' in v) lamps = true;
    for (const b of this.batches.values()) {
      let cast = b.casts && (b.huge || b.seen === round);
      // (a cell is wide: of the batches in the cells a map sees, half have nothing in its very view. Hidden
      // instances count: `sync` may show them before the map is drawn)
      if (cast && b.seenBySphere !== round && !(b.huge && lamps)) {
        cast = false;
        for (const v of volumes) if ('camera' in v && b.mesh.sees(v.camera, true)) cast = true;
      }
      if (b.mesh.castShadow !== cast) b.mesh.castShadow = cast;
      if (cast && b.mesh.visible) n++;
    }
    for (const [mesh, g] of this.guests) {
      const cast = g.casts && volumes.some((v) => ('camera' in v ? mesh.sees(v.camera, true) : mesh.near(v.sphere)));
      if (mesh.castShadow !== cast) mesh.castShadow = cast;
      if (cast) n++;
    }
    this.shadowBatches = n;
  }

  /** Is the mesh shown by its scene graph (ignoring its own flag, which the batch owns)? Memoized per frame. */
  private shown(mesh: THREE.Object3D): boolean {
    const memo = this.shownMemo;
    let o = mesh.parent;
    // (nearly always: a sibling asked before)
    const known = o ? memo.get(o) : false;
    if (known !== undefined) return known;
    let res: boolean | undefined;
    const path: THREE.Object3D[] = [];
    while (o) {
      const m = memo.get(o);
      if (m !== undefined) {
        res = m;
        break;
      }
      if (!o.visible) {
        res = false;
        break;
      }
      path.push(o);
      if ((o as THREE.Scene).isScene) {
        res = true;
        break;
      }
      o = o.parent;
    }
    res ??= false;
    // (an invisible node hides everything below it; a visible chain up to the scene shows it)
    for (const p of path) memo.set(p, res);
    return res;
  }

  /** Follow the originals (call after the world matrices are up to date, before rendering). */
  sync(camera: THREE.Camera): void {
    this.frame = napClock.frame;
    // items whose model arrived since they were batched are batched again: those reported (`refresh`)
    // at once, the rest found by a mesh count spread over the frames
    if (this.dirty.size) {
      for (const id of this.dirty) {
        const item = this.items.get(id);
        if (item) this.add(id, item.root);
      }
      this.dirty.clear();
    }
    if (this.items.size) {
      // (a change of the list is rare: the ids are copied only then)
      const { ids } = this.ordered();
      const n = Math.max(1, Math.ceil(ids.length / 60));
      for (let k = 0; k < n; k++) {
        const id = ids[this.recount++ % ids.length];
        const item = this.items.get(id);
        if (item && countMeshes(item.root) !== item.meshes) this.add(id, item.root);
      }
    }
    // batches drawn with a member's material: follow a change of that material's colour
    for (const b of this.batches.values()) {
      if (!b.merged) continue;
      const c = (b.mesh.source as THREE.MeshStandardMaterial).color;
      if (c.r !== b.rep.r || c.g !== b.rep.g || c.b !== b.rep.b) {
        if (c.r > 1e-4 && c.g > 1e-4 && c.b > 1e-4) {
          b.rep.copy(c);
          for (const inst of b.insts) this.setColor(inst);
        }
      }
    }
    this.shownMemo.clear();
    const eye = camera.getWorldPosition(_v);
    const min = this.minSize;
    const near = this.nearDistance;
    // (the camera is somewhere else altogether: everything is looked at afresh)
    const jumped = this.eye.distanceToSquared(eye) > 900;
    this.eye.copy(eye);
    const st = this.stats;
    st.culled = st.merged = st.followed = 0;
    // what stands still is looked at every few frames, the farther away the fewer (its size on screen changes
    // slowly), in the frames its matrices are worked out (render/napping.ts)
    const { items, turns } = this.ordered();
    const all = jumped || napClock.wake;
    const frame = this.frame;
    for (let k = 0; k < items.length; k++) {
      const n = turns[k];
      if (n > 1 && !all && (frame + k) % n !== 0) continue;
      this.follow(items[k], eye, camera);
    }
    for (const nap of napClock.stirred) {
      nap.stirred = false;
      const item = items[nap.phase];
      if (item?.nap !== nap) continue;
      item.lively = frame + LIVELY;
      if (turns[nap.phase] > 1) this.follow(item, eye, camera);
    }
    napClock.stirred.length = 0;
    let drawn = 0;
    // (now and then: does one of them hold much more room than it needs, after its items were swapped for others?)
    let tidy = frame % 16 === 0 ? (frame / 16) % Math.max(1, this.batches.size) : -1;
    for (const b of this.batches.values()) {
      if (tidy-- === 0) b.mesh.tidy();
      b.mesh.flush();
      const on = b.shown > 0;
      if (b.mesh.visible !== on) b.mesh.visible = on;
      // (nothing of it in view, and no shadow map wants it: the renderer passes it by. Not `visible`: a new
      // batch behind the camera still gets its shader prepared, see ShaderWarmup)
      // (one that only casts a shadow into the picture: found by the shadow maps alone, see `forShadows`)
      const wanted = on && b.mesh.sees(camera, false, true);
      b.mesh.boundingSphere = wanted ? b.sphere : NOWHERE;
      if (wanted) drawn++;
    }
    for (const [mesh, g] of this.guests) {
      mesh.flush();
      mesh.farScale = this.lodScale;
      const wanted = mesh.sees(camera, false, true);
      mesh.boundingSphere = wanted ? g.sphere : NOWHERE;
      if (wanted) drawn++;
    }
    st.meshes = this.total.shown;
    st.lodFar = this.total.far;
    st.batches = drawn;
    napClock.frame++;
    napClock.wake = false;
  }

  /** The renderer has listed what the camera sees and turns to the shadow maps: what casts one is found again. */
  forShadows(): void {
    for (const b of this.batches.values()) {
      if (!b.mesh.castShadow || b.shown === 0) continue;
      b.mesh.boundingSphere = b.sphere;
      if (b.merged) b.mesh.uncoloured(true);
    }
    for (const [mesh, g] of this.guests) if (mesh.castShadow) mesh.boundingSphere = g.sphere;
  }

  /** The shadow maps are done. */
  afterShadows(): void {
    for (const b of this.batches.values()) if (b.merged) b.mesh.uncoloured(false);
  }

  /** Before the renderer looks for what to draw: until `endRender` it sees only the items that draw something by themselves. */
  beginRender(): void {
    for (const g of this.ordered().groups) g.beginRender();
  }

  /** After a render: the groups hold all their items again. */
  endRender(): void {
    if (this.order) for (const g of this.order.groups) g.endRender();
  }

  private ordered(): Order {
    if (this.order) return this.order;
    const items = [...this.items.values()];
    const groups = new Set<NapGroup>();
    const turns = new Uint8Array(items.length);
    items.forEach((item, k) => {
      item.nap.phase = k;
      item.nap.turns = turns;
      turns[k] = item.nap.every;
      const g = item.root.parent;
      if (g instanceof NapGroup) {
        groups.add(g);
        g.relist();
      }
    });
    return (this.order = { ids: [...this.items.keys()], items, turns, groups: [...groups] });
  }

  /** Bring an item's instances up to date, and set when to look at it again. */
  private follow(item: Item, eye: THREE.Vector3, camera: THREE.Camera): void {
    const st = this.stats;
    const min = this.minSize;
    const near = this.nearDistance;
    const e = item.root.matrixWorld.elements;
    const reach = Math.hypot(e[12] - eye.x, e[13] - eye.y, e[14] - eye.z) - item.radius;
    st.followed++;
    this.total.shown -= item.shown;
    this.total.far -= item.farLods;
    item.shown = item.farLods = 0;
    // levels of detail first (they decide which meshes the scene graph shows)
    for (const lod of item.lods) {
      const le = lod.node.matrixWorld.elements;
      const dist = Math.hypot(le[12] - eye.x, le[13] - eye.y, le[14] - eye.z);
      const limit = lod.dist * this.lodScale;
      const far = lod.isFar ? dist > limit * 0.92 : dist > limit;
      if (far !== lod.isFar) {
        lod.isFar = far;
        lod.near.visible = !far;
        lod.far.visible = far;
      }
      if (far) item.farLods++;
    }
    for (const lod of item.levels) if (lod.autoUpdate) lod.update(camera);
    let moved = false;
    for (let i = 0; i < item.insts.length; i++) {
      const inst = item.insts[i];
      const mesh = inst.mesh;
      // someone else showed it again: it is no longer ours
      if (mesh.visible) {
        this.unplace(inst);
        item.insts.splice(i--, 1);
        item.own = true;
        continue;
      }
      // a different material (a lamp switched on or off) or a changed one: move to the right batch
      if (mesh.material !== inst.material || mesh.geometry !== inst.geometry || (inst.batch.merged && this.diverged(inst))) {
        this.unplace(inst);
        mesh.visible = true;
        const ok = batchable(mesh) ? this.place(mesh, mesh.material as THREE.Material) : null;
        if (ok) item.insts[i] = ok;
        else {
          item.insts.splice(i--, 1);
          item.own = true;
        }
        continue;
      }
      if (inst.color) {
        st.merged++;
        const c = (inst.material as THREE.MeshStandardMaterial).color;
        if (c.r !== inst.color.r || c.g !== inst.color.g || c.b !== inst.color.b) {
          inst.color.copy(c);
          this.setColor(inst);
        }
      }
      if (movedMatrix(inst.matrix.elements, mesh.matrixWorld.elements)) {
        this.setMatrix(inst);
        moved = true;
      }
      let visible = this.shown(mesh);
      if (visible && min > 0) {
        // screen-size culling with a little hysteresis (no popping back and forth at the threshold)
        const d = Math.max(1e-3, inst.center.distanceTo(eye) - inst.radius);
        const size = inst.radius / d;
        inst.far = inst.far ? size < min * 1.25 : size < min;
        if (inst.far) {
          visible = false;
          st.culled++;
        }
      }
      if (visible !== inst.visible) {
        inst.visible = visible;
        inst.batch.mesh.setVisibleAt(inst.id, visible);
        inst.batch.shown += visible ? 1 : -1;
      }
      if (visible) item.shown++;
    }
    this.total.shown += item.shown;
    this.total.far += item.farLods;
    for (const l of item.loose) {
      if (!movedMatrix(l.at, l.obj.matrixWorld.elements)) continue;
      l.at.set(l.obj.matrixWorld.elements);
      moved = true;
    }
    if (moved) {
      item.lively = this.frame + LIVELY;
      this.measure(item);
    }
    const lively = this.frame < item.lively;
    const every = reach <= near * 0.12 ? 1 : lively ? (reach <= near * 2 ? 1 : 2) : reach <= near * 0.4 ? this.naps : reach <= near ? this.naps + 2 : reach <= near * 2 ? this.slices : this.slices * 2;
    item.nap.rest(every);
    // (close by, something may be put into it at any time: a flame, a stream of water)
    item.nap.hush(!item.own && reach > near * 0.4);
  }

  /** A member of a merged batch no longer draws like the batch's material (but for the colour)? */
  private diverged(inst: Inst): boolean {
    const m = inst.material;
    const b = inst.batch;
    const rep = b.mesh.source;
    if (m.version === inst.version) {
      if (m === rep) return false;
      let look = b.looks.get(m);
      if (!look) b.looks.set(m, (look = { next: 0, same: true }));
      if (this.frame >= look.next) {
        look.same = sameLook(m, rep);
        look.next = this.frame + this.lookEvery;
      }
      if (look.same) return false;
      look.next = 0;
    }
    // the batch's own material changed (e.g. textures upgraded in place): the batch goes under its new key,
    // so that the members that still look as before gather in a new batch instead of coming back here
    const nk = materialKey(rep) + b.rest;
    if (nk !== b.key && this.batches.get(b.key) === b && !this.batches.has(nk)) {
      this.batches.delete(b.key);
      b.key = nk;
      this.batches.set(nk, b);
    }
    return true;
  }

  dispose(): void {
    for (const id of [...this.items.keys()]) this.remove(id);
    for (const b of this.batches.values()) b.mesh.dispose();
    this.batches.clear();
  }
}

/** The batches of the running engine (set by the Engine; item layers register their items here). */
export const itemBatches: { current: StaticBatches | null } = { current: null };
