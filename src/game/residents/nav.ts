/**
 * Finding the way around a house for the people who live in it: a grid per floor (the ground floor's
 * includes the garden), joined by the stairs. Pure; filled from the walk world's walls and boxes, so a
 * resident goes where the player could go.
 */
import type { Vec2 } from '../../model/types';

export const CELL = 0.2;
/** half-width kept free of walls and furniture */
export const BODY = 0.2;

export interface NavFloorInput {
  /** height of the floor */
  y: number;
  walls: Array<{ a: Vec2; b: Vec2; half: number }>;
  boxes: Array<{ x: number; y: number; hw: number; hd: number; rotation: number }>;
  /** may one walk here at all? (rooms and balconies upstairs; anywhere but the street on the ground) */
  open(x: number, y: number): boolean;
}

/** A way between two floors: the points of the stairs with their heights, bottom first. */
export interface NavLink {
  from: number;
  to: number;
  path: Array<{ x: number; y: number; h: number }>;
}

export interface NavStep {
  x: number;
  y: number;
  floor: number;
  /** set on stairs: the height of this point */
  h?: number;
}

export interface NavBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const DIRS: Array<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Run a job that is made of slices to its end, at once. */
export function whole<T>(job: Generator<void, T>): T {
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/**
 * Everything that takes longer than a moment is a generator that yields every fraction of a millisecond
 * (`filling`, `finishing`, `route`), so that a frame never waits for it; `fill`, `finish` and `path` do it in one go.
 */
export class NavGrid {
  readonly nx: number;
  readonly ny: number;
  /** 1 = blocked, per floor and cell */
  private solid: Uint8Array;
  /** connected part of the house a cell belongs to (0 = blocked) */
  private comp: Uint16Array;
  private readonly size: number;
  /** cell → links that start there */
  private exits = new Map<number, Array<{ to: number; link: NavLink; up: boolean; cost: number }>>();
  // (A* scratch space, reused by every search)
  private g: Float32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private shut: Uint32Array;
  private run = 0;
  private links: NavLink[] = [];

  constructor(
    readonly box: NavBox,
    readonly floors: NavFloorInput[],
  ) {
    this.nx = Math.max(1, Math.ceil((box.x1 - box.x0) / CELL));
    this.ny = Math.max(1, Math.ceil((box.y1 - box.y0) / CELL));
    this.size = this.nx * this.ny;
    const n = this.size * floors.length;
    this.solid = new Uint8Array(n);
    this.comp = new Uint16Array(n);
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.shut = new Uint32Array(n);
  }

  fill(f: number): void {
    whole(this.filling(f));
  }

  /** Mark one floor's walls and furniture. */
  *filling(f: number): Generator<void, void> {
    const F = this.floors[f];
    const { box, nx, ny, solid } = this;
    const at = f * this.size;
    for (let j = 0; j < ny; j++) {
      if (j % 6 === 5) yield;
      for (let i = 0; i < nx; i++) if (!F.open(box.x0 + (i + 0.5) * CELL, box.y0 + (j + 0.5) * CELL)) solid[at + j * nx + i] = 1;
    }
    const range = (x0: number, y0: number, x1: number, y1: number, hit: (x: number, y: number) => boolean) => {
      const i0 = Math.max(0, Math.floor((x0 - box.x0) / CELL));
      const i1 = Math.min(nx - 1, Math.floor((x1 - box.x0) / CELL));
      const j0 = Math.max(0, Math.floor((y0 - box.y0) / CELL));
      const j1 = Math.min(ny - 1, Math.floor((y1 - box.y0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (hit(box.x0 + (i + 0.5) * CELL, box.y0 + (j + 0.5) * CELL)) solid[at + j * nx + i] = 1;
    };
    for (const w of F.walls) {
      const r = w.half + BODY;
      const dx = w.b.x - w.a.x;
      const dy = w.b.y - w.a.y;
      const l2 = dx * dx + dy * dy || 1e-9;
      range(Math.min(w.a.x, w.b.x) - r, Math.min(w.a.y, w.b.y) - r, Math.max(w.a.x, w.b.x) + r, Math.max(w.a.y, w.b.y) + r, (x, y) => {
        const t = Math.max(0, Math.min(1, ((x - w.a.x) * dx + (y - w.a.y) * dy) / l2));
        return Math.hypot(x - w.a.x - dx * t, y - w.a.y - dy * t) < r;
      });
      yield;
    }
    for (const b of F.boxes) {
      const c = Math.cos(b.rotation);
      const s = Math.sin(b.rotation);
      const ex = Math.abs(b.hw * c) + Math.abs(b.hd * s) + BODY;
      const ey = Math.abs(b.hw * s) + Math.abs(b.hd * c) + BODY;
      range(b.x - ex, b.y - ey, b.x + ex, b.y + ey, (x, y) => {
        const rx = x - b.x;
        const ry = y - b.y;
        const lx = Math.abs(rx * c + ry * s) - b.hw;
        const ly = Math.abs(-rx * s + ry * c) - b.hd;
        return Math.hypot(Math.max(0, lx), Math.max(0, ly)) < BODY;
      });
      yield;
    }
  }

  finish(links: NavLink[]): void {
    whole(this.finishing(links));
  }

  /** After every floor is filled: join the stairs and find what is connected with what. */
  *finishing(links: NavLink[]): Generator<void, void> {
    this.exits.clear();
    this.links = [];
    for (const link of links) {
      const a = this.nearest(link.from, link.path[0], 0.9);
      const b = this.nearest(link.to, link.path[link.path.length - 1], 0.9);
      if (a < 0 || b < 0) continue;
      let len = 1;
      for (let i = 1; i < link.path.length; i++) len += Math.hypot(link.path[i].x - link.path[i - 1].x, link.path[i].y - link.path[i - 1].y);
      const cost = (len * 1.6) / CELL;
      const put = (cell: number, to: number, up: boolean) => {
        const list = this.exits.get(cell);
        if (list) list.push({ to, link, up, cost });
        else this.exits.set(cell, [{ to, link, up, cost }]);
      };
      put(a, b, true);
      put(b, a, false);
      this.links.push(link);
    }
    const { nx, ny, size, solid, comp } = this;
    comp.fill(0);
    let id = 0;
    let n = 0;
    const stack: number[] = [];
    for (let s = 0; s < solid.length; s++) {
      if (solid[s] || comp[s]) continue;
      id = Math.min(65535, id + 1);
      stack.push(s);
      comp[s] = id;
      while (stack.length) {
        if (++n % 2500 === 0) yield;
        const c = stack.pop()!;
        const k = c % size;
        const i = k % nx;
        const j = (k - i) / nx;
        for (let d = 0; d < 4; d++) {
          const ii = i + DIRS[d][0];
          const jj = j + DIRS[d][1];
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const q = c - k + jj * nx + ii;
          if (!solid[q] && !comp[q]) {
            comp[q] = id;
            stack.push(q);
          }
        }
        for (const e of this.exits.get(c) ?? []) {
          if (!comp[e.to]) {
            comp[e.to] = id;
            stack.push(e.to);
          }
        }
      }
    }
  }

  private cellOf(floor: number, p: Vec2): number {
    const i = Math.floor((p.x - this.box.x0) / CELL);
    const j = Math.floor((p.y - this.box.y0) / CELL);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return -1;
    return floor * this.size + j * this.nx + i;
  }

  private point(cell: number): NavStep {
    const k = cell % this.size;
    const i = k % this.nx;
    return { x: this.box.x0 + (i + 0.5) * CELL, y: this.box.y0 + ((k - i) / this.nx + 0.5) * CELL, floor: (cell - k) / this.size };
  }

  /** The free cell nearest to a point within `reach` m (of one connected part / where `ok`, when asked), or −1. */
  nearest(floor: number, p: Vec2, reach = 0.8, comp = 0, ok?: (x: number, y: number) => boolean): number {
    const n = Math.ceil(reach / CELL);
    const ci = Math.floor((p.x - this.box.x0) / CELL);
    const cj = Math.floor((p.y - this.box.y0) / CELL);
    let best = -1;
    let bd = reach * reach;
    for (let dj = -n; dj <= n; dj++) {
      for (let di = -n; di <= n; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) continue;
        const c = floor * this.size + j * this.nx + i;
        if (this.solid[c] || (comp && this.comp[c] !== comp)) continue;
        const dx = this.box.x0 + (i + 0.5) * CELL - p.x;
        const dy = this.box.y0 + (j + 0.5) * CELL - p.y;
        const d = dx * dx + dy * dy;
        if (d < bd && (!ok || ok(dx + p.x, dy + p.y))) {
          bd = d;
          best = c;
        }
      }
    }
    return best;
  }

  partOf(cell: number): number {
    return cell < 0 ? 0 : this.comp[cell];
  }

  at(cell: number): NavStep {
    return this.point(cell);
  }

  /** Is everything within `r` m of a free cell's middle free too? */
  roomy(cell: number, r: number): boolean {
    const k = cell % this.size;
    const i = k % this.nx;
    const j = (k - i) / this.nx;
    const n = Math.ceil(r / CELL);
    for (let dj = -n; dj <= n; dj++) {
      for (let di = -n; di <= n; di++) {
        if (Math.hypot(di, dj) * CELL > r + 1e-6) continue;
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.ny || this.solid[cell + dj * this.nx + di]) return false;
      }
    }
    return true;
  }

  /** The free cells of a floor within `reach` m of walking from one of them, the nearest first. */
  spread(start: number, reach: number): Array<{ cell: number; way: number }> {
    if (start < 0 || this.solid[start]) return [];
    const { nx, ny, size, solid } = this;
    const base = start - (start % size);
    const way = new Map<number, number>([[start, 0]]);
    const out = [{ cell: start, way: 0 }];
    // (steps of 1 and √2 in rings: near enough to the order of a full search for a room)
    for (let n = 0; n < out.length; n++) {
      const { cell } = out[n];
      const d = way.get(cell)!;
      out[n].way = d * CELL;
      const k = cell - base;
      const i = k % nx;
      const j = (k - i) / nx;
      for (const [di, dj, w] of DIRS) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const q = base + jj * nx + ii;
        if (solid[q] || (di && dj && (solid[base + j * nx + ii] || solid[base + jj * nx + i])) || (d + w) * CELL > reach) continue;
        const had = way.get(q);
        if (had === undefined) out.push({ cell: q, way: 0 });
        if (had === undefined || d + w < had) way.set(q, d + w);
      }
    }
    return out;
  }

  /** Straight walk between two points of a floor without touching anything? */
  clear(floor: number, a: Vec2, b: Vec2): boolean {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.ceil(d / (CELL * 0.4));
    for (let k = 0; k <= n; k++) {
      const c = this.cellOf(floor, { x: a.x + ((b.x - a.x) * k) / Math.max(1, n), y: a.y + ((b.y - a.y) * k) / Math.max(1, n) });
      if (c < 0 || this.solid[c]) return false;
    }
    return true;
  }

  path(start: number, goal: number): NavStep[] | null {
    return whole(this.route(start, goal));
  }

  /**
   * The way from one free cell to another (A*, then the corners are cut), or null. One search at a time:
   * they share their scratch space.
   */
  *route(start: number, goal: number, slice = 400): Generator<void, NavStep[] | null> {
    if (start < 0 || goal < 0 || this.comp[start] !== this.comp[goal] || !this.comp[start]) return null;
    if (start === goal) return [this.point(goal)];
    const { nx, ny, size, solid, g, from, stamp, shut } = this;
    const run = ++this.run;
    const gk = goal % size;
    const gi = gk % nx;
    const gj = (gk - gi) / nx;
    const gf = (goal - gk) / size;
    const far = (c: number, i: number, j: number): number => {
      const k = c % size;
      const x = k % nx;
      const dx = Math.abs(x - i);
      const dy = Math.abs((k - x) / nx - j);
      return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
    };
    // on another floor the way leads over one of its stairs
    const over = new Map<number, Array<{ i: number; j: number; rest: number }>>();
    for (const [cell, list] of this.exits) {
      const k = cell % size;
      const f = (cell - k) / size;
      if (f === gf) continue;
      const i = k % nx;
      for (const e of list) {
        const to = Math.floor(e.to / size);
        const at = { i, j: (k - i) / nx, rest: e.cost + (to === gf ? far(e.to, gi, gj) : 0) };
        const there = over.get(f);
        if (there) there.push(at);
        else over.set(f, [at]);
      }
    }
    // (a touch greedy: ways a few percent longer than the shortest look just as good and are found much sooner)
    const h = (c: number): number => {
      const f = Math.floor(c / size);
      if (f === gf) return far(c, gi, gj) * 1.1;
      let best = Infinity;
      for (const e of over.get(f) ?? []) best = Math.min(best, far(c, e.i, e.j) + e.rest);
      return best === Infinity ? 0 : best * 1.1;
    };
    // binary heap of [cost, cell]
    const heapC: number[] = [];
    const heapN: number[] = [];
    const push = (cost: number, cell: number) => {
      let i = heapC.length;
      heapC.push(cost);
      heapN.push(cell);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapC[p] <= cost) break;
        heapC[i] = heapC[p];
        heapN[i] = heapN[p];
        i = p;
      }
      heapC[i] = cost;
      heapN[i] = cell;
    };
    const pop = (): number => {
      const top = heapN[0];
      const cost = heapC.pop()!;
      const cell = heapN.pop()!;
      const n = heapC.length;
      if (n) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && heapC[c + 1] < heapC[c]) c++;
          if (heapC[c] >= cost) break;
          heapC[i] = heapC[c];
          heapN[i] = heapN[c];
          i = c;
        }
        heapC[i] = cost;
        heapN[i] = cell;
      }
      return top;
    };
    const visit = (to: number, cost: number, by: number) => {
      if (shut[to] === run || (stamp[to] === run && g[to] <= cost + 1e-6)) return;
      stamp[to] = run;
      g[to] = cost;
      from[to] = by;
      push(cost + h(to), to);
    };
    visit(start, 0, -1);
    let n = 0;
    while (heapC.length) {
      const c = pop();
      if (c === goal) break;
      if (shut[c] === run) continue;
      shut[c] = run;
      if (++n % slice === 0) yield;
      const k = c % size;
      const i = k % nx;
      const j = (k - i) / nx;
      const base = c - k;
      for (const [di, dj, w] of DIRS) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const q = base + jj * nx + ii;
        if (solid[q]) continue;
        if (di && dj && (solid[base + j * nx + ii] || solid[base + jj * nx + i])) continue;
        visit(q, g[c] + w, c);
      }
      for (const e of this.exits.get(c) ?? []) visit(e.to, g[c] + e.cost, c);
    }
    if (stamp[goal] !== run) return null;
    const cells: number[] = [];
    for (let c = goal; c >= 0; c = from[c]) cells.push(c);
    cells.reverse();
    // floors apart: smooth each stretch, put the stairs between them
    const out: NavStep[] = [];
    let run0 = 0;
    const flush = (a: number, b: number) => {
      const pts = cells.slice(a, b + 1).map((c) => this.point(c));
      let i = 0;
      out.push(pts[0]);
      while (i < pts.length - 1) {
        let j = pts.length - 1;
        while (j > i + 1 && !this.clear(pts[i].floor, pts[i], pts[j])) j = i + Math.max(1, Math.floor((j - i) / 2));
        // (the halving finds a visible point fast; look a little farther from there)
        while (j + 1 < pts.length && this.clear(pts[i].floor, pts[i], pts[j + 1])) j++;
        out.push(pts[j]);
        i = j;
      }
    };
    for (let i = 1; i < cells.length; i++) {
      const e = this.exits.get(cells[i - 1])?.find((x) => x.to === cells[i]);
      if (!e || Math.floor(cells[i - 1] / size) === Math.floor(cells[i] / size)) continue;
      flush(run0, i - 1);
      const pts = e.up ? e.link.path : e.link.path.slice().reverse();
      for (const p of pts) out.push({ x: p.x, y: p.y, h: p.h, floor: e.up ? e.link.to : e.link.from });
      run0 = i;
    }
    yield;
    flush(run0, cells.length - 1);
    return out;
  }

  /** A free cell in some direction for somebody who should step aside or stand about; −1 = none. */
  around(floor: number, p: Vec2, radius: number, random: () => number, comp: number): number {
    for (let k = 0; k < 12; k++) {
      const a = random() * Math.PI * 2;
      const r = radius * (0.4 + 0.6 * random());
      const c = this.nearest(floor, { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r }, 0.5, comp);
      if (c >= 0) return c;
    }
    return -1;
  }
}

/** The middle line of a flight of stairs in site coordinates (see model/stairs.ts), with a step before and after it. */
export function stairPath(s: { x: number; y: number; rotation: number; w: number; d: number; type: 'straight' | 'u'; y0: number; y1: number }, landing = 1): NavLink['path'] {
  const c = Math.cos(s.rotation);
  const n = Math.sin(s.rotation);
  const at = (x: number, z: number, h: number) => ({ x: s.x + x * c - z * n, y: s.y + x * n + z * c, h });
  const hd = s.d / 2;
  if (s.type === 'straight') return [at(0, -hd - 0.35, s.y0), at(0, -hd, s.y0), at(0, hd, s.y1), at(0, hd + 0.35, s.y1)];
  const q = s.w / 4;
  const mid = (s.y0 + s.y1) / 2;
  const top = hd - landing;
  return [at(-q, -hd - 0.35, s.y0), at(-q, -hd, s.y0), at(-q, top, mid), at(-q, top + landing / 2, mid), at(q, top + landing / 2, mid), at(q, top, mid), at(q, -hd, s.y1), at(q, -hd - 0.35, s.y1)];
}
