import type { Vec2 } from '../types';
import type { StreetEdge, StreetNetwork, StreetNode } from '../roads/types';
import type { RoadGeometry } from '../roads/geometry';
import type { CityZone, ZoneKind } from './zones';

/**
 * The sample city around the old neighbourhood (the grid streets at x −120…130, y −120…160):
 *
 *  - a ring highway (rounded rectangle, 2×2 lanes, guardrails) that climbs onto a bridge over the main
 *    road into town, with a diamond interchange: exit / entry ramps peel off the highway and meet the
 *    main road at two signalised junctions on either side of the bridge;
 *  - four avenues (2×2 lanes, palm-lined median) round the old neighbourhood, with roundabouts and
 *    signalised junctions at the corners;
 *  - streets that continue the old grid streets out of town ("portals"), a one-way street, winding
 *    residential streets and a narrow lane in the west, industrial dead-end streets, a park lane;
 *  - districts (city zones) between them: downtown, commercial, apartments, residential, industrial,
 *    civic, parks and parking – filled by `fillZone` (model/city/fill.ts).
 *
 * Plan coordinates: x east, y south (meters). `k` = Bézier handle length of a quarter circle.
 */

const K = 0.5523;
const R = 120;

const node = (id: string, x: number, y: number, extra: Partial<StreetNode> = {}): StreetNode => ({ id, x, y, ...extra });
const edge = (id: string, a: string, b: string, kind: StreetEdge['kind'], name?: string, c1?: Vec2, c2?: Vec2): StreetEdge => ({
  id,
  a,
  b,
  kind,
  ...(c1 ? { c1 } : {}),
  ...(c2 ? { c2 } : {}),
  ...(name ? { name } : {}),
});

/** the ring highway's box and the bridge's height */
export const RING = { left: -440, right: 410, top: -330, bottom: 380, bridge: 7.2 } as const;

