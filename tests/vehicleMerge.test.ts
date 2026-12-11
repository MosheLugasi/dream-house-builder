import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { FURNITURE, resolveColors } from '../src/catalog';
import type { FurnitureDef, VehiclePart, WheelPart } from '../src/catalog/types';
import { useCarModel } from '../src/catalog/items/_vehicleModels';
import { FLAT_UV, PALETTE } from '../src/catalog/items/_vehicleParts';

/**
 * The merged meshes of the photographic vehicles, on a small stand-in model file (the real ones are not
 * loaded in Node): few draw calls per level, the parts the damage code needs kept apart.
 */

const def = (id: string): FurnitureDef => FURNITURE.find((d) => d.id === id)!;
const build = (d: FurnitureDef, colors: Record<string, string> = {}) => d.build({ colors: { ...resolveColors(d), ...colors } });

/** a model scene as the converter writes it: `body` (meshes by material, some tagged) and a `wheel` template */
function standIn(): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'body';
  const wheel = new THREE.Group();
  wheel.name = 'wheel';
  root.add(body, wheel);
  const box = (parent: THREE.Object3D, mat: string, size: [number, number, number], at: [number, number, number], part?: VehiclePart) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ name: mat }));
    m.position.set(...at);
    if (part) m.userData.vehiclePart = part;
    parent.add(m);
  };
  box(body, 'Paint', [1.8, 0.7, 4.3], [0, 0.75, 0], 'body');
  box(body, 'black', [1.7, 0.1, 4.2], [0, 0.35, 0], 'body');
  box(body, 'interior', [1.6, 0.4, 2], [0, 1.1, 0], 'interior');
  box(body, 'glass', [1.6, 0.45, 2.2], [0, 1.35, -0.1], 'glass');
  for (const [z, part] of [[2.2, 'bumper-front'], [-2.2, 'bumper-rear']] as const) {
    box(body, 'Paint', [1.8, 0.3, 0.2], [0, 0.5, z], part);
    box(body, 'chrome', [1.4, 0.05, 0.22], [0, 0.6, z], part);
  }
  for (const s of [-1, 1]) {
    box(body, 'Headlight', [0.3, 0.12, 0.05], [s * 0.6, 0.85, 2.16], 'light-front');
    box(body, 'Taillight', [0.3, 0.12, 0.05], [s * 0.6, 0.85, -2.16], 'light-rear');
    box(body, 'Reverse', [0.1, 0.06, 0.05], [s * 0.4, 0.85, -2.16], 'light-rear');
  }
  box(wheel, 'rubber', [0.22, 0.66, 0.66], [0, 0, 0]);
  box(wheel, 'chrome', [0.24, 0.4, 0.4], [0, 0, 0]);
  return root;
}

/** a motorcycle model scene: `body`, `steer` (fork, bars, head lamp) and the front / rear wheel templates */
function motoStandIn(): THREE.Group {
  const root = new THREE.Group();
  const [body, steer, wheel, wheelRear] = ['body', 'steer', 'wheel', 'wheelRear'].map((n) => {
    const g = new THREE.Group();
    g.name = n;
    root.add(g);
    return g;
  });
  const box = (parent: THREE.Object3D, mat: string, size: [number, number, number], at: [number, number, number], part?: VehiclePart) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ name: mat }));
    m.position.set(...at);
    if (part) m.userData.vehiclePart = part;
    parent.add(m);
  };
  box(body, 'Paint', [0.3, 0.4, 1.2], [0, 0.7, 0], 'body');
  box(body, 'seat', [0.25, 0.1, 0.5], [0, 0.9, -0.3], 'interior');
  box(body, 'Taillight', [0.1, 0.05, 0.03], [0, 0.9, -0.95], 'light-rear');
  box(steer, 'chrome', [0.2, 0.6, 0.1], [0, 0.7, 0.6], 'trim');
  box(steer, 'glass', [0.25, 0.2, 0.02], [0, 1.05, 0.7], 'glass');
  box(steer, 'Headlight', [0.12, 0.12, 0.04], [0, 0.9, 0.8], 'light-front');
  box(wheel, 'rubber', [0.12, 0.6, 0.6], [0, 0, 0]);
  box(wheelRear, 'rubber', [0.18, 0.64, 0.64], [0, 0, 0]);
  return root;
}

