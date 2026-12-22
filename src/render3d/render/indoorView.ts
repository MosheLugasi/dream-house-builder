import type { Building, Level, Vec2 } from '../../model/types';
import { levelElevation, toSite } from '../../model/types';
import { getGraph } from '../../model/graph';
import { pointInPolygon } from '../../model/geom';

/**
 * What can be seen from inside a house. A room is closed: the town outside shows only through the doors and
 * windows of the outer walls, and yet a kitchen drew the whole town behind its walls – the amusement park,
 * the houses' window glass, the streets. While the camera stands in a room, something outside the house is
 * drawn only when it lies in one of the pyramids from the eye through an opening of the outer walls.
 *
 * Everything errs on the side of drawing: every opening counts as open (a closed door too), whatever is
 * inside or right at the house is always drawn, and a camera that is not surely in a closed room (a doorway,
 * a roof terrace, stairs up into the open) sees everything. Shadow maps do not ask.
 */

/** an opening of an outer wall (world) */
interface Hole {
  x: number;
  y: number;
  z: number;
  /** along the wall */
  ux: number;
  uz: number;
  hw: number;
  hh: number;
}

interface Shell {
  /** null: a house that is not closed (stairs up to a roof terrace): no limits */
  holes: Hole[] | null;
  levels: { y0: number; y1: number; rooms: Vec2[][] }[];
  /** the house and what hangs on it (x0, y0, z0, x1, y1, z1) */
  box: [number, number, number, number, number, number];
}

/** door frames, rounding, and an eye that moves on before everything was looked at again */
const MARGIN = 0.3;
/** the house's surroundings that are always drawn (awnings, hedges at the wall) */
const ROUND = 1.5;

const inAny = (p: Vec2, rooms: Vec2[][]): boolean => rooms.some((r) => pointInPolygon(p, r));

/** the middles of the stairs and lifts that go up from a level (building coordinates) */
export type WayUp = (level: Level, index: number, levels: readonly Level[]) => Vec2[];

