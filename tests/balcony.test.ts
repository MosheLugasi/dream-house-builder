import '../src/store/store'; // the store builds the starter project at import time (import order, see minigame tests)
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parseProject } from '../src/io/storage';
import {
  BALCONY_STYLES,
  applyDoorPlan,
  balconyAt,
  balconyAtCursor,
  balconyDoorPlan,
  balconyProblem,
  balconyShape,
  balconyWalk,
  clampBalcony,
  convexOverlap,
  railingChains,
  sanitizeBalconies,
  snapToExteriorWall,
  wallFrame,
} from '../src/model/balcony';
import { polygonArea } from '../src/model/geom';
import { sampleProject } from '../src/model/neighborhood';
import { buildTemplate } from '../src/model/templates';
import type { Balcony, Building, Level, Opening, Wall } from '../src/model/types';
import { BalconyLayer, buildBalcony } from '../src/render3d/buildBalcony';
import { addBalcony, updateBalcony } from '../src/store/balconyActions';
import { currentLevel, useStore } from '../src/store/store';
import { balconyHandlePatch, movedBalcony } from '../src/editor2d/balconyPlan';

const T = 0.25;
let n = 0;
const wall = (ax: number, ay: number, bx: number, by: number, thickness = T): Wall => ({ id: `w${n++}`, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness });

/** A 8 x 5 box (walls run clockwise: top, right, bottom, left) with an inner wall at x = 5. */
function box(): { level: Level; top: Wall; right: Wall; bottom: Wall; left: Wall; inner: Wall } {
  const top = wall(0, 0, 8, 0);
  const right = wall(8, 0, 8, 5);
  const bottom = wall(8, 5, 0, 5);
  const left = wall(0, 5, 0, 0);
  const inner = wall(5, 0, 5, 5, 0.12);
  const level: Level = { id: 'l', name: 'l', height: 2.7, walls: [top, right, bottom, left, inner], openings: [], furniture: [], roomStyles: [] };
  return { level, top, right, bottom, left, inner };
}

const bal = (wallId: string, style: string, offset: number, width: number, depth: number, extra: Partial<Balcony> = {}): Balcony => ({
  id: `b${n++}`,
  wallId,
  style,
  offset,
  width,
  depth,
  ...extra,
});

const win = (wallId: string, offset: number, width = 1.2): Opening => ({ id: `o${n++}`, wallId, type: 'window', style: 'window-standard', offset, width, height: 1.2, sill: 0.9 });

