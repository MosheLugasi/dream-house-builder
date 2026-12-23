import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, getFurniture, resolveColors } from '../src/catalog';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { DriveJudge, FAULTS, SIGNAL_MOST, type CarState, type JudgeEvent } from '../src/game/minigames/driving/judge';
import { roadLocator } from '../src/game/minigames/driving/locate';
import { planRoute, type RouteSize } from '../src/game/minigames/driving/route';
import { DriveTally } from '../src/game/minigames/driving/score';
import { sampleProject } from '../src/model/neighborhood';
import { laneAt } from '../src/model/roads/geometry';
import { roadQuery } from '../src/model/roads/query';
import { HAZARD, LEFT, RIGHT, TurnSignal, type Signal } from '../src/physics/turnSignal';
import { hasSignals, vehicleClass } from '../src/physics/vehicleParams';
import { signalLamps } from '../src/render3d/drive/signalLamps';
import { fakeCanvas } from './helpers/roadDrive';
import { drive } from './helpers/simDriver';

/** drive pieces of [meters, radians turned to the right] at 7 m/s; how far the lever stayed on */
function lever(side: Signal, way: Array<[number, number]>): { on: Signal; at: number } {
  const t = new TurnSignal();
  let h = 1;
  const dt = 0.05;
  const v = 7;
  t.update(dt, h, v);
  t.press(side);
  let s = 0;
  for (const [len, by] of way) {
    const n = Math.ceil(len / (v * dt));
    for (let i = 0; i < n; i++) {
      h -= by / n;
      // (kept in ±π as the renderer's angles may be)
      if (h < -Math.PI) h += Math.PI * 2;
      t.update(dt, h, v);
      s += v * dt;
      if (!t.on) return { on: 0, at: s };
    }
  }
  return { on: t.on, at: s };
}

describe('turn signals: the lever', () => {
  it('falls back after the turn, not before it', () => {
    const r = lever(RIGHT, [[40, 0], [9, Math.PI / 2], [30, 0]]);
    expect(r.on).toBe(0);
    expect(r.at).toBeGreaterThan(48);
    expect(r.at).toBeLessThan(54);
    const l = lever(LEFT, [[20, 0], [12, -Math.PI / 2], [30, 0]]);
    expect(l.at).toBeGreaterThan(31);
    expect(l.at).toBeLessThan(37);
  });

  it('stays on through the bends of the road before the turn, and while turning the other way', () => {
    // a wide bend, then the turn
    expect(lever(RIGHT, [[60, 0.8], [20, 0], [9, Math.PI / 2], [9, 0]]).at).toBeGreaterThan(88);
    // round the island to the left with the right one on, then out
    expect(lever(RIGHT, [[14, -1.4], [6, 0.9], [9, 0]]).at).toBeGreaterThan(20);
    // a slightly crooked street is no change of lanes
    expect(lever(RIGHT, [[50, 0.06], [30, 0]]).on).toBe(RIGHT);
  });

  it('falls back after a change of lanes, and when nothing comes of it', () => {
    const over = lever(LEFT, [[10, 0], [12, -0.17], [8, 0], [12, 0.17], [40, 0]]);
    expect(over.on).toBe(0);
    expect(over.at).toBeLessThan(62);
    expect(lever(LEFT, [[200, 0]]).at).toBeLessThan(140);
    // hazard lights only by hand
    expect(lever(HAZARD, [[400, 0], [9, 1.5], [40, 0]]).on).toBe(HAZARD);
  });

  it('blinks, waits at a red light for as long as it takes, and the same side again switches it off', () => {
    const t = new TurnSignal();
    t.press(LEFT);
    let flips = 0;
    let lit = t.lit;
    for (let i = 0; i < 20 * 60; i++) {
      t.update(0.05, 0.3, 0);
      if (t.lit !== lit) flips++;
      lit = t.lit;
    }
    expect(t.on).toBe(LEFT);
    expect(flips / 2).toBeGreaterThan(60);
    expect(flips / 2).toBeLessThan(90);
    t.press(RIGHT);
    expect(t.on).toBe(RIGHT);
    t.press(RIGHT);
    expect(t.on).toBe(0);
    expect(t.lit).toBe(false);
  });
});

