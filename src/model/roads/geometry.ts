import {crossingOf,type Crossing} from './priority';
import { ROAD_CELL, type Site, type Vec2 } from '../types';
import {
  ROAD_SPECS,
  RING_WIDTH,
  ROUNDABOUT_RADIUS,
  type AnyRoadKind,
  type LaneSpec,
  type RoadSpec,
  type StreetEdge,
  type StreetNetwork,
  type StreetNode,
} from './types';

/**
 * Geometry of the whole road network (pure, no three.js): the free-form streets of `Site.streets`
 * and the grid streets of `Site.roads` (cells), joined into one graph.
 *
 *  - every edge's centre line is sampled along its curve (with its height: bridges climb smoothly
 *    between their nodes' heights, flat at both ends),
 *  - junctions trim the edges back and fill the space between them with an asphalt outline whose
 *    corners are rounded kerbs (quadratic fillets tangent to both kerb lines), with sidewalk strips
 *    around the corners; roundabouts do the same around a circle; dead ends get a round cul-de-sac,
 *  - lanes follow the curves, and connectors (turns, roundabout ring arcs, merges onto a highway)
 *    link them into one route graph for the traffic,
 *  - grid cells become straight edges between "cell junctions" (their 10 m square).
 *
 * Plan coordinates (x east, y south – y grows downwards on the map). "Right" of a direction (dx, dy)
 * is (−dy, dx): traffic keeps to the right, roundabouts turn counter-clockwise on the map.
 */

export interface Sample {
  x: number;
  y: number;
  /** height of the road surface (centre line) above the ground */
  z: number;
  /** unit tangent (direction a → b) */
  tx: number;
  ty: number;
  /** arc length from the edge's node a */
  s: number;
}

export interface EdgeGeom {
  id: string;
  kind: AnyRoadKind;
  spec: RoadSpec;
  name?: string;
  a: string;
  b: string;
  /** the whole centre line, a → b */
  line: Sample[];
  len: number;
  trimA: number;
  trimB: number;
  /** the part of the centre line between the junctions (what is drawn as road) */
  body: Sample[];
  /** derived from grid cells (drawn by the cell renderer) */
  cell: boolean;
  /** some part of it is off the ground (bridge / ramp) */
  elevated: boolean;
  zMax: number;
  /**
   * How long the road takes at each end to widen from the narrow grid street it continues (a portal): its
   * lanes swing out of the grid street's and the median starts only after it. 0 = at its width at once.
   */
  mouthA: number;
  mouthB: number;
}

/** the lanes of a grid street are this far from its middle */
const GRID_LANE = 1.5;

/** An edge as seen from one of its nodes. */
export interface EdgeEnd {
  edge: EdgeGeom;
  end: 'a' | 'b';
  /** unit direction from the node along the edge */
  dx: number;
  dy: number;
  angle: number;
  /** asphalt / outer (asphalt + sidewalk) widths left / right of the outgoing direction */
  aL: number;
  aR: number;
  oL: number;
  oR: number;
  trim: number;
}

export type JunctionKind = 'junction' | 'roundabout' | 'end' | 'join' | 'cell' | 'portal' | 'taper' | 'lone';

export interface Corner {
  /** the kerb line (asphalt side) and the outer edge of the sidewalk: same number of points */
  kerb: Vec2[];
  outer: Vec2[];
  /** a sidewalk (false: a barrier / guardrail road – only the kerb line matters) */
  walk: boolean;
}

export interface JunctionGeom {
  id: string;
  kind: JunctionKind;
  x: number;
  y: number;
  z: number;
  /** sorted by angle */
  ends: EdgeEnd[];
  /** asphalt outline (closed polygon; empty for joins, portals, tapers and grid cells) */
  asphalt: Vec2[];
  /** asphalt + the sidewalk corners */
  outer: Vec2[];
  corners: Corner[];
  ring?: { r: number; island: number; lane: number; outer: number };
  signals: boolean;
  /** grid cell of a cell junction */
  cell?: [number, number];
  rank: number;
}

export interface LaneControl {
  kind: 'signal' | 'yield' | 'ring' | 'stop';
  node: string;
  /** signal group (0 / 1) */
  group?: number;
  /** lanes whose cars have priority (cars near their ends make this one wait) */
  watch?: number[];
}

export interface Lane {
  id: number;
  /** x, y, z per point */
  pts: number[];
  /** arc length at each point */
  cum: number[];
  len: number;
  speed: number;
  next: number[];
  prev: number[];
  kind: 'road' | 'link' | 'ring';
  edge?: string;
  node?: string;
  /** links: −1 left turn, 0 straight, 1 right turn */
  turn?: number;
  control?: LaneControl;
}

export function groupOf(j: JunctionGeom, e: EdgeEnd): number {
  const axis = j.ends.reduce((best, x) => (x.edge.spec.rank > best.edge.spec.rank ? x : best), j.ends[0]).angle;
  return Math.abs(Math.cos(e.angle - axis)) > 0.7071 ? 0 : 1;
}

export interface PedNet {
  stripes: Map<string, Crossing>;
  /** x, y, z per node */
  pts: number[];
  adj: number[][];
  /** "a,b" (a < b) of the links that cross a road */
  crossings: Set<string>;
}

export interface Portal {
  i: number;
  j: number;
  /** 0 north, 1 east, 2 south, 3 west */
  dir: number;
  node: string;
}

export interface RoadGeometry {
  edges: EdgeGeom[];
  edgeById: Map<string, EdgeGeom>;
  junctions: JunctionGeom[];
  junctionById: Map<string, JunctionGeom>;
  lanes: Lane[];
  ped: PedNet;
  portals: Portal[];
  /** grid arms opened by portals: "i,j,dir" */
  portalArms: Set<string>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

// ---- small vector helpers -----------------------------------------------------------------------

const DIRS: ReadonlyArray<[number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const TAU = Math.PI * 2;
const wrap2pi = (a: number) => ((a % TAU) + TAU) % TAU;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** p + t·d = q + u·e → [t, u] (null when parallel) */
export function intersectLines(p: Vec2, d: Vec2, q: Vec2, e: Vec2): [number, number] | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-7) return null;
  const wx = q.x - p.x;
  const wy = q.y - p.y;
  return [(wx * e.y - wy * e.x) / den, (wx * d.y - wy * d.x) / den];
}

function quadBezier(p: Vec2, c: Vec2, q: Vec2, n: number): Vec2[] {
  const out: Vec2[] = [];
  for (let k = 1; k < n; k++) {
    const t = k / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const d = t * t;
    out.push({ x: a * p.x + b * c.x + d * q.x, y: a * p.y + b * c.y + d * q.y });
  }
  return out;
}

export function pointInPolygon(poly: ReadonlyArray<Vec2>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// ---- edge centre lines --------------------------------------------------------------------------

/** Control points of an edge as a cubic Bézier (straight edges: thirds of the chord). */
export function cubicOf(a: Vec2, b: Vec2, e: Pick<StreetEdge, 'c1' | 'c2'>): [Vec2, Vec2, Vec2, Vec2] {
  if (e.c1 && e.c2) return [a, e.c1, e.c2, b];
  if (e.c1) {
    const c = e.c1;
    return [a, { x: a.x + ((c.x - a.x) * 2) / 3, y: a.y + ((c.y - a.y) * 2) / 3 }, { x: b.x + ((c.x - b.x) * 2) / 3, y: b.y + ((c.y - b.y) * 2) / 3 }, b];
  }
  return [a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 }, b];
}

export function bezierAt(c: [Vec2, Vec2, Vec2, Vec2], t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return { x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x, y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y };
}

/** Sample an edge every `step` meters along its curve; heights ease from za to zb (flat at both ends). */
export function sampleCurve(c: [Vec2, Vec2, Vec2, Vec2], za: number, zb: number, curved: boolean): Sample[] {
  const chord = Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y);
  const n = Math.max(8, Math.min(4000, Math.ceil((curved ? chord * 4 : 2) + 8)));
  const dense: Vec2[] = [];
  const cum: number[] = [0];
  for (let k = 0; k <= n; k++) {
    dense.push(bezierAt(c, k / n));
    if (k) cum.push(cum[k - 1] + Math.hypot(dense[k].x - dense[k - 1].x, dense[k].y - dense[k - 1].y));
  }
  const len = cum[n];
  const step = curved ? 1.5 : za !== zb || za > 0 ? 2.5 : 8;
  const count = Math.max(1, Math.ceil(len / step));
  const out: Sample[] = [];
  let k = 0;
  for (let i = 0; i <= count; i++) {
    const s = (len * i) / count;
    while (k < n - 1 && cum[k + 1] < s) k++;
    const seg = cum[k + 1] - cum[k] || 1;
    const f = Math.max(0, Math.min(1, (s - cum[k]) / seg));
    const x = dense[k].x + (dense[k + 1].x - dense[k].x) * f;
    const y = dense[k].y + (dense[k + 1].y - dense[k].y) * f;
    out.push({ x, y, z: za + (zb - za) * smooth(len > 0 ? s / len : 0), tx: 0, ty: 0, s });
  }
  // tangents: central differences (ends: towards the first / last control point)
  for (let i = 0; i < out.length; i++) {
    const p = out[Math.max(0, i - 1)];
    const q = out[Math.min(out.length - 1, i + 1)];
    let dx = q.x - p.x;
    let dy = q.y - p.y;
    if (i === 0 || i === out.length - 1) {
      const from = i === 0 ? c[0] : c[3];
      const to = i === 0 ? (Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) > 1e-6 ? c[1] : c[3]) : Math.hypot(c[2].x - c[3].x, c[2].y - c[3].y) > 1e-6 ? c[2] : c[0];
      dx = i === 0 ? to.x - from.x : from.x - to.x;
      dy = i === 0 ? to.y - from.y : from.y - to.y;
    }
    const l = Math.hypot(dx, dy) || 1;
    out[i].tx = dx / l;
    out[i].ty = dy / l;
  }
  return out;
}

