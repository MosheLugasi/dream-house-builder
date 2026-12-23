import type { EdgeGeom } from '../../../model/roads/geometry';
import type { Approach } from '../../../model/roads/rules';
import { signalState, type SignalColor } from '../../../model/roads/signals';
import type { RoadUser, StreetLife } from '../../../model/roads/users';
import { newPlace, noEntryId, type Place, type RoadLocator } from './locate';

/**
 * The examiner: watches one car on the streets and reports what it did well and badly. Pure – poses, speeds,
 * the lights' clock and the other road users go in, events come out – and it reads the same geometry, signs
 * and lights the player sees (`locate.ts`, `model/roads/rules.ts`).
 *
 * Two principles. A doubtful case is no mistake: every rule leaves room for a corner cut a little, a slow
 * reaction, a way round something that blocks the lane. And one mistake counts once: a rule that has spoken
 * keeps quiet until the driver is back in order, or a good while has passed.
 */

export type Topic = 'speed' | 'lane' | 'signs' | 'lights' | 'safety' | 'smooth';
export const TOPICS: readonly Topic[] = ['speed', 'lane', 'signs', 'lights', 'safety', 'smooth'];

export type FaultCode =
  | 'fast'
  | 'faster'
  | 'fastest'
  | 'slow'
  | 'wrong-side'
  | 'wrong-way'
  | 'ring-way'
  | 'off-road'
  | 'wheels'
  | 'straddle'
  | 'no-stop'
  | 'rolling'
  | 'no-entry'
  | 'ring-yield'
  | 'give-way'
  | 'red'
  | 'over-line'
  | 'bump'
  | 'crash'
  | 'pedestrian'
  | 'gap'
  | 'brake'
  | 'swerve'
  | 'no-signal'
  | 'ring-signal'
  | 'lane-signal';
export type PraiseCode = 'stop' | 'wait' | 'ring' | 'clean' | 'blameless';

export const FAULTS: Readonly<Record<FaultCode, { topic: Topic; points: number }>> = {
  fast: { topic: 'speed', points: 3 },
  faster: { topic: 'speed', points: 6 },
  fastest: { topic: 'speed', points: 12 },
  slow: { topic: 'speed', points: 3 },
  'wrong-side': { topic: 'lane', points: 5 },
  'wrong-way': { topic: 'lane', points: 12 },
  'ring-way': { topic: 'lane', points: 12 },
  'off-road': { topic: 'lane', points: 6 },
  wheels: { topic: 'lane', points: 3 },
  straddle: { topic: 'lane', points: 2 },
  'no-stop': { topic: 'signs', points: 8 },
  rolling: { topic: 'signs', points: 3 },
  'no-entry': { topic: 'signs', points: 12 },
  'ring-yield': { topic: 'signs', points: 6 },
  'give-way': { topic: 'signs', points: 6 },
  red: { topic: 'lights', points: 14 },
  'over-line': { topic: 'lights', points: 2 },
  bump: { topic: 'safety', points: 5 },
  crash: { topic: 'safety', points: 14 },
  pedestrian: { topic: 'safety', points: 10 },
  gap: { topic: 'safety', points: 3 },
  brake: { topic: 'smooth', points: 2 },
  swerve: { topic: 'smooth', points: 2 },
  'no-signal': { topic: 'lane', points: 2 },
  'ring-signal': { topic: 'lane', points: 2 },
  'lane-signal': { topic: 'lane', points: 1 },
};
/**
 * How the turn signals are judged. 'gentle' (learners): the first one forgotten is only a reminder, the others
 * cost one point. 'off': not at all (challenges from before there were signals). It is one habit, whatever the
 * number of turns on the route: more than SIGNAL_MOST points are never lost by it.
 */
export type SignalRules = 'full' | 'gentle' | 'off';
export const SIGNAL_MOST: Readonly<Record<SignalRules, number>> = { full: 12, gentle: 5, off: 0 };
/** points a good deed gives back (never above 100, see score.ts) */
export const PRAISE: Readonly<Record<PraiseCode, number>> = { stop: 1, wait: 1, ring: 1, clean: 2, blameless: 0 };

export type JudgeEvent =
  | { t: number; x: number; y: number; kind: 'fault'; code: FaultCode; topic: Topic; points: number }
  | { t: number; x: number; y: number; kind: 'praise'; code: PraiseCode; points: number };

/** The car, once per tick. */
export interface CarState {
  /** middle of the car; z = height of the ground under it */
  x: number;
  y: number;
  z: number;
  /** atan2(dx, dy) */
  heading: number;
  /** along the heading, m/s (negative = reversing) */
  speed: number;
  /** half length / half width */
  hl: number;
  hw: number;
  /** turn signals: 0 off, 1 left, 2 right, 3 hazard lights; null = the vehicle has none */
  signal?: number | null;
}

/** Something hit the car. */
export interface Hit {
  /** change of the car's velocity, m/s */
  dv: number;
  /** a car of the traffic (their drivers keep the rules) or a thing */
  other: 'traffic' | 'thing';
  /** where on the car: meters forward / sideways of its middle */
  forward: number;
  side: number;
  /** heading of the other car */
  heading?: number;
  /** … and how fast it goes, m/s */
  speed?: number;
  /** the other car stood, or was coming to a stop */
  waits?: boolean;
  /** something no higher than a kerb touched the underside (the wheels on the pavement are judged by themselves) */
  low?: boolean;
  /** a thing that stands on the road, where nothing should stand */
  astray?: boolean;
}

