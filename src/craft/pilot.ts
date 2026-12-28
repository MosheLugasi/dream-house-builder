/**
 * The workshop's test pilot: takes a design out before the player does – a take-off from a flat field, a hover, a
 * run across a lake – with the very simulation of the real thing (`sim.ts`), and reports what happened. Pure; it
 * can be run in slices so that the workshop keeps drawing.
 */
import { attitudeOf, newFlightState, type FlightControls, type FlightState, type FlightWorld } from '../physics/flight';
import { floats, type CraftModel } from './model';
import { newCraftState, powerOf, stepCraft } from './sim';

export type FlightVerdict =
  /** takes off and climbs / hovers / crosses the lake */
  | 'works'
  /** leaves the ground, but hardly climbs or comes down again */
  | 'hops'
  /** never leaves the ground, never moves off */
  | 'stays'
  /** turns over, falls, spins */
  | 'crashes'
  /** flies, but cannot be left alone: it turns over as soon as the computer lets go */
  | 'unsteady'
  | 'spins'
  | 'sinks';

export interface FlightReport {
  verdict: FlightVerdict;
  /** metres of run and speed (km/h) at the take-off */
  run: number;
  speed: number;
  /** climb, m/s; height reached, m */
  climb: number;
  height: number;
  /** fastest it got, km/h */
  top: number;
  /** what it flew: distance and height, m (a point every quarter of a second) */
  path: Array<[number, number]>;
}

const DT = 1 / 60;
const FIELD: FlightWorld = { ground: () => 0 };
const LAKE: FlightWorld = { ground: () => -6, water: () => true, level: () => ({ level: 0 }) };

export class TestPilot {
  readonly report: FlightReport = { verdict: 'stays', run: 0, speed: 0, climb: 0, height: 0, top: 0, path: [[0, 0]] };
  done = false;
  private readonly s: FlightState;
  private readonly c: FlightControls = { pitch: 0, roll: 0, yaw: 0, power: 0, brake: false };
  private readonly world: FlightWorld;
  private t = 0;
  private off = -1;
  private offH = 0;
  private spin = 0;
  private down = 0;
  private free = 0;
  private turn = 0;
  private climb = 0;

  constructor(readonly m: CraftModel) {
    this.s = newFlightState(0, 0, 0, 0);
    this.s.craft = newCraftState(m);
    const swims = floats(m) && !m.wheels.length;
    this.world = swims ? LAKE : FIELD;
  }

  /** how far the test is, 0…1 */
  get progress(): number {
    return this.done ? 1 : Math.min(1, this.t / this.limit);
  }
  private get limit(): number {
    return this.m.style === 'fly' ? 70 : 14;
  }

  /** Goes on for about `ms` milliseconds; true when the report is ready. */
  run(ms = Infinity): boolean {
    const until = ms === Infinity ? Infinity : performance.now() + ms;
    while (!this.done) {
      for (let i = 0; i < 15 && !this.done; i++) this.step();
      const r = this.report;
      r.path.push([Math.hypot(this.s.p.x, this.s.p.z), Math.max(0, this.s.p.y)]);
      if (performance.now() >= until) break;
    }
    return this.done;
  }

  private step(): void {
    const { m, s, c } = this;
    const r = this.report;
    const style = m.style;
    c.power = style === 'fly' ? 5 : style === 'hover' ? (this.t < 9 ? 4 : 3) : 0;
    c.pitch = style === 'drive' && this.t > 2 ? -1 : 0;
    c.roll = this.turn > 0 && this.turn < 3 ? 1 : 0;
    const e = stepCraft(m, s, c, this.world, this.free > 0 ? 'realistic' : 'easy', DT);
    this.t += DT;
    const v = Math.hypot(s.v.x, s.v.z);
    const h = s.p.y;
    r.top = Math.max(r.top, v * 3.6);
    r.height = Math.max(r.height, h);
    const att = attitudeOf(s.q);
    const up = 1 - 2 * (s.q.x * s.q.x + s.q.z * s.q.z);
    if (style === 'drive') {
      if (up < 0.3) this.end('crashes');
      else if (s.p.y < -2.5) this.end('sinks');
      else if (this.t >= this.limit) this.end(v > 0.6 ? 'works' : 'stays');
      return;
    }
    if (this.off < 0 && h > 0.6 && !s.onGround) {
      this.off = this.t;
      this.offH = h;
      r.run = Math.hypot(s.p.x, s.p.z);
      r.speed = v * 3.6;
    }
    if (style === 'hover') {
      if (Math.abs(s.rate.z) > 1.4) this.spin += DT;
      if (up < 0.35) this.end('crashes');
      else if (this.spin > 2.5) this.end('spins');
      else if (this.t >= this.limit) {
        r.climb = this.off > 0 ? Math.max(0, r.height - this.offH) / Math.max(1, 9 - this.off) : 0;
        this.end(r.height < 0.6 ? 'stays' : h < 1.2 ? 'hops' : 'works');
      }
      return;
    }
    if (this.off > 0) {
      const air = this.t - this.off;
      r.climb = this.free > 0 || this.turn > 0 ? this.climb : air > 1 ? (h - this.offH) / air : 0;
      if (up < 0.2 || (e?.kind === 'hard' && h < 2) || att.pitch < -1) return this.end('crashes');
      // (down again: a hop)
      this.down = s.onGround ? this.down + DT : 0;
      if (this.down > 1.5) {
        this.off = -1;
        this.down = 0;
      }
      // high enough: hands off, and the computer as well. Does it go on by itself?
      if (this.free > 0) {
        this.free += DT;
        if (Math.abs(att.bank) > 1.1 || Math.abs(att.pitch) > 0.75 || Math.abs(s.beta) > 0.5) this.end('unsteady');
        else if (this.free > 14) this.end('works');
      } else if (h > 25 || air > 14 || this.turn > 0) {
        if (Math.abs(att.bank) > 1.35 || Math.abs(s.beta) > 0.6) return this.end('unsteady');
        if (!this.turn) this.climb = r.climb;
        if (this.turn > 0 || (r.climb > 0.05 && h > 1.4)) {
          // … a turn, then hands off
          if (h <= 12) this.end('works');
          else if (this.turn < 6) this.turn += DT;
          else this.free = DT;
        } else this.end('hops');
      }
    }
    if (this.t >= this.limit && !this.done) this.end(r.height > 0.8 ? 'hops' : 'stays');
    // it is as fast as it gets, and still on the ground
    else if (this.off < 0 && this.t > 20 && v < powerOf(m).vRotate * 0.6 && Math.hypot(s.p.x, s.p.z) < 60) this.end('stays');
  }

  private end(v: FlightVerdict): void {
    this.report.verdict = v;
    this.done = true;
  }
}

/** the whole test at once (tests) */
export function testFlight(m: CraftModel): FlightReport {
  const p = new TestPilot(m);
  p.run();
  return p.report;
}