/** The samples of a centre line between arc lengths s0 and s1 (its own points plus both ends). */
export function cutLine(line: Sample[], s0: number, s1: number): Sample[] {
  const len = line[line.length - 1].s;
  s0 = Math.max(0, Math.min(len, s0));
  s1 = Math.max(s0, Math.min(len, s1));
  const out: Sample[] = [lineAt(line, s0)];
  for (const p of line) if (p.s > s0 + 0.05 && p.s < s1 - 0.05) out.push({ ...p });
  out.push(lineAt(line, s1));
  return out;
}

/** Interpolated sample at arc length s. */
export function lineAt(line: Sample[], s: number): Sample {
  if (s <= line[0].s) return { ...line[0], s: line[0].s };
  for (let k = 1; k < line.length; k++) {
    const q = line[k];
    if (s <= q.s) {
      const p = line[k - 1];
      const f = (s - p.s) / (q.s - p.s || 1);
      const tx = p.tx + (q.tx - p.tx) * f;
      const ty = p.ty + (q.ty - p.ty) * f;
      const l = Math.hypot(tx, ty) || 1;
      return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z + (q.z - p.z) * f, tx: tx / l, ty: ty / l, s };
    }
  }
  const last = line[line.length - 1];
  return { ...last };
}

// ---- grid cells as a network --------------------------------------------------------------------

const cellKey = (i: number, j: number) => `${i},${j}`;

/** Network nodes that continue a grid street out of one of its open sides. */
export function findPortals(roads: ReadonlyArray<[number, number]>, net: StreetNetwork | undefined): Portal[] {
  if (!net?.nodes.length || !roads.length) return [];
  const set = new Set(roads.map(([i, j]) => cellKey(i, j)));
  const degree = new Map<string, StreetEdge[]>();
  for (const e of net.edges) {
    for (const id of [e.a, e.b]) {
      const l = degree.get(id) ?? [];
      l.push(e);
      degree.set(id, l);
    }
  }
  const out: Portal[] = [];
  for (const n of net.nodes) {
    if (n.roundabout || (n.z ?? 0) > 0.05) continue;
    const edges = degree.get(n.id);
    if (!edges || edges.length !== 1) continue;
    // the middle of a cell side
    const fx = n.x / ROAD_CELL;
    const fy = n.y / ROAD_CELL;
    const onX = Math.abs(fx - Math.round(fx)) < 0.03 && Math.abs(fy - Math.floor(fy) - 0.5) < 0.03;
    const onY = Math.abs(fy - Math.round(fy)) < 0.03 && Math.abs(fx - Math.floor(fx) - 0.5) < 0.03;
    if (!onX && !onY) continue;
    const cands: [number, number, number][] = onX
      ? [
          [Math.round(fx) - 1, Math.floor(fy), 1],
          [Math.round(fx), Math.floor(fy), 3],
        ]
      : [
          [Math.floor(fx), Math.round(fy) - 1, 2],
          [Math.floor(fx), Math.round(fy), 0],
        ];
    for (const [i, j, dir] of cands) {
      if (!set.has(cellKey(i, j)) || set.has(cellKey(i + DIRS[dir][0], j + DIRS[dir][1]))) continue;
      out.push({ i, j, dir, node: n.id });
      break;
    }
  }
  return out;
}

interface RawNode {
  id: string;
  x: number;
  y: number;
  z: number;
  roundabout?: number;
  signals?: boolean;
  cell?: [number, number];
  portal?: Portal;
}

/** Straight runs of grid cells between their junction cells (or portals). */
function cellEdges(roads: ReadonlyArray<[number, number]>, portals: Portal[], nodes: Map<string, RawNode>): { edges: StreetEdge[] } {
  const set = new Set(roads.map(([i, j]) => cellKey(i, j)));
  const portalAt = new Map<string, Portal>();
  for (const p of portals) portalAt.set(`${p.i},${p.j},${p.dir}`, p);
  const arms = (i: number, j: number): number[] => {
    const out: number[] = [];
    for (let d = 0; d < 4; d++) if (set.has(cellKey(i + DIRS[d][0], j + DIRS[d][1])) || portalAt.has(`${i},${j},${d}`)) out.push(d);
    return out;
  };
  const straight = (i: number, j: number) => {
    const a = arms(i, j);
    return a.length === 2 && (a[0] + 2) % 4 === a[1];
  };
  const center = (i: number, j: number): Vec2 => ({ x: (i + 0.5) * ROAD_CELL, y: (j + 0.5) * ROAD_CELL });
  for (const [i, j] of roads) {
    if (straight(i, j)) continue;
    const id = `c:${i},${j}`;
    if (!nodes.has(id)) nodes.set(id, { id, ...center(i, j), z: 0, cell: [i, j] });
  }
  const edges: StreetEdge[] = [];
  const done = new Set<string>();
  // a run starts at a junction cell (any arm) or at a portal whose own cell is a straight piece
  const starts: { i: number; j: number; d: number; from: string }[] = [];
  for (const [i, j] of roads) if (!straight(i, j)) for (const d of arms(i, j)) starts.push({ i, j, d, from: `c:${i},${j}` });
  for (const p of portals) if (straight(p.i, p.j)) starts.push({ i: p.i, j: p.j, d: (p.dir + 2) % 4, from: p.node });
  for (const st of starts) {
    const d = st.d;
    const fromKey = `${st.from}|${d}`;
    if (done.has(fromKey)) continue;
    let i = st.i;
    let j = st.j;
    let to: string | null = null;
    let backKey = '';
    for (let guard = 0; guard < 100000; guard++) {
      const portal = portalAt.get(`${i},${j},${d}`);
      if (portal && portal.node !== st.from) {
        to = portal.node;
        backKey = `${portal.node}|${(d + 2) % 4}`;
        break;
      }
      const ni = i + DIRS[d][0];
      const nj = j + DIRS[d][1];
      if (!set.has(cellKey(ni, nj))) break;
      if (!straight(ni, nj)) {
        to = `c:${ni},${nj}`;
        backKey = `${to}|${(d + 2) % 4}`;
        break;
      }
      i = ni;
      j = nj;
    }
    if (!to) continue;
    done.add(fromKey);
    done.add(backKey);
    if (to === st.from) continue;
    edges.push({ id: `g:${st.from}>${to}`, a: st.from, b: to, kind: 'residential' });
  }
  return { edges };
}

// ---- the whole network ----------------------------------------------------------------------------

const ROUND_FLARE = 5;

function endOf(edge: EdgeGeom, end: 'a' | 'b'): EdgeEnd {
  const p = end === 'a' ? edge.line[0] : edge.line[edge.line.length - 1];
  const dx = end === 'a' ? p.tx : -p.tx;
  const dy = end === 'a' ? p.ty : -p.ty;
  const sp = edge.spec;
  const sw = sp.sidewalk;
  // right of the outgoing direction = right of a→b at end a, left of a→b at end b
  const aR = end === 'a' ? sp.right : sp.left;
  const aL = end === 'a' ? sp.left : sp.right;
  return { edge, end, dx, dy, angle: Math.atan2(dy, dx), aL, aR, oL: aL + sw, oR: aR + sw, trim: 0 };
}

/** right normal of an end's outgoing direction */
const rightOf = (e: EdgeEnd): Vec2 => ({ x: -e.dy, y: e.dx });

/** The arm `t` meters out from its junction, along the road as it really runs (it may curve): place + outgoing direction. */
export function armAt(e: EdgeEnd, t: number): { x: number; y: number; dx: number; dy: number } {
  const p = lineAt(e.edge.line, e.end === 'a' ? t : e.edge.len - t);
  return e.end === 'a' ? { x: p.x, y: p.y, dx: p.tx, dy: p.ty } : { x: p.x, y: p.y, dx: -p.tx, dy: -p.ty };
}
/** a point beside an arm: `off` to the right of the way out */
export function besideArm(e: EdgeEnd, t: number, off: number): Vec2 {
  const p = armAt(e, t);
  return { x: p.x - p.dy * off, y: p.y + p.dx * off };
}
/** where the edge of an arm crosses the circle of a roundabout */
function onCircle(node: Vec2, e: EdgeEnd, R: number, off: number): Vec2 {
  let lo = 0;
  let hi = e.trim;
  for (let k = 0; k < 14; k++) {
    const m = (lo + hi) / 2;
    const p = besideArm(e, m, off);
    if (Math.hypot(p.x - node.x, p.y - node.y) < R) lo = m;
    else hi = m;
  }
  return besideArm(e, (lo + hi) / 2, off);
}

