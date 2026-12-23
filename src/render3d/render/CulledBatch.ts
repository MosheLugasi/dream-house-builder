import * as THREE from 'three';
import { GpuGeometry, type Piece } from './GpuGeometry';
import { forBatches } from './drawnAs';
import { indoorView } from './indoorView';

/**
 * A `BatchedMesh` that is cheap to look through. three's own one, for every batch and every pass, takes
 * each instance's matrix apart to find its bounding sphere and then sends the list of what is in view to
 * the GPU again, changed or not: with a city of ~28 000 instances in several hundred batches that was
 * most of the main thread's work in a frame. Here
 *  - the instances' world-space spheres are kept in one flat array (the owner sets them with the matrix),
 *  - the planes of a view are taken from its camera once, not once per batch,
 *  - the main view and the shadow maps have a list each, and a list goes to the GPU only when it changed –
 *    which for most batches is seldom.
 *
 * The batch must not have a transform of its own (instance matrices are world matrices).
 *
 * Given a `GpuGeometry` it has no copy of its geometry in memory either: three's batch keeps every vertex a
 * second time (with room to grow: 300 MB for the city), only to send it to the graphics card once.
 */

/** the parts of three's BatchedMesh used here (r187, private there: `tests/culledBatch.test.ts` guards them) */
interface Internals {
  _instanceInfo: Array<{ visible: boolean; active: boolean; geometryIndex: number }>;
  _geometryInfo: Piece[];
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
  _multiDrawBytesPerElement: number;
  _indirectTexture: THREE.DataTexture;
  _visibilityChanged: boolean;
  _geometryInitialized: boolean;
  _maxVertexCount: number;
  _maxIndexCount: number;
  _nextVertexStart: number;
  _nextIndexStart: number;
}

/** bytes of one index */
const indexBytes = (g: THREE.BufferGeometry): number => {
  const i = g.index as (THREE.BufferAttribute & { elementSize?: number }) | null;
  return i ? i.elementSize ?? (i.array as Uint16Array).BYTES_PER_ELEMENT : 1;
};

const planes = new Float64Array(24);
const last = new Float64Array(16);
let haveLast = false;
const _m = new THREE.Matrix4();
const _frustum = new THREE.Frustum();

/** The planes of a camera's view (six times a, b, c, d; inside is positive). */
function setPlanes(camera: THREE.Camera): void {
  const e = _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  let same = haveLast;
  for (let i = 0; i < 16; i++) {
    if (last[i] !== e[i]) {
      last[i] = e[i];
      same = false;
    }
  }
  if (same) return;
  haveLast = true;
  const cam = camera as THREE.Camera & { reversedDepth?: boolean };
  _frustum.setFromProjectionMatrix(_m, camera.coordinateSystem, cam.reversedDepth ?? false);
  for (let i = 0; i < 6; i++) {
    const p = _frustum.planes[i];
    planes[i * 4] = p.normal.x;
    planes[i * 4 + 1] = p.normal.y;
    planes[i * 4 + 2] = p.normal.z;
    planes[i * 4 + 3] = p.constant;
  }
}

/** Does the sphere at `k` reach into the current planes? */
function inside(s: Float32Array, k: number): boolean {
  const p = planes;
  const x = s[k];
  const y = s[k + 1];
  const z = s[k + 2];
  const r = -s[k + 3];
  return (
    p[0] * x + p[1] * y + p[2] * z + p[3] >= r &&
    p[4] * x + p[5] * y + p[6] * z + p[7] >= r &&
    p[8] * x + p[9] * y + p[10] * z + p[11] >= r &&
    p[12] * x + p[13] * y + p[14] * z + p[15] >= r &&
    p[16] * x + p[17] * y + p[18] * z + p[19] >= r &&
    p[20] * x + p[21] * y + p[22] * z + p[23] >= r
  );
}

/** Lists sent to the GPU / looked through since the start (diagnostics). */
export const batchStats = { uploads: 0, passes: 0, empty: 0 };

export class CulledBatch extends THREE.BatchedMesh {
  /** world-space bounding sphere per instance: x, y, z, r */
  private spheres = new Float32Array(64);
  /** the main picture leaves an instance out from this far (m; 0: never) × `farScale` */
  private fars: Float32Array | null = null;
  farScale = 1;
  /** the list of the shadow maps (made when the batch first casts) */
  private shadowIds: THREE.DataTexture | null = null;
  private mainIds: THREE.DataTexture | null = null;
  private store: GpuGeometry | null = null;
  private colours: THREE.DataTexture | null = null;

  /** @param source its material (the renderer is given a stand-in of it, `drawnAs.ts`) */
  constructor(instances: number, vertices: number, indices: number, readonly source: THREE.Material) {
    super(instances, vertices, indices, forBatches(source, false));
  }

  override setColorAt(id: number, color: THREE.Color): void {
    if (!(this as unknown as { _colorsTexture: unknown })._colorsTexture) this.material = forBatches(this.source, true);
    super.setColorAt(id, color);
  }

  /** Keep the geometry on the graphics card only (before the first one is added). `flush` before every render. */
  useGpu(gl: WebGL2RenderingContext): void {
    this.store = new GpuGeometry(gl);
  }