describe('balcony geometry', () => {
  it('finds the outdoor side and the usable stretch of an exterior wall', () => {
    const { level, bottom, inner } = box();
    const f = wallFrame(level, bottom.id, 3)!;
    expect(f.out.y).toBeCloseTo(1); // the bottom wall's outdoors is +y
    expect(f.uMin).toBeCloseTo(-T / 2);
    expect(f.uMax).toBeCloseTo(8 + T / 2);
    expect(f.cornerA).toBeTruthy();
    expect(f.cornerB).toBeTruthy();
    // an inner wall has no outside
    expect(wallFrame(level, inner.id, 2.5)).toBeNull();
  });

  it('builds the outline outside the wall face', () => {
    const { level, bottom } = box();
    const b = bal(bottom.id, 'glass', 4, 3, 1.5);
    const s = balconyShape(level, b)!;
    expect(Math.abs(polygonArea(s.poly))).toBeCloseTo(4.5);
    for (const p of s.poly) expect(p.y).toBeGreaterThanOrEqual(5 + T / 2 - 1e-9);
    // railings on the three open sides, starting and ending on the wall face
    const chains = railingChains(s, 0.05);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toHaveLength(4);
    expect(chains[0][0].y).toBeCloseTo(5 + T / 2);
    expect(chains[0][3].y).toBeCloseTo(5 + T / 2);
    expect(balconyAt({ ...level, balconies: [b] }, { x: 4, y: 6 })?.id).toBe(b.id);
    expect(balconyAt({ ...level, balconies: [b] }, { x: 4, y: 4 })).toBeNull();
  });

  it('wraps a corner balcony around the building corner', () => {
    const { level, bottom } = box();
    // bottom runs from x = 8 to x = 0: its end b is the corner at x = 0
    const b = bal(bottom.id, 'wrap', 6.5, 3, 1.4, { wrap: { end: 'b', length: 2 } });
    const s = balconyShape(level, b)!;
    expect(s.wrap).toBeTruthy();
    expect(s.poly).toHaveLength(6);
    expect(s.pieces).toHaveLength(2);
    expect(s.u1).toBeCloseTo(8 + T / 2);
    expect(Math.abs(polygonArea(s.poly))).toBeCloseTo(3 * 1.4 + (2 + 1.4) * 1.4, 5);
    // wall face, two outer corners, the end of the leg, back on the other wall's face
    expect(railingChains(s, 0.05)[0]).toHaveLength(5);
  });

  it('snaps to exterior walls only, approached from outdoors', () => {
    const { level, bottom, top } = box();
    const s = snapToExteriorWall(level, { x: 3, y: 5.6 }, 1.5)!;
    expect(s.wallId).toBe(bottom.id);
    expect(s.u).toBeCloseTo(5);
    expect(snapToExteriorWall(level, { x: 3, y: -0.5 }, 1.5)!.wallId).toBe(top.id);
    // next to the inner wall, inside the house: the inner wall is never a balcony's wall
    const inside = snapToExteriorWall(level, { x: 5.2, y: 2.5 }, 0.5);
    expect(inside === null || inside.wallId !== level.walls[4].id).toBe(true);
    expect(snapToExteriorWall(level, { x: 3, y: 9 }, 1.5)).toBeNull();
  });

  it('places a balcony at the cursor, or along a drag, snapped to 5 cm', () => {
    const { level, bottom } = box();
    const click = balconyAtCursor(level, 'modern', { x: 3.02, y: 5.5 }, 1.5)!;
    expect(click.wallId).toBe(bottom.id);
    expect(click.offset).toBeCloseTo(5.0);
    expect(click.width).toBeCloseTo(2.8);
    const drag = balconyAtCursor(level, 'modern', { x: 6.0, y: 5.4 }, 1.5, { x: 1.0, y: 5.4 })!;
    expect(drag.width).toBeCloseTo(5);
    expect(drag.offset).toBeCloseTo(4.5);
    // a Juliet balcony centres on the window it is clicked next to
    level.openings.push(win(bottom.id, 2.0));
    const j = balconyAtCursor(level, 'juliet', { x: 6.2, y: 5.4 }, 1.5)!;
    expect(j.offset).toBeCloseTo(2.0);
    expect(j.width).toBeCloseTo(1.4);
    // a corner style goes to the nearest corner
    const w = balconyAtCursor(level, 'wrap', { x: 1.0, y: 5.6 }, 1.5)!;
    expect(w.wrap?.end).toBe('b');
  });

  it('clamps the size to the style and the wall', () => {
    const { level, bottom } = box();
    const c = clampBalcony(level, bal(bottom.id, 'classic', 4, 20, 9));
    expect(c.depth).toBe(2); // classic: at most 2 m deep
    expect(c.width).toBeCloseTo(8 + T);
    expect(c.offset).toBeCloseTo(4);
    const j = clampBalcony(level, bal(bottom.id, 'juliet', 4, 1.5, 0.05));
    expect(j.depth).toBe(0.2);
  });

  it('refuses overlaps and walls in the way, accepts neighbours that only touch', () => {
    const { level, bottom, right } = box();
    const a = bal(bottom.id, 'glass', 2, 3, 1.5);
    level.balconies = [a];
    expect(balconyProblem(level, a)).toBeNull();
    expect(balconyProblem(level, bal(bottom.id, 'glass', 4, 2, 1.5))).toMatch(/מרפסת אחרת/);
    // touching edge to edge is fine
    expect(balconyProblem(level, bal(bottom.id, 'glass', 4.5, 2, 1.5))).toBeNull();
    // a wall sticking out of the house
    level.walls = [...level.walls, wall(8, 3, 10, 3)];
    expect(balconyProblem(level, bal(right.id, 'glass', 3.5, 2, 1.5))).toMatch(/קיר/);
    expect(balconyProblem(level, bal('nope', 'glass', 3, 2, 1))).toMatch(/קיר חיצוני/);
    expect(convexOverlap([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 1, y: 1 }])).toBe(false);
  });

  it('gives walking decks, railings and planters; a Juliet balcony is not walkable', () => {
    const { level, bottom, top } = box();
    level.balconies = [bal(bottom.id, 'wood', 3, 3, 1.6), bal(top.id, 'juliet', 3, 1.6, 0.3)];
    const w = balconyWalk(level);
    expect(w.floors).toHaveLength(1);
    // the deck reaches back into the wall so that it meets the room
    expect(Math.min(...w.floors[0].map((p) => p.y))).toBeCloseTo(5);
    expect(w.rails.length).toBe(6);
    for (const r of w.rails) expect(r.height).toBeGreaterThanOrEqual(1);
    expect(w.boxes.length).toBeGreaterThan(0);
  });
});

