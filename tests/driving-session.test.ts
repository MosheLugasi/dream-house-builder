import '../src/store/store'; // load the store first (see minigame-runtime.test.ts)
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFurniture } from '../src/catalog';
import { decodeChallenge } from '../src/game/minigames/driving/challenge';
import type { DriveJudge } from '../src/game/minigames/driving/judge';
import { lineAt, networkFingerprint, type RoutePlan } from '../src/game/minigames/driving/route';
import { FreeExam, hitOf } from '../src/game/minigames/driving/free';
import { startDriving } from '../src/game/minigames/driving/session';
import { useDrivingGame } from '../src/game/minigames/driving/store';
import type { MiniGameContext, MiniGameSession } from '../src/game/minigames/types';
import { sampleProject } from '../src/model/neighborhood';
import { laneAt } from '../src/model/roads/geometry';
import { roadQuery, type RoadQuery } from '../src/model/roads/query';
import { roadClock, signalState } from '../src/model/roads/signals';
import { newStreetLife } from '../src/model/roads/users';

/** a round without an engine: the car runs on the guidance line like on a rail */
function round(q: RoadQuery) {
  const car = { id: 'summoned-1', def: getFurniture('car-compact')!, holder: new THREE.Group() };
  const walk = {
    y: 0.04,
    vehicleSpeed: 0,
    driving: true,
    currentVehicle: car as unknown,
    occupation: null,
    physics: { impacts: new Set() },
    drive: vi.fn(),
    unstick: vi.fn(() => (walk.vehicleSpeed = 0)),
  };
  const seeds: number[] = [];
  const summon = vi.fn((_id: string, at: { x: number; y: number }, heading: number) => {
    car.holder.position.set(at.x, 0.04, at.y);
    car.holder.rotation.y = heading;
    return car;
  });
  const hud: Record<string, unknown> = {};
  const root = new THREE.Group();
  const quit = vi.fn();
  const ctx = {
    id: 'driving',
    root,
    scene: new THREE.Scene(),
    walk,
    groundAt: () => 0.04,
    world: () => ({ vehicles: [] }),
    project: () => ({ site: { props: [] }, buildings: [] }),
    random: () => 0.42,
    sfx: () => {},
    note: () => {},
    emit: () => {},
    finish: () => {},
    quit,
    ui: { set: (p: object) => Object.assign(hud, p), popup: vi.fn(), banner: vi.fn(), countdown: () => Promise.resolve() },
    streets: { query: () => q, life: () => newStreetLife(), restart: (seed: number) => seeds.push(seed), summon, dismiss: vi.fn() },
  } as unknown as MiniGameContext;
  const session: MiniGameSession = startDriving(ctx);
  const peek = () => root.userData.driving as { plan(): RoutePlan; line(): RoutePlan; at(): number; judge(): DriveJudge | null; phase(): string };
  let still = 0;
  const tick = (o: { ignoreStops?: boolean } = {}) => {
    const dt = 1 / 20;
    roadClock.t += dt;
    session.update(dt);
    const p = peek();
    const j = p.judge();
    if (p.phase() !== 'drive' || !j) return;
    const s = p.at();
    let v = Math.min(5, walk.vehicleSpeed + 3 * dt);
    const a = j.ahead;
    if (a && !o.ignoreStops && j.toLine < 1.4 && j.toLine > -0.5) {
      if (a.kind === 'signal' && signalState(a.group, roadClock.t) !== 'green') v = 0;
      if (a.kind === 'stop' && still < 0.6) v = 0;
    }
    still = v === 0 ? still + dt : j.toLine < -1 || j.toLine > 3 ? 0 : still;
    walk.vehicleSpeed = v;
    const at = lineAt(p.line(), s + v * dt);
    car.holder.position.set(at.x, at.z + 0.04, at.y);
    car.holder.rotation.y = at.heading;
    walk.y = at.z + 0.04;
  };
  return { session, walk, car, hud, quit, seeds, summon, tick, peek, root };
}
const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

