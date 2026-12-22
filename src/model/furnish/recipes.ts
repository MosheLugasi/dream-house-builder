/**
 * What goes into which room, and how it belongs together: a sofa looks at the television, night stands
 * flank the bed, chairs tuck under the table. Each function adds one group to a `Layout` and says
 * whether it found a place.
 */
import { clampSize, getFurniture } from '../../catalog';
import type { FurnitureDef } from '../../catalog/types';
import { dot, sub } from '../geom';
import { usesOf, type RoomKind } from '../home/roomKind';
import type { FurnitureItem, Vec2 } from '../types';
import { front, Layout, WALL_GAP, type Group, type Piece, type Placed, type Pose } from './layout';
import { insideRoom, overlap, rect, type Seg } from './space';
import type { Role } from './styles';

const W = WALL_GAP;
const back = (def: { size: { d: number } }, size?: { d: number }): number => W + (size?.d ?? def.size.d) / 2;
type P = { def: FurnitureDef; colors?: Record<string, string> };

/** Something with its back to a wall: tries the role's candidates one after another. */
export function wallPiece(
  L: Layout,
  roles: Role | P[],
  o: { zone?: number; weight?: number; corner?: number; window?: number; door?: number; near?: Vec2; far?: Vec2; size?: Partial<FurnitureDef['size']>; score?: (pose: Pose) => number; tries?: number } = {},
): Placed | null {
  const list = Array.isArray(roles) ? roles : L.picks(roles);
  for (const p of list.slice(0, o.tries ?? 3)) {
    const size = o.size ? { ...p.def.size, ...o.size } : undefined;
    const s = size ?? p.def.size;
    const half = s.w / 2;
    const zone = o.zone ?? 0.6;
    const g: Group = {
      pieces: [{ ...p, ...(size ? { size } : {}), x: 0, z: back(p.def, s) }],
      zones: zone > 0 ? [[0, W + s.d + zone / 2, Math.max(0.3, s.w - 0.1), zone]] : [],
      targets: zone > 0 ? [[0, W + s.d + 0.35]] : [],
    };
    const done = L.place(
      L.wallPoses(half, half),
      () => g,
      (pose) => {
        const c = L.at(pose, 0, s.d / 2);
        let v = 0;
        if (o.corner) v += o.corner * Math.max(0, 1 - L.cornerGap(pose, half, half) / 1.2);
        if (o.window) v += o.window * Math.max(0, 1 - L.windowDistance(c) / 2.5);
        if (o.door) v += o.door * Math.min(1, L.doorDistance(c) / 3);
        if (o.near) v += Math.max(0, 1 - Math.hypot(c.x - o.near.x, c.y - o.near.y) / 4);
        if (o.far) v += Math.min(1, Math.hypot(c.x - o.far.x, c.y - o.far.y) / 5);
        return v + (o.score?.(pose) ?? 0);
      },
      o.weight ?? 1,
    );
    if (done) return done;
  }
  return null;
}

/** Something small standing in a corner (a plant, a lamp). */
export function cornerPiece(L: Layout, role: Role | P[], weight = 0.4, o: { near?: Vec2; window?: number } = {}): Placed | null {
  return wallPiece(L, Array.isArray(role) ? role : L.picksFor(role), { zone: 0, corner: 1.4, weight, door: 0.4, window: o.window ?? 0.3, near: o.near });
}

// ---- bedroom -------------------------------------------------------------------------------------

/** The bed against a wall, night stands (with a lamp) on both sides when they fit, a rug under it. */
export function bedGroup(L: Layout, roles: Role[], o: { stands?: number; rug?: boolean; weight?: number; corner?: boolean } = {}): Placed | null {
  const stand = L.pick('nightstand');
  const lamp = getFurniture('table-lamp')!;
  const rug = L.pick('rug');
  for (const role of roles) {
    for (const bed of L.picks(role).slice(0, 2)) {
      const { w, d } = bed.def.size;
      // sideways beds (cribs, day beds, lofts) stand along the wall
      const along = w > d;
      for (let n = along ? 0 : (o.stands ?? 2); n >= 0; n--) {
        const sw = stand.def.size.w;
        const pieces: Piece[] = [{ ...bed, x: 0, z: back(bed.def) }];
        const zones: Group['zones'] = [];
        const sides = n === 2 ? [-1, 1] : n === 1 ? [L.rnd() < 0.5 ? -1 : 1] : [];
        for (const s of sides) {
          const x = s * (w / 2 + sw / 2 + 0.03);
          pieces.push({ ...stand, x, z: back(stand.def) });
          if (stand.def.id === 'nightstand') pieces.push({ def: lamp, x, z: back(stand.def), elevation: 0.52, optional: true });
          zones.push([s * (w / 2 + 0.3), W + (stand.def.size.d + d) / 2 + 0.05, 0.56, d - stand.def.size.d - 0.1]);
        }
        const targets: Group['targets'] = sides.map((s) => [s * (w / 2 + 0.3), d * 0.65]);
        if (along) {
          zones.push([0, W + d + 0.35, w * 0.7, 0.7]);
          targets.push([0, W + d + 0.4]);
        } else if (n === 0) {
          // at least one long side stays open
          const s = L.rnd() < 0.5 ? -1 : 1;
          zones.push([s * (w / 2 + 0.3), W + d * 0.6, 0.56, d * 0.7]);
          targets.push([s * (w / 2 + 0.3), d * 0.6]);
        }
        if (!along) zones.push([0, W + d + 0.3, w * 0.8, 0.56]);
        if (o.rug && !along) {
          const rw = Math.min(3.4, w + 1.1);
          pieces.unshift({ ...rug, x: 0, z: W + d * 0.68, size: { ...rug.def.size, w: rw, d: Math.min(1.9, rug.def.size.d * (rw / rug.def.size.w)) }, optional: true });
        }
        const left = Math.max(w / 2, sides.includes(-1) ? w / 2 + sw + 0.03 : 0);
        const right = Math.max(w / 2, sides.includes(1) ? w / 2 + sw + 0.03 : 0);
        const done = L.place(
          L.wallPoses(left, right),
          () => ({ pieces, zones, targets }),
          (pose) => {
            const c = L.at(pose, 0, d / 2);
            const gap = L.cornerGap(pose, left, right);
            const other = pose.seg!.len - left - right - gap;
            // two stands want symmetry, a lone bed a corner; the door rather far away and in sight
            const even = n === 2 ? 1 - Math.min(1, Math.abs(gap - other) / 2) : Math.max(0, 1 - gap / 1.2);
            return even * (o.corner ? 1.2 : 0.7) + Math.min(1, L.doorDistance(c) / 3) * 0.8;
          },
          (o.weight ?? 3) + n * 0.3,
        );
        if (done) return done;
      }
    }
  }
  return null;
}

