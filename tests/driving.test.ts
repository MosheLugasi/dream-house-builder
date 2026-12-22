import { describe, expect, it } from 'vitest';
import { newPlace, roadLocator } from '../src/game/minigames/driving/locate';
import { DriveJudge, type CarState, type JudgeEvent } from '../src/game/minigames/driving/judge';
import { lineAt, networkFingerprint, planRoute, project, wayBack, type RoutePlan, type RouteSize } from '../src/game/minigames/driving/route';
import { compareDrives, DriveTally, licenceFor, ranks } from '../src/game/minigames/driving/score';
import { sampleProject } from '../src/model/neighborhood';
import { laneAt } from '../src/model/roads/geometry';
import { roadQuery } from '../src/model/roads/query';
import { roadFurniture } from '../src/model/roads/furniture';
import { approaches, SPEED_LIMIT } from '../src/model/roads/rules';
import { signalState } from '../src/model/roads/signals';
import { ROAD_SPECS } from '../src/model/roads/types';
import { newStreetLife, type RoadUser } from '../src/model/roads/users';
import { drive } from './helpers/simDriver';

const site = sampleProject().site;
const q = roadQuery(site);
const loc = roadLocator(q);
const plan = (size: RouteSize, seed: number): RoutePlan => planRoute(loc, size, seed)!;
/** a grid of streets without any network: rows and columns of 10 m cells */
const grid = (() => {
  const roads: [number, number][] = [];
  for (let i = 0; i <= 18; i++) for (const j of [0, 6, 12]) roads.push([i, j]);
  for (const i of [0, 6, 12, 18]) for (let j = 0; j <= 12; j++) if (j % 6) roads.push([i, j]);
  return roadQuery({ roads });
})();
const faultsOf = (events: JudgeEvent[]) => events.filter((e) => e.kind === 'fault').map((e) => e.code);
const user = (o: Partial<RoadUser>): RoadUser => ({ x: 0, y: 0, z: 0, heading: 0, speed: 0, hl: 2.2, hw: 0.95, blocking: false, ...o });

