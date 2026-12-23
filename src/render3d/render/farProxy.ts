import * as THREE from 'three';

/**
 * A far stand-in for an object drawn mesh by mesh (a parked car, a ride, an aircraft on the apron): all its
 * opaque meshes merged into one geometry with the materials' colours as vertex colours, drawn with one
 * shared plain material – one draw call instead of 10–40, from a distance where the textures and small
 * parts are a few pixels anyway. The geometry is built once per look (`key`) and shared.
 *
 * Built from the object as it stands (in its own space): a THREE.LOD contributes its coarsest level only,
 * hidden meshes, sprites and skinned meshes are left out, glass turns dark and opaque, and the smallest
 * parts are dropped when the whole would be heavier than `maxTriangles`.
 */
const _inv = new THREE.Matrix4();
const _m = new THREE.Matrix4();
const _n = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _box = new THREE.Box3();

/** the shared material of every far stand-in */
export const farProxyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.08 });
farProxyMaterial.name = 'far-proxy';

interface Part {
  src: THREE.BufferGeometry;
  /** into the object's space */
  m: THREE.Matrix4;
  color: THREE.Color;
  /** the range of the index (or of the vertices) that is drawn */
  from: number;
  to: number;
  tris: number;
  size: number;
}

/** What the object draws, as it stands: only looked at, nothing is copied yet (most of a big ride is left out again). */
function partsOf(root: THREE.Object3D): Part[] {
  root.updateWorldMatrix(true, true);
  _inv.copy(root.matrixWorld).invert();
  const parts: Part[] = [];
  const visit = (o: THREE.Object3D): void => {
    if (!o.visible || o.userData.farProxy) return;
    if ((o as THREE.LOD).isLOD) {
      const levels = (o as THREE.LOD).levels;
      if (levels.length) visit(levels[levels.length - 1].object);
      return;
    }
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh && !(mesh as unknown as THREE.BatchedMesh).isBatchedMesh) {
      const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
      const src = mesh.geometry;
      if (mat && mat.visible !== false && src?.attributes.position) {
        const r = src.drawRange;
        const n = src.index ? src.index.count : src.attributes.position.count;
        const from = Math.max(0, r.start);
        const to = Math.min(n, r.count === Infinity ? n : r.start + r.count);
        if (to - from >= 3) {
          if (!src.boundingBox) src.computeBoundingBox();
          const color = colorOf(mat);
          const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
          const copies = inst ? Math.min(inst.count, 64) : 1;
          for (let k = 0; k < copies; k++) {
            const m = new THREE.Matrix4().multiplyMatrices(_inv, mesh.matrixWorld);
            if (inst) {
              inst.getMatrixAt(k, _m);
              m.multiply(_m);
            }
            const size = _box.copy(src.boundingBox!).applyMatrix4(m).getSize(_v).length();
            parts.push({ src, m, color, from, to, tris: Math.floor((to - from) / 3), size });
          }
        }
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return parts;
}

function colorOf(mat: THREE.MeshStandardMaterial): THREE.Color {
  const c = mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
  // (glass: dark and opaque from afar, so that a car is not hollow)
  if (mat.transparent && mat.opacity < 0.9) c.multiplyScalar(0.3);
  // (a textured surface is darker on average than its tint)
  if (mat.map) c.multiplyScalar(0.75);
  // (lamps keep a little of their glow)
  if (mat.emissive && mat.emissiveIntensity > 0) c.lerp(mat.emissive, Math.min(0.5, mat.emissiveIntensity * 0.3));
  return c;
}

/** The plain numbers of an attribute (x, y, z, …): its own array when it holds just those. */
function numbers(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): { array: ArrayLike<number>; stride: number } {
  if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && !a.normalized && a.itemSize >= 3) return { array: a.array, stride: a.itemSize };
  const n = a.count;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = a.getX(i);
    out[i * 3 + 1] = a.getY(i);
    out[i * 3 + 2] = a.getZ(i);
  }
  return { array: out, stride: 3 };
}