/** two arms that are one road going (almost) straight on */
const straightOn = (gap: number) => Math.abs(gap - Math.PI) < 0.5;
/** Length over which a road narrows (or widens) into the next one. */
const taperOf = (e1: EdgeEnd, e2: EdgeEnd) => Math.max(5, Math.min(14, 3 * Math.max(Math.abs(e1.aR - e2.aL), Math.abs(e1.aL - e2.aR))));

/** Trim of each end of a plain junction: its kerb corners need room for the rounded fillets. */
function junctionTrims(node: Vec2, ends: EdgeEnd[]): void {
  const n = ends.length;
  for (const e of ends) e.trim = 0;
  if (n < 2) return;
  if (n === 2 && straightOn(wrap2pi(ends[1].angle - ends[0].angle))) {
    // one road that changes its width: the wide one stops at the node, the narrow one starts after the taper
    const wide = ends[0].aL + ends[0].aR >= ends[1].aL + ends[1].aR ? 0 : 1;
    ends[wide].trim = 2;
    ends[1 - wide].trim = taperOf(ends[0], ends[1]);
    return;
  }
  for (let i = 0; i < n; i++) {
    const e1 = ends[i];
    const e2 = ends[(i + 1) % n];
    let gap = wrap2pi(e2.angle - e1.angle);
    if (n === 2 && i === 1) gap = wrap2pi(ends[0].angle - ends[1].angle);
    if (gap < 1e-6) gap = TAU;
    const R = (e1.edge.spec.kerbRadius + e2.edge.spec.kerbRadius) / 2;
    if (gap < Math.PI - 0.05) {
      const r1 = rightOf(e1);
      const r2 = rightOf(e2);
      const hit = intersectLines(
        { x: node.x + r1.x * e1.oR, y: node.y + r1.y * e1.oR },
        { x: e1.dx, y: e1.dy },
        { x: node.x - r2.x * e2.oL, y: node.y - r2.y * e2.oL },
        { x: e2.dx, y: e2.dy },
      );
      if (hit) {
        // (kerbs of two widths that run almost in line meet far down the road: no reason to cut it off there)
        const most = straightOn(gap) ? taperOf(e1, e2) + R : Infinity;
        e1.trim = Math.max(e1.trim, Math.min(most, hit[0] + R));
        e2.trim = Math.max(e2.trim, Math.min(most, hit[1] + R));
      }
    } else {
      // a straight / outer side still keeps the corners of the neighbours clear
      e1.trim = Math.max(e1.trim, Math.min(e2.oL, e2.oR) * 0.5);
      e2.trim = Math.max(e2.trim, Math.min(e1.oL, e1.oR) * 0.5);
    }
  }
  for (const e of ends) e.trim = Math.max(e.trim, 1);
}

/** Boundary from the right corner of `e1` to the left corner of `e2` (exclusive), `outer` = sidewalk edge. */
function gapBoundary(node: { x: number; y: number }, e1: EdgeEnd, e2: EdgeEnd, gap: number, outer: boolean, ring: JunctionGeom['ring'], taper = false): Vec2[] {
  const w1 = outer ? e1.oR : e1.aR;
  const w2 = outer ? e2.oL : e2.aL;
  const P = besideArm(e1, e1.trim, w1);
  const Q = besideArm(e2, e2.trim, -w2);
  const r1 = rightOf(e1);
  const r2 = rightOf(e2);
  // (no room for a piece of the circle between two wide roads: a plain corner)
  const R = ring ? (outer ? ring.outer : ring.r) : 0;
  const c1 = ring && onCircle(node, e1, R, w1);
  const c2 = ring && onCircle(node, e2, R, -w2);
  const between = c1 && c2 ? wrap2pi(Math.atan2(c2.y - node.y, c2.x - node.x) - Math.atan2(c1.y - node.y, c1.x - node.x)) : 0;
  if (c1 && c2 && between <= gap + 1e-6 && between > 0.05) {
    // fillet onto the circle, around it, fillet off again
    const delta = Math.min(ROUND_FLARE / R, between * 0.45);
    const phi1 = Math.atan2(c1.y - node.y, c1.x - node.x);
    let phi2 = Math.atan2(c2.y - node.y, c2.x - node.x);
    const a1 = phi1 + delta;
    let a2 = phi2 - delta;
    while (a2 < a1) a2 += TAU;
    while (a2 - a1 > TAU) a2 -= TAU;
    phi2 = a2 + delta;
    const q1 = { x: node.x + Math.cos(a1) * R, y: node.y + Math.sin(a1) * R };
    const q2 = { x: node.x + Math.cos(a2) * R, y: node.y + Math.sin(a2) * R };
    const out: Vec2[] = [...quadBezier(P, c1, q1, 6), q1];
    const steps = Math.max(1, Math.ceil((a2 - a1) / 0.12));
    for (let k = 1; k < steps; k++) {
      const a = a1 + ((a2 - a1) * k) / steps;
      out.push({ x: node.x + Math.cos(a) * R, y: node.y + Math.sin(a) * R });
    }
    out.push(q2, ...quadBezier(q2, c2, Q, 6));
    return out;
  }
  if (gap < Math.PI - 0.05) {
    // (the kerbs' own directions where the arms end: a curved road does not come straight at the node)
    const d1 = armAt(e1, e1.trim);
    const d2 = armAt(e2, e2.trim);
    const hit = intersectLines(P, { x: -d1.dx, y: -d1.dy }, Q, { x: -d2.dx, y: -d2.dy });
    if (hit && hit[0] > -1e-3 && hit[1] > -1e-3 && hit[0] < e1.trim * 1.5 + 1 && hit[1] < e2.trim * 1.5 + 1) {
      return quadBezier(P, { x: P.x - d1.dx * hit[0], y: P.y - d1.dy * hit[0] }, Q, 10);
    }
    return [];
  }
  // a road that goes straight on with another width: its edges run straight from one width to the other
  if (!ring && taper) return [];
  // straight or reflex: back to the node's side, round it on an arc, out again
  const A1 = { x: node.x + r1.x * w1, y: node.y + r1.y * w1 };
  const A2 = { x: node.x - r2.x * w2, y: node.y - r2.y * w2 };
  const out: Vec2[] = [];
  if (e1.trim > 0.05) out.push(A1);
  const b1 = Math.atan2(r1.y, r1.x);
  let b2 = Math.atan2(-r2.y, -r2.x);
  while (b2 < b1 - 1e-6) b2 += TAU;
  const sweep = b2 - b1;
  if (sweep > 0.05) {
    const steps = Math.max(2, Math.ceil(sweep / 0.2));
    for (let k = 1; k < steps; k++) {
      const a = b1 + (sweep * k) / steps;
      const w = w1 + ((w2 - w1) * k) / steps;
      out.push({ x: node.x + Math.cos(a) * w, y: node.y + Math.sin(a) * w });
    }
  }
  if (e2.trim > 0.05 || sweep > 0.05) out.push(A2);
  return out;
}

/** asphalt / outer outline and sidewalk corners of a junction-like node */
function outline(j: JunctionGeom): void {
  const n = j.ends.length;
  const asphalt: Vec2[] = [];
  const outer: Vec2[] = [];
  j.corners = [];
  if (!n) {
    if (j.ring) {
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * TAU;
        asphalt.push({ x: j.x + Math.cos(a) * j.ring.r, y: j.y + Math.sin(a) * j.ring.r });
        outer.push({ x: j.x + Math.cos(a) * j.ring.outer, y: j.y + Math.sin(a) * j.ring.outer });
      }
      j.corners.push({ kerb: [...asphalt, asphalt[0]], outer: [...outer, outer[0]], walk: true });
    }
    j.asphalt = asphalt;
    j.outer = outer;
    return;
  }
  const taper = n === 2 && !j.ring && straightOn(wrap2pi(j.ends[1].angle - j.ends[0].angle));
  for (let i = 0; i < n; i++) {
    const e1 = j.ends[i];
    const e2 = j.ends[(i + 1) % n];
    let gap = wrap2pi(e2.angle - e1.angle);
    if (gap < 1e-6) gap = TAU;
    asphalt.push(besideArm(e1, e1.trim, -e1.aL), besideArm(e1, e1.trim, e1.aR));
    outer.push(besideArm(e1, e1.trim, -e1.oL), besideArm(e1, e1.trim, e1.oR));
    const ka = gapBoundary(j, e1, e2, gap, false, j.ring, taper);
    let ko = gapBoundary(j, e1, e2, gap, true, j.ring, taper);
    if (ko.length !== ka.length) ko = resamplePolyline([besideArm(e1, e1.trim, e1.oR), ...ko, besideArm(e2, e2.trim, -e2.oL)], ka.length + 2).slice(1, -1);
    asphalt.push(...ka);
    outer.push(...ko);
    const walk = e1.edge.spec.sidewalk > 0 || e2.edge.spec.sidewalk > 0;
    j.corners.push({
      kerb: [besideArm(e1, e1.trim, e1.aR), ...ka, besideArm(e2, e2.trim, -e2.aL)],
      outer: [besideArm(e1, e1.trim, e1.oR), ...ko, besideArm(e2, e2.trim, -e2.oL)],
      walk,
    });
  }
  j.asphalt = dedupe(asphalt);
  j.outer = dedupe(outer);
}

