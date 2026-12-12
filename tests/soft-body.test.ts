import { it, expect } from 'vitest';
import * as THREE from 'three';
import { cars, driveCourse } from '../src/dev/driveCourse';
import { VehicleSoftBody } from '../src/physics/softBody';
import { VehicleDamageView } from '../src/render3d/drive/VehicleDamage';
import { ShellSkin } from '../src/render3d/drive/ShellSkin';

const create = () => new VehicleSoftBody(1, 0.65, 2.4, 1600);
const strike = (s: VehicleSoftBody, speed: number) => s.strike({
  x: 0, y: -0.09, z: s.hz, jx: 0, jy: 0, jz: -speed * s.mass, spread: 0.76,
});
const settle = (s: VehicleSoftBody) => {
  for (let i = 0; i < 120 && s.active; i++) s.advance(1 / 60);
  expect(s.active).toBe(false);
};

it('recovers from an elastic bump and stops stepping while quiet', () => {
  const s = create();
  strike(s, 1.5);
  s.advance(1 / 30);
  expect(Math.min(...s.offset)).toBeLessThan(-0.01);
  settle(s);
  expect(Math.max(...s.offset.map(Math.abs))).toBeLessThan(0.001);
  const revision = s.revision;
  s.advance(1 / 30);
  expect(s.revision).toBe(revision);
});

it('passes energy between volumes, rebounds and retains permanent strain locally', () => {
  const s = create();
  strike(s, 17);
  s.advance(1 / 30);
  const peak = -Math.min(...s.offset);
  const plane = 3 * s.nx * s.ny;
  expect(Math.min(...s.offset.slice(-2 * plane, -plane))).toBeLessThan(-0.01);
  settle(s);
  const residual = -Math.min(...s.offset);
  expect(peak).toBeGreaterThan(residual);
  expect(residual).toBeGreaterThan(0.08);
  expect(Math.max(...s.offset.slice(0, plane).map(Math.abs))).toBeLessThan(0.002);
  strike(s, 17);
  settle(s);
  expect(-Math.min(...s.offset)).toBeGreaterThan(residual);
});

it('has the same displacement at equal simulation times at 30, 60 and 144 fps', () => {
  const at = (fps: number) => {
    const s = create();
    strike(s, 13);
    for (let i = 0; i < fps / 6; i++) s.advance(1 / fps);
    return s.offset;
  };
  expect(at(30)).toEqual(at(60));
  expect(at(144)).toEqual(at(60));
});

it('reinforces the cabin, resolves side impacts and stays finite after repeated hits', () => {
  const side = (z: number) => {
    const s = create();
    s.strike({ x: 1, y: 0, z, jx: -s.mass * 16, jy: 0, jz: 0, spread: 0.25 });
    settle(s);
    return -Math.min(...s.offset);
  };
  expect(side(0)).toBeLessThan(side(2.4));
  const bus = new VehicleSoftBody(1.3, 1.6, 6, 6500);
  for (let i = 0; i < 60; i++) {
    strike(bus, 45);
    bus.advance(1 / 60);
  }
  settle(bus);
  expect(Math.max(...bus.offset.map(Math.abs))).toBeLessThan(0.4);
});

it('interpolates within the lattice, preserves seams and updates normals exactly once per revision', () => {
  const s = create();
  const p = {
    local: Float32Array.from([0.15, 1, 1, 0.15, 1, 1]),
    localN: Float32Array.from([0, 0, 1, 0, 0, 1]),
    disp: new Float32Array(6), bend: new Float32Array(6), touched: new Uint8Array(2),
    dirty: false, lo: 2, hi: -1,
  };
  const skin = new ShellSkin(s, [p], 0, 0);
  for (let i = 0; i < s.origin.length; i += 3) s.offset[i+2] = s.origin[i] * 0.25;
  skin.update();
  skin.update();
  expect(p.disp[2]).toBeCloseTo(0.0375);
  expect(p.disp[5]).toBe(p.disp[2]);
  expect(p.bend[0]).toBeCloseTo(-0.25);
  expect(p.hi).toBe(1);
});

it.each(cars)('couples %s to Rapier, deforms its visible mesh and restores the hull and shared assets', async id => {
  const r = await driveCourse(id);
  const view = new VehicleDamageView(r.holder, r.scene, r.road.groundAt);
  try {
    const rec = r.physics['recs'].get(id)!;
    const original = rec.collider.shapeType();
    const meshes = new Map<THREE.Mesh, THREE.BufferGeometry>();
    r.holder.traverse(m => { if (m instanceof THREE.Mesh) meshes.set(m, m.geometry); });
    view.warm();
    expect(rec.shell).toBeUndefined();
    r.reset(16, 12, 22);
    const coast = { gas: 0, turn: 0, hand: false };
    r.physics.impacts.add(e => { if (e.shell) view.bindShell(e.shell); });
    let peak = 0;
    for (let i = 0; i < 130; i++) {
      r.tick(coast);
      view.update(1 / 60);
      if (rec.shell) peak = Math.max(peak, -Math.min(...rec.shell.offset));
    }
    const shell = rec.shell!;
    expect(shell.active).toBe(false);
    expect(peak).toBeGreaterThan(-Math.min(...shell.offset));
    expect(rec.body.mass()).toBeCloseTo(rec.profile.mass, 1);
    expect(rec.collider.shapeType()).not.toBe(original);
    let moved = 0;
    for (const [mesh, geometry] of meshes) {
      if (mesh.geometry === geometry) continue;
      const p = mesh.geometry.attributes.position, q = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getZ(i) - q.getZ(i)) > 0.01) moved++;
    }
    expect(moved).toBeGreaterThan(100);
    r.physics.repairShell(id);
    view.repair();
    for (let i = 0; i < 65; i++) view.update(1 / 60);
    expect(rec.collider.shapeType()).toBe(original);
    expect(rec.shell).toBeUndefined();
    for (const [mesh, geometry] of meshes) expect(mesh.geometry === geometry).toBe(true);
  } finally {
    view.restore();
    r.physics.dispose();
  }
});

it.each(cars)('records a fresh, repeatable slow-motion trace at every selectable speed on %s', async id => {
  const { recordImpact } = await import('../src/dev/shellLab');
  const r = await driveCourse(id);
  try {
    let previous = 0;
    for (const speed of [20, 40, 60, 80, 100]) {
      const { frames, hit } = recordImpact(r, speed);
      expect(hit).toBeGreaterThan(0);
      const last = frames.at(-1)!;
      expect(frames[0].peak).toBe(0);
      expect(last.peak).toBeGreaterThan(previous - 0.5);
      expect(last.peak).toBeGreaterThan(last.cm);
      previous = last.peak;
    }
    const again = recordImpact(r, 20);
    expect(again.frames.at(-1)!.peak).toBeLessThan(15);
  } finally {
    r.physics.dispose();
  }
});
