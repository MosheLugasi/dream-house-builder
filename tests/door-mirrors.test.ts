import { expect, it } from 'vitest';
import * as THREE from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import { ROAD_CARS } from '../src/catalog/items/roadCarIds';
import { DOOR_MIRRORS } from '../src/render3d/drive/DriveSystem';

it.each(ROAD_CARS)('%s: the door mirror a side hit knocks off is where the mirror is', (id) => {
  const def = getFurniture(id)!;
  const m = DOOR_MIRRORS[id];
  expect(m).toBeDefined();
  const root = def.build({ colors: resolveColors(def) });
  root.updateMatrixWorld(true);
  // the same cut box as VehicleDamageView.dropMirror (right-hand mirror)
  let inside = 0;
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const pos = (o as THREE.Mesh).geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (v.x > def.size.w / 2 - 0.187 && Math.abs(v.y - m.y) < 0.104 && Math.abs(v.z - m.z) < 0.145) inside++;
    }
  });
  expect(inside).toBeGreaterThan(500);
});