describe('driving contest: a round', () => {
  const q = roadQuery(sampleProject().site);
  beforeEach(() => useDrivingGame.setState({ challenge: null, setup: { size: 'short', seed: 5, players: [''], car: 'car-compact', coach: true } }));
  afterEach(() => vi.restoreAllMocks());

  it('two players on the same route: turns, results, podium', async () => {
    const r = round(q);
    const st = useDrivingGame.getState;
    expect(st().stage).toBe('setup');
    const id = st().route!.id;
    st().actions!.change({ players: ['א', 'ב'] });
    st().actions!.begin();
    expect(st().stage).toBe('turn');
    const phases: number[] = [];
    for (let turn = 0; turn < 2; turn++) {
      st().actions!.next();
      expect(st().stage).toBe('drive');
      for (let i = 0; i < 40; i++) r.tick();
      await flush();
      phases.push(roadClock.t);
      for (let i = 0; i < 9000 && st().stage === 'drive'; i++) r.tick({ ignoreStops: turn === 1 });
      expect(st().stage).toBe('result');
      if (!turn) st().actions!.next();
    }
    const [a, b] = st().turns.map((t) => t.result!);
    expect(a.score).toBe(100);
    expect(b.score).toBeLessThan(100);
    expect(b.codes['no-stop'] ?? 0).toBeGreaterThan(0);
    // the same conditions: route, traffic, lights
    expect(st().route!.id).toBe(id);
    expect(r.seeds).toEqual([5, 5]);
    expect(phases[0]).toBeCloseTo(phases[1], 5);
    expect(r.summon.mock.calls[0]).toEqual(r.summon.mock.calls[1]);
    st().actions!.next();
    expect(st().stage).toBe('podium');
    // the invitation names this drive
    expect(decodeChallenge(st().code)).toMatchObject({ net: networkFingerprint(q), size: 'short', seed: 5, score: b.score });
    r.session.dispose();
    expect(st().stage).toBe('off');
  }, 30000);

  it('a wrong turn: the way back is shown, the route goes on, and what was left out costs', async () => {
    const r = round(q);
    const st = useDrivingGame.getState;
    st().actions!.change({ size: 'medium', seed: 4 });
    st().actions!.begin();
    for (let i = 0; i < 40; i++) r.tick();
    await flush();
    for (let i = 0; i < 400; i++) r.tick();
    const plan = r.peek().plan();
    // onto another street nearby
    const used = new Set(plan.legs.map((l) => l.lane));
    const s0 = r.peek().at();
    const here = lineAt(plan, s0);
    const l = q.geom.lanes
      .filter((x) => x.kind === 'road' && x.len > 40 && !used.has(x.id) && Math.hypot(laneAt(x, x.len / 2).x - here.x, laneAt(x, x.len / 2).y - here.y) > 30)
      .sort((a, b) => Math.hypot(laneAt(a, a.len / 2).x - here.x, laneAt(a, a.len / 2).y - here.y) - Math.hypot(laneAt(b, b.len / 2).x - here.x, laneAt(b, b.len / 2).y - here.y))[0];
    const at = laneAt(l, l.len / 2);
    for (let i = 0; i < 50; i++) {
      r.car.holder.position.set(at.x, 0.04, at.y);
      r.car.holder.rotation.y = Math.atan2(at.hx, at.hy);
      r.walk.y = at.z + 0.04;
      r.walk.vehicleSpeed = 1;
      r.session.update(0.05);
    }
    expect(r.peek().line()).not.toBe(plan);
    expect(st().live!.lost).toBe('way');
    for (let i = 0; i < 12000 && st().stage === 'drive'; i++) r.tick();
    expect(st().stage).toBe('result');
    expect(r.peek().line()).toBe(plan);
    r.session.dispose();
  }, 30000);

  it('in the middle of a field: the way back is one key', async () => {
    const r = round(q);
    const st = useDrivingGame.getState;
    st().actions!.begin();
    for (let i = 0; i < 40; i++) r.tick();
    await flush();
    for (let i = 0; i < 200; i++) r.tick();
    const s = r.peek().at();
    r.car.holder.position.set(9000, 0, 9000);
    for (let i = 0; i < 80; i++) {
      r.walk.vehicleSpeed = 5;
      r.session.update(0.05);
    }
    expect(st().live!.lost).toBe('off');
    expect(r.session.key!('KeyR', true)).toBe(true);
    const at = lineAt(r.peek().line(), s);
    expect(Math.hypot(r.car.holder.position.x - at.x, r.car.holder.position.z - at.y)).toBeLessThan(3);
    for (let i = 0; i < 9000 && st().stage === 'drive'; i++) r.tick();
    expect(st().stage).toBe('result');
    r.session.dispose();
  }, 30000);

  it('a neighbourhood without a round trip says so', () => {
    const r = round(roadQuery({ roads: [[0, 0], [1, 0], [2, 0]] }));
    expect(useDrivingGame.getState().stage).toBe('no-roads');
    r.session.dispose();
  });

  it('an invitation: the same route and car – or, on other streets, an honest word', () => {
    const invite = { net: networkFingerprint(q), size: 'medium' as const, seed: 77, car: 'car-taxi', name: 'נ', score: 80, praise: 1, time: 200, rules: 2 as const };
    useDrivingGame.setState({ challenge: invite });
    const r = round(q);
    expect(useDrivingGame.getState()).toMatchObject({ mismatch: false, setup: { size: 'medium', seed: 77, car: 'car-taxi' } });
    r.session.dispose();
    useDrivingGame.setState({ challenge: { ...invite, net: 5 } });
    const other = round(q);
    expect(useDrivingGame.getState().mismatch).toBe(true);
    other.session.dispose();
  });
});

