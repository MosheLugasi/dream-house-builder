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
}

const DEFAULTS: GovernorOptions = {
  slowMs: 36,
  fastMs: 19,
  windowMs: 2500,
  minFrames: 12,
  settleMs: 1500,
  upWindows: 4,
  blockMs: 60_000,
  probationMs: 25_000,
};

/**
 * Automatic quality: watches the real time between frames. A window whose median frame is slow steps
 * the quality down (single hitches – a shader, a texture, a garbage collection – do not count). Sustained
 * headroom steps it back up, carefully, so that it never flaps between two levels:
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
  private frames: number[] = [];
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

  /** Do not measure for a while (something big is being built or compiled). */
  pause(now: number, ms = this.opts.settleMs): void {
    this.pausedUntil = Math.max(this.pausedUntil, now + ms);
    this.frames = [];
    this.windowStart = -1;
  }

  /** Back to the start level (the player switched automatic quality on again). */
  reset(now: number): void {
    this.level = this.startLevel;
    this.promotion = false;
    this.fastRun = 0;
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
   * Report a drawn frame: `dtMs` since the previous drawn frame. Returns true when the level changed
   * (the caller applies `step`).
   */
  frame(dtMs: number, now: number): boolean {
    if (now < this.pausedUntil || !(dtMs > 0)) return false;
    if (this.windowStart < 0) this.windowStart = now;
    // (a frame of a second – the tab was in the background, a long build – says little about the GPU)
    this.frames.push(Math.min(dtMs, 250));
    if (now - this.windowStart < this.opts.windowMs) return false;
    const enough = this.frames.length >= this.opts.minFrames || now - this.windowStart >= this.opts.windowMs * 2;
    if (!enough) return false;
    const sorted = [...this.frames].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.frames = [];
    this.windowStart = -1;
    if (median > this.opts.slowMs) {
      this.fastRun = 0;
      this.promotion = false;
      if (this.level >= this.maxLevel) return false;
      // this level is too slow: keep away from it for a while (for good after failing twice right after
      // stepping up to it)
      const L = this.level;
      const failedTry = this.enteredUp && now - this.enteredAt < this.opts.probationMs;
      if (failedTry) this.fails[L] = (this.fails[L] ?? 0) + 1;
      const n = this.fails[L] ?? 0;
      this.blockedUntil[L] = n >= 2 ? Infinity : now + this.opts.blockMs * Math.pow(2, n);
      this.move(L + 1, now, false);
      return true;
    }
    if (median <= this.opts.fastMs && this.level > 0) {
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
    } else this.fastRun = 0;
    return false;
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