describe('turn signals: the examiner', () => {
  const q = roadQuery(sampleProject().site);
  const loc = roadLocator(q);
  const block: Array<[number, number]> = [];
  for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) if (i % 8 === 0 || j % 8 === 0) block.push([i, j]);
  const town = roadLocator(roadQuery({ roads: block }));

  it('whoever signals is never told off, whoever does not is, once for every turn', () => {
    for (const net of [loc, town]) {
      for (let seed = 1; seed <= 5; seed++) {
        const r = planRoute(net, 'short', seed)!;
        const good = drive(net, r, r.phase, { keys: seed % 2 ? 'car-compact' : undefined });
        expect(good.faults.filter((f) => f !== 'bump'), `${seed}`).toEqual([]);
        // (the lever falls back by itself, and not too early: about one press for each)
        expect(good.presses).toBeLessThanOrEqual(r.cues.length + 1);
        const bad = drive(net, r, r.phase, { signals: 'never' });
        expect(bad.faults.length, `${seed}`).toBe(r.cues.length);
        expect(bad.faults.every((f) => f.endsWith('signal')), bad.faults.join()).toBe(true);
      }
    }
  }, 60000);

  it('is one habit: it never costs more than a fixed number of points; learners get a reminder first', () => {
    const r = planRoute(town, 'long', 2)!;
    expect(r.cues.length).toBeGreaterThan(9);
    for (const rules of ['full', 'gentle', 'off'] as const) {
      const d = drive(town, r, r.phase, { signals: 'never', rules });
      const tally = new DriveTally();
      for (const e of d.events) if (e.kind === 'fault') tally.add(e);
      expect(100 - tally.score).toBe(SIGNAL_MOST[rules]);
      const first = d.events.find((e) => e.kind === 'fault');
      expect(first?.points).toBe(rules === 'off' ? undefined : rules === 'gentle' ? 0 : FAULTS['no-signal'].points);
      expect(tally.faults.lane).toBe(rules === 'off' ? 0 : rules === 'gentle' ? 5 : 6);
    }
  }, 60000);

  it('a reminder alone costs nothing, breaks no clean stretch and still gives a tip', () => {
    const tally = new DriveTally();
    tally.add({ t: 0, x: 0, y: 0, kind: 'fault', code: 'no-signal', topic: 'lane', points: 0 });
    const r = tally.result(100, 100);
    expect(r.score).toBe(100);
    expect(r.topics.find((t) => t.topic === 'lane')).toMatchObject({ faults: 0, points: 0 });
    expect(r.tips).toEqual(['no-signal']);
  });

  /** a straight four-lane street: changing over at x = 60 */
  const avenue = roadLocator(
    roadQuery({
      roads: [],
      streets: {
        nodes: [
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 400, y: 0 },
        ],
        edges: [{ id: 'e', a: 'a', b: 'b', kind: 'avenue' }],
      } as never,
    }),
  );
  const change = (o: { signal?: number | null; ahead?: number; wreck?: boolean }): JudgeEvent[] => {
    const e = avenue.q.geom.edges[0];
    const lanes = e.spec.lanes.filter((l) => l.dir === 1).sort((x, y) => y.off - x.off);
    expect(lanes.length).toBe(2);
    const events: JudgeEvent[] = [];
    const life = {
      nCars: o.wreck ? 1 : 0,
      nWalkers: 0,
      cars: [{ x: 100, y: lanes[0].off, z: 0, heading: Math.PI / 2, speed: 0, hl: 2, hw: 0.9, blocking: true }],
      walkers: [],
    };
    const j = new DriveJudge(avenue, life, (x) => events.push(x));
    const car: CarState = { x: 25, y: lanes[0].off, z: 0.05, heading: Math.PI / 2, speed: 12, hl: 2, hw: 0.9, signal: 0 };
    for (; car.x < 260; car.x += 0.6) {
      const f = Math.max(0, Math.min(1, (car.x - 70) / 26));
      car.y = lanes[0].off + (lanes[1].off - lanes[0].off) * f * f * (3 - 2 * f);
      car.signal = car.x > 45 && car.x < 90 ? (o.signal ?? null) : o.signal === null ? null : 0;
      j.tick(0.05, car, 0);
    }
    return events.filter((x) => x.kind === 'fault');
  };

  it('a change of lanes: signalled, not signalled, to the wrong side, round a wreck, without signals', () => {
    expect(change({ signal: LEFT }).length).toBe(0);
    expect(change({ signal: 0 }).map((e) => (e.kind === 'fault' ? e.code : ''))).toEqual(['lane-signal']);
    expect(change({ signal: RIGHT }).length).toBe(1);
    expect(change({ signal: 0, wreck: true }).length).toBe(0);
    expect(change({ signal: null }).length).toBe(0);
  });

  it('the route asks for one signal at a time, always before the turn', () => {
    for (const size of ['short', 'medium', 'long'] as RouteSize[])
      for (let seed = 1; seed <= 8; seed++) {
        const r = planRoute(loc, size, seed)!;
        let last = -Infinity;
        for (const c of r.cues) {
          expect(c.from).toBeGreaterThan(last);
          expect(c.to).toBeGreaterThan(c.from);
          last = c.to;
        }
        const turns = r.steps.filter((s) => s.icon === 'left' || s.icon === 'right');
        for (const t of turns) expect(r.cues.some((c) => c.from < t.s - 6 && c.to >= t.s && c.side === (t.icon === 'left' ? LEFT : RIGHT)), `${size} ${seed} ${t.s}`).toBe(true);
      }
  });
});

