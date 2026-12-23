import { laneAt, projectLane, type EdgeGeom, type Lane, type RoadGeometry } from '../../../model/roads/geometry';
import type { RoadQuery } from '../../../model/roads/query';
import { SIGNAL_CYCLE } from '../../../model/roads/signals';
import { kinkOf, type RoadLocator } from './locate';

/**
 * A driving route over whatever streets the player has built (pure, deterministic): a walk over the lane graph
 * the traffic drives on – the right lanes, legal turns, roundabouts the right way round – that has the wanted
 * length and as much variety as the neighbourhood offers. The same streets, size and seed always give the same
 * route, so several players (and other computers) can compete on it.
 */

export type RouteSize = 'short' | 'medium' | 'long';
export const ROUTE_METERS: Readonly<Record<RouteSize, number>> = { short: 520, medium: 1150, long: 2300 };
/** a route shorter than this is not worth driving */
export const MIN_ROUTE = 240;

export type StepIcon = 'left' | 'right' | 'straight' | 'ring' | 'exit' | 'merge' | 'finish';

/** One instruction on the way. */
export interface RouteStep {
  /** where the manoeuvre begins / ends, meters along the route */
  s: number;
  to: number;
  icon: StepIcon;
  text: string;
  /** roundabouts: which exit (1 = the first) */
  exit?: number;
}

/** Where on the way the driver should be signalling, m along the route: 1 = left, 2 = right (physics/turnSignal.ts). */
export interface SignalCue {
  from: number;
  to: number;
  side: 1 | 2;
}

export interface RoutePlan {
  size: RouteSize;
  seed: number;
  /** the lanes driven, in order: which (`geom.lanes`), from where on it, whether by moving over from the lane beside */
  legs: Array<{ lane: number; from: number; change: boolean }>;
  /** where the finish is on the last lane */
  end: number;
  /** the driving line: x, y, z per point, arc length at each, and which of `legs` it is on */
  pts: number[];
  cum: number[];
  of: number[];
  len: number;
  steps: RouteStep[];
  cues: SignalCue[];
  /** what a tidy driver needs, s */
  par: number;
  /** what is met on the way */
  count: { stops: number; signals: number; rings: number; turns: number };
  /** where the lights' clock starts (s), so that everyone meets the same lights */
  phase: number;
  /** same route ⇒ same id */
  id: string;
}

/** mulberry32 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), a | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash32(text: string, h = 2166136261): number {
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** A number that stands for the layout of the streets: two sites with the same one have the same routes. */
export function networkFingerprint(q: RoadQuery): number {
  const r = (v: number) => Math.round(v * 5);
  const parts = q.geom.edges.map((e) => {
    const m = e.line[e.line.length >> 1];
    const a = e.line[0];
    const b = e.line[e.line.length - 1];
    return `${e.kind}:${r(a.x)},${r(a.y)},${r(a.z)}>${r(m.x)},${r(m.y)},${r(m.z)}>${r(b.x)},${r(b.y)},${r(b.z)}`;
  });
  const nodes = q.geom.junctions.filter((j) => j.ends.length > 2).map((j) => `${j.kind}:${r(j.x)},${r(j.y)}:${j.signals ? 1 : 0}`);
  return hash32([...parts, ...nodes].sort().join('|'));
}

const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** heading (atan2(dx, dy), like the 3D holders) of a lane at its start / end */
function headingOf(l: Lane, end: boolean): number {
  const p = l.pts;
  const n = p.length / 3;
  const k = end ? n - 2 : 0;
  return Math.atan2(p[k * 3 + 3] - p[k * 3], p[k * 3 + 4] - p[k * 3 + 1]);
}

/** room a lane change needs, and how long it takes */
const CHANGE_ROOM = 48;
const CHANGE_LEN = 24;

interface Net {
  g: RoadGeometry;
  lanes: Lane[];
  /** lanes beside this one, going the same way on the same street */
  beside: Lane[][];
  /** has a kink no car can drive round (a street the player bent back on itself) */
  tight: boolean[];
}

