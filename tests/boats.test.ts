import { describe, expect, it } from 'vitest';
import { FURNITURE, getFurniture, resolveColors } from '../src/catalog';
import { boatParams, newBoatState, sailFactor, stepBoat, type BoatWater } from '../src/physics/boat';
import { simplePerf, topSpeedOf, vehicleClass } from '../src/physics/vehicleParams';
import { vehicleGroupOf } from '../src/game/vehicleMenu';
import { findWaterSpot } from '../src/render3d/vehicleSpots';
import { emptyWorld } from '../src/render3d/WalkController';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';

const BOAT_IDS = ['rowboat', 'boat-kayak', 'boat-swan', 'boat-motor', 'boat-jetski', 'boat-sail'];
const lake: BoatWater = () => ({ level: 1, depth: 3 });

function paramsOf(id: string) {
  const def = getFurniture(id)!;
  return boatParams(def.vehicle!.boat!, simplePerf(def), def.size.d);
}

describe('boats in the catalog', () => {
  it('are vehicles that float: a boat spec, no motor simulation, the water group of the picker', () => {
    for (const id of BOAT_IDS) {
      const def = getFurniture(id);
      expect(def, id).toBeTruthy();
      const v = def!.vehicle!;
      expect(v.boat, id).toBeTruthy();
      expect(v.boat!.draft).toBeGreaterThan(0);
      expect(v.boat!.waterline).toBeGreaterThan(0);
      expect(v.boat!.waterline).toBeLessThan(def!.size.h);
      expect(vehicleClass(def!), id).toBeNull();
      expect(vehicleGroupOf(def!)).toBe('water');
      expect(def!.noBake).toBe(true);
      // builds without a DOM
      expect(def!.build({ colors: resolveColors(def!) }).children.length).toBeGreaterThan(0);
    }
    expect(FURNITURE.filter((d) => d.vehicle?.boat).length).toBe(BOAT_IDS.length);
  });

  it('have real speeds: a jet ski outruns a motorboat, a sailing boat a kayak, a rowing boat is slow', () => {
    const top = (id: string) => topSpeedOf(getFurniture(id)!);
    expect(top('boat-jetski')).toBeGreaterThan(top('boat-motor'));
    expect(top('boat-motor')).toBeGreaterThan(top('boat-sail'));
    expect(top('boat-sail')).toBeGreaterThan(top('boat-kayak'));
    expect(top('rowboat')).toBeLessThan(3);
  });
});

describe('the boat model (physics/boat.ts)', () => {
  it('speeds up to its top speed and glides to a stop', () => {
    const p = paramsOf('boat-motor');
    const s = newBoatState(0, 0, 0);
    for (let i = 0; i < 600; i++) stepBoat(s, p, { gas: 1, turn: 0 }, lake, 1 / 30);
    expect(s.speed).toBeGreaterThan(p.top * 0.85);
    expect(s.speed).toBeLessThanOrEqual(p.top + 1e-6);
    expect(s.z).toBeGreaterThan(50); // forward = +z at yaw 0
    expect(Math.abs(s.x)).toBeLessThan(0.5);
    // bow up on the plane
    expect(s.heave).toBeGreaterThan(0.05);
    for (let i = 0; i < 900; i++) stepBoat(s, p, { gas: 0, turn: 0 }, lake, 1 / 30);
    expect(s.speed).toBeLessThan(0.5);
  });

  it('turns right with D (the heading gets smaller); a kayak turns on the spot', () => {
    const p = paramsOf('boat-motor');
    const s = newBoatState(0, 0, 0);
    for (let i = 0; i < 150; i++) stepBoat(s, p, { gas: 1, turn: 1 }, lake, 1 / 30);
    expect(s.yaw).toBeLessThan(-0.5);
    // heels into the turn, never over
    expect(Math.abs(s.roll)).toBeLessThan(0.35);
    const k = newBoatState(0, 0, 0);
    const kp = paramsOf('boat-kayak');
    for (let i = 0; i < 60; i++) stepBoat(k, kp, { gas: 0, turn: -1 }, lake, 1 / 30);
    expect(k.yaw).toBeGreaterThan(0.4);
    expect(Math.hypot(k.x, k.z)).toBeLessThan(0.2);
  });

  it('stops at the shore: the bow never runs up onto dry land', () => {
    const shore: BoatWater = (x) => (x < 20 ? { level: 0, depth: x < 18 ? 2 : 0.1 } : null);
    const p = paramsOf('boat-jetski');
    const s = newBoatState(0, 0, Math.PI / 2); // heading +x
    let grounded = 0;
    for (let i = 0; i < 600; i++) if (stepBoat(s, p, { gas: 1, turn: 0 }, shore, 1 / 30) === 'shore') grounded++;
    expect(grounded).toBeGreaterThan(0);
    expect(s.x + p.bow).toBeLessThan(18.5);
  });

  it('sails well across the wind and poorly straight into it', () => {
    expect(sailFactor(0.6 + Math.PI / 2, 0.6)).toBeGreaterThan(0.9);
    expect(sailFactor(0.6 + Math.PI, 0.6)).toBeLessThan(0.45);
    const p = paramsOf('boat-sail');
    const run = (yaw: number) => {
      const s = newBoatState(0, 0, yaw);
      for (let i = 0; i < 600; i++) stepBoat(s, p, { gas: 1, turn: 0 }, lake, 1 / 30, 0.6);
      return s.speed;
    };
    expect(run(0.6 + Math.PI / 2)).toBeGreaterThan(run(0.6 + Math.PI) * 1.8);
  });
});

describe('where boats appear', () => {
  it('finds open water near the walker, bow out from the shore, and nothing far from water', () => {
    const pond: BoatWater = (x, z) => (Math.hypot(x - 50, z) < 20 ? { level: 0.5, depth: 2 } : null);
    const spot = findWaterSpot(emptyWorld(), pond, { x: 0, z: 0, w: 1.4, d: 4, draft: 0.3, heading: 0 })!;
    expect(spot).toBeTruthy();
    expect(Math.hypot(spot.x - 50, spot.z)).toBeLessThan(20);
    expect(spot.y).toBe(0.5);
    // the bow points out over the water (away from the walker)
    expect(Math.sin(spot.heading) * spot.x + Math.cos(spot.heading) * spot.z).toBeGreaterThan(0);
    expect(findWaterSpot(emptyWorld(), pond, { x: 500, z: 500, w: 1.4, d: 4, draft: 0.3, heading: 0 })).toBeNull();
  });

  it('floats the boats of the sample city on its lake, deep enough under every hull', () => {
    const project = sampleProject();
    const tf = roadQuery(project.site).terrain!;
    // (the fishing venue's rowing boat floats on its painted pond instead)
    const boats = project.site.props.filter((f) => f.id.startsWith('wild-') && getFurniture(f.catalogId)?.vehicle?.boat);
    expect(boats.length).toBeGreaterThanOrEqual(5);
    for (const f of boats) {
      const w = tf.waterAt(f.x, f.y);
      expect(w, f.id).toBeTruthy();
      expect(w!.depth, f.id).toBeGreaterThan(getFurniture(f.catalogId)!.vehicle!.boat!.draft);
    }
  });
});
