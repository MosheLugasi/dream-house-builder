import { describe, expect, it } from 'vitest';
import { getFurniture } from '../src/catalog';
import { against, challengeLink, cleanName, decodeChallenge, DRIVE_CARS, encodeChallenge, NAME_MAX, type Challenge } from '../src/game/minigames/driving/challenge';
import { mergeBooks, readBook } from '../src/game/minigames/driving/records';
import { FAULTS, PRAISE } from '../src/game/minigames/driving/judge';
import { roadLocator } from '../src/game/minigames/driving/locate';
import { planRoute, seeded } from '../src/game/minigames/driving/route';
import { DriveTally, FAULT_TEXT, PRAISE_TEXT } from '../src/game/minigames/driving/score';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import type { RoadKind, StreetEdge, StreetNode } from '../src/model/roads/types';
import { newProject, useStore } from '../src/store/store';
import { OPS, randomStreets, seeded as editing } from './helpers/editorFuzz';
import { drive } from './helpers/simDriver';

const c: Challenge = { net: 853830784, size: 'medium', seed: 123456, car: 'car-family', name: 'דנה 7', score: 87, praise: 5, time: 243 };

describe('driving contest: challenges between computers', () => {
  it('a code brings back what was put in, also as a link', () => {
    const code = encodeChallenge(c);
    expect(code.length).toBeLessThan(80);
    expect(decodeChallenge(code)).toEqual(c);
    expect(decodeChallenge(challengeLink(code, { origin: 'https://example.org', pathname: '/game/' }))).toEqual(c);
    expect(decodeChallenge(`  ${code}\n`)).toEqual(c);
  });

  it('anything else is refused', () => {
    const code = encodeChallenge(c);
    // every single changed letter
    for (let i = 0; i < code.length; i++) {
      const other = code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1);
      const got = decodeChallenge(other);
      if (other !== code) expect(got, other).toBeNull();
    }
    for (const bad of [null, undefined, 5, {}, '', 'x', '1.2.3', code + code, `${code}.1`, code.slice(1), 'javascript:alert(1)', `#drive=${'a'.repeat(5000)}`, '#drive=1.zz.0.1.0.100.1.1..x']) expect(decodeChallenge(bad)).toBeNull();
    // well-formed but impossible values (with a matching check: somebody wrote their own)
    expect(decodeChallenge(encodeChallenge({ ...c, score: 400 }))).toBeNull();
    expect(decodeChallenge(encodeChallenge({ ...c, seed: 0 }))).toBeNull();
    expect(decodeChallenge(encodeChallenge({ ...c, net: 2 ** 35 }))).toBeNull();
  });

  it('a nickname carries no markup, no control or direction characters, and is short', () => {
    const evil = '<img src=x onerror=alert(1)>\u202e\u0000\u2028דנה';
    const back = decodeChallenge(encodeChallenge({ ...c, name: evil }))!;
    expect(back.name).not.toMatch(/[<>&"'\u0000-\u001f\u202a-\u202e\u2066-\u2069\u2028]/);
    expect([...back.name].length).toBeLessThanOrEqual(NAME_MAX);
    expect(cleanName('א'.repeat(99))).toHaveLength(NAME_MAX);
    expect(cleanName(12)).toBe('');
    expect(decodeChallenge(encodeChallenge({ ...c, name: '' }))!.name.length).toBeGreaterThan(0);
  });

  it('the cars of the contest exist, in an order that never changes', () => {
    for (const id of DRIVE_CARS) expect(getFurniture(id)?.vehicle, id).toBeTruthy();
    expect(DRIVE_CARS.slice(0, 4)).toEqual(['car-compact', 'car-family', 'car-mx5-2019', 'car-fiat500-2016']);
  });

  it('who won: the score, then the good deeds, then the time', () => {
    expect(against(c, { score: 88, praise: 0, time: 999 })).toBe(1);
    expect(against(c, { score: 87, praise: 5, time: 243.2 })).toBe(0);
    expect(against(c, { score: 87, praise: 5, time: 250 })).toBe(-1);
    expect(against(c, { score: 87, praise: 4, time: 100 })).toBe(-1);
  });
});

describe('driving contest: the book of records', () => {
  it('reads only sound entries', () => {
    expect(readBook('nonsense')).toEqual({ best: {}, licence: 0, names: [] });
    expect(readBook('null')).toEqual({ best: {}, licence: 0, names: [] });
    const b = readBook(JSON.stringify({ licence: 99, names: ['<b>a</b>', 3], best: { 'abc|car-taxi': { name: 'x', score: 90, praise: 2, time: 80, at: 5 }, 'BAD KEY': { score: 1, time: 1 }, z: { score: 'NaN' }, y: null } }));
    expect(b.licence).toBe(0);
    expect(b.names).toEqual(['ba/b']);
    expect(Object.keys(b.best)).toEqual(['abc|car-taxi']);
  });
  it('two tabs: the better drive of every route stays, the licence never shrinks', () => {
    const r = (score: number, time = 100, at = 1) => ({ name: 'n', score, praise: 0, time, at });
    const m = mergeBooks({ best: { a: r(80), b: r(90, 100) }, licence: 1, names: ['x'] }, { best: { a: r(85), b: r(90, 120), c: r(10) }, licence: 3, names: ['y'] });
    expect(m.best.a.score).toBe(85);
    expect(m.best.b.time).toBe(100);
    expect(m.best.c.score).toBe(10);
    expect(m.licence).toBe(3);
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`r${i}`, r(50, 100, i)]));
    const kept = mergeBooks({ best: many, licence: 0, names: [] }, readBook(null)).best;
    expect(Object.keys(kept).length).toBe(80);
    expect(kept.r199).toBeTruthy();
  });
  it('every mistake and every good deed has its words', () => {
    for (const k of Object.keys(FAULTS)) expect(FAULT_TEXT[k as keyof typeof FAULT_TEXT].tip.length).toBeGreaterThan(10);
    for (const k of Object.keys(PRAISE)) expect(PRAISE_TEXT[k as keyof typeof PRAISE_TEXT]).toBeTruthy();
  });
});