  /** While shadow maps are drawn: a shadow has no colour, and one shader for all batches need not be switched. */
  uncoloured(on: boolean): void {
    const t = this as unknown as { _colorsTexture: THREE.DataTexture | null };
    if (on) {
      if (!t._colorsTexture) return;
      this.colours = t._colorsTexture;
      t._colorsTexture = null;
    } else if (this.colours) {
      t._colorsTexture = this.colours;
      this.colours = null;
    }
  }

  /** bytes of the geometry on the graphics card / of those in use (0: three's own way) */
  get gpuBytes(): { held: number; used: number } {
    return this.store?.bytes((this as unknown as Internals)._geometryInfo) ?? { held: 0, used: 0 };
  }

  /** Send what was added since the last time to the graphics card. */
  flush(): void {
    const t = this as unknown as Internals;
    const g = this.store?.flush(t._geometryInfo, this.geometry);
    if (g) this.geometry = g;
  }

  /** The graphics card lost everything: send it all again with the next `flush`. */
  forget(): void {
    this.store?.forget();
  }

  /** Give back room on the graphics card that deleted geometries left (does nothing when there is little). */
  tidy(): void {
    if (this.store?.loose((this as unknown as Internals)._geometryInfo)) this.optimize();
  }

  // (three's private methods: the first geometry decides the attributes; a geometry gets its place)
  _initializeGeometry(reference: THREE.BufferGeometry): void {
    const t = this as unknown as Internals;
    if (this.store) {
      if (t._geometryInitialized) return;
      if (this.store.start(reference, this.geometry)) {
        t._geometryInitialized = true;
        return;
      }
      // (attributes of a kind it does not know)
      this.store = null;
    }
    (THREE.BatchedMesh.prototype as unknown as { _initializeGeometry(g: THREE.BufferGeometry): void })._initializeGeometry.call(this, reference);
  }

  override setGeometryAt(id: number, geometry: THREE.BufferGeometry): number {
    if (!this.store) return super.setGeometryAt(id, geometry);
    const t = this as unknown as Internals;
    const at = t._geometryInfo[id];
    const n = geometry.attributes.position.count;
    const m = geometry.index!.count;
    if (n > at.reservedVertexCount || m > at.reservedIndexCount) throw new Error('batch: the geometry does not fit its place');
    at.vertexCount = n;
    at.start = at.indexStart;
    at.count = at.indexCount = m;
    at.boundingBox = geometry.boundingBox?.clone() ?? null;
    at.boundingSphere = geometry.boundingSphere?.clone() ?? null;
    t._visibilityChanged = true;
    this.store.put(id, geometry);
    return id;
  }

  override deleteGeometry(id: number): this {
    super.deleteGeometry(id);
    this.store?.drop(id);
    return this;
  }

  /** (with a store only the places change here: `flush` moves the geometries) */
  override optimize(): this {
    if (!this.store) return super.optimize();
    const t = this as unknown as Internals;
    let v = 0;
    let i = 0;
    for (const at of t._geometryInfo.filter((p) => p.active).sort((a, b) => a.vertexStart - b.vertexStart)) {
      at.vertexStart = v;
      at.start = at.indexStart = i;
      v += at.reservedVertexCount;
      i += at.reservedIndexCount;
    }
    t._nextVertexStart = v;
    t._nextIndexStart = i;
    t._visibilityChanged = true;
    this.store.changed = true;
    return this;
  }

  override setGeometrySize(vertices: number, indices: number): void {
    if (!this.store) return super.setGeometrySize(vertices, indices);
    const t = this as unknown as Internals;
    if (t._nextVertexStart > vertices || t._nextIndexStart > indices) throw new Error('batch: cannot shrink below what is in use');
    t._maxVertexCount = vertices;
    t._maxIndexCount = indices;
  }

  setSphereAt(id: number, center: THREE.Vector3, radius: number): void {
    if (id * 4 + 4 > this.spheres.length) {
      const more = new Float32Array(Math.max(this.spheres.length * 2, id * 4 + 4));
      more.set(this.spheres);
      this.spheres = more;
    }
    const s = this.spheres;
    const k = id * 4;
    s[k] = center.x;
    s[k + 1] = center.y;
    s[k + 2] = center.z;
    s[k + 3] = radius;
  }

  setFarAt(id: number, far: number): void {
    if (!this.fars || id >= this.fars.length) {
      const more = new Float32Array(Math.max(16, id * 2));
      if (this.fars) more.set(this.fars);
      this.fars = more;
    }
    this.fars[id] = far;
  }

  private tooFar(i: number, camera: THREE.Camera): boolean {
    const far = this.fars![i] * this.farScale;
    if (!far) return false;
    const e = camera.matrixWorld.elements;
    const s = this.spheres;
    const x = s[i * 4] - e[12];
    const y = s[i * 4 + 1] - e[13];
    const z = s[i * 4 + 2] - e[14];
    return x * x + y * y + z * z > far * far;
  }

