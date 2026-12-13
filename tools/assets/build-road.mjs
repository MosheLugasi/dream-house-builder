// Offline authoring entry point. No network, browser or third-party vehicle files required.
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Box3 } from 'three';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMaterialsClearcoat } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { interior, handwheel, exterior, doorPad } from './road-studio.mjs';

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMaterialsClearcoat])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const target = 'public/assets/vehicles/road';
await mkdir(target, { recursive: true });
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
try {
  const { roadCar } = await vite.ssrLoadModule('/src/catalog/items/_roadCars.ts');
  const { fitRoadModel } = await vite.ssrLoadModule('/src/catalog/items/_roadModel.ts');
  const { roadRig } = await vite.ssrLoadModule('/src/catalog/items/_roadDetails.ts');
  const { Kit, bake } = await vite.ssrLoadModule('/src/catalog/kit.ts');
  const { endSweep } = await vite.ssrLoadModule('/src/catalog/items/_coachwork.ts');
  const load = (path) => vite.ssrLoadModule(path);
  // One recipe per detailed road car (src/catalog/items/roadCarIds.ts):
  //   car(studio)  the catalog def; studio = true adds the close-range parts that only live in the GLB
  //   colors       paint / seats the GLB is authored with (both are recoloured at runtime)
  //   handwheel(k) the steering wheel, authored at the rig's wheel pivot
  //   plate        optional [front, rear] heights splitting the number plates' UVs (checked after the round trip)
  // A new car adds one line: ...(await import('./road/<car>.mjs')).recipes(load)
  const recipes = [
    ...[true, false].map((gt) => ({
      car: (studio) =>
        studio
          ? roadCar(
              gt,
              (kit, body, paint) => {
                interior(kit, gt, body);
                exterior(kit, gt, body, paint, endSweep);
              },
              (k) => doorPad(k, 1, gt ? 0.064 : 0.465, gt ? 1.289 : 1.032, gt),
            )
          : roadCar(gt),
      colors: { body: gt ? '#b51e34' : '#244664', seats: '#373839' },
      handwheel: (k) => handwheel(k, gt),
      plate: gt ? [0.412, 0.562] : [0.461, 0.627],
    })),
    ...(await import('./road/fiat500.mjs')).recipes(load),
    ...(await (await import('./road/mx5.mjs')).recipes(load)),
    ...(await (await import('./road/defender.mjs')).recipes(load)),
  ];
  // `npm run cars -- fiat` rebuilds only the cars whose id contains "fiat".
  const only = process.argv[2];
  for (const entry of recipes) {
    // a recipe may arrive as a promise when it loads its car's modules through `load`
    const recipe = await entry;
    const car = recipe.car(true);
    if (only && !car.id.includes(only)) continue;
    const obj = car.build({ colors: recipe.colors });
    const rig = roadRig(obj);
    const doc = new Document(),
      scene = doc.createScene(car.id),
      buffer = doc.createBuffer();
    doc.getRoot().setDefaultScene(scene);
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
    const coat = doc.createExtension(KHRMaterialsClearcoat);
    const materials = new Map();
    function primitive(m) {
      const mat = m.material;
      const slot = mat.userData.roadFinish || (mat.userData.flakes ? 'paint' : mat.name || 'surface_' + mat.color.getHexString());
      if (!materials.has(mat)) {
        const pbr = doc
          .createMaterial(slot)
          .setBaseColorFactor([...mat.color.toArray(), mat.opacity])
          .setRoughnessFactor(mat.roughness ?? 0.8)
          .setMetallicFactor(mat.metalness ?? 0)
          .setDoubleSided(mat.side !== 0);
        if (mat.transparent) pbr.setAlphaMode('BLEND');
        if (mat.clearcoat)
          pbr.setExtension(
            'KHR_materials_clearcoat',
            coat.createClearcoat().setClearcoatFactor(mat.clearcoat).setClearcoatRoughnessFactor(mat.clearcoatRoughness),
          );
        materials.set(mat, pbr);
      }
      const geo = mergeVertices(m.geometry, 1e-6);
      const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      const prim = doc.createPrimitive().setMaterial(materials.get(mat));
      for (const [attr, semantic] of [
        ['position', 'POSITION'],
        ['normal', 'NORMAL'],
        ['uv', 'TEXCOORD_0'],
      ]) {
        const a = geo.getAttribute(attr);
        if (!a) continue;
        const values = a.array.slice();
        if (!values.every(Number.isFinite)) throw new Error('Non-finite ' + slot);
        // UVs refer to Three.js runtime textures, which already use flipY.
        prim.setAttribute(semantic, accessor('VEC' + a.itemSize, values));
      }
      prim.setIndices(accessor('SCALAR', geo.index.array));
      return prim;
    }
    function group(name, source) {
      const group = doc.createNode(name);
      for (const child of source.children) {
        if (!child.isMesh) throw new Error('Expected baked geometry');
        const prim = primitive(child);
        const node = doc
          .createNode()
          .setMesh(doc.createMesh().addPrimitive(prim))
          .setExtras({ slot: prim.getMaterial().getName(), cast: child.castShadow, receive: child.receiveShadow });
        group.addChild(node);
      }
      return group;
    }
    scene.addChild(group('shell', obj.children[0]));
    const door = group('driverDoor', rig.hinge.children[0]);
    const pivot = doc.createNode('hinge').setTranslation(rig.hinge.position.toArray());
    pivot.addChild(door.setTranslation(rig.hinge.children[0].position.toArray()));
    scene.addChild(pivot);
    const steering = new Kit();
    recipe.handwheel(steering);
    scene.addChild(
      group('steering', bake(steering.g)).setTranslation(rig.wheel.position.toArray()).setRotation(rig.wheel.quaternion.toArray()),
    );
    const rim = group('wheelFR', obj.userData.wheels[0].spin.children[0].levels[0].object);
    obj.userData.wheels.forEach(({ steer, spin }, i) => {
      const node = i === 0 ? rim : doc.createNode(['wheelFR', 'wheelFL', 'wheelRR', 'wheelRL'][i]);
      if (i) for (const c of rim.listChildren()) node.addChild(doc.createNode().setMesh(c.getMesh()).setExtras(c.getExtras()));
      if (i % 2 === 0) node.setRotation([0, 1, 0, 0]);
      scene.addChild(node.setTranslation((steer ?? spin).position.toArray()));
    });
    const data = await io.writeBinary(doc);
    // Round-trip with the browser decoder and test the animated attachment contract.
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.slice().buffer, '');
    const root = recipe.car(false).build({ colors: { body: '#ab4037', seats: '#464443' } });
    const controls = roadRig(root);
    const before = root.userData.lampDrivers[0].lamps;
    controls.update(0.08, 2, 0.123);
    const angle = controls.wheel.rotation.z;
    fitRoadModel(root, gltf.scene, '#464443');
    assert.equal(root.getObjectByName('paint').material.color.getHexString(), 'ab4037');
    assert.equal(root.getObjectByName('upholstery').material.color.getHexString(), '464443');
    assert.equal(root.getObjectByName('vehicle|headUnit').material, before.head);
    if (recipe.plate) {
      const plate = root.children[0].children.find((m) => m.name.startsWith('vehicle|plate|'));
      const { position, uv } = plate.geometry.attributes;
      for (let i = 0; i < position.count; i++)
        assert.equal(uv.getY(i), Number(position.getY(i) > (position.getZ(i) > 0 ? recipe.plate[0] : recipe.plate[1])));
    }
    assert.equal(controls.wheel.rotation.z, angle);
    assert.equal(root.userData.roadModel, 'glb');
    controls.reset();
    const box = new Box3().setFromObject(root, true);
    console.log('bounds', box.min.toArray(), box.max.toArray());
    assert(Math.abs(box.min.y) < 0.005 && Math.abs(box.max.y - car.size.h) < 0.015);
    assert(Math.abs(box.max.x - box.min.x - car.size.w) < 0.012);
    assert(Math.abs(box.max.z - box.min.z - car.size.d) < 0.06);
    await writeFile(target + '/' + car.id + '.glb', data);
    console.log(car.id, data.length, 'bytes', doc.getRoot().listMeshes().length, 'mesh groups');
  }
} finally {
  await vite.close();
}
