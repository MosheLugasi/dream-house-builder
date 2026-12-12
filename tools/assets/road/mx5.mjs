// Studio recipe of the Mazda MX-5 (ND2) for build-road.mjs: the GLB carries the finely tessellated skin, trim and
// cockpit (`studio` = true in src/catalog/items/road/mx5.ts) plus a few close-range parts that only live here.
// Original procedural geometry, no third-party files.
import * as T from 'three';

/** Recipes for `tools/assets/build-road.mjs` (resolves to an array: use with `await`). */
export async function recipes(load) {
  const { mx5 } = await load('/src/catalog/items/road/mx5.ts');
  const { CAB, steeringWheel, cabinFinish } = await load('/src/catalog/items/road/mx5Cabin.ts');
  const { DOOR } = await load('/src/catalog/items/road/mx5Body.ts');
  const { VM } = await load('/src/catalog/items/_vehicleParts.ts');

  /** close-range cockpit parts: seat belts, the start button, scuff plates, pedal faces */
  function extras(k) {
    const f = cabinFinish('#1e1e21');
    const belt = VM.cabin('#121315');
    for (const s of [-1, 1]) {
      // the belt hangs from its guide on the bulkhead past the seat to the sill anchor
      const x = s * (CAB.x + 0.235);
      const top = new T.Vector3(x, 0.86, CAB.bulkhead + 0.035),
        mid = new T.Vector3(x + s * 0.012, 0.52, CAB.hipZ - 0.12),
        low = new T.Vector3(x + s * 0.02, CAB.floor + 0.06, CAB.hipZ - 0.02);
      const path = new T.CatmullRomCurve3([top, mid, low]);
      const strap = new T.TubeGeometry(path, 24, 0.024, 2, false);
      strap.scale(1, 1, 1);
      k.geo(strap, belt);
      k.rbox(0.05, 0.03, 0.03, 0.01, f.piano, top.x, top.y - 0.015, top.z);
      k.rbox(0.03, 0.06, 0.02, 0.008, f.silver, mid.x, mid.y - 0.03, mid.z);
      // buckle on the tunnel side
      k.rbox(0.035, 0.07, 0.03, 0.01, f.piano, s * 0.105, CAB.floor + 0.3, CAB.hipZ + 0.02);
      // sill scuff plates
      k.rbox(0.07, 0.006, 0.5, 0.003, f.silver, s * 0.71, 0.3, (DOOR[0] + DOOR[1]) / 2);
    }
    // engine start button left of the binnacle (driver's left), ringed in bright trim
    k.geo(new T.CylinderGeometry(0.016, 0.017, 0.012, 28).rotateX(Math.PI / 2), f.piano, CAB.x + 0.22, 0.655, 0.22);
    k.geo(new T.TorusGeometry(0.018, 0.0025, 6, 28), f.silver, CAB.x + 0.22, 0.655, 0.213);
  }

  return [
    {
      car: (studio) => (studio ? mx5((k) => extras(k)) : mx5()),
      colors: { body: '#9e0f1f', seats: '#1e1e21' },
      handwheel: (k) => steeringWheel(k, true),
      plate: [0.375, 0.47],
    },
  ];
}
