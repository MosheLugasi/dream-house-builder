import { getFurniture } from '../../src/catalog';
import { DriveJudge, type CarState, type JudgeEvent, type SignalRules } from '../../src/game/minigames/driving/judge';
import type { RoadLocator } from '../../src/game/minigames/driving/locate';
import { lineAt, project, type Line, type RoutePlan } from '../../src/game/minigames/driving/route';
import { approachOf, SPEED_LIMIT } from '../../src/model/roads/rules';
import { signalState } from '../../src/model/roads/signals';
import type { StreetLife } from '../../src/model/roads/users';
import type { PlanarVelocity } from '../../src/physics/drive';
import { TurnSignal } from '../../src/physics/turnSignal';
import { easyCap, groundTraction } from '../../src/physics/vehicleParams';
import { steerToward, tunedParams, VehicleSim } from '../../src/physics/vehicleSim';

/**
 * A simulated driver: a bicycle model that steers after a route's driving line and keeps the rules it reads
 * from the lane graph (not from the judge) – with bad habits switched on for the tests.
 */
export interface Habits {
  /** m/s of the speed driven, from the limit (km/h) at route place s */
  speed?: (limit: number, s: number) => number;
  ignoreStops?: boolean;
  /** crawl over stop lines at this speed instead of stopping */
  rollAt?: number;
  ignoreLights?: boolean;
  /** meters to the right of the line at route place s */
  drift?: (s: number) => number;
  /** hard braking at this route place down to standing */
  slamAt?: number;
  /** somebody at the arrow keys of the real car (this catalog id): all or nothing, decided a few times a second */
  keys?: string;
  /** works the lever of the turn signals: where the route asks for it (default), or never */
  signals?: 'asked' | 'never';
  rules?: SignalRules;
  life?: StreetLife;
  /** the others: moves them on by one tick around this car. The driver minds them (`life` is what comes back) */
  among?: (car: CarState, dt: number) => void;
  /** signs nobody can see (sight.ts), for the examiner */
  unseen?: ReadonlySet<string>;
  onTick?: (car: CarState, s: number, t: number, judge: DriveJudge) => void;
  dt?: number;
  maxT?: number;
}

export interface Drive {
  events: JudgeEvent[];
  faults: string[];
  time: number;
  done: boolean;
  judge: DriveJudge;
  /** longest distance from the line */
  off: number;
  /** how often the lever of the turn signals was pressed */
  presses: number;
  /** touched somebody (his number in `life`, and who was faster) */
  touches: Array<{ who: number; t: number; x: number; y: number; mine: number; his: number }>;
}

interface StopAt {
  s: number;
  kind: 'stop' | 'signal' | 'yield';
  group: number;
  done: boolean;
  still: number;
  /** decided when it turned yellow: too close to stop */
  go?: boolean;
}