// ---- living --------------------------------------------------------------------------------------

/** Television wall, sofa opposite, coffee table and rug between them, an armchair at the side. */
export function tvGroup(L: Layout, area: number, o: { far?: Vec2; weight?: number } = {}): Placed | null {
  const tv = L.pick('tv');
  const rug = L.pick('rug');
  const coffee = L.pick('coffee');
  const arm = L.pick('armchair');
  const side = L.pick('side');
  const lamp = L.pick('lampFloor');
  const big = area > 17 && L.rnd() < 0.45 ? L.picks('sofaCorner') : [];
  const small = area < 13 ? L.picks('sofaSmall') : [];
  const sofas = [...big, ...small.slice(0, 1), ...L.picks('sofa'), ...(small.length ? [] : L.picks('sofaSmall'))].slice(0, 4);
  const rug0 = rug.def.size;
  const screen = usesOf(tv.def).has('tv') ? null : getFurniture(L.rnd() < 0.6 ? 'tv-55-frame' : 'tv-55-wall')!;
  // (how far the sofa of a deep room stands from the screen: nearer only where it does not fit otherwise)
  for (const seen of [2.7, 2.1, 1.7]) for (const sofa of sofas) {
    const s = sofa.def.size;
    const corner = big.includes(sofa);
    if (seen < 2 && s.w > 2.1) continue;
    for (const extras of seen > 2.5 ? [2, 1, 0] : [1, 0]) {
      const tvd = tv.def.size.d;
      const half = tv.def.size.w / 2;
      const make = (pose: Pose): Group | null => {
        const m = pose.seg!.m;
        const depth = Math.min(...[-0.6, 0, 0.6].map((x) => L.reach(L.at(pose, x, 0), m)));
        if (depth < tvd + s.d + 1.3) return null;
        // against the far wall when it is near enough, else out in the room with a way round its back
        const atWall = seen > 2.5 && depth <= tvd + s.d + 3.5;
        const z = atWall ? depth - W - s.d / 2 : tvd + seen + s.d / 2;
        if (!atWall && z + s.d / 2 > depth - 0.7) return null;
        const front0 = z - s.d / 2;
        const view = front0 - tvd;
        const pieces: Piece[] = [];
        // (the table of a corner sofa stands in its open corner, in front of the long side)
        const cz = (corner ? z + s.d / 2 - 0.95 : front0) - 0.4 - coffee.def.size.d / 2;
        // the long arm is on the sofa's +x side, turned towards the screen that is the group's −x
        const cx = corner ? (sofa.def.id.endsWith('left') || sofa.def.id.includes('chaise-left') ? -1 : 1) * 0.5 : 0;
        const withTable = cz - coffee.def.size.d / 2 > tvd + 0.65;
        const rw = Math.min(3.2, Math.max(rug0.w, s.w * 0.95 + 0.3));
        const rd = Math.min(2.4, rug0.d * (rw / rug0.w));
        pieces.push({ ...rug, x: 0, z: Math.max(tvd + 0.35 + rd / 2, front0 + 0.25 - rd / 2), size: { ...rug0, w: rw, d: rd }, optional: true });
        pieces.push({ ...tv, x: 0, z: W + tvd / 2 });
        // (a sideboard without a screen gets one on the wall above it)
        if (screen) pieces.push({ def: screen, x: 0, z: back(screen), elevation: Math.round((tv.def.size.h + 0.22) * 100) / 100 });
        pieces.push({ ...sofa, x: 0, z, rot: Math.PI });
        const zones: Group['zones'] = [[0, tvd + 0.35, 1.2, 0.55]];
        if (withTable) pieces.push({ ...coffee, x: cx, z: cz, tucked: corner });
        else zones.push([0, tvd + view / 2, 1, Math.max(0.3, view - 0.2)]);
        if (extras >= 1 && !corner) {
          // the side table and the lamp flank the sofa, level with its back
          const sx = s.w / 2 + 0.08 + side.def.size.w / 2;
          pieces.push({ ...side, x: sx, z: z + s.d / 2 - side.def.size.d / 2 - 0.05, optional: true });
          pieces.push({ ...lamp, x: -(s.w / 2 + 0.1 + Math.min(0.5, lamp.def.size.w) / 2), z: z + s.d / 2 - 0.3, ...(lamp.def.size.w > 1 ? { rot: Math.PI, x: -(s.w / 2 - 0.35), z: z + s.d / 2 + 0.25 } : {}), optional: true });
        }
        if (extras >= 1) {
          const ax = cx + (withTable ? coffee.def.size.w / 2 : 0.4) + 0.42 + arm.def.size.d / 2;
          const az = Math.max(tvd + 0.75 + arm.def.size.w / 2, (withTable ? cz : front0 - 0.9) - 0.1);
          pieces.push({ ...arm, x: ax, z: az, rot: Math.PI / 2 + 0.22, optional: extras === 1 });
          if (extras === 2 && !corner && view > 2.2) pieces.push({ ...arm, x: -ax, z: az, rot: -Math.PI / 2 - 0.22, optional: true });
        }
        // the way to the sofa
        return { pieces, zones, targets: [[0, tvd + 0.45], [s.w / 2 - 0.4, front0 - 0.3]] };
      };
      const done = L.place(
        L.wallPoses(half, half, 0.2),
        make,
        (pose) => {
          const seg = pose.seg!;
          const c = L.at(pose, 0, 1.8);
          const view = L.reach(pose.p, seg.m);
          let v = 0.9 - Math.min(1, Math.abs(pose.t! - seg.len / 2) / 2.5);
          // a depth that leaves the sofa at the wall is the calmest room
          v += view < 4.9 ? 0.5 : 0.2;
          // no glare: not opposite a window, no door cutting through between sofa and screen
          v += Math.min(1, L.doorDistance(c) / 2) * 0.7;
          if (o.far) v += Math.min(1, Math.hypot(c.x - o.far.x, c.y - o.far.y) / 5) * 1.4;
          return v;
        },
        (o.weight ?? 4) + extras * 0.4,
      );
      if (done) return done;
    }
  }
  return null;
}

