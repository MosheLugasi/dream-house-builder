import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getFurniture, resolveColors } from '../src/catalog';
import type { LiftRuntime } from '../src/catalog/types';
import { parseProject } from '../src/io/storage';
import { emptyProject } from '../src/model/defaults';
import { inCabin, inDoorway, liftFloors, liftLayout, liftStops, liftTopLevel, liftWalls } from '../src/model/lift';
import { LIFT_MOTION, LiftMachine, type LiftEvent } from '../src/model/liftMachine';
import { buildingLifts, liftHoles, liftProblems, liftsArriving } from '../src/model/liftPlan';
import { sampleProject } from '../src/model/neighborhood';
import { buildTemplate } from '../src/model/templates';
import { SLAB, type Building, type FurnitureItem, type Level } from '../src/model/types';

const lift = (over: Partial<FurnitureItem> = {}): FurnitureItem => ({ id: 'lift-1', catalogId: 'lift-home', x: 2, y: 2, rotation: 0, elevation: 0, ...over });

/** the sample two-storey house with its lift, and a third storey on top */
function house(storeys = 2): Building {
  const b = buildTemplate('house-two-storey')!;
  while (b.levels.length < storeys) {
    const up = structuredClone(b.levels[b.levels.length - 1]) as Level;
    up.id = `copy-${b.levels.length}`;
    up.name = `קומה ${b.levels.length}`;
    up.furniture = [];
    b.levels.push(up);
  }
  return b;
}

function run(m: LiftMachine, seconds: number, dt = 1 / 30): LiftEvent[] {
  const out: LiftEvent[] = [];
  for (let t = 0; t < seconds; t += dt) out.push(...m.update(dt));
  return out;
}

describe('lift model', () => {
  it('serves its own level and the ones above, up to the top or the chosen level', () => {
    expect(liftFloors(0, 3)).toEqual([0, 1, 2]);
    expect(liftFloors(1, 3)).toEqual([1, 2]);
    expect(liftFloors(0, 3, 1)).toEqual([0, 1]);
    // a top below the base, or past the roof, is clamped; a lone storey has one stop
    expect(liftTopLevel(1, 4, 0)).toBe(2);
    expect(liftTopLevel(0, 3, 9)).toBe(2);
    expect(liftFloors(0, 1)).toEqual([0]);
  });

  it('stops at the height of every floor it serves', () => {
    const levels = [{ height: 2.7 }, { height: 3 }, { height: 2.7 }];
    expect(liftStops(levels, 0)).toEqual([0, 2.7 + SLAB, 2.7 + 3 + 2 * SLAB]);
    expect(liftStops(levels, 1)).toEqual([0, 3 + SLAB]);
  });

  it('keeps the walker in the shaft and lets them out through the door only', () => {
    const l = liftLayout('home', 1.4, 1.5);
    const walls = liftWalls(l);
    expect(walls.solid.length).toBeGreaterThanOrEqual(3);
    // the door is on the front (+z) between the jambs
    expect(walls.door.a.y).toBeCloseTo(l.front);
    expect(walls.door.b.x - walls.door.a.x).toBeCloseTo(l.door.x1 - l.door.x0);
    expect(inCabin(l, 0, 0)).toBe(true);
    expect(inCabin(l, 0, 1)).toBe(false);
    expect(inDoorway(l, 0, l.front)).toBe(true);
    expect(inDoorway(l, 0, 0)).toBe(false);
  });
});

describe('lifts in a building', () => {
  it('cut every slab between the floors they serve', () => {
    const b = house(3);
    expect(buildingLifts(b.levels)).toHaveLength(1);
    expect(liftHoles(b.levels, 0)).toMatchObject({ floor: [], ceiling: [expect.anything()] });
    expect(liftHoles(b.levels, 1).floor).toHaveLength(1);
    expect(liftHoles(b.levels, 1).ceiling).toHaveLength(1);
    expect(liftHoles(b.levels, 2)).toMatchObject({ floor: [expect.anything()], ceiling: [] });
    expect(liftsArriving(b.levels, 2)).toHaveLength(1);
    // up to the first floor only: the top storey keeps its floor
    b.levels[0].furniture.find((f) => f.catalogId === 'lift-home')!.liftTop = 1;
    expect(liftHoles(b.levels, 1).ceiling).toHaveLength(0);
    expect(liftHoles(b.levels, 2).floor).toHaveLength(0);
    expect(liftsArriving(b.levels, 2)).toHaveLength(0);
  });

  it('the sample house lift has nothing to fix', () => {
    const b = house();
    const item = b.levels[0].furniture.find((f) => f.catalogId === 'lift-home')!;
    expect(item).toBeTruthy();
    expect(liftProblems(b, 0, item)).toEqual([]);
    // and the neighborhood has it
    const p = sampleProject();
    expect(p.buildings.some((x) => x.levels[0].furniture.some((f) => getFurniture(f.catalogId)?.lift))).toBe(true);
  }, 30000);

  it('explains what is missing', () => {
    const single = emptyProject().buildings[0];
    single.levels[0].furniture.push(lift());
    expect(liftProblems(single, 0, lift())[0]).toContain('צריך לפחות שתי קומות');
    const b = house();
    const top = lift({ id: 'top' });
    b.levels[1].furniture.push(top);
    expect(liftProblems(b, 1, top)[0]).toContain('בקומה העליונה');
    // standing in a wall (the spine of the house runs at x = 6)
    const inWall = lift({ id: 'w', x: 6, y: 2 });
    expect(liftProblems(b, 0, inWall).some((p) => p.includes('קיר'))).toBe(true);
  });

  it('saves the top level and drops nonsense from old or broken files', () => {
    const p = sampleProject();
    const host = p.buildings.find((b) => b.levels[0].furniture.some((f) => f.catalogId === 'lift-home'))!;
    const item = host.levels[0].furniture.find((f) => f.catalogId === 'lift-home')!;
    item.liftTop = 1;
    const back = parseProject(JSON.stringify(p));
    const again = back.buildings.find((b) => b.id === host.id)!.levels[0].furniture.find((f) => f.id === item.id)!;
    expect(again.liftTop).toBe(1);
    for (const bad of [-1, 1.5, 'two', null]) {
      (item as { liftTop?: unknown }).liftTop = bad;
      const b2 = parseProject(JSON.stringify(p)).buildings.find((b) => b.id === host.id)!;
      expect(b2.levels[0].furniture.find((f) => f.id === item.id)!.liftTop).toBeUndefined();
    }
  }, 30000);
});