function dedupe(p: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const q of p) {
    const l = out[out.length - 1];
    if (!l || Math.hypot(l.x - q.x, l.y - q.y) > 1e-3) out.push(q);
  }
  if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-3) out.pop();
  return out;
}

/** n points evenly spaced along a polyline (first and last kept) */
export function resamplePolyline(p: Vec2[], n: number): Vec2[] {
  if (p.length < 2 || n < 2) return p.slice();
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  const L = cum[cum.length - 1];
  const out: Vec2[] = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const s = (L * i) / (n - 1);
    while (k < p.length - 2 && cum[k + 1] < s) k++;
    const f = (s - cum[k]) / (cum[k + 1] - cum[k] || 1);
    out.push({ x: p[k].x + (p[k + 1].x - p[k].x) * f, y: p[k].y + (p[k + 1].y - p[k].y) * f });
  }
  return out;
}

/** Signed lateral offset (+ right of a→b) and arc length of the point nearest to (x, y) on a line. */
export function projectOnLine(line: Sample[], x: number, y: number, k0 = 0, k1 = line.length - 1): { s: number; off: number; d: number; k: number; t: number } {
  let best = { s: 0, off: 0, d: Infinity, k: 0, t: 0 };
  for (let k = Math.max(0, k0); k < Math.min(line.length - 1, k1); k++) {
    const p = line[k];
    const q = line[k + 1];
    const ux = q.x - p.x;
    const uy = q.y - p.y;
    const l2 = ux * ux + uy * uy || 1e-9;
    let t = ((x - p.x) * ux + (y - p.y) * uy) / l2;
    t = Math.max(0, Math.min(1, t));
    const cx = p.x + ux * t;
    const cy = p.y + uy * t;
    const d = Math.hypot(x - cx, y - cy);
    if (d < best.d) {
      const tx = p.tx + (q.tx - p.tx) * t;
      const ty = p.ty + (q.ty - p.ty) * t;
      // signed by the right normal (−ty, tx)
      const off = (x - cx) * -ty + (y - cy) * tx;
      best = { s: p.s + (q.s - p.s) * t, off: off / (Math.hypot(tx, ty) || 1), d, k, t };
    }
  }
  return best;
}

/** Does a line come within `r` of (x, y)? (strides along it by the distance that is still missing) */
function comesNear(line: Sample[], x: number, y: number, r: number): boolean {
  const n = line.length;
  for (let k = 0; k < n - 1; ) {
    const p = line[k];
    const gap = Math.hypot(p.x - x, p.y - y) - r;
    if (gap <= 0) return true;
    const to = p.s + gap;
    let next = k + 1;
    while (next < n - 1 && line[next + 1].s <= to) next++;
    if (line[next].s > to) {
      // (a long straight piece: the nearest point may lie inside it)
      if (projectOnLine(line, x, y, k, next).d < r) return true;
    }
    k = next;
  }
  const l = line[n - 1];
  return Math.hypot(l.x - x, l.y - y) <= r;
}

/** Steepest average climb of a raised road (its middle is half as steep again): what every vehicle can drive. */
export const MAX_GRADE = 0.18;
/** What a road can climb within `run` meters: on a short piece the way up and the way out again need room too (or it is a kerb). */
const climbWithin = (run: number) => (run <= 0 ? 0 : Math.min(MAX_GRADE * run, 0.015 * run * run));

/**
 * The heights of the raised roads. A node asks for its height (`z`); it gets as much of it as the roads
 * around it can climb to within `MAX_GRADE` (a 5 m high bridge needs some 28 m of road on both sides), so
 * a height never makes a wall across the road. Between two junctions a road climbs along its body and
 * meets both junctions at exactly their height; what it crosses on the way at about its own height it
 * crosses level (`crossingsOf`).
 */
function settleHeights(edges: EdgeGeom[], junctions: Map<string, JunctionGeom>, cells: ReadonlySet<string>): void {
  const net = edges.filter((e) => !e.cell);
  const isUp = (e: EdgeGeom) => junctions.get(e.a)!.z > 0 || junctions.get(e.b)!.z > 0;
  if (!net.some(isUp)) return;
  const boxes = new Map(net.map((e) => [e, boxOf(e)]));
  const near = new Map<EdgeGeom, EdgeGeom[]>();
  const around = (e: EdgeGeom) => {
    let l = near.get(e);
    const a = boxes.get(e)!;
    if (!l) near.set(e, (l = net.filter((f) => f !== e && boxesMeet(a, boxes.get(f)!))));
    return l;
  };
  // (every round can only lower a node: a few are enough, the last one keeps what it has)
  for (let round = 0; round < 8; round++) {
    limitGrades(net, junctions);
    for (const e of net) {
      const za = junctions.get(e.a)!.z;
      const zb = junctions.get(e.b)!.z;
      const run = e.len - e.trimA - e.trimB || 1;
      e.zMax = Math.max(za, zb);
      e.elevated = e.zMax > 0.15;
      for (const p of e.line) p.z = za + (zb - za) * smooth((p.s - e.trimA) / run);
    }
    let lowered = false;
    const lower = (id: string, z: number) => {
      const j = junctions.get(id)!;
      if (j.z <= z + 0.02) return;
      j.z = z < 0.05 ? 0 : z;
      lowered = true;
    };
    for (const e of net) {
      if (!e.elevated) continue;
      const cross = crossingsOf(e, around(e), boxes, cells);
      if (!cross.length) continue;
      const s0 = e.trimA;
      const s1 = e.len - e.trimB;
      const first = cross[0];
      const last = cross[cross.length - 1];
      lower(e.a, first.z + climbWithin(first.s - s0));
      lower(e.b, last.z + climbWithin(s1 - last.s));
      const za = junctions.get(e.a)!.z;
      const zb = junctions.get(e.b)!.z;
      const stops = [...(first.s > s0 + 0.5 ? [{ s: s0, z: za }] : []), ...cross, ...(last.s < s1 - 0.5 ? [{ s: s1, z: zb }] : [])];
      for (const p of e.line) {
        let k = 0;
        while (k < stops.length - 1 && stops[k + 1].s < p.s) k++;
        const a = stops[k];
        const b = stops[Math.min(stops.length - 1, k + 1)];
        p.z = p.s <= a.s ? a.z : p.s >= b.s ? b.z : a.z + (b.z - a.z) * smooth((p.s - a.s) / (b.s - a.s || 1));
      }
      e.zMax = e.line.reduce((m, p) => Math.max(m, p.z), 0);
      e.elevated = e.zMax > 0.15;
    }
    // a raised junction or bridge end that stands on a road it does not belong to
    for (const j of junctions.values()) {
      if (j.z <= 0 || j.cell || !j.ends.length) continue;
      const r = Math.max(...j.ends.map((x) => Math.max(x.trim, x.aL, x.aR)));
      let z = onCells(cells, j.x, j.y, r) ? 0 : Infinity;
      for (const f of net) {
        if (f.a === j.id || f.b === j.id) continue;
        const b = boxes.get(f)!;
        if (j.x < b[0] - r || j.y < b[1] - r || j.x > b[2] + r || j.y > b[3] + r) continue;
        const pr = projectOnLine(f.line, j.x, j.y);
        if (pr.d > r + Math.max(f.spec.left, f.spec.right)) continue;
        const h = lineAt(f.line, pr.s).z;
        if (j.z - h < LEVEL_WITHIN && h < z) z = h;
      }
      if (j.z - z < LEVEL_WITHIN) lower(j.id, z);
    }
    if (!lowered) break;
  }
}

/** Lower the nodes until every road can climb between its two ends. */
function limitGrades(net: EdgeGeom[], junctions: Map<string, JunctionGeom>): void {
  for (let again = true, guard = 0; again && guard < 200; guard++) {
    again = false;
    for (const e of net) {
      const a = junctions.get(e.a)!;
      const b = junctions.get(e.b)!;
      const dz = climbWithin(e.len - e.trimA - e.trimB);
      if (a.z > b.z + dz + 1e-3) a.z = b.z + dz;
      else if (b.z > a.z + dz + 1e-3) b.z = a.z + dz;
      else continue;
      again = true;
    }
  }
}

type Box = [number, number, number, number];
const boxOf = (e: EdgeGeom): Box => {
  const w = Math.max(e.spec.left, e.spec.right) + 1;
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of e.line) {
    b[0] = Math.min(b[0], p.x - w);
    b[1] = Math.min(b[1], p.y - w);
    b[2] = Math.max(b[2], p.x + w);
    b[3] = Math.max(b[3], p.y + w);
  }
  return b;
};
const boxesMeet = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Does a grid street pass within r of a point? */
function onCells(cells: ReadonlySet<string>, x: number, y: number, r: number): boolean {
  if (!cells.size) return false;
  for (let i = Math.floor((x - r) / ROAD_CELL); i <= Math.floor((x + r) / ROAD_CELL); i++) {
    for (let j = Math.floor((y - r) / ROAD_CELL); j <= Math.floor((y + r) / ROAD_CELL); j++) if (cells.has(cellKey(i, j))) return true;
  }
  return false;
}