describe('balcony doors', () => {
  it('turns the window in front into a door', () => {
    const { level, bottom } = box();
    // (the inner wall meets the bottom wall at u = 3: keep away from it)
    const w = win(bottom.id, 6, 2);
    level.openings.push(w);
    const b = bal(bottom.id, 'glass', 6, 3, 1.5);
    const plan = balconyDoorPlan(level, b);
    expect(plan.kind).toBe('convert');
    applyDoorPlan(level, plan);
    expect(level.openings[0]).toMatchObject({ type: 'door', style: 'door-sliding-glass', sill: 0 });
    expect(balconyDoorPlan(level, b).kind).toBe('exists');
  });

  it('adds French doors that open into the room for narrow balconies', () => {
    const { level, top } = box();
    const b = bal(top.id, 'juliet', 2.5, 1.7, 0.3);
    const plan = balconyDoorPlan(level, b);
    expect(plan.kind).toBe('add');
    if (plan.kind !== 'add') return;
    expect(plan.opening.style).toBe('door-french');
    // top wall: outdoors is -y = the -perp side, so the leaves swing to +perp (into the room) unflipped
    expect(plan.opening.flipV).toBe(false);
  });

  it('keeps new doors off inner walls meeting the wall', () => {
    const { level, top } = box();
    // the inner wall meets the top wall at x = 5: a door centred there would cut it, a narrower one fits beside
    const b = bal(top.id, 'modern', 5, 3, 1.4);
    const plan = balconyDoorPlan(level, b);
    expect(plan.kind).toBe('add');
    if (plan.kind !== 'add') return;
    expect(plan.opening.style).toBe('door-wood');
    expect(Math.abs(plan.opening.offset - 5)).toBeGreaterThanOrEqual(plan.opening.width / 2 + 0.06);
  });
});

describe('balconies in the editor', () => {
  it('adds a balcony and its door as one undo step', () => {
    const st = useStore.getState();
    const { level, bottom } = box();
    st.update((d) => {
      d.buildings[0].levels.push(level);
    });
    useStore.setState({ buildingIndex: 0, levelIndex: d0().length - 1 });
    const id = addBalcony({ wallId: bottom.id, style: 'glass', offset: 6, width: 3, depth: 1.5 })!;
    expect(id).toBeTruthy();
    let lvl = currentLevel(useStore.getState().project, useStore.getState().levelIndex);
    expect(lvl.balconies).toHaveLength(1);
    expect(lvl.openings.some((o) => o.type === 'door')).toBe(true);
    // an overlapping one is refused
    expect(addBalcony({ wallId: bottom.id, style: 'glass', offset: 4, width: 3, depth: 1.5 })).toBeNull();
    // a change that leaves the wall is refused; one that fits is applied
    expect(updateBalcony(id, { depth: 2, offset: 30, width: 40, wallId: 'nope' })).toBe(false);
    expect(updateBalcony(id, { offset: 6.2 })).toBe(true);
    useStore.getState().undo();
    useStore.getState().undo();
    lvl = currentLevel(useStore.getState().project, useStore.getState().levelIndex);
    expect(lvl.balconies ?? []).toHaveLength(0);
    expect(lvl.openings).toHaveLength(0);
    useStore.getState().redo();
    lvl = currentLevel(useStore.getState().project, useStore.getState().levelIndex);
    expect(lvl.balconies).toHaveLength(1);
    expect(lvl.openings).toHaveLength(1);
  });

  it('resizes with handles and moves along the wall or to another wall', () => {
    const { level, bottom, left } = box();
    const b = bal(bottom.id, 'glass', 4, 2, 1.5);
    level.balconies = [b];
    const s = balconyShape(level, b)!;
    expect(balconyHandlePatch(s, 'depth', { x: 4, y: 5 + T / 2 + 2.33 }, 0.05).depth).toBeCloseTo(2.35);
    const end = balconyHandlePatch(s, 'end1', { x: 1.0, y: 6 }, 0.05);
    // the wall runs from x = 8 to 0: end1 is at its x = 0 side
    expect(end.width).toBeCloseTo(4);
    expect(end.offset).toBeCloseTo(5);
    const along = movedBalcony(level, s, { x: 2.0, y: 6 }, 0, 1.5, 0.05)!;
    expect(along.sameWall).toBe(true);
    expect(along.balcony.offset).toBeCloseTo(6);
    const other = movedBalcony(level, s, { x: -0.6, y: 2 }, 0, 1.5, 0.05)!;
    expect(other.sameWall).toBe(false);
    expect(other.balcony.wallId).toBe(left.id);
  });
});

