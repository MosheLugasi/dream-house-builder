import type { Quality } from '../../store/quality';
import type { DeviceTier } from './deviceTier';

/**
 * One step of the automatic quality ladder ("אוטומטי"). Every step names its preset; the steps between
 * two preset changes only change things the shaders do not depend on (resolution, AO mode, bloom,
 * shadow map size and rate, grass), so moving between them never stalls the frame. A preset change
 * recompiles every shader once.
 */
export interface QualityStep {
  /** multiplies the preset's pixel ratio (the canvas is stretched to the page) */
  scale: number;
  /** cheapest ambient-occlusion mode */
  lightAo: boolean;
  /** glow around lamps and bright windows */
  bloom: boolean;
  /** multiplies the sun's shadow map size */
  shadow: number;
  /** walking, the sun's shadow map is redrawn every n-th frame (it costs a second pass over the scene) */
  shadowEvery: number;
  /** blades of grass (where the preset has them) */
  grass?: boolean;
  /** ambient occlusion at all (off: the scene is drawn without it; default on) */
  ao?: boolean;
  /** the NaN / firefly guard pass (off: bloom and the output clamp what they read; default on) */
  sanitize?: boolean;
  /**
   * antialiasing: 'smaa' (default; three full-screen passes) or 'fxaa' (inside the graded output pass:
   * none extra). Post-processing on the high preset is about a third of what a weak GPU draws at 1080p.
   */
  aa?: 'smaa' | 'fxaa';
  /** soft edges of the far shadow map: four samples per pixel instead of one (render/FarShadow.ts; default on) */
  farSoft?: boolean;
  /** the preset of this step (automatic quality); none = the player's preset */
  preset?: Quality;
  /**
   * multiplies the frame budget's `view` (render/budget.ts): how far things are drawn in detail. The
   * lower steps draw less far, so that they also help a frame that is slow for its draw calls (the
   * browser's GPU process, the driver) and not only for its pixels. Default 1.
   */
  view?: number;
}

/** No reduction: a preset the player chose. */
export const NEUTRAL_STEP: QualityStep = { scale: 1, lightAo: false, bloom: true, shadow: 1, shadowEvery: 1, grass: true };

/** The automatic ladder, best first. */
export const QUALITY_STEPS: readonly QualityStep[] = [
  { ...NEUTRAL_STEP, preset: 'ultra' },
  { ...NEUTRAL_STEP, preset: 'high' },
  { scale: 1, lightAo: false, bloom: true, shadow: 1, shadowEvery: 2, grass: false, farSoft: false, preset: 'high' },
  // (the steps integrated GPUs sit on: a lighter post-processing chain – FXAA in the output pass instead of
  // SMAA's three passes, no sanitize pass – then the cheapest AO, no bloom, and at last no AO at all)
  { scale: 0.85, lightAo: false, bloom: true, shadow: 1, shadowEvery: 2, grass: false, farSoft: false, preset: 'high', aa: 'fxaa', sanitize: false },
  { scale: 0.75, lightAo: true, bloom: true, shadow: 1, shadowEvery: 2, grass: false, farSoft: false, preset: 'high', view: 0.9, aa: 'fxaa', sanitize: false },
  { scale: 0.67, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, farSoft: false, preset: 'high', view: 0.8, aa: 'fxaa', sanitize: false },
  { scale: 0.6, lightAo: true, ao: false, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, farSoft: false, preset: 'high', view: 0.7, aa: 'fxaa', sanitize: false },
  // (the low preset draws without post-processing, straight to the canvas: cheaper per pixel than high
  // at 0.55, but not at its full resolution on a big screen)
  { scale: 0.9, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, farSoft: false, preset: 'low', view: 0.75 },
  { scale: 0.78, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, farSoft: false, preset: 'low', view: 0.62 },
  { scale: 0.67, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, farSoft: false, preset: 'low', view: 0.5 },
];

/**
 * Where automatic quality starts for a device tier (see deviceTier.ts). `mid` (integrated GPUs such as
 * Iris Xe and the Ryzen APUs' Radeon graphics) starts at high with three quarters of the resolution.
 */
export const START_LEVEL: Record<DeviceTier, number> = { top: 0, high: 1, mid: 4, low: 7 };

