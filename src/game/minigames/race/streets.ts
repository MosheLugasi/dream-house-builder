import type { EdgeEnd, EdgeGeom, JunctionGeom, RoadGeometry } from '../../../model/roads/geometry';
import type { Vec2 } from '../../../model/types';
import type { TrackLine } from './circuit';

/**
 * A race circuit on the streets the player has drawn (curves, junctions, roundabouts), alone or together with
 * the grid streets: a closed way along the road graph near a place, as an evenly sampled line. Pure.
 */

export interface StreetLoopOptions {
  /** wanted length and its bounds, m */
  target: number;
  min: number;
  max: number;
  /** places the loop should pass if it can (the player's own arches) */
  prefer?: ReadonlyArray<Vec2>;
  budget?: number;
}

/** a street a race can use: at ground level, wide enough, no motorway */
function usable(e: EdgeGeom): boolean {
  if (e.elevated || e.kind === 'highway' || e.kind === 'ramp' || e.a === e.b || e.body.length < 2) return false;
  // no kink that nothing can be driven round
  for (let i = 1; i < e.body.length - 1; i++) {
    const p = e.body[i - 1];
    const q = e.body[i + 1];
    const d = q.s - p.s;
    if (d > 0.5 && Math.acos(Math.max(-1, Math.min(1, p.tx * q.tx + p.ty * q.ty))) / d > 1 / MIN_RADIUS) return false;
  }
  return true;
}
const MIN_RADIUS = 7;

/** the middle of what is driven: of the whole street, or of the carriageway on the right where there is a median */
const offsetOf = (e: EdgeGeom): number => (e.spec.median ? (e.spec.median.half + e.spec.right) / 2 : (e.spec.right - e.spec.left) / 2);
const roomOf = (e: EdgeGeom): number => (e.spec.median ? (e.spec.right - e.spec.median.half) / 2 : (e.spec.right + e.spec.left) / 2);

interface Leg {
  e: EdgeGeom;
  /** driven a → b */
  on: boolean;
}

/** The points of one street in driving order, on the line that is driven. */
function along({ e, on }: Leg): Array<Vec2 & { tx: number; ty: number }> {
  const side = e.spec.median ? offsetOf(e) : on ? offsetOf(e) : -offsetOf(e);
  const body = on ? e.body : [...e.body].reverse();
  const k = on ? 1 : -1;
  // (right of travel in plan coordinates: (tx, ty) → (−ty, tx))
  return body.map((p) => ({ x: p.x - p.ty * k * side, y: p.y + p.tx * k * side, tx: p.tx * k, ty: p.ty * k }));
}

/** The way through a junction, from where one street ends to where the next begins. */
function across(j: JunctionGeom, a: Vec2 & { tx: number; ty: number }, b: Vec2 & { tx: number; ty: number }, out: Vec2[]): void {
  const bend = (p: Vec2 & { tx: number; ty: number }, q: Vec2 & { tx: number; ty: number }) => {
    const h = Math.hypot(q.x - p.x, q.y - p.y) * 0.4;
    const n = Math.max(2, Math.ceil(h * 4));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const u = 1 - t;
      const [c0, c1, c2, c3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      out.push({ x: c0 * p.x + c1 * (p.x + p.tx * h) + c2 * (q.x - q.tx * h) + c3 * q.x, y: c0 * p.y + c1 * (p.y + p.ty * h) + c2 * (q.y - q.ty * h) + c3 * q.y });
    }
  };
  if (!j.ring) return bend(a, b);
  // round the island the way the traffic goes (falling angles)
  const r = j.ring.lane;
  const from = Math.atan2(a.y - j.y, a.x - j.x) - 0.45;
  let to = Math.atan2(b.y - j.y, b.x - j.x) + 0.45;
  while (to > from) to -= Math.PI * 2;
  while (to < from - Math.PI * 2) to += Math.PI * 2;
  const at = (t: number) => ({ x: j.x + Math.cos(t) * r, y: j.y + Math.sin(t) * r, tx: Math.sin(t), ty: -Math.cos(t) });
  const p = at(from);
  const q = at(to);
  bend(a, p);
  for (let t = from; t > to; t -= 0.8 / r) out.push(at(t));
  bend(q, b);
}