export function cityStreets(): StreetNetwork {
  const { left: L, right: Rt, top: T, bottom: B, bridge: Z } = RING;
  const ring = 'כביש הטבעת';
  const nodes: StreetNode[] = [
    // Carry through traffic over the two airport roads. Clear spans over
    // the paths and sidewalks keep the highway and approach lanes independent.
    node('c-E-n', Rt, 23, { z: Z }), node('c-E-s', Rt, 67, { z: Z }),
    node('c-W-n', L, 23, { z: Z }), node('c-W-s', L, 67, { z: Z }),
    node('c-east-terminal', Rt + 47, 45), node('c-west-terminal', L - 27, 45),
    // ring highway
    node('c-rN1', L + R, T),
    node('c-rN2', Rt - R, T),
    node('c-rE1', Rt, T + R),
    node('c-rE2', Rt, B - R),
    node('c-rS1', Rt - R, B),
    node('c-rS2', 175, B),
    node('c-rS3', 65, B, { z: Z }),
    node('c-rS4', -55, B, { z: Z }),
    node('c-rS5', -165, B),
    node('c-rS6', L + R, B),
    node('c-rW1', L, B - R),
    node('c-rW2', L, T + R),
    // interchange: ramp ends on the highway (tapers) and the two junctions on the main road
    node('c-tE1', -250, B + 6.7),
    node('c-tE2', 260, B + 6.7),
    node('c-tW1', 260, B - 6.7),
    node('c-tW2', -250, B - 6.7),
    node('c-NT', 5, 318),
    node('c-ST', 5, 440),
    node('c-sST', 5, 470),
    // avenues
    node('c-NW', -330, -210),
    node('c-RN', 5, -210, { roundabout: 18 }),
    node('c-NE', 260, -210, { roundabout: 18 }),
    node('c-SW', -330, 250, { roundabout: 18 }),
    node('c-RS', 5, 250, { roundabout: 18 }),
    node('c-SE', 260, 250),
    node('c-J1', 260, -55),
    node('c-J2', 260, 45),
    node('c-J3', 260, 155),
    node('c-K1', -330, -110),
    node('c-K2', -330, 45),
    node('c-K3', -225, 250),
    // the old grid streets carried on out of town (portals: middle of an open cell side)
    node('c-pN', 5, -120),
    node('c-pS', 5, 160),
    node('c-pE1', 130, -55),
    node('c-pE2', 130, 45),
    node('c-pE3', 130, 155),
    node('c-pW1', -120, -55),
    node('c-pW2', -120, 45),
    node('c-pW3', -120, 155),
    // the west: winding streets
    node('c-W1m', -225, -72),
    node('c-W2m', -225, 45),
    // dead ends
    node('c-nNW', -330, -290),
    node('c-nNE', 260, -290),
    node('c-eSE', 362, 250),
    node('c-wSW', -405, 250),
    node('c-park', 70, -300),
  ];
  const k = K * R;
  const edges: StreetEdge[] = [
    // ring highway (clockwise on the map), corners as quarter circles
    edge('c-h1', 'c-rN1', 'c-rN2', 'highway', ring),
    edge('c-h2', 'c-rN2', 'c-rE1', 'highway', ring, { x: Rt - R + k, y: T }, { x: Rt, y: T + R - k }),
    edge('c-h3', 'c-rE1', 'c-E-n', 'highway', ring),
    edge('c-East-span','c-E-n','c-E-s','highway',ring),
    edge('c-East-descent','c-E-s','c-rE2','highway',ring),
    edge('c-air-e','c-J2','c-east-terminal','residential','דרך שדה התעופה המזרחי'),
    edge('c-h4', 'c-rE2', 'c-rS1', 'highway', ring, { x: Rt, y: B - R + k }, { x: Rt - R + k, y: B }),
    edge('c-h5', 'c-rS1', 'c-rS2', 'highway', ring),
    edge('c-h6', 'c-rS2', 'c-rS3', 'highway', ring),
    edge('c-h7', 'c-rS3', 'c-rS4', 'highway', ring),
    edge('c-h8', 'c-rS4', 'c-rS5', 'highway', ring),
    edge('c-h9', 'c-rS5', 'c-rS6', 'highway', ring),
    edge('c-h10', 'c-rS6', 'c-rW1', 'highway', ring, { x: L + R - k, y: B }, { x: L, y: B - R + k }),
    edge('c-h11', 'c-rW1', 'c-W-s', 'highway', ring),
    edge('c-West-span','c-W-s','c-W-n','highway',ring),
    edge('c-West-descent','c-W-n','c-rW2','highway',ring),
    edge('c-air-w','c-K2','c-west-terminal','residential','דרך שדה התעופה המערבי'),
    edge('c-h12', 'c-rW2', 'c-rN1', 'highway', ring, { x: L, y: T + R - k }, { x: L + R - k, y: T }),
    // diamond interchange ramps
    edge('c-xE', 'c-tE1', 'c-ST', 'ramp', 'מרכז העיר', { x: -165, y: B + 7 }, { x: -70, y: 440 }),
    edge('c-nE', 'c-ST', 'c-tE2', 'ramp', 'כניסה לכביש הטבעת', { x: 80, y: 440 }, { x: 175, y: B + 7 }),
    edge('c-xW', 'c-tW1', 'c-NT', 'ramp', 'מרכז העיר', { x: 175, y: B - 7 }, { x: 80, y: 318 }),
    edge('c-nW', 'c-NT', 'c-tW2', 'ramp', 'כניסה לכביש הטבעת', { x: -70, y: 318 }, { x: -165, y: B - 7 }),
    // the main road into town, under the bridge
    edge('c-m1', 'c-RS', 'c-NT', 'avenue', 'דרך המחלף'),
    edge('c-m2', 'c-NT', 'c-ST', 'avenue', 'דרך המחלף'),
    edge('c-m3', 'c-ST', 'c-sST', 'residential', 'רחוב החניון'),
    // avenues round the old town
    edge('c-a1', 'c-NW', 'c-RN', 'avenue', 'שדרות הדקלים'),
    edge('c-a2', 'c-RN', 'c-NE', 'avenue', 'שדרות הדקלים'),
    edge('c-a3', 'c-NE', 'c-J1', 'avenue', 'דרך השלום'),
    edge('c-a4', 'c-J1', 'c-J2', 'avenue', 'דרך השלום'),
    edge('c-a5', 'c-J2', 'c-J3', 'avenue', 'דרך השלום'),
    edge('c-a6', 'c-J3', 'c-SE', 'avenue', 'דרך השלום'),
    edge('c-a7', 'c-SE', 'c-RS', 'avenue', 'שדרות הנשיאים'),
    edge('c-a8', 'c-RS', 'c-K3', 'avenue', 'שדרות הנשיאים'),
    edge('c-a9', 'c-K3', 'c-SW', 'avenue', 'שדרות הנשיאים'),
    edge('c-a10', 'c-SW', 'c-K2', 'avenue', 'דרך הגנים'),
    edge('c-a11', 'c-K2', 'c-K1', 'avenue', 'דרך הגנים'),
    edge('c-a12', 'c-K1', 'c-NW', 'avenue', 'דרך הגנים'),
    // the old streets carried on (with the names the grid streets have: delivery/logic.ts#streetName)
    edge('c-s1', 'c-pN', 'c-RN', 'residential', 'שדרות הורד'),
    edge('c-s2', 'c-pS', 'c-RS', 'residential', 'שדרות הורד'),
    edge('c-s3', 'c-pE1', 'c-J1', 'residential', 'רחוב הרימון'),
    edge('c-s4', 'c-pE2', 'c-J2', 'oneway', 'רחוב השקד'),
    edge('c-s5', 'c-pE3', 'c-J3', 'residential', 'רחוב הברוש'),
    // the west: winding streets and a lane
    edge('c-w1', 'c-pW1', 'c-W1m', 'residential', 'רחוב הרימון', { x: -165, y: -52 }, { x: -195, y: -66 }),
    edge('c-w2', 'c-W1m', 'c-K1', 'residential', 'רחוב הרימון', { x: -262, y: -80 }, { x: -292, y: -112 }),
    edge('c-w3', 'c-pW2', 'c-W2m', 'residential', 'רחוב השקד', { x: -160, y: 20 }, { x: -190, y: 70 }),
    edge('c-w4', 'c-W2m', 'c-K2', 'residential', 'רחוב השקד', { x: -262, y: 60 }, { x: -298, y: 35 }),
    edge('c-w5', 'c-W1m', 'c-W2m', 'lane', 'סמטת הכרמל', { x: -240, y: -30 }, { x: -210, y: 5 }),
    edge('c-w6', 'c-pW3', 'c-K3', 'residential', 'רחוב הברוש', { x: -190, y: 150 }, { x: -225, y: 195 }),
    // dead-end streets
    edge('c-d1', 'c-NW', 'c-nNW', 'residential', 'רחוב היוצרים'),
    edge('c-d2', 'c-NE', 'c-nNE', 'residential', 'רחוב המלאכה'),
    edge('c-d3', 'c-SE', 'c-eSE', 'residential', 'רחוב המסחר'),
    edge('c-d4', 'c-SW', 'c-wSW', 'residential', 'רחוב הערבה'),
    edge('c-d5', 'c-RN', 'c-park', 'lane', 'שביל הפארק', { x: 20, y: -255 }, { x: 70, y: -255 }),
  ];
  return { nodes, edges };
}