const nets = new WeakMap<RoadGeometry, Net>();

function netOf(loc: RoadLocator): Net {
  const g = loc.q.geom;
  const known = nets.get(g);
  if (known) return known;
  const byEdge = new Map<string, Lane[]>();
  for (const l of g.lanes) {
    if (l.kind !== 'road' || !l.edge) continue;
    const list = byEdge.get(l.edge);
    if (list) list.push(l);
    else byEdge.set(l.edge, [l]);
  }
  const beside = g.lanes.map((l) =>
    l.kind !== 'road' || !l.edge
      ? []
      : byEdge.get(l.edge)!.filter((o) => {
          if (o === l) return false;
          const p = laneAt(o, o.len / 2);
          const near = projectLane(l, p.x, p.y);
          const a = laneAt(l, near.s);
          return a.hx * p.hx + a.hy * p.hy > 0.7;
        }),
  );
  const net: Net = { g, lanes: g.lanes, beside, tight: g.lanes.map((l) => !!kinkOf(l)) };
  nets.set(g, net);
  return net;
}

/** one leg of a walk: drive `lane` from `from`; `change`: move over to it from the lane before */
interface Leg {
  lane: Lane;
  from: number;
  change: boolean;
}

const isUTurn = (l: Lane) => l.kind === 'link' && Math.abs(wrap(headingOf(l, true) - headingOf(l, false))) > 2.5;

/** One random legal walk of about `target` meters; null when it ran into a dead end too early. */
function walkLanes(net: Net, start: Lane, s0: number, target: number, rnd: () => number, fast: boolean, kinks: boolean): { legs: Leg[]; len: number; end: number } | null {
  const legs: Leg[] = [{ lane: start, from: s0, change: false }];
  const used = new Map<string, number>();
  const keyOf = (l: Lane) => l.edge ?? `${l.node}`;
  used.set(keyOf(start), 1);
  let len = 0;
  let lane = start;
  let from = s0;
  let ringArcs = 0;
  let ringTurn = 0;
  for (let guard = 0; guard < 400; guard++) {
    const rest = lane.len - from;
    // far enough, on an ordinary stretch: the finish
    if (len >= target - rest * 0.5 && lane.kind === 'road' && lane.len >= 26 && rest >= 22) {
      const end = Math.min(lane.len - 9, from + Math.max(14, Math.min(rest - 9, target - len)));
      if (end - from >= 12) return { legs, len: len + end - from, end };
    }
    const opts: Array<{ to: Lane; via: Lane | null; w: number }> = [];
    const consider = (via: Lane | null, l: Lane) => {
      for (const id of l.next) {
        const to = net.lanes[id];
        if (isUTurn(to) || (net.tight[id] && !kinks)) continue;
        // where it leads: the street after the turn
        let street: Lane = to;
        for (let k = 0; k < 2 && street.kind === 'link' && street.next.length; k++) street = net.lanes[street.next[0]];
        const edge = street.edge ? net.g.edgeById.get(street.edge) : undefined;
        const road = edge?.kind;
        if (!fast && (road === 'highway' || road === 'ramp')) continue;
        let w = 1 / (1 + 4 * (used.get(keyOf(street)) ?? 0));
        if (to.turn) w *= 1.5;
        if (street.kind === 'ring') w *= 2;
        if (via) w *= 0.6;
        // the ring: leave it by any exit but not back into the street we came from
        if (lane.kind === 'ring' && to.kind === 'link') w *= ringTurn < 0.7 ? 0.8 : 1.6;
        if (lane.kind === 'ring' && to.kind === 'ring' && ringTurn > 4.3) continue;
        opts.push({ to, via, w });
      }
    };
    consider(null, lane);
    if (lane.kind === 'road') {
      for (const o of net.beside[lane.id]) {
        const p = laneAt(lane, from);
        const at = projectLane(o, p.x, p.y);
        if (o.len - at.s >= CHANGE_ROOM && at.d < 6) consider(o, o);
      }
    }
    let sum = 0;
    for (const o of opts) sum += o.w;
    if (!sum) return null;
    let r = rnd() * sum;
    let pick = opts[opts.length - 1];
    for (const o of opts) {
      r -= o.w;
      if (r <= 0) {
        pick = o;
        break;
      }
    }
    len += rest;
    if (pick.via) {
      const p = laneAt(lane, from);
      from = projectLane(pick.via, p.x, p.y).s;
      legs.push({ lane: pick.via, from, change: true });
      lane = pick.via;
    }
    const to = pick.to;
    if (to.kind === 'ring') {
      ringTurn += Math.abs(to.len / Math.max(1, net.g.junctionById.get(to.node ?? '')?.ring?.lane ?? 11));
      if (++ringArcs > 12) return null;
    } else if (to.kind === 'road') {
      ringTurn = 0;
      ringArcs = 0;
      if (to.edge) used.set(to.edge, (used.get(to.edge) ?? 0) + 1);
    }
    legs.push({ lane: to, from: 0, change: false });
    lane = to;
    from = 0;
  }
  return null;
}

