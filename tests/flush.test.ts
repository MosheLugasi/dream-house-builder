import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { flushFaces, squareBounds } from '../src/catalog/flush';
import { bake, Kit } from '../src/catalog/kit';
import { getFurniture, resolveColors } from '../src/catalog';

const a = new THREE.MeshStandardMaterial();
const b = new THREE.MeshStandardMaterial();
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): THREE.Box3 => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
const zMax = (g: THREE.Group, m: THREE.Material): number => new THREE.Box3().setFromObject(g.children.find((c) => (c as THREE.Mesh).material === m)!).max.z;

describe('flushFaces', () => {
  it('leaves parts that do not share a plane alone', () => {
    expect(flushFaces([{ box: box(0, 0, 0, 1, 1, 1), material: a }, { box: box(0.2, 0.2, 0.9, 0.8, 0.8, 1.01), material: b }])).toBeNull();
    // the same plane, side by side
    expect(flushFaces([{ box: box(0, 0, 0, 1, 1, 1), material: a }, { box: box(1, 0, 0, 2, 1, 1), material: b }])).toBeNull();
    // one material: nothing to see
    expect(flushFaces([{ box: box(0, 0, 0, 1, 1, 1), material: a }, { box: box(0, 0, 0, 1, 1, 1), material: a }])).toBeNull();
  });

  it('brings the later part out, and one on top of that a step further', () => {
    const by = flushFaces([
      { box: box(0, 0, 0, 1, 1, 1), material: a },
      { box: box(0.1, 0.1, 0.5, 0.9, 0.9, 1), material: b },
      { box: box(0.2, 0.2, 0.7, 0.8, 0.8, 1), material: a },
    ])!;
    expect([...by.slice(0, 6)]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(by[6 + 5]).toBeGreaterThan(0.0004);
    expect(by[6 + 5]).toBeLessThan(0.002);
    expect(by[12 + 5]).toBeCloseTo(by[6 + 5] * 2, 6);
    expect(by[6 + 2]).toBe(0);
  });

  it('keeps a thin layer above the part that came out from under it', () => {
    // a table's slab in the plane of its frame, the cloth half a millimetre above
    const by = flushFaces([
      { box: box(0, 0, 0, 1, 1, 1.0005), material: new THREE.MeshStandardMaterial() },
      { box: box(0, 0, 0, 1, 1, 1), material: a },
      { box: box(0, 0, 0, 1, 1, 1), material: b },
    ])!;
    const slab = 1 + by[12 + 5];
    expect(slab).toBeGreaterThan(1.0004);
    expect(1.0005 + by[5]).toBeGreaterThan(slab + 0.0003);
  });
});

describe('bake', () => {
  it('puts slats that lie in the plane of a door in front of it', () => {
    const k = new Kit();
    k.box(1, 1, 0.1, a);
    k.box(0.1, 0.8, 0.02, b, 0, 0.1, 0.04);
    const g = bake(k.g);
    expect(zMax(g, a)).toBeCloseTo(0.05, 6);
    expect(zMax(g, b)).toBeGreaterThan(0.0504);
    expect(zMax(g, b)).toBeLessThan(0.052);
  });

  it('knows no bounds of a turned part, nor of one whose vertices were moved', () => {
    const k = new Kit();
    const m = k.box(1, 1, 1, a);
    expect(squareBounds(m.geometry, m.matrix)).not.toBeNull();
    expect(squareBounds(m.geometry, new THREE.Matrix4().makeRotationY(0.3))).toBeNull();
    m.geometry.translate(0.1, 0, 0);
    expect(squareBounds(m.geometry, m.matrix)).toBeNull();
  });

  it('an item keeps its size', () => {
    for (const id of ['tv-console', 'kset-u-olive-walnut', 'appl-range-cooker']) {
      const d = getFurniture(id)!;
      const k = d.build({ colors: resolveColors(d), rise: 3, size: d.size });
      const raw = new THREE.Box3().setFromObject(k).getSize(new THREE.Vector3());
      const baked = new THREE.Box3().setFromObject(bake(k)).getSize(new THREE.Vector3());
      for (const c of ['x', 'y', 'z'] as const) expect(Math.abs(raw[c] - baked[c])).toBeLessThan(0.012);
    }
  });
});
