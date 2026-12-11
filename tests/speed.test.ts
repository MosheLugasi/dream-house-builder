import { describe, expect, it } from 'vitest';
import { FrameGovernor, QUALITY_STEPS, START_LEVEL, startLevelFor, type FrameInfo } from '../src/render3d/render/AdaptiveQuality';
import { Prebuilder } from '../src/render3d/prebuild';
import { loadQualityChoice } from '../src/store/quality';
import { sampleProject } from '../src/model/neighborhood';

/** feed `seconds` of frames `ms` apart, from `t`; returns the time after the last one */
function run(g: FrameGovernor, t: number, ms: number, seconds: number, changes: number[] = [], info: FrameInfo = {}): number {
  for (let k = 0; k < (seconds * 1000) / ms; k++) {
    t += ms;
    if (g.frame(ms, t, info)) changes.push(t);
  }
  return t;
}

describe('automatic quality', () => {
  it('is the default choice', () => {
    expect(loadQualityChoice()).toBe('auto');
  });

  it('keeps the quality at a capped 30 frames per second (energy saver)', () => {
    const g = new FrameGovernor(1);
    run(g, 0, 33.4, 120);
    expect(g.level).toBe(1);
    expect(g.promotion).toBe(false);
  });

  it('keeps the quality while the frame rate is fine, even with single hitches', () => {
    const g = new FrameGovernor(1);
    let t = 0;
    for (let k = 0; k < 600; k++) {
      t += 16.7;
      // a 400 ms hitch every second (a shader, a garbage collection…)
      g.frame(k % 60 === 0 ? 400 : 16.7, t);
    }
    expect(g.level).toBe(1);
  });

  it('steps down on sustained slowness, one step per window, down to the floor', () => {
    const g = new FrameGovernor(1);
    const changes: number[] = [];
    let t = run(g, 0, 45, 5, changes);
    expect(g.level).toBeGreaterThanOrEqual(2);
    // the first step comes after one window (1.5 s); then each waits for things to settle and a full window
    expect(changes[0]).toBeLessThanOrEqual(1600);
    for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(2400);
    const level = g.level;
    // neither slow nor fast: stays
    t = run(g, t, 25, 30);
    expect(g.level).toBe(level);
    run(g, t, 60, 90);
    expect(g.level).toBe(QUALITY_STEPS.length - 1);
    expect(g.step.preset).toBe('low');
  });

  it('steps back up with lasting headroom, a preset change only as a promotion', () => {
    const g = new FrameGovernor(1);
    let t = run(g, 0, 45, 2);
    expect(g.level).toBe(2);
    // the level that was too slow is not tried again right away
    t = run(g, t, 10, 30);
    expect(g.level).toBe(2);
    t = run(g, t, 10, 60);
    expect(g.level).toBe(1);
    // ultra would recompile every shader: only offered, taken when the view is prepared anyway
    t = run(g, t, 10, 60);
    expect(g.level).toBe(1);
    expect(g.promotion).toBe(true);
    expect(g.takePromotion(t)).toBe(true);
    expect(g.level).toBe(0);
    expect(g.step.preset).toBe('ultra');
    expect(g.takePromotion(t)).toBe(false);
  });

  it('does not flap: a level that fails twice right after stepping up to it stays off', () => {
    const g = new FrameGovernor(3);
    const changes: number[] = [];
    let t = run(g, 0, 45, 2);
    expect(g.level).toBe(4);
    for (let round = 0; round < 2; round++) {
      // fast until it steps back up to 3 (after the level's time-out), then slow again right away
      const from = t;
      while (g.level > 3 && t - from < 400_000) t = run(g, t, 10, 1);
      expect(g.level).toBe(3);
      expect(t - from).toBeGreaterThanOrEqual(55_000 * (round + 1));
      while (g.level < 4) t = run(g, t, 45, 1);
    }
    // fast for a long time: 3 is never tried again
    const before = changes.length;
    const level = g.level;
    run(g, t, 10, 900, changes);
    expect(level).toBe(4);
    expect(g.level).toBe(4);
    expect(changes.length).toBe(before);
  });

  it('does not measure while paused and starts over on reset', () => {
    const g = new FrameGovernor(1);
    g.pause(0, 10_000);
    run(g, 0, 50, 9);
    expect(g.level).toBe(1);
    run(g, 10_000, 50, 2);
    expect(g.level).toBe(2);
    g.reset(20_000);
    expect(g.level).toBe(1);
  });

  it('jumps two steps when the frame rate is very low', () => {
    const g = new FrameGovernor(1);
    run(g, 0, 90, 2);
    expect(g.level).toBe(3);
  });

  it('lowers the resolution first when the GPU is what is slow, and brings it back first', () => {
    const g = new FrameGovernor(1);
    const changes: number[] = [];
    // 45 ms frames of which the page itself takes 8 ms: the pixels are the cost
    let t = run(g, 0, 45, 2, changes, { cpuMs: 8 });
    expect(g.level).toBe(1);
    expect(g.resScale).toBeLessThan(1);
    expect(g.resScale).toBeGreaterThanOrEqual(0.75);
    expect(g.effectiveStep.scale).toBeCloseTo(QUALITY_STEPS[1].scale * g.resScale, 6);
    // still slow: down to the floor of the resolution, then the ladder takes over
    t = run(g, t, 45, 30, changes, { cpuMs: 8 });
    expect(g.resScale).toBeCloseTo(0.7, 6);
    expect(g.level).toBeGreaterThan(1);
    // the main thread is the cost (45 ms of 45): resolution would not help, the ladder steps
    const h = new FrameGovernor(1);
    run(h, 0, 45, 2, [], { cpuMs: 40 });
    expect(h.resScale).toBe(1);
    expect(h.level).toBe(2);
    // headroom: the resolution comes back before any step up
    const level = g.level;
    t = run(g, t, 10, 6, [], { cpuMs: 4 });
    expect(g.resScale).toBeGreaterThan(0.7);
    expect(g.level).toBe(level);
    t = run(g, t, 10, 30, [], { cpuMs: 4 });
    expect(g.resScale).toBe(1);
  });

  it('does not flap the resolution: a scale that failed right after going up is the ceiling for a while', () => {
    const g = new FrameGovernor(1);
    let t = run(g, 0, 45, 2, [], { cpuMs: 8 });
    const low = g.resScale;
    // headroom → one step up … slow again right away → back down, and the step up is now capped
    while (g.resScale === low) t = run(g, t, 10, 1, [], { cpuMs: 4 });
    const up = g.resScale;
    expect(up).toBeGreaterThan(low);
    while (g.resScale >= up) t = run(g, t, 45, 1, [], { cpuMs: 8 });
    t = run(g, t, 10, 30, [], { cpuMs: 4 });
    expect(g.resScale).toBeLessThanOrEqual(low + 1e-6);
    // … and lifted after the block time
    run(g, t, 10, 90, [], { cpuMs: 4 });
    expect(g.resScale).toBe(1);
  });

  it('steps down on stutter (a window full of hitches, twice) but not for loading frames', () => {
    const hitchy = (g: FrameGovernor, t: number, frames: number, busy: boolean) => {
      for (let k = 0; k < frames; k++) {
        const ms = k % 8 === 0 ? 70 : 16.7;
        t += ms;
        g.frame(ms, t, { busy: busy && ms > 20 });
      }
      return t;
    };
    const g = new FrameGovernor(1);
    // every 8th frame a 70 ms hitch: ~5.6 s of it
    hitchy(g, 0, 240, false);
    expect(g.level).toBe(2);
    // the same hitches while models are being swapped in: not the quality's fault
    const h = new FrameGovernor(1);
    hitchy(h, 0, 240, true);
    expect(h.level).toBe(1);
  });

  it('has a ladder from ultra to low that gets cheaper step by step', () => {
    const rank = { ultra: 0, high: 1, low: 2 } as const;
    expect(QUALITY_STEPS[0].preset).toBe('ultra');
    expect(QUALITY_STEPS[QUALITY_STEPS.length - 1].preset).toBe('low');
    for (let i = 1; i < QUALITY_STEPS.length; i++) {
      const a = QUALITY_STEPS[i - 1];
      const b = QUALITY_STEPS[i];
      expect(b.preset).toBeDefined();
      expect(rank[b.preset!]).toBeGreaterThanOrEqual(rank[a.preset!]);
      if (a.preset === b.preset) {
        expect(b.scale).toBeLessThanOrEqual(a.scale);
        expect(b.shadow).toBeLessThanOrEqual(a.shadow);
        expect(b.shadowEvery).toBeGreaterThanOrEqual(a.shadowEvery);
      }
    }
  });

  it('starts by the device tier, trusting a remembered level only one step above it', () => {
    expect(QUALITY_STEPS[START_LEVEL.top].preset).toBe('ultra');
    expect(QUALITY_STEPS[START_LEVEL.high].preset).toBe('high');
    expect(QUALITY_STEPS[START_LEVEL.low].preset).toBe('low');
    expect(startLevelFor('high', null)).toBe(START_LEVEL.high);
    expect(startLevelFor('mid', 0)).toBe(START_LEVEL.mid - 1);
    expect(startLevelFor('top', 5)).toBe(5);
    expect(startLevelFor('high', 99)).toBe(QUALITY_STEPS.length - 1);
  });
});

describe('prebuilding the 3D view', () => {
  it('queues every item template and finish once', () => {
    const p = new Prebuilder();
    const project = sampleProject();
    p.plan(project);
    const left = p.runFor(0);
    expect(left).toBeGreaterThan(10);
    // planning the same project again adds nothing
    p.plan({ ...project });
    expect(p.runFor(0)).toBe(left);
    // (running them needs a browser: the finishes draw their textures on canvases)
  });
});