// ---- zones ---------------------------------------------------------------------------------------

/** one side of a block: an edge's side (+1 right of a→b, −1 left) or plain points */
type Side = { e: string; s: 1 | -1 } | { pts: Vec2[] };
interface ZoneSpec {
  id: string;
  kind: ZoneKind;
  sides: Side[];
}

/** extra room between a zone and a sidewalk / barrier */
const MARGIN = 1.2;
const P = (x: number, y: number): Vec2 => ({ x, y });
/** the old neighbourhood (and a margin): zones stay out */
export const OLD_TOWN = { x0: -121.5, y0: -121.5, x1: 131.5, y1: 161.5 } as const;
const O = OLD_TOWN;

/*
 * Every zone is walked round with the zone on the right-hand side (plan coordinates: right of a
 * direction (dx, dy) is (−dy, dx)); a street side `s: 1` (the zone right of a → b) is followed a → b,
 * `s: −1` b → a. Plain point runs are listed in the same sense and must cross the street lines next to
 * them (the lines are cut where neighbours cross).
 */
const ZONES: ZoneSpec[] = [
  // north of the old town, between it and the north avenue
  { id: 'city-n1', kind: 'apartments', sides: [{ e: 'c-a1', s: 1 }, { e: 'c-s1', s: -1 }, { pts: [P(10, O.y0), P(O.x0, O.y0), P(O.x0, -260)] }] },
  { id: 'city-n2', kind: 'commercial', sides: [{ e: 'c-a2', s: 1 }, { pts: [P(O.x1, -260), P(O.x1, O.y0), P(-10, O.y0)] }, { e: 'c-s1', s: 1 }] },
  // the west: around the winding streets
  { id: 'city-w1', kind: 'residential', sides: [{ e: 'c-a1', s: 1 }, { pts: [P(O.x0, -260), P(O.x0, -40)] }, { e: 'c-w1', s: 1 }, { e: 'c-w2', s: 1 }, { e: 'c-a12', s: 1 }] },
  { id: 'city-w2', kind: 'residential', sides: [{ e: 'c-w2', s: -1 }, { e: 'c-w5', s: 1 }, { e: 'c-w4', s: 1 }, { e: 'c-a11', s: 1 }] },
  { id: 'city-w3', kind: 'park', sides: [{ e: 'c-w1', s: -1 }, { pts: [P(O.x0, -80), P(O.x0, 70)] }, { e: 'c-w3', s: 1 }, { e: 'c-w5', s: -1 }] },
  { id: 'city-w4', kind: 'residential', sides: [{ e: 'c-w3', s: -1 }, { pts: [P(O.x0, 30), P(O.x0, 175)] }, { e: 'c-w6', s: 1 }, { e: 'c-a9', s: 1 }, { e: 'c-a10', s: 1 }, { e: 'c-w4', s: -1 }] },
  { id: 'city-w5', kind: 'civic', sides: [{ e: 'c-w6', s: -1 }, { pts: [P(-130, O.y1), P(10, O.y1)] }, { e: 'c-s2', s: 1 }, { e: 'c-a8', s: 1 }] },
  // east of the old town: downtown between it and the east avenue
  { id: 'city-d1', kind: 'downtown', sides: [{ e: 'c-a2', s: 1 }, { e: 'c-a3', s: 1 }, { e: 'c-s3', s: -1 }, { pts: [P(O.x1, -40), P(O.x1, -260)] }] },
  { id: 'city-d2', kind: 'commercial', sides: [{ e: 'c-s3', s: 1 }, { e: 'c-a4', s: 1 }, { e: 'c-s4', s: -1 }, { pts: [P(O.x1, 60), P(O.x1, -70)] }] },
  { id: 'city-d3', kind: 'downtown', sides: [{ e: 'c-s4', s: 1 }, { e: 'c-a5', s: 1 }, { e: 'c-s5', s: -1 }, { pts: [P(O.x1, 170), P(O.x1, 30)] }] },
  { id: 'city-d4', kind: 'apartments', sides: [{ e: 'c-s5', s: 1 }, { e: 'c-a6', s: 1 }, { e: 'c-a7', s: 1 }, { e: 'c-s2', s: -1 }, { pts: [P(-10, O.y1), P(O.x1, O.y1), P(O.x1, 150)] }] },
  // beyond the east avenue
  { id: 'city-e1', kind: 'civic', sides: [{ e: 'c-a3', s: -1 }, { pts: [P(250, -200), P(330, -200), P(390, -170), P(390, -58), P(250, -58)] }] },
  { id: 'city-e2', kind: 'apartments', sides: [{ e: 'c-a4', s: -1 }, { pts: [P(250, -52), P(390, -52), P(390, 38), P(250, 38)] }] },
  { id: 'city-e2s', kind: 'apartments', sides: [{ e: 'c-a5', s: -1 }, { pts: [P(250, 52), P(390, 52), P(390, 150), P(250, 150)] }] },
  { id: 'city-e3', kind: 'commercial', sides: [{ e: 'c-a6', s: -1 }, { pts: [P(250, 155), P(390, 155), P(390, 260)] }, { e: 'c-d3', s: -1 }] },
  { id: 'city-e4', kind: 'parking', sides: [{ e: 'c-d3', s: 1 }, { pts: [P(380, 240), P(380, 290), P(300, 325), P(272.4, 325), P(272.4, 240)] }] },
  // north of the north avenue: industry and a park
  { id: 'city-i1', kind: 'industrial', sides: [{ e: 'c-a1', s: -1 }, { e: 'c-d1', s: 1 }, { pts: [P(-350, -306), P(-110, -306), P(-110, -200)] }] },
  { id: 'city-i2', kind: 'park', sides: [{ pts: [P(-100, -200), P(-100, -306), P(80, -306)] }, { e: 'c-d5', s: -1 }, { e: 'c-a1', s: -1 }] },
  { id: 'city-i3', kind: 'parking', sides: [{ e: 'c-d5', s: 1 }, { pts: [P(60, -306), P(120, -306), P(120, -200)] }, { e: 'c-a2', s: -1 }] },
  { id: 'city-i4', kind: 'industrial', sides: [{ pts: [P(130, -200), P(130, -306), P(270, -306)] }, { e: 'c-d2', s: -1 }, { e: 'c-a2', s: -1 }] },
  // west of the west avenue: a long park
  { id: 'city-p1', kind: 'park', sides: [{ e: 'c-a12', s: -1 }, { e: 'c-a11', s: -1 }, { pts: [P(-300, 38), P(-420, 38), P(-420, -195), P(-300, -195)] }] },
  { id: 'city-p1s', kind: 'park', sides: [{ e: 'c-a10', s: -1 }, { e: 'c-d4', s: 1 }, { pts: [P(-420, 270), P(-420, 52), P(-300, 52)] }] },
  // south of the south avenue (north of the ramps)
  { id: 'city-s1', kind: 'apartments', sides: [{ e: 'c-a9', s: -1 }, { e: 'c-a8', s: -1 }, { e: 'c-m1', s: 1 }, { pts: [P(10, 298), P(-150, 330), P(-300, 330), P(-300, 230)] }] },
  { id: 'city-s2', kind: 'commercial', sides: [{ e: 'c-m1', s: -1 }, { e: 'c-a7', s: -1 }, { pts: [P(262, 230), P(262, 310), P(180, 330), P(0, 298)] }] },
  // beyond the highway
  { id: 'city-f1', kind: 'park', sides: [{ pts: [P(270, -350), P(-300, -350), P(-300, -455), P(270, -455)] }] },
  { id: 'city-f2', kind: 'parking', sides: [{ e: 'c-xE', s: 1 }, { e: 'c-m3', s: 1 }, { pts: [P(10, 476), P(-110, 476), P(-110, 380)] }] },
  { id: 'city-f3', kind: 'park', sides: [{ e: 'c-m3', s: -1 }, { e: 'c-nE', s: 1 }, { pts: [P(130, 380), P(130, 476), P(-10, 476)] }] },
];