describe('lift controller', () => {
  const stops = [0, 3, 6];

  it('comes when called, opens, and closes again after a while', () => {
    const m = new LiftMachine(stops, 0, LIFT_MOTION.home);
    m.request(2);
    const ev = run(m, 0.1);
    expect(ev[0]).toEqual({ type: 'depart', floor: 0 });
    let last = m.y;
    let arrived: LiftEvent | undefined;
    for (let t = 0; t < 20 && !arrived; t += 1 / 30) {
      arrived = m.update(1 / 30).find((e) => e.type === 'arrive');
      // smooth and one way only
      expect(m.y).toBeGreaterThanOrEqual(last);
      expect(m.v).toBeLessThanOrEqual(LIFT_MOTION.home.speed + 1e-9);
      last = m.y;
    }
    expect(arrived).toEqual({ type: 'arrive', floor: 2 });
    expect(m.y).toBe(6);
    expect(m.floor).toBe(2);
    run(m, LIFT_MOTION.home.doorTime + 0.1);
    expect(m.phase).toBe('open');
    expect(m.landingOpen(2)).toBe(1);
    expect(m.landingOpen(0)).toBe(0);
    run(m, LIFT_MOTION.home.dwell + LIFT_MOTION.home.doorTime + 0.5);
    expect(m.phase).toBe('idle');
    expect(m.doors).toBe(0);
  });

  it('opens its doors when called at the floor it stands at', () => {
    const m = new LiftMachine(stops, 1);
    m.request(1);
    expect(m.phase).toBe('opening');
    expect(m.queue).toEqual([]);
  });

  it('serves the floors in the order they were asked for', () => {
    const m = new LiftMachine(stops, 0);
    m.request(2);
    m.request(1);
    m.request(2);
    expect(m.queue).toEqual([2, 1]);
    const arrivals = run(m, 40)
      .filter((e) => e.type === 'arrive')
      .map((e) => e.floor);
    expect(arrivals).toEqual([2, 1]);
  });

  it('does not close its doors on someone standing in them', () => {
    const m = new LiftMachine(stops, 0);
    m.request(0);
    run(m, LIFT_MOTION.home.doorTime + 0.1);
    m.obstructed = true;
    run(m, LIFT_MOTION.home.dwell + 2);
    expect(m.phase).toBe('open');
    m.obstructed = false;
    run(m, LIFT_MOTION.home.dwell + 0.2);
    expect(m.phase).toBe('closing');
    // somebody steps in while they close: they open again
    m.obstructed = true;
    const ev = run(m, 0.1);
    expect(ev.some((e) => e.type === 'opening')).toBe(true);
  });

  it('a button pressed inside cuts the wait short and the doors close before it leaves', () => {
    const m = new LiftMachine(stops, 0);
    m.request(0);
    run(m, LIFT_MOTION.home.doorTime + 0.1);
    m.request(1);
    const ev = run(m, LIFT_MOTION.home.dwellShort + LIFT_MOTION.home.doorTime + 0.5);
    const types = ev.map((e) => e.type);
    expect(types.indexOf('closed')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('depart')).toBeGreaterThan(types.indexOf('closed'));
    expect(m.landingOpen(0)).toBe(0);
  });

  it('ignores floors it does not have, and resets to a closed cabin', () => {
    const m = new LiftMachine([0], 0);
    m.request(3);
    m.request(-1);
    expect(m.queue).toEqual([]);
    const m2 = new LiftMachine(stops, 0);
    m2.request(2);
    run(m2, 3);
    m2.reset(0);
    expect(m2).toMatchObject({ y: 0, floor: 0, doors: 0, phase: 'idle', queue: [] });
  });
});

describe('lift 3D runtime', () => {
  it('builds one landing per floor and moves its cabin', () => {
    for (const id of ['lift-home', 'lift-glass', 'lift-platform']) {
      const def = getFurniture(id)!;
      expect(def.lift).toBeTruthy();
      const obj = def.build({ colors: resolveColors(def), size: def.size, stops: [0, 3], floors: [0, 1], topHeight: 2.7 });
      const rt = obj.userData.lift as LiftRuntime;
      expect(rt.stops).toEqual([0, 3]);
      const cabin = obj.getObjectByName('cabin')!;
      expect(cabin).toBeTruthy();
      rt.setCabin(3);
      expect(cabin.position.y).toBe(3);
      rt.setDoors([0, 1], 1);
      rt.setDisplay(1, 1);
      rt.setLit([0], [0]);
      rt.view(0, true);
      // the shaft reaches the top floor's ceiling
      const box = new THREE.Box3().setFromObject(obj);
      expect(box.max.y).toBeGreaterThan(3 + 2);
    }
  });
});