/** how good a route is: the wanted length, much to see, not the same street twice, not a stop sign every minute */
function rate(net: Net, w: { legs: Leg[]; len: number }, target: number, size: RouteSize): number {
  const seen = new Set<string>();
  let again = 0;
  let stops = 0;
  let signals = 0;
  let rings = 0;
  let lefts = 0;
  let rights = 0;
  let alleys = 0;
  const kinds = new Set<string>();
  for (const { lane } of w.legs) {
    if (lane.kind === 'road' && lane.edge) {
      if (seen.has(lane.edge)) again += lane.len / 60;
      seen.add(lane.edge);
      const kind = net.g.edgeById.get(lane.edge)?.kind ?? 'grid';
      kinds.add(kind === 'grid' ? 'residential' : kind);
      if (kind === 'lane') alleys++;
    } else if (lane.kind === 'link') {
      if (lane.control?.kind === 'stop') stops++;
      if (lane.control?.kind === 'signal') signals++;
      if (lane.control?.kind === 'ring') rings++;
      else if (lane.turn === -1) lefts++;
      else if (lane.turn === 1) rights++;
    }
  }
  const want = size === 'short' ? 2 : size === 'medium' ? 4 : 6;
  const some = (n: number, m: number) => Math.min(n, m);
  return (
    -Math.abs(w.len - target) / (target * 0.08) -
    again * 1.4 -
    Math.max(0, stops - want) * 1.1 +
    some(stops, want) * 0.8 +
    some(signals, want) * 1.3 +
    some(rings, 2) * 1.6 +
    some(lefts, want) * 0.35 +
    some(rights, want) * 0.35 +
    kinds.size * 0.6 -
    alleys * 0.4
  );
}

/** Names a street in an instruction ("לרחוב הרימון", "לשדרות הדקלים"). */
const into = (e: EdgeGeom | undefined): string => (e?.name ? ` ל${e.name.replace(/^ה(?=[א-ת])/, '')}` : '');

const EXITS = ['', 'ראשונה', 'שנייה', 'שלישית', 'רביעית', 'חמישית', 'שישית'];