/** A television for a sofa that is already there. */
export function tvForSofa(L: Layout, sofa: FurnitureItem): Placed | null {
  const f = front(sofa.rotation);
  return wallPiece(L, 'tv', {
    zone: 0.6,
    weight: 1,
    score: (pose) => {
      const to = sub(pose.p, sofa);
      const d = Math.hypot(to.x, to.y) || 1;
      return dot({ x: to.x / d, y: to.y / d }, f) * 2.5 - Math.abs(d - 3) * 0.2;
    },
  });
}

// ---- dining --------------------------------------------------------------------------------------

/** A table with its chairs, a lamp above it, sometimes a rug below. */
export function diningGroup(L: Layout, area: number, o: { near?: Vec2; seats?: number; weight?: number; lamp?: boolean } = {}): Placed | null {
  const chair = L.pick('chair');
  const lamp = L.pick('pendant');
  const rug = L.pick('rug');
  const sizes: Role[] = area > 15 ? ['table6', 'table4', 'table2'] : area > 8 ? ['table4', 'table6', 'table2'] : ['table2', 'table4'];
  const cd = chair.def.size.d;
  const cw = chair.def.size.w;
  for (const role of sizes) {
    for (const table of L.picks(role).slice(0, 2)) {
      const { w, d } = table.def.size;
      const square = Math.abs(w - d) < 0.1;
      const pieces: Piece[] = [];
      const reachOut = cd - 0.08;
      if (square) {
        const n = w < 0.8 ? [0, Math.PI] : [0, Math.PI / 2, Math.PI, -Math.PI / 2];
        // (a round table's edge is a little further in than a square one's, the same distance works)
        for (const a of n) pieces.push({ ...chair, x: Math.sin(a) * (w / 2 + reachOut - cd / 2), z: -Math.cos(a) * (w / 2 + reachOut - cd / 2), rot: a });
      } else {
        const per = Math.max(1, Math.floor((w + 0.02) / (cw + 0.04)));
        const step = w / per;
        for (let i = 0; i < per; i++) {
          const x = -w / 2 + step * (i + 0.5);
          pieces.push({ ...chair, x, z: -(d / 2 + reachOut - cd / 2) }, { ...chair, x, z: d / 2 + reachOut - cd / 2, rot: Math.PI });
        }
        if (w >= 1.95) pieces.push({ ...chair, x: w / 2 + reachOut - cd / 2, z: 0, rot: Math.PI / 2, optional: true }, { ...chair, x: -(w / 2 + reachOut - cd / 2), z: 0, rot: -Math.PI / 2, optional: true });
      }
      pieces.unshift({ ...table, x: 0, z: 0 });
      if (area > 14 && L.rnd() < 0.5) pieces.unshift({ ...rug, x: 0, z: 0, size: { ...rug.def.size, w: w + 1.5, d: d + 1.5 }, optional: true });
      if (o.lamp !== false) pieces.push({ ...lamp, x: 0, z: 0, optional: true });
      const ew = (square ? w / 2 + reachOut : w / 2 + (w >= 1.95 ? reachOut : 0)) * 2;
      const ed = (d / 2 + reachOut) * 2;
      for (const clear of [0.45, 0.25, 0.1]) {
        const g: Group = { pieces, zones: [[0, 0, ew + clear * 2, ed + clear * 2]], targets: [[0, ed / 2 + 0.3]] };
        if (clear < 0.3) g.targets = [];
        const done = L.place(
          L.freePoses(0.25, square ? [0] : undefined),
          () => g,
          (pose) => {
            let v = Math.min(1, L.doorDistance(pose.p) / 2) * 0.5;
            if (o.near) v += Math.max(0, 1.6 - Math.abs(Math.hypot(pose.p.x - o.near.x, pose.p.y - o.near.y) - 2.4) * 0.5);
            else v += Math.max(0, 1 - Math.hypot(pose.p.x - L.sp.center.x, pose.p.y - L.sp.center.y) / 2.5) * 1.6;
            v += Math.max(0, 1 - L.windowDistance(pose.p) / 4) * 0.5;
            return v;
          },
          (o.weight ?? 3) + (role === sizes[0] ? 0.5 : 0) + clear,
        );
        if (done) return done;
      }
    }
  }
  return null;
}

// ---- kitchen -------------------------------------------------------------------------------------

interface Run {
  seg: Seg;
  t0: number;
  t1: number;
}

/** Stretches of wall without doors (and, for tall things, without windows) that nothing stands at. */
function freeRuns(L: Layout, tall: boolean, min: number): Run[] {
  const out: Run[] = [];
  for (const seg of L.sp.segs) {
    const cuts: Array<[number, number]> = [];
    for (const g of seg.gaps) if (g.kind === 'door' || tall || g.sill < 0.85) cuts.push([g.t0 - 0.05, g.t1 + 0.05]);
    // what already stands there, and doors of the neighbouring walls that open into the corner
    const step = 0.1;
    for (let t = 0; t < seg.len; t += step) {
      const c = Math.min(seg.len, t + step / 2);
      const r = { x: seg.a.x + seg.dir.x * c + seg.m.x * 0.36, y: seg.a.y + seg.dir.y * c + seg.m.y * 0.36, hw: step / 2, hd: 0.33, ux: seg.dir.x, uy: seg.dir.y };
      if (L.solids.some((o) => overlap(r, o)) || L.sp.keep.some((o) => overlap(r, o))) cuts.push([t, t + step]);
    }
    cuts.sort((a, b) => a[0] - b[0]);
    let from = 0.012;
    for (const [a, b] of [...cuts, [seg.len - 0.012, Infinity] as [number, number]]) {
      if (a - from >= min) out.push({ seg, t0: from, t1: a });
      from = Math.max(from, b);
    }
  }
  return out;
}

/** The pose at the middle of a run. */
function runPose(r: Run, t = (r.t0 + r.t1) / 2): Pose {
  return { p: { x: r.seg.a.x + r.seg.dir.x * t, y: r.seg.a.y + r.seg.dir.y * t }, rot: Math.atan2(-r.seg.m.x, r.seg.m.y), seg: r.seg, t };
}