const turnOf = (a: EdgeEnd, b: EdgeEnd): number => Math.abs(Math.PI - Math.abs(Math.atan2(a.dx * b.dy - a.dy * b.dx, a.dx * b.dx + a.dy * b.dy)));

/** where on a street the start line can be: the place nearest to `at` on a straight piece away from the junctions */
function startOn(e: EdgeGeom, at: Vec2): { s: number; d: number } | null {
  const b = e.body;
  const [s0, s1] = [b[0].s, b[b.length - 1].s];
  let best: { s: number; d: number } | null = null;
  for (const p of b) {
    // (the grid behind the line and the first metres after it)
    if (p.s < s0 + 18 && p.s > s1 - 18) continue;
    if (p.s < s0 + 6 || p.s > s1 - 6) continue;
    const near = b.filter((q) => Math.abs(q.s - p.s) < 12);
    if (near.some((q) => q.tx * p.tx + q.ty * p.ty < 0.985)) continue;
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (!best || d < best.d) best = { s: p.s, d };
  }
  return best;
}

/** How far the nearest street a race could start on is (Infinity: none). */
export function nearestStart(g: RoadGeometry, at: Vec2): number {
  let d = Infinity;
  for (const e of g.edges) if (usable(e)) d = Math.min(d, startOn(e, at)?.d ?? Infinity);
  return d;
}

/** The round trip near `at` that suits best, or null when no streets there make one. */
export function streetLoop(g: RoadGeometry, at: Vec2, opts: StreetLoopOptions): TrackLine | null {
  const ends = new Map<string, EdgeEnd[]>();
  for (const j of g.junctions) ends.set(j.id, j.ends.filter((x) => usable(x.edge)));
  const starts = g.edges
    .filter(usable)
    .map((e) => ({ e, at: startOn(e, at) }))
    .filter((x) => x.at)
    .sort((a, b) => a.at!.d - b.at!.d || (a.e.id < b.e.id ? -1 : 1));
  const wished = new Map<EdgeGeom, number>();
  for (const p of opts.prefer ?? [])
    for (const { e } of starts) if (e.body.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 5)) wished.set(e, (wished.get(e) ?? 0) + 1);

  for (const { e: first, at: line } of starts.slice(0, 24)) {
    let best: Leg[] | null = null;
    let score = Infinity;
    let budget = opts.budget ?? 40000;
    const used = new Set<string>([first.a]);
    const legs: Leg[] = [{ e: first, on: true }];
    const home = g.junctionById.get(first.a);
    if (!home) continue;
    const go = (node: string, len: number, turns: number, from: EdgeEnd | undefined): void => {
      for (const x of ends.get(node) ?? []) {
        if (budget-- <= 0) return;
        if (x.edge === legs[legs.length - 1].e || !from) continue;
        const turn = turnOf(from, x);
        // (doubling back in a junction is no racing line)
        if (turn > 2.3) continue;
        const bends = turns + (turn > 0.6 ? 1 : 0);
        if (x.edge === first) {
          if (x.end !== 'a' || len < opts.min || legs.length < 2) continue;
          let s = (Math.abs(len - opts.target) / opts.target) * 4 + (bends < 6 ? (6 - bends) * 0.12 : bends > 14 ? (bends - 14) * 0.08 : 0);
          for (const l of legs) s -= (wished.get(l.e) ?? 0) * 0.6;
          if (s < score) {
            score = s;
            best = [...legs];
          }
          continue;
        }
        const other = x.end === 'a' ? x.edge.b : x.edge.a;
        const to = g.junctionById.get(other);
        if (!to || len + x.edge.len + Math.hypot(to.x - home.x, to.y - home.y) * 0.9 > opts.max || (used.has(other) && other !== first.a) || used.has(node)) continue;
        used.add(node);
        legs.push({ e: x.edge, on: x.end === 'a' });
        go(other, len + x.edge.len, bends, ends.get(other)?.find((y) => y.edge === x.edge && y.end !== x.end));
        legs.pop();
        used.delete(node);
      }
    };
    go(first.b, first.len, 0, ends.get(first.b)?.find((x) => x.edge === first && x.end === 'b'));
    if (best) return lineOf(g, best, line!.s);
  }
  return null;
}

