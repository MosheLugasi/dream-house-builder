import * as THREE from 'three';
import { CulledBatch } from '../render/CulledBatch';

/**
 * Terrain chunks of one level of detail, drawn with one draw call: the open country round the town is
 * ~400 far chunks in every view that reaches the horizon, and drawn one by one they were a fifth of a
 * frame's draw calls even inside a house. All chunks of a level have the same number of vertices and
 * triangles, so the batch is a row of equal slots, and a chunk that is dropped leaves its slot to the next.
 */
export class ChunkPool {
  readonly mesh: CulledBatch;
  private geoOf: number[] = [];
  private free: number[] = [];
  /** slots shown */
  shown = 0;
  private visible: boolean[] = [];

  constructor(
    readonly capacity: number,
    private readonly vertices: number,
    private readonly indices: number,
    material: THREE.Material,
    layer: number,
  ) {
    const bm = new CulledBatch(capacity, capacity * vertices, capacity * indices, material);
    bm.frustumCulled = false;
    bm.sortObjects = false;
    bm.matrixAutoUpdate = false;
    bm.receiveShadow = true;
    bm.visible = false;
    // (a little behind what lies on it)
    bm.pushBack(layer);
    this.mesh = bm;
  }

  /** Take a chunk's geometry in (it can be thrown away afterwards). Returns its slot, or -1 when all are taken. */
  put(geo: THREE.BufferGeometry): number {
    if (geo.attributes.position.count > this.vertices || (geo.index?.count ?? 0) > this.indices) return -1;
    let id = this.free.pop();
    if (id === undefined) {
      if (this.geoOf.length >= this.capacity) return -1;
      const g = this.mesh.addGeometry(geo, this.vertices, this.indices);
      id = this.mesh.addInstance(g);
      this.geoOf[id] = g;
    } else this.mesh.setGeometryAt(this.geoOf[id], geo);
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    this.mesh.setSphereAt(id, geo.boundingSphere!.center, geo.boundingSphere!.radius);
    this.visible[id] = false;
    this.show(id, true);
    return id;
  }

  show(id: number, on: boolean): boolean {
    if (this.visible[id] === on && this.mesh.getVisibleAt(id) === on) return false;
    if (this.visible[id] !== on) this.shown += on ? 1 : -1;
    this.visible[id] = on;
    this.mesh.setVisibleAt(id, on);
    this.mesh.visible = this.shown > 0;
    return true;
  }

  drop(id: number): void {
    this.show(id, false);
    this.free.push(id);
  }

  dispose(): void {
    this.mesh.dispose();
  }
}
