import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bounds, boxGeo, mergeable, mergePlaced, roundedBox } from '../src/catalog/fastGeo';

const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => (g.index ? g.toNonIndexed() : g);

/** the same triangles in the same order */
function same(a: THREE.BufferGeometry, b: THREE.BufferGeometry, eps = 1e-6): void {
  const [x, y] = [flat(a), flat(b)];
  for (const k of ['position', 'normal', 'uv']) {
    const p = x.attributes[k].array;
    const q = y.attributes[k].array;
    expect(p.length, k).toBe(q.length);
    let worst = 0;
    for (let i = 0; i < p.length; i++) worst = Math.max(worst, Math.abs(p[i] - q[i]));
    expect(worst, k).toBeLessThan(eps);
  }
}

describe('fast building blocks', () => {
  it('a box is the box three makes', () => {
    const a = boxGeo(0.4, 2.2, 0.03);
    const b = new THREE.BoxGeometry(0.4, 2.2, 0.03);
    same(a, b);
    expect([...a.index!.array]).toEqual([...b.index!.array]);
    // (two boxes share nothing: one of them may be moved or stretched)
    a.translate(5, 0, 0);
    same(boxGeo(0.4, 2.2, 0.03), b);
  });

  it('a rounded box is the one three makes, whatever its size and roundness', () => {
    for (const [w, h, d, seg, r] of [
      [1, 0.5, 0.7, 2, 0.05],
      [0.08, 0.75, 0.08, 1, 0.01],
      [2, 0.04, 0.9, 2, 0.02],
      [0.3, 0.3, 0.3, 3, 0.15],
      [1.4, 0.2, 0.6, 4, 0.5],
    ] as const)
      same(roundedBox(w, h, d, seg, r), new RoundedBoxGeometry(w, h, d, seg, r), 2e-5);
  });

  it('merging gives what clones, applyMatrix4 and mergeGeometries give', () => {
    const at = (x: number, ry: number, s: [number, number, number]): THREE.Matrix4 => new THREE.Matrix4().compose(new THREE.Vector3(x, 0.4, -x), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, ry, 0)), new THREE.Vector3(...s));
    const list = [
      { geo: boxGeo(1, 0.2, 0.4), matrix: at(1, 0.5, [1, 1, 1]) },
      { geo: new THREE.CylinderGeometry(0.2, 0.3, 1, 9), matrix: at(-2, 2, [1, 2, 0.5]) },
      { geo: roundedBox(0.5, 0.5, 0.5, 2, 0.04), matrix: at(3, 1, [1.5, 1.5, 1.5]) },
    ];
    const old = mergeGeometries(list.map(({ geo, matrix }) => flat(geo).clone().applyMatrix4(matrix)))!;
    old.computeBoundingBox();
    old.computeBoundingSphere();
    const g = mergePlaced(list);
    same(g, old, 1e-5);
    expect(g.index).toBeNull();
    expect(g.boundingSphere!.radius).toBeCloseTo(old.boundingSphere!.radius, 5);
    expect(g.boundingBox!.min.distanceTo(old.boundingBox!.min)).toBeLessThan(1e-5);
    expect(g.boundingBox!.max.distanceTo(old.boundingBox!.max)).toBeLessThan(1e-5);
  });

  it('a mirrored mesh still faces out, one without a texture map gets zeros', () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.deleteAttribute('uv');
    expect(mergeable(geo)).toBe(true);
    const g = mergePlaced([{ geo, matrix: new THREE.Matrix4().makeScale(-1, 1, 1) }]);
    expect(Math.max(...g.attributes.uv.array)).toBe(0);
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const [a, b, c, m] = [0, 1, 2, 3].map(() => new THREE.Vector3());
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i);
      b.fromBufferAttribute(p, i + 1).sub(a);
      c.fromBufferAttribute(p, i + 2).sub(a);
      m.fromBufferAttribute(n, i);
      const face = b.cross(c).normalize();
      expect(face.dot(m)).toBeCloseTo(1, 5);
      expect(m.dot(a)).toBeGreaterThan(0);
    }
  });

  it('leaves other kinds of attributes to three', () => {
    const packed = new THREE.BufferGeometry();
    packed.setAttribute('position', new THREE.BufferAttribute(new Int16Array(9), 3, true));
    expect(mergeable(packed)).toBe(false);
    const bare = new THREE.BufferGeometry();
    bare.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    expect(mergeable(bare)).toBe(false);
  });

  it('bounds hold every point', () => {
    const g = new THREE.TorusKnotGeometry(1, 0.3, 40, 8).translate(3, 1, -2);
    bounds(g);
    const s = g.boundingSphere!;
    const p = g.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) expect(v.fromBufferAttribute(p, i).distanceTo(s.center)).toBeLessThanOrEqual(s.radius + 1e-6);
  });
});
