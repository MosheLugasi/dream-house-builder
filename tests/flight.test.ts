import { describe, expect, it } from 'vitest';
import {
  attitudeOf,
  bounceOff,
  flightReadout,
  heliParams,
  newFlightState,
  planeParams,
  quatFromAttitude,
  stepFlight,
  v3,
  type FlightAssist,
  type FlightControls,
  type FlightEvent,
  type FlightParams,
  type FlightState,
  type FlightWorld,
  type HeliSpec,
  type PlaneSpec,
} from '../src/physics/flight';

const TRAINER: PlaneSpec = { kind: 'plane', mass: 1050, wing: 16.2, thrust: 2700, vMax: 58, roll: 1.6, pitch: 0.8, yaw: 0.5, wheelbase: 1.7 };
const JET: PlaneSpec = { kind: 'plane', mass: 6000, wing: 23, thrust: 21000, vMax: 120, jet: true, flaps: 0.8, roll: 1.3, pitch: 0.55, yaw: 0.35, wheelbase: 5.2, retract: true };
const HELI: HeliSpec = { kind: 'helicopter', mass: 2000, maxTilt: 0.3, yaw: 1.3, vMax: 60, rotor: 5.3, climb: 7 };

const flat: FlightWorld = { ground: () => 0 };
const DT = 1 / 60;

function controls(c: Partial<FlightControls> = {}): FlightControls {
  return { pitch: 0, roll: 0, yaw: 0, power: 0, brake: false, ...c };
}

function run(p: FlightParams, s: FlightState, c: FlightControls, seconds: number, assist: FlightAssist, world = flat, each?: (e: FlightEvent | null) => void) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const e = stepFlight(p, s, c, world, assist, DT);
    each?.(e);
  }
}

/** a plane flying level at `speed`, `alt` m up, heading north (+z) */
function cruising(p: ReturnType<typeof planeParams>, speed: number, alt: number): FlightState {
  const s = newFlightState(0, alt, 0, 0);
  s.onGround = false;
  s.v.z = speed;
  s.throttle = 0.6;
  s.rpm = 0.7;
  s.gear = p.retract ? 0 : 1;
  return s;
}

describe('flight model – attitude helpers', () => {
  it('round-trips heading, pitch and bank', () => {
    for (const [h, pi, b] of [
      [0.3, 0.2, -0.4],
      [-2.1, -0.3, 0.9],
      [3, 0.05, 0],
    ]) {
      const a = attitudeOf(quatFromAttitude(h, pi, b));
      expect(a.heading).toBeCloseTo(h, 5);
      expect(a.pitch).toBeCloseTo(pi, 5);
      expect(a.bank).toBeCloseTo(b, 5);
    }
  });
});

