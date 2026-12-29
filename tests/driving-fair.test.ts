import { beforeAll, describe, expect, it } from 'vitest';
import { DriveJudge, type CarState, type JudgeEvent } from '../src/game/minigames/driving/judge';
import { newPlace, roadLocator, type RoadLocator } from '../src/game/minigames/driving/locate';
import { planRoute, type RoutePlan } from '../src/game/minigames/driving/route';
import { DriveTally, type DriveScore } from '../src/game/minigames/driving/score';
import { unseenSigns } from '../src/game/minigames/driving/sight';
import { sampleProject } from '../src/model/neighborhood';
import { roadFurniture } from '../src/model/roads/furniture';
import { laneAt } from '../src/model/roads/geometry';
import { roadQuery } from '../src/model/roads/query';
import { roadClock } from '../src/model/roads/signals';
import { newStreetLife, type StreetLife } from '../src/model/roads/users';
import type { FurnitureItem, Project } from '../src/model/types';
import type { WalkController } from '../src/render3d/WalkController';
import { drive, type Drive, type Habits } from './helpers/simDriver';
import { town } from './helpers/town';

/**
 * Is the grade fair? A careful driver gets a high one, also among the traffic and on streets a player has drawn;
 * a careless one gets a low one; and nobody pays for what he could not see or not avoid.
 */

type Setting = Pick<Project, 'site' | 'buildings'>;
const place = newPlace();
const sample = sampleProject();
const drawn = (n: number): Setting => ({ buildings: [], site: { ...sample.site, terrain: undefined, props: [], areas: [], roads: [], streets: town(n) } });

function grade(d: Drive, plan: RoutePlan): DriveScore {
  const t = new DriveTally();
  for (const e of d.events) t.add(e);
  return t.result(d.time, plan.par, 0, d.judge.held);
}