export interface GovernorOptions {
  /**
   * a window whose median frame is slower than this (ms) is slow: 36 ms ≈ 28 frames per second. (Not
   * 30: a browser saving energy on battery caps the page at exactly 30 frames per second however fast
   * it draws.)
   */
  slowMs: number;
  /** a window whose median frame is at most this (ms) has headroom: the display's own rate (≈ 60 Hz) */
  fastMs: number;
  /** length of one measuring window (ms) */
  windowMs: number;
  /** frames a window needs to count */
  minFrames: number;
  /** after a step (or a pause) the frames of this long are not measured: things settle first (ms) */
  settleMs: number;
  /** fast windows in a row before stepping up (one more preset needs twice as many) */
  upWindows: number;
  /** a level that was too slow is not tried again for this long (ms), doubling each time */
  blockMs: number;
  /** a level stepped up to and found slow within this time (ms) counts as a failed try */
  probationMs: number;
  /**
   * stutter: a window in which more than this share of the frames (not counting frames that were
   * loading something) are hitches – much longer than the median – counts against the level; two such
   * windows in a row step it down even though the median is fine
   */
  hitchShare: number;
  /** lowest resolution scale of the dynamic resolution (multiplies the step's own scale) */
  minRes: number;
  /**
   * `slowMs` when the browser cannot be capping the page at 30 frames per second to save energy (the
   * device is plugged in, or has no battery): then 30 frames per second is just slow (ms)
   */
  uncappedSlowMs: number;
  /** after the start (and `quickStart`) the governor measures in short windows for this long (ms) … */
  quickMs: number;
  /** … of this length (ms), settling this long after a change (ms) */
  quickWindowMs: number;
  quickSettleMs: number;
}

const DEFAULTS: GovernorOptions = {
  slowMs: 36,
  fastMs: 19,
  windowMs: 1500,
  minFrames: 10,
  settleMs: 1000,
  upWindows: 6,
  blockMs: 60_000,
  probationMs: 25_000,
  hitchShare: 0.08,
  minRes: 0.7,
  uncappedSlowMs: 26,
  quickMs: 12_000,
  quickWindowMs: 750,
  quickSettleMs: 450,
};

/** The lowest frame budget automatic quality goes down to (render/budget.ts clamps to the same). */
export const MIN_VIEW = 0.4;
export const MIN_SIM = 0.25;

/** What the engine knows about a drawn frame besides its interval. */
export interface FrameInfo {
  /** main-thread time of the frame (update + issuing the draw calls), ms */
  cpuMs?: number;
  /** the frame was loading something (a model swapped in, textures uploaded, shaders compiled) */
  busy?: boolean;
  /** GPU time of the frame when the browser can measure it (EXT_disjoint_timer_query), ms */
  gpuMs?: number;
}

/** What limits the frame rate in the last measured window (for the performance overlay). */
export type Bottleneck = 'gpu' | 'cpu' | 'other' | 'none';

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/**
 * Automatic quality: watches the real time between frames. A window (1.5 s) whose median frame is slow
 * lowers the quality – first the resolution, continuously, when the GPU is what is slow (the frame's own
 * main-thread time is well below its interval), then a step down the ladder (two when it is very slow).
 * Single hitches – a shader, a texture, a garbage collection – do not count, but a window full of them
 * (stutter) does when it happens twice in a row and the frames were not loading anything. Sustained
 * headroom brings the resolution back first, then steps the quality up, carefully, so that it never
 * flaps between two levels:
 *  - only after several fast windows in a row, one level at a time,
 *  - a level that turned out too slow is blocked for a while (doubling), and for the rest of the session
 *    after two failed tries,
 *  - a step up that changes the preset (recompiling every shader) is only offered (`promotion`): the
 *    engine takes it at the next moment that prepares the view anyway (entering walk mode, another scope).
 *
 * Besides the GPU levers it keeps a frame budget (`budget`, see render/budget.ts) for what costs main-thread
 * time: when the page's own work is most of a slow frame (CPU-bound), it lowers how much is simulated and
 * how far things are drawn before it touches the ladder; the lower steps of the ladder also draw less far
 * (their `view`), and a resolution drop that did not make the frame faster is undone (the pixels were not
 * the cost: draw calls are) and the ladder steps instead. Plugged-in devices (`setFrameCap(false)`) count
 * 30 frames per second as slow. In the first seconds (`quickStart`) it measures in short windows.
 */
