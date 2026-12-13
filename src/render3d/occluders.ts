import * as THREE from 'three';

/** Does the segment from `o` along the unit direction `d` (length `far`) come within `r` of `c`? */
export function segmentNearSphere(o: THREE.Vector3, d: THREE.Vector3, far: number, c: THREE.Vector3, r: number): boolean {
  const cx = c.x - o.x;
  const cy = c.y - o.y;
  const cz = c.z - o.z;
  const t = Math.max(0, Math.min(far, cx * d.x + cy * d.y + cz * d.z));
  const dx = cx - d.x * t;
  const dy = cy - d.y * t;
  const dz = cz - d.z * t;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

/** bounds are taken again after this long (ms): doors swing, a nearby building gets its interior */
const REFRESH = 4000;
/** slack around the bounds (m) */
const MARGIN = 1;

const box = new THREE.Box3();

/**
 * The walk camera's wall check casts one short ray per tick against the buildings. `Raycaster` culls a
 * mesh by its bounding sphere, but it walks into every group – every storey, room and piece of furniture
 * of every building, thousands of objects per ray. This keeps a (generous) bounding sphere per occluder
 * – per child for plain groups such as the group of all buildings – and hands the raycaster only those
 * the ray can reach: the same hits, for the one or two buildings next to the camera.
 */
export class OccluderCull {
  private spheres = new WeakMap<THREE.Object3D, { s: THREE.Sphere; at: number }>();
  private out: THREE.Object3D[] = [];

  /** forget all bounds (a new walk world) */
  reset(): void {
    this.spheres = new WeakMap();
  }

  private sphereOf(o: THREE.Object3D, now: number): THREE.Sphere {
    let e = this.spheres.get(o);
    if (!e || now - e.at > REFRESH) {
      box.setFromObject(o);
      const s = e?.s ?? new THREE.Sphere();
      if (box.isEmpty()) s.set(o.getWorldPosition(new THREE.Vector3()), 0);
      else box.getBoundingSphere(s);
      s.radius += MARGIN;
      e = { s, at: now };
      this.spheres.set(o, e);
    }
    return e.s;
  }

  /** The occluders the segment may hit (the list is reused: copy it to keep it). */
  near(list: readonly THREE.Object3D[], origin: THREE.Vector3, dir: THREE.Vector3, far: number, now: number): THREE.Object3D[] {
    const out = this.out;
    out.length = 0;
    // (hidden things too: the raycaster does not skip them either)
    const test = (o: THREE.Object3D) => {
      const s = this.sphereOf(o, now);
      if (segmentNearSphere(origin, dir, far, s.center, s.radius)) out.push(o);
    };
    for (const o of list) {
      // a plain group of many things (all buildings): judge its children one by one
      if (o.type === 'Group' && o.children.length > 1) for (const c of o.children) test(c);
      else test(o);
    }
    return out;
  }
}
