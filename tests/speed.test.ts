import { describe, expect, it } from 'vitest';
import { FrameGovernor, MIN_SIM, MIN_VIEW, QUALITY_STEPS, START_LEVEL, startLevelFor, type FrameInfo } from '../src/render3d/render/AdaptiveQuality';
import { Prebuilder } from '../src/render3d/prebuild';
import { isRoadCar } from '../src/catalog/items/roadCarIds';
import { loadQualityChoice } from '../src/store/quality';
import { sampleProject } from '../src/model/neighborhood';
import { FURNITURE } from '../src/catalog';

/** feed `seconds` of frames `ms` apart, from `t`; returns the time after the last one */
function run(g: FrameGovernor, t: number, ms: number, seconds: number, changes: number[] = [], info: FrameInfo = {}): number {
  for (let k = 0; k < (seconds * 1000) / ms; k++) {
    t += ms;
    if (g.frame(ms, t, info)) changes.push(t);
  }
  return t;
}

/** frames whose GPU part shrinks with the pixels: `cpu` ms of page work + the rest scaled by the resolution² */
function runPixels(g: FrameGovernor, t: number, ms: number, cpu: number, seconds: number, changes: number[] = []): number {
  const end = t + seconds * 1000;
  while (t < end) {
    const s = g.effectiveStep.scale / QUALITY_STEPS[g.level].scale;
    const dt = cpu + (ms - cpu) * s * s;
    t += dt;
    if (g.frame(dt, t, { cpuMs: cpu })) changes.push(t);
  }
  return t;
}

/** a governor past its quick start (short windows in the first seconds) */
function settled(level: number): FrameGovernor {
  const g = new FrameGovernor(level, { quickMs: 0 });
  return g;
}