describe('a fair grade', () => {
  let Traffic: typeof import('../src/render3d/Traffic').Traffic;
  let look: import('../src/render3d/characterTypes').CharacterLook;
  beforeAll(async () => {
    Traffic = (await import('../src/render3d/Traffic')).Traffic;
    look = (await import('../src/render3d/characterTypes')).DEFAULT_LOOK;
  });

  /** a drive among the traffic of the game, whose drivers see this car as they see the player's */
  const among = (p: Setting, loc: RoadLocator, plan: RoutePlan, seed: number, h: Habits = {}): Drive => {
    const t = new Traffic();
    t.setRoads(p.site.roads, (x, y) => loc.q.groundAt(x, y), () => look, loc.q);
    const mover = { x: 0, y: 0, heading: 0, speed: 0, hw: 0.92, hd: 2.15 };
    const me = { pos: { x: 0, y: 0 }, y: 0, driving: true, busy: true, velocity: { x: 0, y: 0 }, collide: () => {}, currentVehicle: {}, vehicleMover: mover };
    roadClock.t = plan.phase;
    t.restart(seed, { x: plan.pts[0], y: plan.pts[1] });
    return drive(loc, plan, plan.phase, {
      ...h,
      life: t.life(0),
      unseen: unseenSigns(loc, p),
      maxT: 900,
      among: (car, dt) => {
        me.pos.x = mover.x = car.x;
        me.pos.y = mover.y = car.y;
        me.y = car.z;
        mover.heading = car.heading;
        mover.speed = car.speed;
        roadClock.t += dt;
        t.update(dt, me as unknown as WalkController, () => {});
        t.life(dt);
      },
    });
  };

  it('careful drivers among the traffic arrive, with a high grade', () => {
    let met = 0;
    for (const [p, seeds] of [[sample, [3, 10]], [drawn(5), [5]]] as Array<[Setting, number[]]>) {
      const loc = roadLocator(roadQuery(p.site));
      for (const seed of seeds)
        for (const keys of [undefined, 'car-compact']) {
          const plan = planRoute(loc, 'medium', seed)!;
          const d = among(p, loc, plan, seed, { keys });
          const why = `${p === sample ? 'sample' : 'town'} ${seed} ${keys}: ${JSON.stringify(d.events.filter((e) => e.kind === 'fault'))}`;
          expect(d.done, why).toBe(true);
          expect(grade(d, plan).score, why).toBeGreaterThanOrEqual(90);
          met += d.judge.held;
        }
    }
    // (they did have to wait for lights and for others)
    expect(met).toBeGreaterThan(30);
  }, 90000);

  it('the traffic stops behind the tail of a long vehicle, and vans keep out of the alleys', () => {
    const p = drawn(9);
    const loc = roadLocator(roadQuery(p.site));
    const t = new Traffic();
    t.setRoads(p.site.roads, (x, y) => loc.q.groundAt(x, y), () => look, loc.q);
    const lane = loc.q.geom.lanes.find((l) => l.kind === 'road' && l.len > 50 && l.next.length > 0 && loc.q.geom.edgeById.get(l.edge!)?.spec.right === 3)!;
    const at = laneAt(lane, lane.len - 8, { x: 0, y: 0, z: 0, hx: 0, hy: 1 });
    // (a bus: the driver sits 4 m before the middle)
    const mover = { x: at.x, y: at.y, heading: Math.atan2(at.hx, at.hy), speed: 0, hw: 1.25, hd: 5.5 };
    const me = { pos: { x: at.x + at.hx * 4, y: at.y + at.hy * 4 }, y: at.z, driving: true, busy: true, velocity: { x: 0, y: 0 }, collide: () => {}, currentVehicle: {}, vehicleMover: mover };
    const life = t.life(0);
    const alley = loc.q.geom.edges.filter((e) => e.spec.right < 2.6);
    let nearest = Infinity;
    let vans = 0;
    for (const seed of [1, 2, 3]) {
      t.restart(seed, me.pos);
      for (let i = 0; i < 20 * 150; i++) {
        roadClock.t += 0.05;
        t.update(0.05, me as unknown as WalkController, () => {});
        t.life(0.05);
        for (let k = 0; k < life.nCars; k++) {
          const c = life.cars[k];
          const along = (c.x - at.x) * at.hx + (c.y - at.y) * at.hy;
          const side = Math.abs(-(c.x - at.x) * at.hy + (c.y - at.y) * at.hx);
          if (along < 0 && side < 1.4) nearest = Math.min(nearest, -along - mover.hd - c.hl);
          if (i % 40 === 0 && c.hw > 1.1 && alley.some((e) => loc.at(c.x, c.y, c.z, Math.sin(c.heading), Math.cos(c.heading), place).edge === e)) vans++;
        }
      }
    }
    // (somebody did come up behind it, and nobody touched it)
    expect(nearest).toBeLessThan(4);
    expect(nearest).toBeGreaterThan(0.4);
    expect(vans).toBe(0);
  }, 60000);

  it('careless drivers get a low grade, and every bad habit costs something', () => {
    const nets = [roadLocator(roadQuery(sample.site)), roadLocator(roadQuery(drawn(2).site)), roadLocator(roadQuery(drawn(9).site))];
    const run = (h: Habits) => {
      const all: number[] = [];
      for (const loc of nets)
        for (const seed of [1, 2, 3]) {
          const plan = planRoute(loc, 'medium', seed)!;
          all.push(grade(drive(loc, plan, plan.phase, h), plan).score);
        }
      return all.sort((a, b) => a - b);
    };
    const median = (h: Habits) => run(h)[4];
    const mean = (h: Habits) => run(h).reduce((a, b) => a + b, 0) / 9;
    const good = median({});
    expect(good).toBeGreaterThanOrEqual(97);
    // (a little over the limit, a little beside the middle of the lane: nobody drives like a ruler)
    expect(median({ speed: (l) => (l + 4) / 3.6, drift: (s) => 0.4 * Math.sin(s / 9) })).toBeGreaterThanOrEqual(97);
    expect(mean({ signals: 'never' })).toBeLessThan(98);
    expect(mean({ rollAt: 1.2 })).toBeLessThan(99);
    expect(mean({ ignoreStops: true })).toBeLessThan(94);
    expect(median({ speed: (l) => (l * 1.5) / 3.6 })).toBeLessThan(85);
    expect(median({ drift: (s) => -1.7 * Math.sin(s / 9) })).toBeLessThan(55);
    expect(median({ speed: (l) => (l * 1.4) / 3.6, ignoreStops: true, ignoreLights: true, signals: 'never' })).toBeLessThan(55);
  }, 60000);

  it('good driving makes up for a slip, not for a habit', () => {
    const t = new DriveTally();
    const old = new DriveTally(false);
    const add = (e: Partial<JudgeEvent>) => [t, old].forEach((x) => x.add({ t: 0, x: 0, y: 0, ...e } as JudgeEvent));
    for (let i = 0; i < 6; i++) add({ kind: 'praise', code: 'clean', points: 2 });
    add({ kind: 'fault', code: 'rolling', topic: 'signs', points: 3 });
    add({ kind: 'fault', code: 'rolling', topic: 'signs', points: 3 });
    expect(t.score).toBe(100);
    add({ kind: 'fault', code: 'rolling', topic: 'signs', points: 3 });
    expect(t.score).toBe(97);
    expect(old.score).toBe(100);
  });
});

