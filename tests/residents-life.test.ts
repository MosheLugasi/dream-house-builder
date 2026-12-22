import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/catalog';
import { getFurniture } from '../src/catalog';
import { placedBoxes, placedSeats } from '../src/catalog/placed';
import { FAMILIES } from '../src/game/residents/families';
import { useFamily } from '../src/game/residents/store';
import { furnishRoom, guessKinds } from '../src/model/furnish';
import { getGraph } from '../src/model/graph';
import { sampleProject } from '../src/model/neighborhood';
import { buildTemplate } from '../src/model/templates';
import { levelElevation, SLAB, type Building } from '../src/model/types';
import { buildArchitecture } from '../src/render3d/buildArchitecture';
import { Residents } from '../src/render3d/residents/Residents';
import { emptyWorld, seatsOf, type WalkController, type WalkWorld } from '../src/render3d/WalkController';
import { finishes } from '../src/materials/finishes';
import { useStore } from '../src/store/store';

// the bodies and the walls' textures need a browser: only where people are and what they do matters here
vi.mock('../src/render3d/Character', () => ({
  Character: class {
    root = new THREE.Object3D();
    lift = 0;
    stats = { height: 1.6 };
    private pose = 'stand';
    setPose(p: string) {
      this.pose = p;
    }
    getPose() {
      return this.pose;
    }
    headWorld(v: THREE.Vector3) {
      return v.copy(this.root.position);
    }
    setActivity() {}
    setProp() {}
    gesture() {}
    strike() {}
    update() {}
    dispose() {}
  },
}));
const plain = new THREE.MeshStandardMaterial();
vi.spyOn(finishes, 'material').mockImplementation(() => plain);

/** the canvas calls of the sprites, doing nothing */
const ctx = new Proxy({} as Record<string, unknown>, { get: (_, k) => (k === 'measureText' ? (t: string) => ({ width: t.length * 15 }) : () => {}), set: () => true });
const g = globalThis as { document?: unknown };
const withCanvas = () => (g.document = { createElement: () => ({ width: 1, height: 1, getContext: () => ctx }) });
beforeEach(() => {
  withCanvas();
});
afterEach(() => delete g.document);

function house(id: string, family: string): Building {
  const b = buildTemplate(id)!;
  b.x = b.y = b.rotation = 0;
  b.family = family;
  b.levels.forEach((l, li) => {
    l.furniture = l.furniture.filter((f) => getFurniture(f.catalogId)?.stair);
    for (const room of getGraph(l.walls).rooms) {
      const r = furnishRoom(b.levels, li, room, { kinds: guessKinds(l, room), style: 'modern', seed: 7 + room.index, keep: true });
      if (r) l.furniture.push(...r.items);
    }
  });
  return b;
}

/** what Engine#buildWalkWorld makes of one house, without its 3D objects */
function worldOf(b: Building): WalkWorld {
  const world = emptyWorld();
  const floors: WalkWorld['floors'][number] = { levels: [] };
  b.levels.forEach((lvl, i) => {
    const y = levelElevation(b, i);
    const arch = buildArchitecture(lvl, b, { wallsLow: false, ceilings: false, exteriorExtra: 0, topSlab: false, floorHoles: [], ceilingHoles: [] });
    for (const w of arch.colliders) world.walls.push({ ...w, y0: y, y1: y + lvl.height + SLAB });
    for (const d of arch.doors) world.doors.push({ center: d.center, y, anims: d.anims, open: 0 });
    for (const f of lvl.furniture) {
      const def = getFurniture(f.catalogId)!;
      if (def.stair) {
        world.stairs.push({ x: f.x, y: f.y, rotation: f.rotation, w: def.size.w, d: def.size.d, type: def.stair.type, y0: y, y1: y + lvl.height + SLAB });
        continue;
      }
      world.seats.push(...seatsOf(def, f.x, f.y, f.rotation, y, f.elevation, f.id, placedSeats(def, f)));
      const base = def.walkable || def.mount !== 'floor' ? null : { w: def.size.w, d: def.size.d };
      for (const q of placedBoxes(def, f, base)) {
        const c = Math.cos(f.rotation);
        const s = Math.sin(f.rotation);
        world.boxes.push({ id: f.id, x: f.x + q.x * c - q.z * s, y: f.y + q.x * s + q.z * c, hw: q.w / 2, hd: q.d / 2, rotation: f.rotation, y0: y + f.elevation, y1: y + f.elevation + q.h });
      }
    }
    floors.levels.push({ y, rooms: getGraph(lvl.walls).rooms.map((r) => r.polygon) });
  });
  world.floors.push(floors);
  return world;
}

