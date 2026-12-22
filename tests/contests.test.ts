import { describe, expect, it } from 'vitest';
import { getFurniture } from '../src/catalog';
import { MINI_GAME_META } from '../src/game/minigames/meta';
import { PLOTS } from '../src/game/minigames/plots';
import { MINI_GAMES, miniGame } from '../src/game/minigames/registry';
import { JUDGES, SLOTS, THEMES, decorScore, judge, starsOf, type Picks } from '../src/game/minigames/decor/themes';
import { RECIPES, STATIONS, doneness, nextOrder, nextStep, parTime as cookPar, rateDish } from '../src/game/minigames/cooking/recipes';
import { carCorners, hitsCone, insideBay, layoutBays, parkScore, startFor } from '../src/game/minigames/parking/logic';
import { GHOST_DT, GhostRecorder, bestTour, centre, ghostAt, keepGhost, normalisedRally, parTime, planRally, type GhostStore } from '../src/game/minigames/rally/route';
import { roadNet } from '../src/game/minigames/race/circuit';
import { hideSpots, hintLevel } from '../src/game/minigames/hideseek/logic';
import { sampleProject } from '../src/model/neighborhood';

const rng = (seed = 7) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};

describe('new competitions: registry and venues', () => {
  it('every game in the menu has a definition, the new ones are marked as contests', () => {
    for (const m of MINI_GAME_META) expect(miniGame(m.id), m.id).toBeTruthy();
    const contests = MINI_GAME_META.filter((m) => m.contest).map((m) => m.id);
    expect(contests.sort()).toEqual(['cooking', 'decor', 'driving', 'hideseek', 'parking', 'rally']);
    for (const id of contests) {
      const d = miniGame(id);
      expect(d.howTo.length).toBeGreaterThanOrEqual(3);
      const { gold, silver, bronze, lowerIsBetter } = d.medals;
      if (lowerIsBetter) expect(gold < silver && silver < bronze).toBe(true);
      else expect(gold > silver && silver > bronze).toBe(true);
    }
  });

  it('vehicle games take their vehicles as a parameter: existing catalog vehicles', () => {
    for (const id of ['parking', 'rally'] as const) {
      const v = miniGame(id).vehicles ?? [];
      expect(v.length).toBeGreaterThan(1);
      for (const c of v) expect(getFurniture(c)?.vehicle, `${id}: ${c}`).toBeTruthy();
    }
  });

  it('plots do not overlap each other nor the streets', () => {
    const p = sampleProject();
    for (const a of PLOTS)
      for (const b of PLOTS) {
        if (a === b) continue;
        const overlap = a.x0 < b.x0 + b.w && b.x0 < a.x0 + a.w && a.y0 < b.y0 + b.h && b.y0 < a.y0 + a.h;
        expect(overlap, `${a.id} / ${b.id}`).toBe(false);
      }
    for (const pl of PLOTS)
      for (const [i, j] of p.site.roads) {
        const x0 = i * 10;
        const y0 = j * 10;
        const inside = x0 < pl.x0 + pl.w && pl.x0 < x0 + 10 && y0 < pl.y0 + pl.h && pl.y0 < y0 + 10;
        expect(inside, `${pl.id} road ${i},${j}`).toBe(false);
      }
  });

  it('the sample neighbourhood has a start sign for every game with a venue, and known items only', () => {
    const p = sampleProject();
    for (const g of MINI_GAMES) if (g.venue) expect(p.site.props.some((f) => f.catalogId === `game-sign-${g.id}`), g.id).toBe(true);
    for (const f of p.site.props) expect(getFurniture(f.catalogId), f.catalogId).toBeTruthy();
  });
});

