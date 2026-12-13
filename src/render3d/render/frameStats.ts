/**
 * Where the main thread's time goes, per system, averaged over the last second. Systems wrap their tick
 * in `timed('traffic', () => …)` (or call `addTime` with a measured span); the performance overlay and the
 * automatic quality read `systemTimes()`. Costs ~2 `performance.now()` calls per timed span: fine per
 * system, not per object. Works without a DOM (Node tests): it falls back to `Date.now()`.
 *
 * Names: a top-level system is a plain word (`walk`, `traffic`); a part of one is `system.part`
 * (`walk.physics`), already included in its parent's time – sum only the names without a dot.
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

/** The clock the spans use (ms), for `lap`. */
export const stamp: () => number = now;

/**
 * Add the time since `t0` (a `stamp()`) to system `name` and return the current time: sequential systems
 * chain it without a closure per frame (`let t = stamp(); a.update(); t = lap('a', t); b.update(); lap('b', t);`).
 */
export function lap(name: string, t0: number): number {
  const t = now();
  addTime(name, t - t0);
  return t;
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

const gauges: Record<string, number> = {};

/** Report a level for the overlay (live audio voices, awake bodies, simulated agents): the latest value wins. */
export function setGauge(name: string, value: number): void {
  gauges[name] = value;
}

/** The latest reported levels. */
export function gaugeValues(): Readonly<Record<string, number>> {
  return gauges;
}
