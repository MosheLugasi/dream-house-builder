import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { FURNITURE, itemSize } from '../src/catalog';
import { placedBoxes, placedSeats } from '../src/catalog/placed';
import type { FurnitureDef } from '../src/catalog/types';
import type { FurnitureItem, Vec2 } from '../src/model/types';
import { Interactions } from '../src/render3d/Interactions';
import { ItemLayer } from '../src/render3d/ItemLayer';
import { collideCircle, emptyWorld, RADIUS, seatsOf, WalkController, type WalkWorld } from '../src/render3d/WalkController';
import { collisionFootprint } from '../src/store/actions';
import { fakeCanvas } from './helpers/roadDrive';

/** what the tests look at inside `Interactions` */
interface Inside {
  insts: Map<string, { act: Map<string, unknown> }>;
  choicesFor(inst: unknown, dist: number): Array<{ id: string; label: string; icon: string; run(): void }>;
  footDist(inst: unknown, p: { x: number; y: number }): number;
}

/** One item alone on a lawn, with somebody walking around it. */
function alone(def: FurnitureDef) {
  const item: FurnitureItem = { id: 'it', catalogId: def.id, x: 0, y: 0, rotation: 0, elevation: def.elevation ?? 0, colors: {} };
  const scene = new THREE.Scene();
  const interactions = new Interactions(scene);
  const layer = new ItemLayer();
  layer.sync([item], { levelHeight: 2.7, rise: 3, lights: false });
  const holder = layer.entries.get('it')!.holder;
  holder.updateWorldMatrix(true, true);
  scene.add(holder);
  const body = (holder.userData.body ?? holder.children[0]) as THREE.Object3D;
  interactions.register(item, def, holder, body, null);
  const room = [{ x: -60, y: -60 }, { x: 60, y: -60 }, { x: 60, y: 60 }, { x: -60, y: 60 }];
  const world: WalkWorld = { ...emptyWorld(), floors: [{ levels: [{ y: 0, rooms: [room] }] }] as unknown as WalkWorld['floors'] };
  if (!def.actions?.some((a) => a.kind === 'ball' || a.kind === 'pet'))
    for (const b of placedBoxes(def, item, collisionFootprint(def), body.userData.anchors))
      world.boxes.push({ id: 'it', x: b.x, y: b.z, hw: b.w / 2, hd: b.d / 2, rotation: 0, y0: item.elevation, y1: item.elevation + b.h });
  const walk = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
  walk.world = world;
  interactions.enterWalk(walk, world);
  const inside = interactions as unknown as Inside;
  const inst = inside.insts.get('it')!;
  const size = itemSize(def, item);
  /** everything offered around the item, each with a place where it is */
  const offered = () => {
    const out = new Map<string, { x: number; y: number }>();
    const step = Math.max(0.2, Math.min(size.w, size.d) / 8);
    for (let x = -size.w / 2 - 1; x <= size.w / 2 + 1; x += step)
      for (let y = -size.d / 2 - 1; y <= size.d / 2 + 1; y += step) {
        const q = { x, y };
        const push = collideCircle(world, q, RADIUS, 0);
        if (Math.hypot(push.x, push.y) > 0.25) continue; // (nobody stands inside it)
        walk.pos.x = q.x;
        walk.pos.y = q.y;
        for (const c of inside.choicesFor(inst, inside.footDist(inst, walk.pos))) if (!out.has(c.id)) out.set(c.id, { x: q.x, y: q.y });
      }
    return out;
  };
  return { interactions, inside, inst, walk, scene, offered };
}

const ACTIVE = FURNITURE.filter((d) => d.actions?.length || d.ride);
/** the button of a kind of action, where it is not called like the kind */
const BUTTON: Record<string, string> = { computer: 'pc' };

