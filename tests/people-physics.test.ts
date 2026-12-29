import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ELBOW, Nerves } from '../src/render3d/drive/nerves';
import type { Mover } from '../src/render3d/drive/dodge';
import { emptyWorld, WalkController } from '../src/render3d/WalkController';
import { crash, makeWorld } from './crashKit';

const DT = 1 / 60;
const step = { x: 0, y: 0 };

/** a car at `speed` comes straight at somebody who stands `off` metres beside its middle line */
function pass(speed: number, from: number, off = 0.3) {
  const n = new Nerves();
  const p = { x: off, y: 0 };
  const car: Mover = { x: 0, y: -from, heading: 0, speed, hw: 0.9, hd: 2.1 };
  const seen = { over: 0, stagger: false, fall: false, longest: 0, busy: 0 };
  for (let i = 0; i < 60 * 8; i++) {
    car.y += speed * DT;
    const before = { ...p };
    n.update(p, DT);
    if (n.shy(p, car, DT, step)) {
      p.x += step.x;
      p.y += step.y;
    }
    if (Math.abs(p.x - car.x) < car.hw && Math.abs(p.y - car.y) < car.hd) seen.over++;
    seen.longest = Math.max(seen.longest, Math.hypot(p.x - before.x, p.y - before.y));
    if (n.action?.kind === 'balance') n.action.fall ? (seen.fall = true) : (seen.stagger = true);
    if (n.busy) seen.busy += DT;
  }
  return { ...seen, still: !n.busy };
}

describe('people in the street', () => {
  it('step aside in good time without a fuss', () => {
    const r = pass(8, 25);
    expect(r).toMatchObject({ over: 0, fall: false, stagger: false, still: true });
    expect(r.longest).toBeLessThan(0.09); // (a quick step, no jump cut)
  });
  it('stagger when it was close, get over it, and are never run over', () => {
    const close = pass(14, 9);
    expect(close.over).toBe(0);
    expect(close.stagger || close.fall).toBe(true);
    expect(close.still).toBe(true);
    expect(close.busy).toBeLessThan(3);
    const hit = pass(12, 2.5);
    expect(hit.fall).toBe(true); // bumped: sits down and gets up again
    expect(hit.over).toBeLessThan(2);
    expect(hit.still).toBe(true);
  });
  it('are no ghosts: a walker gets past them, a runner makes them stagger', () => {
    for (const [speed, staggers] of [[1.6, false], [3.8, true]] as const) {
      const n = new Nerves();
      const me = { x: 0, y: -2 };
      const p = { x: 0.05, y: 0 };
      let shaken = false;
      let near = Infinity;
      for (let i = 0; i < 60 * 4; i++) {
        me.y += speed * DT;
        n.update(p, DT);
        const back = n.bump(p, me, { x: 0, y: speed }, DT);
        if (back) {
          me.x += back.x;
          me.y += back.y;
        }
        near = Math.min(near, Math.hypot(me.x - p.x, me.y - p.y));
        shaken ||= !!n.action;
      }
      expect(shaken).toBe(staggers);
      expect(near).toBeGreaterThan(ELBOW * 0.55);
      expect(me.y).toBeGreaterThan(speed * 4 * 0.6 - 2); // not stopped by them
    }
  });
});