export class FrameGovernor {
  level: number;
  /** what limited the last measured window */
  bottleneck: Bottleneck = 'none';
  /** median frame interval / main-thread time of the last measured window (ms; overlay) */
  lastMedian = 0;
  lastCpu = 0;
  /** a better preset is earned; the engine applies it with `takePromotion` */
  promotion = false;
  /** dynamic resolution: multiplies the step's pixel ratio (1 = the step's own) */
  resScale = 1;
  /** the resolution does not go back above this for a while after it failed there */
  private resCeil = 1;
  private resCeilUntil = 0;
  private resUpAt = -Infinity;
  private resUpFrom = 1;
  private resFast = 0;
  private stutterRun = 0;
  private frames: number[] = [];
  private cpus: number[] = [];
  private busy: boolean[] = [];
  private windowStart = -1;
  private pausedUntil = 0;
  private fastRun = 0;
  private blockedUntil: number[] = [];
  private fails: number[] = [];
  private enteredAt = 0;
  private enteredUp = false;
  private gpus: number[] = [];
  /** the browser may be capping the page at 30 fps (on battery, or unknown) */
  private capPossible = true;
  /** short windows until then (−1: from the first frame on) */
  private quickUntil = -1;
  /** budget of the main-thread work and draw distance (multiplied with the step's own `view`) */
  private extraView = 1;
  private sim = 1;
  private budgetFast = 0;
  private budgetUpAt = -Infinity;
  private budgetBlockUntil = 0;
  /** a resolution drop being judged: the level, the scale before and the median frame that made it */
  private resTry: { level: number; from: number; med: number } | null = null;
  /** lowering the resolution did not help (the pixels are not the cost): not tried again until then */
  private resNoHelpUntil = 0;
  private readonly opts: GovernorOptions;

  constructor(
    /** where to start (and where `reset` returns to) */
    public startLevel = 1,
    opts: Partial<GovernorOptions> = {},
    readonly maxLevel = QUALITY_STEPS.length - 1,
  ) {
    this.opts = { ...DEFAULTS, ...opts };
    this.level = Math.max(0, Math.min(maxLevel, startLevel));
  }

  get step(): QualityStep {
    return QUALITY_STEPS[this.level];
  }

  /** The frame budget automatic quality asks for (render/budget.ts): the step's draw distance and the budget's own. */
  get budget(): { view: number; sim: number } {
    const view = Math.max(MIN_VIEW, Math.min(1, (this.step.view ?? 1) * this.extraView));
    return { view: Math.round(view * 100) / 100, sim: this.sim };
  }

  /** Can the browser be capping the page at 30 frames per second (on battery / unknown)? Plugged in: no. */
  setFrameCap(possible: boolean): void {
    this.capPossible = possible;
  }

  /** The `slowMs` in use. */
  get slowMs(): number {
    return this.capPossible ? this.opts.slowMs : Math.min(this.opts.slowMs, this.opts.uncappedSlowMs);
  }

  /** Measure in short windows for a while (a new start: walk mode began, the view changed as a whole). */
  quickStart(now: number): void {
    this.quickUntil = now + this.opts.quickMs;
    // (another scene: the pixels may be the cost there)
    this.resNoHelpUntil = 0;
  }

  private quick(now: number): boolean {
    if (this.quickUntil < 0) this.quickUntil = now + this.opts.quickMs;
    return now < this.quickUntil;
  }

  /** The step with the dynamic resolution applied (what the engine draws with). */
  get effectiveStep(): QualityStep {
    const s = QUALITY_STEPS[this.level];
    return this.resScale === 1 ? s : { ...s, scale: Math.max(0.5, s.scale * this.resScale) };
  }

  /** Do not measure for a while (something big is being built or compiled). */
  pause(now: number, ms?: number): void {
    const settle = ms ?? (this.quickUntil >= 0 && now < this.quickUntil ? this.opts.quickSettleMs : this.opts.settleMs);
    this.pausedUntil = Math.max(this.pausedUntil, now + settle);
    this.frames = [];
    this.cpus = [];
    this.gpus = [];
    this.busy = [];
    this.windowStart = -1;
  }

  /** Back to the start level (the player switched automatic quality on again). */
  reset(now: number): void {
    this.level = this.startLevel;
    this.promotion = false;
    this.fastRun = 0;
    this.resScale = this.resCeil = 1;
    this.resFast = this.stutterRun = 0;
    this.blockedUntil = [];
    this.fails = [];
    this.extraView = this.sim = 1;
    this.budgetFast = 0;
    this.budgetBlockUntil = 0;
    this.resTry = null;
    this.resNoHelpUntil = 0;
    this.quickUntil = now + this.opts.quickMs;
    this.pause(now);
  }

  /** Apply an earned preset promotion now (returns true when the level changed). */
  takePromotion(now: number): boolean {
    if (!this.promotion) return false;
    this.promotion = false;
    if (this.level === 0 || !this.allowed(this.level - 1, now)) return false;
    this.move(this.level - 1, now, true);
    return true;
  }

  private allowed(level: number, now: number): boolean {
    return (this.blockedUntil[level] ?? 0) <= now;
  }

