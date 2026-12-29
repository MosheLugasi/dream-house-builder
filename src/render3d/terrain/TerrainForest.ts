import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPlantModel, plantModelNow, type PlantModel } from '../../catalog/items/_modelPlants';
import { M, darken, lighten } from '../../catalog/kit';
import { finishes } from '../../materials/finishes';
import type { TerrainField, TerrainTree } from '../../model/terrain';
import { roadPalmGeoms } from '../roads/RoadView';

/**
 * The trees, bushes and boulders of the terrain (derived, never stored: `TerrainField.trees`), drawn
 * as instanced meshes: one per kind, level of detail and part (bark / leaves), refilled by distance
 * whenever the camera has moved a few meters. Near trees use the photographic plant models' middle
 * level (`public/assets/plants/`), middle-distance ones their far level, the far ones a light
 * procedural cone / crown so that whole wooded mountainsides stay cheap. Until a model has loaded its
 * kind uses the procedural shapes at every distance.
 */

type Kind = TerrainTree['kind'];
const KINDS: Kind[] = ['pine', 'oak', 'olive', 'cypress', 'bush', 'palm', 'rock'];
const FILES: Partial<Record<Kind, string>> = { pine: 'pine', oak: 'oak', olive: 'olive', cypress: 'cypress', bush: 'bush' };
/** height of a tree of scale 1, m */
const HEIGHT: Record<Kind, number> = { pine: 12, oak: 8.5, olive: 6, cypress: 11, bush: 1.4, palm: 1, rock: 1 };

export interface ForestRanges {
  near: number;
  mid: number;
  far: number;
}
export const FOREST_RANGES: Record<'low' | 'normal', ForestRanges> = {
  low: { near: 45, mid: 200, far: 750 },
  normal: { near: 85, mid: 360, far: 1150 },
};

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  shadow: boolean;
}

/** procedural stand-ins: a cone (conifers), a crown (broadleaf), a bush, a boulder */
function farParts(kind: Kind): Part[] {
  const v = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const colorize = (g: THREE.BufferGeometry, hex: string, jitter = 0.08) => {
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = g.attributes.position.getY(i);
      const k = 0.82 + Math.min(0.3, y * 0.02) + (((i * 7919) % 13) / 13 - 0.5) * jitter;
      col[i * 3] = c.r * k;
      col[i * 3 + 1] = c.g * k;
      col[i * 3 + 2] = c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g.toNonIndexed();
  };
  const trunk = (h: number, r: number) => colorize(new THREE.CylinderGeometry(r * 0.7, r, h, 5).translate(0, h / 2, 0), '#5a4432');
  const strip = (g: THREE.BufferGeometry) => {
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'color' && k !== 'normal') g.deleteAttribute(k);
    g.computeVertexNormals();
    return g;
  };
  let parts: THREE.BufferGeometry[];
  switch (kind) {
    case 'pine':
    case 'cypress': {
      const H = kind === 'pine' ? 12 : 11;
      const R = kind === 'pine' ? 2.6 : 1.3;
      parts = [trunk(H * 0.3, 0.25), colorize(new THREE.ConeGeometry(R, H * 0.82, 7).translate(0, H * 0.18 + (H * 0.82) / 2, 0), kind === 'pine' ? '#2f4a2a' : '#2c4428')];
      break;
    }
    case 'bush':
      parts = [colorize(new THREE.IcosahedronGeometry(0.85, 0).scale(1, 0.75, 1).translate(0, 0.6, 0), '#4b6b34')];
      break;
    case 'rock':
      return [{ geo: boulderGeometry(), mat: finishes.material('rock'), shadow: true }];
    default: {
      const H = HEIGHT[kind] || 7;
      const R = kind === 'olive' ? 2.4 : kind === 'palm' ? 2.2 : 3.2;
      const hex = kind === 'olive' ? '#6c7a52' : kind === 'palm' ? '#557d3a' : '#3f6430';
      parts = [trunk(H * 0.45, 0.3), colorize(new THREE.IcosahedronGeometry(R, 0).scale(1, 0.8, 1).translate(0, H - R * 0.8, 0), hex)];
    }
  }
  return [{ geo: strip(mergeGeometries(parts.map(strip))!), mat: v, shadow: false }];
}

let boulder: THREE.BufferGeometry | null = null;
/** a lumpy boulder about 1 m across, its base a little under the ground */
function boulderGeometry(): THREE.BufferGeometry {
  if (boulder) return boulder;
  const g = new THREE.IcosahedronGeometry(0.6, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = 1 + 0.22 * Math.sin(x * 5.1 + z * 3.3) * Math.cos(y * 4.7 - x * 2.1) + 0.08 * Math.sin(z * 11 + y * 9);
    p.setXYZ(i, x * n * 1.15, Math.max(-0.25, y * n * 0.72) + 0.18, z * n);
  }
  g.computeVertexNormals();
  // UVs in meters (the rock finish tiles in meters)
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getZ(i) * 0.7, p.getY(i));
  boulder = g;
  return g;
}

