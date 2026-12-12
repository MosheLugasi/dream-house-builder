import { expect, it } from 'vitest';
import * as T from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import { applyImpact, newDamage } from '../src/physics/damage';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';
import { VehicleDamageView } from '../src/render3d/drive/VehicleDamage';
import { emptyWorld, WalkController } from '../src/render3d/WalkController';

it.each(['car-mustang-gt-2022', 'car-superb-2021'])('%s isolates the struck wheel, body panels and mirrors, then repairs', id => {
  const def = getFurniture(id)!;
  const holder = new T.Group();
  const body = def.build({ colors: resolveColors(def) });
  holder.add(body);
  const debris = new T.Group();
  const view = new VehicleDamageView(holder, debris, () => 0);
  const state = newDamage();
  const hit = applyImpact(state, def.size, { x: 1, y: 0.38, z: 1.43, dv: 12 });
  expect(state.wheels[0]).toBeGreaterThan(0.6);
  expect(state.wheels.slice(1)).toEqual([0, 0, 0]);
  const driver = MotorDriver.for(def)!;
  const input = (wheels: number[]) => driver.input({ gas: 1, turn: 0, hand: false },
    { assist: 'realistic', slope: 0, power: 1, pull: 0, ground: null, wheels }, holder, 1 / 60);
  input(state.wheels);
  expect(driver.sim.env.grip[0]).toBeLessThan(driver.sim.env.grip[1]);
  expect(driver.sim.env.rolling[0]).toBeGreaterThan(driver.sim.env.rolling[1]);
  input(newDamage().wheels);
  expect(driver.sim.env.grip[0]).toEqual(driver.sim.env.grip[1]);
  const original = new Map<T.Mesh, T.BufferGeometry>();
  body.traverse(o => { if (o instanceof T.Mesh) original.set(o, o.geometry); });
  view.dent(hit.dent!, 0.8);
  for (let i = 0; i < 30; i++) view.update(1/60);
  let moved = 0;
  for (const [mesh, geo] of original) {
    if (mesh.geometry === geo) continue;
    const p = mesh.geometry.attributes.position, q = geo.attributes.position;
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)-q.getX(i)) > 0.005) moved++;
  }
  expect(moved).toBeGreaterThan(10);
  for (const side of [-1, 1, 1]) view.dropMirror(side, id.includes('mustang') ? 0.565 : 0.884, def.size.w, 0, 0);
  expect(debris.children).toHaveLength(2);
  for (let i = 0; i < 150; i++) view.update(1/60);
  expect(debris.children[0].position.y).toBeCloseTo(0.05);
  view.repair();
  for (let i = 0; i < 120; i++) view.update(1/60);
  expect(debris.children).toHaveLength(0);
  for (const [mesh, geo] of original) expect(mesh.geometry === geo).toBe(true);
});

it('one severe corner collision can detach the front bumper, a roof hit spares the hub', () => {
  const state = newDamage(), size = { w: 2, h: 1.5, d: 4 };
  applyImpact(state, size, {x: 1, y: 1.4, z: 1.2, dv: 14});
  expect(state.wheels).toEqual([0, 0, 0, 0]);
  expect(applyImpact(state, size, {x: 0.68, y: 0.4, z: 2, dv: 14}).bumperOff).toBe(true);
});

it('plants the hands on the rail as the player rises', () => {
  const w = new WalkController(new T.PerspectiveCamera(), {} as HTMLElement);
  w.world = emptyWorld();
  w.world.boxes.push({ id: 'rail', climbable: true, x: 0, y: 0.48, hw: 1, hd: 0.07, y0: 0, y1: 1.48, rotation: 0 });
  w.jump();
  for (let i = 0; i < 65; i++) {
    const frame = w.occupation!.frame(0.02)!;
    const a = frame.action!;
    if (a.kind !== 'cross') throw Error('expected rail targets');
    expect(a.railZ + frame.y).toBeCloseTo(0.48);
    expect(a.railY + frame.lift!).toBeCloseTo(1.48);
    w.character.lift = frame.lift!;
    w.character.update(0.02, 0, { action: a });
    if (i === 18) {
      const hand = w.character.handWorld();
      expect(Math.abs(hand.y - 1.48)).toBeLessThan(0.1);
      expect(Math.abs(hand.z + frame.y - 0.48)).toBeLessThan(0.1);
    }
  }
});

it.each([3.4, 5, 7])('landing speed %s selects normal, stumble or fall and returns control', impact => {
  const w = new WalkController(new T.PerspectiveCamera(), {} as HTMLElement);
  w.world = emptyWorld();
  w['vy'] = -impact;
  w['landWalker']();
  if (impact < 4) return expect(w.occupation).toBeNull();
  const a = w.occupation!.frame(0.1)!.action!;
  expect(a.kind === 'balance' && a.fall).toBe(impact > 6);
  for (let i = 0; i < 120; i++) w.update(1/60);
  expect(w.occupation).toBeNull();
  expect(w.character.lift).toBe(0);
});

it('only a sudden reversal at running speed causes a full slip on ice', () => {
  const w = new WalkController(new T.PerspectiveCamera(), {} as HTMLElement);
  w.world = emptyWorld();
  w.groundKind = () => 'ice';
  w['keys'].add('KeyW');
  w['keys'].add('ShiftLeft');
  for (let i = 0; i < 80; i++) w.update(1/60);
  expect(w.occupation).toBeNull();
  w['keys'].delete('KeyW');
  w['keys'].add('KeyS');
  w.update(1/60);
  expect(w.occupation?.frame(0.1)?.action).toMatchObject({ kind: 'balance', fall: true });
  for (let i = 0; i < 120; i++) {
    w.update(1/60);
    if (i === 40) {
      expect(Math.abs(w.character.handWorld().y)).toBeLessThan(0.08);
      expect(w.character.headWorld().y).toBeLessThan(0.8);
    }
  }
  expect(w.occupation).toBeNull();
});