const NONE: ReadonlySet<string> = new Set();
/** seconds between two looks at the situation */
const LOOK = 0.1;
const KMH = 3.6;
/** what happens to a car within a few seconds of losing the road is one mistake */
const MISHAP: ReadonlySet<FaultCode> = new Set<FaultCode>(['wheels', 'off-road', 'wrong-side', 'bump', 'crash']);
const MISHAP_TIME = 4;
/** m/s that counts as standing */
const STILL = 0.35;
const BACK = 14;
/** a signal counts for a turn that begins this many meters after it last blinked */
const SIGNAL_REACH = 40;
/** the car has begun to turn (rad); a bend smaller than a real turn asks for no signal (rad) */
const TURNING = 0.4;
const TURN = 0.9;
/** a street with less asphalt on the driver's side than this is an alley where two cars hardly pass, m */
const NARROW = 2.6;
/** meters over the pavement of a corner that are still a cut corner and no drive off the road */
const CORNER_CUT = 7;

const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** Tolerance over the limit (km/h) – and what is a little, clearly and far too fast. */
export const tolerance = (limit: number): number => Math.max(5, limit * 0.1);

export class DriveJudge {
  /** where the car is now, and the limit that applies (shown in the HUD) */
  readonly place: Place = newPlace();
  limit = 0;
  /** what waits ahead (null = nothing to obey) and how far its stop line is, m */
  ahead: Approach | null = null;
  toLine = 0;
  t = 0;
  /** meters driven / since the last mistake */
  driven = 0;
  streak = 0;
  /** seconds spent standing for a good reason: a light, the car ahead, somebody crossing */
  held = 0;

  private acc = 0;
  private prevSpeed = 0;
  // speed
  private oldLimit = 0;
  private grace = 0;
  private fastT = 0;
  private fastTier = 0;
  private fastMute = 0;
  private slowT = 0;
  private standT = 0;
  private slowMute = 8;
  // lane
  private sideT = 0;
  private sideD = 0;
  private sideMute = 0;
  private wayT = 0;
  private wayD = 0;
  private wayMute = 0;
  private offT = 0;
  private offD = 0;
  private offMute = 0;
  private backOn = 0;
  private wheelT = 0;
  private wheelMute = 0;
  private lineT = 0;
  private lineMute = 0;
  private ringId = '';
  private ringA = 0;
  private ringTurn = 0;
  private ringFrom = 0;
  private ringMute = 0;
  // the junction ahead
  private approach: Approach | null = null;
  private entered = false;
  private stopped = false;
  private neat = false;
  private slowest = Infinity;
  private crossed: SignalColor | null = null;
  private waitedRed = false;
  private overLine = false;
  private color: SignalColor = 'green';
  /** what the last junction asked of the driver, and when it was entered */
  private lastKind: Approach['kind'] = 'free';
  private lastEnter = -99;
  // safety and smoothness
  private hazard = -99;
  private lastFault = -99;
  private lastHit = -99;
  /** hit from behind (and pushed on, maybe over a stop line) */
  private shoved = -99;
  /** the last change of lanes */
  private laneAt = -99;
  /** not driving along a street of several lanes (before it, or round a hairpin of it) */
  private awayAt = -99;
  /** followed another street's lane from lane to lane */
  private led = -99;
  /** the mishap being lived through: when it began, and the points it has cost so far */
  private mishapAt = -99;
  private mishap = 0;
  private hitPoints = 0;
  private gapT = 0;
  private gapMute = 0;
  private walkMute = 0;
  private brakeMute = 0;
  private turnT = 0;
  private turnMute = 0;
  private lastHeading: number | null = null;
  private speeds = new Float32Array(BACK);
  private nSpeed = 0;
  /** room to the car ahead in our lane (Infinity = free) and its speed */
  private room = Infinity;
  private leadV = 0;
  /** something stands in our lane: going round it is allowed */
  private roundT = 0;
  /** the last street it was on is an alley */
  private alley = false;
  /** the speed a moment ago */
  private easeV = 0;
  /** when somebody was right before us or beside us, whatever he does there, and when he came towards us in an alley */
  private company = -99;
  private meeting = -99;
  // turn signals: where (meters driven) each side blinked last
  private litL = -Infinity;
  private litR = -Infinity;
  private signalLost = 0;
  private signalMissed = 0;
  /** the turn that is being driven: the way before it, and whether either side was signalled when it began */
  private turning: { ring: boolean; street: EdgeGeom | null; hx: number; hy: number; begun: boolean; left: boolean; right: boolean; t: number } | null = null;
  private within: Place['junction'] = null;
  /** the way the last street ran, and when the car was on it */
  private wayE: EdgeGeom | null = null;
  private wayX = 0;
  private wayY = 1;
  private wayAt = -99;
  /** the lane driven in, and when somebody last stood in it */
  private laneEdge: Place['edge'] = null;
  private laneOff = 0;
  private passT = -99;

