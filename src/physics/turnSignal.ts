/**
 * The turn signals of a motor vehicle: which side blinks, when the lamps are lit, and when the lever falls back
 * by itself – after the turn, after a change of lanes, or when nothing came of it. Pure (the walk controller
 * feeds it, the examiner of the driving contest and the lamps read it). Play state only.
 */

/** 1 = left, 2 = right, 3 = hazard lights (both), 0 = off */
export type Signal = 0 | 1 | 2 | 3;
export const LEFT = 1;
export const RIGHT = 2;
export const HAZARD = 3;

/** one blink (on, then off), s: 77 a minute, as the cabins of the detailed cars have it */
export const BLINK = 0.78;
/** a bend tighter than this radius is a turn, wider is only the road (m) */
const TURN_RADIUS = 45;
/** turned this far = that was the turn (rad) */
const TURNED = 0.5;
/** nothing came of it after this many meters */
const FORGOTTEN = 130;
/** a neighbouring lane is this far to the side (m) */
const LANE_NEAR = 2.2;
const LANE_FAR = 5.5;

const wrap = (a: number) => (a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a);

export class TurnSignal {
  on: Signal = 0;
  /** seconds into the blink */
  clock = 0;
  private turned = 0;
  private straight = 0;
  private driven = 0;
  private aside = 0;
  /** furthest the nose pointed to the side that blinks (rad) */
  private peak = 0;
  private heading = NaN;
  private from = NaN;

  /** are the lamps lit right now */
  get lit(): boolean {
    return this.on !== 0 && this.clock < BLINK / 2;
  }

  /** the lever: the same side again = off */
  press(side: Signal): void {
    this.set(this.on === side ? 0 : side);
  }

  set(side: Signal): void {
    if (side === this.on) return;
    this.on = side;
    this.clock = 0;
    this.turned = this.straight = this.driven = this.aside = this.peak = 0;
    this.from = this.heading;
  }

  /** One tick: `heading` as `rotation.y` of the vehicle (it falls when turning right), `speed` in m/s along it. */
  update(dt: number, heading: number, speed: number): void {
    const by = Number.isNaN(this.heading) ? 0 : wrap(heading - this.heading);
    this.heading = heading;
    if (!this.on) return;
    this.clock = (this.clock + dt) % BLINK;
    if (this.on === HAZARD || speed < 0.3) return;
    if (Number.isNaN(this.from)) this.from = heading;
    const d = speed * dt;
    // + = to the side that blinks
    const way = this.on === RIGHT ? -1 : 1;
    this.driven += d;
    const off = wrap(heading - this.from);
    this.aside += Math.sin(off) * way * d;
    this.peak = Math.max(this.peak, off * way);
    if (Math.abs(by) * TURN_RADIUS > d) {
      this.turned = Math.max(0, this.turned + by * way);
      this.straight = 0;
    } else this.straight += d;
    const over =
      (this.turned > TURNED && this.straight > 1.5) ||
      // (the nose went to that side and came back, a lane further over: not a bend, which does not come back)
      (this.turned < TURNED && this.peak > 0.07 && Math.abs(off) < this.peak * 0.3 && this.straight > 6 && this.aside > LANE_NEAR && this.aside < LANE_FAR) ||
      this.driven > FORGOTTEN;
    if (over) this.set(0);
  }

  reset(): void {
    this.set(0);
    this.heading = this.from = NaN;
  }
}