describe('decor contest', () => {
  it('every option is a catalog item (or a paint), one per theme in each slot', () => {
    for (const s of SLOTS) {
      for (const t of THEMES) expect(s.options.some((o) => o.themes.includes(t.id)), `${s.id}/${t.id}`).toBe(true);
      for (const o of s.options) if (o.catalogId) expect(getFurniture(o.catalogId), o.catalogId).toBeTruthy();
    }
  });

  it('a room that fits the theme gets 15 stars; an empty one still gets a star from each judge', () => {
    for (const t of THEMES) {
      const picks: Picks = {};
      for (const s of SLOTS) picks[s.id] = s.options.find((o) => o.themes.includes(t.id))!.id;
      const v = judge(t, picks);
      expect(v).toHaveLength(JUDGES.length);
      expect(v.reduce((a, x) => a + x.stars, 0)).toBe(15);
      const empty = judge(t, {});
      for (const x of empty) {
        expect(x.stars).toBeGreaterThanOrEqual(1);
        expect(x.say.length).toBeGreaterThan(5);
      }
    }
    expect(starsOf(0)).toBe(1);
    expect(starsOf(1)).toBe(5);
  });

  it('time left adds a small capped bonus', () => {
    const v = judge(THEMES[0], {});
    expect(decorScore(v, 200).bonus).toBe(300);
    expect(decorScore(v, 10).total).toBeLessThan(decorScore(v, 60).total);
  });
});

describe('cooking show', () => {
  it('stations are catalog items, every recipe ends at the serving counter', () => {
    for (const s of STATIONS) for (const c of s.catalogIds) expect(getFurniture(c), c).toBeTruthy();
    for (const r of RECIPES) {
      expect(r.steps[r.steps.length - 1]).toBe('serve');
      expect(nextStep(r, 0)).toBe(r.steps[0]);
      expect(nextStep(r, r.steps.length)).toBeNull();
    }
  });

  it('orders start easy and never repeat the last dish', () => {
    const rand = rng();
    let last: string | null = null;
    for (let n = 0; n < 30; n++) {
      const r = nextOrder(n, last, rand);
      if (n < 2) expect(r.level).toBe(1);
      expect(r.id).not.toBe(last);
      last = r.id;
    }
  });

  it('judges: golden and quick is best, but every dish earns stars and points', () => {
    const r = RECIPES.find((x) => x.steps.includes('stove'))!;
    const best = rateDish(r, cookPar(r) * 0.5, 'golden', 0);
    const slow = rateDish(r, cookPar(r) * 4, 'raw', 6);
    expect(best.judges).toEqual([3, 3, 3]);
    expect(slow.judges.every((s) => s >= 1)).toBe(true);
    expect(slow.points).toBeGreaterThan(0);
    expect(best.points).toBeGreaterThan(slow.points);
    expect(doneness(0.2)).toBe('raw');
    expect(doneness(0.7)).toBe('golden');
    expect(doneness(0.95)).toBe('brown');
  });
});

describe('parking champion', () => {
  for (const id of ['car-compact', 'car-family', 'minibus']) {
    it(`five tasks fit a ${id}, starting outside the bay with the parked cars outside it`, () => {
      const s = getFurniture(id)!.size;
      const bays = layoutBays(s.w, s.d);
      expect(bays.map((b) => b.kind)).toEqual(['forward', 'between', 'reverse', 'parallel', 'cones']);
      for (const b of bays) {
        const st = startFor(b, s.d);
        expect(insideBay(b, { ...st, w: s.w, d: s.d })).toBe(false);
        expect(insideBay(b, { x: b.x, y: b.y, heading: b.heading, w: s.w, d: s.d })).toBe(true);
        for (const c of b.cars) for (const p of carCorners(c.x, c.y, c.heading, s.w * 0.9, s.d * 0.9)) expect(insideBay(b, { ...p, heading: b.heading, w: 0.01, d: 0.01 }, 0)).toBe(false);
        // the plot is 50 × 30 m
        for (const p of [b, st]) {
          expect(p.x).toBeGreaterThan(0);
          expect(p.x).toBeLessThan(50);
          expect(p.y).toBeGreaterThan(0);
          expect(p.y).toBeLessThan(30);
        }
        // a car parked in the middle of the box knocks no cone
        for (const c of b.cones) expect(hitsCone({ x: b.x, y: b.y, heading: b.heading, w: s.w, d: s.d }, c)).toBe(false);
      }
    });
  }

  it('points: centred, straight and quick is 200; parking is always worth something', () => {
    const b = layoutBays(2, 4)[0];
    expect(parkScore(b, { x: b.x, y: b.y, heading: b.heading }, 5, 0).total).toBe(200);
    const sloppy = parkScore(b, { x: b.x + 1.6, y: b.y, heading: b.heading + 0.5 }, 90, 9);
    expect(sloppy.total).toBe(20);
    const ok = parkScore(b, { x: b.x + 0.3, y: b.y, heading: b.heading + 0.05 }, 20, 1);
    expect(ok.total).toBeGreaterThan(100);
    expect(ok.total).toBeLessThan(200);
  });
});