/** What a camera inside the building can see out through. */
export function houseShell(b: Building, holes: WayUp): Shell {
  const shell: Shell = { holes: [], levels: [], box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
  const local = b.levels.map((l) => getGraph(l.walls).rooms.map((r) => r.polygon));
  b.levels.forEach((lvl, i) => {
    const y0 = levelElevation(b, i);
    const y1 = y0 + lvl.height;
    shell.levels.push({ y0, y1, rooms: local[i].map((r) => r.map((p) => toSite(b, p))) });
    const reach = ROUND + (lvl.balconies?.reduce((m, x) => Math.max(m, x.depth), 0) ?? 0);
    for (const w of lvl.walls) {
      for (const e of [w.a, w.b]) {
        const p = toSite(b, e);
        shell.box[0] = Math.min(shell.box[0], p.x - reach);
        shell.box[2] = Math.min(shell.box[2], p.y - reach);
        shell.box[3] = Math.max(shell.box[3], p.x + reach);
        shell.box[5] = Math.max(shell.box[5], p.y + reach);
      }
    }
    shell.box[1] = Math.min(shell.box[1], y0 - 1);
    shell.box[4] = Math.max(shell.box[4], y1 + 3);
    if (i < b.levels.length - 1 && holes(lvl, i, b.levels).some((p) => !inAny(p, local[i + 1]))) shell.holes = null;
    for (const o of lvl.openings) {
      const w = lvl.walls.find((x) => x.id === o.wallId);
      if (!w || !shell.holes) continue;
      const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
      const ux = (w.b.x - w.a.x) / l;
      const uy = (w.b.y - w.a.y) / l;
      const m = { x: w.a.x + ux * o.offset, y: w.a.y + uy * o.offset };
      const d = w.thickness / 2 + 0.12;
      if (inAny({ x: m.x - uy * d, y: m.y + ux * d }, local[i]) && inAny({ x: m.x + uy * d, y: m.y - ux * d }, local[i])) continue;
      const c = toSite(b, m);
      const e = toSite(b, { x: m.x + ux, y: m.y + uy });
      shell.holes.push({ x: c.x, y: y0 + o.sill + o.height / 2, z: c.y, ux: e.x - c.x, uz: e.y - c.y, hw: o.width / 2 + MARGIN, hh: o.height / 2 + MARGIN });
    }
  });
  return shell;
}

/** numbers per opening in `IndoorView.planes`: the wall's plane, then the four sides of the pyramid (n, d) */
const STRIDE = 20;

export class IndoorView {
  /** the camera stands in a closed room: ask `sees` */
  on = false;
  /** … and it is that camera's picture being drawn (not a mirror's, a shadow map's) */
  now = false;
  /** … and the renderer is looking for what is in it (what is left out then still casts its shadow) */
  listing = false;
  private planes = new Float64Array(STRIDE * 16);
  private n = 0;
  private box: Shell['box'] = [0, 0, 0, 0, 0, 0];
  private shells = new WeakMap<Building, Shell>();
  /** how much of the town the last answers let through (diagnostics) */
  readonly stats = { asked: 0, seen: 0 };

  /** Look from here (null: outdoors, or it does not matter). */
  look(eye: { x: number; y: number; z: number } | null, buildings: readonly Building[], holes: WayUp): void {
    this.on = false;
    this.stats.asked = this.stats.seen = 0;
    if (!eye) return;
    const at = { x: eye.x, y: eye.z };
    for (const b of buildings) {
      let s = this.shells.get(b);
      if (!s) this.shells.set(b, (s = houseShell(b, holes)));
      const [x0, y0, z0, x1, y1, z1] = s.box;
      if (eye.x < x0 || eye.x > x1 || eye.y < y0 || eye.y > y1 || eye.z < z0 || eye.z > z1) continue;
      if (!s.holes || !s.levels.some((l) => eye.y > l.y0 && eye.y < l.y1 && inAny(at, l.rooms))) continue;
      this.aim(eye, s);
      this.on = true;
      return;
    }
  }

  /** May the house be in sight? */
  seesHouse(b: Building): boolean {
    const s = this.shells.get(b);
    if (!s) return true;
    const [x0, y0, z0, x1, y1, z1] = s.box;
    // (gables and chimneys rise above the box)
    return this.sees((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 3);
  }

  private aim(eye: { x: number; y: number; z: number }, s: Shell): void {
    const holes = s.holes!;
    if (this.planes.length < holes.length * STRIDE) this.planes = new Float64Array(holes.length * STRIDE * 2);
    const P = this.planes;
    this.box = s.box;
    this.n = holes.length;
    for (let h = 0; h < holes.length; h++) {
      const o = holes[h];
      const k = h * STRIDE;
      // the wall's plane, facing away from the eye
      let nx = -o.uz;
      let nz = o.ux;
      const dx = o.x - eye.x;
      const dy = o.y - eye.y;
      const dz = o.z - eye.z;
      let d = nx * dx + nz * dz;
      if (d < 0) {
        nx = -nx;
        nz = -nz;
        d = -d;
      }
      P[k] = nx;
      P[k + 1] = 0;
      P[k + 2] = nz;
      P[k + 3] = -(nx * o.x + nz * o.z);
      const along = o.ux * dx + o.uz * dz;
      if (d < 0.5 && Math.abs(along) < o.hw + 0.3 && Math.abs(dy) < o.hh + 0.3) {
        // (right at the opening: all that is beyond the wall)
        for (let i = 1; i < 5; i++) P.copyWithin(k + i * 4, k, k + 4);
        continue;
      }
      // the planes through the eye and an edge of the opening: left, right (upright edges), below, above
      for (let i = 0; i < 4; i++) {
        let a: number;
        let b: number;
        let c: number;
        if (i < 2) {
          const e = i ? o.hw : -o.hw;
          // (corner × up)
          const cx = dx + o.ux * e;
          const cz = dz + o.uz * e;
          a = -cz;
          b = 0;
          c = cx;
        } else {
          const e = i === 3 ? o.hh : -o.hh;
          const cy = dy + e;
          // (corner × along)
          a = cy * o.uz;
          b = dz * o.ux - dx * o.uz;
          c = -cy * o.ux;
        }
        const l = Math.hypot(a, b, c) || 1;
        // (facing the opening's middle)
        const f = (a * dx + b * dy + c * dz < 0 ? -1 : 1) / l;
        const q = k + 4 + i * 4;
        P[q] = a * f;
        P[q + 1] = b * f;
        P[q + 2] = c * f;
        P[q + 3] = -(a * eye.x + b * eye.y + c * eye.z) * f;
      }
    }
  }

  /** May any of this sphere be in sight? */
  sees(x: number, y: number, z: number, r: number): boolean {
    const b = this.box;
    if (x + r > b[0] && x - r < b[3] && z + r > b[2] && z - r < b[5] && y + r > b[1] && y - r < b[4]) return true;
    const P = this.planes;
    this.stats.asked++;
    for (let k = 0, end = this.n * STRIDE; k < end; k += STRIDE) {
      if (
        P[k] * x + P[k + 2] * z + P[k + 3] > -r &&
        P[k + 4] * x + P[k + 5] * y + P[k + 6] * z + P[k + 7] > -r &&
        P[k + 8] * x + P[k + 9] * y + P[k + 10] * z + P[k + 11] > -r &&
        P[k + 12] * x + P[k + 13] * y + P[k + 14] * z + P[k + 15] > -r &&
        P[k + 16] * x + P[k + 17] * y + P[k + 18] * z + P[k + 19] > -r
      ) {
        this.stats.seen++;
        return true;
      }
    }
    return false;
  }
}

/** The one the renderer asks (set up by the engine once a frame, in walk mode). */
export const indoorView = new IndoorView();

/**
 * Things left out of the picture that is about to be drawn: hidden while the renderer lists what the camera
 * sees, back before it turns to the shadow maps (so they still cast their shadow, and nobody else ever
 * finds them hidden).
 */
export class Offstage {
  private readonly hidden: { visible: boolean }[] = [];
  /** left out of the last picture (diagnostics) */
  count = 0;

  hide(o: { visible: boolean }): void {
    if (!o.visible) return;
    o.visible = false;
    this.hidden.push(o);
  }

  back(): void {
    this.count = this.hidden.length;
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }
}
