import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { classMass } from '../src/physics/vehicleParams';
import { crashBounce } from '../src/physics/drive';
import type { WalkBox } from '../src/render3d/WalkController';
import { crash, def, makeWorld } from './crashKit';

/**
 * What a car does to the things it runs into, and they to it, over speeds, angles and offsets. References: car
 * barrier tests (56 km/h: rebound ~10-15 %, the rear rises 0.1-0.4 m, a nose-dive under 10°), conservation of momentum.
 */

type World = Awaited<ReturnType<typeof makeWorld>>;
const block = (h: number, hd: number, hw = 30) => (w: World): THREE.Group | null => {
  w.world.boxes.push({ x: 0, y: 14 + hd, hw, hd, rotation: 0, y0: 0, y1: h } as WalkBox);
  return null;
};
const item = (cat: string, rot = 0) => (w: World) => w.place('o', cat, 0, 14.4, rot);

describe('a car runs into something', () => {
  it('is never levered up over it, nor stood on its nose', async () => {
    const things: [string, (w: World) => THREE.Group | null][] = [
      ['wall', block(3, 0.15)], ['low wall', block(0.6, 0.15)], ['ledge', block(0.3, 1.5)], ['step', block(0.2, 1.5)],
      ['trunk', block(6, 0.2, 0.2)], ['planter', item('planter')], ['bench', item('street-bench', 1.2)], ['lamp', item('street-lamp')], ['parked', item('car-compact')],
    ];
    for (const car of ['car-family', 'car-jeep', 'car-sports'])
      for (const [name, obstacle] of things)
        for (const [kmh, angle, offset] of [[45, 0, 0], [80, 0.5, 0], [80, 1.1, 0.7], [130, 0, 0.7]] as const) {
          const r = await crash({ car, kmh, angle, offset, obstacle, gas: 1, seconds: 2 });
          const at = `${car} into ${name} at ${kmh} km/h, ${angle} rad`;
          expect(r.maxY, at).toBeLessThan(0.4); // (was up to 3.5 m)
          expect(r.minUp, at).toBeGreaterThan(0.92); // (was upside down)
        }
  });

  it('bounces off a wall like bodywork: less the faster it is', async () => {
    for (const [kmh, low, high] of [[30, 0.05, 0.25], [56, 0.03, 0.17], [110, 0.02, 0.13]]) {
      const r = await crash({ car: 'car-family', kmh, obstacle: block(3, 0.15) });
      const bounce = r.dv / r.v0 - 1;
      expect(bounce, `${kmh} km/h`).toBeGreaterThan(low - 0.05);
      expect(bounce, `${kmh} km/h`).toBeLessThan(high); // (was 0.21 at 110 km/h)
    }
    expect(crashBounce(1)).toBeGreaterThan(0.3);
    expect(crashBounce(15.6)).toBeLessThan(0.12);
  });

  it('shares its momentum with a parked car', async () => {
    const r = await crash({ car: 'car-family', kmh: 50, obstacle: item('car-compact'), seconds: 1.5 });
    const m1 = classMass(def('car-family'))!, m2 = classMass(def('car-compact'))!;
    const e = crashBounce(r.v0);
    const hit = r.events.find((x) => x.kind === 'player' && x.dv > 3)!;
    expect(hit.dv).toBeCloseTo((m2 / (m1 + m2)) * (1 + e) * r.v0, -0.3);
    const other = r.events.find((x) => x.kind === 'vehicle' && x.dv > 3)!;
    expect((other.dv * m2) / (hit.dv * m1)).toBeCloseTo(1, 0.7);
  });

  it('throws light things about as fast as it goes, and not over the roofs', async () => {
    for (const cat of ['race-cone', 'trash-bin', 'street-bench', 'picnic-table', 'planter', 'bike-rack'])
      for (const kmh of [30, 60, 110]) {
        const r = await crash({ car: 'car-family', kmh, obstacle: item(cat), offset: 0.3 });
        expect(r.v1, cat).toBeGreaterThan(r.v0 * (cat === 'planter' ? 0.3 : 0.55)); // (a tub of earth: up to 350 kg)
        expect(r.propMax, `${cat} at ${kmh}`).toBeLessThan(r.v0 * 1.35 + 1.5);
        expect(r.propY, `${cat} at ${kmh}`).toBeLessThan(2.2);
      }
  });

  it('is not spun round by a post or a fence that gives way', async () => {
    for (const cat of ['fence-wood', 'stop-sign', 'garden-lamp'])
      for (const kmh of [60, 110]) {
        const r = await crash({ car: 'car-family', kmh, obstacle: item(cat) });
        expect(r.broke, cat).toBe(true);
        expect(Math.abs(r.yaw), `${cat} at ${kmh}`).toBeLessThan(0.35); // (a fence at 110 km/h: 2 rad)
        expect(r.v1, cat).toBeGreaterThan(r.v0 * 0.7);
      }
  });
});