/** The driving line of the legs, with smooth lane changes, and the instructions along it. */
function trace(net: Net, legs: Leg[], end: number): Pick<RoutePlan, 'pts' | 'cum' | 'of' | 'len' | 'steps' | 'cues' | 'legs' | 'end'> {
  const pts: number[] = [];
  const cum: number[] = [];
  const of: number[] = [];
  const p = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  const o = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  let len = 0;
  const push = (x: number, y: number, z: number, leg: number) => {
    const n = pts.length;
    if (n) {
      const d = Math.hypot(x - pts[n - 3], y - pts[n - 2]);
      if (d < 0.05) return;
      len += d;
    }
    pts.push(x, y, z);
    cum.push(len);
    of.push(leg);
  };
  const begins: number[] = [];
  /** where the driver moves over to the lane of this leg, and to which side */
  const over: Array<{ s: number; side: 1 | 2 } | undefined> = [];
  for (let i = 0; i < legs.length; i++) {
    const { lane, from } = legs[i];
    begins.push(len);
    // (a lane we leave for the one beside it is drawn with that one)
    if (legs[i + 1]?.change) continue;
    const to = i === legs.length - 1 ? end : lane.len;
    const step = lane.kind === 'road' ? 2 : 1.2;
    const before = legs[i].change ? legs[i - 1] : null;
    // the change: half way along what is left of the street, and well before its end
    const c0 = before ? from + Math.max(4, Math.min((to - from) * 0.35, to - from - CHANGE_LEN - 14)) : 0;
    const n = Math.max(1, Math.ceil((to - from) / step));
    for (let k = 0; k <= n; k++) {
      const s = from + ((to - from) * k) / n;
      laneAt(lane, s, p);
      if (before && s < c0 + CHANGE_LEN) {
        const near = projectLane(before.lane, p.x, p.y);
        laneAt(before.lane, near.s, o);
        const f = Math.max(0, (s - c0) / CHANGE_LEN);
        const w = f * f * (3 - 2 * f);
        if (f > 0) over[i] ??= { s: len, side: (p.x - o.x) * -o.hy + (p.y - o.y) * o.hx > 0 ? 2 : 1 };
        push(o.x + (p.x - o.x) * w, o.y + (p.y - o.y) * w, p.z, i);
      } else push(p.x, p.y, p.z, i);
    }
  }
  // ---- instructions
  const steps: RouteStep[] = [];
  const cues: SignalCue[] = [];
  const g = net.g;
  for (let i = 0; i < legs.length; i++) {
    const { lane } = legs[i];
    const change = over[i];
    if (change) {
      steps.push({ s: change.s, to: change.s + CHANGE_LEN, icon: 'merge', text: change.side === 2 ? 'עברו לנתיב הימני' : 'עברו לנתיב השמאלי' });
      cues.push({ from: change.s - 30, to: change.s + CHANGE_LEN / 2, side: change.side });
    }
    if (lane.kind !== 'link') continue;
    const j = lane.node ? g.junctionById.get(lane.node) : undefined;
    if (!j) continue;
    let k = i;
    let exits = 0;
    while (k < legs.length - 1 && legs[k].lane.kind !== 'road') {
      if (legs[k].lane.kind === 'ring' && legs[k].lane.next.some((id) => net.lanes[id].kind === 'link')) exits++;
      k++;
    }
    const out = legs[k].lane;
    const road = out.edge ? g.edgeById.get(out.edge) : undefined;
    const s = begins[i];
    const to = begins[k];
    if (j.kind === 'roundabout') {
      exits = Math.max(1, exits);
      // (signalling right after the exit before ours; for the first one, before the roundabout)
      const leave = begins[k - 1];
      cues.push({ from: exits > 1 ? Math.max(s, leave - 13) : Math.max(s - 25, leave - 22), to: leave + 4, side: 2 });
      steps.push({ s, to, icon: 'ring', exit: exits, text: `בכיכר – יציאה ${EXITS[exits] ?? exits}${into(road)}` });
    } else if (j.kind === 'taper') {
      const side = lane.turn === 1 ? 2 : lane.turn === -1 ? 1 : legs[i - 1]?.lane.edge && g.edgeById.get(legs[i - 1].lane.edge!)?.kind === 'ramp' ? 1 : 0;
      if (side) cues.push({ from: s - 50, to: s + 6, side });
      if (lane.turn === 1) steps.push({ s, to, icon: 'exit', text: `צאו ימינה${into(road)}` });
      else steps.push({ s, to, icon: 'merge', text: `השתלבו${road?.name ? ` ב${road.name.replace(/^ה(?=[א-ת])/, '')}` : ' בכביש'}` });
    } else if (j.ends.length >= 3) {
      const turn = wrap(headingOf(lane, true) - headingOf(lane, false));
      // (headings are atan2(dx, dy): turning right makes them smaller)
      const icon: StepIcon = lane.turn === 1 ? 'right' : lane.turn === -1 ? 'left' : Math.abs(turn) < 0.6 ? 'straight' : turn < 0 ? 'right' : 'left';
      const text = icon === 'straight' ? 'המשיכו ישר בצומת' : `פנו ${icon === 'right' ? 'ימינה' : 'שמאלה'}${into(road)}`;
      if (icon !== 'straight') cues.push({ from: s - 45, to: s + 3, side: icon === 'right' ? 2 : 1 });
      steps.push({ s, to, icon, text });
    }
    i = k - 1;
  }
  // (one thing at a time: no signal for the next turn before this one is driven)
  for (let i = 1; i < cues.length; i++) cues[i].from = Math.min(cues[i].to - 6, Math.max(cues[i].from, cues[i - 1].to + 3));
  steps.push({ s: len, to: len, icon: 'finish', text: 'קו הסיום' });
  return { pts, cum, of, len, steps, cues, legs: legs.map((l) => ({ lane: l.lane.id, from: l.from, change: l.change })), end };
}

