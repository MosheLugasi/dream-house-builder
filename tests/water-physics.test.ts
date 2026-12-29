import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TerrainField } from '../src/model/terrain/field';
import { wildTerrain, WILDS_SITE_SIZE } from '../src/model/terrain/wilds';
import { fordDrag, lift, WATER_DENSITY } from '../src/physics/water';
import { inferMass, physicsProfile } from '../src/physics/profile';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';
import type { VehicleState } from '../src/physics/types';
import { def, makeWorld } from './crashKit';

const DT = 1 / 60;
const field = new TerrainField(wildTerrain(), { rects: [], lines: [] }, WILDS_SITE_SIZE);
/** a place with water between two depths, and that much of it all round */
function water(min: number, max: number, room = 5): { x: number; z: number; level: number; depth: number } {
  for (let x = -WILDS_SITE_SIZE; x < WILDS_SITE_SIZE; x += 6)
    for (let z = -WILDS_SITE_SIZE; z < WILDS_SITE_SIZE; z += 6) {
      const ok = (a: number, b: number) => {
        const w = field.waterAt(a, b);
        return !!w && w.depth > min && w.depth < max;
      };
      if (ok(x, z) && ok(x + room, z) && ok(x - room, z) && ok(x, z + room) && ok(x, z - room)) return { x, z, ...field.waterAt(x, z)! };
    }
  throw new Error('no such water');
}

describe('water', () => {
  it('floats wood and plastic, sinks stone and metal (Archimedes)', async () => {
    const at = water(1.2, 9);
    const depth = async (cat: string) => {
      const k = await makeWorld();
      k.world.terrain = field;
      k.world.groundAt = (x, z) => field.heightAt(x, z);
      const h = k.place('o', cat, 0, 0);
      const s = def(cat).size;
      const box = new THREE.Object3D();
      h.add(box);
      box.position.y = s.h / 2;
      k.physics.setWorld(k.world);
      const me = { x: at.x + 20, y: 0, z: at.z, active: false };
      for (let i = 0; i < 30; i++) k.physics.step(DT, me);
      // thrown in
      const { body } = (k.physics as unknown as { recs: Map<string, { body: { setTranslation(p: object, w: boolean): void } }> }).recs.get('o')!;
      body.setTranslation({ x: at.x, y: at.level + 1, z: at.z }, true);
      for (let i = 0; i < 60 * 12; i++) k.physics.step(DT, me);
      const y = box.getWorldPosition(new THREE.Vector3()).y - at.level;
      const far = Math.hypot(h.position.x - at.x, h.position.z - at.z);
      k.physics.dispose();
      return { y, h: s.h, far };
    };
    for (const cat of ['trash-bin', 'garden-bench', 'farm-crates']) {
      const r = await depth(cat);
      expect(r.y, cat).toBeGreaterThan(-0.35); // at the surface
      expect(r.y, cat).toBeLessThan(0.5);
      expect(r.far, cat).toBeLessThan(3);
    }
    for (const cat of ['shopping-cart', 'crowd-barrier']) expect((await depth(cat)).y, cat).toBeLessThan(-0.45); // on the bottom
    // at rest a floating thing has exactly its density under water
    expect(lift(WATER_DENSITY.wood, WATER_DENSITY.wood)).toBeCloseTo(9.81, 5);
  });

  it('holds a car back: a ford at a jog, deep water at a crawl, never stuck', async () => {
    // steady speed where the drag takes what the tyres of a 1400 kg car give (~4 m/s²)
    const steady = (depth: number) => {
      let v = 15;
      for (let i = 0; i < 6000; i++) v = (v + 4 * 0.005) * fordDrag(depth, 1.8, 1.4, 0.16, 1400, v, 0.005);
      return v;
    };
    expect(steady(0.5)).toBeGreaterThan(2.5);
    expect(steady(0.5)).toBeLessThan(5);
    expect(steady(1.4)).toBeGreaterThan(1.2);
    expect(steady(1.4)).toBeLessThan(3);
    const at = water(0.8, 9, 8);
    const k = await makeWorld();
    k.world.terrain = field;
    k.world.groundAt = (x, z) => field.heightAt(x, z);
    const car = k.place('car', 'car-family', at.x, at.z);
    car.rotation.order = 'YXZ';
    k.physics.setWorld(k.world);
    k.physics.ensureVehicle({ id: 'car', def: def('car-family'), holder: car });
    k.physics.setDriven('car');
    const md = MotorDriver.for(def('car-family'))!;
    k.physics.place('car', at.x, field.heightAt(at.x, at.z), at.z, 0, 14);
    md.reset(14, 0);
    const st: VehicleState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };
    for (let i = 0; i < 60; i++) {
      md.input({ gas: 1, turn: 0, hand: false }, { assist: 'easy', slope: 0, power: 1, pull: 0, ground: () => 'water' }, car, DT);
      k.physics.simulate('car', md.sim, 0);
      k.physics.step(DT, { x: at.x, y: 0, z: at.z, active: false });
      k.physics.read('car', st);
      md.vel.vx = st.vx;
      md.vel.vz = st.vz;
      md.vel.w = st.yawRate;
      car.position.set(st.x, st.y, st.z);
      if (st.chassis) car.quaternion.copy(st.chassis.rotation);
    }
    expect(Math.hypot(st.vx, st.vz)).toBeLessThan(5.5); // (was: on along the bottom at road speed)
    k.physics.dispose();
  });
});

describe('what things weigh', () => {
  it('is what they really weigh', () => {
    const real: Record<string, [number, number]> = {
      'dining-chair': [4, 10], 'sofa-3': [45, 95], bookshelf: [15, 45], 'office-chair': [10, 25], 'bean-bag': [2, 8], 'lounge-beanbag-pear': [2, 9], 'cushion-pillow-pile': [1, 10],
      'play-tent': [2, 12], 'coffee-marble-round': [25, 60], 'coffee-concrete': [30, 80], 'table-concrete': [120, 280], 'trash-bin': [8, 20], 'street-bench': [40, 110], 'sun-lounger': [6, 22], 'race-cone': [1.5, 5],
    };
    for (const [id, [lo, hi]] of Object.entries(real)) {
      const d = def(id);
      const m = d.physics?.mass ?? physicsProfile(d, d.size).mass ?? inferMass(d, d.size);
      if (!m) continue;
      expect(m, id).toBeGreaterThanOrEqual(lo);
      expect(m, id).toBeLessThanOrEqual(hi);
    }
  });
});