/** A fitted kitchen along one wall; cabinet by cabinet when there is a window to go round. */
export function kitchenRun(L: Layout, area: number, open: boolean): { placed: Placed; w: number } | null {
  const most = area < 9 ? 3 : open ? 3.8 : 4.2;
  const door = (p: Vec2) => Math.min(1, L.doorDistance(p) / 2.5) * 0.5;
  // a whole kitchen from the catalog, made to measure
  for (const set of L.picks('kitchen').slice(0, 2)) {
    const r = set.def.resize ? (set.def.resize.w ?? [set.def.size.w, set.def.size.w]) : [set.def.size.w, set.def.size.w];
    const runs = freeRuns(L, true, Math.max(2.3, r[0]));
    const poses: Pose[] = [];
    const width = new Map<Pose, number>();
    for (const run of runs) {
      const w = Math.min(most, r[1], run.t1 - run.t0 - 0.01);
      // at either end of the free stretch, or centred when it nearly fills it
      const mids = run.t1 - run.t0 - w < 0.5 ? [(run.t0 + run.t1) / 2] : [run.t0 + w / 2 + 0.004, run.t1 - w / 2 - 0.004];
      for (const t of mids) {
        const pose = runPose(run, t);
        poses.push(pose);
        width.set(pose, Math.round(w * 100) / 100);
      }
    }
    const done = L.place(
      poses,
      (pose) => {
        const w = width.get(pose)!;
        const size = { ...set.def.size, w, h: Math.min(set.def.size.h, L.sp.height - 0.05) };
        return { pieces: [{ ...set, x: 0, z: back(set.def), size }], zones: [[0, W + size.d + 0.45, w - 0.1, 0.9]], targets: [[0, size.d + 0.5]] };
      },
      (pose) => width.get(pose)! * 0.45 + Math.max(0, 1 - L.cornerGap(pose, width.get(pose)! / 2, width.get(pose)! / 2)) * 0.6 + door(L.at(pose, 0, 0.5)),
      6,
    );
    if (done) return { placed: done, w: width.get(done.pose)! };
  }
  return modularKitchen(L, most + 0.4);
}

/** Single cabinets: the sink under the window, wall cabinets only where there is wall. */
function modularKitchen(L: Layout, most: number): { placed: Placed; w: number } | null {
  const get = (id: string) => getFurniture(id)!;
  const colors = { fronts: L.style.units.fronts, top: L.style.units.top };
  const runs = freeRuns(L, false, 2.15);
  const plans = new Map<Pose, { g: Group; w: number }>();
  for (const run of runs) {
    for (const end of [0, 1]) {
      // in the group's frame: x from −w/2 to w/2 along the wall, the fridge at one end
      const w = Math.min(most, run.t1 - run.t0 - 0.02);
      const t = end ? run.t1 - w / 2 - 0.006 : run.t0 + w / 2 + 0.006;
      const pose = runPose(run, t);
      const along = Math.cos(pose.rot) * run.seg.dir.x + Math.sin(pose.rot) * run.seg.dir.y > 0;
      const windows = run.seg.gaps.filter((g) => g.kind === 'window').map((g) => {
        const a = (g.t0 - t) * (along ? 1 : -1);
        const b = (g.t1 - t) * (along ? 1 : -1);
        return { a: Math.min(a, b), b: Math.max(a, b), sill: g.sill };
      });
      const clear = (a: number, b: number) => !windows.some((g) => Math.min(b, g.b) - Math.max(a, g.a) > 0.03);
      const fw = 0.74;
      const ends = [-w / 2, w / 2 - fw].filter((x) => clear(x, x + fw));
      if (!ends.length) continue;
      const fx = ends[Math.floor(L.rnd() * ends.length)];
      const pieces: Piece[] = [{ def: get('fridge'), x: fx + fw / 2, z: back(get('fridge')) }];
      // the units beside it, from the fridge outwards
      const from = fx < 0 ? fx + fw : -w / 2;
      const to = fx < 0 ? w / 2 : fx;
      let free = to - from;
      const units: Array<{ id: string; w: number }> = [{ id: 'kitchen-sink', w: 0.8 }, { id: 'kitchen-stove', w: 0.6 }];
      free -= 1.4;
      if (free < 0) continue;
      for (const id of ['kitchen-drawers', 'dishwasher', 'kitchen-base', 'kitchen-drawers', 'kitchen-base']) {
        if (free >= 0.6) {
          units.push({ id, w: 0.6 });
          free -= 0.6;
        }
      }
      // order: worktop between sink and stove, the stove away from the window
      const sinkX = windows.length ? (Math.max(from, windows[0].a) + Math.min(to, windows[0].b)) / 2 : from + 1;
      const rest = units.filter((u) => u.id !== 'kitchen-sink' && u.id !== 'kitchen-stove');
      const total = units.reduce((s, u) => s + u.w, 0);
      const stretch = Math.min(1.12, (to - from) / total);
      let best: Array<{ id: string; w: number }> = [];
      let bestV = -Infinity;
      for (let i = 0; i <= rest.length; i++) {
        for (let j = 0; j <= rest.length + 1; j++) {
          const order = rest.slice();
          order.splice(i, 0, { id: 'kitchen-sink', w: 0.8 });
          order.splice(j, 0, { id: 'kitchen-stove', w: 0.6 });
          let x = from;
          let sink = 0;
          let stove = 0;
          for (const u of order) {
            if (u.id === 'kitchen-sink') sink = x + (u.w * stretch) / 2;
            if (u.id === 'kitchen-stove') stove = x + (u.w * stretch) / 2;
            x += u.w * stretch;
          }
          const v = -Math.abs(sink - sinkX) + (clear(stove - 0.3, stove + 0.3) ? 1.2 : 0) + Math.min(1.2, Math.abs(sink - stove)) * 0.8 - (Math.abs(stove - (fx + fw / 2)) < 0.8 ? 0.4 : 0);
          if (v > bestV) {
            bestV = v;
            best = order;
          }
        }
      }
      let x = from;
      for (const u of best) {
        const uw = u.w * stretch;
        const def = get(u.id);
        const c = x + uw / 2;
        const size = stretch > 1.005 ? { ...def.size, w: Math.round(uw * 1000) / 1000 } : undefined;
        const tint = def.colors?.some((s) => s.key === 'fronts') ? { colors } : {};
        pieces.push({ def, x: c, z: back(def), ...(size ? { size } : {}), ...tint });
        if (clear(x, x + uw)) {
          if (u.id === 'kitchen-stove') pieces.push({ def: get('range-hood'), x: c, z: back(get('range-hood')), optional: true });
          else {
            const cab = get('kitchen-wall-cabinet');
            pieces.push({ def: cab, x: c, z: back(cab), size: { ...cab.size, w: Math.round(uw * 1000) / 1000 }, colors: { fronts: colors.fronts }, optional: true });
          }
        }
        x += uw;
      }
      plans.set(pose, { g: { pieces, zones: [[0, W + 0.7 + 0.4, w - 0.1, 0.8]], targets: [[0, 1.15]] }, w });
    }
  }
  const done = L.place(
    plans.keys(),
    (pose) => plans.get(pose)!.g,
    (pose) => plans.get(pose)!.w * 0.45 + (pose.seg!.gaps.some((g) => g.kind === 'window') ? 0.4 : 0) + Math.min(1, L.doorDistance(L.at(pose, 0, 0.5)) / 2.5) * 0.4,
    6,
  );
  return done ? { placed: done, w: plans.get(done.pose)!.w } : null;
}