/** less than this above a road it crosses, a road comes down to it: too low for a car to pass under */
const LEVEL_WITHIN = 3;

/** Two roads of one junction lie on each other where they part: that is no crossing. */
function partsHere(e: EdgeGeom, s: number, f: EdgeGeom, t: number): boolean {
  const reach = 6 + Math.max(e.spec.left, e.spec.right) + Math.max(f.spec.left, f.spec.right);
  for (const [node, d, trim] of [[e.a, s, e.trimA], [e.b, e.len - s, e.trimB]] as const) {
    if (d < trim + reach && ((f.a === node && t < f.trimA + reach) || (f.b === node && f.len - t < f.trimB + reach))) return true;
  }
  return false;
}

/**
 * Where a raised road crosses others it does not pass well above (or below): the heights it has to take
 * there, along its length. A ramp that starts before a street it crosses would be a wall across that
 * street: it begins to climb after it.
 */
function crossingsOf(e: EdgeGeom, others: EdgeGeom[], boxes: ReadonlyMap<EdgeGeom, Box>, cells: ReadonlySet<string>): Array<{ s: number; z: number }> {
  const out: Array<{ s: number; z: number }> = [];
  const s0 = e.trimA;
  const s1 = e.len - e.trimB;
  const n = Math.max(1, Math.ceil((s1 - s0) / 1.5));
  const PAD = 1.5;
  const offs = [-e.spec.left, 0, e.spec.right];
  const half = Math.max(e.spec.left, e.spec.right);
  let open: { s: number; z: number } | null = null;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const p = lineAt(e.line, s);
    let z: number | null = null;
    // (nearly always there is no other road anywhere near)
    const close = others.filter((f) => {
      const b = boxes.get(f)!;
      if (p.x < b[0] - half || p.y < b[1] - half || p.x > b[2] + half || p.y > b[3] + half) return false;
      return comesNear(f.line, p.x, p.y, Math.max(f.spec.left, f.spec.right) + half + 0.5);
    });
    if (!close.length && !onCells(cells, p.x, p.y, half)) {
      if (open) out.push({ s: Math.min(s1, open.s + PAD), z: open.z });
      open = null;
      continue;
    }
    for (const off of offs) {
      const x = p.x - p.ty * off;
      const y = p.y + p.tx * off;
      const take = (h: number) => {
        if (Math.abs(p.z - h) < LEVEL_WITHIN && (z === null || Math.abs(p.z - h) > Math.abs(p.z - z))) z = h;
      };
      if (onCells(cells, x, y, 0)) take(0);
      for (const f of close) {
        const pr = projectOnLine(f.line, x, y);
        const w = pr.off > 0 ? f.spec.right : f.spec.left;
        if (pr.d >= w + 0.4 || partsHere(e, s, f, pr.s)) continue;
        take(lineAt(f.line, pr.s).z);
      }
    }
    if (z !== null) {
      if (!open) out.push({ s: Math.max(s0, s - PAD), z });
      out.push((open = { s, z }));
    } else if (open) {
      out.push({ s: Math.min(s1, open.s + PAD), z: open.z });
      open = null;
    }
  }
  return out.filter((q, i) => i === 0 || q.s > out[i - 1].s + 1e-3);
}

/** Build the geometry of a site's roads (grid cells + street network). */
export function buildRoadGeometry(site: Pick<Site, 'roads'> & { streets?: StreetNetwork }): RoadGeometry {
  const net = site.streets;
  const roads = site.roads ?? [];
  const portals = findPortals(roads, net);
  const portalArms = new Set(portals.map((p) => `${p.i},${p.j},${p.dir}`));
  const nodes = new Map<string, RawNode>();
  for (const n of net?.nodes ?? []) nodes.set(n.id, { id: n.id, x: n.x, y: n.y, z: Math.max(0, n.z ?? 0), roundabout: n.roundabout, signals: n.signals });
  for (const p of portals) {
    const n = nodes.get(p.node);
    if (n) n.portal = p;
  }
  const rawEdges: StreetEdge[] = [];
  for (const e of net?.edges ?? []) if (nodes.has(e.a) && nodes.has(e.b) && e.a !== e.b) rawEdges.push(e);
  const grid = cellEdges(roads, portals, nodes);

  // centre lines
  const edges: EdgeGeom[] = [];
  const make = (e: StreetEdge, kind: AnyRoadKind, cell: boolean) => {
    const A = nodes.get(e.a)!;
    const B = nodes.get(e.b)!;
    const c = cubicOf(A, B, cell ? {} : e);
    const line = sampleCurve(c, A.z, B.z, !cell && !!(e.c1 || e.c2));
    const len = line[line.length - 1].s;
    if (len < 0.3) return;
    let zMax = 0;
    for (const p of line) zMax = Math.max(zMax, p.z);
    edges.push({ id: e.id, kind, spec: ROAD_SPECS[kind], name: e.name, a: e.a, b: e.b, line, len, trimA: 0, trimB: 0, body: [], cell, elevated: zMax > 0.15, zMax, mouthA: 0, mouthB: 0 });
  };
  for (const e of rawEdges) make(e, e.kind, false);
  for (const e of grid.edges) make(e, 'grid', true);
  const edgeById = new Map(edges.map((e) => [e.id, e]));

  // ends per node
  const endsAt = new Map<string, EdgeEnd[]>();
  for (const e of edges) {
    for (const end of ['a', 'b'] as const) {
      const id = end === 'a' ? e.a : e.b;
      const l = endsAt.get(id) ?? [];
      l.push(endOf(e, end));
      endsAt.set(id, l);
    }
  }

  // forced tangents: portals continue the grid street straight out
  const setTangent = (end: EdgeEnd, dx: number, dy: number) => {
    const e = end.edge;
    const p = end.end === 'a' ? e.line[0] : e.line[e.line.length - 1];
    p.tx = end.end === 'a' ? dx : -dx;
    p.ty = end.end === 'a' ? dy : -dy;
    end.dx = dx;
    end.dy = dy;
    end.angle = Math.atan2(dy, dx);
  };

  const junctions: JunctionGeom[] = [];
  for (const [id, raw] of nodes) {
    const ends = (endsAt.get(id) ?? []).sort((p, q) => p.angle - q.angle);
    const rank = ends.reduce((m, e) => Math.max(m, e.edge.spec.rank), 0);
    const j: JunctionGeom = { id, kind: 'junction', x: raw.x, y: raw.y, z: raw.z, ends, asphalt: [], outer: [], corners: [], signals: false, rank };
    if (raw.cell) {
      j.kind = 'cell';
      j.cell = raw.cell;
      for (const e of ends) e.trim = ROAD_CELL / 2;
    } else if (raw.portal) {
      j.kind = 'portal';
      const d = DIRS[raw.portal.dir];
      for (const e of ends) {
        if (e.edge.cell) continue;
        setTangent(e, d[0], d[1]);
        const swing = Math.max(...e.edge.spec.lanes.map((l) => Math.abs(l.off - l.dir * GRID_LANE)));
        const mouth = swing > 0.6 ? Math.min(8 + 2.2 * swing, e.edge.len * 0.45) : 0;
        if (e.end === 'a') e.edge.mouthA = mouth;
        else e.edge.mouthB = mouth;
      }
    } else if (raw.roundabout && raw.roundabout > 4) {
      j.kind = 'roundabout';
      const r = Math.max(RING_WIDTH + 3, raw.roundabout ?? ROUNDABOUT_RADIUS);
      const sw = ends.reduce((m, e) => Math.max(m, e.edge.spec.sidewalk), ends.length ? 0 : 2);
      j.ring = { r, island: r - RING_WIDTH, lane: r - RING_WIDTH / 2, outer: r + Math.max(sw, 0) };
      for (const e of ends) e.trim = Math.sqrt(Math.max(0, r * r - Math.max(e.aL, e.aR) ** 2)) + ROUND_FLARE + 1;
    } else if (ends.length === 0) {
      j.kind = 'lone';
    } else if (ends.length === 1) {
      j.kind = 'end';
    } else if (ends.length === 2 && wrap2pi(ends[1].angle - ends[0].angle - Math.PI + 0.45) < 0.9 && ends[0].edge.spec.left + ends[0].edge.spec.right === ends[1].edge.spec.left + ends[1].edge.spec.right) {
      j.kind = 'join';
    } else junctionTrims(raw, ends);
    junctions.push(j);
  }

  // joins: a shared (mitred) direction so both ribbons meet without a gap
  for (const j of junctions) {
    if (j.kind !== 'join') continue;
    const [p, q] = j.ends;
    const mx = p.dx - q.dx;
    const my = p.dy - q.dy;
    const l = Math.hypot(mx, my) || 1;
    setTangent(p, mx / l, my / l);
    setTangent(q, -mx / l, -my / l);
  }

  // trims (short edges between close junctions share their length)
  const jById = new Map(junctions.map((j) => [j.id, j]));
  for (const j of junctions) for (const e of j.ends) (e.end === 'a' ? (e.edge.trimA = e.trim) : (e.edge.trimB = e.trim));
  for (const e of edges) {
    const room = e.len - 0.2;
    if (e.trimA + e.trimB <= room) continue;
    const f = Math.max(0, room) / (e.trimA + e.trimB);
    e.trimA *= f;
    e.trimB *= f;
    for (const end of ['a', 'b'] as const) {
      const en = jById.get(end === 'a' ? e.a : e.b)?.ends.find((x) => x.edge === e && x.end === end);
      if (en) en.trim = end === 'a' ? e.trimA : e.trimB;
    }
  }
  settleHeights(edges, jById, new Set(roads.map(([i, j]) => cellKey(i, j))));

  // tapers: a ramp / one-way end lying on another road's asphalt merges into it (no kerb, no cap)
  const tapers: { j: JunctionGeom; host: EdgeGeom }[] = [];
  for (const j of junctions) {
    if (j.kind !== 'end') continue;
    const e = j.ends[0].edge;
    if (e.cell || !e.spec.oneWay) continue;
    for (const h of edges) {
      if (h === e || h.cell) continue;
      const pr = projectOnLine(h.line, j.x, j.y);
      if (pr.d > Math.max(h.spec.left, h.spec.right) + 0.5 || pr.s < 2 || pr.s > h.len - 2) continue;
      const hp = lineAt(h.line, pr.s);
      if (Math.abs(hp.z - j.z) > 0.5) continue;
      j.kind = 'taper';
      tapers.push({ j, host: h });
      break;
    }
  }

  // bodies: what is left of the centre lines between the junctions
  for (const e of edges) {
    e.body = cutLine(e.line, e.trimA, e.len - e.trimB);
    if (!e.elevated) continue;
    e.body[0].z = jById.get(e.a)!.z;
    e.body[e.body.length - 1].z = jById.get(e.b)!.z;
  }

  // outlines and signals
  for (const j of junctions) {
    if (j.kind === 'junction' || j.kind === 'end' || j.kind === 'roundabout' || (j.kind === 'lone' && j.ring)) outline(j);
    if (j.kind === 'junction' && j.ends.length >= 3) {
      const raw = nodes.get(j.id);
      const big = j.ends.some((e) => e.edge.kind === 'avenue' || e.edge.kind === 'ramp');
      j.signals = raw?.signals ?? big;
    }
  }

  const lanes = buildLanes(edges, junctions, tapers);
  const ped = buildPedNet(edges, junctions, roads, portals);

  let bounds: RoadGeometry['bounds'] = null;
  const grow = (x: number, y: number, r: number) => {
    if (!bounds) bounds = { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
    else {
      bounds.minX = Math.min(bounds.minX, x - r);
      bounds.minY = Math.min(bounds.minY, y - r);
      bounds.maxX = Math.max(bounds.maxX, x + r);
      bounds.maxY = Math.max(bounds.maxY, y + r);
    }
  };
  for (const e of edges) for (const p of e.line) grow(p.x, p.y, Math.max(e.spec.left, e.spec.right) + e.spec.sidewalk);
  for (const j of junctions) if (j.ring) grow(j.x, j.y, j.ring.outer);
  return { edges, edgeById, junctions, junctionById: jById, lanes, ped, portals, portalArms, bounds };
}

// ---- lanes ----------------------------------------------------------------------------------------

/** a lane of an edge: its line at the lane's offset, in the driving direction */
function lanePoints(e: EdgeGeom, ls: LaneSpec): number[] {
  const out: number[] = [];
  let pts = e.body;
  if (e.mouthA || e.mouthB) {
    // (fine steps where the lane swings out)
    const s0 = pts[0].s;
    const s1 = pts[pts.length - 1].s;
    const n = Math.max(1, Math.ceil((s1 - s0) / 2));
    pts = Array.from({ length: n + 1 }, (_, i) => lineAt(e.body, s0 + ((s1 - s0) * i) / n));
  }
  if (ls.dir === -1) pts = [...pts].reverse();
  for (const p of pts) {
    const t = Math.min(e.mouthA ? smooth(p.s / e.mouthA) : 1, e.mouthB ? smooth((e.len - p.s) / e.mouthB) : 1);
    const off = ls.off * t + ls.dir * GRID_LANE * (1 - t);
    out.push(p.x - p.ty * off, p.y + p.tx * off, p.z);
  }
  return out;
}

function cumOf(pts: number[]): number[] {
  const cum = [0];
  for (let i = 3; i < pts.length; i += 3) cum.push(cum[cum.length - 1] + Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]));
  return cum;
}

