import { describe, expect, it } from 'vitest';
import '../src/catalog';
import { getFurniture } from '../src/catalog';
import { asleepAt, choose, DOINGS, saying, wants, type Doing } from '../src/game/residents/day';
import { FAMILIES } from '../src/game/residents/families';
import { familyById } from '../src/game/residents/find';
import { NavGrid, stairPath, type NavFloorInput } from '../src/game/residents/nav';
import { happiness, wishState } from '../src/game/residents/wishes';
import { parseProject } from '../src/io/storage';
import { emptyBuilding } from '../src/model/defaults';
import { furnishRoom, guessKinds } from '../src/model/furnish';
import { getGraph } from '../src/model/graph';
import { houseFacts } from '../src/model/home/facts';
import { sampleProject } from '../src/model/neighborhood';
import { buildTemplate } from '../src/model/templates';
import { modestLook } from '../src/render3d/character/options';
import type { Building } from '../src/model/types';

/** furnish a template house completely */
function furnished(id: string, seed = 3): Building {
  const b = buildTemplate(id)!;
  b.levels.forEach((l, li) => {
    l.furniture = l.furniture.filter((f) => getFurniture(f.catalogId)?.stair);
    for (const room of getGraph(l.walls).rooms) {
      const r = furnishRoom(b.levels, li, room, { kinds: guessKinds(l, room), style: 'scandi', seed: seed + room.index, keep: true });
      if (r) l.furniture.push(...r.items);
    }
  });
  return b;
}

describe('families', () => {
  it('are complete and modestly dressed', () => {
    expect(new Set(FAMILIES.map((f) => f.id)).size).toBe(FAMILIES.length);
    expect(FAMILIES.length).toBeGreaterThanOrEqual(6);
    for (const f of FAMILIES) {
      expect(f.members.length).toBeGreaterThan(1);
      expect(f.members.length).toBeLessThanOrEqual(5);
      expect(new Set(f.members.map((m) => m.id)).size).toBe(f.members.length);
      expect(new Set(f.wishes.map((w) => w.id)).size).toBe(f.wishes.length);
      expect(f.wishes.length).toBeGreaterThanOrEqual(8);
      expect(f.wishes.filter((w) => w.basic).length).toBeGreaterThanOrEqual(4);
      for (const m of f.members) {
        expect(modestLook(m.look)).toEqual(m.look);
        expect(m.hobbies.length).toBeGreaterThan(1);
      }
    }
  });

  it('every wish of an empty house can be helped with, by things that exist', () => {
    const facts = houseFacts(emptyBuilding());
    for (const f of FAMILIES) {
      const m = happiness(facts, f.wishes);
      expect(m.done).toBe(0);
      expect(m.hearts).toBe(0);
      for (const s of m.states) {
        const fix = s.wish.fix(facts);
        if (fix.do === 'item') expect(getFurniture(fix.id), `${f.id}/${s.wish.id}: ${fix.id}`).toBeTruthy();
      }
    }
  });

  it('the thing a wish offers really brings it closer', () => {
    // a furnished house, and the offered item put in its largest room / garden
    for (const f of FAMILIES) {
      const b = furnished('house-family');
      const before = houseFacts(b);
      for (const s of wishState(before, f.wishes)) {
        const fix = s.done ? null : s.wish.fix(before);
        if (fix?.do !== 'item') continue;
        const c = structuredClone(b);
        const at = fix.outside ? { x: -3, y: -3 } : getGraph(c.levels[0].walls).rooms.slice().sort((p, q) => q.area - p.area)[0].labelPoint;
        c.levels[0].furniture.push({ id: 'new', catalogId: fix.id, x: at.x, y: at.y, rotation: 0, elevation: 0 });
        const now = s.wish.test(houseFacts(c));
        expect(now.have, `${f.id}/${s.wish.id} with ${fix.id}`).toBeGreaterThan(s.have);
      }
    }
  });

  it('a furnished house covers the basics of a family that fits in it', () => {
    const facts = houseFacts(furnished('house-family'));
    const m = happiness(facts, familyById('alon')!.wishes);
    expect(m.basicsMissing.map((s) => `${s.wish.id} ${s.have}/${s.need}`)).toEqual([]);
    expect(m.hearts).toBeGreaterThanOrEqual(3);
    // and most of the families like it better than an empty one
    for (const f of FAMILIES) expect(happiness(facts, f.wishes).hearts).toBeGreaterThan(1.5);
  });

  it('the sample house suits somebody', () => {
    const p = sampleProject();
    const facts = houseFacts(p.buildings[0], p.site);
    expect(facts.entrance).toBe(true);
    expect(Math.max(...FAMILIES.map((f) => happiness(facts, f.wishes).hearts))).toBeGreaterThanOrEqual(3);
  });
});

describe('Building.family', () => {
  it('survives saving and is dropped when it is not an id', () => {
    const p = sampleProject();
    p.buildings[0].family = 'alon';
    expect(parseProject(JSON.stringify(p)).buildings[0].family).toBe('alon');
    (p.buildings[0] as { family?: unknown }).family = { a: 1 };
    expect(parseProject(JSON.stringify(p)).buildings[0].family).toBeUndefined();
    (p.buildings[0] as { family?: unknown }).family = '<b>x</b>';
    expect(parseProject(JSON.stringify(p)).buildings[0].family).toBeUndefined();
  });
});

