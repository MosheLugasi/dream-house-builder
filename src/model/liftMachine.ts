import type { LiftType } from './lift';

/**
 * The lift's controller: where the cabin is, its doors, and the floors asked for. Pure and
 * deterministic (advanced by `update(dt)`), so it is unit-tested without a browser. Play state only:
 * nothing here is ever written to the project.
 *
 * Floors are indices into `stops` (heights above the lowest floor). Requests are served first come,
 * first served; a request for the floor the cabin stands at opens its doors (again).
 */
export type LiftPhase = 'idle' | 'opening' | 'open' | 'closing' | 'moving';

export interface LiftEvent {
  type: 'opening' | 'opened' | 'closing' | 'closed' | 'depart' | 'arrive';
  /** the floor it happens at (departures: the floor left) */
  floor: number;
}

export interface LiftMotion {
  /** top speed, m/s */
  speed: number;
  /** m/s² (also the braking) */
  accel: number;
  /** seconds for the doors to open or close */
  doorTime: number;
  /** seconds the doors stay open when nobody asks for anything */
  dwell: number;
  /** seconds they stay open once another floor was asked for */
  dwellShort: number;
}

export const LIFT_MOTION: Record<LiftType, LiftMotion> = {
  home: { speed: 0.85, accel: 0.55, doorTime: 1.3, dwell: 6, dwellShort: 1.2 },
  glass: { speed: 1.0, accel: 0.6, doorTime: 1.2, dwell: 6, dwellShort: 1.2 },
  platform: { speed: 0.45, accel: 0.4, doorTime: 0.9, dwell: 7, dwellShort: 1.0 },
};

export class LiftMachine {
  readonly stops: number[];
  readonly motion: LiftMotion;
  /** cabin floor height (same frame as `stops`) */
  y: number;
  /** vertical speed, m/s */
  v = 0;
  /** the floor the cabin stands at, or the last one it left */
  floor: number;
  /** 0 closed … 1 open (the cabin's doors and the landing doors of `floor`) */
  doors = 0;
  phase: LiftPhase = 'idle';
  /** floors asked for, in order */
  queue: number[] = [];
  /** someone stands in the doorway: closing doors open again, open ones wait */
  obstructed = false;
  /** the doors stay open while true (somebody still choosing on the way in) */
  holdOpen = false;
  private hold = 0;
  private events: LiftEvent[] = [];

  constructor(stops: number[], start = 0, motion: LiftMotion = LIFT_MOTION.home) {
    this.stops = stops.length ? stops.slice() : [0];
    this.motion = motion;
    this.floor = Math.max(0, Math.min(this.stops.length - 1, start));
    this.y = this.stops[this.floor];
  }

  /** the floor being travelled to (null unless moving) */
  get target(): number | null {
    return this.phase === 'moving' ? (this.queue[0] ?? null) : null;
  }

  /** +1 going up, -1 down, 0 standing */
  get direction(): -1 | 0 | 1 {
    const t = this.target;
    if (t === null) return 0;
    return this.stops[t] > this.y ? 1 : this.stops[t] < this.y ? -1 : 0;
  }

  /** the floor the indicator shows: the nearest one */
  get shown(): number {
    let best = 0;
    for (let i = 1; i < this.stops.length; i++) if (Math.abs(this.stops[i] - this.y) < Math.abs(this.stops[best] - this.y)) best = i;
    return best;
  }

  /** the cabin stands at a floor (not travelling) */
  get standing(): boolean {
    return this.phase !== 'moving';
  }

  /** how far the landing doors of floor `f` are open */
  landingOpen(f: number): number {
    return this.phase !== 'moving' && f === this.floor ? this.doors : 0;
  }

  /** a request is waiting for this floor (its button is lit) */
  requested(f: number): boolean {
    return this.queue.includes(f);
  }

