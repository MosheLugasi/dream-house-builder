import { newId, ROAD_CELL, type Vec2 } from '../types';
import { bezierAt, cubicOf } from './geometry';
import type { RoadKind, StreetEdge, StreetNetwork, StreetNode } from './types';

/**
 * Editing the street network (pure: functions take a network – an Immer draft in the store – and change
 * it in place). Used by the site editor's street tools (store/streetActions.ts).
 */

export const DEFAULT_ROUNDABOUT = 15;

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const nodeOf = (net: StreetNetwork, id: string) => net.nodes.find((n) => n.id === id);

/** the edges at a node */
export const edgesAt = (net: StreetNetwork, id: string): StreetEdge[] => net.edges.filter((e) => e.a === id || e.b === id);

/** the nearest node within `tol` meters */
export function nearestNode(net: StreetNetwork, p: Vec2, tol: number): StreetNode | null {
  let best: StreetNode | null = null;
  let bd = tol;
  for (const n of net.nodes) {
    const d = dist(n, p);
    if (d <= bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}

/** the curve of an edge as a cubic Bézier (straight and quadratic edges included) */
export function edgeCubic(net: StreetNetwork, e: StreetEdge): [Vec2, Vec2, Vec2, Vec2] | null {
  const a = nodeOf(net, e.a);
  const b = nodeOf(net, e.b);
  return a && b ? cubicOf(a, b, e) : null;
}

/** the nearest point on any edge within `tol`: edge, Bézier parameter, point, distance */
export function nearestEdge(net: StreetNetwork, p: Vec2, tol: number): { edge: StreetEdge; t: number; p: Vec2; d: number } | null {
  let best: { edge: StreetEdge; t: number; p: Vec2; d: number } | null = null;
  for (const e of net.edges) {
    const c = edgeCubic(net, e);
    if (!c) continue;
    // coarse samples, then a refinement around the best one
    let bt = 0;
    let bd = Infinity;
    const N = 48;
    for (let k = 0; k <= N; k++) {
      const d = dist(bezierAt(c, k / N), p);
      if (d < bd) {
        bd = d;
        bt = k / N;
      }
    }
    let lo = Math.max(0, bt - 1 / N);
    let hi = Math.min(1, bt + 1 / N);
    for (let it = 0; it < 18; it++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (dist(bezierAt(c, m1), p) < dist(bezierAt(c, m2), p)) hi = m2;
      else lo = m1;
    }
    const t = (lo + hi) / 2;
    const q = bezierAt(c, t);
    const d = dist(q, p);
    if (d <= tol && (!best || d < best.d)) best = { edge: e, t, p: q, d };
  }
  return best;
}

/**
 * The middle of an open side of a grid street cell near `p` (a street that starts there continues the
 * grid street), or null.
 */
export function portalNear(roads: ReadonlyArray<[number, number]>, p: Vec2, tol: number): Vec2 | null {
  const set = new Set(roads.map(([i, j]) => `${i},${j}`));
  const i = Math.floor(p.x / ROAD_CELL);
  const j = Math.floor(p.y / ROAD_CELL);
  let best: Vec2 | null = null;
  let bd = tol;
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      const ci = i + di;
      const cj = j + dj;
      if (!set.has(`${ci},${cj}`)) continue;
      const sides: Array<[number, number, Vec2]> = [
        [0, -1, { x: (ci + 0.5) * ROAD_CELL, y: cj * ROAD_CELL }],
        [1, 0, { x: (ci + 1) * ROAD_CELL, y: (cj + 0.5) * ROAD_CELL }],
        [0, 1, { x: (ci + 0.5) * ROAD_CELL, y: (cj + 1) * ROAD_CELL }],
        [-1, 0, { x: ci * ROAD_CELL, y: (cj + 0.5) * ROAD_CELL }],
      ];
      for (const [ox, oy, m] of sides) {
        if (set.has(`${ci + ox},${cj + oy}`)) continue;
        const d = dist(m, p);
        if (d <= bd) {
          bd = d;
          best = m;
        }
      }
    }
  }
  return best;
}

/** de Casteljau: the two halves of a cubic at t */
function splitCubic(c: [Vec2, Vec2, Vec2, Vec2], t: number): [[Vec2, Vec2, Vec2, Vec2], [Vec2, Vec2, Vec2, Vec2]] {
  const lerp = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [p0, p1, p2, p3] = c;
  const a = lerp(p0, p1);
  const b = lerp(p1, p2);
  const d = lerp(p2, p3);
  const e = lerp(a, b);
  const f = lerp(b, d);
  const m = lerp(e, f);
  return [
    [p0, a, e, m],
    [m, f, d, p3],
  ];
}