/** What a tidy driver needs: the limits, slower turns, the stops and an average wait at the lights. */
function parTime(net: Net, legs: Leg[], end: number, limit: (l: Lane) => number): number {
  let t = 3;
  for (let i = 0; i < legs.length; i++) {
    const { lane, from } = legs[i];
    if (legs[i + 1]?.change) continue;
    const len = (i === legs.length - 1 ? end : lane.len) - from;
    const v = lane.kind === 'road' ? limit(lane) * 0.82 : lane.turn ? 4.5 : lane.kind === 'ring' ? 6 : limit(lane) * 0.7;
    t += Math.max(0, len) / v;
    const c = lane.control?.kind;
    if (c === 'stop') t += 5.5;
    else if (c === 'signal') t += 9;
    else if (c === 'ring') t += 2;
    else if (lane.kind === 'link' && lane.turn) t += 1.5;
  }
  return t;
}

/** Can a route start here? An ordinary quiet stretch at grade with room for a car. */
function starts(net: Net, kinks = false): Lane[] {
  return net.lanes.filter((l) => {
    if (l.kind !== 'road' || l.len < 30 || !l.next.length || !l.edge || (net.tight[l.id] && !kinks)) return false;
    const e = net.g.edgeById.get(l.edge)!;
    return e.kind !== 'highway' && e.kind !== 'ramp' && e.kind !== 'lane' && l.pts[2] < 0.05 && l.pts[5] < 0.05;
  });
}

/**
 * Plan a route. Null when the neighbourhood has too few connected streets for one (a legal round of at least
 * MIN_ROUTE meters without turning round in a dead end).
 */