/** The merged stand-in geometry of `root` (null: nothing to merge, or too heavy even without small parts). */
export function buildFarProxy(root: THREE.Object3D, maxTriangles = 12_000): THREE.BufferGeometry | null {
  let parts = partsOf(root);
  if (!parts.length) return null;
  let tris = parts.reduce((a, p) => a + p.tris, 0);
  if (tris > maxTriangles) {
    // drop the smallest parts first (bolts, badges, lamps' inner shells)
    parts.sort((a, b) => b.size - a.size);
    const keep: Part[] = [];
    tris = 0;
    for (const p of parts) {
      if (tris + p.tris > maxTriangles) continue;
      keep.push(p);
      tris += p.tris;
    }
    parts = keep;
    if (!parts.length) return null;
  }
  // (only the vertices the drawn range uses)
  let verts = 0;
  for (const p of parts) verts += p.src.index ? p.src.attributes.position.count : p.to - p.from;
  const pos = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const index = verts > 65535 ? new Uint32Array(tris * 3) : new Uint16Array(tris * 3);
  const read = new Map<THREE.BufferGeometry, { p: ReturnType<typeof numbers>; n: ReturnType<typeof numbers> }>();
  let v = 0;
  let k = 0;
  for (const part of parts) {
    const { src, from, to } = part;
    let a = read.get(src);
    if (!a) {
      const normal = src.attributes.normal ?? normalsOf(src);
      read.set(src, (a = { p: numbers(src.attributes.position), n: numbers(normal) }));
    }
    const first = src.index ? 0 : from;
    const count = src.index ? src.attributes.position.count : to - from;
    const e = part.m.elements;
    const q = _n.getNormalMatrix(part.m).elements;
    const { r, g, b } = part.color;
    for (let i = 0; i < count; i++) {
      let j = (first + i) * a.p.stride;
      const x = a.p.array[j];
      const y = a.p.array[j + 1];
      const z = a.p.array[j + 2];
      j = (first + i) * a.n.stride;
      const nx = a.n.array[j];
      const ny = a.n.array[j + 1];
      const nz = a.n.array[j + 2];
      const o = (v + i) * 3;
      pos[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pos[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pos[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const ax = q[0] * nx + q[3] * ny + q[6] * nz;
      const ay = q[1] * nx + q[4] * ny + q[7] * nz;
      const az = q[2] * nx + q[5] * ny + q[8] * nz;
      const l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      nor[o] = ax / l;
      nor[o + 1] = ay / l;
      nor[o + 2] = az / l;
      col[o] = r;
      col[o + 1] = g;
      col[o + 2] = b;
    }
    // (a mirrored part: its triangles keep facing out)
    const mirrored = part.m.determinant() < 0;
    const idx = src.index;
    for (let i = 0; i < part.tris * 3; i += 3) {
      const at = idx ? from + i : i;
      const i0 = idx ? idx.getX(at) : at;
      const i1 = idx ? idx.getX(at + 1) : at + 1;
      const i2 = idx ? idx.getX(at + 2) : at + 2;
      index[k++] = v + i0;
      index[k++] = v + (mirrored ? i2 : i1);
      index[k++] = v + (mirrored ? i1 : i2);
    }
    v += count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/** normals for a geometry that has none (the geometry itself stays as it is) */
function normalsOf(src: THREE.BufferGeometry): THREE.BufferAttribute {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.attributes.position);
  g.setIndex(src.index);
  g.computeVertexNormals();
  return g.attributes.normal as THREE.BufferAttribute;
}

const cache = new Map<string, THREE.BufferGeometry | null>();

/** The stand-in geometry for a look (`key`: catalog id, colours, size), built from `root` the first time. */
export function farProxyFor(key: string, root: THREE.Object3D): THREE.BufferGeometry | null {
  // (by the meshes it has now too: a model that arrived later replaces the placeholder's look)
  let meshes = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.farProxy) meshes++;
  });
  key += '#' + meshes;
  if (cache.has(key)) return cache.get(key)!;
  let g: THREE.BufferGeometry | null = null;
  try {
    g = buildFarProxy(root);
  } catch {
    g = null;
  }
  cache.set(key, g);
  return g;
}