  constructor(
    private loc: RoadLocator,
    private life: StreetLife | null,
    private onEvent: (e: JudgeEvent) => void,
    private signals: SignalRules = 'full',
    /** signs and lights that nobody can see (`sight.ts`): there is nothing to blame the driver for */
    private unseen: ReadonlySet<string> = NONE,
  ) {}

  /** The car was put somewhere else (a new start, "unstick"): no conclusions from the jump. */
  jump(): void {
    this.nSpeed = 0;
    this.lastHeading = null;
    this.fastT = this.slowT = this.standT = this.sideT = this.sideD = this.wayT = this.wayD = this.offT = this.offD = this.wheelT = this.lineT = this.gapT = this.turnT = 0;
    this.fastTier = 0;
    this.approach = this.ahead = null;
    this.entered = false;
    this.ringId = '';
    this.turning = null;
    this.laneEdge = null;
    this.grace = 3;
    this.oldLimit = Math.max(this.oldLimit, 30);
    this.slowMute = Math.max(this.slowMute, 8);
    this.hazard = this.t;
  }

  private fault(car: CarState, code: FaultCode, points = FAULTS[code].points): void {
    this.lastFault = this.t;
    if (MISHAP.has(code)) {
      // (over the kerb, into the post, back over the grass: one mishap, and the worst of it counts)
      if (this.t - this.mishapAt > MISHAP_TIME) {
        this.mishapAt = this.t;
        this.mishap = 0;
      }
      points = Math.min(points, FAULTS[code].points - this.mishap);
      if (points <= 0) return;
      this.mishap += points;
    }
    this.streak = 0;
    this.onEvent({ t: this.t, x: car.x, y: car.y, kind: 'fault', code, topic: FAULTS[code].topic, points });
  }

  private praise(car: CarState, code: PraiseCode): void {
    this.onEvent({ t: this.t, x: car.x, y: car.y, kind: 'praise', code, points: PRAISE[code] });
  }

  /** One tick of the world (≤ 50 ms); `clock` is the lights' clock. */
  tick(dt: number, car: CarState, clock: number): void {
    this.t += dt;
    const v = Math.abs(car.speed);
    const d = v * dt;
    this.driven += d;
    this.streak += d;
    this.toLine -= car.speed * dt;
    // a full stop may be as short as one tick
    if (this.approach && !this.entered && this.toLine < 8 && this.toLine > -this.approach.line - 0.5) {
      this.slowest = Math.min(this.slowest, v);
      if (v < STILL || (this.prevSpeed > 0 && car.speed <= 0)) {
        this.stopped = true;
        if (this.toLine > -0.7 && this.toLine < 3.5) this.neat = true;
      }
    }
    if (car.signal === 1) this.litL = this.driven;
    else if (car.signal === 2) this.litR = this.driven;
    this.prevSpeed = car.speed;
    this.acc += dt;
    if (this.acc < LOOK) return;
    this.look(this.acc, car, clock);
    this.acc = 0;
  }

  private look(dt: number, car: CarState, clock: number): void {
    const hx = Math.sin(car.heading);
    const hy = Math.cos(car.heading);
    const p = this.loc.at(car.x, car.y, car.z, hx, hy, this.place);
    const v = Math.abs(car.speed);
    this.others(dt, car, hx, hy, v);
    this.junctions(car, p, clock, v);
    this.speeding(dt, car, p, v);
    this.lanes(dt, car, p, v);
    if (this.signals !== 'off' && car.signal != null) this.signalling(car, p, hx, hy);
    this.smoothness(dt, car, v);
    if (this.streak >= 300) {
      this.streak = 0;
      this.praise(car, 'clean');
    }
  }

  // ---- the others -------------------------------------------------------------------------------------

  private others(dt: number, car: CarState, hx: number, hy: number, v: number): void {
    this.room = Infinity;
    this.leadV = 0;
    this.roundT -= dt;
    this.gapMute -= dt;
    this.walkMute -= dt;
    const life = this.life;
    if (!life) return;
    for (let i = 0; i < life.nCars; i++) {
      const o = life.cars[i];
      if (Math.abs(o.z - car.z) > 2.5) continue;
      const rx = o.x - car.x;
      const ry = o.y - car.y;
      if (Math.abs(rx) > 60 || Math.abs(ry) > 60) continue;
      const along = rx * hx + ry * hy;
      const side = -rx * hy + ry * hx;
      const dot = Math.sin(o.heading) * hx + Math.cos(o.heading) * hy;
      if (along > 0 && Math.abs(side) < car.hw + o.hw + 0.15) {
        const room = along - car.hl - (Math.abs(dot) > 0.7 ? o.hl : o.hw);
        if (room < this.room) {
          this.room = room;
          this.leadV = o.speed * dot;
        }
      }
      if (along > -2 && along < 32 && Math.abs(side) < 5) {
        if (along < 14) this.company = this.t;
        if (dot < -0.7 && this.alley) this.meeting = this.t;
      }
      // it stands in the way (broken down, or for a long while away from any junction): round it is fine
      if (o.blocking && along > -10 && along < 26 && Math.abs(side) < 7) this.roundT = 3.5;
    }
    // too close behind the car ahead
    if (this.room < Infinity) {
      if (this.room < 5 + v * 1.3 && this.leadV < v + 1) this.hazard = this.t;
      if (v > 8 && this.leadV > 3 && this.room < v * 0.6) {
        this.gapT += dt;
        if (this.gapT > 2.5 && this.gapMute <= 0) {
          this.gapT = 0;
          this.gapMute = 14;
          this.fault(car, 'gap');
        }
      } else this.gapT = Math.max(0, this.gapT - dt * 2);
    } else this.gapT = 0;
    // someone on a crossing right before the wheels
    for (let i = 0; i < life.nWalkers; i++) {
      const w = life.walkers[i];
      if (Math.abs(w.z - car.z) > 1.8) continue;
      const rx = w.x - car.x;
      const ry = w.y - car.y;
      if (!w.crossing) {
        // (somebody at the kerb: whoever stops to let him go first is a good driver)
        if (v < 1 && Math.abs(rx) + Math.abs(ry) < 12 && rx * hx + ry * hy > 0) this.company = this.t;
        continue;
      }
      const along = (rx * hx + ry * hy) * (car.speed < 0 ? -1 : 1) - car.hl;
      if (along < -0.3 || along > 25) continue;
      const side = Math.abs(-rx * hy + ry * hx);
      if (side > car.hw + 3) continue;
      this.hazard = this.t;
      if (side < car.hw + 0.6 && v > 2.2 && along < 1.2 + v * 0.4 && this.walkMute <= 0) {
        this.walkMute = 8;
        this.fault(car, 'pedestrian');
      }
    }
  }