describe('nobody pays for what he could not see', () => {
  const item = (catalogId: string, x: number, y: number): FurnitureItem => ({ id: 'x', catalogId, x, y, rotation: 0, elevation: 0 });

  it('every sign and light of the sample is there and can be seen', () => {
    expect([...unseenSigns(roadLocator(roadQuery(sample.site)), sample)]).toEqual([]);
  });

  it('whatever the player draws, a rule without a sign is no rule', () => {
    let posts = 0;
    let gone = 0;
    for (let n = 1; n <= 12; n++) {
      const p = drawn(n);
      const loc = roadLocator(roadQuery(p.site));
      const unseen = unseenSigns(loc, p);
      const f = roadFurniture(loc.q);
      const known = new Set([...f.signs.map((s) => s.approach), ...f.signals.map((s) => s.approach)]);
      for (const a of loc.approaches.values()) {
        if (a.kind === 'free') continue;
        posts++;
        if (unseen.has(a.id)) gone++;
        else expect(known.has(a.id), a.id).toBe(true);
      }
    }
    expect(posts).toBeGreaterThan(200);
    // (the streets' own trees keep out of the way of the signs)
    expect(gone / posts).toBeLessThan(0.03);
  });

  it('a tree before the stop sign: who drives past it is not blamed, whoever sees it is', () => {
    const p = drawn(2);
    const loc = roadLocator(roadQuery(p.site));
    const seen = (plan: RoutePlan, unseen?: ReadonlySet<string>) => drive(loc, plan, plan.phase, { ignoreStops: true, unseen }).faults.filter((c) => c === 'no-stop' || c === 'rolling').length;
    let plan: RoutePlan | null = null;
    for (let seed = 1; seed < 20 && !(plan && seen(plan)); seed++) plan = planRoute(loc, 'medium', seed);
    expect(seen(plan!, unseenSigns(loc, p))).toBeGreaterThan(0);
    const trees: FurnitureItem[] = [];
    for (const s of roadFurniture(loc.q).signs) if (s.kind === 'stop') for (const back of [3, 6]) trees.push(item('tree-ficus', s.x + s.fx * back - s.fy * back * 0.13, s.y + s.fy * back + s.fx * back * 0.13));
    const green = { ...p, site: { ...p.site, props: trees } };
    const hidden = unseenSigns(loc, green);
    expect(hidden.size).toBe(trees.length / 2);
    expect(hidden.size).toBeGreaterThan(0);
    expect(seen(plan!, hidden)).toBe(0);
  });
});