describe('turn signals: vehicles and traffic', () => {
  it('every motor vehicle of the road has them, bicycles, boards, boats and race cars have none', () => {
    const list = FURNITURE.filter((d) => d.vehicle && hasSignals(d));
    expect(list.length).toBeGreaterThan(20);
    for (const id of ['car-compact', 'moto-vespa', 'minibus', 'car-pickup', 'car-mx5-2019']) expect(hasSignals(getFurniture(id)!), id).toBe(true);
    for (const d of FURNITURE) {
      if (d.vehicle?.aircraft) expect(hasSignals(d), d.id).toBe(false);
      if (!d.vehicle || d.vehicle.aircraft || hasSignals(d)) continue;
      expect([null, 'kart', 'race']).toContain(vehicleClass(d));
    }
  });

  it('whoever drives before or behind sees the lamps of every vehicle: nothing of its own hides them', () => {
    fakeCanvas();
    const ray = new THREE.Raycaster();
    const from = [[0, 0], [0.25, 0.1], [-0.25, 0.1], [0, 0.2], [0.5, 0.15], [-0.5, 0.15]];
    for (const def of FURNITURE) {
      if (!def.vehicle || !hasSignals(def)) continue;
      const body = def.build({ colors: resolveColors(def) });
      if (roadRig(body)) continue; // (lamps of its own)
      const holder = new THREE.Group();
      holder.add(body);
      holder.userData.body = body;
      const lamps = signalLamps(holder, def);
      lamps.show(HAZARD);
      holder.updateMatrixWorld(true);
      for (const end of [0, 1] as const)
        for (const side of [0, 1] as const) {
          const p = lamps.at(side, end).clone();
          let seen = 0;
          for (const [x, y] of from) {
            const dir = new THREE.Vector3(x, y, end ? -1 : 1).normalize();
            ray.set(p.clone().addScaledVector(dir, 9), dir.negate());
            const first = ray.intersectObject(body, true)[0];
            if (!first || first.distance > 8.95) seen++;
          }
          expect(seen, `${def.id} ${end ? 'rear' : 'front'}`).toBeGreaterThanOrEqual(4);
        }
    }
  });

  it('the lamps sit at the corners of the vehicle, left ones on the left', () => {
    for (const id of ['car-compact', 'car-family', 'moto-vespa', 'minibus', 'car-pickup', 'car-taxi']) {
      const def = getFurniture(id)!;
      const holder = new THREE.Group();
      const body = def.build({ colors: {} as never });
      holder.add(body);
      holder.userData.body = body;
      holder.position.set(30, 1, -20);
      holder.rotation.y = 2;
      const lamps = signalLamps(holder, def);
      expect(signalLamps(holder, def)).toBe(lamps);
      lamps.show(LEFT);
      for (const side of [0, 1] as const)
        for (const end of [0, 1] as const) {
          const p = holder.worldToLocal(lamps.at(side, end).clone());
          expect(Math.sign(p.x), id).toBe(side ? -1 : 1);
          expect(Math.sign(p.z), id).toBe(end ? -1 : 1);
          expect(Math.abs(p.x), id).toBeLessThan(def.size.w / 2 + 0.05);
          expect(Math.abs(p.z), id).toBeGreaterThan(def.size.d * 0.25);
          expect(Math.abs(p.z), id).toBeLessThan(def.size.d / 2 + 0.06);
          expect(p.y, id).toBeGreaterThan(0.25);
          expect(p.y, id).toBeLessThan(def.size.h);
        }
      const [left, right] = lamps.group.children;
      expect([left.visible, right.visible]).toEqual([true, false]);
      lamps.show(HAZARD);
      expect([left.visible, right.visible]).toEqual([true, true]);
      lamps.show(0);
      expect([left.visible, right.visible]).toEqual([false, false]);
    }
  });

  it('the traffic signals its turns to the right side', async () => {
    const { turnSides } = await import('../src/render3d/Traffic');
    const g = roadQuery(sampleProject().site).geom;
    const sides = turnSides(g.lanes, (id) => g.junctionById.get(id));
    const p = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
    const n = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
    let turns = 0;
    let rings = 0;
    for (const l of g.lanes) {
      const s = sides[l.id];
      if (!s) continue;
      expect(l.kind).toBe('link');
      if (g.junctionById.get(l.node!)!.ring) {
        rings++;
        expect(s).toBe(RIGHT);
        continue;
      }
      if (g.junctionById.get(l.node!)!.kind === 'taper') continue;
      turns++;
      laneAt(l, 0, p);
      laneAt(l, l.len, n);
      // where the way out lies: to the right of the way in = + (y runs south)
      expect(Math.sign((n.x - p.x) * -p.hy + (n.y - p.y) * p.hx)).toBe(s === RIGHT ? 1 : -1);
    }
    expect(turns).toBeGreaterThan(20);
    expect(rings).toBeGreaterThan(3);
  });
});
