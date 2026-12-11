/**
 * Walk mode is frame-rate independent: the walk controller, its physics, the traffic, the mini-games and
 * the play objects integrate in ticks of at most `TICK` seconds (each clamps its own step to that), so a
 * long frame – a slow machine running at 10–20 FPS – is split into several ticks and game time keeps
 * pace with real time (a car covers the same distance per second at 15 FPS as at 60). Only a stall longer
 * than `MAX_FRAME` (a background tab, a hitch) is cut short, and so is a frame whose ticks would take
 * more than `BUDGET` of it (a machine too slow for the game logic itself): then the game slows down
 * instead of spending ever more ticks on a machine that is already behind.
 */

/** longest game tick, s */
export const TICK = 0.05;
/** longest frame that is caught up with, s (below about 7 FPS the game runs slower than real time) */
export const MAX_FRAME = 0.15;

/** the share of a frame the ticks may take (beyond it more ticks would only make the frames longer) */
export const BUDGET = 0.5;

/**
 * How many ticks of how long a frame of `dt` seconds runs as; `tickMs`: what one tick has been costing
 * lately (ms of CPU, 0 = unknown).
 */
export function gameTicks(dt: number, tickMs = 0): { n: number; h: number } {
  const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME) : 0;
  const n = Math.max(1, Math.ceil(d / TICK - 1e-9));
  if (n > 1 && tickMs > 0) {
    const fit = Math.max(1, Math.floor((BUDGET * dt * 1000) / tickMs));
    if (fit < n) return { n: fit, h: TICK };
  }
  return { n, h: d / n };
}
