import * as THREE from 'three';
import { CHUNK_N, TERRAIN_CHUNK, lakeDist, type TerrainField } from '../../model/terrain/field';
import { waterMaterial } from '../effects';
import type { Offstage } from '../render/indoorView';
import { ChunkPool } from './ChunkPool';
import { TerrainMaterial } from './TerrainMaterial';
import { FOREST_RANGES, TerrainForest } from './TerrainForest';

/**
 * The terrain in 3D (`Site.terrain` through `TerrainField`): chunks of ground mesh, water surfaces for
 * the lakes and streams, and the woods (`TerrainForest`).
 *
 *  - Level lawn at 0 needs no mesh: the ground plane is there (and the terrain's lawn layer matches it,
 *    see `TerrainMaterial`), so only chunks with hills, trails or painted surfaces get one.
 *  - Every such chunk first gets a light far mesh (8 m quads), then – near the camera – the fine one
 *    the game's heights come from (2 m quads, `TerrainField.chunk`). Skirts hide the cracks where two
 *    levels meet. The work is spread over the frames (`update(…, budgetMs)`), nearest chunks first.
 *  - The chunks of a level are drawn with one draw call (`ChunkPool`).
 *  - The terrain is drawn a little behind the ground areas and roads in depth (like the ground plane),
 *    so level ground areas and streets always win where they meet.
 */

const COARSE_N = 8;
/** fine meshes within this distance of the camera (m) */
const FINE_R = { low: 150, normal: 230 } as const;
/** … and dropped this much farther away */
const FINE_KEEP = 140;
const DEPTH = 2.5;
/** vertices and indices of a chunk of n × n quads (with its skirts: see `chunkGeometry`) */
const vertsOf = (n: number): number => (n + 1) ** 2 + 8 * n;
const indicesOf = (n: number): number => 6 * n * n + 24 * n;

interface ChunkView {
  ci: number;
  cj: number;
  cx: number;
  cz: number;
  /** slots in the pools (null: not built yet, FLAT: nothing to draw) */
  coarse: number | null;
  fine: number | null;
}
const FLAT = -1;