const round = (p: Vec2): Vec2 => ({ x: +p.x.toFixed(2), y: +p.y.toFixed(2) });
const straight = (c: [Vec2, Vec2, Vec2, Vec2]) => {
  const L = dist(c[0], c[3]) || 1;
  const off = (q: Vec2) => Math.abs((q.x - c[0].x) * (c[3].y - c[0].y) - (q.y - c[0].y) * (c[3].x - c[0].x)) / L;
  return off(c[1]) < 0.05 && off(c[2]) < 0.05;
};

/** Split an edge at Bézier parameter t: returns the new node's id (the two halves keep the curve). */
export function splitEdge(net: StreetNetwork, edgeId: string, t: number): string | null {
  const e = net.edges.find((x) => x.id === edgeId);
  const c = e && edgeCubic(net, e);
  if (!e || !c) return null;
  const [h1, h2] = splitCubic(c, Math.min(0.95, Math.max(0.05, t)));
  const a = nodeOf(net, e.a)!;
  const b = nodeOf(net, e.b)!;
  const z = ((a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t) || 0;
  const node: StreetNode = { id: newId('sn'), ...round(h1[3]) };
  if (Math.abs(z) > 0.05) node.z = +z.toFixed(2);
  net.nodes.push(node);
  const second: StreetEdge = { ...e, id: newId('se'), a: node.id, b: e.b };
  e.b = node.id;
  const curved = !!e.c1;
  delete e.c1;
  delete e.c2;
  delete second.c1;
  delete second.c2;
  if (curved && !straight(h1)) {
    e.c1 = round(h1[1]);
    e.c2 = round(h1[2]);
  }
  if (curved && !straight(h2)) {
    second.c1 = round(h2[1]);
    second.c2 = round(h2[2]);
  }
  net.edges.splice(net.edges.indexOf(e) + 1, 0, second);
  return node.id;
}

/** Add a node (rounded to centimetres). */
export function addNode(net: StreetNetwork, p: Vec2, extra: Partial<StreetNode> = {}): string {
  const node: StreetNode = { id: newId('sn'), ...round(p), ...extra };
  net.nodes.push(node);
  return node.id;
}

/** Add a straight edge between two nodes (null when it would be a loop or a duplicate). */
export function addEdge(net: StreetNetwork, a: string, b: string, kind: RoadKind, name?: string): string | null {
  if (a === b || net.edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))) return null;
  const e: StreetEdge = { id: newId('se'), a, b, kind };
  if (name) e.name = name;
  net.edges.push(e);
  return e.id;
}

/**
 * Smooth the joint at a node between two edges (Catmull–Rom style): both edges get handles along the
 * common tangent, a third of their length long. Edges that meet at a sharp angle (> 75°) stay as drawn.
 */
export function smoothJoint(net: StreetNetwork, nodeId: string, e1Id: string, e2Id: string): void {
  const n = nodeOf(net, nodeId);
  const e1 = net.edges.find((e) => e.id === e1Id);
  const e2 = net.edges.find((e) => e.id === e2Id);
  if (!n || !e1 || !e2) return;
  const far1 = nodeOf(net, e1.a === nodeId ? e1.b : e1.a);
  const far2 = nodeOf(net, e2.a === nodeId ? e2.b : e2.a);
  if (!far1 || !far2) return;
  const u1 = { x: n.x - far1.x, y: n.y - far1.y };
  const u2 = { x: far2.x - n.x, y: far2.y - n.y };
  const l1 = Math.hypot(u1.x, u1.y);
  const l2 = Math.hypot(u2.x, u2.y);
  if (l1 < 1 || l2 < 1) return;
  const cos = (u1.x * u2.x + u1.y * u2.y) / (l1 * l2);
  if (cos < Math.cos((75 * Math.PI) / 180)) return;
  // the tangent through the node
  let tx = u1.x / l1 + u2.x / l2;
  let ty = u1.y / l1 + u2.y / l2;
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  const handle = (e: StreetEdge, far: StreetNode, len: number, sign: number) => {
    // the handle at the node and (if none yet) a straight one at the far end
    const atNode = round({ x: n.x + tx * len * sign, y: n.y + ty * len * sign });
    const c = edgeCubic(net, e)!;
    const nodeIsA = e.a === nodeId;
    const farHandle = round(nodeIsA ? c[2] : c[1]);
    const keepFar = e.c2 ? farHandle : round({ x: far.x + (n.x - far.x) / 3, y: far.y + (n.y - far.y) / 3 });
    if (nodeIsA) {
      e.c1 = atNode;
      e.c2 = keepFar;
    } else {
      e.c1 = keepFar;
      e.c2 = atNode;
    }
  };
  handle(e1, far1, l1 / 3, -1);
  handle(e2, far2, l2 / 3, 1);
}

