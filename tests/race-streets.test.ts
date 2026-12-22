import '../src/store/store';
import { describe, expect, it } from 'vitest';
import { buildStreetCircuit, project, speedProfile, type Circuit } from '../src/game/minigames/race/circuit';
import { streetLoop } from '../src/game/minigames/race/streets';
import { roadLocator } from '../src/game/minigames/driving/locate';
import { roadQuery } from '../src/model/roads/query';
import type { RoadKind, StreetNetwork } from '../src/model/roads/types';
import { newProject, useStore } from '../src/store/store';
import { randomStreets } from './helpers/editorFuzz';
import { town } from './helpers/town';
import { costOf } from './helpers/cost';

const OPTS = { target: 640, min: 150, max: 1000 };
const CAR = { vmax: 20, accel: 5.2, brake: 9, grip: 9.5 };

/** a round of streets: corners in order; `bulge` bends every side outwards */
function round(corners: Array<[number, number]>, kind: RoadKind = 'residential', bulge = 0, ring = 0): StreetNetwork {
  const n = corners.length;
  const cx = corners.reduce((s, c) => s + c[0], 0) / n;
  const cy = corners.reduce((s, c) => s + c[1], 0) / n;
  return {
    nodes: corners.map(([x, y], i) => ({ id: `n${i}`, x, y, ...(ring && i === 0 ? { roundabout: ring } : {}) })),
    edges: corners.map(([x, y], i) => {
      const [u, v] = corners[(i + 1) % n];
      const [mx, my] = [(x + u) / 2, (y + v) / 2];
      const l = Math.hypot(mx - cx, my - cy) || 1;
      return { id: `e${i}`, a: `n${i}`, b: `n${(i + 1) % n}`, kind, ...(bulge ? { c1: { x: mx + ((mx - cx) / l) * bulge, y: my + ((my - cy) / l) * bulge } } : {}) };
    }),
  };
}
const SQUARE: Array<[number, number]> = [[0, 0], [130, 0], [130, 110], [0, 110]];

/** a circuit is a closed, even, smooth line on the asphalt with gates in order */
function check(c: Circuit, q: ReturnType<typeof roadQuery>, what: string): void {
  const n = c.xs.length;
  const loc = roadLocator(q);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const d = Math.hypot(c.xs[j] - c.xs[i], c.ys[j] - c.ys[i]);
    expect(d, `${what} step ${i}`).toBeGreaterThan(0.7);
    expect(d, `${what} step ${i}`).toBeLessThan(1.3);
    expect(c.tx[i] * c.tx[j] + c.ty[i] * c.ty[j], `${what} kink at ${i}`).toBeGreaterThan(0.85);
    const hit = loc.surfaceAt(c.xs[i], c.ys[i], 0);
    expect(hit, `${what} at ${c.xs[i].toFixed(0)},${c.ys[i].toFixed(0)}`).toBe('asphalt');
  }
  expect(c.gates.length, what).toBeGreaterThanOrEqual(3);
  expect(c.gates[0].s).toBe(0);
  for (let g = 1; g < c.gates.length; g++) expect(c.gates[g].s).toBeGreaterThan(c.gates[g - 1].s + 8);
  const { lapTime } = speedProfile(c, CAR);
  expect(Number.isFinite(lapTime) && lapTime > 5, what).toBe(true);
}

describe('a race on streets the player has drawn', () => {
  it.each([
    ['a plain block', round(SQUARE)],
    ['curved streets', round(SQUARE, 'residential', 30)],
    ['narrow one-way streets', round(SQUARE, 'oneway', 12)],
    ['avenues with a green middle', round([[0, 0], [190, 0], [190, 160], [0, 160]], 'avenue')],
    ['a roundabout on the way', round(SQUARE, 'residential', 0, 14)],
    ['a small triangle', round([[0, 0], [90, 0], [40, 70]])],
  ])('%s', (what, streets) => {
    const q = roadQuery({ roads: [], streets });
    const at = { x: 60, y: -12 };
    const line = streetLoop(q.geom, at, OPTS)!;
    expect(line).toBeTruthy();
    const c = buildStreetCircuit(line);
    check(c, q, what);
    // it starts near the place asked for, and driving round it is seen as such
    expect(Math.hypot(c.xs[0] - at.x, c.ys[0] - at.y)).toBeLessThan(45);
    expect(project(c, c.xs[40], c.ys[40]).i).toBe(40);
  });

  it('partly on the grid, partly on drawn streets', () => {
    const roads: [number, number][] = [];
    for (let i = 0; i <= 12; i++) roads.push([i, 0]);
    const streets: StreetNetwork = {
      nodes: [{ id: 'a', x: 25, y: 10 }, { id: 'b', x: 30, y: 80 }, { id: 'c', x: 90, y: 70 }, { id: 'd', x: 95, y: 10 }],
      edges: [{ id: 'e', a: 'a', b: 'b', kind: 'residential' }, { id: 'f', a: 'b', b: 'c', kind: 'residential' }, { id: 'g', a: 'd', b: 'c', kind: 'oneway' }],
    };
    const q = roadQuery({ roads, streets });
    const line = streetLoop(q.geom, { x: 60, y: 0 }, OPTS)!;
    expect(line).toBeTruthy();
    check(buildStreetCircuit(line), q, 'mixed');
    // asked for the player's own streets, it begins on one of them
    const own = streetLoop(q.geom, { x: 60, y: 0 }, { ...OPTS, drawn: true })!;
    expect(own.ys[0]).toBeGreaterThan(11);
    check(buildStreetCircuit(own), q, 'mine');
  });

  it('says so when there is no way round', () => {
    const open = round(SQUARE);
    open.edges.pop();
    expect(streetLoop(roadQuery({ roads: [], streets: open }).geom, { x: 0, y: 0 }, OPTS)).toBeNull();
    expect(streetLoop(roadQuery({ roads: [] }).geom, { x: 0, y: 0 }, OPTS)).toBeNull();
  });

  it('whatever was drawn: a sound circuit or none', () => {
    let found = 0;
    for (let seed = 1; seed <= 60; seed++) {
      newProject('empty');
      if (seed > 40) randomStreets(seed);
      const q = roadQuery(seed > 40 ? useStore.getState().project.site : { roads: [], streets: town(seed) });
      let line: ReturnType<typeof streetLoop> = null;
      expect(costOf(() => (line = streetLoop(q.geom, { x: 100, y: 120 }, OPTS)), 1)).toBeLessThan(1500);
      if (!line) continue;
      found++;
      check(buildStreetCircuit(line), q, `seed ${seed}`);
    }
    expect(found).toBeGreaterThan(35);
  }, 60000);
});