const offsetOf = (g: RoadGeometry, id: string, side: 1 | -1): number => {
  const e = g.edgeById.get(id)!;
  const sp = e.spec;
  const extra = sp.edge === 'kerb' ? 0 : 0.6;
  return side * ((side > 0 ? sp.right : sp.left) + sp.sidewalk + extra + MARGIN);
};

/** first crossing of polyline a (from its end backwards) with polyline b (from its start): indices + point */
function crossing(a: Vec2[], b: Vec2[]): { i: number; j: number; p: Vec2 } | null {
  for (let i = a.length - 2; i >= 0; i--) {
    for (let j = 0; j < b.length - 1; j++) {
      const p = a[i];
      const r = { x: a[i + 1].x - p.x, y: a[i + 1].y - p.y };
      const q = b[j];
      const s = { x: b[j + 1].x - q.x, y: b[j + 1].y - q.y };
      const den = r.x * s.y - r.y * s.x;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / den;
      const u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { i, j, p: { x: p.x + r.x * t, y: p.y + r.y * t } };
    }
  }
  return null;
}

/** Douglas–Peucker: the polyline's points that keep it within `tol` meters */
function simplify(pts: Vec2[], tol: number): Vec2[] {
  if (pts.length < 3) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  let worst = -1;
  let wi = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const d = L < 1e-6 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L;
    if (d > worst) {
      worst = d;
      wi = i;
    }
  }
  if (worst <= tol) return [a, b];
  return [...simplify(pts.slice(0, wi + 1), tol).slice(0, -1), ...simplify(pts.slice(wi), tol)];
}