/** An island with stools in front of the kitchen, when there is room to walk round it. */
export function island(L: Layout, kitchen: { placed: Placed; w: number }): Placed | null {
  const def = getFurniture('kitchen-island')!;
  const stool = L.pick('stool');
  const colors = { fronts: L.style.units.fronts, top: L.style.units.top };
  for (const w of [1.8, 1.5]) {
    const n = w > 1.6 ? 3 : 2;
    const pieces: Piece[] = [{ def, colors, x: 0, z: 0, ...(w === 1.8 ? {} : { size: { ...def.size, w } }) }];
    for (let i = 0; i < n; i++) pieces.push({ ...stool, x: ((i - (n - 1) / 2) * w) / n, z: def.size.d / 2 + stool.def.size.d / 2 + 0.04, rot: Math.PI });
    const poses: Pose[] = [];
    for (const z of [0.7 + 1.0 + def.size.d / 2, 0.7 + 1.2 + def.size.d / 2]) for (const x of [0, -0.4, 0.4]) poses.push({ p: L.at(kitchen.placed.pose, x, z), rot: kitchen.placed.pose.rot });
    const done = L.place(poses, () => ({ pieces, zones: [[0, 0.3, w + 1.4, def.size.d + 2.2]] }), () => 0, 1.2);
    if (done) return done;
  }
  return null;
}

// ---- desks ---------------------------------------------------------------------------------------

/** A desk against the wall (gladly under a window) and its chair. */
export function deskGroup(L: Layout, desk: Role, chairRole: Role, o: { weight?: number; near?: Vec2; far?: Vec2 } = {}): Placed | null {
  const chair = L.pick(chairRole);
  for (const d of L.picks(desk).slice(0, 2)) {
    const { w } = d.def.size;
    const dd = d.def.size.d;
    const cz = W + dd + chair.def.size.d / 2 - 0.14;
    const g: Group = {
      pieces: [
        { ...d, x: 0, z: back(d.def) },
        { ...chair, x: 0, z: cz + 0.16, rot: Math.PI },
      ],
      zones: [[0, W + dd + 0.45, Math.max(0.8, w * 0.7), 0.9]],
      targets: [[0, W + dd + 1.15]],
    };
    // (the chair stands inside the clearance of its own desk)
    g.zones = [[0, cz + chair.def.size.d / 2 + 0.3, 0.7, 0.3]];
    const done = L.place(
      L.wallPoses(w / 2, w / 2),
      () => g,
      (pose) => {
        const c = L.at(pose, 0, dd / 2);
        let v = Math.max(0, 1 - L.windowDistance(c) / 2) * 0.9 + Math.max(0, 1 - L.cornerGap(pose, w / 2, w / 2) / 1.5) * 0.4;
        if (o.far) v += Math.min(1, Math.hypot(c.x - o.far.x, c.y - o.far.y) / 3) * 0.6;
        return v;
      },
      o.weight ?? 2,
    );
    if (done) return done;
  }
  return null;
}

// ---- finishing touches ---------------------------------------------------------------------------

/** Pictures: above the sofa / bed / sideboard first, then on the longest bare wall. */
export function art(L: Layout, count: number, roles: { wide: Role; small: Role } = { wide: 'artWide', small: 'art' }): void {
  const hung: Array<{ seg: Seg; t0: number; t1: number }> = [];
  const wallItems = L.items.filter((f) => getFurniture(f.catalogId)?.mount === 'wall');
  const busy = (seg: Seg, t: number, w: number, bottom: number, top: number): boolean => {
    if (t - w / 2 < 0.05 || t + w / 2 > seg.len - 0.05) return true;
    if (seg.gaps.some((g) => Math.min(t + w / 2, g.t1 + 0.1) > Math.max(t - w / 2, g.t0 - 0.1) && bottom < g.top && top > g.sill)) return true;
    if (hung.some((h) => h.seg === seg && Math.min(t + w / 2, h.t1) > Math.max(t - w / 2, h.t0) - 0.3)) return true;
    const near = (x: number, y: number, hw: number, d: number) => {
      const q = sub({ x, y }, seg.a);
      return Math.abs(dot(q, seg.m) - d / 2) < 0.2 && Math.abs(dot(q, seg.dir) - t) < hw + w / 2;
    };
    // other things on the wall, and furniture tall enough to hide it
    if (wallItems.some((f) => near(f.x, f.y, (f.size ?? getFurniture(f.catalogId)!.size).w / 2, (f.size ?? getFurniture(f.catalogId)!.size).d))) return true;
    return L.items.some((f) => {
      const def = getFurniture(f.catalogId)!;
      const s = f.size ?? def.size;
      if (def.mount || def.walkable || f.elevation + s.h < bottom + 0.05) return false;
      const q = sub(f, seg.a);
      const c = Math.abs(Math.cos(f.rotation) * seg.dir.x + Math.sin(f.rotation) * seg.dir.y);
      const hw = (s.w * c + s.d * Math.sqrt(1 - c * c)) / 2;
      const hd = (s.d * c + s.w * Math.sqrt(1 - c * c)) / 2;
      const dist = dot(q, seg.m) - hd;
      return dist < 0.5 && dist > -0.3 && Math.abs(dot(q, seg.dir) - t) < hw + w / 2 - 0.05;
    });
  };
  const hang = (p: P, seg: Seg, t: number, above: number): boolean => {
    const s = p.def.size;
    const el = Math.max(p.def.elevation ?? 1.3, above + 0.18);
    if (el + s.h > L.sp.height - 0.12 || busy(seg, t, s.w, el, el + s.h)) return false;
    const at = { x: seg.a.x + seg.dir.x * t + seg.m.x * (s.d / 2 + W), y: seg.a.y + seg.dir.y * t + seg.m.y * (s.d / 2 + W) };
    L.add(p.def, at, Math.atan2(-seg.m.x, seg.m.y), { elevation: Math.round(el * 100) / 100, ...(p.colors ? { colors: p.colors } : {}) });
    hung.push({ seg, t0: t - s.w / 2, t1: t + s.w / 2 });
    return true;
  };
  let left = count;
  // above the main pieces
  for (const f of L.items.slice()) {
    if (left <= 0) return;
    const def = getFurniture(f.catalogId)!;
    const s = f.size ?? def.size;
    if (def.mount || def.walkable || s.w < 1.1 || s.h > 1.25 || f.elevation > 0.05 || !/sofa|bed|sideboard|console|dresser|chest|desk/.test(def.id) || /^tv|media/.test(def.id)) continue;
    for (const seg of L.sp.segs) {
      const q = sub(f, seg.a);
      // its back is at this wall
      if (Math.abs(dot(q, seg.m) - s.d / 2) > 0.12 || dot(front(f.rotation), seg.m) < 0.98) continue;
      const t = dot(q, seg.dir);
      const pick = L.picks(s.w >= 1.7 ? roles.wide : roles.small).find((p) => p.def.size.w <= s.w + 0.1);
      if (pick && hang(pick, seg, t, s.h)) left--;
      break;
    }
  }
  // bare walls
  const walls = L.sp.segs.slice().sort((a, b) => b.len - a.len);
  for (const seg of walls) {
    if (left <= 0) return;
    if (seg.len < 1.2) continue;
    const pick = L.picks(roles.small)[0];
    const ts = [0.5, 0.35, 0.65, 0.2, 0.8].map((k) => seg.len * k);
    for (const t of ts) {
      if (hang(pick, seg, t, 1.1)) {
        left--;
        break;
      }
    }
  }
}

