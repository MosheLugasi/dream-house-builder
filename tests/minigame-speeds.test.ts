// load the store first: a game module that imports it statically would otherwise start a circular import
import '../src/store/store';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, getFurniture } from '../src/catalog';
import type { FurnitureDef } from '../src/catalog/types';
import { buildCircuit, findLoop, idealRaceTime, loopTarget, roadNet, speedProfile, startCellNear } from '../src/game/minigames/race/circuit';
import { GAME as RALLY } from '../src/game/minigames/rally';
import { parTime, planRally, townPace } from '../src/game/minigames/rally/route';
import { sampleProject } from '../src/model/neighborhood';
import { simplePerf, topSpeedOf, tuneOf } from '../src/physics/vehicleParams';
import { paceOf } from '../src/physics/vehicleSim';
import { MotorDriver } from '../src/render3d/drive/MotorDriver';

const def = (id: string) => getFurniture(id)!;
const tuned = (id: string, tune: Parameters<typeof tuneOf>[0]): FurnitureDef => ({ ...def(id), vehicle: { ...def(id).vehicle!, ...tuneOf(tune) } });

/** floor it for `seconds` with the driver at the wheel; the top speed reached, m/s */
function floor(d: FurnitureDef, seconds: number, assist: 'easy' | 'realistic'): number {
  const md = MotorDriver.for(d)!;
  const holder = new THREE.Group();
  let top = 0;
  for (let i = 0; i < seconds * 60; i++) {
    md.input({ gas: 1, turn: 0, hand: false }, { assist, slope: 0, power: 1, pull: 0, ground: null }, holder, 1 / 60);
    md.sim.step(md.vel, 0, 1 / 60);
    top = Math.max(top, md.forwardOf(0));
  }
  return top;
}

describe('mini-games at real speeds', () => {
  const p = sampleProject();
  const net = roadNet(p.site.roads);

  it('race: the rivals get the pace of the player\'s car; a lap of the street circuit stays a sensible length', () => {
    const sign = p.site.props.find((f) => f.catalogId === 'game-sign-race')!;
    const start = startCellNear(net, p.site.roads, sign.x, sign.y)!;
    const c = buildCircuit(net, findLoop(net, start, loopTarget('car'))!);
    const cars = ['car-compact', 'race-gt', 'race-formula'].filter((id) => getFurniture(id));
    const laps: number[] = [];
    for (const id of cars) {
      const pace = paceOf(def(id));
      expect(pace.vmax).toBeCloseTo(topSpeedOf(def(id)), 5);
      const sp = speedProfile(c, pace);
      // corners and short straights: nowhere near the top speed, but quicker than the old 72 km/h cap allowed
      expect(sp.lapTime, id).toBeGreaterThan(c.length / 40);
      expect(sp.lapTime, id).toBeLessThan(c.length / 8);
      expect(Math.max(...sp.v), id).toBeLessThan(pace.vmax);
      expect(Number.isFinite(idealRaceTime(sp.lapTime, 3, pace))).toBe(true);
      laps.push(sp.lapTime);
    }
    // a quicker car laps quicker
    for (let i = 1; i < laps.length; i++) expect(laps[i]).toBeLessThan(laps[0]);
  });

  it('rally: par times follow how quick a vehicle is through town – never its top speed', () => {
    const sign = p.site.props.find((f) => f.catalogId === 'game-sign-rally')!;
    const plan = planRally(p.site.roads, sign)!;
    const pars: Record<string, number> = {};
    for (const id of RALLY.vehicles ?? []) {
      const pace = townPace(paceOf(def(id)));
      // a good driver's average speed through the streets: 3–20 m/s whatever the top speed
      expect(pace, id).toBeGreaterThan(3);
      expect(pace, id).toBeLessThan(20);
      expect(pace, id).toBeLessThanOrEqual(topSpeedOf(def(id)) + 1e-6);
      pars[id] = parTime(plan.length, pace, 5);
      // finishable in a few minutes at most, even kicking a scooter
      expect(pars[id], id).toBeLessThan(400);
    }
    expect(pars['car-sports']).toBeLessThan(pars['car-compact']);
    expect(pars['car-compact']).toBeLessThan(pars['bicycle']);
    expect(pars['bicycle']).toBeLessThan(pars['kick-scooter']);
    // the old par (catalog top speed × 0.62) would have asked a sports car for an average of 155 km/h
    expect(plan.length / pars['car-sports']).toBeLessThan(13);
  });

  it('parking: the governor holds every car to 25 km/h, easy or realistic, with its own gearbox', () => {
    for (const id of ['car-compact', 'car-family', 'car-pickup', 'minibus']) {
      const d = tuned(id, { limit: 7 });
      for (const assist of ['easy', 'realistic'] as const) {
        const top = floor(d, 12, assist);
        expect(top, `${id} ${assist}`).toBeGreaterThan(6);
        expect(top, `${id} ${assist}`).toBeLessThan(7.6);
      }
    }
  });

  it('delivery and the race\'s bicycles keep the game\'s numbers (an old tune becomes a performance)', () => {
    const bike = tuned('delivery-bike', { maxSpeed: 9, acceleration: 3.4 });
    expect(simplePerf(bike).max).toBeCloseTo(9, 5);
    expect(simplePerf(bike).accel).toBeCloseTo(3.4, 5);
    const road = tuned('bicycle', { maxSpeed: 12.5, acceleration: 3.8 });
    expect(paceOf(road).vmax).toBeCloseTo(12.5, 5);
  });

  it('easy mode is still quick enough for every game; no catalog vehicle drives slower than walking pace', () => {
    for (const d of FURNITURE) {
      if (!d.vehicle) continue;
      // (boats are compared with swimming, not walking: a kayak or a pedal boat goes at a real paddler's pace)
      expect(topSpeedOf(d), d.id).toBeGreaterThan(d.vehicle.boat ? 2 : 3);
    }
    expect(floor(def('car-compact'), 20, 'easy') * 3.6).toBeGreaterThan(110);
    expect(floor(def('car-sports'), 20, 'easy') * 3.6).toBeGreaterThan(160);
  });
});
