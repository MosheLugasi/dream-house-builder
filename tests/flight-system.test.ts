import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, resolveColors } from '../src/catalog';
import { WalkController, type WalkVehicle, type WalkWorld } from '../src/render3d/WalkController';
import { FlightSystem } from '../src/render3d/flight/FlightSystem';
import { useFlight } from '../src/store/flight';

/** The flight system in a flat world: one pilot, several aircraft. */
function airfield() {
  const world = { walls: [], boxes: [], seats: [], floors: [], vehicles: [], surfaces: [], doors: [], groundAt: () => 0, half: 1000 } as unknown as WalkWorld;
  const walk = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
  walk.world = world;
  const flight = new FlightSystem({ world: () => world, water: () => false, assist: () => 'easy', shake() {}, particles() {}, toast() {}, bounds: () => 5000, exit: () => walk.getOut() });
  walk.flight = flight;
  const make = (id: string, x: number): WalkVehicle => {
    const def = FURNITURE.find((d) => d.id === id)!;
    const body = def.build({ colors: resolveColors(def) });
    const holder = new THREE.Group();
    holder.add(body);
    holder.userData.body = body;
    holder.position.set(x, 0, 0);
    return { id: `${id}-${x}`, def, holder, transient: true } as WalkVehicle;
  };
  const fly = (seconds: number, power: number, ...keys: string[]) => {
    useFlight.getState().setPower(power);
    for (const k of keys) walk.setVirtualKey(k, true);
    for (let t = 0; t < seconds * 30; t++) walk.update(1 / 30);
    for (const k of keys) walk.setVirtualKey(k, false);
  };
  const wreck = () => (flight as unknown as { hurt(n: number): void }).hurt(1);
  return { walk, flight, make, fly, wreck };
}

describe('the damage of an aircraft', () => {
  it('stays with that aircraft: another one is as good as new', () => {
    const { walk, make, fly, wreck, flight } = airfield();
    const first = make('heli-light', 0);
    walk.drive(first);
    wreck();
    fly(0.2, 0);
    expect(flight.repairAction()).not.toBeNull();
    walk.getOut();
    walk.drive(make('heli-police', 30));
    expect(useFlight.getState().damage).toBe(0);
    expect(flight.repairAction()).toBeNull();
    walk.getOut();
    walk.drive(first);
    expect(useFlight.getState().damage).toBe(1);
    flight.repair();
    walk.getOut();
    walk.drive(first);
    expect(useFlight.getState().damage).toBe(0);
  });

  it('never keeps it on the ground', { timeout: 20000 }, () => {
    for (const id of FURNITURE.filter((d) => d.vehicle?.aircraft).map((d) => d.id)) {
      const { walk, flight, make, fly, wreck } = airfield();
      const v = make(id, 0);
      v.holder.position.z = -800;
      walk.drive(v);
      wreck();
      fly(14, 5);
      let top = 0;
      for (let t = 0; t < 14 && top < 5; t++) {
        fly(0.8, 5, 'ArrowDown');
        fly(1, 5);
        top = Math.max(top, v.holder.position.y);
      }
      expect([id, flight.state!.onGround, top > 5]).toEqual([id, false, true]);
    }
  });
});