export function planRoute(loc: RoadLocator, size: RouteSize, seed: number, near?: { x: number; y: number }): RoutePlan | null {
  const net = netOf(loc);
  const rnd = seeded(hash32(`${size}|${seed}|${networkFingerprint(loc.q)}`));
  const target = ROUTE_METERS[size];
  let best: { legs: Leg[]; len: number; end: number } | null = null;
  let score = -Infinity;
  // (round the kinks of the player's streets; where every round has one, with them)
  for (const kinks of [false, true]) {
    let from = starts(net, kinks);
    if (!from.length) continue;
    if (near) {
      // the quarter around the place asked for
      const d = (l: Lane) => Math.hypot(l.pts[0] - near.x, l.pts[1] - near.y);
      from = from.sort((a, b) => d(a) - d(b) || a.id - b.id).slice(0, Math.max(8, Math.ceil(from.length / 4)));
    }
    // (a small neighbourhood may not have a round of the full length: then the longest it has)
    for (const goal of [target, target * 0.6, MIN_ROUTE * 1.15]) {
      if (goal > target) continue;
      for (let i = 0; i < 260; i++) {
        const start = from[Math.floor(rnd() * from.length)];
        const w = walkLanes(net, start, Math.min(9, start.len * 0.25), goal, rnd, size !== 'short', kinks);
        if (!w || w.len < MIN_ROUTE) continue;
        const r = rate(net, w, goal, size);
        if (r > score) {
          score = r;
          best = w;
        }
      }
      if (best) break;
    }
    if (best || !net.tight.some(Boolean)) break;
  }
  if (!best) return null;
  const line = trace(net, best.legs, best.end);
  const count = { stops: 0, signals: 0, rings: 0, turns: 0 };
  for (const { lane } of best.legs) {
    if (lane.kind !== 'link') continue;
    if (lane.control?.kind === 'stop') count.stops++;
    if (lane.control?.kind === 'signal') count.signals++;
    if (lane.control?.kind === 'ring') count.rings++;
    else if (lane.turn) count.turns++;
  }
  const limit = (l: Lane) => l.speed;
  return {
    size,
    seed,
    ...line,
    count,
    par: parTime(net, best.legs, best.end, limit),
    phase: Math.floor(rnd() * SIGNAL_CYCLE),
    id: hash32(`${networkFingerprint(loc.q)}|${line.legs.map((l) => l.lane).join(',')}|${Math.round(line.len)}`).toString(36),
  };
}

/**
 * The driver left the route: the way back onto it from the lane they are on (the nearest one going their way),
 * and the rest of the route from there (`join` = the place on the route, m, where it is reached). Null when no way
 * leads back.
 */
export function wayBack(loc: RoadLocator, plan: Pick<RoutePlan, 'legs' | 'end' | 'of' | 'cum'>, at: { x: number; y: number; z: number; heading: number }, done: number): (Line & Pick<RoutePlan, 'of' | 'steps' | 'cues' | 'legs' | 'end'> & { join: number }) | null {
  const net = netOf(loc);
  const hx = Math.sin(at.heading);
  const hy = Math.cos(at.heading);
  const p = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  // the lane the car is on: near, at its height, going its way
  let start: Lane | null = null;
  let from = 0;
  let bestD = Infinity;
  for (const l of net.lanes) {
    const near = projectLane(l, at.x, at.y);
    if (near.d > 14) continue;
    laneAt(l, near.s, p);
    if (Math.abs(p.z - at.z) > 2) continue;
    const d = near.d + (1 - (p.hx * hx + p.hy * hy)) * 7 + (l.kind === 'link' ? 1 : 0);
    if (d < bestD) {
      bestD = d;
      start = l;
      from = near.s;
    }
  }
  if (!start) return null;
  // where each leg of the route begins; only what is still ahead counts
  const ahead = new Map<number, { leg: number; s: number }>();
  for (let i = 0; i < plan.legs.length; i++) {
    const k = plan.of.indexOf(i);
    const s = k < 0 ? Infinity : plan.cum[k];
    if (s < done - 1 || !Number.isFinite(s) || plan.legs[i].change || ahead.has(plan.legs[i].lane)) continue;
    ahead.set(plan.legs[i].lane, { leg: i, s });
  }
  // the shortest way (Dijkstra over the lanes); parts of the route that would be skipped count double
  interface Way {
    cost: number;
    prev: Lane | null;
    via: Lane | null;
  }
  const ways = new Map<number, Way>([[start.id, { cost: 0, prev: null, via: null }]]);
  const open = new Set<number>([start.id]);
  const closed = new Set<number>();
  let goal: Lane | null = null;
  let goalCost = Infinity;
  while (open.size) {
    let id = -1;
    let c = Infinity;
    for (const o of open) if (ways.get(o)!.cost < c) (c = ways.get(o)!.cost), (id = o);
    open.delete(id);
    closed.add(id);
    if (c >= goalCost) break;
    const lane = net.lanes[id];
    const at0 = lane === start ? from : 0;
    const join = lane === start ? undefined : ahead.get(id);
    if (join && c + (join.s - done) * 2 < goalCost) {
      goal = lane;
      goalCost = c + (join.s - done) * 2;
    }
    const reach = (via: Lane | null, src: Lane) => {
      for (const n of src.next) {
        if (closed.has(n)) continue;
        const cost = c + (lane.len - at0) + (isUTurn(net.lanes[n]) ? 40 : 0) + 1;
        const old = ways.get(n);
        if (!old || cost < old.cost) {
          ways.set(n, { cost, prev: lane, via });
          open.add(n);
        }
      }
    };
    reach(null, lane);
    laneAt(lane, at0, p);
    for (const o of net.beside[id]) {
      const near = projectLane(o, p.x, p.y);
      if (near.d < 6 && o.len - near.s >= CHANGE_ROOM) reach(o, o);
    }
  }
  if (!goal) return null;
  const back: Leg[] = [];
  let lane: Lane | null = goal;
  while (lane && lane !== start) {
    const w: Way = ways.get(lane.id)!;
    if (lane !== goal) back.unshift({ lane, from: 0, change: false });
    if (w.via && w.prev) {
      laneAt(w.prev, w.prev === start ? from : 0, p);
      back.unshift({ lane: w.via, from: projectLane(w.via, p.x, p.y).s, change: true });
    }
    lane = w.prev;
  }
  const legs: Leg[] = [{ lane: start, from, change: false }, ...back];
  const { leg, s: join } = ahead.get(goal.id)!;
  for (const l of plan.legs.slice(leg)) legs.push({ lane: net.lanes[l.lane], from: l.from, change: l.change });
  return { ...trace(net, legs, plan.end), join };
}