describe('driving: the rules of the road', () => {
  it('limits lie just above the speed of the traffic', () => {
    for (const k of Object.keys(SPEED_LIMIT) as Array<keyof typeof SPEED_LIMIT>) {
      const v = ROAD_SPECS[k].speed * 3.6;
      expect(v, k).toBeLessThanOrEqual(SPEED_LIMIT[k] + 1);
      expect(v, k).toBeGreaterThan(SPEED_LIMIT[k] * 0.8);
    }
  });

  it('what is asked of a driver is what the lane graph asks of the traffic, and a sign or light says it', () => {
    const f = roadFurniture(q);
    const p = newPlace();
    let checked = 0;
    for (const l of q.geom.lanes) {
      if (l.kind !== 'link') continue;
      for (const id of l.prev) {
        const from = q.geom.lanes[id];
        if (from.kind !== 'road' || from.len < 3) continue;
        const at = laneAt(from, from.len - 0.4);
        loc.at(at.x, at.y, at.z + 0.05, at.hx, at.hy, p);
        const a = p.edge && loc.approach(p.edge, p.dir);
        const want = l.control?.kind === 'ring' ? 'yield' : l.control?.kind === 'yield' ? 'free' : (l.control?.kind ?? 'free');
        expect(a?.kind ?? 'free', `${from.edge} → ${l.node}`).toBe(want);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
    // one stop sign / one light per approach that has to stop
    const all = [...approaches(q.geom).values()];
    expect(f.signs.filter((s) => s.kind === 'stop').length).toBe(all.filter((a) => a.kind === 'stop').length);
    for (const a of all) {
      if (a.kind !== 'stop' && a.kind !== 'signal') continue;
      const list = a.kind === 'stop' ? f.signs.filter((s) => s.kind === 'stop') : f.signals;
      const near = list.some((s) => Math.hypot(s.x - a.junction.x, s.y - a.junction.y) < a.end.trim + 14);
      expect(near, a.id).toBe(true);
    }
  });

  it('the limit of every street is posted where it begins to apply', () => {
    const f = roadFurniture(q);
    const kinds = new Set(f.signs.map((s) => s.kind));
    for (const k of ['speed-20', 'speed-30', 'speed-50', 'speed-90'] as const) expect(kinds.has(k), k).toBe(true);
    // a speed sign says what the judge says on the street beside it
    const p = newPlace();
    for (const s of f.signs) {
      if (!s.kind.startsWith('speed-')) continue;
      // (it faces the driver: he drives against its normal, to the left of it)
      const hx = -s.fx;
      const hy = -s.fy;
      let limit = 0;
      for (let d = 2; d < 5 && !limit; d += 0.5) {
        loc.at(s.x + hy * d, s.y - hx * d, s.z, hx, hy, p);
        if (p.edge && p.surface === 'asphalt') limit = p.limit;
      }
      expect(limit, `${s.kind} at ${s.x.toFixed(0)},${s.y.toFixed(0)}`).toBe(Number(s.kind.slice(6)));
    }
  });
});

describe('driving: routes', () => {
  it('the same seed gives the same route; the length is as asked', () => {
    for (const size of ['short', 'medium', 'long'] as RouteSize[]) {
      const a = plan(size, 7);
      expect(plan(size, 7).id).toBe(a.id);
      expect(a.pts).toEqual(plan(size, 7).pts);
      const want = { short: 520, medium: 1150, long: 2300 }[size];
      expect(Math.abs(a.len - want)).toBeLessThan(want * 0.15);
      expect(a.steps.length).toBeGreaterThan(2);
      expect(a.steps[a.steps.length - 1].icon).toBe('finish');
    }
    expect(plan('medium', 7).id).not.toBe(plan('medium', 8).id);
  });

  it('is a continuous line on the right side of asphalt', () => {
    const p = newPlace();
    for (let seed = 1; seed <= 12; seed++) {
      const r = plan('long', seed);
      const a = lineAt(r, 0);
      const b = { ...a };
      let bad = 0;
      for (let s = 1; s < r.len; s++) {
        lineAt(r, s, b);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(1.2);
        loc.at(b.x, b.y, b.z + 0.05, Math.sin(b.heading), Math.cos(b.heading), p);
        if (p.surface !== 'asphalt' || p.against) bad++;
        Object.assign(a, b);
      }
      expect(bad).toBeLessThan(4);
    }
  });

  it('works on grid streets alone, and says no where there is no way round', () => {
    const g = roadLocator(grid);
    const r = planRoute(g, 'short', 3)!;
    expect(r.len).toBeGreaterThan(400);
    expect(planRoute(roadLocator(roadQuery({ roads: [[0, 0], [1, 0], [2, 0], [3, 0]] })), 'short', 1)).toBeNull();
    expect(planRoute(roadLocator(roadQuery({ roads: [] })), 'short', 1)).toBeNull();
  });

  it('finds the way back after a wrong turn', () => {
    const r = plan('medium', 4);
    // stand beyond a junction, on a street the route does not take
    let found = 0;
    for (const l of q.geom.lanes) {
      if (l.kind !== 'road' || l.len < 30 || r.legs.some((x) => x.lane === l.id)) continue;
      const at = laneAt(l, l.len / 2);
      if (Math.hypot(at.x - r.pts[0], at.y - r.pts[1]) > 250) continue;
      const w = wayBack(loc, r, { x: at.x, y: at.y, z: at.z, heading: Math.atan2(at.hx, at.hy) }, 60);
      if (!w) continue;
      found++;
      expect(Math.hypot(w.pts[0] - at.x, w.pts[1] - at.y)).toBeLessThan(1);
      const end = lineAt(w, w.len);
      const goal = lineAt(r, r.len);
      expect(Math.hypot(end.x - goal.x, end.y - goal.y)).toBeLessThan(1);
      if (found > 25) break;
    }
    expect(found).toBeGreaterThan(10);
  });

  it('the fingerprint changes with the streets', () => {
    const other = { ...site, roads: site.roads.slice(1) };
    expect(networkFingerprint(roadQuery(other))).not.toBe(networkFingerprint(q));
    expect(networkFingerprint(roadQuery(sampleProject().site))).toBe(networkFingerprint(q));
  });
});

describe('driving: a good driver is never accused', () => {
  it('on many routes through the sample city', () => {
    for (const size of ['short', 'medium', 'long'] as RouteSize[]) {
      for (let seed = 1; seed <= 25; seed++) {
        const r = plan(size, seed);
        const d = drive(loc, r, r.phase, { dt: seed % 3 ? 1 / 30 : 0.05 });
        expect(d.done, `${size} ${seed}`).toBe(true);
        expect(d.faults, `${size} ${seed}`).toEqual([]);
        const tally = new DriveTally();
        d.events.forEach((e) => tally.add(e));
        expect(tally.result(d.time, r.par).score).toBe(100);
      }
    }
  }, 120000);

  it('nor one who is not so tidy: weaving a little, at the edge of the limit', () => {
    for (let seed = 30; seed <= 50; seed++) {
      const r = plan('medium', seed);
      const d = drive(loc, r, r.phase, { drift: (s) => 0.32 * Math.sin(s / 9) + 0.12 });
      expect(d.done).toBe(true);
      expect(d.faults, `${seed}`).toEqual([]);
    }
  }, 60000);

  it('on a grid neighbourhood', () => {
    const g = roadLocator(grid);
    for (let seed = 1; seed <= 12; seed++) {
      const r = planRoute(g, 'medium', seed)!;
      const d = drive(g, r, r.phase);
      expect(d.done).toBe(true);
      expect(d.faults, `${seed}`).toEqual([]);
      expect(d.events.some((e) => e.kind === 'praise' && e.code === 'stop')).toBe(true);
    }
  }, 60000);
});

/** a straight two-way grid street and one car on it, driven by hand */
function onStreet(o: { life?: ReturnType<typeof newStreetLife>; x?: number; side?: number; roads?: [number, number][] } = {}) {
  const roads = o.roads ?? Array.from({ length: 40 }, (_, i): [number, number] => [i, 0]);
  const l = roadLocator(roadQuery({ roads }));
  const events: JudgeEvent[] = [];
  const judge = new DriveJudge(l, o.life ?? null, (e) => events.push(e));
  // eastwards: the right-hand lane is the one with the larger y
  const car: CarState = { x: o.x ?? 20, y: 5 + (o.side ?? 1.5), z: 0.03, heading: Math.PI / 2, speed: 0, hl: 2.15, hw: 0.92 };
  const run = (seconds: number, step: (dt: number, t: number) => void = () => {}) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      step(1 / 30, t);
      car.x += Math.sin(car.heading) * car.speed * (1 / 30);
      car.y += Math.cos(car.heading) * car.speed * (1 / 30);
      judge.tick(1 / 30, car, 0);
    }
  };
  return { events, judge, car, run, faults: () => faultsOf(events) };
}

