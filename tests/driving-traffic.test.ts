import { describe, expect, it } from 'vitest';
import { roadLocator } from '../src/game/minigames/driving/locate';
import { DriveJudge, type CarState, type JudgeEvent } from '../src/game/minigames/driving/judge';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { roadClock } from '../src/model/roads/signals';
import type { WalkController } from '../src/render3d/WalkController';

/** The traffic as the driving contest needs it: the same again for every player, and lawful itself. */
describe('driving contest: the traffic', () => {
  const { site } = sampleProject();
  const q = roadQuery(site);
  const me = { pos: { x: 5, y: 250 }, y: 0, driving: false, currentVehicle: null, vehicleMover: null } as unknown as WalkController;
  const make = async () => {
    const { Traffic } = await import('../src/render3d/Traffic');
    const { DEFAULT_LOOK } = await import('../src/render3d/characterTypes');
    const t = new Traffic();
    t.setRoads(site.roads, (x, y) => q.groundAt(x, y), () => DEFAULT_LOOK, q);
    return t;
  };

  it('a restart puts everybody on the same places, away from the start', async () => {
    const t = await make();
    const near = { x: 5, y: 250 };
    const run = () => {
      roadClock.t = 40;
      t.restart(7, near);
      const first = t.life(0);
      for (let i = 0; i < first.nCars; i++) expect(Math.hypot(first.cars[i].x - near.x, first.cars[i].y - near.y)).toBeGreaterThan(10);
      for (let i = 0; i < 20 * 20; i++) {
        roadClock.t += 0.05;
        t.update(0.05, me, () => {});
      }
      const l = t.life(0.05);
      return Array.from({ length: l.nCars }, (_, i) => [l.cars[i].x, l.cars[i].y].map((v) => Math.round(v * 10) / 10));
    };
    const a = run();
    expect(a.length).toBeGreaterThan(4);
    for (let i = 0; i < 100; i++) t.update(0.05, me, () => {});
    expect(run()).toEqual(a);
  });

  it('the cars of the traffic keep the rules they are judged by: hardly a complaint in minutes of driving', async () => {
    const t = await make();
    const loc = roadLocator(q);
    const n = t.life(0).nCars;
    const events: JudgeEvent[] = [];
    const judges = Array.from({ length: n }, () => new DriveJudge(loc, null, (e) => events.push(e)));
    const car: CarState = { x: 0, y: 0, z: 0, heading: 0, speed: 0, hl: 2, hw: 0.9 };
    const last: Array<{ x: number; y: number }> = [];
    let km = 0;
    for (let i = 0; i < 20 * 120; i++) {
      roadClock.t += 0.05;
      t.update(0.05, me, () => {});
      const l = t.life(0.05);
      for (let k = 0; k < l.nCars; k++) {
        const o = l.cars[k];
        if (last[k] && Math.hypot(o.x - last[k].x, o.y - last[k].y) > 5) judges[k].jump();
        else if (last[k]) km += Math.hypot(o.x - last[k].x, o.y - last[k].y) / 1000;
        last[k] = { x: o.x, y: o.y };
        Object.assign(car, { x: o.x, y: o.y, z: o.z, heading: o.heading, speed: o.speed, hl: o.hl, hw: o.hw });
        judges[k].tick(0.05, car, roadClock.t);
      }
    }
    const faults = events.filter((e) => e.kind === 'fault');
    // (a turn over the kerb in a dead end: that is them, not the judge)
    expect(faults.map((e) => `${e.code} ${Math.round(e.x)},${Math.round(e.y)}`).length).toBeLessThan(8);
    for (const code of ['wrong-way', 'ring-way', 'no-stop', 'no-entry', 'fastest', 'wrong-side', 'red', 'over-line']) expect(faults.filter((e) => e.code === code), code).toHaveLength(0);
    expect(km).toBeGreaterThan(3);
  }, 60000);

  it('nobody is stuck for good: two cars that wait for each other sort it out', async () => {
    const t = await make();
    for (const [x, y] of [[-200, 75], [35, 75], [40, -180]]) {
      me.pos.x = x;
      me.pos.y = y;
      roadClock.t = 0;
      t.restart(1, { x, y });
      const still: number[] = [];
      let longest = 0;
      for (let i = 0; i < 20 * 150; i++) {
        roadClock.t += 0.05;
        t.update(0.05, me, () => {});
        const l = t.life(0.05);
        for (let k = 0; k < l.nCars; k++) {
          still[k] = l.cars[k].speed < 0.1 ? (still[k] ?? 0) + 0.05 : 0;
          longest = Math.max(longest, still[k]);
        }
      }
      // (a whole red light and the queue before it)
      expect(longest, `${x},${y}`).toBeLessThan(45);
    }
  }, 60000);
});
