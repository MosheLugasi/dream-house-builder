import { describe, expect, it } from 'vitest';
import { dodge, type Mover } from '../src/render3d/drive/dodge';
import { groundKindAt, groundOfFinish } from '../src/render3d/drive/ground';
import { isRepairSpot } from '../src/render3d/drive/DriveSystem';
import type { FurnitureDef } from '../src/catalog/types';

describe('pedestrians and animals dodge vehicles', () => {
  // heading 0: driving towards +y
  const car = (speed: number): Mover => ({ x: 0, y: 0, heading: 0, speed, hw: 0.9, hd: 2.1 });
  const out = { x: 0, y: 0 };

  it('somebody in the path ahead steps aside, away from the centre line', () => {
    expect(dodge({ x: 0.3, y: 6 }, car(8), 1 / 30, out)).toBe(true);
    // (+x is the vehicle's left at heading 0? local +X = (cos h, -sin h) = (1, 0))
    expect(out.x).toBeGreaterThan(0);
    expect(Math.abs(out.y)).toBeLessThan(1e-9);
    expect(dodge({ x: -0.3, y: 6 }, car(8), 1 / 30, out)).toBe(true);
    expect(out.x).toBeLessThan(0);
  });

  it('nobody steps aside for a vehicle that is far, parked or going the other way', () => {
    expect(dodge({ x: 0, y: 25 }, car(8), 1 / 30, out)).toBe(false);
    expect(dodge({ x: 0, y: 6 }, car(0), 1 / 30, out)).toBe(false);
    expect(dodge({ x: 0, y: 6 }, car(-3), 1 / 30, out)).toBe(false);
    expect(dodge({ x: 3, y: 2 }, car(8), 1 / 30, out)).toBe(false);
    // reversing: the one behind steps aside
    expect(dodge({ x: 0.2, y: -4 }, car(-3), 1 / 30, out)).toBe(true);
  });

  it('somebody the vehicle overlaps is put outside it at once', () => {
    expect(dodge({ x: 0.2, y: 0.5 }, car(0), 1 / 30, out)).toBe(true);
    expect(0.2 + out.x).toBeGreaterThanOrEqual(0.9 + 0.45 - 1e-9);
  });

  it('a walker on the path is always clear before the car arrives', () => {
    const p = { x: 0.05, y: 12 };
    const c = car(10);
    for (let t = 0; t < 2; t += 1 / 30) {
      if (dodge(p, c, 1 / 30, out)) {
        p.x += out.x;
        p.y += out.y;
      }
      c.y += c.speed / 30;
      const along = p.y - c.y;
      if (Math.abs(along) < c.hd) expect(Math.abs(p.x)).toBeGreaterThan(c.hw);
    }
  });
});

describe('ground under the tyres', () => {
  it('maps site finishes', () => {
    expect(groundOfFinish('grass')).toBe('grass');
    expect(groundOfFinish('sand')).toBe('sand');
    expect(groundOfFinish('soil')).toBe('dirt');
    expect(groundOfFinish('gravel')).toBe('dirt');
    expect(groundOfFinish('pavers')).toBe('stone');
    expect(groundOfFinish('asphalt')).toBe('asphalt');
    expect(groundOfFinish('water')).toBe('water');
    expect(groundOfFinish('oak-herringbone')).toBe('wood');
  });

  it('roads first, then the last area drawn, then the site ground', () => {
    const site = { ground: 'grass', areas: [{ id: 'a', x0: 0, y0: 0, x1: 10, y1: 10, finish: 'sand' }, { id: 'b', x0: 5, y0: 5, x1: 10, y1: 10, finish: 'soil' }] };
    expect(groundKindAt(site, 0.035, 2, 2)).toBe('asphalt');
    expect(groundKindAt(site, 0, 2, 2)).toBe('sand');
    expect(groundKindAt(site, 0, 7, 7)).toBe('dirt');
    expect(groundKindAt(site, 0, 20, 20)).toBe('grass');
  });

  it('knows garages and petrol stations', () => {
    expect(isRepairSpot({ id: 'race-pit-garage', tags: [] } as unknown as FurnitureDef)).toBe(true);
    expect(isRepairSpot({ id: 'city-gas-station', tags: [] } as unknown as FurnitureDef)).toBe(true);
    expect(isRepairSpot({ id: 'shop', tags: ['מוסך'] } as unknown as FurnitureDef)).toBe(true);
    expect(isRepairSpot({ id: 'sofa', tags: ['ספה'] } as unknown as FurnitureDef)).toBe(false);
  });
});
