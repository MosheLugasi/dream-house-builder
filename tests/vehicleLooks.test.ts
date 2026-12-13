import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, resolveColors } from '../src/catalog';
import type { FurnitureDef, VehicleLights, VehiclePart } from '../src/catalog/types';
import { tieredPath } from '../src/assets/loader';
import { paintUV } from '../src/catalog/items/_vehicleParts';
import type { LampHandle } from '../src/catalog/items/_vehicleModels';
import credits from '../public/assets/CREDITS.md?raw';

/** the vehicle model files in the repository (keys only, nothing is loaded) */
const FILES = Object.keys(import.meta.glob('../public/assets/vehicles/*.glb')).map((k) => k.split('/').pop()!);

const VEHICLES = FURNITURE.filter((d) => d.vehicle);
const PARTS: VehiclePart[] = ['body', 'glass', 'wheel', 'light-front', 'light-rear', 'bumper-front', 'bumper-rear', 'hood', 'door', 'interior', 'trim'];
/** vehicles with head / tail lamps (everything with an engine except the go-kart, the tractor and the electric scooter) */
const LAMPED = VEHICLES.filter((d) => ['car', 'bus', 'truck', 'quad', 'motorcycle'].includes(d.vehicle!.kind) && d.id !== 'go-kart');
/** photographic vehicle models: `<file>.glb` + `<file>-lo.glb` under public/assets/vehicles */
const MODELS = ['hatch', 'sedan', 'van', 'roadster', 'pickup', 'ambulance', 'firetruck', 'citybus', 'panelvan'];

const build = (def: FurnitureDef) => def.build({ colors: resolveColors(def) });

type Drive = (now: number, night: number) => void;
const lampsOf = (root: THREE.Object3D, part: VehiclePart): THREE.MeshPhysicalMaterial[] => {
  const out = new Set<THREE.MeshPhysicalMaterial>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.isMesh ? (m.material as THREE.MeshPhysicalMaterial) : null;
    if (mat && m.userData.vehiclePart === part && mat.userData.instanceOwned && /headUnit|tailUnit/.test(mat.name)) out.add(mat);
  });
  return [...out];
};

describe('vehicle parts', () => {
  it.each(VEHICLES.map((d) => [d.id, d] as [string, FurnitureDef]))('%s: every mesh carries a vehiclePart', (_id, def) => {
    const root = build(def);
    let meshes = 0;
    const seen = new Set<string>();
    root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      meshes++;
      expect(PARTS, `${def.id} ${o.name}`).toContain(o.userData.vehiclePart);
      seen.add(o.userData.vehiclePart as string);
    });
    expect(meshes).toBeGreaterThan(0);
    // (aircraft roll on a landing gear their rig animates, boats float: no WheelParts)
    expect(seen.has('wheel') || !!def.vehicle?.aircraft || !!def.vehicle?.boat, def.id).toBe(true);
  });

  it('wheel meshes sit under the wheel spin nodes, nothing else is tagged as a wheel', () => {
    for (const def of VEHICLES) {
      const root = build(def);
      const spins = new Set(((root.userData.wheels ?? []) as Array<{ spin: THREE.Object3D }>).map((w) => w.spin));
      root.traverse((o) => {
        // (instanced wheels of the photographic models follow the spin nodes instead: vehicleMerge.test.ts)
        if (!(o as THREE.Mesh).isMesh || o.userData.vehiclePart !== 'wheel' || (o as THREE.InstancedMesh).isInstancedMesh) return;
        let p: THREE.Object3D | null = o;
        while (p && !spins.has(p)) p = p.parent;
        expect(p, `${def.id}: ${o.name}`).toBeTruthy();
      });
    }
  });
});