  private move(level: number, now: number, up: boolean): void {
    this.level = level;
    this.resTry = null;
    this.enteredAt = now;
    this.enteredUp = up;
    this.fastRun = 0;
    this.pause(now);
  }

  /**
   * Report a drawn frame: `dtMs` since the previous drawn frame. Returns true when the level or the
   * resolution changed (the caller applies `effectiveStep`).
   */
  frame(dtMs: number, now: number, info: FrameInfo = {}): boolean {
    if (now < this.pausedUntil || !(dtMs > 0)) return false;
    const quick = this.quick(now);
    const windowMs = quick ? this.opts.quickWindowMs : this.opts.windowMs;
    const minFrames = quick ? Math.min(6, this.opts.minFrames) : this.opts.minFrames;
    if (this.windowStart < 0) this.windowStart = now;
    // (a frame of a second – the tab was in the background, a long build – says little about the GPU)
    this.frames.push(Math.min(dtMs, 250));
    if (info.cpuMs !== undefined) this.cpus.push(info.cpuMs);
    if (info.gpuMs !== undefined) this.gpus.push(info.gpuMs);
    this.busy.push(!!info.busy);
    if (now - this.windowStart < windowMs) return false;
    const enough = this.frames.length >= minFrames || now - this.windowStart >= windowMs * 2;
    if (!enough) return false;
    const frames = this.frames;
    const med = median(frames);
    const cpuMed = this.cpus.length >= frames.length / 2 ? median(this.cpus) : undefined;
    const gpuMed = this.gpus.length >= frames.length / 2 ? median(this.gpus) : undefined;
    // the page's own work is most of the frame: fewer pixels would not help, less work would. Judged on
    // the calm frames only: shaders compiling or models arriving (the first seconds of a walk) are not
    // what simulating less or drawing less far would fix
    let cpuBound = cpuMed !== undefined && cpuMed > med * 0.75;
    if (cpuBound && this.cpus.length === frames.length) {
      const calmCpu = this.cpus.filter((_, i) => !this.busy[i]);
      const calmDt = frames.filter((_, i) => !this.busy[i]);
      cpuBound = calmCpu.length >= Math.max(2, frames.length / 2) && median(calmCpu) > median(calmDt) * 0.75;
    }
    // the GPU is what is slow when it says so (timer queries), or when the frame's own main-thread work is
    // well below its interval – unless a lower resolution already failed to help at this level
    let gpuBound = gpuMed !== undefined ? gpuMed > med * 0.7 : cpuMed !== undefined && cpuMed < med * 0.6;
    const calm = frames.filter((_, i) => !this.busy[i]);
    const hitchAt = Math.max(med * 2.2, 50);
    const hitches = calm.length >= minFrames ? calm.filter((d) => d > hitchAt).length / calm.length : 0;
    this.frames = [];
    this.cpus = [];
    this.gpus = [];
    this.busy = [];
    this.windowStart = -1;
    this.lastMedian = med;
    this.lastCpu = cpuMed ?? 0;
    const slowMs = this.slowMs;
    this.bottleneck = med <= this.opts.fastMs ? 'none' : cpuBound ? 'cpu' : gpuBound ? 'gpu' : 'other';
    // the last resolution drop: did it make the frames faster? if not, it is undone and not tried again here
    const tried = this.resTry;
    this.resTry = null;
    let undone = false;
    if (tried && tried.level === this.level && med > tried.med * 0.92 && med > slowMs) {
      this.resNoHelpUntil = now + this.opts.blockMs;
      this.resScale = tried.from;
      undone = true;
    }
    const resHelps = now >= this.resNoHelpUntil;
    if (!resHelps) gpuBound = false;
    if (med > slowMs) {
      this.fastRun = this.resFast = this.stutterRun = this.budgetFast = 0;
      this.promotion = false;
      if (now - this.budgetUpAt < this.opts.probationMs / 3) this.budgetBlockUntil = now + this.opts.blockMs;
      const very = med > slowMs * 2;
      // the main thread is the cost: simulate less and draw less far (the budget) before the ladder
      if (cpuBound && this.lowerBudget(very)) {
        this.pause(now);
        return true;
      }
      // resolution first, where the pixels are the cost: about as much as the frame is too slow
      if (gpuBound && this.resScale > this.opts.minRes + 1e-3) {
        if (now - this.resUpAt < this.opts.probationMs / 3) {
          // it was fine just below: stay there for a while
          this.resCeil = this.resUpFrom;
          this.resCeilUntil = now + this.opts.blockMs;
        }
        const target = (slowMs + this.opts.fastMs) / 2;
        const k = Math.min(0.95, Math.max(0.75, Math.sqrt(target / med)));
        this.resTry = { level: this.level, from: this.resScale, med };
        this.resScale = Math.max(this.opts.minRes, Math.round(this.resScale * k * 100) / 100);
        this.pause(now);
        return true;
      }
      if (this.stepDown(now, very ? 2 : 1)) return true;
      // at the bottom of the ladder and still slow: draw less far (and simulate less, unless the GPU is the cost)
      if (this.lowerBudget(very, this.bottleneck !== 'gpu')) {
        this.pause(now);
        return true;
      }
      if (undone) this.pause(now);
      return undone;
    }
    if (hitches > this.opts.hitchShare) {
      // stutter: fine on average, but the frames keep catching
      this.fastRun = this.resFast = this.budgetFast = 0;
      if (++this.stutterRun >= 2) {
        this.stutterRun = 0;
        return this.stepDown(now, 1) || undone;
      }
      return undone;
    }
    this.stutterRun = 0;
    if (med <= this.opts.fastMs) {
      // headroom: the budget comes back first (things far away, simulation), then the resolution
      if ((this.extraView < 1 || this.sim < 1) && now >= this.budgetBlockUntil) {
        if (++this.budgetFast >= 3) {
          this.budgetFast = 0;
          this.budgetUpAt = now;
          this.extraView = Math.min(1, Math.round((this.extraView + 0.1) * 100) / 100);
          this.sim = Math.min(1, Math.round((this.sim + 0.15) * 100) / 100);
          this.pause(now);
          return true;
        }
        return undone;
      }
      if (now >= this.resCeilUntil) this.resCeil = 1;
      if (this.resScale < this.resCeil) {
        if (++this.resFast >= 3) {
          this.resFast = 0;
          this.resUpFrom = this.resScale;
          this.resUpAt = now;
          this.resScale = Math.min(this.resCeil, Math.round((this.resScale + 0.1) * 100) / 100);
          this.pause(now);
          return true;
        }
        return undone;
      }
      if (this.level === 0) return undone;
      this.fastRun++;
      const next = this.level - 1;
      const presetChange = QUALITY_STEPS[next].preset !== this.step.preset;
      const need = presetChange ? this.opts.upWindows * 2 : this.opts.upWindows;
      if (this.fastRun >= need && this.allowed(next, now)) {
        if (presetChange) {
          this.promotion = true;
          return undone;
        }
        this.move(next, now, true);
        return true;
      }
    } else this.fastRun = this.resFast = this.budgetFast = 0;
    if (undone) this.pause(now);
    return undone;
  }