/** The legs as one closed line, sampled every metre, beginning at arc length `s0` of the first street. */
function lineOf(g: RoadGeometry, legs: Leg[], s0: number): TrackLine {
  const pts: Vec2[] = [];
  const marks: Array<{ n: number; plain: boolean; room: number }> = [];
  const lines = legs.map(along);
  legs.forEach((leg, i) => {
    marks.push({ n: pts.length, plain: true, room: roomOf(leg.e) });
    pts.push(...lines[i]);
    const next = (i + 1) % legs.length;
    marks.push({ n: pts.length, plain: false, room: Math.min(roomOf(leg.e), roomOf(legs[next].e)) });
    const j = g.junctionById.get(leg.on ? leg.e.b : leg.e.a)!;
    across(j, lines[i][lines[i].length - 1], lines[next][0], pts);
  });
  // from the start line round to it (the first street is driven a → b)
  const body = legs[0].e.body;
  const k0 = Math.max(0, body.findIndex((p) => p.s >= s0));
  const order = pts.map((_, i) => (i + k0) % pts.length);
  const markAt = (i: number) => {
    let m = marks[0];
    for (const x of marks) if (x.n <= i) m = x;
    return m;
  };
  const cum = [0];
  for (let i = 1; i <= order.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[order[i % order.length]].x - pts[order[i - 1]].x, pts[order[i % order.length]].y - pts[order[i - 1]].y));
  const len = cum[order.length];
  const n = Math.max(8, Math.round(len));
  const step = len / n;
  const out: TrackLine = { xs: [], ys: [], k: [], plain: [], room: [] };
  let w = 0;
  for (let i = 0; i < n; i++) {
    const t = i * step;
    while (w < order.length - 1 && cum[w + 1] <= t) w++;
    const a = pts[order[w]];
    const b = pts[order[(w + 1) % order.length]];
    const f = (t - cum[w]) / (cum[w + 1] - cum[w] || 1);
    const m = markAt(order[w]);
    out.xs.push(a.x + (b.x - a.x) * f);
    out.ys.push(a.y + (b.y - a.y) * f);
    out.plain!.push(m.plain);
    out.room!.push(m.room);
  }
  // rounded where a street and the way through the junction do not quite line up
  for (let pass = 0; pass < 3; pass++) {
    const [x, y] = [out.xs.slice(), out.ys.slice()];
    for (let i = 0; i < n; i++) {
      const [p, q] = [(i + n - 1) % n, (i + 1) % n];
      out.xs[i] = (x[p] + 2 * x[i] + x[q]) / 4;
      out.ys[i] = (y[p] + 2 * y[i] + y[q]) / 4;
    }
  }
  for (let i = 0; i < n; i++) {
    const [p, q] = [(i + n - 2) % n, (i + 2) % n];
    const a0 = Math.atan2(out.ys[i] - out.ys[p], out.xs[i] - out.xs[p]);
    const a1 = Math.atan2(out.ys[q] - out.ys[i], out.xs[q] - out.xs[i]);
    out.k.push(Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))) / (2 * step));
    // a gate or a place on the start grid wants a straight piece
    if (out.k[i] > 0.02) out.plain![i] = false;
    else if (out.k[i] < 0.004) out.k[i] = 0;
  }
  return out;
}
