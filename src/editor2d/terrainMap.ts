import { lakeDist, TERRAIN_CHUNK, type TerrainField } from '../model/terrain/field';
import { TERRAIN_SURFACES, type TerrainLake, type TerrainSurface } from '../model/terrain/types';

/**
 * The open country on the 2D maps (the site editor and the walk-mode city map): a picture of the
 * terrain – the colour of its surfaces, shaded hills (light from the north-west), contour lines every
 * 10 m (bolder every 50 m) and the lakes, deeper water darker – plus its trails and streams drawn as
 * lines on top (`drawTerrainLines`). It is two layers over the map's own lawn: the surfaces that are
 * not lawn (woods, sand, rock, snow, water…) and the relief (shading and contours as translucent dark
 * and light), so it fits whatever colour the lawn has on that map.
 *
 * The picture is 4 m a pixel and is painted a few chunks at a time while the browser is idle (the
 * whole open country takes about a second): the nearest chunks to the middle first. Callers draw what
 * there is and are told (`listen`) when more has been painted. One picture per terrain field (the
 * field is rebuilt only when the terrain or the flat ground under it changes).
 */

/** map colours of the surfaces (lighter than in 3D, like a walking map); meadow = the plain lawn */
const PALETTE: Record<TerrainSurface, [number, number, number]> = {
  meadow: [197, 222, 195], // (= the city map's lawn)
  dry: [214, 213, 158],
  forest: [104, 158, 98],
  dirt: [205, 172, 128],
  sand: [240, 219, 160],
  mud: [150, 128, 96],
  rock: [170, 164, 154],
  snow: [246, 248, 251],
};
const COLORS = TERRAIN_SURFACES.map((s) => PALETTE[s]);
/** trail colours on the map */
export const TRAIL_COLOR: Record<'dirt' | 'sand' | 'mud', string> = { dirt: '#a8784a', sand: '#e0b866', mud: '#6f5a3e' };
const WATER_SHALLOW = [143, 211, 230];
const WATER_DEEP = [63, 151, 191];
/** metres a pixel */
export const TERRAIN_MAP_CELL = 4;
const N = TERRAIN_CHUNK / TERRAIN_MAP_CELL;
// light from the north-west, high (plan north = -y; 3D: x, y up, z = plan y)
const L = (() => {
  const v = [-0.55, 0.75, -0.55];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((c) => c / l);
})();

export class TerrainMap {
  /** the two layers (surfaces, relief); pixel (0, 0) is centred on plan point (left + 2, top + 2) */
  readonly canvas: HTMLCanvasElement;
  readonly relief: HTMLCanvasElement;
  /** plan position of the picture's top-left corner and its size (metres) */
  readonly left: number;
  readonly top: number;
  readonly extent: number;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;
  private readonly rctx: CanvasRenderingContext2D;
  private readonly rimg: ImageData;
  private readonly todo: Array<[number, number]>;
  private readonly c0: number;
  private readonly lakes: Array<{ f: TerrainLake; bb: [number, number, number, number] }>;
  private listeners = new Set<() => void>();
  private timer = 0;
  /** the waiting paint is for what is on screen (it may cut into busy frames, see `schedule`) */
  private timerUrgent = false;
  private fx = 0;
  private fy = 0;
  /** half the size of what is on screen round the focus (m) */
  private fr = 0;
  /** smoothed time to paint one chunk (ms) */
  private cost = 4;

