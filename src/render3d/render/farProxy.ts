import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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
const _c = new THREE.Color();
const _box = new THREE.Box3();

/** the shared material of every far stand-in */
export const farProxyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.08 });
farProxyMaterial.name = 'far-proxy';

interface Part {
  geometry: THREE.BufferGeometry;
  tris: number;
  size: number;
}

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
      const g = mesh.geometry;
      if (mat && mat.visible !== false && g?.attributes.position) {
        const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
        const copies = inst ? Math.min(inst.count, 64) : 1;
        for (let k = 0; k < copies; k++) {
          _m.multiplyMatrices(_inv, mesh.matrixWorld);
          if (inst) {
            const im = new THREE.Matrix4();
            inst.getMatrixAt(k, im);
            _m.multiply(im);
          }
          const part = toPart(g, _m, mat);
          if (part) parts.push(part);
        }
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return parts;
}

/** A float copy of a vertex attribute (quantized, normalized or interleaved ones included). */
function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, from: number, to: number): THREE.BufferAttribute {
  const n = to - from;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = a.getX(from + i);
    out[i * 3 + 1] = a.getY(from + i);
    out[i * 3 + 2] = a.getZ(from + i);
  }
  return new THREE.BufferAttribute(out, 3);
}

function toPart(src: THREE.BufferGeometry, m: THREE.Matrix4, mat: THREE.MeshStandardMaterial): Part | null {
  const pos = src.attributes.position;
  const nor = src.attributes.normal;
  const r = src.drawRange;
  const g = new THREE.BufferGeometry();
  if (src.index) {
    const all = src.index.array;
    const a = Math.max(0, r.start);
    const b = Math.min(all.length, r.count === Infinity ? all.length : r.start + r.count);
    if (b - a < 3) return null;
    g.setAttribute('position', floats(pos, 0, pos.count));
    if (nor) g.setAttribute('normal', floats(nor, 0, nor.count));
    g.setIndex(new THREE.BufferAttribute(all.length > 65535 ? Uint32Array.from(all.slice(a, b)) : Uint16Array.from(all.slice(a, b)), 1));
  } else {
    const a = Math.max(0, r.start);
    const b = Math.min(pos.count, r.count === Infinity ? pos.count : r.start + r.count);
    if (b - a < 3) return null;
    g.setAttribute('position', floats(pos, a, b));
    if (nor) g.setAttribute('normal', floats(nor, a, b));
    withIndex(g);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  g.applyMatrix4(m);
  if (m.determinant() < 0) {
    // a mirrored part: keep its triangles facing out
    const idx = g.index!.array as Uint16Array | Uint32Array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
  }
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  if (mat.color) _c.copy(mat.color);
  else _c.setRGB(1, 1, 1);
  // (glass: dark and opaque from afar, so that a car is not hollow)
  if (mat.transparent && mat.opacity < 0.9) _c.multiplyScalar(0.3);
  // (a textured surface is darker on average than its tint)
  if (mat.map) _c.multiplyScalar(0.75);
  // (lamps keep a little of their glow)
  if (mat.emissive && mat.emissiveIntensity > 0) _c.lerp(mat.emissive, Math.min(0.5, mat.emissiveIntensity * 0.3));
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3()).length();
  return { geometry: g, tris: g.index!.count / 3, size };
}

function withIndex(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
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
  const merged = mergeGeometries(
    parts.map((p) => p.geometry),
    false,
  );
  for (const p of parts) p.geometry.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  _box.setFromBufferAttribute(merged.attributes.position as THREE.BufferAttribute);
  merged.boundingBox = _box.clone();
  return merged;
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
