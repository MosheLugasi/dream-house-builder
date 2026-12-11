import { DIRS, isStraight, roadNet, startCellNear, type Cell, type RoadNet } from '../race/circuit';

/**
 * "ראלי בעיר" – pure rules (no three.js): checkpoints spread over the neighbourhood's streets, the
 * shortest tour through them (the player may take them in any order), a par time for the vehicle,
 * and the "ghost" of the player's best run (a time-stamped trace).
 */

export const CELL = 10;
export const centre = (c: Cell): { x: number; y: number } => ({ x: (c[0] + 0.5) * CELL, y: (c[1] + 0.5) * CELL });
const key = (c: Cell): string => `${c[0]},${c[1]}`;

/** street distance in cells from one road cell to every reachable road cell */
export function streetDistances(net: RoadNet, from: Cell): Map<string, number> {
  const out = new Map<string, number>([[key(from), 0]]);
  const queue: Cell[] = [from];
  for (let q = 0; q < queue.length; q++) {
    const [i, j] = queue[q];
    const d = out.get(key([i, j]))!;
    for (const e of net.exits(i, j)) {
      const n: Cell = [i + DIRS[e][0], j + DIRS[e][1]];
      if (out.has(key(n))) continue;
      out.set(key(n), d + 1);
      queue.push(n);
    }
  }
  return out;
}

export interface RallyPlan {
  /** the start / finish cell (in front of the headquarters) */
  start: Cell;
  checkpoints: Cell[];
  /** the shortest tour found: indices into `checkpoints`, from the start and back to it */
  tour: number[];
  /** length of that tour along the streets, meters */
  length: number;
  /** a stable id of the route (same streets and start → same id): the ghost is kept per route */
  id: string;
}

export interface RallyOptions {
  count?: number;
  /** checkpoints at most this many cells away (along the streets) from the start */
  reach?: number;
  /** and at least this far from the start and from each other */
  gap?: number;
}

/**
 * Plan the rally from the straight street nearest to `anchor`: checkpoints are picked on straight
 * street cells, each as far as possible (along the streets) from the start and the ones already
 * picked, so they spread over the neighbourhood. Deterministic. Null when there are no streets.
 */