  // ---- signs and lights -------------------------------------------------------------------------------

  private junctions(car: CarState, p: Place, clock: number, v: number): void {
    const next = p.edge && p.against < 2 ? this.loc.approach(p.edge, p.dir) : null;
    if (next) {
      if (next !== this.approach || (this.entered && p.left - car.hl > 3)) {
        // (the junction before this street was left behind; `entered` stays with its own approach)
        if (next !== this.approach && this.approach && !this.entered && p.junction === this.approach.junction) this.enter(car, clock, v);
        this.approach = next;
        this.entered = this.stopped = this.neat = this.waitedRed = this.overLine = false;
        this.slowest = Infinity;
        this.crossed = null;
        this.color = next.kind === 'signal' ? signalState(next.group, clock) : 'green';
        this.toLine = p.left - car.hl - next.line;
        // (the street was joined past its stop line: it could not be obeyed)
        if (this.toLine < 0) this.crossed = 'green';
        if (this.toLine < 2) this.stopped = true;
      }
      this.toLine = p.left - car.hl - next.line;
    }
    const a = this.approach;
    this.ahead = next && !this.entered && next.kind !== 'free' ? next : null;
    if (!a || this.entered) return;
    if (a.kind === 'signal') {
      const c = signalState(a.group, clock);
      // it has just changed: braking hard is right
      if (c !== this.color && c !== 'green' && this.toLine > -1 && this.toLine < 40) this.hazard = this.t;
      this.color = c;
      if (this.toLine < 0 && !this.crossed) this.crossed = this.isRed(a, clock) && this.t - this.shoved > 3 ? 'red' : 'green';
      if (c === 'red' && v < STILL && this.toLine < 14) {
        if (this.toLine > -0.7) this.waitedRed = true;
        else if (this.toLine < -1.6 && this.crossed === 'red' && !this.overLine && !this.unseen.has(a.id)) {
          this.overLine = true;
          this.fault(car, 'over-line');
        }
      }
    }
    // in: the bumper is past the mouth, or the car has left the street into the junction
    const inside = next ? p.left - car.hl < -1 : p.junction === a.junction;
    if (inside) this.enter(car, clock, v);
    else if (!next && !p.junction) this.approach = null; // (off the road: nothing to conclude)
  }

  /** red now and already half a second ago (nobody is judged by the tick the light changed in) */
  private isRed(a: Approach, clock: number): boolean {
    return signalState(a.group, clock) === 'red' && signalState(a.group, clock - 0.5) === 'red';
  }

  /** the car drives into the junction */
  private enter(car: CarState, clock: number, v: number): void {
    const a = this.approach!;
    this.entered = true;
    this.lastKind = a.kind;
    this.lastEnter = this.t;
    if (car.speed < 0.3) return; // (pushed, or rolling back)
    if (this.unseen.has(a.id)) {
      if (a.kind === 'stop' && this.stopped && this.neat) this.praise(car, 'stop');
    } else if (a.kind === 'stop') {
      if (this.stopped) {
        if (this.cutsOff(car)) this.fault(car, 'give-way');
        else if (this.neat) this.praise(car, 'stop');
      } else this.fault(car, this.slowest < 1.8 ? 'rolling' : 'no-stop');
    } else if (a.kind === 'signal') {
      if (this.crossed === 'red' && this.isRed(a, clock)) this.fault(car, 'red');
      else if (this.waitedRed && !this.overLine) this.praise(car, 'wait');
    } else if (a.kind === 'yield' && !a.junction.ring) {
      if (v > 1.5 && this.cutsOff(car)) this.fault(car, 'give-way');
    } else if (a.kind === 'yield' && a.junction.ring && v > 1.5) {
      // someone in the ring, a moment away from the left
      const j = a.junction;
      const r = j.ring!;
      const mine = Math.atan2(car.y - j.y, car.x - j.x);
      const life = this.life;
      for (let i = 0; life && i < life.nCars; i++) {
        const o = life.cars[i];
        const d = Math.hypot(o.x - j.x, o.y - j.y);
        if (Math.abs(o.z - j.z) > 2 || d < r.island || d > r.r + 0.5 || o.speed < 1.5) continue;
        // (the ring runs with falling angles: whoever comes at us has the larger one)
        const behind = wrap(Math.atan2(o.y - j.y, o.x - j.x) - mine) * r.lane;
        if (behind > 1 && behind < 2.5 + o.speed * 0.9) {
          this.fault(car, 'ring-yield');
          break;
        }
      }
    }
  }