export function drive(loc: RoadLocator, plan: Line & Pick<RoutePlan, 'legs' | 'of' | 'cum' | 'cues'>, phase: number, h: Habits = {}): Drive {
  const g = loc.q.geom;
  const events: JudgeEvent[] = [];
  const judge = new DriveJudge(loc, h.life ?? null, (e) => events.push(e), h.rules, h.unseen);
  const lever = new TurnSignal();
  let glance = 0;
  let presses = 0;
  const start = lineAt(plan, 0);
  const car: CarState = { x: start.x, y: start.y, z: start.z, heading: start.heading, speed: 0, hl: 2.15, hw: 0.92 };
  // where the lane graph asks for a stop
  const stops: StopAt[] = [];
  const limits: number[] = [];
  let last = 30;
  for (let i = 0; i < plan.legs.length; i++) {
    const l = g.lanes[plan.legs[i].lane];
    const e = l.edge ? g.edgeById.get(l.edge) : undefined;
    if (l.kind === 'road' && e) last = SPEED_LIMIT[e.kind];
    limits.push(last);
    const c = l.control;
    if (l.kind !== 'link' || !c || c.kind === 'yield') continue;
    const from = g.lanes[plan.legs[i - 1]?.lane ?? -1];
    const j = g.junctionById.get(l.node ?? '')!;
    const fe = from?.edge ? g.edgeById.get(from.edge)! : null;
    const end = j.ends.find((x) => x.edge === fe && loc.approaches.get(`${x.edge.id}|${x.end}`)?.dir === dirOf(fe!, from));
    const line = end ? approachOf(j, end)!.line : 1;
    const k = plan.of.indexOf(i);
    const mouth = plan.cum[Math.max(0, k)] - (plan.cum[Math.max(0, k)] - plan.cum[Math.max(0, k - 1)]);
    stops.push({ s: mouth - line - car.hl - 0.7, kind: c.kind === 'ring' ? 'yield' : c.kind, group: c.group ?? 0, done: false, still: 0 });
  }
  const dt = h.dt ?? 1 / 30;
  let s = 0;
  let t = 0;
  let off = 0;
  let slam = false;
  const p = { x: 0, y: 0, z: 0, heading: 0 };
  const q = { x: 0, y: 0, z: 0, heading: 0 };
  const maxT = h.maxT ?? 1500;
  const rig = h.keys ? keyboard(h.keys) : null;
  const others = h.among && h.life ? new Others(plan, h.life) : null;
  const touches: Drive['touches'] = [];
  while (t < maxT && s < plan.len - 0.6) {
    const near = project(plan, car.x, car.y, s - 4, s + 12);
    s = Math.max(s, near.s);
    if (!h.drift) off = Math.max(off, near.d);
    // pure pursuit from the rear axle
    const base = 2.5;
    const rx = car.x - (Math.sin(car.heading) * base) / 2;
    const ry = car.y - (Math.cos(car.heading) * base) / 2;
    const look = h.keys ? 4.2 + car.speed * 0.5 : 3.2 + car.speed * 0.32;
    lineAt(plan, s + look - base / 2, p);
    const side = h.drift?.(s + look) ?? others?.aside ?? 0;
    const px = p.x - Math.cos(p.heading) * side;
    const py = p.y + Math.sin(p.heading) * side;
    let a = Math.atan2(px - rx, py - ry) - car.heading;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    const dist = Math.max(1.5, Math.hypot(px - rx, py - ry));
    const steer = Math.max(-0.62, Math.min(0.62, Math.atan((2 * Math.sin(a) * base) / dist)));
    // how fast: the limits here and after the next sign, the curves, the stops
    const leg = plan.of[Math.min(plan.of.length - 1, Math.max(0, plan.cum.findIndex((c) => c > s)))];
    const pace = h.speed ?? ((l: number) => (l * 0.92) / 3.6);
    let v = pace(limits[leg], s);
    for (let d = 5; d < 70; d += 5) {
      const at = plan.cum.findIndex((c) => c > s + d);
      if (at < 0) break;
      if (!h.speed) v = Math.min(v, Math.sqrt((pace(limits[plan.of[at]], s + d)) ** 2 + 2 * 2.5 * d));
    }
    for (let d = 1; d < 40; d += 2) {
      lineAt(plan, s + d - 1.5, p);
      lineAt(plan, s + d + 1.5, q);
      const k = Math.abs(Math.atan2(Math.sin(q.heading - p.heading), Math.cos(q.heading - p.heading))) / 3;
      if (k > 0.005) v = Math.min(v, Math.sqrt(2.2 / k + 2 * 2.2 * Math.max(0, d - 2)));
    }
    let brake = 9;
    for (const x of stops) {
      if (x.done) continue;
      const room = x.s - s;
      if (room < -6) {
        x.done = true;
        continue;
      }
      if (x.kind === 'stop') {
        if (h.ignoreStops) continue;
        if (h.rollAt !== undefined) {
          if (room > -1 && room < 30) v = Math.min(v, Math.sqrt(h.rollAt ** 2 + 2 * 3 * Math.max(0, room)));
          continue;
        }
        if (Math.abs(car.speed) < 0.05 && room < 1.2) x.still += dt;
        if (x.still > 0.4 && !others?.coming(car, s)) x.done = true;
        else v = Math.min(v, Math.sqrt(2 * 3 * Math.max(0, room)));
      } else if (x.kind === 'signal') {
        if (h.ignoreLights) continue;
        const c = signalState(x.group, phase + t);
        if (c === 'green') x.go = undefined;
        else x.go ??= c === 'yellow' && room < car.speed ** 2 / 10;
        if (c === 'green' && room > -0.5 && room < 12 && others?.coming(car, s + Math.max(0, room))) {
          // (green, but somebody comes: a left turn waits at the line)
          v = Math.min(v, Math.sqrt(2 * 3 * Math.max(0, room)));
          continue;
        }
        if (c === 'green' || x.go) continue;
        if (room > -0.8) v = Math.min(v, Math.sqrt(2 * (c === 'yellow' ? 5 : 3) * Math.max(0, room)));
      } else if (room > -1 && room < 25) {
        v = Math.min(v, Math.sqrt(16 + 2 * 3 * Math.max(0, room)));
        if (room < 9 && others?.coming(car, s + Math.max(0, room))) v = Math.min(v, Math.sqrt(2 * 3 * Math.max(0, room)));
      }
    }
    if (others) v = Math.min(v, others.behind(car, s, dt));
    if (h.slamAt !== undefined && s > h.slamAt && !slam) {
      v = 0;
      if (car.speed < 0.1) slam = true;
    }
    if (v < 0.12) v = 0;
    if (rig) rig(car, a, v, dt);
    else roll(car, v, brake, steer, base, dt);
    lineAt(plan, s, p);
    car.z = p.z + 0.05;
    t += dt;
    glance -= dt;
    if (h.signals !== 'never' && glance <= 0) {
      // (a look at the arrows every now and then)
      glance = 0.8;
      const cue = plan.cues.find((c) => s > c.from && s < c.to - 4);
      if (cue && lever.on !== cue.side) {
        lever.set(cue.side);
        presses++;
      }
    }
    lever.update(dt, car.heading, car.speed);
    car.signal = lever.on;
    h.onTick?.(car, s, t, judge);
    h.among?.(car, dt);
    others?.touched(car, dt, (i, forward, side) => {
      const o = h.life!.cars[i];
      const rx = Math.sin(car.heading) * car.speed - Math.sin(o.heading) * o.speed;
      const ry = Math.cos(car.heading) * car.speed - Math.cos(o.heading) * o.speed;
      touches.push({ who: i, t, x: car.x, y: car.y, mine: car.speed, his: o.speed });
      judge.hit(car, { dv: Math.max(1, Math.hypot(rx, ry) / 2), other: 'traffic', forward, side, heading: o.heading, waits: Math.abs(o.speed) < 1.5 });
    });
    judge.tick(dt, car, phase + t);
  }
  return { events, faults: events.filter((e) => e.kind === 'fault').map((e) => e.code), time: t, done: s >= plan.len - 1, judge, off, presses, touches };
}

