import { describe, expect, it } from 'vitest';
import { laneAt } from '../src/model/roads/geometry';
import { roadQuery } from '../src/model/roads/query';
import { sampleProject } from '../src/model/neighborhood';
import { openRoad, openWater } from '../src/render3d/testGround';

const { site } = sampleProject();
const rq = roadQuery(site);

describe('where a vehicle from the workshop is tried', () => {
  it('a car starts on a street with a long straight ahead', () => {
    const lane = (x: number, y: number) => {
      const n = rq.nearestLane(x, y, 0, 6, (l) => l.kind !== 'link');
      if (!n) return null;
      const p = laneAt(n.lane, n.s);
      return { x: p.x, y: p.y, heading: Math.atan2(p.hx, p.hy) };
    };
    const t = performance.now();
    const s = openRoad(lane, (x, y) => rq.onAsphalt(x, y), { x: -41, y: 1 })!;
    expect(s).toBeTruthy();
    expect(performance.now() - t).toBeLessThan(400);
    for (let r = 0; r <= 80; r += 4) expect(rq.onAsphalt(s.at.x + Math.sin(s.heading) * r, s.at.y + Math.cos(s.heading) * r)).toBe(true);
    expect(openRoad(() => null, () => false, { x: 0, y: 0 })).toBeNull();
  });

  it('a boat starts on a lake with open water ahead', () => {
    const field = rq.terrain!;
    const depth = (x: number, y: number) => field.waterAt(x, y)?.depth ?? 0;
    const s = openWater(depth, field.lakes, { x: 0, y: 0 }, 1)!;
    expect(s).toBeTruthy();
    for (let r = 0; r <= 60; r += 5) expect(depth(s.at.x + Math.sin(s.heading) * r, s.at.y + Math.cos(s.heading) * r)).toBeGreaterThan(0.9);
    expect(openWater(depth, [], { x: 0, y: 0 }, 1)).toBeNull();
  });
});
