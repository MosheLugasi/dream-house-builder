import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getFurniture, itemSize } from '../src/catalog';
import { AIRCRAFT } from '../src/catalog/items/aircraft';
import { aircraftOf } from '../src/catalog/items/aircraft/rig';
import { flightParams, newFlightState, stepFlight, type FlightControls, type PlaneParams, type FlightWorld } from '../src/physics/flight';
import { airfieldContent, airfields, hasAirfields, helipadContent, installAirfields, runwayStarts } from '../src/model/airfields';
import { sampleProject } from '../src/model/neighborhood';
import { emptyProject } from '../src/model/defaults';
import { siteDecks, decorateDecks, onDeck, carveDeck } from '../src/render3d/flight/helipads';
import type { WalkBox } from '../src/render3d/WalkController';
import { flightRange } from '../src/render3d/flight/FlightSystem';
import { horizonGeometry } from '../src/render3d/flight/Horizon';
import { vehicleGroupOf } from '../src/game/vehicleMenu';
import type { WalkWorld } from '../src/render3d/WalkController';

const flat: FlightWorld = { ground: () => 0 };
const DT = 1 / 60;
const ctl = (c: Partial<FlightControls> = {}): FlightControls => ({ pitch: 0, roll: 0, yaw: 0, power: 0, brake: false, ...c });

describe('aircraft in the catalog', () => {
  it('has four aeroplanes and three helicopters in the "כלי טיס" group', () => {
    const planes = AIRCRAFT.filter((d) => d.vehicle?.aircraft?.kind === 'plane');
    const helis = AIRCRAFT.filter((d) => d.vehicle?.aircraft?.kind === 'helicopter');
    expect(planes.length).toBe(4);
    expect(helis.length).toBe(3);
    for (const d of AIRCRAFT) {
      expect(getFurniture(d.id)?.id).toBe(d.id);
      expect(d.group).toBe('כלי טיס');
      expect(vehicleGroupOf(d)).toBe('air');
      // Rapier leaves them alone: the flight system moves and collides them
      expect(d.physics?.body).toBe('none');
      expect(d.vehicle!.cameraDistance!).toBeLessThanOrEqual(18);
    }
  });

  it('builds (procedural stand-in in Node) with a rig that poses propellers, surfaces and lamps', () => {
    for (const d of AIRCRAFT) {
      const o = d.build!({ size: d.size, colors: Object.fromEntries((d.colors ?? []).map((c) => [c.key, c.default])) } as never) as THREE.Object3D;
      const rig = aircraftOf(o);
      expect(rig, d.id).toBeTruthy();
      const spinner = rig!.kind === 'helicopter' ? 'rotor' : d.vehicle!.aircraft!.kind === 'plane' && (d.vehicle!.aircraft as { jet?: boolean }).jet ? null : 'prop';
      if (spinner) expect(rig!.part(spinner), `${d.id} ${spinner}`).toBeTruthy();
      for (const role of rig!.kind === 'plane' ? (['aileronL', 'aileronR', 'elevator', 'rudder'] as const) : (['tailRotor'] as const)) expect(rig!.part(role), `${d.id} ${role}`).toBeTruthy();
      rig!.set({ rpm: 1, aileron: 1, elevator: -1, rudder: 0.5, flaps: 1, gear: 1, running: true, airborne: true, landingLight: true });
      // fits its footprint (the catalog size includes the rotor disc of a helicopter)
      const box = new THREE.Box3().setFromObject(o);
      const s = itemSize(d, { size: undefined } as never);
      expect(box.max.x - box.min.x, d.id).toBeLessThan(s.w + 0.6);
      expect(box.max.z - box.min.z, d.id).toBeLessThan(s.d + 0.6);
    }
  });

  it('every aeroplane takes off within the runway and every helicopter hovers, with either assist', () => {
    const runway = 560 - 60;
    for (const d of AIRCRAFT) {
      const spec = d.vehicle!.aircraft!;
      const p = flightParams(spec);
      for (const assist of ['easy', 'realistic'] as const) {
        const s = newFlightState(0, 0, 0, 0);
        if (spec.kind === 'plane') {
          let off = -1;
          for (let i = 0; i < 60 * 60 && off < 0; i++) {
            // realistic: the pilot pulls once at rotation speed (the hint says so)
            const pull = assist === 'realistic' && Math.hypot(s.v.x, s.v.z) > (p as PlaneParams).vRotate ? 0.8 : 0;
            stepFlight(p, s, ctl({ power: 5, pitch: pull }), flat, assist, DT);
            if (!s.onGround && s.p.y > 1) off = s.p.z;
          }
          expect(off, `${d.id} ${assist}`).toBeGreaterThan(0);
          expect(off, `${d.id} ${assist}`).toBeLessThan(runway);
        } else {
          for (let i = 0; i < 60 * 12; i++) stepFlight(p, s, ctl({ power: assist === 'easy' ? 3 : 4 }), flat, assist, DT);
          expect(s.onGround, `${d.id} ${assist}`).toBe(false);
          expect(s.p.y, `${d.id} ${assist}`).toBeGreaterThan(1);
        }
      }
    }
  });

  it('an aeroplane left alone on a realistic take-off run still lifts its nose (lazily) well past rotation speed', () => {
    const d = getFurniture('plane-trainer')!;
    const p = flightParams(d.vehicle!.aircraft!);
    const s = newFlightState(0, 0, 0, 0);
    let off = -1;
    for (let i = 0; i < 60 * 60 && off < 0; i++) {
      stepFlight(p, s, ctl({ power: 5 }), flat, 'realistic', DT);
      if (!s.onGround && s.p.y > 1) off = s.p.z;
    }
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(900);
  });
});

