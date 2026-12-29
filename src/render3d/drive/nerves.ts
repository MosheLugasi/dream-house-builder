import type { BodyAction } from '../characterTypes';
import { dodge, type Mover } from './dodge';

/**
 * How somebody in the street takes it when a vehicle or a runner comes too close (pure, play state): they step
 * aside (dodge.ts), and if it was close they stagger, look after it and catch their breath; pushed over, they sit
 * down with a bump and get straight up again. Nobody is ever hurt.
 */

/** seconds: a stagger, a tumble with getting up (as long as the walker's own, WalkController#recoverBalance) */
const STAGGER = 0.57;
const TUMBLE = 1.72;
/** the vehicle would have been here in less than this (s): it was close */
const CLOSE = 0.6;
/** two people cannot stand nearer than this, m */
export const ELBOW = 0.46;

export interface Shove {
  /** how far the one who walked into them is held back, m */
  x: number;
  y: number;
}

/**
 * Somebody at `p` who is busy and stays where they are: how far a walker at `me` is held off this frame (a soft
 * shoulder: walking on still gets past in a narrow kitchen), or null when they do not touch.
 */
export function shoulder(p: { x: number; y: number }, me: { x: number; y: number }, dt: number): Shove | null {
  const dx = me.x - p.x;
  const dy = me.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d >= ELBOW * 0.9 || d < 1e-4) return null;
  const back = Math.min(ELBOW * 0.9 - d, 1.2 * dt) / d;
  return { x: dx * back, y: dy * back };
}

export class Nerves {
  private t = 0;
  private dur = 0;
  private fall = false;
  private vx = 0;
  private vy = 0;
  /** seconds they stand and look before they walk on */
  private calm = 0;
  private closest = Infinity;
  /** where to look */
  private at = { x: 0, y: 0 };
  private act: { kind: 'balance'; t: number; fall: boolean } = { kind: 'balance', t: 0, fall: false };

  /** too busy to walk on */
  get busy(): boolean {
    return this.dur > 0 || this.calm > 0;
  }

  /** what the body does now (for `Character.update`) */
  get action(): BodyAction | undefined {
    if (this.dur <= 0) return undefined;
    this.act.t = Math.min(1, this.t / this.dur);
    this.act.fall = this.fall;
    return this.act;
  }

  private start(fall: boolean, vx: number, vy: number): void {
    if (this.dur > 0 && (this.fall || !fall)) return;
    this.t = 0;
    this.fall = fall;
    this.dur = fall ? TUMBLE : STAGGER;
    this.calm = fall ? 0.7 : 1.1;
    this.vx = vx;
    this.vy = vy;
  }

  /** A vehicle is about: writes the step aside into `out`; true when they had to. */
  shy(p: { x: number; y: number }, car: Mover, dt: number, out: { x: number; y: number }): boolean {
    const moved = dodge(p, car, dt, out);
    const speed = Math.abs(car.speed);
    if (moved) {
      const gap = Math.max(0, Math.abs((p.x - car.x) * Math.sin(car.heading) + (p.y - car.y) * Math.cos(car.heading)) - car.hd);
      this.closest = Math.min(this.closest, gap / Math.max(0.6, speed));
      this.at.x = car.x;
      this.at.y = car.y;
      // it touched them: over they go (only from a vehicle that really moves)
      const jump = Math.hypot(out.x, out.y);
      if (speed > 2.5 && gap <= 0.15 && jump > 0.02) this.start(true, (out.x / jump) * 1.6, (out.y / jump) * 1.6);
    } else if (this.closest < Infinity) {
      // out of its way
      if (this.closest < CLOSE && speed > 2.5) this.start(false, 0, 0);
      this.closest = Infinity;
    }
    return moved;
  }

  /**
   * Somebody on foot at `me` (velocity `v`) runs into them at `p`: they give way (more than the other does)
   * and stagger if it was a run. Returns how far `me` is pushed back, or null when they do not touch.
   */
  bump(p: { x: number; y: number }, me: { x: number; y: number }, v: { x: number; y: number }, dt: number): Shove | null {
    const dx = p.x - me.x;
    const dy = p.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d >= ELBOW) return null;
    const nx = d > 1e-4 ? dx / d : 1;
    const ny = d > 1e-4 ? dy / d : 0;
    const into = v.x * nx + v.y * ny;
    // give way at most as fast as people do; the rest of the overlap holds the other back a little
    const need = ELBOW - d;
    const give = Math.min(need, 2.4 * dt);
    p.x += nx * give;
    p.y += ny * give;
    this.at.x = me.x;
    this.at.y = me.y;
    if (into > 2.6) this.start(false, nx * into * 0.45, ny * into * 0.45);
    const back = Math.min(need - give, 1.4 * dt);
    return { x: -nx * back, y: -ny * back };
  }

  /** Every frame: carries them along with the push, dying away. Returns where to look (heading) while shaken. */
  update(p: { x: number; y: number }, dt: number): number | null {
    if (this.dur > 0) {
      this.t += dt;
      const k = Math.exp(-4.5 * dt);
      p.x += this.vx * dt;
      p.y += this.vy * dt;
      this.vx *= k;
      this.vy *= k;
      if (this.t >= this.dur) this.dur = 0;
      return this.fall ? null : Math.atan2(this.at.x - p.x, this.at.y - p.y);
    }
    if (this.calm > 0) {
      this.calm -= dt;
      return Math.atan2(this.at.x - p.x, this.at.y - p.y);
    }
    return null;
  }
}