/** Bend an edge so that its middle passes through `h` (a quadratic curve; near the chord: straight). */
export function bendEdge(net: StreetNetwork, edgeId: string, h: Vec2): void {
  const e = net.edges.find((x) => x.id === edgeId);
  if (!e) return;
  const a = nodeOf(net, e.a);
  const b = nodeOf(net, e.b);
  if (!a || !b) return;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  delete e.c2;
  if (dist(mid, h) < 0.4) {
    delete e.c1;
    return;
  }
  e.c1 = round({ x: 2 * h.x - mid.x, y: 2 * h.y - mid.y });
}

/** The way out of a grid street at one of its open ends (see `portalNear`); null when there is none there. */
export function portalOut(roads: ReadonlyArray<[number, number]>, at: Vec2): Vec2 | null {
  const set = new Set(roads.map(([i, j]) => `${i},${j}`));
  const cellAt = (x: number, y: number) => set.has(`${Math.floor(x / ROAD_CELL)},${Math.floor(y / ROAD_CELL)}`);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (cellAt(at.x - dx * 5, at.y - dy * 5) && !cellAt(at.x + dx * 5, at.y + dy * 5) && Math.abs(((dx ? at.x : at.y) / ROAD_CELL) % 1) < 1e-6) return { x: dx, y: dy };
  }
  return null;
}

/**
 * A new street that leaves (or reaches) a grid street at an open side goes straight out of it and then
 * curves to where it is going: without this it would turn on the spot, sharper than a car can.
 */
export function squareToGrid(net: StreetNetwork, edgeId: string, roads: ReadonlyArray<[number, number]>): void {
  const e = net.edges.find((x) => x.id === edgeId);
  const a = e && nodeOf(net, e.a);
  const b = e && nodeOf(net, e.b);
  if (!e || !a || !b || e.c1 || e.c2) return;
  const len = dist(a, b);
  const side = (n: StreetNode, far: StreetNode): Vec2 | null => {
    const out = portalOut(roads, n);
    // (straight on already: it stays a straight line)
    if (!out || (out.x * (far.x - n.x) + out.y * (far.y - n.y)) / len > 0.998) return null;
    const r = Math.min(len * 0.42, 32);
    return { x: n.x + out.x * r, y: n.y + out.y * r };
  };
  const c1 = side(a, b);
  const c2 = side(b, a);
  if (!c1 && !c2) return;
  e.c1 = round(c1 ?? { x: a.x + (c2!.x - a.x) / 3, y: a.y + (c2!.y - a.y) / 3 });
  e.c2 = round(c2 ?? { x: b.x + (c1!.x - b.x) / 3, y: b.y + (c1!.y - b.y) / 3 });
}

/** the middle of an edge's curve (its bend handle) */
export function edgeMiddle(net: StreetNetwork, e: StreetEdge): Vec2 | null {
  const c = edgeCubic(net, e);
  return c ? bezierAt(c, 0.5) : null;
}

/** Move a node; the handles of its edges move along so the curves keep their shape. */
export function moveNode(net: StreetNetwork, nodeId: string, p: Vec2): void {
  const n = nodeOf(net, nodeId);
  if (!n) return;
  const dx = p.x - n.x;
  const dy = p.y - n.y;
  n.x = +p.x.toFixed(2);
  n.y = +p.y.toFixed(2);
  for (const e of edgesAt(net, nodeId)) {
    if (!e.c1) continue;
    if (!e.c2) {
      // quadratic: half the move keeps the bend
      e.c1 = round({ x: e.c1.x + dx / 2, y: e.c1.y + dy / 2 });
    } else if (e.a === nodeId) e.c1 = round({ x: e.c1.x + dx, y: e.c1.y + dy });
    else e.c2 = round({ x: e.c2.x + dx, y: e.c2.y + dy });
  }
}

/** Remove an edge, and the nodes it leaves alone. */
export function removeEdge(net: StreetNetwork, edgeId: string): void {
  const e = net.edges.find((x) => x.id === edgeId);
  if (!e) return;
  net.edges = net.edges.filter((x) => x !== e);
  for (const id of [e.a, e.b]) if (!edgesAt(net, id).length) net.nodes = net.nodes.filter((n) => n.id !== id);
}

/** Roundabout on / off at a node. */
export function toggleRoundabout(net: StreetNetwork, nodeId: string, radius = DEFAULT_ROUNDABOUT): void {
  const n = nodeOf(net, nodeId);
  if (!n) return;
  if (n.roundabout) delete n.roundabout;
  else n.roundabout = radius;
}

/** Turn an edge round (one-way streets drive a → b). */
export function reverseEdge(net: StreetNetwork, edgeId: string): void {
  const e = net.edges.find((x) => x.id === edgeId);
  if (!e) return;
  [e.a, e.b] = [e.b, e.a];
  if (e.c1 && e.c2) [e.c1, e.c2] = [e.c2, e.c1];
}
