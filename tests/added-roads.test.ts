import { beforeEach, describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import { useProgress } from '../src/game/progress';
import { randomStreets } from './helpers/editorFuzz';
import { buildRoadWorld, drawLine, raiseNodes, roadDriver, roadFaults, routesOf } from './helpers/roadDrive';
import { lineAt } from '../src/model/roads/geometry';
import { roadQuery, siteReach } from '../src/model/roads/query';
import type { RoadKind } from '../src/model/roads/types';
import { roadClock } from '../src/model/roads/signals';
import { DEFAULT_LOOK } from '../src/render3d/characterTypes';
import { Traffic } from '../src/render3d/Traffic';
import type { WalkController, WalkWorld } from '../src/render3d/WalkController';
import { driveRoom } from '../src/render3d/vehicleSpots';
import { physicsProfile } from '../src/physics/profile';
import { addProp, setRoad } from '../src/store/actions';
import { newProject, useStore } from '../src/store/store';
import { makeWay, roadObstacles, roundaboutAt } from '../src/store/streetActions';

// Roads the way a player adds them, driven with the real physics: nothing may stop a car in its lane.

const S = () => useStore.getState();
const site = () => S().project.site;
const grid = () => {
  for (let i = -8; i <= 8; i++) setRoad(i, 0, true);
};
const props = () => site().props;

describe('added roads can be driven from end to end', () => {
  beforeEach(() => newProject('empty'));

  it('side streets of a grid road, and a highway bridge over them', { timeout: 60000 }, async () => {
    grid();
    drawLine([[-35, 10], [-35, 90]], 'residential');
    drawLine([[45, 5], [45, 100]], 'avenue');
    drawLine([[-160, 60], [-60, 60], [0, 60], [100, 60], [200, 60]], 'highway');
    raiseNodes((n) => n.y > 55 && n.y < 65 && Math.abs(n.x) < 101, 6);
    expect(await roadFaults()).toEqual([]);
  });

  it('roads drawn across each other without a junction', { timeout: 60000 }, async () => {
    grid();
    drawLine([[3, -80], [3, 80]], 'highway');
    drawLine([[-80, 50], [80, 50]], 'avenue');
    drawLine([[-80, -40], [80, -40]], 'residential');
    drawLine([[-50, -80], [-50, 80]], 'ramp');
    expect(await roadFaults()).toEqual([]);
  });

  it('raised junctions, corners, roundabouts and dead ends have a road surface', { timeout: 60000 }, async () => {
    drawLine([[-120, 3], [-40, 3], [0, 3], [40, 3], [120, 3]], 'residential');
    drawLine([[0, 3], [0, 90]], 'residential');
    raiseNodes((n) => Math.abs(n.x) < 50 && Math.abs(n.y) < 10, 5);
    drawLine([[-80, -100], [0, -100], [80, -100]], 'avenue');
    drawLine([[0, -100], [0, -180]], 'avenue');
    roundaboutAt({ x: 0, y: -100 }, 4);
    raiseNodes((n) => Math.hypot(n.x, n.y + 100) < 5, 4);
    expect(await roadFaults()).toEqual([]);
  });

  it('a road that goes on with another width narrows within a few meters, straight on or in a curve', { timeout: 60000 }, async () => {
    for (const [a, b] of [['avenue', 'residential'], ['highway', 'lane'], ['residential', 'oneway'], ['ramp', 'highway']] as Array<[RoadKind, RoadKind]>) {
      for (const deg of [0, 1, 3, 5, 10, 20, 25, 'curve'] as const) {
        const end = deg === 'curve' ? { x: 200, y: 30 } : { x: 100 + 100 * Math.cos((deg * Math.PI) / 180), y: 100 * Math.sin((deg * Math.PI) / 180) };
        S().update((d) => {
          d.site.streets = {
            nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }, { id: 'c', ...end }],
            edges: [{ id: 'ab', a: 'a', b: 'b', kind: a }, { id: 'bc', a: 'b', b: 'c', kind: b, ...(deg === 'curve' ? { c1: { x: 150, y: 4 } } : {}) }],
          };
        });
        const q = roadQuery(site());
        for (const e of q.geom.edges) {
          expect([a, b, deg, Math.max(e.trimA, e.trimB) < 15]).toEqual([a, b, deg, true]);
          // asphalt (or its median) all the way along the middle of the road
          for (let s = 0.5; s < e.len - 0.5; s += 1) {
            const p = lineAt(e.line, s);
            expect([a, b, deg, s, ['asphalt', 'median'].includes(q.kindAt(p.x, p.y) ?? '')]).toEqual([a, b, deg, s, true]);
          }
        }
        if (deg === 'curve') expect(await roadFaults()).toEqual([]);
      }
    }
  });

  it('a street leaves a grid road straight and then curves, on the side it is going to', { timeout: 60000 }, async () => {
    grid();
    drawLine([[25, 10], [80, 40]], 'highway');
    drawLine([[-35, 10], [-100, 25]], 'ramp');
    // (clicked at the end of the grid road, but going back beside it)
    drawLine([[-80, 5], [-30, -40]], 'ramp');
    const net = site().streets!;
    const start = (k: number) => net.nodes.find((n) => n.id === net.edges[k].a)!;
    expect([start(0).x, start(0).y, net.edges[0].c1!.x]).toEqual([25, 10, 25]);
    expect([start(2).x, start(2).y]).toEqual([-75, 0]);
    expect(await roadFaults({ speed: 8 })).toEqual([]);
  });

  it('streets clicked at random over a grid road, some of them raised', { timeout: 90000 }, async () => {
    for (const seed of [1, 26]) {
      newProject('empty');
      randomStreets(seed);
      expect([seed, await roadFaults({ speed: 9, only: 'streets' })]).toEqual([seed, []]);
    }
  });

  it('a bridge higher than its ramps can climb is only as high as they can', () => {
    drawLine([[-60, 3], [-30, 3], [30, 3], [60, 3]], 'residential');
    raiseNodes((n) => Math.abs(n.x) < 50, 12);
    const e = roadQuery(site()).geom.edges.filter((x) => !x.cell);
    for (const x of e) for (let k = 1; k < x.body.length; k++) {
      const [p, q] = [x.body[k - 1], x.body[k]];
      expect(Math.abs(q.z - p.z)).toBeLessThan(0.4 * (q.s - p.s) + 1e-3);
    }
    expect(site().streets!.nodes.filter((n) => n.z === 12)).toHaveLength(2);
  });

  it('a road goes on beyond the edge of the site', { timeout: 60000 }, async () => {
    drawLine([[0, 3], [150, 3], [300, 3]], 'residential');
    expect(siteReach(site())).toBeGreaterThan(300);
    expect(await roadFaults()).toEqual([]);
  });

  it('driving on after an edit: the old road is gone, the new one is there', { timeout: 60000 }, async () => {
    drawLine([[-80, 3], [-40, 3], [40, 3], [80, 3]], 'residential');
    const d = await roadDriver(buildRoadWorld());
    for (const z of [6, 0, 3]) {
      raiseNodes((n) => Math.abs(n.x) < 50, z);
      const w = buildRoadWorld();
      d.setWorld(w);
      for (const r of routesOf(w.q)) {
        const res = d.drive(r.lanes, { from: r.from, to: r.to });
        expect([res.stuck, res.hits, res.offRoad]).toEqual([null, [], []]);
      }
    }
    d.dispose();
  });

  it('other vehicles manage them too', { timeout: 60000 }, async () => {
    grid();
    drawLine([[45, 5], [45, 90]], 'avenue');
    drawLine([[-60, 60], [130, 60]], 'highway');
    for (const car of ['fire-truck', 'race-formula', 'bicycle']) expect([car, await roadFaults({ car, only: new Set(site().streets!.edges.map((e) => e.id)), speed: 7 })]).toEqual([car, []]);
  });
});