describe('nobody pays for what the others do', () => {
  const street = (kind: 'residential' | 'avenue' | 'lane') => roadLocator(roadQuery({ roads: [], streets: { nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 700, y: 0 }], edges: [{ id: 's', a: 'a', b: 'b', kind }] } } as never));
  const other = (life: StreetLife, x: number, y: number, heading: number, speed: number, blocking = false) => {
    life.cars[life.nCars++] = { x, y, z: 0.05, heading, speed, hl: 2.2, hw: 1, blocking };
  };
  /** straight on along y, sideways as told, at this speed */
  const go = (loc: RoadLocator, life: StreetLife, y: (x: number) => number, v: (x: number, t: number) => number, seconds: number, each?: (judge: DriveJudge, car: CarState, t: number) => void) => {
    const events: JudgeEvent[] = [];
    const judge = new DriveJudge(loc, life, (e) => events.push(e));
    const car: CarState = { x: 60, y: y(60), z: 0.05, heading: Math.PI / 2, speed: 0, hl: 2.15, hw: 0.92, signal: 0 };
    judge.jump();
    for (let t = 0; t < seconds; t += 0.05) {
      car.speed = v(car.x, t);
      const x = car.x + car.speed * 0.05;
      const next = y(x);
      if (car.speed > 0) car.heading = Math.atan2(x - car.x, next - car.y);
      car.x = x;
      car.y = next;
      each?.(judge, car, t);
      judge.tick(0.05, car, 0);
    }
    return { faults: events.filter((e) => e.kind === 'fault' && e.points > 0).map((e) => e.code), events, judge };
  };

  it('a car that has broken down in the lane: waiting behind it, then driving round it', () => {
    for (const kind of ['residential', 'avenue'] as const) {
      const loc = street(kind);
      const mine = kind === 'avenue' ? 6.375 : 1.5;
      const life = newStreetLife();
      other(life, 200, mine, Math.PI / 2, 0, true);
      // (out to the left and back behind it, over the centre line or into the other lane)
      const bump = (x: number) => mine - 3.2 * Math.min(1, Math.max(0, (x - 172) / 16)) * Math.min(1, Math.max(0, (228 - x) / 16));
      const r = go(loc, life, bump, (x, t) => (x > 168 && t < 45 ? 0 : 7), 70);
      expect(r.faults, kind).toEqual([]);
      expect(r.judge.held).toBeGreaterThan(20);
    }
  });

  it('standing with somebody right in front is no dawdling, whoever has to begin', () => {
    const loc = street('lane');
    const life = newStreetLife();
    other(life, 206, -1.05, -Math.PI / 2, 0);
    expect(go(loc, life, () => 1.05, (x) => (x > 200 ? 0 : 4), 90).faults).toEqual([]);
  });

  it('an alley too narrow for two: keeping to the right over the kerb, and mirrors that touch', () => {
    const loc = street('lane');
    const life = newStreetLife();
    other(life, 230, -1.05, -Math.PI / 2, 4);
    let hit = false;
    const r = go(loc, life, (x) => 1.05 + 0.55 * Math.min(1, Math.max(0, (x - 120) / 15)) * Math.min(1, Math.max(0, (158 - x) / 8)), () => 4, 40, (judge, car) => {
      life.cars[0].x -= 0.2;
      if (hit || Math.abs(life.cars[0].x - car.x) > 4) return;
      hit = true;
      judge.hit(car, { dv: 1.4, other: 'traffic', forward: 2.1, side: 0.9, heading: -Math.PI / 2 });
    });
    expect(hit).toBe(true);
    expect(r.faults).toEqual([]);
  });

  it('oncoming: whoever keeps to his half is not blamed, whoever is over the line is; a kerb is no crash', () => {
    const loc = street('residential');
    const run = (y: number, h: Partial<Parameters<DriveJudge['hit']>[1]>) => {
      let done = false;
      return go(loc, newStreetLife(), () => y, () => 7, 12, (judge, car, t) => {
        if (done || t < 8) return;
        done = true;
        judge.hit(car, { dv: 4, other: 'traffic', forward: 2.1, side: 0.8, heading: -Math.PI / 2, speed: 8, ...h });
      }).faults;
    };
    expect(run(1.5, {})).toEqual([]);
    expect(run(0.5, {})).toEqual(['crash']);
    // somebody who catches up and cuts in too early
    expect(run(1.5, { heading: Math.PI / 2, speed: 14 })).toEqual([]);
    expect(run(1.5, { heading: Math.PI / 2, speed: 2, side: 0 })).toEqual(['crash']);
    expect(run(1.5, { other: 'thing', heading: undefined, low: true })).toEqual([]);
    expect(run(1.5, { other: 'thing', heading: undefined })).toEqual(['crash']);
  });

  it('one mishap is one mistake: over the kerb, into the post and back costs what the worst of it costs', () => {
    const loc = street('residential');
    const events: JudgeEvent[] = [];
    const r = go(loc, newStreetLife(), (x) => 1.5 + 4.5 * Math.min(1, Math.max(0, (x - 120) / 8)) * Math.min(1, Math.max(0, (146 - x) / 8)), () => 7, 20, (judge, car) => {
      if (car.x > 131 && car.x < 131.4) judge.hit(car, { dv: 2, other: 'thing', forward: 2.1, side: -0.8 });
    });
    events.push(...r.events);
    const lost = events.reduce((a, e) => a + (e.kind === 'fault' ? e.points : 0), 0);
    expect(r.faults.length).toBeGreaterThan(0);
    expect(lost).toBeLessThanOrEqual(6);
  });

  it('stuck beside the road is no dawdling', () => {
    const r = go(street('residential'), newStreetLife(), (x) => 1.5 + 6 * Math.min(1, Math.max(0, (x - 120) / 10)), (x) => (x > 140 ? 0 : 7), 90);
    expect(r.faults).toEqual(['off-road']);
  });

  it('streets drawn over each other: following one lane is neither leaving a roundabout nor changing lanes', () => {
    const across = roadLocator(
      roadQuery({
        roads: [],
        streets: {
          nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 500, y: 0 }, { id: 'r', x: 200, y: 4, roundabout: 13 }, { id: 'n', x: 200, y: -120 }, { id: 's', x: 200, y: 120 }, { id: 'e', x: 290, y: 90 }],
          edges: [{ id: 'x', a: 'a', b: 'b', kind: 'residential' }, { id: 'n', a: 'r', b: 'n', kind: 'residential' }, { id: 's', a: 'r', b: 's', kind: 'residential' }, { id: 'e', a: 'r', b: 'e', kind: 'residential' }],
        },
      } as never),
    );
    expect(across.q.geom.junctions.some((j) => j.ring)).toBe(true);
    expect(go(across, newStreetLife(), () => 1.5, () => 7, 50).faults.filter((c) => c === 'ring-signal' || c === 'no-signal')).toEqual([]);
    // an avenue that narrows into a grid street: its lanes swing over by themselves
    const narrow = roadLocator(roadQuery({ roads: Array.from({ length: 12 }, (_, i) => [i, 0]), streets: { nodes: [{ id: 'c', x: 120, y: 5 }, { id: 'd', x: 520, y: 5 }], edges: [{ id: 'av', a: 'd', b: 'c', kind: 'avenue' }] } } as never));
    expect(narrow.q.geom.edges.some((e) => e.mouthA + e.mouthB > 5)).toBe(true);
    for (let seed = 1; seed < 8; seed++) {
      const plan = planRoute(narrow, 'short', seed);
      if (plan) expect(drive(narrow, plan, plan.phase).faults.filter((c) => c === 'lane-signal'), `${seed}`).toEqual([]);
    }
  });

  it('two lanes into a roundabout: who is touched by the car beside is not blamed; who drives into it is', () => {
    const loc = street('residential');
    const run = (h: Parameters<DriveJudge['hit']>[1]) => {
      let done = false;
      return go(loc, newStreetLife(), () => 1.5, () => 6, 12, (judge, car, t) => {
        if (done || t < 8) return;
        done = true;
        judge.hit(car, h);
      }).faults;
    };
    expect(run({ dv: 2, other: 'traffic', forward: -0.5, side: -0.9, heading: Math.PI / 2 + 0.3 })).toEqual([]);
    expect(run({ dv: 2, other: 'traffic', forward: 2.1, side: 0, heading: Math.PI / 2 })).toEqual(['bump']);
    expect(run({ dv: 5, other: 'traffic', forward: 2.1, side: 0, heading: Math.PI / 2, waits: true })).toEqual(['crash']);
  });
});