// ---- following a route ----------------------------------------------------------------------------

export interface RoutePoint {
  x: number;
  y: number;
  z: number;
  /** atan2(dx, dy) */
  heading: number;
}

/** index of the piece of the line that holds arc length s */
function pieceOf(cum: number[], s: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

export type Line = Pick<RoutePlan, 'pts' | 'cum' | 'len'>;

/** The point `s` meters along a driving line. */
export function lineAt(p: Line, s: number, out: RoutePoint = { x: 0, y: 0, z: 0, heading: 0 }): RoutePoint {
  s = Math.max(0, Math.min(p.len, s));
  const k = Math.min(pieceOf(p.cum, s), p.cum.length - 2);
  const f = (s - p.cum[k]) / (p.cum[k + 1] - p.cum[k] || 1);
  const a = p.pts;
  const dx = a[k * 3 + 3] - a[k * 3];
  const dy = a[k * 3 + 4] - a[k * 3 + 1];
  out.x = a[k * 3] + dx * f;
  out.y = a[k * 3 + 1] + dy * f;
  out.z = a[k * 3 + 2] + (a[k * 3 + 5] - a[k * 3 + 2]) * f;
  out.heading = Math.atan2(dx, dy);
  return out;
}

/** Nearest place on a driving line between arc lengths `s0` and `s1`. */
export function project(p: Line, x: number, y: number, s0: number, s1: number): { s: number; d: number } {
  let s = s0;
  let d = Infinity;
  const a = p.pts;
  const n = p.cum.length - 1;
  for (let k = Math.max(0, pieceOf(p.cum, Math.max(0, s0))); k < n && p.cum[k] <= s1; k++) {
    const ax = a[k * 3];
    const ay = a[k * 3 + 1];
    const ux = a[k * 3 + 3] - ax;
    const uy = a[k * 3 + 4] - ay;
    const l2 = ux * ux + uy * uy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l2));
    const e = Math.hypot(x - ax - ux * t, y - ay - uy * t);
    if (e < d) {
      d = e;
      s = p.cum[k] + (p.cum[k + 1] - p.cum[k]) * t;
    }
  }
  return { s, d };
}
