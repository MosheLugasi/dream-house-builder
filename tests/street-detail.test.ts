import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { bakeCracks } from '../src/materials/roadWear';
import { StreetDetails } from '../src/render3d/roads/StreetDetails';
import { MeshBuilder } from '../src/render3d/MeshBuilder';
import { markStrength, tyreRate } from '../src/render3d/drive/tyreWake';

describe('street surface rendering', () => {
  it('only modifies the unused noise channel and produces stable sparse fractures', () => {
    const a = new Uint8ClampedArray(256 * 256 * 4).fill(219),
      b = a.slice();
    bakeCracks(a, 256);
    bakeCracks(b, 256);
    expect(a.every((v, i) => v === b[i] && (i % 4 === 1 || v === 219))).toBe(true);
    const coverage = a.filter((v, i) => i % 4 === 1 && v > 10).length / 65536;
    expect(coverage).toBeGreaterThan(0.005);
    expect(coverage).toBeLessThan(0.09);
  });
  it('does not carry tyre bands onto junction triangles before or after a strip', () => {
    const mb = new MeshBuilder();
    const tri = () =>
      mb.tri(
        'road',
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
        [0, 1, 0],
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
      );
    tri();
    mb.quad(
      'road',
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0, 1, 0],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
    mb.laneQuad('road', [-0.5, 0, 3], [0.5, 3, 0]);
    tri();
    const m = mb.build(() => new T.MeshBasicMaterial()).children[0] as T.Mesh;
    const a = m.geometry.attributes.roadSection;
    expect(a.count).toBe(12);
    expect(Array.from({ length: a.count }, (_, i) => a.getY(i) + a.getZ(i))).toEqual([0, 0, 0, 3, 3, 3, 3, 3, 3, 0, 0, 0]);
  });
  it('batches nearby details and removes them above the city, including on quality changes', () => {
    const q = roadQuery(sampleProject().site);
    const details = new StreetDetails(q);
    const p = q.geom.edges.find((e) => e.spec.sidewalk > 0 && !e.cell && e.body.length > 1 && e.len > 50)!.body[0];
    const camera = new T.Vector3(p.x, p.z + 2, p.y);
    const batches = details.group.children as T.InstancedMesh[];
    const count = () => batches.reduce((sum, m) => sum + m.count, 0);
    details.update(camera, false);
    const full = count();
    expect(full).toBeGreaterThan(0);
    expect(batches).toHaveLength(2);
    expect(batches.every((m) => !m.castShadow && m.count <= 64)).toBe(true);
    details.update(camera, true);
    expect(count()).toBeLessThanOrEqual(full);
    camera.y += 120;
    details.update(camera, false);
    expect(count()).toBe(0);
    expect(batches.every((m) => !m.visible)).toBe(true);
    details.dispose();
  });
  it('separates dust, rubber and water, with a bounded rate in reverse too', () => {
    expect(tyreRate('asphalt', 14, 0, 0)).toBe(0);
    expect(tyreRate('sand', 14, 0, 0)).toBeGreaterThan(tyreRate('dirt', 14, 0, 0));
    expect(tyreRate('asphalt', 0, 1, 0)).toBe(0);
    expect(tyreRate('water', -8, 0, 0)).toBe(tyreRate('asphalt', 8, 1, 0));
    expect(tyreRate('water', 80, 1, 1)).toBeLessThanOrEqual(15);
    expect(markStrength(1, 1, 'asphalt')).toBeLessThan(markStrength(1, 0, 'asphalt'));
    expect(markStrength(0.5, 1, 'dirt')).toBeGreaterThan(markStrength(0.5, 0, 'dirt'));
    expect(markStrength(1, 1, 'water')).toBe(0);
  });
});