describe('flight model – aeroplanes', () => {
  const trainer = planeParams(TRAINER);
  const jet = planeParams(JET);

  it('derives sane stall speeds and drag', () => {
    expect(trainer.vStall).toBeGreaterThan(20);
    expect(trainer.vStall).toBeLessThan(30);
    expect(trainer.vStallFlaps).toBeLessThan(trainer.vStall);
    expect(trainer.cd0).toBeGreaterThan(0.015);
    expect(trainer.cd0).toBeLessThan(0.08);
    expect(jet.vStall).toBeGreaterThan(trainer.vStall);
  });

  it('takes off from a runway by itself at full power (easy)', () => {
    for (const p of [trainer, jet]) {
      const s = newFlightState(0, 0, 0, 0);
      let lift: FlightEvent | null = null;
      let liftZ = 0;
      run(p, s, controls({ power: 5 }), 40, 'easy', flat, (e) => {
        if (e?.kind === 'liftoff' && !lift) {
          lift = e;
          liftZ = s.p.z;
        }
      });
      expect(lift).not.toBeNull();
      expect(liftZ).toBeLessThan(520);
      expect(s.onGround).toBe(false);
      expect(s.p.y).toBeGreaterThan(30);
      expect(Math.abs(attitudeOf(s.q).bank)).toBeLessThan(0.05);
    }
  });

  it('rotates and lifts off with the Down arrow (realistic)', () => {
    const s = newFlightState(0, 0, 0, 0);
    let lifted = false;
    run(trainer, s, controls({ power: 5 }), 12, 'realistic');
    expect(s.onGround).toBe(true);
    run(trainer, s, controls({ power: 5, pitch: 0.6 }), 6, 'realistic', flat, (e) => {
      if (e?.kind === 'liftoff') lifted = true;
    });
    expect(lifted).toBe(true);
    expect(s.p.y).toBeGreaterThan(3);
  });

  it('holds the height at power 3 with the stick let go (easy)', () => {
    const s = cruising(trainer, 40, 200);
    run(trainer, s, controls({ power: 3 }), 60, 'easy');
    expect(Math.abs(s.p.y - 200)).toBeLessThan(40);
    expect(Math.abs(flightReadout(s).vs)).toBeLessThan(1.5);
    expect(s.airspeed).toBeGreaterThan(trainer.vStall);
  });

  it('climbs at full power and descends at power 1 (easy)', () => {
    const up = cruising(trainer, 40, 200);
    run(trainer, up, controls({ power: 5 }), 30, 'easy');
    expect(up.p.y).toBeGreaterThan(240);
    const down = cruising(trainer, 40, 200);
    run(trainer, down, controls({ power: 1 }), 30, 'easy');
    expect(down.p.y).toBeLessThan(170);
    expect(down.onGround).toBe(false);
  });

  it('levels the wings by itself (easy) but not in realistic mode', () => {
    const s = cruising(trainer, 45, 300);
    quatFromAttitude(0, 0, 0.8, s.q);
    run(trainer, s, controls({ power: 3 }), 6, 'easy');
    expect(Math.abs(attitudeOf(s.q).bank)).toBeLessThan(0.1);
    const r = cruising(trainer, 45, 300);
    quatFromAttitude(0, 0, 0.5, r.q);
    run(trainer, r, controls({ power: 3 }), 1, 'realistic');
    expect(Math.abs(attitudeOf(r.q).bank)).toBeGreaterThan(0.3);
  });

  it('banking turns the aeroplane (right roll → heading decreases)', () => {
    const s = cruising(trainer, 45, 300);
    run(trainer, s, controls({ power: 3, roll: 1 }), 0.6, 'easy');
    run(trainer, s, controls({ power: 3 }), 0.01, 'easy');
    const h0 = attitudeOf(s.q).heading;
    expect(attitudeOf(s.q).bank).toBeGreaterThan(0.3);
    run(trainer, s, controls({ power: 3, roll: 0.02 }), 3, 'easy');
    expect(attitudeOf(s.q).heading).toBeLessThan(h0 - 0.1);
  });

  it('stalls softly when pulled hard at idle (realistic); the easy assist keeps out of the stall', () => {
    const r = cruising(trainer, 35, 500);
    let maxStall = 0;
    run(trainer, r, controls({ power: 0, pitch: 1 }), 15, 'realistic', flat, () => (maxStall = Math.max(maxStall, r.stall)));
    expect(maxStall).toBeGreaterThan(0.2);
    expect(r.p.y).toBeGreaterThan(300);
    const e = cruising(trainer, 35, 500);
    let maxAlpha = 0;
    run(trainer, e, controls({ power: 0, pitch: 1 }), 15, 'easy', flat, () => (maxAlpha = Math.max(maxAlpha, e.alpha)));
    expect(maxAlpha).toBeLessThan(trainer.stall + 0.06);
  });

  it('lands gently on the approach and stops with the brakes', () => {
    const s = cruising(trainer, trainer.vStall * 1.35, 25);
    s.gear = 1;
    const events: FlightEvent[] = [];
    run(trainer, s, controls({ power: 1 }), 60, 'easy', flat, (e) => e && events.push(e));
    const td = events.find((e) => e.kind !== 'liftoff');
    expect(td).toBeDefined();
    expect(td!.kind).toBe('touchdown');
    expect(s.onGround).toBe(true);
    run(trainer, s, controls({ power: 0, brake: true }), 20, 'easy');
    expect(Math.hypot(s.v.x, s.v.z)).toBeLessThan(0.5);
  });

  it('a hard landing skids and slows down but never breaks', () => {
    const s = cruising(trainer, 40, 1);
    s.v.y = -9;
    let ev: FlightEvent | null = null;
    run(trainer, s, controls({ power: 3 }), 0.5, 'easy', flat, (e) => e && !ev && (ev = e));
    expect(ev!.kind).toBe('hard');
    expect(s.onGround).toBe(true);
    expect(Math.hypot(s.v.x, s.v.z)).toBeLessThan(25);
    expect(Number.isFinite(s.p.x + s.p.y + s.p.z)).toBe(true);
  });

  it('bounces on a firm touchdown', () => {
    const s = cruising(trainer, 30, 0.5);
    s.v.y = -4.5;
    let ev: FlightEvent | null = null;
    run(trainer, s, controls({ power: 0 }), 0.2, 'realistic', flat, (e) => e && !ev && (ev = e));
    expect(ev!.kind).toBe('bounce');
  });

  it('a belly landing (gear up) is a hard one', () => {
    const s = cruising(jet, jet.vStall * 1.2, 0.3);
    s.v.y = -1;
    s.gear = 0;
    let ev: FlightEvent | null = null;
    run(jet, s, controls({ power: 2 }), 0.5, 'realistic', flat, (e) => e && !ev && (ev = e));
    expect(ev!.kind).toBe('hard');
  });

  it('rolls onto a lower ground off an edge (a roof) and falls', () => {
    const s = newFlightState(0, 20, 0, 0);
    const roof: FlightWorld = { ground: (_x, z) => (z < 10 ? 20 : 0) };
    s.v.z = 15;
    run(trainer, s, controls({ power: 2 }), 1.5, 'easy', roof);
    expect(s.onGround).toBe(false);
  });
});