/** Build the zones' polygons from the computed street geometry. */
export function cityZones(g: RoadGeometry): CityZone[] {
  const out: CityZone[] = [];
  ZONES.forEach((z, zi) => {
    // each side as a polyline (+ whether it faces a street)
    const parts: { pts: Vec2[]; street: boolean }[] = [];
    for (const s of z.sides) {
      if ('pts' in s) {
        parts.push({ pts: s.pts.map((p) => ({ ...p })), street: false });
        continue;
      }
      const e = g.edgeById.get(s.e);
      if (!e) continue;
      const off = offsetOf(g, s.e, s.s);
      // (the whole centre line, past the junctions: neighbours' offset lines cross near the corners)
      let pts = e.line.map((p) => ({ x: p.x - p.ty * off, y: p.y + p.tx * off }));
      // extend both ends a little along the tangent so that sides meet
      const a = e.line[0];
      const b = e.line[e.line.length - 1];
      pts = [{ x: pts[0].x - a.tx * 30, y: pts[0].y - a.ty * 30 }, ...pts, { x: pts[pts.length - 1].x + b.tx * 30, y: pts[pts.length - 1].y + b.ty * 30 }];
      // (walked with the zone on the right)
      if (s.s < 0) pts.reverse();
      parts.push({ pts, street: true });
    }
    // cut consecutive street lines where they cross
    const n = parts.length;
    for (let i = 0; i < n && n > 1; i++) {
      const a = parts[i];
      const b = parts[(i + 1) % n];
      if (a.pts.length < 2 || b.pts.length < 2) continue;
      const c = crossing(a.pts, b.pts);
      if (!c) continue;
      a.pts = [...a.pts.slice(0, c.i + 1), c.p];
      b.pts = [c.p, ...b.pts.slice(c.j + 1)];
    }
    const poly: Vec2[] = [];
    const street: boolean[] = [];
    for (const part of parts) {
      for (let k = 0; k < part.pts.length; k++) {
        const p = part.pts[k];
        const last = poly[poly.length - 1];
        if (last && Math.hypot(last.x - p.x, last.y - p.y) < 0.05) continue;
        poly.push({ x: +p.x.toFixed(2), y: +p.y.toFixed(2) });
        street.push(part.street && k < part.pts.length - 1);
      }
    }
    // roundabouts: keep clear of the circle (densify, then push points out radially)
    let dense: Vec2[] = [];
    let denseStreet: boolean[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.ceil(L / 3));
      for (let k = 0; k < steps; k++) {
        dense.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
        denseStreet.push(street[i]);
      }
    }
    let touched = false;
    for (const j of g.junctions) {
      if (!j.ring) continue;
      const rr = j.ring.outer + MARGIN + 0.8;
      for (const p of dense) {
        const d = Math.hypot(p.x - j.x, p.y - j.y);
        if (d < rr) {
          touched = true;
          const f = rr / Math.max(d, 1e-3);
          p.x = j.x + (p.x - j.x) * f;
          p.y = j.y + (p.y - j.y) * f;
        }
      }
    }
    if (!touched) {
      dense = poly;
      denseStreet = street;
    }
    // simplify each run of street / plain edges (Douglas–Peucker, 0.3 m): long straight sides stay one edge
    const fin: Vec2[] = [];
    const finStreet: boolean[] = [];
    const m0 = dense.length;
    let start = 0;
    while (start < m0 && denseStreet[start] === denseStreet[(start - 1 + m0) % m0]) start++;
    if (start === m0) start = 0;
    for (let k = 0; k < m0; ) {
      const i0 = (start + k) % m0;
      let len = 1;
      while (k + len < m0 && denseStreet[(start + k + len) % m0] === denseStreet[i0]) len++;
      const run: Vec2[] = [];
      for (let r = 0; r <= len; r++) run.push(dense[(start + k + r) % m0]);
      const keep = simplify(run, 0.3);
      for (let r = 0; r < keep.length - 1; r++) {
        fin.push({ x: +keep[r].x.toFixed(2), y: +keep[r].y.toFixed(2) });
        finStreet.push(denseStreet[i0]);
      }
      k += len;
    }
    // counter-clockwise (positive area in plan coordinates)
    let area = 0;
    for (let i = 0; i < fin.length; i++) {
      const a = fin[i];
      const b = fin[(i + 1) % fin.length];
      area += a.x * b.y - b.x * a.y;
    }
    let polygon = fin;
    let front = finStreet;
    if (area < 0) {
      polygon = [...fin].reverse();
      // edge i (p[i] → p[i+1]) of the reversed polygon is edge n−2−i of the original
      const m = fin.length;
      front = polygon.map((_, i) => finStreet[(m - 2 - i + m) % m]);
    }
    const frontage: number[] = [];
    front.forEach((f, i) => f && frontage.push(i));
    out.push({ id: z.id, kind: z.kind, polygon, frontage, seed: 7919 * (zi + 1) });
  });
  return out;
}
