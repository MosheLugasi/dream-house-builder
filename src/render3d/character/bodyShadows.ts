import * as THREE from 'three';

/**
 * A body is up to nine materials, so nine draw calls – and as many again in every shadow map, where skin,
 * shirt and shoes all come out the same. While the shadow maps are drawn, neighbouring parts of a body that
 * cast a plain shadow share one material and one draw call; what is cut out of a texture (hair, lashes)
 * keeps its own.
 */
type Group = THREE.BufferGeometry['groups'][number];

interface Body {
  own: THREE.Material[];
  plain: THREE.Material[];
  /** a bit per material: cut out (or not drawn at all) */
  mask: number;
}

/** a body's shape is shared by everybody of that build */
interface Shape {
  own: Group[];
  /** … for the shadow maps, per mask */
  joined: Map<number, Group[]>;
}

/** (clothes are open shells: both sides cast) */
const PLAIN = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const bodies = new Map<THREE.SkinnedMesh, Body>();
const shapes = new WeakMap<THREE.BufferGeometry, Shape>();

const cutOut = (m: THREE.Material): boolean => !m.visible || m.alphaTest > 0 || m.alphaToCoverage;

/** The draw groups of a geometry with neighbours joined, except those whose material is in the mask. */
export function joinGroups(groups: readonly Group[], mask: number): Group[] {
  const out: Group[] = [];
  let open = false;
  for (const g of groups) {
    const alone = !!((mask >> (g.materialIndex ?? 0)) & 1);
    const last = out[out.length - 1];
    if (!alone && open && last.start + last.count === g.start) last.count += g.count;
    else out.push({ ...g });
    open = !alone;
  }
  return out;
}

export const bodyShadows = {
  add(mesh: THREE.SkinnedMesh): void {
    if (!Array.isArray(mesh.material)) return;
    let mask = 0;
    mesh.material.forEach((m, i) => (mask |= cutOut(m) ? 1 << i : 0));
    bodies.set(mesh, { own: mesh.material, plain: mesh.material.map((m) => (cutOut(m) ? m : PLAIN)), mask });
  },
  remove(mesh: THREE.SkinnedMesh): void {
    bodies.delete(mesh);
  },
  /** the materials a mesh casts its shadow with */
  materials(mesh: THREE.Mesh): THREE.Material | THREE.Material[] {
    return bodies.get(mesh as THREE.SkinnedMesh)?.plain ?? mesh.material;
  },
  /** draw the shadow maps */
  during(draw: () => void): void {
    for (const [mesh, b] of bodies) {
      const g = mesh.geometry;
      let shape = shapes.get(g);
      if (!shape) shapes.set(g, (shape = { own: g.groups, joined: new Map() }));
      let groups = shape.joined.get(b.mask);
      if (!groups) shape.joined.set(b.mask, (groups = joinGroups(shape.own, b.mask)));
      g.groups = groups;
      mesh.material = b.plain;
    }
    try {
      draw();
    } finally {
      for (const [mesh, b] of bodies) {
        mesh.material = b.own;
        mesh.geometry.groups = shapes.get(mesh.geometry)!.own;
      }
    }
  },
};
