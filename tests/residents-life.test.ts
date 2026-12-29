import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/catalog';
import { getFurniture } from '../src/catalog';
import { placedBoxes, placedSeats } from '../src/catalog/placed';
import { FAMILIES } from '../src/game/residents/families';
import { gather } from '../src/game/residents/gather';
import { NavGrid } from '../src/game/residents/nav';
import { newMember, useOwn, type OwnMember } from '../src/game/residents/own';
import { useFamily } from '../src/game/residents/store';
import { furnishRoom, guessKinds } from '../src/model/furnish';
import { getGraph, roomAt } from '../src/model/graph';
import { sampleProject } from '../src/model/neighborhood';
import { buildTemplate } from '../src/model/templates';
import { levelElevation, SLAB, type Building } from '../src/model/types';
import { buildArchitecture } from '../src/render3d/buildArchitecture';
import { DEFAULT_LOOK } from '../src/render3d/characterTypes';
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
  const walk = { world, pos: { x: 3, y: 5 }, feetY: levelElevation(b, 0), facing: 0, indoors: true, seat: null, occupation: null, busy: false, nudge(this: { pos: { x: number; y: number } }, dx: number, dy: number) { this.pos.x += dx; this.pos.y += dy; } } as unknown as WalkController;
  let hour = 9;
  const res = new Residents({
    scene: new THREE.Scene(),
    walk,
    hour: () => hour,
    holder: () => undefined,
    screen: () => {},
    closed: () => false,
    unseen: () => false,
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

  it('welcomes the player in the open room, in sight, out of the doorways, wherever the visit starts', () => {
    let starts = 0;
    let places = 0;
    for (const id of ['house-family', 'house-two-storey', 'house-small', 'house-balconies']) {
      const b = house(id, 'rotem');
      const world = worldOf(b);
      const y = levelElevation(b, 0);
      const doors = world.doors.filter((d) => Math.abs(d.y - y) < 1);
      const rooms = getGraph(b.levels[0].walls).rooms;
      const nav = new NavGrid({ x0: -8, y0: -8, x1: 22, y1: 20 }, [
        { y, walls: world.walls.filter((w) => y > w.y0 - 0.15 && y < w.y1 - 0.5), boxes: world.boxes.filter((q) => y < q.y1 - 0.1 && y + 1.4 > q.y0), open: () => true },
      ]);
      nav.fill(0);
      nav.finish([]);
      for (const room of rooms) {
        const cell = nav.nearest(0, room.labelPoint, 2);
        if (cell < 0) continue;
        const me = nav.at(cell);
        for (let k = 0; k < 4; k++) {
          const facing = (k * Math.PI) / 2;
          const at = gather(nav, 0, nav.partOf(cell), { x: me.x, y: me.y, facing }, 5, world.doors);
          starts++;
          places += at.length;
          const pts = at.map((q) => nav.at(q.cell));
          pts.forEach((p, i) => {
            for (const d of doors) expect(Math.hypot(d.center.x - p.x, d.center.y - p.y)).toBeGreaterThanOrEqual(1);
            for (const q of pts.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(0.8);
            expect(Math.hypot(p.x - me.x, p.y - me.y)).toBeGreaterThan(1.3);
            // nothing between them: no wall, no closed door
            for (let t = 0; t <= 1; t += 0.05) {
              const q = { x: me.x + (p.x - me.x) * t, y: me.y + (p.y - me.y) * t };
              for (const d of doors) expect(Math.hypot(d.center.x - q.x, d.center.y - q.y)).toBeGreaterThan(0.4);
              expect(roomAt(getGraph(b.levels[0].walls), q)).toBeTruthy();
            }
            // raised arms touch nothing
            if (at[i].roomy) {
              for (const w of world.walls) {
                if (w.y0 > y + 1) continue;
                const dx = w.b.x - w.a.x;
                const dy = w.b.y - w.a.y;
                const t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / (dx * dx + dy * dy || 1)));
                expect(Math.hypot(p.x - w.a.x - dx * t, p.y - w.a.y - dy * t) - w.half).toBeGreaterThan(0.55);
              }
            }
          });
          if (room.area > 25) expect(at.length, `${id} ${room.area}`).toBe(5);
        }
      }
    }
    expect(starts).toBeGreaterThan(40);
    expect(places / starts).toBeGreaterThan(1);
  });

  it('a big family of one\'s own: everybody but the player is at home', () => {
    const me = { ...DEFAULT_LOOK };
    const members = (['mother', 'father', 'girl', 'me', 'boy', 'girl', 'grandmother', 'grandfather'] as const).reduce<OwnMember[]>((all, r) => [...all, newMember(r, all, me)], []);
    useOwn.setState({ families: [{ id: 'own-big', name: '', icon: '🏡', members, at: 1 }], gone: {} });
    const { b, res } = live('house-family', 'own-big');
    useFamily.setState({ welcome: b.id });
    for (let i = 0; i < 40; i++) res.update(0.05);
    const d = res.debug();
    expect(d.people.map((q) => q.id).sort()).toEqual(members.filter((m) => !m.me).map((m) => m.id).sort());
    for (let i = 0; i < 1500; i++) res.update(0.1);
    expect(new Set(res.debug().people.map((q) => q.doing)).size).toBeGreaterThan(2);
    res.dispose();
    useOwn.setState({ families: [], gone: {} });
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
            // (one above the other in a bunk bed is fine)
            const key = `${q.x.toFixed(2)},${q.y.toFixed(2)},${q.floor},${q.up.toFixed(1)}`;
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
