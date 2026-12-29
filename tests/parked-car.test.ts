import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildParkedCar } from '../src/catalog/items/city/cars';
import { costOf } from './helpers/cost';

const SIZES = {
  sedan: { w: 1.8, d: 4.5, h: 1.45 },
  hatch: { w: 1.7, d: 3.8, h: 1.48 },
  suv: { w: 1.9, d: 4.6, h: 1.72 },
  smallest: { w: 1.6, d: 3.6, h: 1.3 },
  longest: { w: 2.1, d: 5.2, h: 2 },
};
const level = (g: THREE.Object3D, name: string): THREE.Mesh[] => g.children.find((q) => q.name === name)!.children as THREE.Mesh[];
const tris = (list: THREE.Mesh[]): number => list.reduce((s, m) => s + m.geometry.index!.count / 3, 0);

describe('parked cars', () => {
  for (const [name, s] of Object.entries(SIZES)) {
    it(`${name}: fits its place, few materials, light far away`, () => {
      const g = buildParkedCar(`t-${name}`, s, { body: '#8c9196' });
      const near = level(g, 'lod-near');
      const far = level(g, 'lod-far');
      expect(near).toHaveLength(3);
      expect(far).toHaveLength(1);
      expect(tris(near)).toBeGreaterThan(1200);
      expect(tris(near)).toBeLessThan(3000);
      expect(tris(far)).toBeLessThan(420);
      for (const list of [near, far]) {
        const box = new THREE.Box3();
        for (const m of list) {
          const p = m.geometry.getAttribute('position');
          const n = m.geometry.getAttribute('normal');
          for (let i = 0; i < p.count; i++) {
            expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
            expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 3);
          }
          m.geometry.computeBoundingBox();
          box.union(m.geometry.boundingBox!);
        }
        expect(box.max.x).toBeLessThan(s.w / 2 + 0.012);
        expect(box.max.z).toBeLessThan(s.d / 2 + 0.012);
        expect(box.min.z).toBeGreaterThan(-s.d / 2 - 0.012);
        expect(box.min.y).toBeGreaterThan(-0.012);
        expect(box.max.y).toBeGreaterThan(s.h - 0.05);
        expect(box.max.y).toBeLessThan(s.h + 0.012);
        // the same on both sides
        expect(box.max.x).toBeCloseTo(-box.min.x, 2);
      }
    });
  }

  it('is built in a few milliseconds', () => {
    let k = 0;
    expect(costOf(() => void buildParkedCar(`c-${k++}`, SIZES.sedan, { body: '#223344' }))).toBeLessThan(25);
  });
});
