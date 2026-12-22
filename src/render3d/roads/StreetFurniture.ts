import * as THREE from 'three';
import { itemBatches, layout, withIndex } from '../StaticBatches';
import { CulledBatch } from '../render/CulledBatch';

/**
 * The streets' lamps, traffic lights, signs and palms: thousands of copies of a few shapes. They used to be
 * one `InstancedMesh` per shape, always drawn as a whole – 100 000 triangles of street lamps in a kitchen,
 * and the same again in the shadow maps. Now the shapes of a material share a batch that leaves out, copy by
 * copy, what is out of view, behind the walls of the room the camera is in, too far to make out, or out of a
 * shadow map's reach (as for the placed items: StaticBatches.ts, which looks after these batches too).
 */

/** one copy of a shape: where it is drawn, so that a knocked-over lamp can lie down */
export interface Part {
  batch: CulledBatch;
  id: number;
  geo: THREE.BufferGeometry;
  base: THREE.Matrix4;
}

interface Shape {
  geo: THREE.BufferGeometry;
  at: THREE.Matrix4[];
  far: number;
}

const _s = new THREE.Sphere();

/** the triangles of one material of a geometry with several */
function groupOf(g: THREE.BufferGeometry, material: number): THREE.BufferGeometry {
  const whole = withIndex(g);
  const index: number[] = [];
  for (const r of g.groups) if (r.materialIndex === material) for (let i = r.start; i < r.start + r.count; i++) index.push(whole.index!.getX(i));
  const out = new THREE.BufferGeometry();
  for (const k of Object.keys(g.attributes)) out.setAttribute(k, g.attributes[k]);
  out.setIndex(index);
  return out;
}

export class StreetFurniture {
  readonly group = new THREE.Group();
  /** the parts drawn at a placement matrix (keyed by the very object given to `add`) */
  readonly parts = new WeakMap<THREE.Matrix4, Part[]>();
  private kinds = new Map<string, { mat: THREE.Material; shadow: boolean; shapes: Shape[] }>();
  private batches: CulledBatch[] = [];

  /** Copies of a shape; not drawn beyond `far` metres (0: always). `build` afterwards. */
  add(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], at: THREE.Matrix4[], far: number, shadow = true): void {
    if (!at.length) return;
    if (Array.isArray(mat)) {
      mat.forEach((m, i) => this.add(groupOf(geo, i), m, at, far, shadow));
      return;
    }
    const key = `${mat.uuid}|${shadow ? 1 : 0}|${layout(geo)}`;
    let k = this.kinds.get(key);
    if (!k) this.kinds.set(key, (k = { mat, shadow, shapes: [] }));
    k.shapes.push({ geo, at, far });
  }

  build(): void {
    const host = itemBatches.current;
    for (const { mat, shadow, shapes } of this.kinds.values()) {
      const sum = (f: (s: Shape) => number): number => shapes.reduce((n, s) => n + f(s), 0);
      const b = new CulledBatch(sum((s) => s.at.length), sum((s) => s.geo.attributes.position.count), sum((s) => withIndex(s.geo).index!.count), mat);
      if (host?.gl) b.useGpu(host.gl);
      b.name = `street:${mat.name || mat.type}`;
      b.sortObjects = false;
      b.frustumCulled = false;
      b.matrixAutoUpdate = false;
      b.castShadow = shadow;
      b.receiveShadow = true;
      for (const s of shapes) {
        const geo = withIndex(s.geo);
        geo.computeBoundingSphere();
        const g = b.addGeometry(geo);
        for (const base of s.at) {
          const part: Part = { batch: b, id: b.addInstance(g), geo, base };
          b.setFarAt(part.id, s.far);
          StreetFurniture.move(part, base);
          let list = this.parts.get(base);
          if (!list) this.parts.set(base, (list = []));
          list.push(part);
        }
      }
      this.batches.push(b);
      this.group.add(b);
      host?.addGuest(b);
    }
    this.kinds.clear();
  }

  static move(p: Part, to: THREE.Matrix4): void {
    // (a lamp knocked over before the street was edited: the street it stood in is gone)
    if (p.batch.userData.gone) return;
    p.batch.setMatrixAt(p.id, to);
    _s.copy(p.geo.boundingSphere!).applyMatrix4(to);
    p.batch.setSphereAt(p.id, _s.center, _s.radius);
  }

  clear(): void {
    for (const b of this.batches) {
      itemBatches.current?.removeGuest(b);
      this.group.remove(b);
      b.userData.gone = true;
      b.dispose();
    }
    this.batches = [];
    this.kinds.clear();
  }
}
