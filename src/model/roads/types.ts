import type { Vec2 } from '../types';

/**
 * Street network (optional `Site.streets`): free-form roads as a graph of nodes and edges. An edge is a
 * straight line or a Bézier curve (one control point = quadratic, two = cubic) between two nodes; nodes
 * where three or more edges meet become junctions (rounded kerbs, crossings, signs, traffic lights), a
 * node with `roundabout` becomes a roundabout, and a node raised with `z` lifts the roads onto bridges
 * (the edges climb smoothly from one node height to the other, piers and barriers appear by themselves).
 *
 * The older grid streets (`Site.roads`, 10 m cells) stay what they are; the road queries
 * (`model/roads/query.ts`) join both into one network for driving, walking and traffic. A network road
 * that starts at the middle of a grid street's open side (a "portal") continues that street.
 */
export type RoadKind = 'residential' | 'avenue' | 'highway' | 'oneway' | 'lane' | 'ramp';
/** `grid`: a run of grid cells (derived, never stored) */
export type AnyRoadKind = RoadKind | 'grid';

export interface StreetNode {
  id: string;
  x: number;
  y: number;
  /** height of the road surface above the ground (bridges, ramps); 0 = at grade */
  z?: number;
  /** a roundabout: outer radius of the circulating roadway, meters */
  roundabout?: number;
  /** traffic lights at this junction (by default only where an avenue meets another road) */
  signals?: boolean;
}

export interface StreetEdge {
  id: string;
  a: string;
  b: string;
  kind: RoadKind;
  /** Bézier control points: none = straight, c1 = quadratic, c1 + c2 = cubic */
  c1?: Vec2;
  c2?: Vec2;
  /** street name (Hebrew), shown to the player (deliveries, signs) */
  name?: string;
}

export interface StreetNetwork {
  nodes: StreetNode[];
  edges: StreetEdge[];
}

/** A traffic lane of a cross-section: offset from the centre line (+ = right of a→b), width, direction. */
export interface LaneSpec {
  off: number;
  w: number;
  /** 1 = drives a→b, −1 = b→a */
  dir: 1 | -1;
}

/** Cross-section and behaviour of a road kind. */
export interface RoadSpec {
  kind: AnyRoadKind;
  /** Hebrew name for the editor */
  name: string;
  lanes: LaneSpec[];
  /** asphalt reaches this far left / right of the centre line (a→b), shoulders included */
  left: number;
  right: number;
  /** central median (avenue: planted, highway: concrete barrier) */
  median?: { half: number; kind: 'grass' | 'barrier' };
  /** sidewalk width on both sides (0 = none) */
  sidewalk: number;
  /** what lines the asphalt: kerbs and sidewalks, a concrete barrier or a steel guardrail */
  edge: 'kerb' | 'barrier' | 'guardrail';
  /** cruising speed of the traffic, m/s */
  speed: number;
  /** centre marking of two-way roads (one-way: lane divider) */
  centre: 'dashed' | 'solid' | 'double' | 'none';
  /** solid edge lines along the asphalt */
  edgeLines: boolean;
  /** a street lamp every this many meters (0 = none) */
  lampEvery: number;
  oneWay: boolean;
  /** precedence at junctions (bigger wins): the smaller roads get stop signs */
  rank: number;
  /** kerb radius at junction corners */
  kerbRadius: number;
}

export const ASPHALT_Y = 0.035;
export const SIDEWALK_H = 0.12;
export const MARK_Y = 0.045;
/** the median / roundabout island kerb height */
export const ISLAND_H = 0.16;

const lane = (off: number, w: number, dir: 1 | -1): LaneSpec => ({ off, w, dir });

