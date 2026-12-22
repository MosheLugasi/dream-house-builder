import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Character } from '../src/render3d/Character';
import { bodyShadows, joinGroups } from '../src/render3d/character/bodyShadows';

const bodyOf = (c: Character): THREE.SkinnedMesh => c.root.getObjectByName('character-body') as THREE.SkinnedMesh;

describe('the shadow of a body', () => {
  it('joins neighbours, but not what is cut out of a texture', () => {
    const g = (start: number, count: number, materialIndex: number) => ({ start, count, materialIndex });
    const all = [g(0, 6, 0), g(6, 3, 1), g(9, 9, 2), g(18, 3, 3), g(21, 3, 4)];
    expect(joinGroups(all, 0)).toEqual([g(0, 24, 0)]);
    expect(joinGroups(all, 1 << 2)).toEqual([g(0, 9, 0), g(9, 9, 2), g(18, 6, 3)]);
    expect(joinGroups([g(0, 3, 0), g(6, 3, 1)], 0)).toHaveLength(2);
    expect(all[0].count).toBe(6);
  });

  it('covers every triangle in fewer draws, and the body has its materials back afterwards', () => {
    const a = new Character();
    const b = new Character();
    const [ma, mb] = [bodyOf(a), bodyOf(b)];
    const before = { mat: ma.material, groups: ma.geometry.groups };
    const total = before.groups.reduce((n, g) => n + g.count, 0);
    expect(before.groups.length).toBeGreaterThan(5);
    let drawn = 0;
    bodyShadows.during(() => {
      for (const m of [ma, mb]) {
        const mats = m.material as THREE.Material[];
        expect(m.geometry.groups.length).toBeLessThan(4);
        expect(m.geometry.groups.reduce((n, g) => n + g.count, 0)).toBe(total);
        expect(m.geometry.groups.every((g) => !!mats[g.materialIndex!])).toBe(true);
        drawn++;
      }
    });
    expect(drawn).toBe(2);
    expect(ma.material).toBe(before.mat);
    expect(ma.geometry.groups).toBe(before.groups);
    expect(mb.geometry.groups.length).toBe(before.groups.length);
    expect(() =>
      bodyShadows.during(() => {
        throw new Error('lost');
      }),
    ).toThrow('lost');
    expect(ma.material).toBe(before.mat);
    a.dispose();
    bodyShadows.during(() => expect(ma.material).toBe(before.mat));
    b.dispose();
  });
});