let palms: Part[] | null = null;
function palmParts(): Part[] {
  if (palms) return palms;
  const leaves = '#55803a';
  const mats = [M.bark('#8a7257'), M.frond(leaves), M.frond(darken(leaves, 0.16)), M.frond(lighten(leaves, 0.1))];
  palms = roadPalmGeoms().map((geo, i) => ({ geo, mat: mats[i], shadow: true }));
  return palms;
}

/** a float copy of a (possibly quantized) geometry, so that it can be transformed */
export function toFloat(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  // (the vertex colours too: the baked shade of the generated trees – without them their materials draw black leaves)
  for (const name of ['position', 'normal', 'uv', 'color'] as const) {
    const a = g.getAttribute(name);
    if (!a) continue;
    const n = a.count;
    const arr = new Float32Array(n * a.itemSize);
    for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  if (g.index) out.setIndex(Array.from(g.index.array as ArrayLike<number>));
  return out;
}

/** a wild bush out of three garden ones: x, z, turn, width, height (× the model) */
const BUSH_CLUMP: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [-0.32, 0.1, 0, 1.55, 0.86],
  [0.38, 0.22, 2.1, 1.4, 0.68],
  [0.1, -0.36, 4.4, 1.5, 0.74],
];

const fitted = new Map<string, Part[]>();
/** the parts of one level of a plant model, fitted (base on the origin, `HEIGHT` tall); cached */
function modelParts(kind: Kind, m: PlantModel, level: 'lod1' | 'lod2'): Part[] {
  const key = `${kind}:${level}`;
  const hit = fitted.get(key);
  if (hit) return hit;
  const lv = level === 'lod2' && m.lod2.length ? m.lod2 : m.lod1;
  const sz = m.box.getSize(new THREE.Vector3());
  const s = HEIGHT[kind] / sz.y;
  const fit = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(0, -m.box.min.y, 0));
  // a wild bush is wider than it is tall; the model is a garden column: a few of them grown together near by,
  // one spread out further away
  const clump: THREE.Matrix4[] =
    kind !== 'bush'
      ? [new THREE.Matrix4()]
      : level === 'lod1'
        ? BUSH_CLUMP.map(([x, z, r, w, h]) => new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r), new THREE.Vector3(w, h, w)))
        : [new THREE.Matrix4().makeScale(2.1, 0.86, 1.9)];
  const parts = lv.map((l) => ({
    geo: mergeGeometries(clump.map((c) => toFloat(l.geo).applyMatrix4(c.clone().multiply(fit).multiply(l.matrix))))!,
    mat: l.mat,
    shadow: level === 'lod1',
  }));
  fitted.set(key, parts);
  return parts;
}

const farCache = new Map<Kind, Part[]>();
const farOf = (k: Kind): Part[] => {
  let p = farCache.get(k);
  if (!p) farCache.set(k, (p = farParts(k)));
  return p;
};

interface Slot {
  parts: Part[];
  meshes: THREE.InstancedMesh[];
}

export class TerrainForest {
  readonly group = new THREE.Group();
  private trees: TerrainTree[] = [];
  private kindOf = new Uint8Array(0);
  private mats = new Float32Array(0);
  /** [kind][level 0 near / 1 mid / 2 far] */
  private slots: Slot[][] = [];
  private count: number[] = [];
  private last = new THREE.Vector3(1e9, 0, 1e9);
  private ranges = FOREST_RANGES.normal;
  private pendingChunks: Array<[number, number]> = [];
  private field: TerrainField | null = null;
  private dirty = true;
  private builtAt = 0;

  constructor() {
    this.group.name = 'terrain-forest';
    for (const k of KINDS) {
      const file = FILES[k];
      if (file) void loadPlantModel(file).then(() => (this.dirty = true)).catch(() => undefined);
    }
  }

  /** Start over for a field (the trees are collected chunk by chunk, see `update`). */
  setField(field: TerrainField | null, chunks: Array<[number, number]>): void {
    this.field = field;
    this.trees = [];
    this.pendingChunks = field ? chunks.slice() : [];
    this.clearMeshes();
    this.dirty = true;
  }

  setRanges(r: ForestRanges): void {
    if (r === this.ranges) return;
    this.ranges = r;
    this.last.set(1e9, 0, 1e9);
  }

  /** the derived trees collected so far (walk-mode trunks) */
  get list(): readonly TerrainTree[] {
    return this.trees;
  }