describe('roads laid over things', () => {
  it('plants make way, loose things go beside the road, buildings stay – in one undo step', () => {
    newProject('empty');
    const tree = addProp('tree', { x: 0, y: 3 }, 0)!;
    const bench = addProp('street-bench', { x: 20, y: 4 }, 0)!;
    const lamp = addProp('street-lamp', { x: 30, y: 1 }, 0)!;
    const far = addProp('tree', { x: 0, y: 30 }, 0)!;
    const before = S().project;
    drawLine([[-60, 3], [60, 3]], 'residential');
    const at = (id: string) => props().find((p) => p.id === id);
    expect(at(tree)).toBeUndefined();
    expect(at(far)).toBeDefined();
    const q = roadQuery(site());
    for (const id of [bench, lamp]) expect(q.kindAt(at(id)!.x, at(id)!.y)).not.toBe('asphalt');
    expect(Math.abs(at(bench)!.y - 4)).toBeLessThan(8);
    expect(useProgress.getState().flash).toContain('פינה');
    expect(roadObstacles().stuck).toEqual([]);
    S().undo();
    expect(S().project).toBe(before);
  });

  it('what a player puts on a road afterwards stays there until asked', () => {
    newProject('empty');
    drawLine([[-60, 3], [60, 3]], 'residential');
    addProp('tree', { x: 0, y: 3 }, 0);
    expect(props()).toHaveLength(1);
    expect(roadObstacles().plants).toHaveLength(1);
    makeWay(undefined, true);
    expect(props()).toHaveLength(0);
    S().undo();
    expect(props()).toHaveLength(1);
  });

  it('a street through the houses, the park and the wild country of the sample', { timeout: 90000 }, async () => {
    newProject('sample');
    expect(roadObstacles()).toEqual({ plants: [], aside: [], stuck: [], buildings: [], low: null });
    const houses = S().project.buildings.length;
    const through = new Set(drawLine([[-60, 25], [60, 25]], 'lane'));
    expect(roadObstacles({ edges: through }).buildings.length).toBeGreaterThan(0);
    expect(S().project.buildings).toHaveLength(houses);
    S().undo();
    const wild = new Set([...drawLine([[-45, -27], [-25, -30], [-3, -31]], 'residential'), ...drawLine([[-700, 300], [-560, 380], [-420, 330]], 'residential')]);
    const left = roadObstacles({ edges: wild });
    expect(left).toEqual({ plants: [], aside: [], stuck: [], buildings: [], low: null });
    expect(await roadFaults({ only: wild })).toEqual([]);
  });
});