function d0(): Level[] {
  return useStore.getState().project.buildings[0].levels;
}

describe('balconies in saved files and samples', () => {
  it('cleans what it reads', () => {
    const { level, bottom } = box();
    const list = [
      bal(bottom.id, 'glass', 3, 2, 1.2, { railing: 'nonsense' as never, side: 3 as never }),
      bal('missing-wall', 'glass', 3, 2, 1.2),
      { id: 'x', wallId: bottom.id, style: 'glass', offset: 'a', width: 1, depth: 1 },
      null,
    ];
    const out = sanitizeBalconies(list, level.walls)!;
    expect(out).toHaveLength(1);
    expect(out[0].railing).toBeUndefined();
    expect(out[0].side).toBeUndefined();
    expect(sanitizeBalconies('oops', level.walls)).toBeUndefined();
    expect(sanitizeBalconies([], level.walls)).toBeUndefined();
  });

  it('keeps balconies through save and load; files without them stay valid', () => {
    const p = sampleProject();
    const villa = p.buildings.find((b) => b.name === 'וילה עם מרפסות')!;
    expect(villa).toBeTruthy();
    const back = parseProject(JSON.stringify(p));
    expect(back).toEqual(p);
    const old = JSON.parse(JSON.stringify(p));
    for (const b of old.buildings) for (const l of b.levels) delete l.balconies;
    const parsed = parseProject(JSON.stringify(old));
    expect(parsed.buildings.every((b) => b.levels.every((l) => l.balconies === undefined))).toBe(true);
  });

  it('ships templates whose balconies fit and have a way out', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const villa = buildTemplate('house-balconies')!;
    const two = buildTemplate('house-two-storey')!;
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    const styles = new Set<string>();
    for (const b of [villa, two]) {
      b.levels.forEach((lvl) => {
        for (const bc of lvl.balconies ?? []) {
          styles.add(bc.style);
          expect(balconyProblem(lvl, bc), `${b.name}: ${bc.style}`).toBeNull();
          expect(balconyDoorPlan(lvl, bc).kind, `${b.name}: ${bc.style}`).toBe('exists');
        }
      });
    }
    expect(styles.size).toBeGreaterThanOrEqual(7);
    // the upper floors have balconies
    expect(villa.levels[1].balconies?.length).toBeGreaterThan(0);
    expect(villa.levels[2].balconies?.length).toBeGreaterThan(0);
    expect(two.levels[1].balconies?.length).toBe(2);
  });
});

describe('balconies in 3D (no DOM)', () => {
  const finite = (obj: THREE.Object3D) => {
    let meshes = 0;
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) throw new Error(`NaN in ${m.name}`);
    });
    return meshes;
  };

  it('builds every style', () => {
    for (const style of BALCONY_STYLES) {
      const { level, bottom } = box();
      const b = clampBalcony(level, bal(bottom.id, style.id, 4, style.width, style.depth));
      const wrapped = style.wrap ? { ...b, wrap: { end: 'b' as const, length: style.wrap }, offset: 6 } : b;
      const shape = balconyShape(level, wrapped)!;
      expect(shape, style.id).toBeTruthy();
      const g = buildBalcony(shape, { elevation: 3.04, levelHeight: 2.7, canopy: { height: 2.64, from: 0 }, low: false }, 'stucco-white');
      expect(finite(g), style.id).toBeGreaterThanOrEqual(2);
      const box3 = new THREE.Box3().setFromObject(g);
      // it hangs outside the wall (plan +y = 3D +z) and does not reach far below the floor
      if (style.wrap) expect(box3.min.x, style.id).toBeLessThan(-1.2); // around the corner, outside the left wall
      else expect(box3.min.z, style.id).toBeGreaterThan(5 + T / 2 - 0.25);
      expect(box3.min.y, style.id).toBeGreaterThan(-3.2);
    }
  });

  it('syncs a building layer per storey and disposes it', () => {
    const villa: Building = buildTemplate('house-balconies')!;
    let total = 0;
    villa.levels.forEach((_, i) => {
      const layer = new BalconyLayer(`test:${i}`);
      expect(layer.sync(villa, i, false)).toBe(true);
      // the same input does not rebuild
      expect(layer.sync(villa, i, false)).toBe(false);
      total += layer.objects.size;
      layer.dispose();
    });
    expect(total).toBe(villa.levels.reduce((s, l) => s + (l.balconies?.length ?? 0), 0));
  });
});
