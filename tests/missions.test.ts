import { describe, expect, it } from 'vitest';
import { MISSIONS, NPCS, missionById } from '../src/game/missions/list';
import {
  activeMissionId,
  advance,
  availableMissions,
  cleanSaves,
  isAvailable,
  mergeMissions,
  pauseMission,
  skipStep,
  startMission,
  stepNeed,
  storyProgress,
} from '../src/game/missions/machine';
import { anywhere, resolvePlace, spotsFor } from '../src/game/missions/places';
import type { MissionSaves, PlaceRef } from '../src/game/missions/types';
import { mergeSaved } from '../src/game/progress';
import { DEFAULT_LOOK } from '../src/render3d/characterTypes';
import { sampleProject } from '../src/model/neighborhood';
import type { Project } from '../src/model/types';

/** play a mission to its end with the pure machine (what the runtime does step by step) */
function finish(saves: MissionSaves, id: string, now = 1): MissionSaves {
  const def = missionById(id)!;
  let s = startMission(saves, id, now);
  for (let guard = 0; guard < 100 && s[id].state !== 'done'; guard++) {
    const need = stepNeed(def.steps[s[id].step]);
    s = { ...s, [id]: advance(def, s[id], need, now).save };
  }
  return s;
}

describe('mission list', () => {
  it('has at least 12 missions with known neighbours, places and order', () => {
    expect(MISSIONS.length).toBeGreaterThanOrEqual(12);
    const ids = new Set(MISSIONS.map((m) => m.id));
    expect(ids.size).toBe(MISSIONS.length);
    const kinds = new Set<string>();
    for (const m of MISSIONS) {
      expect(NPCS[m.giver], m.id).toBeTruthy();
      for (const a of m.after ?? []) expect(ids.has(a), `${m.id} after ${a}`).toBe(true);
      expect(m.steps.length).toBeGreaterThan(0);
      expect(m.intro.length).toBeGreaterThan(0);
      for (const s of m.steps) {
        kinds.add(s.kind);
        if (s.kind === 'talk') expect(NPCS[s.npc]).toBeTruthy();
      }
    }
    // varied: talking, collecting, delivering, driving and photos
    expect([...kinds].sort()).toEqual(['collect', 'photo', 'ride', 'talk', 'visit']);
  });

  it('the story can be played to the end: every mission opens at some point, the party last', () => {
    let saves: MissionSaves = {};
    const order: string[] = [];
    for (let round = 0; round < 20; round++) {
      const open = availableMissions(MISSIONS, saves);
      if (!open.length) break;
      saves = finish(saves, open[0].id, round + 1);
      order.push(open[0].id);
    }
    expect(order).toHaveLength(MISSIONS.length);
    expect(order[order.length - 1]).toBe('party');
    expect(storyProgress(MISSIONS, saves)).toMatchObject({ done: MISSIONS.length, total: MISSIONS.length, chapter: 4 });
    // chapter 1 is open from the start
    expect(availableMissions(MISSIONS, {}).every((m) => m.chapter === 1)).toBe(true);
    expect(availableMissions(MISSIONS, {}).length).toBeGreaterThanOrEqual(3);
  });
});

describe('mission step machine', () => {
  const letters = missionById('letters')!;

  it('counts things in a step, moves to the next step and finishes', () => {
    let saves = startMission({}, 'letters', 10);
    expect(activeMissionId(saves)).toBe('letters');
    let r = advance(letters, saves.letters, 5, 11);
    expect(r.save).toMatchObject({ step: 0, count: 1, state: 'active' });
    expect(r.stepDone).toBe(false);
    for (let i = 0; i < 4; i++) r = advance(letters, r.save, 5, 12);
    expect(r.stepDone).toBe(true);
    expect(r.save).toMatchObject({ step: 1, count: 0 });
    r = advance(letters, r.save, 1, 13);
    expect(r.missionDone).toBe(true);
    expect(r.save.state).toBe('done');
    saves = { ...saves, letters: r.save };
    expect(isAvailable(letters, saves)).toBe(false);
    // a finished mission cannot be started again
    expect(startMission(saves, 'letters', 20).letters.state).toBe('done');
  });

  it('starting another mission pauses the current one and keeps its progress', () => {
    let s = startMission({}, 'letters', 1);
    s = { ...s, letters: advance(letters, s.letters, 5, 2).save };
    s = startMission(s, 'lost-cat', 3);
    expect(s.letters).toMatchObject({ state: 'paused', count: 1 });
    expect(activeMissionId(s)).toBe('lost-cat');
    s = startMission(s, 'letters', 4);
    expect(s.letters).toMatchObject({ state: 'active', count: 1 });
    expect(s['lost-cat'].state).toBe('paused');
    s = pauseMission(s, 'letters', 5);
    expect(activeMissionId(s)).toBeNull();
  });

  it('adapts to what is on the site: fewer places, or none (the step is skipped)', () => {
    const visit = letters.steps[0];
    expect(stepNeed(visit)).toBe(5);
    expect(stepNeed(visit, 3)).toBe(3);
    expect(stepNeed(visit, 0)).toBe(1);
    const s = startMission({}, 'letters', 1);
    const r = skipStep(letters, s.letters, 2);
    expect(r.save).toMatchObject({ step: 1, count: 0, state: 'active' });
  });
});