describe('vehicle lights', () => {
  it.each(LAMPED.map((d) => [d.id, d] as [string, FurnitureDef]))('%s: vehicleLights.set drives the lamps', (_id, def) => {
    const root = build(def);
    const lights = root.userData.vehicleLights as VehicleLights | undefined;
    expect(typeof lights?.set, def.id).toBe('function');
    const drivers = root.userData.lampDrivers as LampHandle[];
    expect(drivers?.length).toBeGreaterThan(0);
    const step = () => drivers.forEach((d) => d.update(performance.now() / 1000, 0));
    const { head, tail, reverse } = drivers[0].lamps;
    // procedural vehicles: the lamp lenses are meshes tagged as lamps (model vehicles get theirs with the model)
    if (!root.userData.ready) {
      expect(lampsOf(root, 'light-rear'), `${def.id} tail lamps`).toContain(tail);
      expect(lampsOf(root, 'light-front'), `${def.id} head lamps`).toContain(head);
    }

    lights!.set({ brake: false, reverse: false, headlights: false });
    step();
    const dark = tail.emissiveIntensity;
    expect(head.emissiveIntensity).toBeLessThan(0.2);
    expect(reverse.emissiveIntensity).toBeLessThan(0.1);

    lights!.set({ brake: true, reverse: true, headlights: true });
    step();
    expect(tail.emissiveIntensity).toBeGreaterThan(dark + 1);
    expect(head.emissiveIntensity).toBeGreaterThan(1);
    expect(reverse.emissiveIntensity).toBeGreaterThan(1);

    // smashed lamps go dark and lose their colour
    const lens = tail.color.clone();
    lights!.set({ brake: true, reverse: false, headlights: true, broken: { front: 1, rear: 1 } });
    step();
    expect(tail.emissiveIntensity).toBe(0);
    expect(head.emissiveIntensity).toBe(0);
    expect(tail.color.r).toBeLessThan(lens.r);
    lights!.set({ brake: false, reverse: false, headlights: false, broken: { front: 0, rear: 0 } });
    step();
    expect(tail.color.r).toBeCloseTo(lens.r, 5);
  });

  it('emergency vehicles: beacons flash only while the special is on, also with the lamps driven from outside', () => {
    for (const id of ['ambulance', 'fire-truck', 'car-police']) {
      const root = build(FURNITURE.find((d) => d.id === id)!);
      const beacons = root.userData.beacons as { on: boolean };
      expect(beacons, id).toBeTruthy();
      const drivers = root.userData.lampDrivers as LampHandle[];
      const lamps = drivers.map((d) => d.lamps).find((l) => l.beaconA)!;
      expect(lamps, id).toBeTruthy();
      const peak = () => {
        let max = 0;
        for (let i = 0; i < 40; i++) {
          drivers.forEach((d) => d.update(10 + i * 0.03, 0));
          max = Math.max(max, lamps.beaconA!.emissiveIntensity, lamps.beaconB!.emissiveIntensity);
        }
        return max;
      };
      expect(peak()).toBeLessThan(1);
      beacons.on = true;
      expect(peak()).toBeGreaterThan(3);
    }
  });

  it('without calls the vehicle drives its own lamps: night lights after driving, brake when stopping, reverse', () => {
    const root = build(FURNITURE.find((d) => d.id === 'car-pickup')!);
    const drivers = root.userData.lampDrivers as LampHandle[];
    const spin = (root.userData.wheels as Array<{ spin: THREE.Object3D; radius: number }>)[2];
    const { head, tail, reverse } = drivers[0].lamps;
    let t = 100;
    const run = (speed: number, secs: number, night: number) => {
      for (let i = 0; i < secs * 30; i++) {
        t += 1 / 30;
        spin.spin.rotation.x += speed / 30 / spin.radius;
        drivers.forEach((d) => d.update(t, night));
      }
    };
    run(0, 1, 1);
    expect(head.emissiveIntensity).toBeLessThan(0.2); // parked: dark
    run(8, 2, 1);
    expect(head.emissiveIntensity).toBeGreaterThan(2); // driving at night
    expect(reverse.emissiveIntensity).toBeLessThan(0.1);
    run(0, 0.2, 1);
    expect(tail.emissiveIntensity).toBeGreaterThan(2); // stopped: brake lamps
    run(-2, 1, 0);
    expect(reverse.emissiveIntensity).toBeGreaterThan(1); // backing up
  });
});

describe('vehicle model assets', () => {
  it.each(MODELS)('%s: full and light level of detail exist and are credited', (name) => {
    for (const f of [`${name}.glb`, `${name}-lo.glb`]) {
      expect(FILES, f).toContain(f);
      expect(credits).toContain(`\`${f}\``);
    }
    // the lite network tier swaps in the light file (names without hyphens only)
    expect(tieredPath(`vehicles/${name}.glb`, 'lite')).toBe(`vehicles/${name}-lo.glb`);
    expect(tieredPath(`vehicles/${name}.glb`, 'full')).toBe(`vehicles/${name}.glb`);
  });
});

describe('paint flakes', () => {
  it('paintUV gives world-scale box UVs, also through a node transform', () => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    paintUV(g);
    const uv = g.getAttribute('uv');
    let max = 0;
    for (let i = 0; i < uv.count; i++) max = Math.max(max, Math.abs(uv.getX(i)), Math.abs(uv.getY(i)));
    const g2 = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    paintUV(g2, new THREE.Matrix4().makeScale(2, 2, 2));
    const uv2 = g2.getAttribute('uv');
    let max2 = 0;
    for (let i = 0; i < uv2.count; i++) max2 = Math.max(max2, Math.abs(uv2.getX(i)), Math.abs(uv2.getY(i)));
    expect(max).toBeGreaterThan(1);
    expect(max2).toBeCloseTo(max, 5);
  });
});