  /**
   * Driving out of a side street right before somebody: a car from the left (whatever way one turns, its lane
   * is crossed) that comes fast – it neither stops nor turns off here – and is there in a moment.
   */
  private cutsOff(car: CarState): boolean {
    const life = this.life;
    const hx = Math.sin(car.heading);
    const hy = Math.cos(car.heading);
    for (let i = 0; life && i < life.nCars; i++) {
      const o = life.cars[i];
      if (o.speed < 6.5 || o.blocking || Math.abs(o.z - car.z) > 2) continue;
      // (its way runs from our left to our right)
      if (-Math.sin(o.heading) * hy + Math.cos(o.heading) * hx < 0.85) continue;
      const rx = o.x - car.x;
      const ry = o.y - car.y;
      const left = rx * hy - ry * hx - o.hl;
      const ahead = rx * hx + ry * hy;
      if (left > 1 && left < o.speed * 1.5 && ahead > 0 && ahead < car.hl + 8) return true;
    }
    return false;
  }

  // ---- turn signals -----------------------------------------------------------------------------------

  /** forgotten: a reminder first for learners, then points, up to a limit */
  private unsignalled(car: CarState, code: 'no-signal' | 'ring-signal' | 'lane-signal'): void {
    const full = this.signals === 'full';
    const reminder = !full && this.signalMissed === 0;
    this.signalMissed++;
    const left = SIGNAL_MOST[this.signals] - this.signalLost;
    if (left <= 0) return;
    const points = reminder ? 0 : Math.min(left, full ? FAULTS[code].points : 1);
    this.signalLost += points;
    if (points) this.fault(car, code, points);
    else this.onEvent({ t: this.t, x: car.x, y: car.y, kind: 'fault', code, topic: FAULTS[code].topic, points });
  }

  private lately = (at: number): boolean => this.driven - at < SIGNAL_REACH;

  /**
   * Signals before a turn at a junction, on the way out of a roundabout and before a change of lanes. Judged when
   * it is clear what the driver did, by the way the streets run: following a bend is no turn, and a signal that was
   * on shortly before counts, however early it went off again.
   */
  private signalling(car: CarState, p: Place, hx: number, hy: number): void {
    const j = p.junction;
    if (car.speed < -0.5) this.turning = null;
    else if (j && j !== this.within && j.ends.length > 2 && j.kind !== 'taper') {
      // (two junctions a few steps apart are driven as one)
      if (this.turning) this.turning.ring ||= !!j.ring;
      // (the way before it: from the street that was left a moment ago)
      else if (this.t - this.wayAt < 1.5) this.turning = { ring: !!j.ring, street: this.wayE, hx: this.wayX, hy: this.wayY, begun: false, left: false, right: false, t: this.t };
    }
    this.within = j;
    const w = this.turning;
    if (w) {
      if (w.ring) {
        // (the way out is what counts: whatever was signalled until then)
        w.right = this.lately(this.litR);
      } else if (!w.begun) {
        w.left = this.lately(this.litL);
        w.right = this.lately(this.litR);
        w.begun = Math.abs(w.hx * hy - w.hy * hx) > Math.sin(TURNING) || w.hx * hx + w.hy * hy < 0;
      }
      if (p.edge && p.dir && !j && p.since > 2.5) {
        this.turning = null;
        // + = to the right (y runs south)
        const by = Math.atan2(w.hx * p.hy - w.hy * p.hx, w.hx * p.hx + w.hy * p.hy);
        // (still on the same street: it runs across a junction of others)
        if (p.against < 2 && this.t - this.lastHit > 3 && p.edge !== w.street) {
          if (w.ring) {
            if (!w.right) this.unsignalled(car, 'ring-signal');
          } else if (Math.abs(by) > TURN && Math.abs(by) < 2.5 && !(by > 0 ? w.right : w.left)) this.unsignalled(car, 'no-signal');
        }
      } else if (this.t - w.t > 60 || (!p.edge && !j && p.surface !== 'asphalt')) this.turning = null;
    }
    if (p.edge && p.dir) {
      this.wayX = p.hx;
      this.wayY = p.hy;
      this.wayE = p.edge;
      this.wayAt = this.t;
    }
    // from one lane to the one beside it, on the open road
    const e = p.edge;
    // (where a wide street runs into a narrow one the lanes themselves swing over)
    const [from, to] = e && p.dir ? (p.dir > 0 ? [e.mouthA, e.mouthB] : [e.mouthB, e.mouthA]) : [0, 0];
    if (!e || !p.dir || p.against || e.spec.lanes.length < 3 || p.since < Math.max(15, from + 3) || p.left < to + 3) {
      this.laneEdge = null;
      this.awayAt = this.t;
      return;
    }
    let inOne = false;
    for (const l of e.spec.lanes) {
      if (l.dir !== p.dir || Math.abs(l.off - p.off) > 0.8) continue;
      inOne = true;
      if (this.laneEdge === e && Math.abs(l.off - this.laneOff) > 1.5) {
        this.laneAt = this.t;
        const right = (l.off - this.laneOff) * p.dir > 0;
        // (round something that stands there, or out of the way of a wreck: no time for that)
        if (this.roundT <= 0 && this.t - this.awayAt > 4 && this.t - this.led > 2 && this.t - this.lastHit > 3 && this.t - this.passT > 6 && !this.lately(right ? this.litR : this.litL)) this.unsignalled(car, 'lane-signal');
      }
      this.laneEdge = e;
      this.laneOff = l.off;
    }
    // (between two lanes, and yet on one: a street of the player's that runs into this one)
    if (!inOne && this.loc.q.nearestLane(car.x, car.y, car.z, 0.6, (l) => l.edge !== e.id)) this.led = this.t;
    // somebody slow or standing right ahead in the lane: whoever goes round him has other things to do
    if (this.room < 14 && this.leadV < 2) this.passT = this.t;
  }