/** cubic Bézier between two lane points with headings (x, y, z flat) */
function linkCurve(p0: number[], h0: Vec2, p1: number[], h1: Vec2, straightness = 0.42): number[] {
  const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const k = d * straightness;
  const c = [
    { x: p0[0], y: p0[1] },
    { x: p0[0] + h0.x * k, y: p0[1] + h0.y * k },
    { x: p1[0] - h1.x * k, y: p1[1] - h1.y * k },
    { x: p1[0], y: p1[1] },
  ] as [Vec2, Vec2, Vec2, Vec2];
  const n = Math.max(2, Math.ceil(d / 1.2));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const q = bezierAt(c, t);
    out.push(q.x, q.y, p0[2] + (p1[2] - p0[2]) * t);
  }
  return out;
}

const head = (pts: number[], end: boolean): Vec2 => {
  const n = pts.length / 3;
  const [i, k] = end ? [n - 2, n - 1] : [0, 1];
  const dx = pts[k * 3] - pts[i * 3];
  const dy = pts[k * 3 + 1] - pts[i * 3 + 1];
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
};
const ptOf = (pts: number[], end: boolean): number[] => {
  const n = pts.length / 3;
  const i = end ? n - 1 : 0;
  return [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
};

function buildLanes(edges: EdgeGeom[], junctions: JunctionGeom[], tapers: { j: JunctionGeom; host: EdgeGeom }[]): Lane[] {
  const lanes: Lane[] = [];
  const add = (l: Omit<Lane, 'id' | 'cum' | 'len' | 'next' | 'prev'> & Partial<Pick<Lane, 'next'>>): Lane => {
    const cum = cumOf(l.pts);
    const lane: Lane = { ...l, id: lanes.length, cum, len: cum[cum.length - 1], next: l.next ?? [], prev: [] };
    lanes.push(lane);
    return lane;
  };
  // per edge end: lanes arriving at the node / leaving it, ordered from the right
  const incoming = new Map<string, Lane[]>();
  const outgoing = new Map<string, Lane[]>();
  const keyOf = (e: EdgeGeom, end: 'a' | 'b') => `${e.id}|${end}`;
  for (const e of edges) {
    if (e.body.length < 2) continue;
    const forward: Lane[] = [];
    const backward: Lane[] = [];
    // right-most first: forward lanes by decreasing offset (right of a→b), backward by increasing
    const specs = [...e.spec.lanes].sort((p, q) => (p.dir === 1 ? q.off - p.off : p.off - q.off));
    for (const ls of specs) {
      const lane = add({ pts: lanePoints(e, ls), speed: e.spec.speed, kind: 'road', edge: e.id });
      (ls.dir === 1 ? forward : backward).push(lane);
    }
    outgoing.set(keyOf(e, 'a'), forward);
    incoming.set(keyOf(e, 'b'), forward);
    outgoing.set(keyOf(e, 'b'), backward);
    incoming.set(keyOf(e, 'a'), backward);
  }
  const link = (from: Lane, to: Lane) => {
    if (!from.next.includes(to.id)) from.next.push(to.id);
  };

  for (const j of junctions) {
    const ends = j.ends;
    if (!ends.length) continue;
    const ins = ends.map((e) => incoming.get(keyOf(e.edge, e.end)) ?? []);
    const outs = ends.map((e) => outgoing.get(keyOf(e.edge, e.end)) ?? []);
    if (j.kind === 'join' || j.kind === 'portal') {
      // straight through: lane k to lane k
      for (let a = 0; a < ends.length; a++) {
        for (let b = 0; b < ends.length; b++) {
          if (a === b) continue;
          ins[a].forEach((l, k) => {
            const o = outs[b][Math.min(k, outs[b].length - 1)];
            if (o) link(l, o);
          });
        }
      }
      continue;
    }
    if (j.kind === 'taper') continue;
    if (j.kind === 'roundabout' && j.ring) {
      ringLanes(j, ins, outs, add, link);
      continue;
    }
    // plain junctions, grid cells, dead ends
    const signals = j.signals;

    const major = majorEnds(ends);
    for (let a = 0; a < ends.length; a++) {
      const ea = ends[a];
      if (!ins[a].length) continue;
      // heading into the node
      const hin = { x: -ea.dx, y: -ea.dy };
      for (let b = 0; b < ends.length; b++) {
        if (!outs[b].length) continue;
        if (a === b && ends.length > 1) continue;
        const eb = ends[b];
        let turn = Math.atan2(hin.x * eb.dy - hin.y * eb.dx, hin.x * eb.dx + hin.y * eb.dy);
        if (a === b) turn = Math.PI;
        const kind = turn > 0.5 ? 1 : turn < -0.5 ? -1 : 0;
        const pairs: [Lane, Lane][] = [];
        // (a bend of one street: every lane carries on)
        if (ends.length === 2 && a !== b) ins[a].forEach((l, k) => pairs.push([l, outs[b][Math.min(k, outs[b].length - 1)]]));
        else if (kind === 1) pairs.push([ins[a][0], outs[b][0]]);
        else if (kind === -1) pairs.push([ins[a][ins[a].length - 1], outs[b][outs[b].length - 1]]);
        else ins[a].forEach((l, k) => pairs.push([l, outs[b][Math.min(k, outs[b].length - 1)]]));
        for (const [li, lo] of pairs) {
          const p0 = ptOf(li.pts, true);
          const p1 = ptOf(lo.pts, false);
          let pts: number[];
          if (a === b) {
            // U-turn at a dead end: a half circle (turning left) into the cul-de-sac
            const mx = (p0[0] + p1[0]) / 2;
            const my = (p0[1] + p1[1]) / 2;
            const r = Math.max(1.2, Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) / 2);
            const c0 = Math.atan2(p0[1] - my, p0[0] - mx);
            pts = [];
            for (let k = 0; k <= 10; k++) {
              const ang = c0 - (Math.PI * k) / 10;
              pts.push(mx + Math.cos(ang) * r, my + Math.sin(ang) * r, j.z);
            }
          } else pts = linkCurve(p0, head(li.pts, true), p1, head(lo.pts, false), kind === 0 ? 0.33 : 0.5);
          let control: LaneControl | undefined;
          if (signals) control = { kind: 'signal', node: j.id, group: groupOf(j, ea) };
          else if (ends.length >= 3 && !major.has(ea)) control = { kind: 'stop', node: j.id };
          else if (ends.length >= 3 && kind === -1) control = { kind: 'yield', node: j.id };
          const l = add({ pts, speed: Math.min(li.speed, lo.speed, kind === 0 ? 99 : 5.5), kind: 'link', node: j.id, turn: kind, control, next: [lo.id] });
          link(li, l);
        }
      }
    }
  }

  // tapers: split the host lanes and link the ramps in / out
  for (const { j, host } of tapers) {
    const e = j.ends[0];
    const ramp = e.edge;
    // a ramp leaving here (its lanes start at this node) diverges, one ending here merges
    const leaving = outgoing.get(keyOf(ramp, e.end)) ?? [];
    const arriving = incoming.get(keyOf(ramp, e.end)) ?? [];
    const dir = leaving.length ? { x: e.dx, y: e.dy } : { x: -e.dx, y: -e.dy };
    // the host lane going the same way, nearest to the node
    let best: Lane | null = null;
    let bestD = Infinity;
    for (const l of lanes) {
      if (l.kind !== 'road' || l.edge !== host.id) continue;
      const n = l.pts.length / 3;
      let d = Infinity;
      let along = 0;
      for (let k = 0; k < n - 1; k++) {
        const dx = l.pts[k * 3 + 3] - l.pts[k * 3];
        const dy = l.pts[k * 3 + 4] - l.pts[k * 3 + 1];
        const dd = Math.hypot(l.pts[k * 3] - j.x, l.pts[k * 3 + 1] - j.y);
        if (dd < d) {
          d = dd;
          along = (dx * dir.x + dy * dir.y) / (Math.hypot(dx, dy) || 1);
        }
      }
      if (along > 0.6 && d < bestD) {
        bestD = d;
        best = l;
      }
    }
    if (!best) continue;
    const pr = projectLane(best, j.x, j.y);
    const LINK = 26;
    if (leaving.length) {
      const s = Math.max(1, pr.s - LINK);
      const piece = splitLane(lanes, best, s, add);
      const p0 = ptOf(piece.before.pts, true);
      const target = leaving[0];
      const p1 = ptOf(target.pts, false);
      const l = add({ pts: linkCurve(p0, head(piece.before.pts, true), p1, head(target.pts, false), 0.4), speed: Math.min(best.speed, target.speed), kind: 'link', node: j.id, turn: 1, next: [target.id] });
      link(piece.before, l);
    }
    if (arriving.length) {
      const s = Math.min(best.len - 1, pr.s + LINK);
      const piece = splitLane(lanes, best, s, add);
      const src = arriving[0];
      const p0 = ptOf(src.pts, true);
      const p1 = ptOf(piece.after.pts, false);
      const l = add({ pts: linkCurve(p0, head(src.pts, true), p1, head(piece.after.pts, false), 0.4), speed: Math.min(src.speed, best.speed), kind: 'link', node: j.id, turn: -1, next: [piece.after.id], control: { kind: 'yield', node: j.id, watch: [piece.before.id] } });
      link(src, l);
    }
  }

  for (const l of lanes) for (const n of l.next) lanes[n].prev.push(l.id);
  return lanes;
}