describe('driving: every mistake counts, once', () => {
  it('speeding: once per burst, worse when it gets worse', () => {
    const a = onStreet();
    a.car.speed = 30 / 3.6;
    a.run(5);
    a.car.speed = 34 / 3.6; // (a little over: no mistake)
    a.run(5);
    expect(a.faults()).toEqual([]);
    a.car.speed = 40 / 3.6;
    a.run(6);
    expect(a.faults()).toEqual(['fast']);
    a.car.speed = 50 / 3.6;
    a.run(3);
    expect(a.faults()).toEqual(['fast', 'faster']);
    const points = a.events.reduce((s, e) => s + e.points, 0);
    expect(points).toBe(6);
  });

  it('the wrong side of the street, and back', () => {
    const a = onStreet({ side: -1.5 });
    a.car.speed = 8;
    a.run(6);
    expect(a.faults()).toEqual(['wrong-side']);
    a.car.y = 6.5;
    a.run(6);
    expect(a.faults()).toEqual(['wrong-side']);
  });

  it('round something that blocks the lane is allowed', () => {
    const life = newStreetLife();
    life.cars.push(user({ x: 75, y: 6.5, heading: Math.PI / 2, blocking: true }));
    life.nCars = 1;
    const a = onStreet({ life });
    a.car.speed = 7;
    a.run(12, () => (a.car.y = a.car.x > 60 && a.car.x < 84 ? 3.4 : 6.5));
    expect(a.faults()).toEqual([]);
  });

  it('the pavement, with all wheels or with two', () => {
    const a = onStreet({ side: 4 });
    a.car.speed = 7;
    a.run(4);
    expect(a.faults()).toEqual(['off-road']);
    const b = onStreet({ side: 2.75 });
    b.car.speed = 7;
    b.run(5);
    expect(b.faults()).toEqual(['wheels']);
  });

  it('dawdling on an empty street, and standing for nothing', () => {
    const a = onStreet();
    a.car.speed = 3;
    a.run(24);
    expect(a.faults()).toEqual(['slow']);
    const b = onStreet({ x: 100 });
    b.run(26);
    expect(b.faults()).toEqual(['slow']);
  });

  it('hard braking and a swerve – but not for a car that stops in front', () => {
    const highway = () => {
      const a = onStreet();
      a.judge.limit = 0;
      return a;
    };
    const a = highway();
    a.car.speed = 13;
    a.run(1);
    a.run(2, (dt) => (a.car.speed = Math.max(0, a.car.speed - 9 * dt)));
    expect(a.faults().filter((c) => c === 'brake')).toEqual(['brake']);
    const life = newStreetLife();
    life.cars.push(user({ x: 45, y: 6.5, heading: Math.PI / 2 }));
    life.nCars = 1;
    const b = onStreet({ life });
    b.car.speed = 13;
    b.run(1);
    b.run(2, (dt) => (b.car.speed = Math.max(0, b.car.speed - 9 * dt)));
    expect(b.faults()).not.toContain('brake');
  });

  it('tailgating', () => {
    const life = newStreetLife();
    const lead = user({ x: 31, y: 6.5, heading: Math.PI / 2, speed: 9 });
    life.cars.push(lead);
    life.nCars = 1;
    const a = onStreet({ life });
    a.car.speed = 9;
    a.run(8, (dt) => (lead.x += 9 * dt));
    // (31 − 20 − two half cars = 6.6 m at 9 m/s: enough for the first … no: 0.73 s)
    expect(a.faults().filter((c) => c === 'gap')).toEqual([]);
    lead.x = a.car.x + 4.4 + 3;
    a.run(6, (dt) => (lead.x += 9 * dt));
    expect(a.faults().filter((c) => c === 'gap')).toEqual(['gap']);
  });

  it('someone on the crossing', () => {
    const life = newStreetLife();
    life.walkers.push({ x: 60, y: 6.6, z: 0.05, crossing: true });
    life.nWalkers = 1;
    const a = onStreet({ life });
    a.car.speed = 7;
    a.run(7);
    expect(a.faults()).toEqual(['pedestrian']);
    // stopping before them is right
    const b = onStreet({ life });
    b.car.speed = 7;
    b.run(6, (dt) => (b.car.speed = b.car.x > 50 ? Math.max(0, b.car.speed - 6 * dt) : 7));
    expect(b.faults()).toEqual([]);
  });

  it('hits: my fault when I drive into something, not when somebody drives into me', () => {
    const a = onStreet();
    a.car.speed = 7;
    a.run(2);
    a.judge.hit(a.car, { dv: 2, other: 'thing', forward: 2, side: 0 });
    a.judge.hit(a.car, { dv: 1.5, other: 'thing', forward: 2, side: 0 });
    expect(a.faults()).toEqual(['bump']);
    a.judge.hit(a.car, { dv: 6, other: 'thing', forward: 2, side: 0 });
    expect(a.faults()).toEqual(['bump', 'crash']);
    expect(a.events.reduce((s, e) => s + e.points, 0)).toBe(14);
    // from behind, while driving; and any hit while standing
    const b = onStreet();
    b.car.speed = 7;
    b.run(2);
    b.judge.hit(b.car, { dv: 4, other: 'traffic', forward: -2.1, side: 0.2, heading: Math.PI / 2 });
    const c = onStreet();
    c.run(2);
    c.judge.hit(c.car, { dv: 4, other: 'traffic', forward: 2.1, side: 0, heading: -Math.PI / 2 });
    // a car from a side street in front of us
    const d = onStreet();
    d.car.speed = 7;
    d.run(2);
    d.judge.hit(d.car, { dv: 4, other: 'traffic', forward: 2.1, side: 0, heading: 0 });
    for (const x of [b, c, d]) {
      expect(x.faults()).toEqual([]);
      expect(x.events.map((e) => e.code)).toEqual(['blameless']);
    }
    // the underside brushed the kerb; a lamp post in the middle of the lane
    const f = onStreet();
    f.car.speed = 7;
    f.run(2);
    f.judge.hit(f.car, { dv: 1.6, other: 'thing', forward: 1, side: 1, low: true });
    f.judge.hit(f.car, { dv: 3.6, other: 'thing', forward: 2, side: 0, astray: true });
    expect(f.faults()).toEqual([]);
    // into the back of a car
    const e = onStreet();
    e.car.speed = 7;
    e.run(2);
    e.judge.hit(e.car, { dv: 4, other: 'traffic', forward: 2.1, side: 0.1, heading: Math.PI / 2 });
    expect(e.faults()).toEqual(['crash']);
  });

  it('after the stop: out in front of a car from the left, or not', () => {
    // the side street comes up from the south into a street that runs east – west
    const roads: [number, number][] = [];
    for (let i = -8; i <= 8; i++) roads.push([i, 0]);
    for (let j = 1; j <= 8; j++) roads.push([0, j]);
    const l = roadLocator(roadQuery({ roads }));
    const out = (other: Partial<RoadUser> | null, wait = 1) => {
      const life = newStreetLife();
      const o = user({ y: 6.6, heading: Math.PI / 2, ...other });
      life.cars.push(o);
      life.nCars = other ? 1 : 0;
      const events: JudgeEvent[] = [];
      const judge = new DriveJudge(l, life, (e) => events.push(e));
      const car: CarState = { x: 6.6, y: 40, z: 0.03, heading: Math.PI, speed: 0, hl: 2.15, hw: 0.92 };
      let still = 0;
      for (let t = 0; t < 20 && car.y > 4; t += 1 / 30) {
        const room = judge.ahead ? judge.toLine - 0.6 : 99;
        const go = still > wait || room > 30;
        const want = go ? 5 : Math.min(7, Math.sqrt(Math.max(0, 5 * room)));
        car.speed += Math.max(-0.4, Math.min(0.1, want - car.speed));
        if (car.speed < 0.15 && !go) {
          car.speed = 0;
          still += 1 / 30;
          // (the other one is where the test wants it at the moment the car moves off)
          if (other && still > wait) o.x = other.x!;
        }
        car.y -= car.speed / 30;
        if (still > wait) o.x += o.speed / 30;
        else o.x = -900;
        judge.tick(1 / 30, car, 0);
      }
      return events.map((e) => e.code).filter((c) => c !== 'slow');
    };
    expect(out(null)).toEqual(['stop']);
    // eight meters a second, there in a moment
    expect(out({ x: -10, speed: 8 })).toEqual(['give-way']);
    // far away; standing; turning off; from the right, on its own side
    expect(out({ x: -45, speed: 8 })).toEqual(['stop']);
    expect(out({ x: -4, speed: 0 })).toEqual(['stop']);
    expect(out({ x: -4, speed: 4 })).toEqual(['stop']);
    expect(out({ x: 24, speed: 8, y: 3.4, heading: -Math.PI / 2 })).toEqual(['stop']);
  });

  it('stop signs on routes: driven through, rolled over', () => {
    let seen = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = plan('medium', seed);
      if (!r.count.stops) continue;
      seen++;
      const a = drive(loc, r, r.phase, { ignoreStops: true });
      expect(a.faults.filter((c) => c === 'no-stop' || c === 'rolling').length, `${seed}`).toBe(r.count.stops);
      const b = drive(loc, r, r.phase, { rollAt: 1.1 });
      expect(b.faults, `${seed}`).toEqual(Array(r.count.stops).fill('rolling'));
    }
    expect(seen).toBeGreaterThan(4);
  }, 60000);

  it('red lights: exactly those that were red', () => {
    let reds = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = plan('medium', seed);
      // what a bystander sees at each light the car passes
      let last = '';
      let line = 1;
      let red = 0;
      const d = drive(loc, r, r.phase, {
        ignoreLights: true,
        onTick: (_c, _s, t, j) => {
          const a = j.ahead;
          if (a?.kind !== 'signal') return;
          if (a.id !== last) {
            last = a.id;
            line = j.toLine;
          }
          if (line >= 0 && j.toLine < 0 && signalState(a.group, r.phase + t) === 'red' && signalState(a.group, r.phase + t - 0.6) === 'red') red++;
          line = j.toLine;
        },
      });
      const got = d.faults.filter((c) => c === 'red').length;
      // (a car that crosses the line within the tolerance after the change may be let off)
      expect(Math.abs(got - red), `${seed}`).toBeLessThanOrEqual(1);
      expect(d.faults.filter((c) => c !== 'red')).toEqual([]);
      reds += got;
    }
    expect(reds).toBeGreaterThan(12);
  }, 60000);

  it('against the traffic in a one-way street, a roundabout and a dual carriageway', () => {
    const p = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
    const back = (kind: string) => {
      const l = q.geom.lanes.find((x) => x.kind === 'road' && x.len > 60 && q.geom.edgeById.get(x.edge!)!.kind === kind)!;
      const events: JudgeEvent[] = [];
      const judge = new DriveJudge(loc, null, (e) => events.push(e));
      for (let s = l.len - 12; s > 14; s -= 7 / 30) {
        laneAt(l, s, p);
        judge.tick(1 / 30, { x: p.x, y: p.y, z: p.z + 0.05, heading: Math.atan2(-p.hx, -p.hy), speed: 7, hl: 2.15, hw: 0.92 }, 0);
        if (l.len - s > 60) break;
      }
      return faultsOf(events);
    };
    expect(back('oneway')).toEqual(['no-entry']);
    expect(back('avenue')).toEqual(['wrong-way']);
    const j = q.geom.junctions.find((x) => x.ring)!;
    const events: JudgeEvent[] = [];
    const judge = new DriveJudge(loc, null, (e) => events.push(e));
    for (let a = 0; a < 3; a += 6 / 30 / j.ring!.lane) {
      const x = j.x + Math.cos(a) * j.ring!.lane;
      const y = j.y + Math.sin(a) * j.ring!.lane;
      judge.tick(1 / 30, { x, y, z: j.z + 0.05, heading: Math.atan2(-Math.sin(a), Math.cos(a)), speed: 6, hl: 2.15, hw: 0.92 }, 0);
    }
    expect(faultsOf(events)).toEqual(['ring-way']);
  });

  it('pushing into a roundabout in front of a car', () => {
    // a route with a roundabout; a car circles in it, a moment before our entry or on the far side
    let at: { r: RoutePlan; s: number; j: (typeof q.geom.junctions)[number] } | null = null;
    for (let seed = 1; seed < 20 && !at; seed++) {
      const r = plan('short', seed);
      const step = r.steps.find((x) => x.icon === 'ring');
      if (step) at = { r, s: step.s, j: q.geom.junctions.filter((x) => x.ring).sort((a, b) => { const e = lineAt(r, step.s); return Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y); })[0] };
    }
    const { r, s, j } = at!;
    const e = lineAt(r, s);
    const mine = Math.atan2(e.y - j.y, e.x - j.x);
    for (const [ahead, want] of [[5 / j.ring!.lane, ['ring-yield']], [Math.PI, []], [-0.6, []]] as Array<[number, string[]]>) {
      const life = newStreetLife();
      const a = mine + ahead;
      life.cars.push(user({ x: j.x + Math.cos(a) * j.ring!.lane, y: j.y + Math.sin(a) * j.ring!.lane, z: j.z, heading: Math.atan2(Math.sin(a), -Math.cos(a)), speed: 6 }));
      life.nCars = 1;
      const d = drive(loc, r, r.phase, { life });
      expect(d.faults.filter((c) => c === 'ring-yield')).toEqual(want);
    }
  });
});