describe('flight model – helicopters', () => {
  const heli = heliParams(HELI);

  it('lifts off to a hover at level 3 and holds it (easy)', () => {
    const s = newFlightState(0, 0, 0, 0);
    run(heli, s, controls({ power: 3 }), 25, 'easy');
    expect(s.onGround).toBe(false);
    expect(s.p.y).toBeGreaterThan(2);
    expect(s.p.y).toBeLessThan(5);
    expect(Math.abs(s.v.y)).toBeLessThan(0.3);
    run(heli, s, controls({ power: 5 }), 5, 'easy');
    expect(s.v.y).toBeGreaterThan(4);
  });

  it('hovers at level 3 in realistic mode (thrust ≈ weight)', () => {
    const s = newFlightState(0, 0, 0, 0);
    run(heli, s, controls({ power: 4 }), 10, 'realistic');
    expect(s.p.y).toBeGreaterThan(5);
    run(heli, s, controls({ power: 3 }), 30, 'realistic');
    expect(Math.abs(s.v.y)).toBeLessThan(0.3);
    expect(s.onGround).toBe(false);
  });

  it('flies forward with the Up arrow and stops by itself when let go (easy)', () => {
    const s = newFlightState(0, 0, 0, 0);
    run(heli, s, controls({ power: 4 }), 8, 'easy');
    run(heli, s, controls({ power: 3, pitch: -1 }), 8, 'easy');
    expect(s.v.z).toBeGreaterThan(15);
    run(heli, s, controls({ power: 3 }), 25, 'easy');
    expect(Math.hypot(s.v.x, s.v.z)).toBeLessThan(2);
  });

  it('yaws right with X and turns when banked in forward flight', () => {
    const s = newFlightState(0, 20, 0, 0);
    s.onGround = false;
    s.rpm = 1;
    run(heli, s, controls({ power: 3, yaw: 1 }), 1, 'easy', { ground: () => 0 });
    expect(s.heading).toBeLessThan(-0.5);
    const t = newFlightState(0, 50, 0, 0);
    t.onGround = false;
    t.rpm = 1;
    t.v.z = 30;
    run(heli, t, controls({ power: 3, pitch: -0.3, roll: 1 }), 3, 'easy', { ground: () => 0 });
    expect(t.heading).toBeLessThan(-0.15);
  });

  it('settles softly onto the ground at power 1 (easy)', () => {
    const s = newFlightState(0, 30, 0, 0);
    s.onGround = false;
    s.rpm = 1;
    const events: FlightEvent[] = [];
    run(heli, s, controls({ power: 1 }), 40, 'easy', flat, (e) => e && events.push(e));
    expect(s.onGround).toBe(true);
    expect(events.at(-1)!.kind).toBe('touchdown');
    expect(events.at(-1)!.impact).toBeLessThan(1.5);
  });
});

describe('flight model – obstacles', () => {
  it('bounces off a wall softly', () => {
    const s = newFlightState(0, 50, 0, 0);
    s.v = v3(0, 0, 40);
    const impact = bounceOff(s, v3(0, 0, -1));
    expect(impact).toBeCloseTo(40);
    expect(s.v.z).toBeLessThan(0);
    expect(Math.abs(s.v.z)).toBeLessThan(10);
    expect(bounceOff(s, v3(0, 0, -1))).toBe(0);
  });
});