  // ---- speed ------------------------------------------------------------------------------------------

  private speeding(dt: number, car: CarState, p: Place, v: number): void {
    const kmh = v * KMH;
    if (p.limit && p.limit !== this.limit) {
      if (p.limit < this.limit) {
        // time to slow down behind the sign
        if (this.grace <= 0) this.oldLimit = this.limit;
        this.grace = 3 + (this.limit - p.limit) / 10;
      } else this.grace = 0;
      this.limit = p.limit;
    }
    this.grace -= dt;
    this.fastMute -= dt;
    this.slowMute -= dt;
    const limit = this.grace > 0 ? Math.max(this.oldLimit, this.limit) : this.limit;
    if (!limit) return;
    const over = kmh - limit;
    if (over > tolerance(limit)) {
      this.fastT += dt;
      const tier = over > 30 ? 3 : over > 15 ? 2 : 1;
      if (this.fastT > (tier === 1 ? 1.2 : 0.8)) {
        const again = this.fastMute <= 0;
        if (again || tier > this.fastTier) {
          const code = tier === 3 ? 'fastest' : tier === 2 ? 'faster' : 'fast';
          // (the same burst of speed getting worse: the difference)
          const had = again || !this.fastTier ? 0 : FAULTS[this.fastTier === 2 ? 'faster' : 'fast'].points;
          this.fault(car, code, FAULTS[code].points - had);
          this.fastTier = again ? tier : Math.max(tier, this.fastTier);
          this.fastMute = 14;
        }
      }
    } else if (over < 2) {
      this.fastT = Math.max(0, this.fastT - dt * 2);
      if (!this.fastT) this.fastTier = 0;
      if (!this.fastT && this.fastMute > 2) this.fastMute = 2;
    }
    // too slow for no reason: an empty street, nothing to stop for
    const a = p.edge ? this.loc.approach(p.edge, p.dir) : null;
    // (getting faster is no dawdling, whatever the vehicle can do; nor is keeping one's distance to somebody slow)
    this.easeV += (v - this.easeV) * Math.min(1, dt / 1.5);
    const gaining = v - this.easeV > 0.3;
    const reason = this.room < 30 || (this.room < 50 && this.leadV < v + 3) || gaining || this.t - this.meeting < 4 || this.t - this.hazard < 6 || this.t - this.lastFault < 5 || this.t - this.lastHit < 10;
    const open = p.edge !== null && p.since > 25 && p.left > (a && a.kind !== 'free' ? 45 : 15);
    if (open && !reason && v > STILL && kmh < limit * 0.45 && this.grace <= 0) this.slowT += dt;
    else this.slowT = Math.max(0, this.slowT - dt);
    const mustWait = a?.kind === 'signal' && this.color !== 'green';
    if (v < STILL && (this.room < 30 || mustWait || this.t - this.hazard < 1 || this.t - this.company < 1)) this.held += dt;
    // (off the road it may be stuck: no dawdling)
    if (v < STILL && !reason && !mustWait && p.edge && p.surface === 'asphalt' && this.t - this.company > 4) this.standT += dt;
    else this.standT = 0;
    if ((this.slowT > 9 || this.standT > 18) && this.slowMute <= 0) {
      this.slowT = this.standT = 0;
      this.slowMute = 15;
      this.fault(car, 'slow');
    }
  }

  // ---- lane -------------------------------------------------------------------------------------------

