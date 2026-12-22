import { beforeEach, describe, expect, it } from 'vitest';
import { parseProject } from '../src/io/storage';
import { roadQuery } from '../src/model/roads/query';
import { addBuilding, addLevel, addProp, updateProp } from '../src/store/actions';
import { FirstTouch } from '../src/editor2d/firstTouch';
import { newProject, useStore } from '../src/store/store';
import { TEMPLATES } from '../src/model/templates';
import { firstBad, OPS, seeded } from './helpers/editorFuzz';
import { fakeCanvas } from './helpers/roadDrive';

// Random but valid editing. Whatever a player does: the plan stays finite, a saved file loads as it was, undo leads back.

const S = () => useStore.getState();
/** the project as data (key order and an empty list of balconies do not count) */
const canon = (p: unknown) =>
  JSON.stringify(p, (k, v) => {
    if (k === 'balconies' && !v.length) return undefined;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((x) => [x, v[x]]));
  });

describe('random editing', () => {
  it('keeps the project sound', { timeout: 60000 }, () => {
    fakeCanvas();
    const names = Object.keys(OPS);
    for (let seed = 1; seed <= 6; seed++) {
      const r = seeded(seed);
      newProject('empty');
      const first = canon(S().project);
      for (let i = 0; i < 90; i++) {
        const op = names[Math.floor(r() * names.length)];
        OPS[op](r);
        const { project } = S();
        const at = `seed ${seed} step ${i} ${op}`;
        expect([at, firstBad(project)]).toEqual([at, null]);
        expect([at, firstBad(roadQuery(project.site).geom.lanes.map((l) => l.pts))]).toEqual([at, null]);
        expect([at, canon(parseProject(JSON.stringify(project))) === canon(project)]).toEqual([at, true]);
      }
      const end = canon(S().project);
      let n = 0;
      while (S().past.length && n++ < 500) S().undo();
      expect(canon(S().project)).toBe(first);
      n = 0;
      while (S().future.length && n++ < 500) S().redo();
      expect(canon(S().project)).toBe(end);
    }
  });
});

describe('undo', () => {
  beforeEach(() => newProject('empty'));

  it('has no steps that do nothing', () => {
    addProp('tree-fruit', { x: 30, y: 30 }, 0);
    const id = S().project.site.props[0].id;
    const n = S().past.length;
    updateProp(id, { x: 30 });
    S().update((d) => void d.name);
    expect(S().past.length).toBe(n);
    // a click that begins a drag but moves nothing
    S().checkpoint();
    S().undo();
    expect(S().project.site.props).toHaveLength(0);
  });

  it('stays in the building and on the floor that is being edited', () => {
    addBuilding(TEMPLATES[0].id, { x: 60, y: 0 });
    const id = S().project.buildings[1].id;
    S().editBuilding(id);
    addLevel();
    const top = S().levelIndex;
    expect(top).toBeGreaterThan(0);
    addProp('tree-fruit', { x: 30, y: 30 }, 0);
    S().undo();
    expect([S().project.buildings[S().buildingIndex].id, S().levelIndex]).toEqual([id, top]);
    S().undo();
    expect(S().project.buildings[S().buildingIndex].id).toBe(id);
    expect(S().levelIndex).toBeLessThan(S().project.buildings[1].levels.length);
  });
});

describe('two fingers on the plan', () => {
  it('what the first finger of a pinch placed is taken back, a slow second finger changes nothing', () => {
    newProject('empty');
    const finger = (timeStamp: number) => ({ pointerType: 'touch', timeStamp }) as PointerEvent;
    const touch = new FirstTouch();
    const before = S().project;
    S().setTool({ type: 'furniture', catalogId: 'tree-fruit' });
    let chain = 'none';
    const press = (t: number) => {
      touch.down(finger(t), () => (chain = 'none'));
      addProp('tree-fruit', { x: 30, y: 30 }, 0);
      S().setTool({ type: 'select' });
      chain = 'started';
    };
    press(1000);
    touch.second(finger(1080));
    expect([S().project === before, S().past.length, S().tool.type, chain]).toEqual([true, 0, 'furniture', 'none']);
    press(2000);
    touch.second(finger(3000));
    expect([S().project.site.props.length, S().past.length, chain]).toEqual([1, 1, 'started']);
  });
});