/** the meshes drawn at one level of detail (the level's own and the extras drawn at every distance) */
function drawn(root: THREE.Object3D, level: 0 | 1): THREE.Mesh[] {
  const lod = root.getObjectByName('model') as THREE.LOD;
  const out: THREE.Mesh[] = [];
  lod.levels[level].object.traverse((o) => (o as THREE.Mesh).isMesh && out.push(o as THREE.Mesh));
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === lod) return;
    out.push(o as THREE.Mesh);
  });
  return out;
}

const tagged = (list: THREE.Mesh[], part: VehiclePart) => list.filter((m) => m.userData.vehiclePart === part);

describe('merged vehicle meshes', () => {
  beforeAll(() => {
    for (const file of ['sedan', 'formula', 'gtrace', 'jeep', 'garbage']) useCarModel(file, standIn(), standIn());
    useCarModel('motosport', motoStandIn(), motoStandIn());
  });

  it.each(['car-family', 'car-taxi', 'car-police', 'race-formula', 'race-gt', 'car-jeep', 'garbage-truck'])('%s: a dozen draw calls near, half a dozen far', (id) => {
    const root = build(def(id));
    expect((root.getObjectByName('model') as THREE.LOD).isLOD).toBe(true);
    expect(drawn(root, 0).length).toBeLessThanOrEqual(12);
    expect(drawn(root, 1).length).toBeLessThanOrEqual(6);
  });

  it('keeps one mesh per bumper, the lamps and the glass apart near; folds them into the body far', () => {
    const root = build(def('car-family'));
    const near = drawn(root, 0);
    for (const part of ['bumper-front', 'bumper-rear', 'light-front', 'light-rear', 'glass', 'body'] as VehiclePart[]) expect(tagged(near, part), part).toHaveLength(1);
    const far = drawn(root, 1);
    expect(tagged(far, 'bumper-front')).toHaveLength(0);
    expect(tagged(far, 'glass')).toHaveLength(0);
    // the rear lamps: tail and reversing lamps in one mesh, each with this vehicle's own material
    const rear = tagged(near, 'light-rear')[0].material as THREE.Material[];
    expect(rear).toHaveLength(2);
    for (const m of rear) expect(m.userData.instanceOwned).toBe(true);
    // the dent code moves float positions of body meshes
    const body = tagged(near, 'body')[0];
    expect(body.geometry.getAttribute('position').array).toBeInstanceOf(Float32Array);
  });

  it('shares geometry and one body material per colour set', () => {
    const a = tagged(drawn(build(def('car-family')), 0), 'body')[0];
    const b = tagged(drawn(build(def('car-family')), 0), 'body')[0];
    const c = tagged(drawn(build(def('car-family'), { body: '#123456' }), 0), 'body')[0];
    expect(b.material).toBe(a.material);
    expect(b.geometry).toBe(a.geometry);
    expect(c.material).not.toBe(a.material);
    expect(c.geometry).toBe(a.geometry);
    // paint gets flake coordinates, the rest the flat corner of the flake texture
    const uv1 = a.geometry.getAttribute('uv1');
    let flat = 0;
    for (let i = 0; i < uv1.count; i++) if (uv1.getX(i) === FLAT_UV) flat++;
    expect(flat).toBeGreaterThan(0);
    expect(flat).toBeLessThan(uv1.count);
  });

  it('wheels: instanced, each instance follows its spin and steering node', () => {
    const root = build(def('car-family'));
    const wheels = root.userData.wheels as Array<{ spin: THREE.Object3D; steer?: THREE.Object3D }>;
    const im = tagged(drawn(root, 0), 'wheel')[0] as THREE.InstancedMesh;
    expect(im.isInstancedMesh).toBe(true);
    expect(im.count).toBe(4);
    wheels[0].spin.rotation.x = 1.2;
    wheels[0].steer!.rotation.y = 0.3;
    im.onBeforeRender(null as never, null as never, null as never, im.geometry, im.material as THREE.Material, null as never);
    root.updateMatrixWorld(true);
    const want = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(wheels[0].spin.matrixWorld);
    const got = new THREE.Matrix4();
    im.getMatrixAt(0, got);
    for (let i = 0; i < 16; i++) expect(got.elements[i]).toBeCloseTo(want.elements[i], 5);
  });

  it('race cars: the formula car has a rain light, both carry start numbers near', () => {
    const formula = drawn(build(def('race-formula')), 0);
    const rain = formula.find((m) => m.name === 'extras-tail')!;
    expect(rain.userData.vehiclePart).toBe('light-rear');
    expect((rain.material as THREE.Material).userData.instanceOwned).toBe(true);
    for (const id of ['race-formula', 'race-gt']) {
      const root = build(def(id));
      expect(drawn(root, 0).some((m) => !Array.isArray(m.material) && m.material.userData.label), id).toBe(true);
      expect(drawn(root, 1).some((m) => !Array.isArray(m.material) && m.material.userData.label), id).toBe(false);
    }
  });

  it('police: the light bar is this car’s own beacons, the lettering near only, the stripe in the palette', () => {
    const root = build(def('car-police'));
    const near = drawn(root, 0);
    const far = drawn(root, 1);
    const beacons = near.filter((m) => /^extras-beacon/.test(m.name));
    expect(beacons).toHaveLength(2);
    for (const m of beacons) expect((m.material as THREE.Material).userData.instanceOwned).toBe(true);
    const labels = (list: THREE.Mesh[]) => list.filter((m) => !Array.isArray(m.material) && m.material.userData.label);
    expect(labels(near).length).toBeGreaterThan(0);
    expect(labels(far)).toHaveLength(0);
    // the blue stripe: a custom texel of the body palette
    const mat = tagged(near, 'body')[0].material as THREE.MeshPhysicalMaterial;
    const data = (mat.map!.image as { data: Uint8Array }).data;
    const custom = Array.from({ length: 8 }, (_, i) => Array.from(data.slice((PALETTE.length + i) * 4, (PALETTE.length + i) * 4 + 3)).join());
    expect(custom).toContain([0x1f, 0x4f, 0xa8].join());
  });

  it('garbage truck: a tandem rear axle, six wheels in two instanced meshes', () => {
    const root = build(def('garbage-truck'));
    expect((root.userData.wheels as WheelPart[]).length).toBe(6);
    const wheels = tagged(drawn(root, 0), 'wheel') as THREE.InstancedMesh[];
    expect(wheels.reduce((n, m) => n + m.count, 0)).toBe(6);
  });

  it('motorcycles: the model replaces the procedural bike, its steering group turns with the bars', () => {
    const root = build(def('moto-sport'));
    expect(root.userData.model).toBe('motosport');
    const wheels = root.userData.wheels as WheelPart[];
    const steer = wheels[0].steer!;
    expect(steer.name).toBe('steer');
    // the model's levels: the body on the root, the steering group under `steer`, a wheel in each spin node
    expect(steer.children.filter((c) => c !== wheels[0].spin).map((c) => c.name)).toEqual(['model']);
    for (const w of wheels) expect(w.spin.children.map((c) => c.name)).toEqual(['model']);
    const near: THREE.Mesh[] = [];
    const visit = (o: THREE.Object3D): void => {
      if ((o as THREE.LOD).isLOD) return visit((o as THREE.LOD).levels[0].object);
      if ((o as THREE.Mesh).isMesh) near.push(o as THREE.Mesh);
      o.children.forEach(visit);
    };
    visit(root);
    expect(near.length).toBeLessThanOrEqual(8);
    const under = (m: THREE.Object3D, p: THREE.Object3D) => {
      for (let o: THREE.Object3D | null = m; o; o = o.parent) if (o === p) return true;
      return false;
    };
    // the head lamp and the screen turn with the bars, the tail lamp does not; each lamp is this bike's own
    const head = tagged(near, 'light-front');
    const tail = tagged(near, 'light-rear');
    expect(head).toHaveLength(1);
    expect(tail).toHaveLength(1);
    expect(under(head[0], steer)).toBe(true);
    expect(under(tail[0], steer)).toBe(false);
    expect(under(tagged(near, 'glass')[0], steer)).toBe(true);
    expect((head[0].material as THREE.Material).userData.instanceOwned).toBe(true);
    // the steering group sits where the model put it while the bars point straight ahead
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(head[0]);
    expect(box.getCenter(new THREE.Vector3()).z).toBeCloseTo(0.8, 3);
    expect(box.getCenter(new THREE.Vector3()).y).toBeCloseTo(0.9, 3);
  });
});