  private lanes(dt: number, car: CarState, p: Place, v: number): void {
    const moved = v * dt;
    if (p.edge) this.alley = p.edge.spec.right < NARROW;
    if (this.alley && (this.roundT > 0 || this.t - this.meeting < 2)) {
      // (no way past somebody in an alley but over the pavement)
      this.offMute = Math.max(this.offMute, 0.5);
      this.offT = this.offD = 0;
    }
    this.sideMute -= dt;
    this.wayMute -= dt;
    this.offMute -= dt;
    this.wheelMute -= dt;
    this.lineMute -= dt;
    this.ringMute -= dt;
    const forward = car.speed > 0.7;
    const inLane = () => this.loc.onLane(car.x, car.y, car.z, Math.sin(car.heading), Math.cos(car.heading));

    // off the road; a tight corner cut over the kerb is a smaller thing, and known only when it is over
    const on = p.surface === 'asphalt' || (v > 0.7 && inLane());
    if (!on && v > 0.7) {
      this.offT += dt;
      this.offD += moved;
      this.backOn = 0;
      const corner = p.junction !== null || (p.edge !== null && (p.since < 10 || p.left < 10));
      if (this.offT > 0.5 && this.offD > (corner ? CORNER_CUT : 2) && this.offMute <= 0) {
        this.offMute = 10;
        this.wheelMute = Math.max(this.wheelMute, 5);
        this.fault(car, 'off-road');
      }
    } else if (on) {
      if (this.offT > 0.5 && this.offD > 2.5 && this.offMute <= 0 && this.wheelMute <= 0) {
        this.wheelMute = 5;
        this.fault(car, 'wheels');
      }
      this.offT = this.offD = 0;
      this.backOn += dt;
      if (this.backOn > 2 && this.offMute > 0) this.offMute = 0;
    }

    // over the centre line, or against the traffic
    const street = p.edge && on && forward && this.offMute <= 0 && !(p.against && inLane()) ? p : null;
    if (street && street.against === 2) {
      this.wayT += dt;
      this.wayD += moved;
      if (this.wayT > 1.2 && this.wayD > 6 && this.wayMute <= 0) {
        this.wayMute = 12;
        this.sideMute = 6;
        // (a sign at the mouth of a one-way street says it; where there is none to be seen, this is the first word)
        const e = street.edge!;
        const mouth = e.spec.oneWay && street.since < 45;
        if (mouth && this.unseen.has(noEntryId(e.id, street.dir > 0 ? 'a' : 'b'))) this.onEvent({ t: this.t, x: car.x, y: car.y, kind: 'fault', code: 'no-entry', topic: 'signs', points: 0 });
        else this.fault(car, mouth ? 'no-entry' : 'wrong-way');
      }
    } else if (p.edge && p.against === 0 && p.dir) {
      this.wayT = this.wayD = 0;
      this.wayMute = Math.min(this.wayMute, 2);
    }
    if (street && street.against === 1 && this.roundT <= 0 && street.since > 5) {
      this.sideT += dt;
      this.sideD += moved;
      if (this.sideT > 1.3 && this.sideD > 5 && this.sideMute <= 0) {
        this.sideMute = 9;
        this.fault(car, 'wrong-side');
      }
    } else if (p.edge && p.against === 0) {
      this.sideT = this.sideD = 0;
      this.sideMute = Math.min(this.sideMute, 2);
    }

    // two wheels on the pavement, away from the tight corners
    const e = p.edge;
    if (on && e && forward && this.roundT <= 0 && this.t - this.meeting > 2 && p.dir && p.since > 9 && p.left > 9 && e.spec.sidewalk > 0) {
      const sp = e.spec;
      const reach = car.hw * 0.8;
      const kerb = p.off + reach > sp.right + 0.12 || p.off - reach < -sp.left - 0.12 || (sp.median && Math.abs(p.off) - reach < sp.median.half - 0.12);
      if (kerb && !inLane()) {
        this.wheelT += dt;
        if (this.wheelT > 1 && this.wheelMute <= 0) {
          this.wheelMute = 8;
          this.fault(car, 'wheels');
        }
      } else {
        this.wheelT = 0;
        this.wheelMute = Math.min(this.wheelMute, 1.5);
      }
    } else this.wheelT = 0;

    // on the line between two lanes for a long way
    if (e && on && forward && e.spec.lanes.length > 2 && p.dir && !p.against && p.since > 30 && p.left > 30 && v > 5) {
      let d = Infinity;
      for (const l of e.spec.lanes) if (l.dir === p.dir) d = Math.min(d, Math.abs(l.off - p.off));
      if (d > 1.05) this.lineT += dt;
      else this.lineT = 0;
      if (this.lineT > 5 && this.lineMute <= 0) {
        this.lineMute = 12;
        this.lineT = 0;
        this.fault(car, 'straddle');
      }
    } else this.lineT = 0;

    // roundabouts: which way round
    const j = p.junction;
    if (j?.ring && Math.hypot(car.x - j.x, car.y - j.y) < j.ring.r + 0.5) {
      const a = Math.atan2(car.y - j.y, car.x - j.x);
      if (this.ringId !== j.id) {
        this.ringId = j.id;
        this.ringTurn = 0;
        this.ringFrom = this.t;
      } else this.ringTurn += wrap(a - this.ringA);
      this.ringA = a;
      // (rising angles are the wrong way; a sharp right out of the first exit hardly turns at all)
      if (this.ringTurn > 0.6 && forward && this.ringMute <= 0) {
        if (inLane()) this.ringTurn = 0; // (another street of the player's runs across it)
        else {
          this.ringMute = 15;
          this.ringTurn = -9;
          this.fault(car, 'ring-way');
        }
      }
    } else if (this.ringId && !(j && j.id === this.ringId)) {
      if (this.ringTurn < -0.5 && this.ringTurn > -8 && this.lastFault < this.ringFrom - 1.5) this.praise(car, 'ring');
      this.ringId = '';
    }
  }

