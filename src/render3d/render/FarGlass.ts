import * as THREE from 'three';
import { layout, withIndex } from '../StaticBatches';
import { CulledBatch } from './CulledBatch';
import { farLimit, type CullEntry } from './farCull';
import { indoorView } from './indoorView';

/**
 * Window glass of the buildings. Every pane is a transparent mesh of its own – sorted, and close by it may
 * open – and a street shows hundreds of them. Beyond `NEAR` metres they are drawn from here instead, one
 * draw call per material: which pane of two is blended first does not show on a faint reflection that far
 * away. Farther still (a few pixels) they are not drawn at all, as before.
 *
 * Only the drawing moves: the mesh is hidden (with a mark of its own) while its instance stands in.
 */
const NEAR = 28;
const MARK = 'farGlass';
const WAIT_MASK = (1 << 31) >>> 0;

interface Pane extends CullEntry {
  batch: CulledBatch;
  id: number;
  /** 0: drawn by its own mesh, 1: by the batch, 2: not at all */
  state: 0 | 1 | 2;
}

export class FarGlass {
  readonly group = new THREE.Group();
  private panes: Pane[] = [];
  private of: readonly CullEntry[] | null = null;
  private at = 0;
  /** (as FarCuller) a batch was made */
  onCreate: ((mesh: THREE.Mesh) => void) | null = null;

  constructor() {
    this.group.name = 'far-glass';
  }

  /** The buildings' panes (null: none, every mesh draws itself again). Cheap for the same list. */
  set(list: readonly CullEntry[] | null): void {
    if (list === this.of) return;
    this.clear();
    this.of = list;
    if (!list?.length) return;
    const kinds = new Map<string, { list: CullEntry[]; geos: Map<THREE.BufferGeometry, number>; v: number; i: number }>();
    for (const e of list) {
      const m = e.obj as THREE.Mesh;
      const key = `${(m.material as THREE.Material).uuid}|${m.receiveShadow ? 1 : 0}|${layout(m.geometry)}`;
      let k = kinds.get(key);
      if (!k) kinds.set(key, (k = { list: [], geos: new Map(), v: 0, i: 0 }));
      k.list.push(e);
      if (k.geos.has(m.geometry)) continue;
      const g = withIndex(m.geometry);
      k.geos.set(m.geometry, -1);
      k.v += g.attributes.position.count;
      k.i += g.index!.count;
    }
    for (const k of kinds.values()) {
      const first = k.list[0].obj as THREE.Mesh;
      const batch = new CulledBatch(k.list.length, k.v, k.i, first.material as THREE.Material);
      batch.name = 'far-glass';
      batch.sortObjects = false;
      batch.frustumCulled = false;
      batch.receiveShadow = first.receiveShadow;
      // (what is far is drawn before the glass, water and smoke nearby)
      batch.renderOrder = first.renderOrder - 1;
      for (const g of k.geos.keys()) k.geos.set(g, batch.addGeometry(withIndex(g)));
      for (const e of k.list) {
        const id = batch.addInstance(k.geos.get((e.obj as THREE.Mesh).geometry)!);
        batch.setMatrixAt(id, e.obj.matrixWorld);
        batch.setSphereAt(id, e.center!, e.r);
        batch.setVisibleAt(id, false);
        this.panes.push({ ...e, batch, id, state: 0 });
      }
      this.group.add(batch);
      this.onCreate?.(batch as unknown as THREE.Mesh);
    }
  }

  clear(): void {
    for (const p of this.panes) FarGlass.put(p, 0);
    this.panes = [];
    for (const b of [...this.group.children] as CulledBatch[]) {
      this.group.remove(b);
      b.dispose();
    }
    this.of = null;
  }

  private static put(p: Pane, state: 0 | 1 | 2): void {
    if (p.state === state) return;
    const o = p.obj;
    if (state === 0) {
      if (o.userData[MARK]) {
        delete o.userData[MARK];
        o.visible = true;
      }
    } else if (p.state === 0) {
      // (something else hid it: it stays away)
      if (!o.visible) return;
      o.visible = false;
      o.userData[MARK] = true;
      // (a window left open stays open)
      p.batch.setMatrixAt(p.id, o.matrixWorld);
    }
    p.state = state;
    p.batch.setVisibleAt(p.id, state === 1);
  }

  /** Look at a slice of the panes (`theta`: see `farCull.ts#cullTheta`). */
  update(eye: THREE.Vector3, theta: number, share = 0.25, min = 120): void {
    const n = this.panes.length;
    if (!n) return;
    const k = Math.min(n, Math.max(min, Math.ceil(n * share)));
    for (let i = 0; i < k; i++) {
      if (this.at >= n) this.at = 0;
      const p = this.panes[this.at++];
      const c = p.center!;
      const d = c.distanceTo(eye);
      if (indoorView.on && !indoorView.sees(c.x, c.y, c.z, p.r)) FarGlass.put(p, 2);
      else if (d > farLimit(p.r, theta, p.minDist) * (p.state === 2 ? 0.92 : 1)) FarGlass.put(p, 2);
      // (a new batch waits for its shader: the meshes draw themselves until then)
      else if (d > NEAR * (p.state === 0 ? 1 : 0.92) && p.batch.layers.mask >>> 0 !== WAIT_MASK) FarGlass.put(p, 1);
      else FarGlass.put(p, 0);
    }
  }
}
