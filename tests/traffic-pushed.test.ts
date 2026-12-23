import { beforeEach, describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { roadClock } from '../src/model/roads/signals';
import { DEFAULT_LOOK } from '../src/render3d/characterTypes';
import { Traffic } from '../src/render3d/Traffic';
import { useStore } from '../src/store/store';
import { buildRoadWorld, roadDriver } from './helpers/roadDrive';

/** a small town of straight streets with T junctions at its edges, nothing beside them */
function grid(): void {
  const p = sampleProject();
  p.site.props = [];
  p.site.areas = [];
  p.site.terrain = undefined;
  p.site.streets = undefined;
  p.buildings = p.buildings.slice(0, 1);
  p.site.roads = [];
  for (let i = 0; i <= 18; i++) for (const j of [0, 6, 12]) p.site.roads.push([i, j]);
  for (const i of [0, 6, 12, 18]) for (let j = 0; j <= 12; j++) if (j % 6) p.site.roads.push([i, j]);
  useStore.getState().loadProject(p);
}

describe('a car of the traffic that was run into', () => {
  beforeEach(grid);

  it('does not block a player who keeps the accelerator down for good', async () => {
    const w = buildRoadWorld();
    const d = await roadDriver(w);
    const { site } = useStore.getState().project;
    const q = roadQuery(site);
    const t = new Traffic();
    t.setRoads(site.roads, (x, y) => q.groundAt(x, y), () => DEFAULT_LOOK, q);
    t.setPhysics(d.physics);
    const dt = 1 / 60;
    const tick = () => {
      roadClock.t += dt;
      t.update(dt, d.walk, () => {});
      d.walk.update(dt);
    };
    const waits: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const life = t.life(0);
      d.walk.setVirtualKey('KeyW', false);
      t.restart(seed, { x: 95, y: 65 });
      for (let i = 0; i < 180; i++) tick();
      t.life(dt);
      // the car that drives best: from behind, at full speed
      let c = life.cars[0];
      for (let i = 1; i < life.nCars; i++) if (life.cars[i].speed > c.speed) c = life.cars[i];
      const f = { x: Math.sin(c.heading), y: Math.cos(c.heading) };
      d.holder.position.set(c.x - f.x * 8, 0.04, c.y - f.y * 8);
      d.holder.rotation.set(0, c.heading, 0);
      d.walk.unstick();
      d.walk.setVehicleSpeed(14);
      d.walk.setVirtualKey('KeyW', true);
      let still = 0;
      let longest = 0;
      for (let i = 0; i < 60 * 60; i++) {
        tick();
        still = Math.abs(d.walk.vehicleSpeed) < 0.3 ? still + dt : 0;
        longest = Math.max(longest, still);
      }
      waits.push(Math.round(longest));
    }
    d.dispose();
    expect(Math.max(...waits)).toBeLessThan(20);
  }, 120000);
});