describe('a vehicle that is stuck', () => {
  it('says so and is taken to a free place with R', { timeout: 60000 }, async () => {
    newProject('empty');
    grid();
    // a wall right across the road, and one behind
    for (const y of [1, 3, 5, 7, 9]) for (const x of [20, 13]) addProp('stone-wall', { x, y }, Math.PI / 2);
    const d = await roadDriver(buildRoadWorld());
    const toasts: string[] = [];
    d.walk.onToast = (t) => void toasts.push(t);
    d.holder.position.set(16, 0, 6.5);
    d.holder.rotation.set(0, Math.PI / 2, 0);
    d.walk.setVehicleSpeed(1);
    d.hold(1, 0, 5);
    expect(d.holder.position.x).toBeLessThan(20);
    expect(toasts.join()).toContain('R');
    d.walk.rescueAction()?.run();
    d.hold(0, 0, 0.5);
    const from = d.holder.position.clone();
    d.hold(1, 0, 3);
    expect(d.holder.position.distanceTo(from)).toBeGreaterThan(5);
    d.dispose();
  });

  it('nothing hangs on a kerb: every road vehicle has room for one under its body, a go-kart crawls over it', { timeout: 60000 }, async () => {
    for (const def of FURNITURE.filter((f) => f.vehicle && !f.vehicle.boat && !f.vehicle.aircraft)) {
      const p = physicsProfile(def, def.size);
      if (p.planar) expect([def.id, p.cy - p.hy >= 0.15 - 1e-9]).toEqual([def.id, true]);
    }
    newProject('empty');
    grid();
    const d = await roadDriver(buildRoadWorld(), 'go-kart');
    // slowly and at an angle down from the sidewalk (y 8–10) to the grass, and back up
    for (const heading of [0.3, 1, -1.2, Math.PI - 0.5, Math.PI + 1.1]) {
      d.holder.position.set(5, 0.12, 9.4);
      d.holder.rotation.set(0, heading, 0);
      d.walk.setVehicleSpeed(0);
      for (let k = 0; k < 3; k++) {
        const from = d.holder.position.clone();
        d.hold(1, 0, 1.2);
        d.hold(-1, 0, 1.6);
        d.hold(0, 0, 0.5);
        d.hold(k % 2 ? -1 : 1, 1, 2);
        expect([heading, k, d.holder.position.distanceTo(from) > 0.5]).toEqual([heading, k, true]);
      }
    }
    d.dispose();
  });

  it('a car that leans in a tight bend and runs over the corner of the pavement is not stopped dead by the kerb', { timeout: 60000 }, async () => {
    newProject('empty');
    grid();
    for (let j = 1; j <= 5; j++) setRoad(0, j, true);
    const w = buildRoadWorld();
    for (const id of ['car-pickup', 'car-compact']) {
      const d = await roadDriver(w, id);
      let worst = 0;
      // turning right out of the side street, full lock, from several places and angles
      for (const v of [7, 10])
        for (const back of [16, 20])
          for (const slant of [0.15, 0.3, 0.5]) {
            d.holder.position.set(3, 0, back);
            d.holder.rotation.set(0, Math.PI - slant, 0);
            d.walk.unstick();
            d.walk.setVehicleSpeed(v);
            for (let t = 0; t < 2; t += 1 / 60) {
              const before = d.walk.vehicleSpeed;
              d.walk.setVirtualKey('KeyW', before < v);
              d.walk.setVirtualKey('KeyD', t > 0.2);
              d.walk.update(1 / 60);
              if (t > 0.05) worst = Math.max(worst, Math.abs(before) - Math.abs(d.walk.vehicleSpeed));
            }
          }
      expect(worst, id).toBeLessThan(0.75);
      // on its roof a car lies on the pavement, not in it
      const body = (d.physics as unknown as { recs: Map<string, { body: import('@dimforge/rapier3d-compat').RigidBody }> }).recs.get('test-car')!.body;
      d.walk.setVehicleSpeed(0);
      body.setTranslation({ x: 40, y: 3, z: 1 }, true);
      body.setRotation({ x: 0.7071, y: 0, z: 0.7071, w: 0 }, true); // (upside down, along the street)
      expect(w.world.groundAt(40, 1)).toBeCloseTo(0.12);
      d.hold(0, 0, 3);
      const q = body.rotation();
      expect(1 - 2 * (q.x * q.x + q.z * q.z), id).toBeLessThan(-0.8);
      expect(body.translation().y - FURNITURE.find((f) => f.id === id)!.size.h, id).toBeGreaterThan(0.06);
      d.dispose();
    }
  });

  it('a second R takes a vehicle away from where the first one left it', { timeout: 60000 }, async () => {
    newProject('empty');
    grid();
    const d = await roadDriver(buildRoadWorld());
    d.holder.position.set(16, 0, 6.5);
    d.holder.rotation.set(0, Math.PI / 2, 0);
    d.hold(0, 0, 0.3);
    d.walk.unstick();
    expect(d.holder.position.x).toBeCloseTo(16, 0);
    d.hold(0, 0, 0.3);
    d.walk.unstick();
    expect(Math.hypot(d.holder.position.x - 16, d.holder.position.z - 6.5)).toBeGreaterThan(2.5);
    d.dispose();
  });

  it('is not put under something lower than it is', () => {
    const wall = { a: { x: -5, y: 10 }, b: { x: 5, y: 10 }, half: 0.1, y0: 3, y1: 6 };
    const deck = { x: 0, y: 30, rotation: 0, hw: 5, hd: 2, y0: 2.4, top: 0.6 };
    const world = { walls: [wall], boxes: [], floors: [], surfaces: [deck], groundAt: () => 0 } as unknown as WalkWorld;
    const fits = (z: number, tall: number) => driveRoom(world, 0, z, 0, 2, 3, 6, 0, undefined, undefined, tall);
    expect([fits(8, 1.5), fits(8, 3.3)]).toEqual([true, false]);
    expect([fits(27, 1.5), fits(27, 2.9)]).toEqual([true, false]);
  });
});