  private clearMeshes(): void {
    for (const row of this.slots) for (const s of row) for (const m of s.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.slots = [];
  }

  private build(): void {
    this.clearMeshes();
    const n = this.trees.length;
    this.kindOf = new Uint8Array(n);
    this.mats = new Float32Array(n * 16);
    const per = KINDS.map(() => 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    this.trees.forEach((t, i) => {
      const k = KINDS.indexOf(t.kind);
      this.kindOf[i] = k;
      per[k]++;
      const sc = t.scale;
      m.compose(p.set(t.x, t.z - (t.kind === 'rock' ? 0.1 : 0.12), t.y), q.setFromAxisAngle(up, t.rot), s.set(sc, t.kind === 'rock' ? sc * 0.8 : sc, sc));
      m.toArray(this.mats, i * 16);
    });
    this.slots = KINDS.map((kind, k) => {
      const file = FILES[kind];
      const model = file ? plantModelNow(file) : undefined;
      const far = farOf(kind);
      const near = kind === 'palm' ? palmParts() : model ? modelParts(kind, model, 'lod1') : far;
      const mid = kind === 'palm' ? palmParts() : model ? modelParts(kind, model, 'lod2') : far;
      return [near, mid, far].map((parts, level) => {
        const meshes = parts.map((pt) => {
          const im = new THREE.InstancedMesh(pt.geo, pt.mat, Math.max(1, per[k]));
          im.count = 0;
          im.frustumCulled = false;
          im.castShadow = pt.shadow && level === 0;
          im.receiveShadow = level < 2;
          im.name = `terrain-${kind}-${level}`;
          this.group.add(im);
          return im;
        });
        return { parts, meshes };
      });
    });
    this.last.set(1e9, 0, 1e9);
  }

  /** Collect more trees (within `budgetMs`) and refill the levels of detail when the camera moved. */
  update(camera: THREE.Vector3, budgetMs: number): void {
    const t0 = performance.now();
    let added = false;
    while (this.field && this.pendingChunks.length && performance.now() - t0 < budgetMs) {
      // nearest chunk first
      let bi = 0;
      let bd = Infinity;
      for (let i = 0; i < this.pendingChunks.length; i++) {
        const [ci, cj] = this.pendingChunks[i];
        const d = Math.hypot((ci + 0.5) * 64 - camera.x, (cj + 0.5) * 64 - camera.z);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      const [ci, cj] = this.pendingChunks.splice(bi, 1)[0];
      const list = this.field.trees(ci, cj);
      if (list.length) {
        this.trees.push(...list);
        added = true;
      }
    }
    // (rebuilt at the end of the collection, at most every 1.5 s while it goes on, and when a model arrives)
    if (added && (this.pendingChunks.length === 0 || this.slots.length === 0 || t0 - this.builtAt > 1500)) this.dirty = true;
    if (this.dirty) {
      this.dirty = false;
      this.builtAt = t0;
      this.build();
    }
    if (!this.slots.length) return;
    if (camera.distanceToSquared(this.last) < 36) return;
    this.last.copy(camera);
    const r = this.ranges;
    const n2 = r.near * r.near;
    const m2 = r.mid * r.mid;
    const f2 = r.far * r.far;
    for (let k = 0; k < KINDS.length; k++) for (let l = 0; l < 3; l++) this.count[k * 3 + l] = 0;
    const cx = camera.x;
    const cz = camera.z;
    // (only the trees of the last build: those collected since – driving or flying into new country – have
    // no matrix and no instance slot until the next one, at most 1.5 s later)
    for (let i = 0; i < this.kindOf.length; i++) {
      const dx = this.mats[i * 16 + 12] - cx;
      const dz = this.mats[i * 16 + 14] - cz;
      const d2 = dx * dx + dz * dz;
      const k = this.kindOf[i];
      // small things vanish sooner
      const small = KINDS[k] === 'bush' || KINDS[k] === 'rock' ? 0.3 : 1;
      if (d2 > f2 * small) continue;
      const level = d2 < n2 ? 0 : d2 < m2 * (small < 1 ? 0.5 : 1) ? 1 : 2;
      const slot = this.slots[k][level];
      const at = this.count[k * 3 + level]++;
      for (const im of slot.meshes) (im.instanceMatrix.array as Float32Array).set(this.mats.subarray(i * 16, i * 16 + 16), at * 16);
    }
    for (let k = 0; k < KINDS.length; k++)
      for (let l = 0; l < 3; l++) {
        const c = this.count[k * 3 + l];
        for (const im of this.slots[k][l].meshes) {
          im.count = c;
          if (c) {
            im.instanceMatrix.clearUpdateRanges();
            im.instanceMatrix.addUpdateRange(0, c * 16);
            im.instanceMatrix.needsUpdate = true;
          }
        }
      }
  }

  dispose(): void {
    this.clearMeshes();
  }
}