function live(templateId: string, family: string) {
  const b = house(templateId, family);
  const p = sampleProject();
  p.buildings = [b];
  p.site.props = [];
  useStore.setState({ project: p, buildingIndex: 0 });
  const world = worldOf(b);
  const walk = { world, pos: { x: 3, y: 5 }, feetY: levelElevation(b, 0), facing: 0, indoors: true, seat: null, occupation: null } as unknown as WalkController;
  let hour = 9;
  const res = new Residents({
    scene: new THREE.Scene(),
    walk,
    hour: () => hour,
    holder: () => undefined,
    screen: () => {},
    closed: () => false,
    emit: () => {},
  });
  return { b, world, walk, res, at: (h: number) => (hour = h) };
}

describe('a family at home', () => {
  it('moves in, waves hello and gets on with the day', () => {
    const { b, walk, res } = live('house-family', 'alon');
    useFamily.setState({ welcome: b.id });
    for (let i = 0; i < 30; i++) res.update(0.05);
    let d = res.debug();
    expect(d.people.length).toBe(4);
    expect(d.people.every((q) => q.state === 'greet')).toBe(true);
    for (const q of d.people) expect(Math.hypot(q.x - walk.pos.x, q.y - walk.pos.y)).toBeLessThan(4.5);
    expect(useFamily.getState().welcome).toBeNull();
    for (let i = 0; i < 400; i++) res.update(0.05);
    d = res.debug();
    expect(d.people.some((q) => q.state !== 'greet')).toBe(true);
    res.stop();
    expect(res.debug().people.length).toBe(0);
  });

  it.each(FAMILIES.slice(0, 4).map((f) => f.id))('%s: a whole day in a two-storey house without walking through walls', (family) => {
    const { b, world, res, at } = live('house-two-storey', family);
    const seen = new Map<string, Set<string>>();
    const floors = new Set<number>();
    let doors = 0;
    let bad = 0;
    const heights = b.levels.map((_, i) => levelElevation(b, i));
    for (let h = 6; h < 30; h += 0.5) {
      at(h % 24);
      for (let i = 0; i < 120; i++) {
        res.update(0.25);
        if (world.doors.some((q) => q.held)) doors++;
        const d = res.debug();
        const spots = new Map<string, number>();
        for (const q of d.people) {
          expect(Number.isFinite(q.x + q.y + q.h)).toBe(true);
          if (q.doing) (seen.get(q.id) ?? seen.set(q.id, new Set()).get(q.id)!).add(q.doing);
          floors.add(q.floor);
          expect(q.h).toBeGreaterThan(-0.05);
          expect(q.h).toBeLessThan(heights[heights.length - 1] + 0.05);
          if (q.state === 'do') {
            const key = `${q.x.toFixed(2)},${q.y.toFixed(2)},${q.floor}`;
            spots.set(key, (spots.get(key) ?? 0) + 1);
          }
          if (q.state !== 'move') continue;
          // the middle of the body is never inside a wall
          for (const w of world.walls) {
            if (q.h < w.y0 - 0.15 || q.h > w.y1 - 0.5) continue;
            const dx = w.b.x - w.a.x;
            const dy = w.b.y - w.a.y;
            const t = Math.max(0, Math.min(1, ((q.x - w.a.x) * dx + (q.y - w.a.y) * dy) / (dx * dx + dy * dy || 1)));
            if (Math.hypot(q.x - w.a.x - dx * t, q.y - w.a.y - dy * t) < w.half) bad++;
          }
        }
        expect([...spots].filter(([, n]) => n > 1).map(([k]) => `${k}: ${d.people.map((q) => `${q.id} ${q.doing}`).join(', ')}`)).toEqual([]);
      }
    }
    expect(bad).toBe(0);
    expect(doors).toBeGreaterThan(5);
    expect(floors.size).toBe(2);
    for (const s of seen.values()) expect(s.size, [...s].join()).toBeGreaterThan(2);
    expect([...seen.values()].some((s) => s.has('sleep'))).toBe(true);
    res.dispose();
  });
});