  /** Does any instance (hidden or not) reach into the sphere? */
  near(sphere: THREE.Sphere): boolean {
    const { x, y, z } = sphere.center;
    const s = this.spheres;
    for (let k = 0, l = (this as unknown as Internals)._instanceInfo.length * 4; k < l; k += 4) {
      const r = s[k + 3] + sphere.radius;
      if ((s[k] - x) ** 2 + (s[k + 1] - y) ** 2 + (s[k + 2] - z) ** 2 < r * r) return true;
    }
    return false;
  }

  /**
   * Is any instance in the camera's view (`all`: hidden ones too; `main`: for the picture itself – not behind
   * the walls of the room the camera is in, not too far)? An empty list would still cost a pass the batch's program and uniforms.
   */
  sees(camera: THREE.Camera, all = false, main = false): boolean {
    setPlanes(camera);
    const walls = main && indoorView.now ? indoorView : null;
    const far = main && !!this.fars;
    const info = (this as unknown as Internals)._instanceInfo;
    const s = this.spheres;
    for (let i = 0, l = info.length; i < l; i++) {
      if (!((all || info[i].visible) && info[i].active && inside(s, i * 4))) continue;
      if (far && this.tooFar(i, camera)) continue;
      if (!walls || walls.sees(s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3])) return true;
    }
    return false;
  }

  private look(camera: THREE.Camera, geometry: THREE.BufferGeometry, main: boolean): void {
    const t = this as unknown as Internals;
    setPlanes(camera);
    const walls = main && indoorView.now ? indoorView : null;
    const far = main && !!this.fars;
    batchStats.passes++;
    const info = t._instanceInfo;
    const geos = t._geometryInfo;
    const starts = t._multiDrawStarts;
    const counts = t._multiDrawCounts;
    const ids = t._indirectTexture.image.data as unknown as Uint32Array;
    const s = this.spheres;
    const bytes = indexBytes(geometry);
    let n = 0;
    let changed = false;
    for (let i = 0, l = info.length; i < l; i++) {
      const it = info[i];
      if (!it.visible || !it.active) continue;
      if (!inside(s, i * 4)) continue;
      if (far && this.tooFar(i, camera)) continue;
      if (walls && !walls.sees(s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3])) continue;
      const g = geos[it.geometryIndex];
      starts[n] = g.start * bytes;
      counts[n] = g.count;
      if (ids[n] !== i) {
        ids[n] = i;
        changed = true;
      }
      n++;
    }
    // (a list made anew – the batch grew – is not on the graphics card yet, whatever it holds)
    if (changed || t._indirectTexture.version === 0) {
      t._indirectTexture.needsUpdate = true;
      batchStats.uploads++;
    }
    if (!n) batchStats.empty++;
    t._multiDrawCount = n;
    t._multiDrawBytesPerElement = bytes;
    t._visibilityChanged = false;
  }

  override onBeforeRender = (_r: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry, _m?: THREE.Material): void => {
    const t = this as unknown as Internals;
    if (this.mainIds) t._indirectTexture = this.mainIds;
    this.look(camera, geometry, true);
  };

  override onBeforeShadow = (_r: THREE.WebGLRenderer, _o: THREE.Object3D, _c: THREE.Camera, shadowCamera: THREE.Camera, geometry: THREE.BufferGeometry): void => {
    const t = this as unknown as Internals;
    const size = t._indirectTexture.image.width;
    if (!this.shadowIds || this.shadowIds.image.width !== size) {
      this.shadowIds?.dispose();
      if (!this.mainIds || this.mainIds.image.width !== size) this.mainIds = t._indirectTexture;
      this.shadowIds = new THREE.DataTexture(new Uint32Array(size * size) as unknown as Uint8Array<ArrayBuffer>, size, size, THREE.RedIntegerFormat, THREE.UnsignedIntType);
    }
    t._indirectTexture = this.shadowIds;
    this.look(shadowCamera, geometry, false);
  };

  /** Draw it `layer` steps behind in depth, as `buildSite.ts#setDepthLayer` does for a mesh. */
  pushBack(layer: number): void {
    const cull = this.onBeforeRender;
    this.onBeforeRender = (r, s, c, g, mat?: THREE.Material): void => {
      cull(r, s, c, g);
      if (!mat) return;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = mat.polygonOffsetUnits = layer;
    };
    this.onAfterRender = (_r, _s, _c, _g, mat): void => {
      mat.polygonOffset = false;
      mat.polygonOffsetFactor = mat.polygonOffsetUnits = 0;
    };
  }

  /** (the lists are made anew at the new size) */
  override setInstanceCount(count: number): void {
    const t = this as unknown as Internals;
    if (this.mainIds) t._indirectTexture = this.mainIds;
    super.setInstanceCount(count);
    this.mainIds = null;
    this.shadowIds?.dispose();
    this.shadowIds = null;
  }

  override dispose(): this {
    const t = this as unknown as Internals;
    if (this.mainIds) t._indirectTexture = this.mainIds;
    this.shadowIds?.dispose();
    this.shadowIds = this.mainIds = null;
    this.store?.dispose();
    return super.dispose() as unknown as this;
  }
}
