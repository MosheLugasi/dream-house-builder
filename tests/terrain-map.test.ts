import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { TERRAIN_CHUNK } from '../src/model/terrain/field';

// a stand-in canvas and idle callback (Node has neither): what the map paints is not looked at here, only when
type Idle = { cb: (d: { timeRemaining(): number }) => void; timeout?: number };
const idles: Idle[] = [];
const g = globalThis as Record<string, unknown>;
const had = { window: g.window, document: g.document };

beforeAll(() => {
  const ctx = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
  };
  g.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  g.window = {
    requestIdleCallback: (cb: Idle['cb'], o?: { timeout: number }) => idles.push({ cb, timeout: o?.timeout }),
    cancelIdleCallback: (id: number) => {
      idles[id - 1] = { cb: () => {} };
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
});
afterAll(() => {
  vi.restoreAllMocks();
  g.window = had.window;
  g.document = had.document;
});

/** run the waiting idle callback with this much idle time (0: its timeout ran out in a busy frame) */
function runIdle(free: number): Idle {
  const i = idles.length - 1;
  const it = idles[i];
  idles[i] = { cb: () => {} };
  it.cb({ timeRemaining: () => free });
  return it;
}

describe('the terrain map picture', () => {
  it('paints what is on screen even when busy, the rest of the country only in idle time', async () => {
    const { terrainMap } = await import('../src/editor2d/terrainMap');
    const field = roadQuery(sampleProject().site).terrain!;
    const map = terrainMap(field);
    // a clock of its own, on which every chunk takes 3 ms: how busy this machine is makes no difference
    let clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const inner = map as unknown as { paint(ci: number, cj: number): void };
    const paint = inner.paint;
    inner.paint = function (this: typeof inner, ci, cj) {
      paint.call(this, ci, cj);
      clock += 3;
    };
    const left = () => (map as unknown as { todo: Array<[number, number]> }).todo;
    const total = left().length;
    expect(total).toBeGreaterThan(20);
    // the walk-mode corner map out in the open country: 65 m round the player
    const at = { x: -700, y: 300 };
    map.focus(at.x, at.y, 65);
    // (every chunk that overlaps the 130 m square on screen, and a few round it)
    const near = (c: [number, number]) => Math.hypot((c[0] + 0.5) * TERRAIN_CHUNK - at.x, (c[1] + 0.5) * TERRAIN_CHUNK - at.y) < 65 * Math.SQRT2 + TERRAIN_CHUNK * 0.71;
    const nNear = left().filter(near).length;
    expect(nNear).toBeGreaterThan(0);
    // busy frames: the callback waits at most ~120 ms and paints only chunks on screen
    for (let k = 0; k < 200 && left().some(near); k++) {
      const t = clock;
      expect(runIdle(0).timeout).toBe(120);
      // (a few milliseconds of the frame, no more)
      expect(clock - t).toBeGreaterThan(0);
      expect(clock - t).toBeLessThanOrEqual(6);
    }
    expect(left().some(near)).toBe(false);
    expect(total - left().length).toBe(nNear);
    // now nothing on screen is missing: the rest waits for idle time – or a few seconds, then one chunk
    const before = left().length;
    expect(runIdle(0).timeout).toBe(3000);
    expect(left().length).toBe(before - 1);
    // real idle time: the rest of the country goes on, a chunk only when it fits
    const t = clock;
    runIdle(50);
    expect(left().length).toBeLessThan(before - 2);
    expect(clock - t).toBeLessThanOrEqual(12);
    const now = left().length;
    runIdle(0.01);
    expect(left().length).toBe(now);
    // the big map opened over the whole country: no more waiting for idle time
    map.focus(0, 0, field.half);
    expect(idles[idles.length - 1].timeout).toBe(120);
  });
});