  /** Ask for a floor (a cabin button or a landing's call button). */
  request(f: number): void {
    if (!Number.isInteger(f) || f < 0 || f >= this.stops.length) return;
    if (f === this.floor && this.phase !== 'moving') {
      // already here: open (again), or keep the doors open a little longer
      if (this.phase === 'idle' || this.phase === 'closing') this.setPhase('opening');
      else if (this.phase === 'open') this.hold = Math.max(this.hold, this.motion.dwell);
      return;
    }
    if (this.queue.includes(f)) return;
    this.queue.push(f);
    // somebody inside chose another floor: do not keep them waiting with the doors open
    if (this.phase === 'open') this.hold = Math.min(this.hold, this.motion.dwellShort);
  }

  /** Forget every request and park (closed) at a floor: walk mode ended or the lift was rebuilt. */
  reset(floor = 0): void {
    this.queue = [];
    this.floor = Math.max(0, Math.min(this.stops.length - 1, floor));
    this.y = this.stops[this.floor];
    this.v = 0;
    this.doors = 0;
    this.phase = 'idle';
    this.obstructed = false;
    this.holdOpen = false;
  }

  /** Advance by `dt` seconds; returns what happened (sounds, the rider getting on / off). */
  update(dt: number): LiftEvent[] {
    this.events = [];
    dt = Math.max(0, Math.min(dt, 0.1));
    const m = this.motion;
    switch (this.phase) {
      case 'idle':
        this.queue = this.queue.filter((f) => f !== this.floor);
        if (this.queue.length) this.depart();
        break;
      case 'opening':
        this.doors = Math.min(1, this.doors + dt / m.doorTime);
        if (this.doors >= 1) {
          this.queue = this.queue.filter((f) => f !== this.floor);
          this.hold = this.queue.length ? m.dwellShort + 1 : m.dwell;
          this.setPhase('open');
        }
        break;
      case 'open':
        if (!this.obstructed && !this.holdOpen) this.hold -= dt;
        if (this.hold <= 0) this.setPhase('closing');
        break;
      case 'closing':
        if (this.obstructed) {
          this.setPhase('opening');
          break;
        }
        this.doors = Math.max(0, this.doors - dt / m.doorTime);
        if (this.doors <= 0) {
          this.setPhase('idle');
          this.queue = this.queue.filter((f) => f !== this.floor);
          if (this.queue.length) this.depart();
        }
        break;
      case 'moving': {
        const t = this.queue[0];
        if (t === undefined) {
          // (cannot happen: every request has a floor) – stop at the nearest one
          this.queue.push(this.shown);
          break;
        }
        const goal = this.stops[t];
        const dist = goal - this.y;
        const dir = Math.sign(dist);
        // trapezoidal speed profile: accelerate, cruise, brake to arrive with zero speed
        const brake = Math.sqrt(2 * m.accel * Math.abs(dist));
        const want = dir * Math.min(m.speed, brake);
        const dv = want - this.v;
        this.v += Math.sign(dv) * Math.min(Math.abs(dv), m.accel * 2 * dt);
        // (never slower than a creep near the end, never past the floor)
        if (Math.abs(this.v) < 0.04 && Math.abs(dist) > 0.002) this.v = dir * 0.04;
        const step = this.v * dt;
        if (Math.abs(step) >= Math.abs(dist) || Math.abs(dist) < 0.002) {
          this.y = goal;
          this.v = 0;
          this.floor = t;
          this.queue.shift();
          this.queue = this.queue.filter((f) => f !== t);
          this.events.push({ type: 'arrive', floor: t });
          this.setPhase('opening');
        } else this.y += step;
        break;
      }
    }
    return this.events;
  }

  private depart(): void {
    this.phase = 'moving';
    this.v = 0;
    this.events.push({ type: 'depart', floor: this.floor });
  }

  private setPhase(p: LiftPhase): void {
    this.phase = p;
    const type = p === 'opening' ? 'opening' : p === 'open' ? 'opened' : p === 'closing' ? 'closing' : p === 'idle' ? 'closed' : null;
    if (type) this.events.push({ type, floor: this.floor });
  }
}