describe('automatic quality', () => {
  it('is the default choice', () => {
    expect(loadQualityChoice()).toBe('auto');
  });

  it('keeps the quality at a capped 30 frames per second (energy saver)', () => {
    const g = settled(1);
    run(g, 0, 33.4, 120);
    expect(g.level).toBe(1);
    expect(g.promotion).toBe(false);
  });

  it('keeps the quality while the frame rate is fine, even with single hitches', () => {
    const g = settled(1);
    let t = 0;
    for (let k = 0; k < 600; k++) {
      t += 16.7;
      // a 400 ms hitch every second (a shader, a garbage collection…)
      g.frame(k % 60 === 0 ? 400 : 16.7, t);
    }
    expect(g.level).toBe(1);
  });

  it('steps down on sustained slowness, one step per window, down to the floor', () => {
    const g = settled(1);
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
    const g = settled(1);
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
    const g = settled(3);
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
    const g = settled(1);
    g.pause(0, 10_000);
    run(g, 0, 50, 9);
    expect(g.level).toBe(1);
    run(g, 10_000, 50, 2);
    expect(g.level).toBe(2);
    g.reset(20_000);
    expect(g.level).toBe(1);
  });

  it('jumps two steps when the frame rate is very low', () => {
    const g = settled(1);
    run(g, 0, 90, 2);
    expect(g.level).toBe(3);
  });

  it('lowers the resolution first when the GPU is what is slow, and brings it back first', () => {
    const g = settled(1);
    const changes: number[] = [];
    // 60 ms frames of which the page itself takes 8 ms: the pixels are the cost (and fewer make it faster)
    let t = runPixels(g, 0, 60, 8, 2, changes);
    expect(g.level).toBe(1);
    expect(g.resScale).toBeLessThan(1);
    expect(g.resScale).toBeGreaterThanOrEqual(0.75);
    expect(g.effectiveStep.scale).toBeCloseTo(QUALITY_STEPS[1].scale * g.resScale, 6);
    // still slow: down to the floor of the resolution, then the ladder takes over
    t = runPixels(g, t, 80, 8, 30, changes);
    expect(g.resScale).toBeCloseTo(0.7, 6);
    expect(g.level).toBeGreaterThan(1);
    // headroom: the budget (lowered at the bottom of the ladder) and then the resolution come back before any step up
    const level = g.level;
    for (let k = 0; k < 120 && g.resScale < 1; k++) {
      t = run(g, t, 10, 1, [], { cpuMs: 4 });
      expect(g.level).toBe(level);
      if (g.resScale > 0.7) expect(g.budget.sim).toBe(1);
    }
    expect(g.resScale).toBe(1);
  });

  it('undoes a lower resolution that did not make the frames faster and steps the ladder instead', () => {
    // slow for its draw calls (the GPU process, the driver): the page is not busy, the pixels are not the cost
    const g = settled(1);
    let t = run(g, 0, 45, 2, [], { cpuMs: 8 });
    expect(g.resScale).toBeLessThan(1);
    t = run(g, t, 45, 3, [], { cpuMs: 8 });
    expect(g.resScale).toBe(1);
    expect(g.level).toBe(2);
    // … and it is not tried again at that level: the next slow window steps again
    run(g, t, 45, 3, [], { cpuMs: 8 });
    expect(g.resScale).toBe(1);
    expect(g.level).toBe(3);
  });

  it('lowers the frame budget when the main thread is the cost, then the ladder; brings it back first', () => {
    const h = settled(1);
    // the main thread is the cost (40 ms of 45): resolution would not help, less work would
    let t = run(h, 0, 45, 2, [], { cpuMs: 40 });
    expect(h.resScale).toBe(1);
    expect(h.level).toBe(1);
    expect(h.budget.sim).toBeLessThan(1);
    expect(h.budget.view).toBeLessThan(1);
    expect(h.bottleneck).toBe('cpu');
    // still CPU-bound with the budget at its floor: the ladder steps
    t = run(h, t, 45, 40, [], { cpuMs: 40 });
    expect(h.budget.sim).toBe(MIN_SIM);
    expect(h.level).toBeGreaterThan(1);
    const level = h.level;
    // headroom: the budget comes back before any step up
    t = run(h, t, 10, 8, [], { cpuMs: 4 });
    expect(h.budget.sim).toBeGreaterThan(MIN_SIM);
    expect(h.level).toBe(level);
    run(h, t, 10, 60, [], { cpuMs: 4 });
    expect(h.budget.sim).toBe(1);
  });

  it('draws less far on the lower steps and at the bottom of the ladder', () => {
    for (let i = 1; i < QUALITY_STEPS.length; i++) expect(QUALITY_STEPS[i].view ?? 1).toBeLessThanOrEqual((QUALITY_STEPS[i - 1].view ?? 1) + (QUALITY_STEPS[i].preset !== QUALITY_STEPS[i - 1].preset ? 0.1 : 0));
    expect(QUALITY_STEPS[0].view ?? 1).toBe(1);
    expect(QUALITY_STEPS[1].view ?? 1).toBe(1);
    const g = settled(QUALITY_STEPS.length - 1);
    expect(g.budget.view).toBe(QUALITY_STEPS[QUALITY_STEPS.length - 1].view);
    run(g, 0, 60, 30);
    expect(g.budget.view).toBe(MIN_VIEW);
    expect(g.budget.sim).toBe(MIN_SIM);
    // the GPU is the cost (little page work): it draws less far but keeps simulating everything
    const gpu = settled(QUALITY_STEPS.length - 1);
    run(gpu, 0, 60, 30, [], { cpuMs: 5 });
    expect(gpu.bottleneck).toBe('gpu');
    expect(gpu.budget.view).toBe(MIN_VIEW);
    expect(gpu.budget.sim).toBe(1);
  });

  it('does not take frames busy compiling or streaming for a slow main thread', () => {
    const g = settled(1);
    // a long main thread, but only while shaders compile and models arrive
    run(g, 0, 50, 6, [], { cpuMs: 45, busy: true });
    expect(g.budget.sim).toBe(1);
    expect(g.budget.view).toBe(1);
    expect(g.level).toBeGreaterThan(1);
    // the same when the frames are calm: simulate less, draw less far first
    const h = settled(1);
    run(h, 0, 50, 3, [], { cpuMs: 45 });
    expect(h.budget.sim).toBeLessThan(1);
    expect(h.level).toBe(1);
  });

  it('counts 30 frames per second as slow when the device is plugged in', () => {
    const g = settled(1);
    g.setFrameCap(false);
    run(g, 0, 33.4, 10);
    expect(g.level).toBeGreaterThan(1);
  });

  it('reacts within a second at the start, then measures in full windows', () => {
    const g = new FrameGovernor(1);
    const changes: number[] = [];
    run(g, 0, 50, 3, changes);
    expect(changes[0]).toBeLessThanOrEqual(900);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    // after the quick start: full windows again
    const h = new FrameGovernor(1);
    const later: number[] = [];
    let t = run(h, 0, 16, 13);
    t = run(h, t, 50, 2.4, later);
    expect(later.length).toBe(1);
    expect(later[0] - 13_000).toBeGreaterThan(1400);
    // and again after quickStart (walk mode began)
    h.quickStart(t);
    const again: number[] = [];
    run(h, t, 50, 2, again);
    expect(again.length).toBeGreaterThanOrEqual(1);
    expect(again[0] - t).toBeLessThan(1700);
  });

  it('does not flap the resolution: a scale that failed right after going up is the ceiling for a while', () => {
    const g = settled(1);
    let t = runPixels(g, 0, 60, 8, 2);
    const low = g.resScale;
    // headroom → one step up … slow again right away → back down, and the step up is now capped
    while (g.resScale === low) t = run(g, t, 10, 1, [], { cpuMs: 4 });
    const up = g.resScale;
    expect(up).toBeGreaterThan(low);
    while (g.resScale >= up) t = runPixels(g, t, 60, 8, 1);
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
    const g = settled(1);
    // every 8th frame a 70 ms hitch: ~5.6 s of it
    hitchy(g, 0, 240, false);
    expect(g.level).toBe(2);
    // the same hitches while models are being swapped in: not the quality's fault
    const h = settled(1);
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

  it('an idle slot that comes when everything is built already does nothing', () => {
    const g = globalThis as { requestIdleCallback?: unknown };
    const before = g.requestIdleCallback;
    let slot: ((d: { timeRemaining(): number }) => void) | null = null;
    g.requestIdleCallback = (f: typeof slot) => ((slot = f), 1);
    try {
      const p = new Prebuilder();
      p.listVehicles();
      // (the detailed cars are laid out in idle time only: all of it, before the slot comes)
      p.runFor(1e9);
      const done = p.done;
      expect(slot).not.toBeNull();
      slot!({ timeRemaining: () => 50 });
      expect(p.done).toBe(done);
    } finally {
      g.requestIdleCallback = before;
    }
  });

  it('builds every vehicle once, first – or on demand while walk mode prepares', () => {
    const p = new Prebuilder();
    p.listVehicles();
    p.listVehicles();
    const vehicles = FURNITURE.filter((d) => d.vehicle).length;
    const detailed = FURNITURE.filter((d) => isRoadCar(d.id)).length;
    expect(detailed).toBeGreaterThan(3);
    expect(p.runFor(0)).toBe(vehicles);
    // at least one per call, whatever the budget
    expect(p.buildVehicles(0)).toBe(true);
    expect(p.done).toBe(1);
    while (p.buildVehicles(1e9));
    // walk mode does not wait for the detailed road cars …
    expect(p.done).toBe(vehicles - detailed);
    expect(p.buildVehicles(40)).toBe(false);
    expect(p.runFor(0)).toBe(detailed);
    // … the editor's idle time lays them out
    p.runFor(1e9);
    expect(p.done).toBe(vehicles);
    expect(p.laidOut.size).toBe(detailed);
    // the project's items queue behind them as before
    p.plan(sampleProject());
    expect(p.runFor(0)).toBeGreaterThan(10);
  });
});