/**
 * The through road of a junction: the two ends of the highest rank that are the most nearly opposite
 * (the others stop and give way).
 */
export function majorEnds(ends: EdgeEnd[]): Set<EdgeEnd> {
  const top = Math.max(...ends.map((e) => e.edge.spec.rank));
  const best = ends.filter((e) => e.edge.spec.rank === top);
  if (best.length <= 2) return new Set(best);
  let pair: [EdgeEnd, EdgeEnd] = [best[0], best[1]];
  let score = Infinity;
  for (let a = 0; a < best.length; a++)
    for (let b = a + 1; b < best.length; b++) {
      const c = best[a].dx * best[b].dx + best[a].dy * best[b].dy;
      if (c < score) {
        score = c;
        pair = [best[a], best[b]];
      }
    }
  return new Set(pair);
}

/** arc length of the point of a lane nearest to (x, y) */
export function projectLane(l: Lane, x: number, y: number, from = 0, to = l.pts.length / 3 - 1): { s: number; d: number; k: number } {
  let best = { s: 0, d: Infinity, k: 0 };
  for (let k = Math.max(0, from); k < Math.min(l.pts.length / 3 - 1, to); k++) {
    const ax = l.pts[k * 3];
    const ay = l.pts[k * 3 + 1];
    const ux = l.pts[k * 3 + 3] - ax;
    const uy = l.pts[k * 3 + 4] - ay;
    const l2 = ux * ux + uy * uy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l2));
    const d = Math.hypot(x - ax - ux * t, y - ay - uy * t);
    if (d < best.d) best = { s: l.cum[k] + (l.cum[k + 1] - l.cum[k]) * t, d, k };
  }
  return best;
}