export const ROAD_SPECS: Record<AnyRoadKind, RoadSpec> = {
  residential: {
    kind: 'residential',
    name: 'רחוב שכונתי',
    lanes: [lane(1.5, 3, 1), lane(-1.5, 3, -1)],
    left: 3,
    right: 3,
    sidewalk: 2,
    edge: 'kerb',
    speed: 8,
    centre: 'dashed',
    edgeLines: false,
    lampEvery: 28,
    oneWay: false,
    rank: 2,
    kerbRadius: 3,
  },
  grid: {
    kind: 'grid',
    name: 'רחוב משבצות',
    lanes: [lane(1.5, 3, 1), lane(-1.5, 3, -1)],
    left: 3,
    right: 3,
    sidewalk: 2,
    edge: 'kerb',
    speed: 7,
    centre: 'dashed',
    edgeLines: false,
    lampEvery: 0,
    oneWay: false,
    rank: 2,
    kerbRadius: 2,
  },
  avenue: {
    kind: 'avenue',
    name: 'שדרה',
    lanes: [lane(3.125, 3.25, 1), lane(6.375, 3.25, 1), lane(-3.125, 3.25, -1), lane(-6.375, 3.25, -1)],
    left: 8.2,
    right: 8.2,
    median: { half: 1.5, kind: 'grass' },
    sidewalk: 3,
    edge: 'kerb',
    speed: 13.9, // 50 km/h, as its signs say
    centre: 'none',
    edgeLines: true,
    lampEvery: 32,
    oneWay: false,
    rank: 3,
    kerbRadius: 5,
  },
  highway: {
    kind: 'highway',
    name: 'כביש מהיר',
    lanes: [lane(3.1, 3.6, 1), lane(6.7, 3.6, 1), lane(-3.1, 3.6, -1), lane(-6.7, 3.6, -1)],
    left: 11,
    right: 11,
    median: { half: 0.5, kind: 'barrier' },
    sidewalk: 0,
    edge: 'guardrail',
    speed: 25, // 90 km/h, as its signs say
    centre: 'none',
    edgeLines: true,
    lampEvery: 48,
    oneWay: false,
    rank: 5,
    kerbRadius: 8,
  },
  oneway: {
    kind: 'oneway',
    name: 'רחוב חד־סטרי',
    lanes: [lane(-1.625, 3.25, 1), lane(1.625, 3.25, 1)],
    left: 3.25,
    right: 3.25,
    sidewalk: 2,
    edge: 'kerb',
    speed: 8,
    centre: 'dashed',
    edgeLines: false,
    lampEvery: 28,
    oneWay: true,
    rank: 2,
    kerbRadius: 3,
  },
  lane: {
    kind: 'lane',
    name: 'סמטה צרה',
    lanes: [lane(1.05, 2.1, 1), lane(-1.05, 2.1, -1)],
    left: 2.2,
    right: 2.2,
    sidewalk: 1.3,
    edge: 'kerb',
    speed: 5,
    centre: 'none',
    edgeLines: false,
    lampEvery: 24,
    oneWay: false,
    rank: 1,
    kerbRadius: 2,
  },
  ramp: {
    kind: 'ramp',
    name: 'מחלף / רמפה',
    lanes: [lane(0, 3.8, 1)],
    left: 3.2,
    right: 3.2,
    sidewalk: 0,
    edge: 'barrier',
    speed: 13,
    centre: 'none',
    edgeLines: true,
    lampEvery: 40,
    oneWay: true,
    rank: 4,
    kerbRadius: 6,
  },
};

/** the kinds the editor offers, in its order */
export const ROAD_KINDS: RoadKind[] = ['residential', 'avenue', 'oneway', 'lane', 'highway', 'ramp'];

/** Default outer radius of a roundabout's circulating roadway. */
export const ROUNDABOUT_RADIUS = 15;
/** Width of the circulating roadway of a roundabout. */
export const RING_WIDTH = 7;

/** Whether a value looks like a street network (loading files). */
export function isRoadKind(k: unknown): k is RoadKind {
  return typeof k === 'string' && (ROAD_KINDS as string[]).includes(k);
}

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const point = (v: unknown): Vec2 | undefined => {
  const p = v as Partial<Vec2> | null;
  return p && typeof p === 'object' && finite(p.x, -1e4, 1e4) && finite(p.y, -1e4, 1e4) ? { x: p.x, y: p.y } : undefined;
};

/**
 * A street network read from a file / storage, cleaned up: bad nodes and edges are dropped (edges whose
 * nodes are missing, unknown kinds, loops), numbers are clamped. Returns undefined when nothing is left.
 */
export function sanitizeStreets(raw: unknown): StreetNetwork | undefined {
  const r = raw as Partial<StreetNetwork> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.nodes) || !Array.isArray(r.edges)) return undefined;
  const nodes: StreetNode[] = [];
  const ids = new Set<string>();
  for (const v of r.nodes as unknown[]) {
    const n = v as Partial<StreetNode> | null;
    if (!n || typeof n.id !== 'string' || ids.has(n.id) || !point(n)) continue;
    const out: StreetNode = { id: n.id, x: n.x as number, y: n.y as number };
    if (finite(n.z, -2, 30) && n.z !== 0) out.z = n.z;
    if (finite(n.roundabout, 6, 60)) out.roundabout = n.roundabout;
    if (typeof n.signals === 'boolean') out.signals = n.signals;
    ids.add(n.id);
    nodes.push(out);
  }
  const edges: StreetEdge[] = [];
  const eids = new Set<string>();
  for (const v of r.edges as unknown[]) {
    const e = v as Partial<StreetEdge> | null;
    if (!e || typeof e.id !== 'string' || eids.has(e.id) || typeof e.a !== 'string' || typeof e.b !== 'string') continue;
    if (e.a === e.b || !ids.has(e.a) || !ids.has(e.b) || !ROAD_KINDS.includes(e.kind as RoadKind)) continue;
    const out: StreetEdge = { id: e.id, a: e.a, b: e.b, kind: e.kind as RoadKind };
    const c1 = point(e.c1);
    const c2 = point(e.c2);
    if (c1) out.c1 = c1;
    if (c1 && c2) out.c2 = c2;
    if (typeof e.name === 'string' && e.name.trim()) out.name = e.name.slice(0, 60);
    eids.add(e.id);
    edges.push(out);
  }
  if (!nodes.length) return undefined;
  return { nodes, edges };
}