describe('the neighbours on added roads', () => {
  it('nobody drives into an avenue that just ends, to stand there for good', () => {
    newProject('empty');
    grid();
    for (let j = 1; j <= 8; j++) setRoad(4, j, true);
    // off the end of the street, and off its side: both run out in a field
    drawLine([[85, 5], [150, 5], [200, 40]], 'avenue');
    drawLine([[-35, 0], [-35, -90]], 'oneway');
    const q = roadQuery(site());
    const t = new Traffic();
    t.setRoads(site().roads, (x, y) => q.groundAt(x, y), () => DEFAULT_LOOK, q);
    const cars = (t as unknown as { cars: Array<{ id: string; speed: number; lane: { edge?: string; next: number[] } }> }).cars;
    expect(cars.length).toBeGreaterThan(1);
    // (the player stands on a hill near the avenue: cars in sight are never taken away)
    const me = { pos: { x: 150, y: 30 }, y: 50, driving: false, currentVehicle: null } as unknown as WalkController;
    const still = new Map<string, number>();
    let longest = 0;
    const blind: string[] = [];
    for (let i = 0; i < 15 * 480; i++) {
      roadClock.t += 1 / 15;
      t.update(1 / 15, me, () => {});
      for (const c of cars) {
        const s = c.speed < 0.1 ? (still.get(c.id) ?? 0) + 1 / 15 : 0;
        still.set(c.id, s);
        longest = Math.max(longest, s);
        if (!c.lane.next.length && !blind.includes(c.id)) blind.push(c.id);
      }
    }
    expect(longest).toBeLessThan(40);
    expect(blind).toEqual([]);
  });
});