  // ---- smoothness -------------------------------------------------------------------------------------

  private smoothness(dt: number, car: CarState, v: number): void {
    this.brakeMute -= dt;
    this.turnMute -= dt;
    const s = this.speeds;
    // (a ring of the last BACK looks)
    s[this.nSpeed % BACK] = v;
    this.nSpeed++;
    let top = 0;
    const n = Math.min(BACK, this.nSpeed);
    for (let i = 0; i < n; i++) top = Math.max(top, s[i]);
    // (the keys brake fully or not at all: a hard stop for a sign or a light is only one from a high speed)
    const a = this.ahead;
    const stopHere = a && this.toLine < 25 && (a.kind === 'stop' || (a.kind === 'signal' && this.color !== 'green'));
    if (top - v > (stopHere ? 13.5 : 8.9) && this.brakeMute <= 0 && this.t - this.hazard > 2.5 && this.t - this.lastHit > 2) {
      this.brakeMute = 6;
      this.fault(car, 'brake');
    }
    if (this.lastHeading !== null) {
      const lateral = (Math.abs(wrap(car.heading - this.lastHeading)) / dt) * v;
      if (lateral > 7 && v > 6 && this.t - this.hazard > 1.5 && this.t - this.lastHit > 2) {
        this.turnT += dt;
        if (this.turnT > 0.7 && this.turnMute <= 0) {
          this.turnMute = 6;
          this.fault(car, 'swerve');
        }
      } else this.turnT = Math.max(0, this.turnT - dt * 2);
    }
    this.lastHeading = car.heading;
  }

  /** fastest of the last looks (what the car did before a hit took its speed) */
  private speedBefore(): number {
    let top = 0;
    for (let i = 1; i <= Math.min(4, this.nSpeed); i++) top = Math.max(top, this.speeds[(this.nSpeed - i) % BACK]);
    return top;
  }

  /** The physics reports a hit. Whoever stands, or is hit from behind or on the flank, did nothing wrong. */
  hit(car: CarState, h: Hit): void {
    // (a kerb is no wall: wheels on the pavement are judged by themselves)
    if (h.dv < 0.9 || h.low) return;
    const v = Math.max(this.speedBefore(), Math.abs(car.speed));
    const recent = this.t - this.lastFault < 5;
    const cont = this.t - this.lastHit < 5;
    let mine = v > 1;
    if (h.other === 'traffic' && mine) {
      const behind = h.forward < -car.hl * 0.5;
      const flank = Math.abs(h.side) > car.hw * 0.6 && h.forward < car.hl * 0.55;
      // a car that comes out of a side street before us: we had the right of way
      const across = h.heading !== undefined && Math.abs(Math.cos(h.heading - car.heading)) < 0.75;
      const gaveWay = this.t - this.lastEnter < 6 && (this.lastKind === 'stop' || this.lastKind === 'yield');
      const lawful = !recent && this.place.against === 0 && this.place.surface === 'asphalt';
      if ((behind && car.speed > -0.3) || (lawful && (across ? !gaveWay : flank))) mine = false;
      // (two mirrors that touch in an alley too narrow for two)
      if (lawful && h.dv < 3 && this.t - this.meeting < 2) mine = false;
      // on our own half of the street, or in our own lane and run into by somebody faster
      const p = this.place;
      const e = p.edge;
      const way = h.heading === undefined ? 0 : Math.cos(h.heading - car.heading);
      if (lawful && e && way < -0.7 && !e.spec.oneWay && p.off * p.dir - car.hw > -0.25) mine = false;
      if (lawful && e && way > 0.75 && (h.speed ?? 0) > v + 1 && this.t - this.laneAt > 4 && e.spec.lanes.some((l) => l.dir === p.dir && Math.abs(l.off - p.off) < 0.8)) mine = false;
      if (behind) this.shoved = this.t;
    }
    if (h.astray && !recent && this.place.against === 0 && this.place.surface === 'asphalt') mine = false;
    if (!cont) this.hitPoints = 0;
    this.lastHit = this.t;
    if (!mine) {
      if (!cont && h.other === 'traffic') this.praise(car, 'blameless');
      return;
    }
    // (the corners of the small streets are tight: brushing who waits at the line there is worth a word, no points,
    // and a knock is not yet a crash)
    const tight = h.waits && !recent && (this.place.junction || (this.place.edge && this.place.since < 10));
    const code = h.dv < (tight ? 5 : 3) ? 'bump' : 'crash';
    if (tight && h.dv < 3) {
      if (!cont) this.onEvent({ t: this.t, x: car.x, y: car.y, kind: 'fault', code, topic: FAULTS[code].topic, points: 0 });
      return;
    }
    const points = FAULTS[code].points - this.hitPoints;
    if (points <= 0) return;
    this.hitPoints = FAULTS[code].points;
    this.fault(car, code, points);
  }
}

export type { RoadUser, StreetLife };