describe('driving contest: the arrow keys', () => {
  // the game's own car physics under keys that are down or up, decided a few times a second: whoever keeps the
  // rules like that must not be blamed for what the keys and the tight corners make of it
  const loc = roadLocator(roadQuery(sampleProject().site));
  it.each(['car-compact', 'car-pickup', 'minibus', 'moto-vespa'])('%s: a tidy drive scores high on every route', (id) => {
    for (let seed = 31; seed <= 36; seed++) {
      const plan = planRoute(loc, 'medium', seed)!;
      const d = drive(loc, plan, plan.phase, { keys: id });
      expect(d.done).toBe(true);
      const t = new DriveTally();
      for (const e of d.events) t.add(e);
      expect(d.faults.length, `${id} ${seed}: ${d.faults.join()}`).toBeLessThan(2);
      expect(t.result(d.time, plan.par, 0, d.judge.held).score).toBeGreaterThanOrEqual(97);
    }
  }, 30000);
});

/** a crooked 4 × 4 town: streets of all kinds, straight and curved, some roundabouts, some streets missing */
function town(n: number): { nodes: StreetNode[]; edges: StreetEdge[] } {
  const r = seeded(n * 77 + 1);
  const kinds: RoadKind[] = ['residential', 'residential', 'avenue', 'residential', 'lane', 'oneway'];
  const size = 70 + r() * 50;
  const crooked = r() * 22;
  const nodes: StreetNode[] = [];
  const edges: StreetEdge[] = [];
  const off = (by: number) => (r() - 0.5) * by;
  for (let i = 0; i < 16; i++) nodes.push({ id: `n${i}`, x: (i % 4) * size + off(crooked * 2), y: Math.floor(i / 4) * size + off(crooked * 2), ...(r() < 0.2 ? { roundabout: 12 + Math.floor(r() * 6) } : {}) });
  const add = (a: StreetNode, b: StreetNode) => {
    if (r() < 0.12) return;
    const c1 = r() < 0.4 ? { x: (a.x + b.x) / 2 + off(24), y: (a.y + b.y) / 2 + off(24) } : undefined;
    edges.push({ id: `e${edges.length}`, a: a.id, b: b.id, kind: kinds[Math.floor(r() * kinds.length)], ...(c1 ? { c1 } : {}) });
  };
  for (let i = 0; i < 16; i++) {
    if (i % 4 < 3) add(nodes[i], nodes[i + 1]);
    if (i < 12) add(nodes[i], nodes[i + 4]);
  }
  return { nodes, edges };
}

describe('driving contest: whatever the player has built', () => {
  it('routes through made-up towns are driven without a false word', () => {
    let km = 0;
    for (let n = 1; n <= 20; n++) {
      const loc = roadLocator(roadQuery({ roads: [], streets: town(n) }));
      for (const size of ['short', 'medium'] as const) {
        const plan = planRoute(loc, size, n);
        if (!plan) continue;
        const d = drive(loc, plan, plan.phase);
        expect(d.done, `town ${n} ${size}`).toBe(true);
        expect(d.faults, `town ${n} ${size}: ${JSON.stringify(d.events.filter((e) => e.kind === 'fault'))}`).toEqual([]);
        km += plan.len / 1000;
      }
    }
    expect(km).toBeGreaterThan(25);
  }, 60000);

  it('whatever was drawn across each other, bent double or raised: who stays in the lane is never blamed for it', () => {
    let routes = 0;
    for (let n = 1; n <= 30; n++) {
      newProject('empty');
      if (n % 2) randomStreets(n);
      else {
        const r = editing(n);
        for (let i = 0; i < 40; i++) OPS[SITE[Math.floor(r() * SITE.length)]](r);
      }
      const loc = roadLocator(roadQuery(useStore.getState().project.site));
      const plan = planRoute(loc, 'medium', n);
      if (!plan) continue;
      routes++;
      const d = drive(loc, plan, plan.phase);
      expect(d.done, `${n}`).toBe(true);
      // (round a corner tighter than a car can turn it is slow, or in a hurry)
      expect(d.faults.filter((c) => c !== 'slow' && c !== 'swerve'), `${n}: ${JSON.stringify(d.events)}`).toEqual([]);
    }
    expect(routes).toBeGreaterThan(8);
  }, 60000);
});

const SITE = ['road', 'road', 'street', 'street', 'bend', 'moveStreetNode', 'streetKind', 'roundabout', 'height'];