describe('the day', () => {
  const kid = { age: 'child' as const, hobbies: ['play' as const, 'tv' as const] };
  const adult = { age: 'adult' as const, hobbies: ['cook' as const, 'work' as const] };
  it('children go to bed before their parents', () => {
    expect(asleepAt(kid, 21)).toBe(true);
    expect(asleepAt(adult, 21)).toBe(false);
    expect(asleepAt(adult, 2)).toBe(true);
    expect(asleepAt(kid, 10)).toBe(false);
  });
  it('cooks and eats at mealtimes, sleeps at night, does hobbies in between', () => {
    expect(wants(adult, 19).get('cook')!).toBeGreaterThan(wants(adult, 16).get('cook')! - 0.01);
    expect(wants(adult, 13).get('eat')).toBeGreaterThan(3);
    expect(wants(adult, 16).get('eat')).toBeUndefined();
    expect(wants(kid, 22).get('sleep')).toBeGreaterThan(10);
    expect(wants(kid, 16).get('play')).toBeGreaterThan(5);
  });
  it('chooses only what the house offers', () => {
    const w = wants(adult, 19);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const seen = new Set<Doing | null>();
    for (let i = 0; i < 200; i++) seen.add(choose(w, (d) => d === 'eat' || d === 'rest', rnd));
    expect([...seen].sort()).toEqual(['eat', 'rest']);
    expect(choose(w, () => false, rnd)).toBeNull();
    for (const d of Object.values(DOINGS)) expect(d.uses.length).toBeGreaterThan(0);
  });
  it('always has something to say', () => {
    const m = FAMILIES[0].members[0];
    for (let r = 0; r < 1; r += 0.07) {
      expect(saying(m, 'cook', { text: 'פסנתר', done: false }, false, () => r).length).toBeGreaterThan(5);
      expect(saying(m, null, null, true, () => r).length).toBeGreaterThan(5);
    }
  });
});

describe('finding the way', () => {
  const wall = (x0: number, y0: number, x1: number, y1: number) => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, half: 0.1 });
  const shell = [wall(0, 0, 8, 0), wall(8, 0, 8, 6), wall(8, 6, 0, 6), wall(0, 6, 0, 0)];
  const stair = { x: 6, y: 3, rotation: 0, w: 1, d: 3, type: 'straight' as const, y0: 0, y1: 3 };
  const box = { x: 6, y: 3, hw: 0.5, hd: 1.5, rotation: 0 };
  const inside = (x: number, y: number) => x > 0 && x < 8 && y > 0 && y < 6;
  const make = (walls0: NavFloorInput['walls'], floors = 2) => {
    const list: NavFloorInput[] = [
      { y: 0, walls: walls0, boxes: [box, { x: 2, y: 3, hw: 0.8, hd: 0.8, rotation: 0.6 }], open: () => true },
      { y: 3, walls: shell, boxes: [box], open: inside },
    ];
    const nav = new NavGrid({ x0: -4, y0: -4, x1: 12, y1: 10 }, list.slice(0, floors));
    for (let i = 0; i < floors; i++) nav.fill(i);
    nav.finish(floors > 1 ? [{ from: 0, to: 1, path: stairPath(stair) }] : []);
    return nav;
  };
  // a door in the wall at y = 6 between x = 3 and 3.9
  const withDoor = [shell[0], shell[1], wall(8, 6, 3.9, 6), wall(3, 6, 0, 6), shell[3]];

  it('goes round furniture and through the door, never through a wall', () => {
    const nav = make(withDoor, 1);
    const a = nav.nearest(0, { x: 0.6, y: 1 });
    const b = nav.nearest(0, { x: 7, y: 8.5 });
    const way = nav.path(a, b)!;
    expect(way).toBeTruthy();
    for (let i = 1; i < way.length; i++) expect(nav.clear(0, way[i - 1], way[i])).toBe(true);
    const cross = way.findIndex((p) => p.y > 6);
    const p = way[cross - 1];
    const q = way[cross];
    const x = p.x + ((q.x - p.x) * (6 - p.y)) / (q.y - p.y);
    expect(x).toBeGreaterThan(3.1);
    expect(x).toBeLessThan(3.8);
  });

  it('a closed house has no way in', () => {
    const nav = make(shell, 1);
    const a = nav.nearest(0, { x: 0.6, y: 1 });
    const b = nav.nearest(0, { x: 7, y: 8.5 });
    expect(nav.partOf(a)).not.toBe(nav.partOf(b));
    expect(nav.path(a, b)).toBeNull();
  });

  it('climbs the stairs and comes back down', () => {
    const nav = make(withDoor);
    const a = nav.nearest(0, { x: 0.6, y: 1 });
    const b = nav.nearest(1, { x: 1, y: 5 });
    const up = nav.path(a, b)!;
    expect(up[up.length - 1].floor).toBe(1);
    const hs = up.filter((s) => s.h !== undefined).map((s) => s.h!);
    expect(hs[0]).toBe(0);
    expect(hs[hs.length - 1]).toBe(3);
    expect([...hs].sort((x, y) => x - y)).toEqual(hs);
    const down = nav.path(b, a)!;
    expect(down.filter((s) => s.h !== undefined).map((s) => s.h!)[0]).toBe(3);
    expect(down[down.length - 1].floor).toBe(0);
  });

  it('is quick enough to be asked now and then', () => {
    const nav = make(withDoor);
    const a = nav.nearest(0, { x: -3.5, y: -3.5 });
    const b = nav.nearest(1, { x: 1, y: 5 });
    const t = performance.now();
    for (let i = 0; i < 20; i++) nav.path(a, b);
    expect((performance.now() - t) / 20).toBeLessThan(30);
  });

  it('the U stairs lead from the lower to the upper landing', () => {
    const p = stairPath({ x: 0, y: 0, rotation: 0, w: 2, d: 3, type: 'u', y0: 0, y1: 2.8 });
    expect(p[0].x).toBeLessThan(0);
    expect(p[p.length - 1].x).toBeGreaterThan(0);
    expect(p[p.length - 1].h).toBe(2.8);
  });
});