/** Curtains to the floor where nothing stands in front of the window, a blind where something does. */
export function curtains(L: Layout): void {
  const pick = L.pick('curtain');
  const blind = getFurniture('curtain-roman-blind')!;
  for (const seg of L.sp.segs) {
    for (const g of seg.gaps) {
      if (g.kind !== 'window' || g.t1 - g.t0 < 0.8) continue;
      const w = Math.min(g.t1 - g.t0 + 0.6, 2 * Math.min((g.t0 + g.t1) / 2, seg.len - (g.t0 + g.t1) / 2) - 0.04);
      const t = (g.t0 + g.t1) / 2;
      const rot = Math.atan2(-seg.m.x, seg.m.y);
      const at = (d: number): Vec2 => ({ x: seg.a.x + seg.dir.x * t + seg.m.x * (d / 2 + W), y: seg.a.y + seg.dir.y * t + seg.m.y * (d / 2 + W) });
      const dcur = pick.def.size.d;
      const c = at(dcur);
      const crowded = L.sp.keep.some((k) => overlap(rect(c.x, c.y, w, dcur, rot), k, 0.02)) || seg.gaps.some((o) => o !== g && Math.min(t + w / 2, o.t1) > Math.max(t - w / 2, o.t0) + 0.02);
      if (!crowded && w >= pick.def.size.w * 0.5 && L.wallFree(seg, t - w / 2, t + w / 2, dcur + 0.03)) {
        L.add(pick.def, c, rot, { size: { w, h: Math.min(pick.def.size.h, L.sp.height - 0.1) }, ...(pick.colors ? { colors: pick.colors } : {}) });
        // (what comes later keeps clear of it)
        L.solids.push(rect(c.x, c.y, w, dcur, rot));
      } else {
        const bw = Math.min(2.6, g.t1 - g.t0 + 0.12);
        // (pulled up: the day comes in under it)
        const h = clampSize(blind, { h: Math.min(0.75, (g.top - g.sill) * 0.42) }).h;
        const el = Math.min(L.sp.height - h - 0.02, g.top + 0.12 - h);
        L.add(blind, at(blind.size.d), rot, { size: { w: bw, h }, elevation: Math.max(0, Math.round(el * 100) / 100) });
      }
    }
  }
}

/** Ceiling lamps: one in the middle, two or three in a long room; not above a table's own lamp. */
export function ceilingLight(L: Layout, area: number, role: Role = 'ceiling'): void {
  const p = L.pick(role);
  const hanging = L.items.filter((f) => getFurniture(f.catalogId)?.mount === 'ceiling');
  const n = area > 34 ? 3 : area > 21 ? 2 : 1;
  const ax = { x: Math.cos(L.sp.axis), y: Math.sin(L.sp.axis) };
  const c = L.sp.center;
  const len = L.reach(c, ax) + L.reach(c, { x: -ax.x, y: -ax.y });
  const mid = (L.reach(c, ax) - L.reach(c, { x: -ax.x, y: -ax.y })) / 2;
  for (let i = 0; i < n; i++) {
    const k = mid + len * ((i + 0.5) / n - 0.5);
    const at = { x: c.x + ax.x * k, y: c.y + ax.y * k };
    const s = p.def.size;
    if (hanging.some((f) => Math.hypot(f.x - at.x, f.y - at.y) < 1.4)) continue;
    if (!insideRoom(L.sp, rect(at.x, at.y, s.w, s.d, L.sp.axis))) continue;
    L.add(p.def, at, L.sp.axis, p.colors ? { colors: p.colors } : {});
  }
}

// ---- whole rooms ---------------------------------------------------------------------------------

/** What is already there (in "complete the room" mode nothing is doubled). */
export type Has = (use: string) => boolean;