export function planRally(roads: ReadonlyArray<Cell>, anchor: { x: number; y: number }, opts: RallyOptions = {}): RallyPlan | null {
  const count = opts.count ?? 5;
  const reach = opts.reach ?? 10;
  const gap = opts.gap ?? 3;
  const net = roadNet(roads);
  const start = startCellNear(net, roads, anchor.x, anchor.y, CELL);
  if (!start) return null;
  const fromStart = streetDistances(net, start);
  const candidates = roads
    .filter(([i, j]) => isStraight(net, i, j))
    .filter((c) => {
      const d = fromStart.get(key(c));
      return d !== undefined && d >= gap && d <= reach;
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const picked: Cell[] = [];
  // the distance of every candidate to the nearest of {start, picked…}
  const nearest = new Map(candidates.map((c) => [key(c), fromStart.get(key(c))!]));
  while (picked.length < count) {
    let best: Cell | null = null;
    let bestD = -1;
    for (const c of candidates) {
      const d = nearest.get(key(c))!;
      if (d >= gap && d > bestD) {
        best = c;
        bestD = d;
      }
    }
    if (!best) break;
    picked.push(best);
    const fromIt = streetDistances(net, best);
    for (const c of candidates) {
      const d = fromIt.get(key(c)) ?? Infinity;
      if (d < nearest.get(key(c))!) nearest.set(key(c), d);
    }
  }
  if (!picked.length) return null;
  const tour = bestTour(net, start, picked);
  return {
    start,
    checkpoints: picked,
    tour: tour.order,
    length: tour.cells * CELL,
    id: `${key(start)}|${picked.map(key).join(';')}`,
  };
}

/** nearest neighbour from the start, improved by 2-opt; the tour returns to the start */
export function bestTour(net: RoadNet, start: Cell, points: Cell[]): { order: number[]; cells: number } {
  const all = [start, ...points];
  const dist = all.map((c) => {
    const m = streetDistances(net, c);
    return all.map((o) => m.get(key(o)) ?? 99);
  });
  const n = points.length;
  const order: number[] = [];
  const used = new Set<number>();
  let at = 0;
  for (let k = 0; k < n; k++) {
    let best = -1;
    for (let i = 1; i <= n; i++) if (!used.has(i) && (best < 0 || dist[at][i] < dist[at][best])) best = i;
    used.add(best);
    order.push(best);
    at = best;
  }
  const len = (o: number[]) => {
    let s = dist[0][o[0]];
    for (let i = 1; i < o.length; i++) s += dist[o[i - 1]][o[i]];
    return s + dist[o[o.length - 1]][0];
  };
  let improved = true;
  let cur = len(order);
  while (improved) {
    improved = false;
    for (let a = 0; a < n - 1; a++) {
      for (let b = a + 1; b < n; b++) {
        const o = [...order.slice(0, a), ...order.slice(a, b + 1).reverse(), ...order.slice(b + 1)];
        const l = len(o);
        if (l < cur) {
          order.splice(0, n, ...o);
          cur = l;
          improved = true;
        }
      }
    }
  }
  return { order: order.map((i) => i - 1), cells: cur };
}

/** the time a good driver needs on the tour at an average `pace` (m/s, `townPace`): stops included */
export function parTime(length: number, pace: number, checkpoints: number): number {
  return length / (pace * 0.62) + checkpoints * 1.5 + 4;
}

/**
 * A good driver's average speed through the neighbourhood's streets (m/s) in a vehicle of top speed
 * `vmax`, acceleration, braking and cornering grip (m/s², `vehicleSim#paceOf`): a corner every `block`
 * meters taken at the grip limit, full throttle and hard braking in between. A sports car is quicker
 * than a hatchback, but nowhere near its top speed.
 */
export function townPace(d: { vmax: number; accel: number; brake: number; grip: number }, block = 50, radius = 8): number {
  const vc = Math.min(d.vmax, Math.sqrt(Math.max(0.5, d.grip) * radius));
  const a = Math.max(0.2, d.accel);
  const b = Math.max(0.5, d.brake);
  const vp = Math.min(d.vmax, Math.sqrt(vc * vc + (2 * block * a * b) / (a + b)));
  const run = (vp * vp - vc * vc) / (2 * a) + (vp * vp - vc * vc) / (2 * b);
  const arc = (Math.PI / 2) * radius;
  const t = (vp - vc) / a + (vp - vc) / b + Math.max(0, block - run) / Math.max(0.1, vp) + arc / Math.max(0.1, vc);
  return (block + arc) / t;
}

/** rally times are compared on one scale whatever the route and the vehicle (like the race) */
export const RALLY_REF = 100;
export const normalisedRally = (real: number, par: number): number => Math.round(((real * RALLY_REF) / Math.max(1, par)) * 10) / 10;

/** a checkpoint (or the finish) is reached within this many meters of its street's centre */
export const REACH = 6.5;

// ---- the ghost ------------------------------------------------------------------------------------

/** seconds between two samples of a trace */
export const GHOST_DT = 0.25;

/** a run as flat [x0, y0, x1, y1, …] (decimetres are enough) */
export class GhostRecorder {
  readonly points: number[] = [];
  private next = 0;
  add(t: number, x: number, y: number): void {
    while (t >= this.next) {
      this.points.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
      this.next += GHOST_DT;
    }
  }
}

/** where the ghost is at time t (null after its finish) */
export function ghostAt(points: ReadonlyArray<number>, t: number): { x: number; y: number; heading: number } | null {
  const n = points.length / 2;
  if (n < 2 || t < 0) return null;
  const f = t / GHOST_DT;
  const i = Math.floor(f);
  if (i >= n - 1) return null;
  const k = f - i;
  const ax = points[i * 2];
  const ay = points[i * 2 + 1];
  const bx = points[i * 2 + 2];
  const by = points[i * 2 + 3];
  const x = ax + (bx - ax) * k;
  const y = ay + (by - ay) * k;
  return { x, y, heading: Math.atan2(bx - ax, by - ay) };
}

export interface GhostStore {
  [routeAndVehicle: string]: { time: number; points: number[] };
}

/** keep a new run if it is the best for its route and vehicle (at most `keep` routes are remembered) */
export function keepGhost(store: GhostStore, id: string, time: number, points: number[], keep = 6): boolean {
  const old = store[id];
  if (old && old.time <= time) return false;
  store[id] = { time, points };
  const ids = Object.keys(store);
  if (ids.length > keep) {
    // forget the slowest other routes first
    ids
      .filter((k) => k !== id)
      .sort((a, b) => store[b].time - store[a].time)
      .slice(0, ids.length - keep)
      .forEach((k) => delete store[k]);
  }
  return true;
}