  constructor(private readonly field: TerrainField) {
    const C = TERRAIN_CHUNK;
    const c0 = Math.floor(-field.half / C);
    const c1 = Math.ceil(field.half / C);
    this.c0 = c0;
    const n = c1 - c0;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = n * N;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(n * N, n * N);
    this.relief = document.createElement('canvas');
    this.relief.width = this.relief.height = n * N;
    this.rctx = this.relief.getContext('2d')!;
    this.rimg = this.rctx.createImageData(n * N, n * N);
    // (samples sit on the cell corners: the picture is shifted by half a cell)
    this.left = this.top = c0 * C - TERRAIN_MAP_CELL / 2;
    this.extent = n * C;
    this.lakes = field.lakes.map((f) => {
      const xs = f.poly.map((p) => p.x);
      const ys = f.poly.map((p) => p.y);
      return { f, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
    const todo: Array<[number, number]> = [];
    for (let cj = c0; cj < c1; cj++) for (let ci = c0; ci < c1; ci++) if (!field.isPlain(ci, cj)) todo.push([ci, cj]);
    // the middle (the town and what is round it) first
    todo.sort((a, b) => Math.hypot(b[0] + 0.5, b[1] + 0.5) - Math.hypot(a[0] + 0.5, a[1] + 0.5));
    this.todo = todo;
    this.schedule();
  }

  /** Is the whole picture painted? */
  get done(): boolean {
    return this.todo.length === 0;
  }

  /** Call `fn` (once per batch) when more of the picture has been painted, until it is done. */
  listen(fn: () => void): void {
    if (!this.done) this.listeners.add(fn);
  }

  /**
   * Paint the part round this plan point (what is on screen) first; `r` = half the size of what is on
   * screen (m): that much round the point is painted without waiting for idle time.
   */
  focus(x: number, y: number, r = 0): void {
    if (this.done) return;
    const grew = r > this.fr;
    this.fr = r;
    if (Math.abs(x - this.fx) + Math.abs(y - this.fy) >= TERRAIN_CHUNK) {
      this.fx = x;
      this.fy = y;
      const cx = x / TERRAIN_CHUNK - 0.5;
      const cy = y / TERRAIN_CHUNK - 0.5;
      this.todo.sort((a, b) => Math.hypot(b[0] - cx, b[1] - cy) - Math.hypot(a[0] - cx, a[1] - cy));
    } else if (!grew) return;
    this.hurry();
  }

  /** Draw the picture into a context whose transform maps plan metres. */
  draw(g: CanvasRenderingContext2D): void {
    const smooth = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = true;
    g.drawImage(this.canvas, this.left, this.top, this.extent, this.extent);
    g.drawImage(this.relief, this.left, this.top, this.extent, this.extent);
    g.imageSmoothingEnabled = smooth;
  }

  /**
   * The next chunk to paint is on screen (or next to it): its middle within the circle round the square on
   * screen, plus half a chunk's diagonal. (The chunks are in order of that distance: these come first.)
   */
  private urgent(): boolean {
    const t = this.todo[this.todo.length - 1];
    if (!t) return false;
    const C = TERRAIN_CHUNK;
    return Math.hypot((t[0] + 0.5) * C - this.fx, (t[1] + 0.5) * C - this.fy) < this.fr * Math.SQRT2 + C * 0.71;
  }

  /**
   * Paint the next few chunks while the browser is idle. What is on screen does not wait long for idle
   * time (at most ~120 ms, then a few milliseconds of a busy frame). The rest of the country is painted
   * in real idle time, a chunk only when it fits – and when there is none (a busy walk mode: driving on a
   * slow machine) just one chunk every few seconds, so the big map still fills in without costing frames.
   */
  private schedule(): void {
    if (this.timer || this.done) return;
    const urgent = this.urgent();
    const run = (deadline?: { timeRemaining(): number }) => {
      this.timer = 0;
      const start = performance.now();
      const free = deadline ? deadline.timeRemaining() : 10;
      const until = start + Math.min(12, Math.max(4, free));
      const idleEnd = start + Math.min(12, free);
      // (no idle time at all, the wait ran out: one chunk of what is not on screen, unless this call
      // painted what is)
      let spare = free <= 0 ? 1 : 0;
      while (this.todo.length) {
        const now = performance.now();
        if (this.urgent()) {
          if (now >= until) break;
          spare = 0;
        } else if (now + this.cost > idleEnd && spare-- <= 0) break;
        const [ci, cj] = this.todo.pop()!;
        this.paint(ci, cj);
        this.cost += (performance.now() - now - this.cost) * 0.2;
      }
      for (const fn of this.listeners) fn();
      if (this.done) this.listeners.clear();
      else this.schedule();
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number;
    };
    this.timerUrgent = urgent;
    this.timer = w.requestIdleCallback
      ? w.requestIdleCallback(run, { timeout: urgent ? 120 : 3000 })
      : window.setTimeout(run, urgent ? 16 : 250);
  }

  /** (the focus moved onto parts not painted yet: their paint need not wait for idle time) */
  private hurry(): void {
    if (!this.timer || this.timerUrgent || !this.urgent()) return;
    const w = window as unknown as { cancelIdleCallback?: (id: number) => void; requestIdleCallback?: unknown };
    if (w.requestIdleCallback && w.cancelIdleCallback) w.cancelIdleCallback(this.timer);
    else window.clearTimeout(this.timer);
    this.timer = 0;
    this.schedule();
  }

  /** paint one chunk */
  private paint(ci: number, cj: number): void {
    const s = this.field.sampleChunk(ci, cj, N);
    if (s.flat) return;
    const C = TERRAIN_CHUNK;
    const V = N + 1;
    const x0 = ci * C;
    const y0 = cj * C;
    const W = this.img.width;
    const data = this.img.data;
    const rel = this.rimg.data;
    const px0 = (ci - this.c0) * N;
    const py0 = (cj - this.c0) * N;
    const flatShade = L[1];
    const lakes = this.lakes.filter((l) => l.bb[0] < x0 + C && l.bb[2] > x0 && l.bb[1] < y0 + C && l.bb[3] > y0);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = j * V + i;
        const x = x0 + i * TERRAIN_MAP_CELL;
        const y = y0 + j * TERRAIN_MAP_CELL;
        const wild = this.field.wildness(x, y);
        if (wild <= 0.02) continue;
        const h = s.h[k];
        const o = ((py0 + j) * W + px0 + i) * 4;
        const alpha = Math.min(1, wild * 3);
        let water: { level: number } | null = null;
        for (const l of lakes) if (h < l.f.level && lakeDist(l.f, x, y) < 0) water = l.f;
        if (water) {
          const t = Math.min(1, (water.level - h) / 4);
          for (let q = 0; q < 3; q++) data[o + q] = WATER_SHALLOW[q] + (WATER_DEEP[q] - WATER_SHALLOW[q]) * t;
          data[o + 3] = 255;
          continue;
        }
        // the surfaces that are not lawn, as much as there is of them
        let r = 0;
        let g = 0;
        let b = 0;
        let cover = 0;
        for (let q = 1; q < 8; q++) {
          const w = s.w[k * 8 + q] / 255;
          if (!w) continue;
          r += COLORS[q][0] * w;
          g += COLORS[q][1] * w;
          b += COLORS[q][2] * w;
          cover += w;
        }
        if (cover > 0.01) {
          data[o] = r / cover;
          data[o + 1] = g / cover;
          data[o + 2] = b / cover;
          data[o + 3] = Math.min(1, cover * 1.15) * alpha * 255;
        }
        // relief: hill shading and contour lines every 10 m (every 50 m bolder) as dark / light
        const dot = s.nrm[k * 3] * L[0] + s.nrm[k * 3 + 1] * L[1] + s.nrm[k * 3 + 2] * L[2];
        let m = Math.max(0.55, Math.min(1.3, 1 + (dot - flatShade) * 1.5));
        const band = (v: number, step: number) => Math.floor(v / step);
        const hr = s.h[k + 1];
        const hd = s.h[k + V];
        if (band(h, 50) !== band(hr, 50) || band(h, 50) !== band(hd, 50)) m *= 0.7;
        else if (band(h, 10) !== band(hr, 10) || band(h, 10) !== band(hd, 10)) m *= 0.85;
        const light = m > 1 ? 255 : 0;
        rel[o] = rel[o + 1] = rel[o + 2] = light;
        rel[o + 3] = Math.min(1, Math.abs(1 - m) * (m > 1 ? 1.4 : 1)) * alpha * 255;
      }
    }
    this.ctx.putImageData(this.img, 0, 0, px0, py0, N, N);
    this.rctx.putImageData(this.rimg, 0, 0, px0, py0, N, N);
  }
}

const maps = new WeakMap<TerrainField, TerrainMap>();

/** The map picture of a terrain field (made on first use, painted while idle). */
export function terrainMap(field: TerrainField): TerrainMap {
  let m = maps.get(field);
  if (!m) {
    m = new TerrainMap(field);
    maps.set(field, m);
  }
  return m;
}

/**
 * The trails and streams of the open country as lines (into a context whose transform maps plan
 * metres); `px` = one screen pixel in metres (lines stay visible when zoomed out).
 */
export function drawTerrainLines(g: CanvasRenderingContext2D, field: TerrainField, px: number): void {
  g.save();
  g.lineCap = g.lineJoin = 'round';
  for (const s of field.streams) {
    g.beginPath();
    for (let i = 0; i < s.line.n; i++) g.lineTo(s.line.xs[i], s.line.ys[i]);
    g.strokeStyle = '#5fb3d3';
    g.lineWidth = Math.max(2 * s.f.w, 2 * px);
    g.stroke();
  }
  for (const p of field.paths) {
    const line = p.line;
    g.beginPath();
    for (let i = 0; i < line.n; i++) g.lineTo(line.xs[i], line.ys[i]);
    g.setLineDash([Math.max(3, 5 * px), Math.max(2, 3 * px)]);
    g.strokeStyle = TRAIL_COLOR[p.f.surface];
    g.lineWidth = Math.max(2 * p.f.w, 1.6 * px);
    g.stroke();
  }
  g.restore();
}