describe('city rally', () => {
  const p = sampleProject();
  const sign = p.site.props.find((f) => f.catalogId === 'game-sign-rally')!;

  it('plans five spread checkpoints on straight streets, the same way every time', () => {
    const plan = planRally(p.site.roads, sign)!;
    expect(plan).toBeTruthy();
    expect(plan.checkpoints).toHaveLength(5);
    expect(planRally(p.site.roads, sign)!.id).toBe(plan.id);
    const net = roadNet(p.site.roads);
    for (const c of plan.checkpoints) expect(net.has(c[0], c[1])).toBe(true);
    const keys = new Set(plan.checkpoints.map((c) => c.join(',')));
    expect(keys.size).toBe(5);
    expect([...plan.tour].sort()).toEqual([0, 1, 2, 3, 4]);
    // the start is the street in front of the HQ
    const s = centre(plan.start);
    expect(Math.hypot(s.x - sign.x, s.y - sign.y)).toBeLessThan(15);
    expect(plan.length).toBeGreaterThan(200);
    expect(plan.length).toBeLessThan(1000);
  });

  it('the tour is never longer than visiting in the given order', () => {
    const plan = planRally(p.site.roads, sign)!;
    const net = roadNet(p.site.roads);
    const t = bestTour(net, plan.start, plan.checkpoints);
    expect(t.cells * 10).toBe(plan.length);
  });

  it('no streets: no rally (the round says so instead of crashing)', () => {
    expect(planRally([], { x: 0, y: 0 })).toBeNull();
  });

  it('times are compared on one scale; the ghost replays a run and only the best is kept', () => {
    expect(normalisedRally(60, 60)).toBe(100);
    expect(parTime(500, 14, 5)).toBeLessThan(parTime(500, 5, 5));
    const rec = new GhostRecorder();
    for (let t = 0; t <= 4; t += 0.05) rec.add(t, t * 2, 0);
    const g = ghostAt(rec.points, 1.0)!;
    expect(g.x).toBeCloseTo(2, 0);
    expect(g.heading).toBeCloseTo(Math.PI / 2, 3);
    expect(ghostAt(rec.points, 100)).toBeNull();
    expect(rec.points.length / 2).toBeCloseTo(4 / GHOST_DT + 1, -1);
    const store: GhostStore = {};
    expect(keepGhost(store, 'a', 50, [1, 2])).toBe(true);
    expect(keepGhost(store, 'a', 60, [3, 4])).toBe(false);
    expect(keepGhost(store, 'a', 40, [5, 6])).toBe(true);
    for (let i = 0; i < 10; i++) keepGhost(store, `r${i}`, 100 + i, [], 6);
    expect(Object.keys(store).length).toBe(6);
    expect(store.a.time).toBe(40);
  });
});

describe('hide-and-seek', () => {
  const base = { x: 0, y: 0 };
  it('kids hide behind covers on the far side, apart from each other', () => {
    const covers = Array.from({ length: 12 }, (_, i) => ({ x: Math.cos(i) * (8 + i), y: Math.sin(i) * (8 + i), r: 0.8 }));
    const spots = hideSpots(covers, base, 5, rng(3));
    expect(spots).toHaveLength(5);
    for (const s of spots) {
      expect(s.cover).not.toBeNull();
      expect(Math.hypot(s.x, s.y)).toBeGreaterThan(Math.hypot(s.cover!.x, s.cover!.y));
      for (const o of spots) if (o !== s) expect(Math.hypot(o.x - s.x, o.y - s.y)).toBeGreaterThanOrEqual(5);
    }
  });

  it('an emptied garden still gets five spots', () => {
    const spots = hideSpots([], base, 5, rng(9));
    expect(spots).toHaveLength(5);
    for (const s of spots) expect(Math.hypot(s.x, s.y)).toBeGreaterThanOrEqual(6);
  });

  it('help grows with time: giggles, sparkles, then the arrow', () => {
    expect(hintLevel(5)).toBe(0);
    expect(hintLevel(35)).toBe(1);
    expect(hintLevel(80)).toBe(2);
  });
});