/** Furnish for one purpose; returns the Hebrew names of what found no place. */
export function furnishKind(L: Layout, kind: RoomKind, area: number, has: Has, open: { kitchen?: Vec2; also: RoomKind[] }): string[] {
  const missing: string[] = [];
  const must = (ok: unknown, name: string): void => {
    if (!ok) missing.push(name);
  };
  switch (kind) {
    case 'living': {
      const share = open.also.length ? area * 0.5 : area;
      const sofa = has('sofa');
      const tv = has('tv');
      if (!sofa && !tv) {
        if (!tvGroup(L, share, { far: open.kitchen })) {
          // no room for both, one opposite the other: a sofa at least, and a screen wherever it can be seen from there
          const alone = wallPiece(L, 'sofa', { zone: 0.7, weight: 3, door: 0.5 }) ?? wallPiece(L, 'sofaSmall', { zone: 0.6, weight: 2, door: 0.5 });
          must(alone, 'ספה');
          const it = alone?.items[0];
          must(it && tvForSofa(L, it), 'טלוויזיה');
        }
      }
      else if (!sofa) must(wallPiece(L, 'sofa', { zone: 0.7, weight: 3, door: 0.6 }) ?? wallPiece(L, 'sofaSmall', { zone: 0.6, weight: 2 }), 'ספה');
      if (!has('books') && share > 11) wallPiece(L, 'shelf', { corner: 0.6, door: 0.3, weight: 1, far: open.kitchen });
      if (share > 18 && L.rnd() < 0.75) wallPiece(L, 'extra', { corner: 0.4, weight: 0.8, zone: 0.6, far: open.kitchen });
      if (!has('plant')) {
        cornerPiece(L, 'plantBig', 0.5, { window: 0.8 });
        if (share > 16) cornerPiece(L, 'plantMid', 0.3);
      }
      break;
    }
    case 'dining': {
      if (!has('dining-table')) must(diningGroup(L, open.also.length ? area * 0.6 : area, { near: open.kitchen, lamp: true }), 'שולחן אוכל');
      if (area > 11 && !open.also.length) wallPiece(L, 'sideboard', { weight: 0.8, door: 0.3 });
      if (!open.also.length && !has('plant')) cornerPiece(L, 'plantBig');
      break;
    }
    case 'bedroom': {
      if (!has('bed')) {
        const roles: Role[] = area > 13.5 ? ['bedBig', 'bed', 'bedSingle'] : area > 8 ? ['bed', 'bedSingle'] : ['bedSingle'];
        must(bedGroup(L, roles, { rug: !has('rug'), weight: 5 }), 'מיטה');
      }
      if (!has('wardrobe')) must(wallPiece(L, area > 12 ? [...L.picks('wardrobeBig'), ...L.picks('wardrobe')] : L.picks('wardrobe'), { zone: 0.65, corner: 0.9, weight: 2.5, door: 0.2, tries: 4 }), 'ארון בגדים');
      if (area > 12.5) wallPiece(L, L.rnd() < 0.5 ? 'dresser' : 'vanity', { weight: 0.9, zone: 0.6 });
      if (area > 17) wallPiece(L, 'armchair', { weight: 0.6, corner: 0.8, window: 0.8, zone: 0.4 });
      if (!has('plant')) cornerPiece(L, 'plantMid', 0.35, { window: 0.7 });
      if (area > 14) cornerPiece(L, 'mirror', 0.3);
      break;
    }
    case 'kids': {
      const two = area > 12.5 && L.rnd() < 0.3;
      if (!has('bed')) {
        const bunk = two ? getFurniture('bunk-bed') : null;
        const ok = bunk ? bedGroup2(L, bunk) : null;
        must(ok ?? bedGroup(L, ['kidBed', 'bedSingle'], { stands: 0, weight: 5, corner: true }), 'מיטה');
      }
      if (!has('desk')) must(deskGroup(L, 'kidDesk', 'kidChair', { weight: 2 }), 'שולחן כתיבה');
      if (!has('wardrobe')) wallPiece(L, 'wardrobe', { zone: 0.6, corner: 0.8, weight: 1.6 });
      if (!has('rug')) rugInFree(L, 'kidRug');
      if (!has('toys')) {
        wallPiece(L, [{ def: getFurniture('toy-chest')! }], { zone: 0.4, weight: 1 });
        const toys = L.picks('kidToys');
        for (const t of toys.slice(0, area > 14 ? 3 : 2)) wallPiece(L, [t], { zone: 0.35, corner: 0.7, weight: 0.7 });
      }
      break;
    }
    case 'kitchen': {
      if (has('stove') || has('sink')) break;
      const k = kitchenRun(L, area, open.also.length > 0);
      must(k, 'מטבח');
      if (k) {
        open.kitchen = L.at(k.placed.pose, 0, 0.4);
        if (area > 19 && L.rnd() < 0.8) island(L, k);
        if (!open.also.length && area > 9.5 && !has('dining-table')) diningGroup(L, Math.min(14, area * 0.7), { near: open.kitchen, weight: 2 });
      }
      break;
    }
    case 'bathroom': {
      if (!has('wash')) must(wallPiece(L, area > 5.2 ? [...L.picks('bath').slice(0, 2), ...L.picks('shower')] : L.picks('shower'), { zone: 0.5, corner: 1.4, weight: 3, door: 0.4, tries: 4 }), 'מקלחת');
      if (!has('toilet')) must(wallPiece(L, [{ def: getFurniture('toilet')! }], { zone: 0.5, weight: 3, door: 0.3, corner: 0.3 }), 'אסלה');
      if (!has('basin')) must(wallPiece(L, [...(area > 7 ? [{ def: getFurniture('bath-double-vanity')! }] : []), ...L.picks('basin')], { zone: 0.55, weight: 2.5 }), 'כיור');
      if (!has('washing-machine') && area > 4.6) wallPiece(L, [{ def: getFurniture('washing-machine')! }], { zone: 0.5, corner: 0.8, weight: 1 });
      if (area > 9 && !has('wash')) wallPiece(L, 'shower', { zone: 0.5, corner: 1.2, weight: 1 });
      matAt(L, /^(shower|bath)/, 'rug-bath-mat');
      if (area > 5) cornerPiece(L, 'plantMid', 0.2);
      break;
    }
    case 'office': {
      if (!has('desk')) must(deskGroup(L, 'desk', 'deskChair', { weight: 4 }), 'שולחן עבודה');
      if (!has('books')) must(wallPiece(L, 'officeShelf', { zone: 0.5, weight: 1.5, corner: 0.5 }), 'ספרייה');
      wallPiece(L, [{ def: getFurniture('filing-cabinet')! }], { zone: 0.4, weight: 0.6, corner: 0.8 });
      if (area > 11) wallPiece(L, 'armchair', { weight: 0.8, corner: 0.7, window: 0.6, zone: 0.4 });
      if (!has('rug')) rugInFree(L, 'rug');
      if (!has('plant')) cornerPiece(L, 'plantBig', 0.5, { window: 0.6 });
      break;
    }
    case 'hall': {
      const door = L.sp.doors.find((d) => d.outside)?.p ?? L.sp.doors[0]?.p;
      wallPiece(L, 'hallCabinet', { zone: 0.75, weight: 1.5, near: door });
      wallPiece(L, 'hallBench', { zone: 0.75, weight: 1, near: door });
      rugInFree(L, 'runner');
      if (area > 7) cornerPiece(L, 'plantMid', 0.4);
      break;
    }
    case 'play': {
      let n = 0;
      for (const t of L.picks('playthings')) if (n < Math.max(1, Math.floor(area / 7)) && L.place(L.freePoses(0.3), () => ({ pieces: [{ ...t, x: 0, z: 0 }], zones: [[0, 0, t.def.size.w + 1.1, t.def.size.d + 1.1]] }), (pose) => Math.min(1, L.doorDistance(pose.p) / 2) * 0.5 - L.windowDistance(pose.p) * 0.02, 2)) n++;
      must(n, 'משחקים');
      if (!has('sofa')) wallPiece(L, 'sofaSmall', { zone: 0.6, weight: 1.2 });
      wallPiece(L, [{ def: getFurniture('bean-bag')! }], { zone: 0.2, corner: 0.8, weight: 0.5 });
      if (!has('books')) wallPiece(L, 'shelf', { zone: 0.5, corner: 0.6, weight: 0.8 });
      if (!has('rug')) rugInFree(L, 'rugRound');
      break;
    }
    case 'gym': {
      let n = 0;
      for (const t of L.picks('gymMachine')) if (n < Math.max(1, Math.floor(area / 6)) && machine(L, t)) n++;
      must(n, 'מכשירי כושר');
      for (const t of L.picks('gymSmall').slice(0, area > 12 ? 3 : 1)) wallPiece(L, [t], { zone: 0.6, corner: 0.5, weight: 0.7 });
      const mat = getFurniture('fit-yoga-mat-purple')!;
      L.place(L.freePoses(0.25), () => ({ pieces: [{ def: mat, x: 0, z: 0 }], zones: [[0, 0, mat.size.w + 0.5, mat.size.d + 0.3]] }), () => 0, 0.6);
      wallMirror(L);
      break;
    }
    case 'laundry': {
      const washer = getFurniture('washing-machine')!;
      const dryer = getFurniture('appl-dryer')!;
      const pair: Group = { pieces: [{ def: washer, x: -0.31, z: back(washer) }, { def: dryer, x: 0.31, z: back(dryer) }], zones: [[0, W + 0.6 + 0.35, 1.1, 0.7]], targets: [[0, 1.05]] };
      const both = L.place(L.wallPoses(0.62, 0.62), () => pair, (pose) => Math.max(0, 1 - L.cornerGap(pose, 0.62, 0.62)), 3);
      must(both ?? wallPiece(L, [{ def: getFurniture('appl-washer-dryer-stack')! }], { zone: 0.6, weight: 2.5, corner: 1 }), 'מכונת כביסה');
      wallPiece(L, [{ def: getFurniture('acc-laundry-hamper')! }], { zone: 0.2, corner: 0.7, weight: 0.6 });
      wallPiece(L, [{ def: getFurniture('kitchen-tall')!, colors: { fronts: L.style.units.fronts } }], { zone: 0.5, corner: 1, weight: 1 });
      break;
    }
    case 'storage': {
      let n = 0;
      for (let i = 0; i < 3 + Math.floor(area / 5); i++) if (wallPiece(L, [{ def: getFurniture(i % 2 ? 'office-shelf' : 'shelf-open-metal')! }], { zone: 0.55, corner: 0.6, weight: 1 })) n++;
      must(n, 'מדפים');
      wallPiece(L, [{ def: getFurniture('acc-storage-boxes')! }], { zone: 0.1, corner: 0.6, weight: 0.4 });
      wallPiece(L, [{ def: getFurniture('acc-toolbox')! }], { zone: 0.1, corner: 0.3, weight: 0.3 });
      break;
    }
  }
  return missing;
}