describe('driving around freely with a score', () => {
  it('falls with a mistake, climbs back with good driving, and is gone when switched off', () => {
    const q = roadQuery({ roads: Array.from({ length: 200 }, (_, i): [number, number] => [i, 0]) });
    const holder = new THREE.Group();
    const vehicle = { id: 'v', def: getFurniture('car-family')!, holder };
    const walk = { y: 0.04, vehicleSpeed: 0, currentVehicle: vehicle as unknown, physics: null };
    const exam = new FreeExam(walk as never, { query: () => q, life: () => newStreetLife() } as never, () => ({ site: { props: [] }, buildings: [] }) as never);
    const score = () => useDrivingGame.getState().free;
    expect(score()).toBe(100);
    holder.position.set(20, 0.04, 6.6);
    holder.rotation.y = Math.PI / 2;
    const run = (seconds: number, v: number) => {
      walk.vehicleSpeed = v;
      for (let i = 0; i < seconds * 20; i++) {
        holder.position.x += v / 20;
        exam.update(0.05);
      }
    };
    run(20, 8);
    expect(score()).toBe(100);
    run(6, 18);
    const low = score()!;
    expect(low).toBeLessThan(97);
    run(60, 8);
    expect(score()!).toBeGreaterThan(low);
    // on foot: nothing is judged
    walk.currentVehicle = null;
    const now = score();
    run(5, 40);
    expect(score()).toBe(now);
    exam.dispose();
    expect(score()).toBeNull();
  });
});

describe('what a hit is', () => {
  const q = roadQuery({ roads: Array.from({ length: 40 }, (_, i): [number, number] => [i, 0]) });
  const streets = { query: () => q, life: () => newStreetLife() } as never;
  const holder = { position: { x: 50, y: 0.04, z: 6.5 }, rotation: { y: Math.PI / 2 } };
  const event = (patch: object) => ({ id: 'v', dv: 1.6, x: 52, y: 0.6, z: 6.5, otherKind: 'static', otherId: null, ...patch }) as never;

  it('knows the kerb from a wall, and a thing in the road from one beside it', () => {
    expect(hitOf(event({ y: 0.13 }), holder, streets)).toMatchObject({ low: true, astray: false });
    expect(hitOf(event({ y: 0.7 }), holder, streets)).toMatchObject({ low: false, astray: false, other: 'thing' });
    expect(hitOf(event({ otherKind: 'prop' }), holder, streets)).toMatchObject({ low: false, astray: true });
    expect(hitOf(event({ otherKind: 'prop', z: 9.4 }), holder, streets)).toMatchObject({ astray: false });
    // where on the car: 2 m ahead of its middle
    expect(hitOf(event({}), holder, streets).forward).toBeCloseTo(2);
  });
});