/** Point and heading on a lane at arc length s (clamped). */
export function laneAt(l: Lane, s: number, out: { x: number; y: number; z: number; hx: number; hy: number } = { x: 0, y: 0, z: 0, hx: 0, hy: 1 }) {
  const n = l.pts.length / 3;
  s = Math.max(0, Math.min(l.len, s));
  let k = 0;
  // (binary search: lanes may have hundreds of points)
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (l.cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  k = Math.min(lo, n - 2);
  const seg = l.cum[k + 1] - l.cum[k] || 1e-9;
  const f = Math.max(0, Math.min(1, (s - l.cum[k]) / seg));
  const p = l.pts;
  out.x = p[k * 3] + (p[k * 3 + 3] - p[k * 3]) * f;
  out.y = p[k * 3 + 1] + (p[k * 3 + 4] - p[k * 3 + 1]) * f;
  out.z = p[k * 3 + 2] + (p[k * 3 + 5] - p[k * 3 + 2]) * f;
  const hx = p[k * 3 + 3] - p[k * 3];
  const hy = p[k * 3 + 4] - p[k * 3 + 1];
  const hl = Math.hypot(hx, hy) || 1;
  out.hx = hx / hl;
  out.hy = hy / hl;
  return out;
}

/** Split a road lane at arc length s into two (links into / out of it are rewired). */
function splitLane(lanes: Lane[], l: Lane, s: number, add: (x: Omit<Lane, 'id' | 'cum' | 'len' | 'next' | 'prev'> & Partial<Pick<Lane, 'next'>>) => Lane): { before: Lane; after: Lane } {
  const n = l.pts.length / 3;
  const P = laneAt(l, s);
  const a: number[] = [];
  const b: number[] = [P.x, P.y, P.z];
  for (let k = 0; k < n; k++) {
    if (l.cum[k] < s - 0.05) a.push(l.pts[k * 3], l.pts[k * 3 + 1], l.pts[k * 3 + 2]);
    else if (l.cum[k] > s + 0.05) b.push(l.pts[k * 3], l.pts[k * 3 + 1], l.pts[k * 3 + 2]);
  }
  a.push(P.x, P.y, P.z);
  if (a.length < 6 || b.length < 6) return { before: l, after: l };
  // l keeps the first half (links into it stay valid); the new lane takes the rest and l's links out
  const after = add({ pts: b, speed: l.speed, kind: l.kind, edge: l.edge, next: l.next.slice() });
  l.pts = a;
  l.cum = cumOf(a);
  l.len = l.cum[l.cum.length - 1];
  l.next = [after.id];
  void lanes;
  return { before: l, after };
}

function ringLanes(
  j: JunctionGeom,
  ins: Lane[][],
  outs: Lane[][],
  add: (x: Omit<Lane, 'id' | 'cum' | 'len' | 'next' | 'prev'> & Partial<Pick<Lane, 'next'>>) => Lane,
  link: (a: Lane, b: Lane) => void,
): void {
  const ring = j.ring!;
  const R = ring.lane;
  const at = (a: number): number[] => [j.x + Math.cos(a) * R, j.y + Math.sin(a) * R, j.z];
  // traffic goes round with decreasing angle (counter-clockwise on the map): tangent (sin, −cos)
  const tangent = (a: number): Vec2 => ({ x: Math.sin(a), y: -Math.cos(a) });
  type Station = { a: number; kind: 'exit' | 'entry'; end: number };
  const stations: Station[] = [];
  j.ends.forEach((e, i) => {
    const alpha = Math.max(0.3, Math.min(1.0, (Math.max(e.aL, e.aR) + 2.5) / R));
    if (outs[i].length) stations.push({ a: wrap2pi(e.angle + alpha), kind: 'exit', end: i });
    if (ins[i].length) stations.push({ a: wrap2pi(e.angle - alpha), kind: 'entry', end: i });
  });
  if (!stations.length) {
    // a lonely roundabout: one closed ring
    const pts: number[] = [];
    for (let k = 0; k <= 36; k++) pts.push(...at(-(k / 36) * TAU));
    const l = add({ pts, speed: 6, kind: 'ring', node: j.id });
    l.next.push(l.id);
    return;
  }
  // in driving order: decreasing angle
  stations.sort((p, q) => q.a - p.a);
  const arcs: Lane[] = [];
  for (let k = 0; k < stations.length; k++) {
    const s0 = stations[k];
    const s1 = stations[(k + 1) % stations.length];
    let a1 = s1.a;
    while (a1 >= s0.a - 1e-6) a1 -= TAU;
    const sweep = s0.a - a1;
    const steps = Math.max(2, Math.ceil(sweep / 0.12));
    const pts: number[] = [];
    for (let i = 0; i <= steps; i++) pts.push(...at(s0.a - (sweep * i) / steps));
    arcs.push(add({ pts, speed: 6, kind: 'ring', node: j.id }));
  }
  for (let k = 0; k < arcs.length; k++) {
    const nextArc = arcs[(k + 1) % arcs.length];
    link(arcs[k], nextArc);
    const st = stations[(k + 1) % stations.length];
    if (st.kind === 'exit') {
      // leave the ring at this station into the edge's right-most outgoing lane
      const lo = outs[st.end][0];
      const p0 = at(st.a);
      const p1 = ptOf(lo.pts, false);
      const l = add({ pts: linkCurve(p0, tangent(st.a), p1, head(lo.pts, false), 0.5), speed: 6, kind: 'link', node: j.id, turn: 1, next: [lo.id] });
      link(arcs[k], l);
    } else {
      // join the ring here, giving way to the cars already on it
      const prevArc = arcs[k];
      const before = arcs[(k - 1 + arcs.length) % arcs.length];
      for (const li of ins[st.end]) {
        const p0 = ptOf(li.pts, true);
        const p1 = at(st.a);
        const l = add({
          pts: linkCurve(p0, head(li.pts, true), p1, tangent(st.a), 0.5),
          speed: 6,
          kind: 'link',
          node: j.id,
          turn: -1,
          next: [nextArc.id],
          control: { kind: 'ring', node: j.id, watch: [prevArc.id, before.id] },
        });
        link(li, l);
      }
    }
  }
}

// ---- pedestrians ----------------------------------------------------------------------------------

function buildPedNet(edges: EdgeGeom[], junctions: JunctionGeom[], roads: ReadonlyArray<[number, number]>, portals: Portal[]): PedNet {
  const pts: number[] = [];
  const adj: number[][] = [];
  const crossings = new Set<string>();
  const stripes = new Map<string, Crossing>();
  const index = new Map<string, number>();
  const node = (x: number, y: number, z: number): number => {
    const k = `${Math.round(x * 4)},${Math.round(y * 4)},${Math.round(z * 2)}`;
    let i = index.get(k);
    if (i === undefined) {
      i = adj.length;
      index.set(k, i);
      pts.push(x, y, z);
      adj.push([]);
    }
    return i;
  };
  const join = (a: number, b: number, cross = false, group?: number) => {
    if (a === b) return;
    if (!adj[a].includes(b)) adj[a].push(b);
    if (!adj[b].includes(a)) adj[b].push(a);
    if (cross) {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      crossings.add(key);
      stripes.set(key, crossingOf(pts, a, b, group));
    }
  };
  // sidewalks along the edges (both sides), a node every ~7 m
  const sideEnds = new Map<string, number>();
  for (const e of edges) {
    const sw = e.spec.sidewalk;
    if (sw <= 0 || e.body.length < 2 || e.cell) continue;
    for (const side of [1, -1]) {
      const off = side * ((side === 1 ? e.spec.right : e.spec.left) + sw / 2);
      let last = -1;
      let lastS = -Infinity;
      const body = e.body;
      for (let k = 0; k < body.length; k++) {
        const p = body[k];
        if (k > 0 && k < body.length - 1 && p.s - lastS < 7) continue;
        const i = node(p.x - p.ty * off, p.y + p.tx * off, p.z + 0.12);
        if (last >= 0) join(last, i);
        if (k === 0) sideEnds.set(`${e.id}|a|${side}`, i);
        if (k === body.length - 1) sideEnds.set(`${e.id}|b|${side}`, i);
        last = i;
        lastS = p.s;
      }
    }
  }
  // junction corners and crossings
  for (const j of junctions) {
    if (j.kind === 'cell') continue;
    if (j.kind === 'join' || j.kind === 'portal') continue;
    const n = j.ends.length;
    j.corners.forEach((c, ci) => {
      if (!c.walk || ci >= n) return;
      const e1 = j.ends[ci];
      const e2 = j.ends[(ci + 1) % n];
      // right side of e1's outgoing direction, left side of e2's
      const s1 = e1.end === 'a' ? 1 : -1;
      const s2 = e2.end === 'a' ? -1 : 1;
      const a = sideEnds.get(`${e1.edge.id}|${e1.end}|${s1}`);
      const b = sideEnds.get(`${e2.edge.id}|${e2.end}|${s2}`);
      const mid = c.kerb.map((p, k) => ({ x: (p.x + c.outer[k].x) / 2, y: (p.y + c.outer[k].y) / 2 }));
      let last = a ?? node(mid[0].x, mid[0].y, j.z + 0.12);
      for (let k = 1; k < mid.length - 1; k += 3) {
        const i = node(mid[k].x, mid[k].y, j.z + 0.12);
        join(last, i);
        last = i;
      }
      join(last, b ?? node(mid[mid.length - 1].x, mid[mid.length - 1].y, j.z + 0.12));
    });
    // a crossing over every arm of a real junction (the zebra is drawn there)
    if (j.kind === 'junction' && n >= 3) {
      for (const e of j.ends) {
        if (e.edge.spec.sidewalk <= 0) continue;
        const sR = e.end === 'a' ? 1 : -1;
        const a = sideEnds.get(`${e.edge.id}|${e.end}|${sR}`);
        const b = sideEnds.get(`${e.edge.id}|${e.end}|${-sR}`);
        if (a !== undefined && b !== undefined) join(a, b, true, j.signals ? groupOf(j, e) : undefined);
      }
    }
  }
  // grid cells: the four sidewalk corners of every cell, joined like the old neighbours' walks
  const set = new Set(roads.map(([i, j]) => cellKey(i, j)));
  const m = 1;
  const corner = (i: number, j: number, k: number): number => {
    const x0 = i * ROAD_CELL + m;
    const x1 = (i + 1) * ROAD_CELL - m;
    const y0 = j * ROAD_CELL + m;
    const y1 = (j + 1) * ROAD_CELL - m;
    const p = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ][k];
    return node(p[0], p[1], 0.12);
  };
  for (const [i, j] of roads) {
    for (let k = 0; k < 4; k++) join(corner(i, j, k), corner(i, j, (k + 1) % 4), true);
    if (set.has(cellKey(i + 1, j))) {
      join(corner(i, j, 1), corner(i + 1, j, 0));
      join(corner(i, j, 2), corner(i + 1, j, 3));
    }
    if (set.has(cellKey(i, j + 1))) {
      join(corner(i, j, 3), corner(i, j + 1, 0));
      join(corner(i, j, 2), corner(i, j + 1, 1));
    }
  }
  // portals: the cell's corners on that side lead onto the street's sidewalks
  for (const p of portals) {
    const corners = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ][p.dir];
    for (const k of corners) {
      const c = corner(p.i, p.j, k);
      // nearest sidewalk end of the street
      let best = -1;
      let bestD = 4;
      for (const [key, i] of sideEnds) {
        if (!key.includes('|')) continue;
        const d = Math.hypot(pts[i * 3] - pts[c * 3], pts[i * 3 + 1] - pts[c * 3 + 1]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) join(c, best);
    }
  }
  return { pts, adj, crossings, stripes };
}
