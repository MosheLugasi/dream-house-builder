/**
 * Walk mode is frame-rate independent: the walk controller, its physics, the traffic, the mini-games and
 * the play objects integrate in ticks of at most `TICK` seconds (each clamps its own step to that), so a
 * long frame – a slow machine running at 10–20 FPS – is split into several ticks and game time keeps
 * pace with real time (a car covers the same distance per second at 15 FPS as at 60). Only a stall longer
 * than `MAX_FRAME` (a background tab, a hitch) is cut short: then the game slows down instead of
 * spending ever more ticks on a machine that is already behind.
 */

/** longest game tick, s */
export const TICK = 0.05;
/** longest frame that is caught up with, s (below about 7 FPS the game runs slower than real time) */
export const MAX_FRAME = 0.15;

/** How many ticks of how long a frame of `dt` seconds runs as. */
export function gameTicks(dt: number): { n: number; h: number } {
  const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME) : 0;
  const n = Math.max(1, Math.ceil(d / TICK - 1e-9));
  return { n, h: d / n };
}
