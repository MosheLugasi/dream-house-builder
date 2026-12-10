import { describe, expect, it } from 'vitest';
import { emptyProject } from '../src/model/defaults';
import { Particles, Stars } from '../src/render3d/Life';

type StarList = { stars: { id: string; base: { x: number; z: number } }[] };

describe('star hunt', () => {
  it('a star whose place is taken (a fountain in the middle of a plaza) moves to a free place inside the area', () => {
    const p = emptyProject();
    p.site.areas.push({ id: 'plaza', finish: 'cobblestone', x0: 10, x1: 20, y0: 10, y1: 20 } as (typeof p.site.areas)[number]);
    // a fountain of radius 1.8 m at the center of the plaza
    const free = (x: number, y: number) => Math.hypot(x - 15, y - 15) > 1.8 + 0.35;
    const stars = new Stars(new Particles());
    stars.build(p, () => 0, free);
    const s = (stars as unknown as StarList).stars.find((x) => x.id === 'aplaza')!;
    expect(s).toBeTruthy();
    const d = Math.hypot(s.base.x - 15, s.base.z - 15);
    expect(d).toBeGreaterThan(2.15);
    expect(d).toBeLessThan(3.3);
    expect(s.base.x).toBeGreaterThan(10);
    expect(s.base.x).toBeLessThan(20);
    expect(s.base.z).toBeGreaterThan(10);
    expect(s.base.z).toBeLessThan(20);
  });

  it('a free place keeps the star where it was', () => {
    const p = emptyProject();
    p.site.areas.push({ id: 'park', finish: 'grass', x0: 0, x1: 8, y0: 0, y1: 6 } as (typeof p.site.areas)[number]);
    const stars = new Stars(new Particles());
    stars.build(p, () => 0, () => true);
    const s = (stars as unknown as StarList).stars.find((x) => x.id === 'apark')!;
    expect([s.base.x, s.base.z]).toEqual([4, 3]);
  });
});
