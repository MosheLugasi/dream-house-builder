/**
 * The frame budget the automatic quality shares with the systems that cost CPU time. The governor
 * (`AdaptiveQuality.ts`, driven by the engine) lowers these when frames are slow and raises them back with
 * headroom; the systems read them every tick (cheap) and scale their own work. A player's fixed preset
 * keeps them at 1 unless the engine decides otherwise. Play state only: never saved, never in `Project`.
 *
 *  - `view`: how far things are drawn and simulated in detail (draw distance, LOD switch distances,
 *    shadow casters), 0.4 … 1.
 *  - `sim`:  how much is simulated (traffic, pedestrians, animals, particles, physics props, audio
 *    voices), 0.25 … 1. A system keeps its behaviour correct at any value: fewer / farther-culled agents,
 *    lower update rates for distant ones, never a broken rule.
 */
export interface FrameBudget {
  view: number;
  sim: number;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const state: FrameBudget = { view: 1, sim: 1 };
const listeners = new Set<(b: Readonly<FrameBudget>) => void>();

/** The current budget (read it each tick; do not keep a copy). */
export const budget: Readonly<FrameBudget> = state;

/** Set (part of) the budget; listeners hear about real changes only. */
export function setBudget(next: Partial<FrameBudget>): void {
  const view = next.view === undefined ? state.view : clamp(next.view, 0.4, 1);
  const sim = next.sim === undefined ? state.sim : clamp(next.sim, 0.25, 1);
  if (view === state.view && sim === state.sim) return;
  state.view = view;
  state.sim = sim;
  for (const f of listeners) f(state);
}

/** Hear budget changes (for systems that rebuild something when it moves); returns the unsubscribe. */
export function onBudget(f: (b: Readonly<FrameBudget>) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