describe('what one can do with the items (walk mode)', () => {
  beforeAll(() => fakeCanvas());

  it('every action can be reached: its button shows up somewhere around the item', () => {
    const dead: string[] = [];
    for (const def of ACTIVE) {
      const { inst, offered } = alone(def);
      const got = offered();
      for (const kind of [...inst.act.keys(), ...(def.ride ? ['ride'] : [])]) {
        if (kind === 'clock') continue; // (it only shows the time)
        if (!got.has(`it:${BUTTON[kind] ?? kind}`)) dead.push(`${def.id}: ${kind}`);
      }
    }
    expect(dead).toEqual([]);
  }, 60_000);

  it('every action runs, has a Hebrew button, and lets the player go again', () => {
    const wrong: string[] = [];
    let run = 0;
    for (const def of ACTIVE) {
      const { interactions, inside, inst, walk, scene, offered } = alone(def);
      const step = (seconds: number) => {
        for (let k = 0; k < seconds * 20; k++) {
          walk.update(0.05);
          interactions.update(0.05, null);
        }
      };
      for (const [id, at] of offered()) {
        walk.teleport(at, 0, 0);
        const c = inside.choicesFor(inst, inside.footDist(inst, walk.pos)).find((x) => x.id === id);
        if (!c) continue; // (an earlier action has changed the item: a finished puzzle, an open door)
        if (!c.icon || !/[א-ת]/.test(c.label) || /undefined|null|NaN/.test(c.label)) wrong.push(`${def.id}: label "${c.label}"`);
        try {
          c.run();
          run++;
          step(1.5);
          if (walk.occupation) walk.release();
          if (walk.seat) walk.standUp();
          step(1);
        } catch (e) {
          wrong.push(`${def.id}: ${id}: ${String(e)}`);
        }
        if (walk.occupation || walk.seat) wrong.push(`${def.id}: ${id}: still busy`);
        if (!Number.isFinite(walk.pos.x + walk.pos.y + walk.feetY)) wrong.push(`${def.id}: ${id}: the player is nowhere`);
      }
      scene.traverse((o) => {
        if (![o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.w, o.scale.x].every(Number.isFinite)) wrong.push(`${def.id}: ${o.name} is nowhere`);
      });
    }
    expect([...new Set(wrong)]).toEqual([]);
    expect(run).toBeGreaterThan(300);
  }, 120_000);

  it('both beds of a bunk bed can be chosen', () => {
    const def = FURNITURE.find((d) => d.id === 'bunk-bed')!;
    const { interactions, walk } = alone(def);
    walk.world.seats = seatsOf(def, 0, 0, 0, 0, 0, 'it');
    const heights = ['למטה', 'למעלה'].map((where) => {
      walk.teleport({ x: 0.95, y: 0.1 }, 0, 0);
      const c = (interactions as unknown as { buildChoices(): Array<{ label: string; run(): void }> }).buildChoices().find((x) => x.label.includes(`לשכב ${where}`));
      c?.run();
      const h = walk.seat?.height ?? 0;
      walk.standUp();
      return h;
    });
    expect(heights[0]).toBeGreaterThan(0.3);
    expect(heights[1]).toBeGreaterThan(heights[0] + 0.6);
  });

  it('getting up from a seat or a bed along a wall never ends behind the wall', () => {
    const wrong = new Set<string>();
    let sat = 0;
    for (const def of FURNITURE) {
      if (def.vehicle || def.ride || !def.seats?.length) continue;
      const { inside, inst, walk } = alone(def);
      const { world } = walk;
      const holder = (inst as unknown as { holder: THREE.Object3D }).holder;
      const seats = seatsOf(def, 0, 0, 0, 0, def.elevation ?? 0, 'it', placedSeats(def, {}, holder.userData.body?.userData.anchors));
      const beds = def.actions?.some((a) => a.kind === 'sleep');
      const W = def.size.w / 2 + 0.1;
      const D = def.size.d / 2 + 0.1;
      const sides = [
        { a: { x: -W, y: -30 }, b: { x: -W, y: 30 }, behind: (p: Vec2) => p.x < -W },
        { a: { x: W, y: -30 }, b: { x: W, y: 30 }, behind: (p: Vec2) => p.x > W },
        { a: { x: -30, y: -D }, b: { x: 30, y: -D }, behind: (p: Vec2) => p.y < -D },
      ];
      for (const side of sides) {
        world.walls = [{ a: side.a, b: side.b, half: 0.1, y0: 0, y1: 2.8 }];
        for (const s of seats) {
          // somewhere on this side of the wall from where the seat is in reach
          const from: Vec2 | undefined = Array.from({ length: 240 }, (_, k) => ({ x: s.pos.x + Math.cos(k / 6.4) * (0.4 + k / 160), y: s.pos.y + Math.sin(k / 6.4) * (0.4 + k / 160) })).find((p) => {
            const push = collideCircle(world, { ...p }, RADIUS, 0);
            return !side.behind(p) && Math.hypot(push.x, push.y) < 0.01;
          });
          if (!from) continue; // (the back rows of a grandstand)
          const up = (what: string) => {
            sat++;
            if (side.behind(walk.pos)) wrong.add(`${def.id}: ${what} behind the wall`);
            const push = collideCircle(world, { ...walk.pos }, RADIUS, 0);
            if (Math.hypot(push.x, push.y) > 0.06) wrong.add(`${def.id}: ${what} inside something`);
          };
          walk.pos = { ...from };
          walk.sitOn(s);
          walk.standUp();
          up('up from the seat');
          if (!beds) continue;
          walk.pos = { ...from };
          const sleep = inside.choicesFor(inst, inside.footDist(inst, walk.pos)).find((c) => c.id === 'it:sleep');
          if (!sleep) continue;
          sleep.run();
          for (let k = 0; k < 10; k++) walk.update(0.05);
          walk.release();
          up('awake');
        }
      }
    }
    expect([...wrong]).toEqual([]);
    expect(sat).toBeGreaterThan(500);
  }, 60_000);
});