  /** Lower the budget one notch (two when very slow); false when it is at its floor. */
  private lowerBudget(very: boolean, simToo = true): boolean {
    const n = very ? 2 : 1;
    const view = Math.max(MIN_VIEW, Math.round((this.extraView - 0.12 * n) * 100) / 100);
    const sim = simToo ? Math.max(MIN_SIM, Math.round((this.sim - 0.2 * n) * 100) / 100) : this.sim;
    // (the step's own view counts too: the product never goes below the floor)
    const floor = MIN_VIEW / (this.step.view ?? 1);
    const v = Math.max(view, Math.min(1, floor));
    if (v >= this.extraView - 1e-6 && sim >= this.sim - 1e-6) return false;
    this.extraView = Math.min(this.extraView, v);
    this.sim = sim;
    return true;
  }

  /** This level is too slow: keep away from it for a while (for good after failing twice right after stepping up to it). */
  private stepDown(now: number, by: number): boolean {
    if (this.level >= this.maxLevel) return false;
    const L = this.level;
    const failedTry = this.enteredUp && now - this.enteredAt < this.opts.probationMs;
    if (failedTry) this.fails[L] = (this.fails[L] ?? 0) + 1;
    const n = this.fails[L] ?? 0;
    this.blockedUntil[L] = n >= 2 ? Infinity : now + this.opts.blockMs * Math.pow(2, n);
    this.move(Math.min(this.maxLevel, L + by), now, false);
    return true;
  }
}

/** The start level for a device tier, or a level remembered from an earlier session on the same GPU. */
export function startLevelFor(tier: DeviceTier, remembered: number | null): number {
  const fromTier = START_LEVEL[tier];
  if (remembered === null || !Number.isFinite(remembered)) return fromTier;
  const r = Math.max(0, Math.min(QUALITY_STEPS.length - 1, Math.round(remembered)));
  // start where the last session ended, but never more than one level above the tier's own start (a
  // remembered ultra on a 'mid' device is not trusted)
  return Math.max(r, fromTier - 1, 0);
}
