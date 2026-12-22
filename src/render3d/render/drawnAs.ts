import * as THREE from 'three';

/**
 * One material, a stand-in of it per way of drawing. A material used by a batch and by ordinary meshes (or
 * by a batch with instance colours and one without) needs two shader programs; three keeps one "current"
 * program per material and, each time such uses alternate, works out all the parameters and the key of the
 * other one again – hundreds of times a frame in the city, milliseconds on a slow processor.
 *
 * A stand-in reads everything through to the material itself (a lamp's glow, a texture that has loaded, a
 * new version), but the renderer sees another material, with a current program of its own.
 */
const standIns = [new WeakMap<THREE.Material, THREE.Material>(), new WeakMap<THREE.Material, THREE.Material>()];

/** The stand-in of `m` for batches with (or without) instance colours. */
export function forBatches(m: THREE.Material, colours: boolean): THREE.Material {
  const map = standIns[colours ? 1 : 0];
  let s = map.get(m);
  if (!s) {
    s = Object.create(m, {
      // (draws are sorted by it: next to the material's own)
      id: { value: m.id + (colours ? 0.5 : 0.25) },
      version: { get: () => m.version, set: (v: number) => void ((m as { version: number }).version = v) },
      // (its own listeners: the renderer frees the programs of what it hears of)
      _listeners: { value: undefined, writable: true },
    }) as THREE.Material;
    map.set(m, s);
    const own = s;
    m.addEventListener('dispose', () => own.dispose());
  }
  return s;
}
