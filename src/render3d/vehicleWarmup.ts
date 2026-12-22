import * as THREE from 'three';
import { FURNITURE, resolveColors } from '../catalog';
import { buildForWarmup, vehicleWarmKit } from '../catalog/items/_vehicleModels';
import { whenIdle } from '../assets/loader';
import { isRoadCar } from '../catalog/items/roadCarIds';
import { prebuilder } from './prebuild';
import type { ShaderWarmup } from './render/ShaderWarmup';

/**
 * Compile the shaders of every catalog vehicle before one is summoned or borrowed (walk mode): each
 * vehicle is built once in idle time and one mesh per material (and instancing) is handed to the warm-up,
 * plus the shaders of the merged photographic models (`vehicleWarmKit`), whether or not a model has
 * arrived yet. Nothing is added to the scene. (A detailed road car whose body was not laid out yet is left
 * out – a hitch of up to a second on a slow computer, see prebuild.ts#listVehicles; when it is summoned it
 * waits for its shaders like any new object.)
 */
export function warmVehicles(warm: ShaderWarmup): void {
  const defs = FURNITURE.filter((d) => d.vehicle && (!isRoadCar(d.id) || prebuilder.laidOut.has(d.id)));
  const seen = new Set<string>();
  const take = (root: THREE.Object3D, out: THREE.Object3D[]) =>
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.material) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const key = `${mats.map((x) => x.uuid).join()}|${(m as THREE.InstancedMesh).isInstancedMesh ? 1 : 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(m);
    });
  const first: THREE.Object3D[] = [];
  for (const o of vehicleWarmKit()) take(o, first);
  warm.prepare(first);
  let next = 0;
  const step = () => {
    const out: THREE.Object3D[] = [];
    const t0 = performance.now();
    while (next < defs.length && performance.now() - t0 < 6) {
      const def = defs[next++];
      try {
        take(buildForWarmup(() => def.build({ colors: resolveColors(def) })), out);
      } catch {
        /* a vehicle that fails to build fails again when summoned (and is reported there) */
      }
    }
    warm.prepare(out);
    if (next < defs.length) whenIdle(step, 1000);
  };
  whenIdle(step, 1000);
}
