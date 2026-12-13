/**
 * Where the main thread's time goes, per system, averaged over the last second. Systems wrap their tick
 * in `timed('traffic', () => …)` (or call `addTime` with a measured span); the performance overlay and the
 * automatic quality read `systemTimes()`. Costs ~2 `performance.now()` calls per timed span: fine per
 * system, not per object. Works without a DOM (Node tests): it falls back to `Date.now()`.
 */
const now: () => number = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

const spans = new Map<string, number>();
let frames = 0;
let windowStart = now();
let published: Record<string, number> = {};

/** Add `ms` of main-thread work to system `name` in the current frame. */
export function addTime(name: string, ms: number): void {
  spans.set(name, (spans.get(name) ?? 0) + ms);
}

/** Run `fn`, adding its duration to system `name`. */
export function timed<T>(name: string, fn: () => T): T {
  const t0 = now();
  try {
    return fn();
  } finally {
    addTime(name, now() - t0);
  }
}

/** Called once per rendered frame by the engine: publishes the per-frame averages once a second. */
export function endFrame(): void {
  frames++;
  const t = now();
  if (t - windowStart < 1000) return;
  const out: Record<string, number> = {};
  for (const [k, v] of spans) out[k] = v / Math.max(1, frames);
  published = out;
  spans.clear();
  frames = 0;
  windowStart = t;
}

/** Average ms per frame of each timed system over the last full second. */
export function systemTimes(): Readonly<Record<string, number>> {
  return published;
}