describe('mission progress across tabs', () => {
  it('done wins, then the furthest step, then the latest change; one active mission', () => {
    const mine: MissionSaves = {
      letters: { state: 'active', step: 0, count: 3, t: 10 },
      'lost-cat': { state: 'paused', step: 1, count: 0, t: 5 },
      litter: { state: 'active', step: 0, count: 0, t: 30 },
    };
    const theirs: MissionSaves = {
      letters: { state: 'active', step: 1, count: 0, t: 8 },
      'lost-cat': { state: 'done', step: 2, count: 0, t: 1 },
      'water-garden': { state: 'active', step: 0, count: 2, t: 20 },
    };
    const m = mergeMissions(mine, theirs);
    expect(m.letters.step).toBe(1);
    expect(m['lost-cat'].state).toBe('done');
    expect(m['water-garden'].count).toBe(2);
    expect(Object.values(m).filter((s) => s.state === 'active')).toHaveLength(1);
    expect(activeMissionId(m)).toBe('litter');
    // merging is order-independent for progress
    const back = mergeMissions(theirs, mine);
    expect(back.letters.step).toBe(1);
    expect(back['lost-cat'].state).toBe('done');
  });

  it('player progress keeps missions when two tabs save (and reads old saves without them)', () => {
    const a = { look: DEFAULT_LOOK, counters: { 'mission-done': 2 }, done: ['helper-1'], stars: {}, missions: { letters: { state: 'done' as const, step: 2, count: 0, t: 5 } } };
    const b = { look: DEFAULT_LOOK, counters: { 'mission-done': 1 }, done: [], stars: {}, missions: { 'lost-cat': { state: 'active' as const, step: 1, count: 0, t: 9 } } };
    const m = mergeSaved(a, b);
    expect(m.missions?.letters.state).toBe('done');
    expect(m.missions?.['lost-cat'].step).toBe(1);
    expect(m.counters['mission-done']).toBe(2);
    const old = mergeSaved({ look: DEFAULT_LOOK, counters: {}, done: [], stars: {} }, b);
    expect(old.missions?.['lost-cat']).toBeTruthy();
    expect(cleanSaves({ x: { state: 'weird' }, y: null, z: { state: 'paused', step: '2', count: -4 } })).toEqual({ z: { state: 'paused', step: 2, count: 0, t: 0 } });
    expect(cleanSaves('nonsense')).toEqual({});
  });
});

describe('mission places', () => {
  const p = sampleProject();

  it('the sample neighbourhood has every neighbour, place and enough things to collect', () => {
    expect(p.buildings.some((b) => b.kind === 'community')).toBe(true);
    expect(p.buildings.some((b) => b.kind === 'clinic')).toBe(true);
    for (const n of Object.values(NPCS)) expect(resolvePlace(p, n.home), n.id).toBeTruthy();
    for (const m of MISSIONS)
      for (const [i, s] of m.steps.entries()) {
        if (s.kind === 'collect') expect(spotsFor(p, s.spots, s.count, `${m.id}:${i}`).length, m.id).toBe(s.count);
        if (s.kind === 'visit' || s.kind === 'photo') for (const pl of s.places) expect(resolvePlace(p, pl), `${m.id} ${JSON.stringify(pl)}`).toBeTruthy();
        if (s.kind === 'ride') expect(resolvePlace(p, s.to)).toBeTruthy();
      }
  });

  it('spots are the same after a reload (seeded) and apart from each other', () => {
    const rule = MISSIONS.find((m) => m.id === 'music-notes')!.steps[0];
    if (rule.kind !== 'collect') throw new Error('collect expected');
    const a = spotsFor(p, rule.spots, rule.count, 'music-notes:0');
    const b = spotsFor(p, rule.spots, rule.count, 'music-notes:0');
    expect(a).toEqual(b);
    for (const s of a) for (const o of a) if (o !== s) expect(Math.hypot(o.x - s.x, o.y - s.y)).toBeGreaterThanOrEqual(2);
  });

  it('an edited neighbourhood: missing places are null, similar buildings stand in, there is always somewhere', () => {
    const edited: Project = { ...p, buildings: p.buildings.filter((b) => b.kind !== 'community' && b.kind !== 'clinic' && b.kind !== 'house'), site: { ...p.site, props: p.site.props.filter((f) => f.catalogId !== 'game-sign-farm') } };
    const house: PlaceRef = { kind: 'building', of: ['house'], nth: 2 };
    expect(resolvePlace(edited, house)).toBeNull();
    expect(resolvePlace(edited, { kind: 'sign', game: 'farm' })).toBeNull();
    // the community centre falls back to the library, the clinic to another public building
    expect(resolvePlace(edited, { kind: 'building', of: ['community'] })?.label).toBe('ספרייה');
    expect(resolvePlace(edited, { kind: 'building', of: ['clinic'] })).toBeTruthy();
    const empty: Project = { ...p, buildings: [], site: { ...p.site, props: [], areas: [] } };
    expect(anywhere(empty)).toEqual({ x: 0, y: 0, label: '' });
    // collecting still works on an empty site
    const eggs = MISSIONS.find((m) => m.id === 'eggs')!.steps[0];
    if (eggs.kind !== 'collect') throw new Error('collect expected');
    expect(spotsFor(empty, eggs.spots, eggs.count, 'eggs:0')).toHaveLength(eggs.count);
  });
});