describe('the walker', () => {
  const walker = () => {
    const w = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
    w.world = emptyWorld();
    w.teleport({ x: 0, y: 0 });
    return w;
  };
  const run = (w: WalkController, seconds: number, dt = DT) => {
    for (let t = 0; t < seconds - 1e-6; t += dt) w.update(dt);
  };
  it('needs a moment to reach its speed, to stop and to turn round', () => {
    const w = walker();
    w.setVirtualKey('ShiftLeft', true);
    w.setVirtualKey('KeyW', true);
    run(w, 0.1);
    expect(Math.hypot(w.velocity.x, w.velocity.y)).toBeLessThan(2); // (a person: ~0.4–0.7 s to a run)
    run(w, 0.5);
    const top = Math.hypot(w.velocity.x, w.velocity.y);
    expect(top).toBeCloseTo(3.8, 1);
    const from = { ...w.pos };
    w.setVirtualKey('KeyW', false);
    run(w, 1);
    const slid = Math.hypot(w.pos.x - from.x, w.pos.y - from.y);
    expect(slid).toBeGreaterThan(0.25); // (was 0: stopped dead)
    expect(slid).toBeLessThan(0.6);
    expect(Math.hypot(w.velocity.x, w.velocity.y)).toBe(0);
    // a stroll stops within a hand's breadth
    w.setVirtualKey('ShiftLeft', false);
    w.setVirtualKey('KeyW', true);
    run(w, 1);
    const at = { ...w.pos };
    w.setVirtualKey('KeyW', false);
    run(w, 0.5);
    expect(Math.hypot(w.pos.x - at.x, w.pos.y - at.y)).toBeLessThan(0.16);
  });
  it('covers the same ground at 25 and at 120 frames a second', () => {
    const way = [25, 120].map((fps) => {
      const w = walker();
      w.setVirtualKey('KeyW', true);
      run(w, 1.2, 1 / fps);
      w.setVirtualKey('KeyW', false);
      run(w, 0.8, 1 / fps);
      return Math.hypot(w.pos.x, w.pos.y);
    });
    expect(Math.abs(way[0] - way[1])).toBeLessThan(0.08);
  });
  it('is slowed by what it shoves along, by its weight', async () => {
    const speeds: number[] = [];
    for (const cat of [null, 'race-cone', 'trash-bin', 'bike-rack']) {
      const k = await makeWorld();
      const w = walker();
      w.physics = k.physics;
      w.world = k.world;
      if (cat) k.place('o', cat, 0, 1.2);
      k.physics.setWorld(k.world);
      run(w, 0.6);
      w.setVirtualKey('KeyW', true);
      run(w, 1.6);
      const a = w.pos.y;
      run(w, 0.5);
      speeds.push((w.pos.y - a) / 0.5);
      k.physics.dispose();
    }
    const [free, cone, bin, rack] = speeds;
    expect(free).toBeCloseTo(1.9, 1);
    expect(cone).toBeGreaterThan(free * 0.9);
    expect(bin).toBeLessThan(cone + 0.02);
    expect(rack).toBeLessThan(free * 0.72); // 35 kg: ~210 N to keep it moving (was: no effort at all)
    expect(rack).toBeGreaterThan(free * 0.3);
  });
});

describe('things on castors, wet streets', () => {
  const slide = async (cat: string, wetness = 0, v0 = 3) => {
    const k = await makeWorld();
    const h = k.place('o', cat, 0, 0);
    k.physics.setWorld(k.world);
    k.physics.wetness = wetness;
    const me = { x: 40, y: 0, z: 40, active: false };
    for (let i = 0; i < 40; i++) k.physics.step(DT, me);
    const rec = (k.physics as unknown as { recs: Map<string, { body: { setLinvel(v: object, w: boolean): void } }> }).recs.get('o')!;
    rec.body.setLinvel({ x: 0, y: 0, z: v0 }, true);
    for (let i = 0; i < 60 * 9; i++) k.physics.step(DT, me);
    const d = Math.hypot(h.position.x, h.position.z);
    k.physics.dispose();
    return d;
  };
  it('a shopping cart rolls on, a bench does not', async () => {
    expect(await slide('street-bench')).toBeLessThan(0.9); // v²/2µg
    expect(await slide('shopping-cart')).toBeGreaterThan(4); // (was 0.7 m)
    expect(await slide('shopping-cart')).toBeLessThan(14);
    expect(await slide('office-chair')).toBeGreaterThan(2);
  });
  it('things slide further in the rain', async () => {
    const dry = await slide('street-bench', 0, 6);
    const wet = await slide('street-bench', 1, 6);
    expect(wet / dry).toBeGreaterThan(1.15);
    expect(wet / dry).toBeLessThan(1.7);
  });
  it('a car knocks a cart along further than a table', async () => {
    const r = await crash({ car: 'car-family', kmh: 20, obstacle: (w) => w.place('o', 'shopping-cart', 0, 14.4) });
    const t = await crash({ car: 'car-family', kmh: 20, obstacle: (w) => w.place('o', 'picnic-table', 0, 14.4) });
    expect(r.propZ).toBeGreaterThan(t.propZ);
  });
});