describe('thin air', () => {
  it('stops every aircraft climbing for ever (a soft ceiling near 1 km keeps the town in view)', () => {
    for (const d of AIRCRAFT) {
      const spec = d.vehicle!.aircraft!;
      const p = flightParams(spec);
      for (const assist of ['easy', 'realistic'] as const) {
        const s = newFlightState(0, 500, 0, 0);
        s.onGround = false;
        if (spec.kind === 'plane') {
          s.v.z = (p as PlaneParams).vRef;
          s.throttle = 1;
          s.rpm = 1;
          s.gear = (p as PlaneParams).retract ? 0 : 1;
        } else s.rpm = 1;
        let top = 0;
        // full power, and in the realistic mode a pilot holding a gentle climb
        for (let i = 0; i < 60 * 240; i++) {
          const pitch = assist === 'realistic' && spec.kind === 'plane' ? (s.alpha < 0.12 ? 0.15 : 0) : 0;
          stepFlight(p, s, ctl({ power: 5, pitch }), flat, assist, DT);
          top = Math.max(top, s.p.y);
        }
        expect(top, `${d.id} ${assist}`).toBeLessThan(1150);
      }
    }
  });
});

describe('airfields and roof helipads', () => {
  it('lie outside the ring highway, inside the site, each with a runway, apron, tower, hangar and parked aircraft', () => {
    for (const f of airfields()) {
      const c = airfieldContent(f);
      const ids = c.props.map((x) => x.catalogId);
      for (const id of ['airfield-runway', 'airfield-taxiway', 'airfield-apron', 'airfield-tower', 'airfield-hangar', 'airfield-windsock']) expect(ids).toContain(id);
      expect(c.props.filter((x) => getFurniture(x.catalogId)?.vehicle?.aircraft).length).toBeGreaterThanOrEqual(4);
      for (const x of c.props) {
        expect(getFurniture(x.catalogId), x.catalogId).toBeTruthy();
        expect(Math.abs(x.x)).toBeGreaterThan(452);
        expect(Math.abs(x.x)).toBeLessThan(650);
      }
      for (const a of c.areas) expect(Math.min(Math.abs(a.x0), Math.abs(a.x1))).toBeGreaterThan(452);
    }
  });

  it('installs once in the sample city, with helidecks on the tallest tower and the hospital', () => {
    const p = sampleProject();
    expect(hasAirfields(p)).toBe(true);
    expect(p.site.size).toBeGreaterThanOrEqual(650);
    const before = JSON.stringify(p);
    expect(installAirfields(p)).toBe(false);
    expect(JSON.stringify(p)).toBe(before);
    const decks = p.site.props.filter((f) => f.catalogId === 'helideck');
    expect(decks.map((f) => f.id).sort()).toEqual(['air-pad-hospital', 'air-pad-tower']);
    // a helicopter stands on each deck, a sign below it
    for (const d of decks) {
      const heli = p.site.props.find((f) => f.id === `${d.id}-heli`)!;
      const top = d.elevation + itemSize(getFurniture('helideck')!, d).h - 0.3;
      expect(heli.elevation).toBeCloseTo(top, 2);
      expect(p.site.props.some((f) => f.id === `${d.id}-sign` && f.elevation === 0)).toBe(true);
    }
    const tower = decks.find((f) => f.id === 'air-pad-tower')!;
    expect(tower.elevation).toBeGreaterThan(40);
    // an existing project without a city: airfields only, still idempotent
    const e = emptyProject();
    expect(installAirfields(e)).toBe(true);
    expect(helipadContent(e)).toEqual([]);
    expect(installAirfields(e)).toBe(false);
  });

  it('starts take-offs at both ends of every runway, facing along it', () => {
    const p = sampleProject();
    const starts = runwayStarts(p.site.props);
    expect(starts.length).toBe(4);
    for (const s of starts) {
      // north-south runways: heading 0 (south, +y) or π (north)
      expect(Math.abs(Math.sin(s.heading))).toBeLessThan(1e-6);
      expect(Math.sign(Math.cos(s.heading))).toBe(-Math.sign(s.y));
    }
  });

  it('turns helidecks into standable decks with a railing, and finds the walker on one', () => {
    const p = sampleProject();
    const decks = siteDecks(p.site.props, () => 0);
    expect(decks.length).toBe(2);
    for (const d of decks) expect(d.sign).toBeTruthy();
    const world = { walls: [], surfaces: [], surfaceOwners: new Set<string>() } as unknown as WalkWorld;
    decorateDecks(world, decks);
    expect(world.surfaces!.length).toBe(2);
    expect(world.walls.length).toBe(8);
    const d = decks[0];
    expect(onDeck(d, { x: d.x, y: d.y }, d.top)).toBe(true);
    expect(onDeck(d, { x: d.x, y: d.y }, 0)).toBe(false);
  });

  it('carves the building box under a roof deck: the walker and helicopters stand on the deck', () => {
    // the hospital's box: 44 × 26 m, 23.6 m high (a plant room); the deck at one end of its 20 m roof
    const d = { id: 'pad', x: 10, y: 2, rotation: 0, hw: 5, hd: 5, y0: 20, top: 20.6 };
    for (const rot of [0, 0.4]) {
      const boxes: WalkBox[] = [{ id: 'hosp', x: 0, y: 0, hw: 22, hd: 13, rotation: rot, y0: 0, y1: 23.6 }];
      carveDeck(boxes, { ...d, rotation: rot });
      const inside = (b: WalkBox, x: number, y: number, h: number) => {
        const c = Math.cos(b.rotation);
        const s = Math.sin(b.rotation);
        const lx = (x - b.x) * c + (y - b.y) * s;
        const ly = -(x - b.x) * s + (y - b.y) * c;
        return Math.abs(lx) < b.hw && Math.abs(ly) < b.hd && h > b.y0 && h < b.y1;
      };
      // nothing over the deck, the building still solid below it and the rest of the roof still high
      for (const [x, y] of [[10, 2], [14, 6], [6, -2]]) expect(boxes.some((b) => inside(b, x, y, 21.5)), `${rot} ${x},${y}`).toBe(false);
      expect(boxes.some((b) => inside(b, 10, 2, 10))).toBe(true);
      expect(boxes.some((b) => inside(b, -15, 0, 22))).toBe(true);
      expect(boxes.every((b) => b.id === 'hosp')).toBe(true);
    }
  });
});