/** What a careful driver makes of the others on the street. */
export class Others {
  private p = { x: 0, y: 0, z: 0, heading: 0 };
  private contact = new Map<number, number>();
  constructor(
    private line: Line,
    private life: StreetLife,
  ) {}

  /**
   * A gap in the way of whoever comes across or towards us and does not slow down: wait before it. Standing for
   * long, somebody has to begin.
   */
  private crossing(car: CarState, s: number, dt: number): number {
    this.waited = car.speed < 0.1 ? this.waited + dt : 0;
    if (this.waited > 6) this.brave = 4;
    this.brave -= dt;
    if (this.brave > 0) return 1.8;
    let v = Infinity;
    for (let i = 0; i < this.life.nCars; i++) {
      const o = this.life.cars[i];
      if (o.speed < 2 || Math.hypot(o.x - car.x, o.y - car.y) > 45 || Math.abs(o.z - car.z) > 2.5) continue;
      for (let d = 3; d < 16; d += 1.5) {
        lineAt(this.line, s + d, this.p);
        if (Math.cos(o.heading - this.p.heading) > 0.6) continue;
        const rx = this.p.x - o.x;
        const ry = this.p.y - o.y;
        const along = rx * Math.sin(o.heading) + ry * Math.cos(o.heading);
        if (along < -2 || Math.abs(-rx * Math.cos(o.heading) + ry * Math.sin(o.heading)) > o.hw + 1.2) continue;
        // (he is there while we are)
        if (along / o.speed < d / Math.max(2, car.speed) + 2.2) {
          v = Math.min(v, Math.sqrt(2 * 4 * Math.max(0, d - car.hl - 1.5)));
          break;
        }
      }
    }
    return v;
  }
  private waited = 0;
  private brave = 0;
  /** nose to nose with somebody who stands: past him on the right */
  aside = 0;