/** A bunk bed along the wall or head-on, whatever leaves more floor. */
function bedGroup2(L: Layout, bunk: FurnitureDef): Placed | null {
  const { w, d } = bunk.size;
  const g: Group = { pieces: [{ def: bunk, x: 0, z: back(bunk) }], zones: [[0, W + d + 0.3, w * 0.8, 0.5]], targets: [[w / 2 + 0.3, d * 0.7]] };
  return L.place(L.wallPoses(w / 2, w / 2), () => g, (pose) => Math.max(0, 1 - L.cornerGap(pose, w / 2, w / 2) / 0.6) * 1.5 + Math.min(1, L.doorDistance(L.at(pose, 0, d / 2)) / 3), 5.5);
}

/** A gym machine: its back or its side near a wall, facing the room. */
function machine(L: Layout, p: P): Placed | null {
  const { w, d } = p.def.size;
  return L.place(
    L.wallPoses(w / 2 + 0.2, w / 2 + 0.2, 0.2),
    () => ({ pieces: [{ ...p, x: 0, z: 0.25 + d / 2 }], zones: [[0, 0.25 + d + 0.35, w, 0.6]], targets: [[0, 0.25 + d + 0.35]] }),
    (pose) => Math.max(0, 1 - L.windowDistance(L.at(pose, 0, d / 2)) / 3) + Math.min(1, L.doorDistance(L.at(pose, 0, d / 2)) / 3) * 0.5,
    2,
  );
}

/** A rug on the largest free patch of floor. */
export function rugInFree(L: Layout, role: Role): void {
  const p = L.pick(role);
  const s = p.def.size;
  for (const k of [1, 0.8, 0.65]) {
    const size = k === 1 ? undefined : { ...s, w: s.w * k, d: s.d * k };
    const w = s.w * k;
    const d = s.d * k;
    const done = L.place(
      L.freePoses(0.25),
      () => ({ pieces: [{ ...p, x: 0, z: 0, ...(size ? { size } : {}) }] }),
      (pose) => {
        // room to spare on every side is what makes it look placed on purpose
        const r = rect(pose.p.x, pose.p.y, w + 0.5, d + 0.5, pose.rot);
        const roomy = insideRoom(L.sp, r) && !L.solids.some((o) => overlap(r, o));
        return (roomy ? 1 : 0) - Math.hypot(pose.p.x - L.sp.center.x, pose.p.y - L.sp.center.y) * 0.25;
      },
      0.5,
    );
    if (done) return;
  }
}

/** A mat in front of the first piece whose id matches. */
function matAt(L: Layout, id: RegExp, mat: string): void {
  const f = L.items.find((x) => id.test(x.catalogId));
  const def = getFurniture(mat);
  if (!f || !def) return;
  const s = getFurniture(f.catalogId)!.size;
  const n = front(f.rotation);
  const pose: Pose = { p: { x: f.x + n.x * (s.d / 2 + 0.05 + def.size.d / 2), y: f.y + n.y * (s.d / 2 + 0.05 + def.size.d / 2) }, rot: f.rotation };
  L.place([pose], () => ({ pieces: [{ def, x: 0, z: 0 }] }), () => 0, 0.2);
}

function wallMirror(L: Layout): void {
  const def = getFurniture('wall-mirror')!;
  L.place(L.wallPoses(0.3, 0.3, 0.3), () => ({ pieces: [{ def, x: 0, z: back(def) }] }), () => 0, 0.3);
}