describe('driving: the score', () => {
  const tally = (codes: Array<[string, number]>, praise = 0) => {
    const t = new DriveTally();
    for (const [code, points] of codes) t.add({ t: 0, x: 0, y: 0, kind: 'fault', code: code as 'red', topic: 'lights', points });
    for (let i = 0; i < praise; i++) t.add({ t: 0, x: 0, y: 0, kind: 'praise', code: 'stop', points: 1 });
    return t;
  };
  it('goes down with mistakes, a little back up with good driving, never above 100', () => {
    expect(tally([], 6).score).toBe(100);
    expect(tally([['red', 14]], 3).score).toBe(89);
    expect(tally([['red', 60]], 50).score).toBe(50);
    expect(tally([['red', 200]]).score).toBe(0);
    expect(tally([]).result(100, 100).medal).toBe('gold');
    // creeping along is no way to win
    expect(tally([]).result(260, 100).score).toBeLessThan(90);
    expect(tally([]).result(140, 100).score).toBe(100);
    expect(tally([]).result(80, 100, 0.5).score).toBeLessThan(75);
  });
  it('ranks: score, then good deeds, then time; equals share a place', () => {
    const a = tally([['red', 14]]).result(100, 100);
    const b = tally([], 2).result(120, 100);
    const c = tally([], 3).result(130, 100);
    expect(ranks([a, b, c, { ...c }])).toEqual([4, 3, 1, 1]);
    expect(compareDrives(c, b)).toBeLessThan(0);
  });
  it('the licence grows with the results', () => {
    expect([licenceFor(40, 'long'), licenceFor(100, 'short'), licenceFor(80, 'medium'), licenceFor(92, 'medium'), licenceFor(98, 'long')]).toEqual([0, 1, 2, 3, 4]);
  });
  it('progress along a line', () => {
    const r = plan('short', 1);
    for (const s of [3, 60, 200, r.len - 5]) {
      const p = lineAt(r, s);
      expect(Math.abs(project(r, p.x + 0.4, p.y, s - 15, s + 15).s - s)).toBeLessThan(0.6);
    }
  });
});