  /** how fast to be behind whoever is ahead in the way, and before a crossing somebody walks on */
  behind(car: CarState, s: number, dt: number): number {
    let v = this.crossing(car, s, dt);
    this.aside = 0;
    for (let i = 0; i < this.life.nCars; i++) {
      const o = this.life.cars[i];
      if (Math.hypot(o.x - car.x, o.y - car.y) > 45 || Math.abs(o.z - car.z) > 2.5) continue;
      const near = project(this.line, o.x, o.y, s, s + 45);
      if (near.s <= s + 0.2) continue;
      lineAt(this.line, near.s, this.p);
      const dot = Math.cos(o.heading - this.p.heading);
      const across = Math.abs(dot) > 0.7 ? o.hw : o.hl;
      if (near.d > car.hw + across + (dot < -0.7 ? -0.1 : 0.3)) {
        // (coming the other way, close by: slowly)
        if (near.d < car.hw + across + 0.4 && near.s - s < 12) v = Math.min(v, 3);
        continue;
      }
      if (this.brave > 0 && Math.abs(o.speed) < 0.3 && (dot < 0.7 || near.d > 1)) {
        if (dot < -0.7) this.aside = 0.8;
        continue;
      }
      const gap = near.s - s - car.hl - (Math.abs(dot) > 0.7 ? o.hl : o.hw) - 2;
      const his = Math.max(0, o.speed * dot);
      v = Math.min(v, Math.max(0, his + (gap - his * 0.9) * 0.5), gap <= 0 ? 0.8 * his : Math.sqrt(his * his + 2 * 3 * gap));
    }
    for (let i = 0; i < this.life.nWalkers; i++) {
      const w = this.life.walkers[i];
      if (!w.crossing || Math.hypot(w.x - car.x, w.y - car.y) > 30) continue;
      const near = project(this.line, w.x, w.y, s, s + 30);
      if (near.s <= s + car.hl || near.d > car.hw + 3) continue;
      v = Math.min(v, Math.sqrt(2 * 3 * Math.max(0, near.s - s - car.hl - 4)));
    }
    return v;
  }

  /** somebody who drives will be where our way leads, about when we are there */
  coming(car: CarState, from: number): boolean {
    for (let i = 0; i < this.life.nCars; i++) {
      const o = this.life.cars[i];
      if (o.speed < 1 || Math.hypot(o.x - car.x, o.y - car.y) > 60 || Math.abs(o.z - car.z) > 2.5) continue;
      // (behind us, or driving away with us)
      if ((o.x - car.x) * Math.sin(car.heading) + (o.y - car.y) * Math.cos(car.heading) < -1 && Math.cos(o.heading - car.heading) > 0.5) continue;
      for (let t = 0; t < 4.5; t += 0.25) {
        const x = o.x + Math.sin(o.heading) * o.speed * t;
        const y = o.y + Math.cos(o.heading) * o.speed * t;
        for (let d = 2; d < 18; d += 1.5) {
          lineAt(this.line, from + d, this.p);
          if (Math.cos(o.heading - this.p.heading) > 0.9 && d < 6) continue;
          if (Math.hypot(this.p.x - x, this.p.y - y) < 2.4) return true;
        }
      }
    }
    return false;
  }