/** A grid mesh of a chunk (n × n quads, positions in site coordinates) with skirts round its edges. */
export function chunkGeometry(x0: number, y0: number, n: number, h: Float32Array, nrm: Float32Array, w: Uint8Array, skirt: number): THREE.BufferGeometry {
  const V = n + 1;
  const S = TERRAIN_CHUNK / n;
  const edge = 4 * n;
  const total = V * V + 2 * edge;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const sa = new Uint8Array(total * 4);
  const sb = new Uint8Array(total * 4);
  // 1 on the skirts (see TerrainMaterial: they lie well behind the ground in depth)
  const sk = new Uint8Array(total * 4);
  const put = (k: number, src: number, y: number, skirt = 0) => {
    sk[k * 4] = skirt;
    const i = src % V;
    const j = Math.floor(src / V);
    const x = x0 + i * S;
    const z = y0 + j * S;
    pos[k * 3] = x;
    pos[k * 3 + 1] = y;
    pos[k * 3 + 2] = z;
    nor[k * 3] = nrm[src * 3];
    nor[k * 3 + 1] = nrm[src * 3 + 1];
    nor[k * 3 + 2] = nrm[src * 3 + 2];
    uv[k * 2] = x;
    uv[k * 2 + 1] = z;
    for (let q = 0; q < 4; q++) {
      sa[k * 4 + q] = w[src * 8 + q];
      sb[k * 4 + q] = w[src * 8 + 4 + q];
    }
  };
  for (let k = 0; k < V * V; k++) put(k, k, h[k]);
  const idx: number[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * V + i;
      const b = a + 1;
      const c = a + V;
      const d = c + 1;
      idx.push(a, d, b, a, c, d);
    }
  // skirts: the border vertices again, lowered, joined to the border (facing outwards)
  let k = V * V;
  const ring: number[] = [];
  for (let i = 0; i < n; i++) ring.push(i); // north edge, west → east
  for (let j = 0; j < n; j++) ring.push(j * V + n); // east edge
  for (let i = n; i > 0; i--) ring.push(n * V + i); // south edge
  for (let j = n; j > 0; j--) ring.push(j * V); // west edge
  const top: number[] = [];
  const low: number[] = [];
  for (const src of ring) {
    put(k, src, h[src], 1);
    top.push(k++);
    put(k, src, h[src] - skirt, 1);
    low.push(k++);
  }
  for (let r = 0; r < ring.length; r++) {
    const a = top[r];
    const b = top[(r + 1) % ring.length];
    const la = low[r];
    const lb = low[(r + 1) % ring.length];
    // (this winding faces outwards: north edge → −z, and so on round the ring)
    idx.push(a, b, la, b, lb, la);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, k * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor.subarray(0, k * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv.subarray(0, k * 2), 2));
  g.setAttribute('splatA', new THREE.BufferAttribute(sa.subarray(0, k * 4), 4, true));
  g.setAttribute('splatB', new THREE.BufferAttribute(sb.subarray(0, k * 4), 4, true));
  g.setAttribute('skirt', new THREE.BufferAttribute(sk.subarray(0, k * 4), 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** The water surfaces: one shape per lake (islands cut out), a ribbon per stream following its level. */
function waterMeshes(field: TerrainField): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  if (!field.lakes.length && !field.streams.length) return out;
  const mat = waterMaterial();
  for (const l of field.lakes) {
    const shape = new THREE.Shape(l.poly.map((p) => new THREE.Vector2(p.x, p.y)));
    for (const isl of l.islands ?? []) shape.holes.push(new THREE.Path(isl.map((p) => new THREE.Vector2(p.x, p.y))));
    // grown a little beyond the outline (hidden under the rising bank) so the shore never shows a gap
    const g = new THREE.ShapeGeometry(shape, 4);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      p.setXYZ(i, x, l.level, y);
      uv.setXY(i, x, y);
    }
    // (the shape lies in the plan's x–y: turned onto the ground its triangles face down; flip them)
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) {
      const a = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, a);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.name = `terrain-lake:${l.id}`;
    m.receiveShadow = true;
    out.push(m);
  }
  for (const s of field.streams) {
    const L = s.line;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const hw = s.f.w + 1.2;
    let n = 0;
    for (let k = 0; k < L.n; k++) {
      // (inside a lake the lake's water takes over)
      if (field.lakes.some((l) => lakeDist(l, L.xs[k], L.ys[k]) < -2)) continue;
      const a = Math.max(0, k - 1);
      const b = Math.min(L.n - 1, k + 1);
      let tx = L.xs[b] - L.xs[a];
      let ty = L.ys[b] - L.ys[a];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const y = s.level[k];
      pos.push(L.xs[k] - ty * hw, y, L.ys[k] + tx * hw, L.xs[k] + ty * hw, y, L.ys[k] - tx * hw);
      uvs.push(L.xs[k] - ty * hw, L.ys[k] + tx * hw, L.xs[k] + ty * hw, L.ys[k] - tx * hw);
      if (n > 0) {
        const q = (n - 1) * 2;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
      n++;
    }
    if (n < 2) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // (make sure the ribbon faces up whichever way the stream runs)
    const nr = g.attributes.normal;
    if (nr.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    const m = new THREE.Mesh(g, mat);
    m.name = `terrain-stream:${s.f.id}`;
    m.receiveShadow = true;
    out.push(m);
  }
  return out;
}

/** the terrain chunks are sorted by distance again once the camera has moved this far (m) */
const RESORT_M = 4;

export class TerrainView {
  readonly group = new THREE.Group();
  private field: TerrainField | null = null;
  private readonly mat = new TerrainMaterial();
  private chunks: ChunkView[] = [];
  private coarse: ChunkPool | null = null;
  private fine: ChunkPool | null = null;
  private water: THREE.Mesh[] = [];
  readonly forest = new TerrainForest();
  private quality: 'low' | 'normal' = 'normal';
  /** the chunks nearest first, as sorted at `sortedAt` (for the chunk list `orderOf` and the fine range `sortedR`) */
  private order: Array<{ c: ChunkView; d: number }> = [];
  private orderOf: ChunkView[] | null = null;
  private readonly sortedAt = new THREE.Vector2(NaN, NaN);
  private sortedR = -1;
  /** the last update ran out of time with meshes still to build */
  private building = true;
  /** something was built / shown / hidden in the last update (the frame should be drawn) */
  changed = false;

  constructor() {
    this.group.name = 'terrain';
    this.group.add(this.forest.group);
  }

  get active(): boolean {
    return !!this.field;
  }

  setQuality(q: 'low' | 'normal'): void {
    this.quality = q;
    this.forest.setRanges(FOREST_RANGES[q]);
  }

  /** Switch to another terrain (null: none). Cheap when it is the same field. */
  setField(field: TerrainField | null): void {
    if (field === this.field) return;
    this.clear();
    this.field = field;
    if (!field) {
      this.forest.setField(null, []);
      return;
    }
    const C = TERRAIN_CHUNK;
    const n = Math.ceil(field.half / C);
    const list: Array<[number, number]> = [];
    for (let ci = -n; ci < n; ci++)
      for (let cj = -n; cj < n; cj++) {
        if (field.isPlain(ci, cj)) continue;
        list.push([ci, cj]);
        this.chunks.push({ ci, cj, cx: (ci + 0.5) * C, cz: (cj + 0.5) * C, coarse: null, fine: null });
      }
    this.water = waterMeshes(field);
    for (const m of this.water) this.group.add(m);
    this.forest.setField(field, list);
    this.changed = true;
  }

  /** Before a picture is drawn: what of it has no part in it (a level of detail without trees, chunks that are all out of view). */
  leaveOut(camera: THREE.Camera, off: Offstage): void {
    if (!this.field) return;
    for (const p of [this.coarse, this.fine]) if (p && p.mesh.visible && !p.mesh.sees(camera, false, true)) off.hide(p.mesh);
    for (const m of this.forest.group.children) if ((m as THREE.InstancedMesh).count === 0) off.hide(m);
  }

  private clear(): void {
    for (const p of [this.coarse, this.fine]) {
      if (!p) continue;
      this.group.remove(p.mesh);
      p.dispose();
    }
    this.coarse = this.fine = null;
    this.chunks = [];
    for (const m of this.water) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.water = [];
  }

  private pool(fine: boolean): ChunkPool {
    const have = fine ? this.fine : this.coarse;
    if (have) return have;
    const n = fine ? CHUNK_N : COARSE_N;
    // (as many fine chunks as there can be within their range at the best quality, wherever the camera is)
    const r = FINE_R.normal + FINE_KEEP + TERRAIN_CHUNK;
    const cap = fine ? Math.min(this.chunks.length, Math.ceil((Math.PI * r * r) / TERRAIN_CHUNK ** 2)) : this.chunks.length;
    const p = new ChunkPool(cap, vertsOf(n), indicesOf(n), this.mat.material, DEPTH);
    p.mesh.name = fine ? 'terrain-fine' : 'terrain-coarse';
    this.group.add(p.mesh);
    if (fine) this.fine = p;
    else this.coarse = p;
    return p;
  }

  private build(c: ChunkView, fine: boolean): number {
    const f = this.field!;
    let data;
    if (fine) {
      const ch = f.chunk(c.ci, c.cj);
      data = { h: ch.h, nrm: ch.nrm, w: ch.w, flat: ch.flat };
    } else data = f.sampleChunk(c.ci, c.cj, COARSE_N);
    if (data.flat) return FLAT;
    const n = fine ? CHUNK_N : COARSE_N;
    return this.pool(fine).put(chunkGeometry(c.ci * TERRAIN_CHUNK, c.cj * TERRAIN_CHUNK, n, data.h, data.nrm, data.w, fine ? 1.2 : 5));
  }

  /**
   * Build what is missing near the camera (within `budgetMs`), pick each chunk's level of detail and
   * grow / thin the woods. `ground` = the site's ground finish (the terrain's lawn layer).
   */
  update(camera: THREE.Vector3, ground: string, budgetMs: number): void {
    this.changed = false;
    if (!this.field) return;
    this.mat.sync(ground);
    const t0 = performance.now();
    const fineR = FINE_R[this.quality];
    const C = TERRAIN_CHUNK;
    // (the chunks nearest first: sorted again only once the camera has moved a few meters, the level of
    // detail of a 64 m chunk does not change in between – unless meshes are still to be built)
    const moved = !(Math.hypot(camera.x - this.sortedAt.x, camera.z - this.sortedAt.y) < RESORT_M);
    if (!moved && !this.building && this.orderOf === this.chunks && this.sortedR === fineR) {
      this.forest.update(camera, Math.max(1, budgetMs * 0.5));
      return;
    }
    if (moved || this.orderOf !== this.chunks) {
      const order = this.order.length === this.chunks.length && this.orderOf === this.chunks ? this.order : this.chunks.map((c) => ({ c, d: 0 }));
      for (const o of order) o.d = Math.max(0, Math.hypot(o.c.cx - camera.x, o.c.cz - camera.z) - C * 0.7);
      order.sort((a, b) => a.d - b.d);
      this.order = order;
      this.orderOf = this.chunks;
      this.sortedAt.set(camera.x, camera.z);
    }
    this.sortedR = fineR;
    const order = this.order;
    this.building = false;
    for (const { c, d } of order) {
      if (performance.now() - t0 > budgetMs) {
        this.building = true;
        break;
      }
      if (d < fineR && c.fine === null) {
        c.fine = this.build(c, true);
        this.changed = true;
      } else if (c.coarse === null) {
        c.coarse = this.build(c, false);
        this.changed = true;
      }
    }
    let nearest = Infinity;
    for (const { c, d } of order) {
      // fine meshes far behind are dropped again (memory); the far mesh stands in
      if (c.fine !== null && d > fineR + FINE_KEEP) {
        if (c.fine !== FLAT) this.fine!.drop(c.fine);
        c.fine = null;
      }
      const has = c.fine !== null && c.fine !== FLAT;
      const useFine = has && d < fineR + 40;
      if (has && this.fine!.show(c.fine!, useFine)) this.changed = true;
      if (useFine) nearest = Math.min(nearest, d);
      if (c.coarse !== null && c.coarse !== FLAT && this.coarse!.show(c.coarse, !useFine)) this.changed = true;
    }
    // (hills throw shadows only where there are any near)
    if (this.fine) this.fine.mesh.castShadow = nearest < 90;
    this.forest.update(camera, Math.max(1, budgetMs * 0.5));
  }

  dispose(): void {
    this.clear();
    this.forest.dispose();
    this.mat.dispose();
  }
}
