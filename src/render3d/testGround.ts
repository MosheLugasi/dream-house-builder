/**
 * Where a vehicle fresh from the workshop is tried: a car at the beginning of a long straight street, not fourteen
 * metres before a lamp post; a boat out on the widest water. (What flies on wheels waits at a runway anyway.) Pure.
 */
import type { Vec2 } from '../model/types';

export interface TestSpot {
  at: Vec2;
  heading: number;
}

/** how much road ahead is as good as endless, m */
const ENOUGH = 160;

/**
 * @param lane the middle of the traffic lane near a point, and which way it goes
 * @param asphalt is this point on the carriageway?
 */
export function openRoad(lane: (x: number, y: number) => { x: number; y: number; heading: number } | null, asphalt: (x: number, y: number) => boolean, from: Vec2, reach = 130): TestSpot | null {
  let best: TestSpot | null = null;
  let most = 30;
  const STEP = 6;
  for (let i = -reach; i <= reach; i += STEP)
    for (let j = -reach; j <= reach; j += STEP) {
      const away = Math.hypot(i, j);
      if (away > reach || ENOUGH - away * 0.4 <= most) continue;
      const p = lane(from.x + i, from.y + j);
      if (!p) continue;
      const [hx, hy] = [Math.sin(p.heading), Math.cos(p.heading)];
      // (room behind it too, or it stands in the middle of a crossing)
      if (!asphalt(p.x - hx * 4, p.y - hy * 4)) continue;
      let run = 0;
      while (run < ENOUGH && asphalt(p.x + hx * (run + 4), p.y + hy * (run + 4))) run += 4;
      const score = run - away * 0.4;
      if (score > most) {
        most = score;
        best = { at: { x: p.x, y: p.y }, heading: p.heading };
      }
    }
  return best;
}

/** On a lake: far from every bank, with the bow towards the most open water. */
export function openWater(depth: (x: number, y: number) => number, lakes: ReadonlyArray<{ poly: readonly Vec2[] }>, from: Vec2, need: number): TestSpot | null {
  let best: (TestSpot & { score: number }) | null = null;
  for (const l of lakes) {
    const xs = l.poly.map((p) => p.x);
    const ys = l.poly.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const step = Math.max(6, Math.max(x1 - x0, y1 - y0) / 14);
    for (let x = x0; x <= x1; x += step)
      for (let y = y0; y <= y1; y += step) {
        if (depth(x, y) < need) continue;
        for (let k = 0; k < 12; k++) {
          const heading = (k / 12) * Math.PI * 2;
          const run = (to: number, max: number) => {
            let r = 0;
            while (r < max && depth(x + Math.sin(to) * (r + 6), y + Math.cos(to) * (r + 6)) >= need) r += 6;
            return r;
          };
          const ahead = run(heading, 300);
          if (ahead < 24 || run(heading + Math.PI, 12) < 12) continue;
          // (the nearest of the good ones: a lake next door before a bigger one behind the hills)
          const score = ahead - Math.hypot(x - from.x, y - from.y) * 0.1;
          if (!best || score > best.score) best = { at: { x, y }, heading, score };
        }
      }
  }
  return best && { at: best.at, heading: best.heading };
}