  /** calls back once for every new contact of the boxes */
  touched(car: CarState, dt: number, hit: (i: number, forward: number, side: number) => void): void {
    for (let i = 0; i < this.life.nCars; i++) {
      const o = this.life.cars[i];
      const rx = o.x - car.x;
      const ry = o.y - car.y;
      const was = this.contact.get(i) ?? 0;
      const sh = Math.sin(car.heading);
      const ch = Math.cos(car.heading);
      // (the box of the other as a few circles along its length)
      let forward = NaN;
      let side = 0;
      if (Math.hypot(rx, ry) < 8 && Math.abs(o.z - car.z) < 2)
        for (let k = -1; k <= 1; k += 0.25) {
          const x = rx + Math.sin(o.heading) * (o.hl - o.hw) * k;
          const y = ry + Math.cos(o.heading) * (o.hl - o.hw) * k;
          const f = x * sh + y * ch;
          const l = x * ch - y * sh;
          const df = Math.max(0, Math.abs(f) - car.hl);
          const dl = Math.max(0, Math.abs(l) - car.hw);
          if (Math.hypot(df, dl) < o.hw - 0.12) {
            forward = Math.max(-car.hl, Math.min(car.hl, f));
            side = Math.max(-car.hw, Math.min(car.hw, l));
            break;
          }
        }
      if (Number.isNaN(forward)) this.contact.set(i, Math.max(0, was - dt));
      else {
        if (!was) hit(i, forward, side);
        this.contact.set(i, 1);
      }
    }
  }
}

/** a bicycle model: the middle of the car */
function roll(car: CarState, v: number, brake: number, steer: number, base: number, dt: number): void {
  car.speed = Math.max(0, car.speed + Math.max(-brake * dt, Math.min(2.6 * dt, v - car.speed)));
  const beta = Math.atan(Math.tan(steer) / 2);
  car.x += Math.sin(car.heading + beta) * car.speed * dt;
  car.y += Math.cos(car.heading + beta) * car.speed * dt;
  car.heading += ((car.speed * Math.cos(beta) * Math.tan(steer)) / base) * dt;
}

/** the game's own car (physics/vehicleSim.ts, easy driving) under the arrow keys */
function keyboard(id: string): (car: CarState, aim: number, v: number, dt: number) => void {
  const p = tunedParams(getFurniture(id)!)!;
  const sim = new VehicleSim(p);
  sim.env.easy = true;
  sim.env.cap = easyCap(p);
  const g = groundTraction(p, 'asphalt');
  sim.env.grip.fill(g.grip);
  sim.env.rolling.fill(g.rolling);
  const vel: PlanarVelocity = { vx: 0, vz: 0, w: 0 };
  let wheels = 0;
  let turn = 0;
  let gas = 0;
  let look = 0;
  return (car, aim, v, dt) => {
    look -= dt;
    if (look <= 0) {
      look = 0.13;
      // (positive aim = to the left; + = right for the keys)
      const need = car.speed < 1 ? 0 : aim;
      turn = Math.abs(need) < 0.05 ? 0 : -Math.sign(need);
      gas = v < 0.1 ? -1 : car.speed < v - 0.4 ? 1 : car.speed > v + 1 ? -1 : 0;
    }
    const side = vel.vx * Math.cos(car.heading) - vel.vz * Math.sin(car.heading);
    wheels = steerToward(p, wheels, turn, car.speed, side, dt, true, vel.w);
    const c = sim.controls;
    c.steer = wheels;
    c.direction = 1;
    c.throttle = gas > 0 ? 1 : 0;
    c.brake = gas < 0 ? 1 : gas === 0 ? (Math.abs(car.speed) < 1.2 ? 1 : 0.1) : 0;
    sim.step(vel, car.heading, dt);
    car.x += vel.vx * dt;
    car.y += vel.vz * dt;
    car.heading += vel.w * dt;
    car.speed = vel.vx * Math.sin(car.heading) + vel.vz * Math.cos(car.heading);
  };
}

function dirOf(e: { line: Array<{ x: number; y: number; tx: number; ty: number }> }, l: { pts: number[]; len: number }): 1 | -1 {
  const x = l.pts[0];
  const y = l.pts[1];
  let best = e.line[0];
  let d = Infinity;
  for (const s of e.line) {
    const q = Math.hypot(s.x - x, s.y - y);
    if (q < d) {
      d = q;
      best = s;
    }
  }
  return (l.pts[3] - x) * best.tx + (l.pts[4] - y) * best.ty > 0 ? 1 : -1;
}
