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
  /** the preset of this step (automatic quality); none = the player's preset */
  preset?: Quality;
}

/** No reduction: a preset the player chose. */
export const NEUTRAL_STEP: QualityStep = { scale: 1, lightAo: false, bloom: true, shadow: 1, shadowEvery: 1, grass: true };

/** The automatic ladder, best first. */
export const QUALITY_STEPS: readonly QualityStep[] = [
  { ...NEUTRAL_STEP, preset: 'ultra' },
  { ...NEUTRAL_STEP, preset: 'high' },
  { scale: 1, lightAo: false, bloom: true, shadow: 1, shadowEvery: 2, grass: false, preset: 'high' },
  { scale: 0.85, lightAo: false, bloom: true, shadow: 1, shadowEvery: 2, grass: false, preset: 'high' },
  { scale: 0.75, lightAo: true, bloom: true, shadow: 1, shadowEvery: 2, grass: false, preset: 'high' },
  { scale: 0.67, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, preset: 'high' },
  { scale: 0.55, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, preset: 'high' },
  { scale: 1, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, preset: 'low' },
  { scale: 0.8, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, preset: 'low' },
  { scale: 0.67, lightAo: true, bloom: false, shadow: 0.5, shadowEvery: 2, grass: false, preset: 'low' },
];

/** Where automatic quality starts for a device tier (see deviceTier.ts). */
export const START_LEVEL: Record<DeviceTier, number> = { top: 0, high: 1, mid: 3, low: 7 };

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
};

/** What the engine knows about a drawn frame besides its interval. */
export interface FrameInfo {
  /** main-thread time of the frame (update + issuing the draw calls), ms */
  cpuMs?: number;
  /** the frame was loading something (a model swapped in, textures uploaded, shaders compiled) */
  busy?: boolean;
}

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
 */
export class FrameGovernor {
  level: number;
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

  /** The step with the dynamic resolution applied (what the engine draws with). */
  get effectiveStep(): QualityStep {
    const s = QUALITY_STEPS[this.level];
    return this.resScale === 1 ? s : { ...s, scale: Math.max(0.5, s.scale * this.resScale) };
  }

  /** Do not measure for a while (something big is being built or compiled). */
  pause(now: number, ms = this.opts.settleMs): void {
    this.pausedUntil = Math.max(this.pausedUntil, now + ms);
    this.frames = [];
    this.cpus = [];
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
    if (this.windowStart < 0) this.windowStart = now;
    // (a frame of a second – the tab was in the background, a long build – says little about the GPU)
    this.frames.push(Math.min(dtMs, 250));
    if (info.cpuMs !== undefined) this.cpus.push(info.cpuMs);
    this.busy.push(!!info.busy);
    if (now - this.windowStart < this.opts.windowMs) return false;
    const enough = this.frames.length >= this.opts.minFrames || now - this.windowStart >= this.opts.windowMs * 2;
    if (!enough) return false;
    const frames = this.frames;
    const med = median(frames);
    // the GPU is what is slow when the frame's own main-thread work is well below its interval
    const gpuBound = this.cpus.length >= frames.length / 2 && median(this.cpus) < med * 0.6;
    const calm = frames.filter((_, i) => !this.busy[i]);
    const hitchAt = Math.max(med * 2.2, 50);
    const hitches = calm.length >= this.opts.minFrames ? calm.filter((d) => d > hitchAt).length / calm.length : 0;
    this.frames = [];
    this.cpus = [];
    this.busy = [];
    this.windowStart = -1;
    if (med > this.opts.slowMs) {
      this.fastRun = this.resFast = this.stutterRun = 0;
      this.promotion = false;
      // resolution first, where the pixels are the cost: about as much as the frame is too slow
      if (gpuBound && this.resScale > this.opts.minRes + 1e-3) {
        if (now - this.resUpAt < this.opts.probationMs / 3) {
          // it was fine just below: stay there for a while
          this.resCeil = this.resUpFrom;
          this.resCeilUntil = now + this.opts.blockMs;
        }
        const target = (this.opts.slowMs + this.opts.fastMs) / 2;
        const k = Math.min(0.95, Math.max(0.75, Math.sqrt(target / med)));
        this.resScale = Math.max(this.opts.minRes, Math.round(this.resScale * k * 100) / 100);
        this.pause(now);
        return true;
      }
      return this.stepDown(now, med > this.opts.slowMs * 2 ? 2 : 1);
    }
    if (hitches > this.opts.hitchShare) {
      // stutter: fine on average, but the frames keep catching
      this.fastRun = this.resFast = 0;
      if (++this.stutterRun >= 2) {
        this.stutterRun = 0;
        return this.stepDown(now, 1);
      }
      return false;
    }
    this.stutterRun = 0;
    if (med <= this.opts.fastMs) {
      // headroom: the resolution comes back first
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
        return false;
      }
      if (this.level === 0) return false;
      this.fastRun++;
      const next = this.level - 1;
      const presetChange = QUALITY_STEPS[next].preset !== this.step.preset;
      const need = presetChange ? this.opts.upWindows * 2 : this.opts.upWindows;
      if (this.fastRun >= need && this.allowed(next, now)) {
        if (presetChange) {
          this.promotion = true;
          return false;
        }
        this.move(next, now, true);
        return true;
      }
    } else this.fastRun = this.resFast = 0;
    return false;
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