describe('the view from the air', () => {
  it('sees farther with height (haze, far plane), keeps the cockpit near plane', () => {
    const low = flightRange(2, false);
    const high = flightRange(400, false);
    expect(low.fog).toBeCloseTo(620, 0);
    expect(high.fog).toBeGreaterThan(1800);
    expect(high.far).toBeGreaterThan(high.fog);
    expect(high.near).toBeGreaterThan(low.near);
    expect(flightRange(400, true).near).toBe(0.1);
  });

  it('builds a horizon ring round the ground plane (with a hole for it)', () => {
    const g = horizonGeometry(800);
    const pos = g.getAttribute('position');
    let inside = 0;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i)) < 799 && Math.abs(pos.getZ(i)) < 799) inside++;
    expect(inside).toBe(0);
    expect(g.index!.count / 3).toBeLessThan(20000);
    // every face looks up, and the ground 6° below the horizon (where the sky photos end) is covered
    // from any height the soft ceiling allows, inside the far plane
    const n = g.getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.3);
    g.computeBoundingBox();
    for (const h of [20, 300, 900, 1150]) {
      const reach = h / Math.tan((6 * Math.PI) / 180);
      expect(Math.min(flightRange(h, false).far, g.boundingBox!.max.x), `${h} m`).toBeGreaterThan(Math.min(reach, 800 + 650));
      if (reach > 1200) expect(flightRange(h, false).far, `${h} m`).toBeGreaterThan(reach * 0.95);
    }
  });
});
