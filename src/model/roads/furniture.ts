import { besideArm, lineAt, type EdgeEnd, type EdgeGeom, type JunctionGeom } from './geometry';
import type { RoadQuery } from './query';
import { approachOf, CELL_LINE, drivesIn as incoming, drivesOut as outgoing, limitsInto, SPEED_LIMIT } from './rules';

/**
 * What stands along the streets of the network – derived from the roads (never stored, so it follows
 * every edit): street lamps, traffic lights, road signs and trees in the medians / roundabout islands.
 * Pure: positions and kinds only; render3d/roads draws them.
 */

export interface LampPlace {
  x: number;
  y: number;
  /** base height (bridges) */
  z: number;
  /** plan direction the arm reaches out to (unit) */
  ax: number;
  ay: number;
  /** two heads, back to back (medians) */
  double: boolean;
}

export interface SignalPlace {
  x: number;
  y: number;
  z: number;
  /** the direction the lamps face (towards the cars that come) */
  fx: number;
  fy: number;
  group: number;
  /** an arm over the lanes, this long (0 = none) */
  arm: number;
  /** the approach it speaks to (`rules.ts#Approach.id`) */
  approach: string;
}

export type SignKind = 'stop' | 'yield' | 'roundabout' | 'no-entry' | 'one-way' | 'speed-20' | 'speed-30' | 'speed-50' | 'speed-90' | 'crossing' | 'gantry';
/** the sign of a permitted speed (km/h) */
const speedSign = (kmh: number): SignKind => `speed-${kmh}` as SignKind;

export interface SignPlace {
  kind: SignKind;
  x: number;
  y: number;
  z: number;
  /** the direction the face looks to */
  fx: number;
  fy: number;
  /** gantry: span across, text */
  span?: number;
  text?: string;
  /** stop / give way: the approach it speaks to; no entry: the end of the one-way street it stands at */
  approach?: string;
}

export interface TreePlace {
  catalogId: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
}

/** The painted stop line of a grid street (the network's own lines are part of its road meshes). */
export interface StopLine {
  /** middle of the line */
  x: number;
  y: number;
  z: number;
  /** unit direction across the lane, and half the length that way */
  ux: number;
  uy: number;
  half: number;
}

export interface RoadFurniture {
  lamps: LampPlace[];
  signals: SignalPlace[];
  signs: SignPlace[];
  trees: TreePlace[];
  stopLines: StopLine[];
}

/** widths of the trees of the sidewalks (catalog/items) */
const TREE_W = { tree: 3.5, 'tree-cypress': 1.06 };

/** deterministic 0…1 from a string */
export function hashStr(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** (along the road as it runs: on a curve, straight out from the junction may be the middle of its lanes) */
const at = (_j: unknown, e: EdgeEnd, t: number, off: number) => besideArm(e, t, off);

/** a sign or a light finds no room at its place (another street runs there): this much farther from the junction, m */
const POST_SHIFTS = [0, 2, 4, 7, 10];
/** drivers read a sign from this far, and look at it from about this far beside it (towards the road), m */
const READ_FROM = 26;
const READ_BESIDE = 3.4;
/** how much of the width of a tree is leaves one cannot see through */
const LEAVES = 0.45;

const made = new WeakMap<RoadQuery, RoadFurniture>();

export function roadFurniture(q: RoadQuery): RoadFurniture {
  let f = made.get(q);
  if (!f) made.set(q, (f = furnish(q)));
  return f;
}

function furnish(q: RoadQuery): RoadFurniture {
  const g = q.geom;
  const out: RoadFurniture = { lamps: [], signals: [], signs: [], trees: [], stopLines: [] };
  // keep things apart (a lamp and a tree on one spot)
  const taken: Array<[number, number, number]> = [];
  const free = (x: number, y: number, r: number) => taken.every(([tx, ty, tr]) => Math.hypot(tx - x, ty - y) > r + tr);
  const take = (x: number, y: number, r: number) => taken.push([x, y, r]);
  /** a spot on a sidewalk / median of this edge, not on another road's asphalt (grid streets too) */
  // (nor up through a bridge that passes over)
  const clear = (e: EdgeGeom, x: number, y: number, z: number) => !q.onOtherAsphalt(e, x, y, z) && !onJunction(g.junctions, x, y) && !q.hits(x, y).some((h) => h.z > z + 1);

  /** where the post of an approach stands: its place, or the next free one along the street */
  const post = (j: JunctionGeom, e: EdgeEnd, t: number, side: number): { x: number; y: number } | null => {
    for (const more of POST_SHIFTS) {
      if (more && e.trim + t + more > e.edge.len * 0.6) break;
      const p = at(j, e, e.trim + t + more, side);
      if (!q.onOtherAsphalt(e.edge, p.x, p.y, j.z)) return p;
    }
    return null;
  };
  const idOf = (e: EdgeEnd) => `${e.edge.id}|${e.end}`;
  /** something this wide would stand between a sign and the drivers it is for */
  const hides = (x: number, y: number, r: number, s: { x: number; y: number; fx: number; fy: number }): boolean => {
    // (from the sign to an eye READ_FROM in front of it and READ_BESIDE towards the road)
    const ux = s.fx * READ_FROM - s.fy * READ_BESIDE;
    const uy = s.fy * READ_FROM + s.fx * READ_BESIDE;
    const k = ((x - s.x) * ux + (y - s.y) * uy) / (ux * ux + uy * uy);
    return k > 0 && k < 0.95 && Math.hypot(x - s.x - ux * k, y - s.y - uy * k) < r;
  };
  const inSight = (x: number, y: number, r: number) => !out.signals.some((s) => hides(x, y, r, s)) && !out.signs.some((s) => s.kind !== 'gantry' && hides(x, y, r, s));

  // ---- one-way streets: "no entry" where they come out, for whoever may arrive there from another street
  for (const j of g.junctions) {
    if (j.kind === 'cell' || j.kind === 'taper') continue;
    for (const e of j.ends) {
      if (!e.edge.spec.oneWay || outgoing(e) || !j.ends.some((o) => o !== e && incoming(o))) continue;
      const p = at(j, e, e.trim + 1.5, e.aR + Math.min(0.9, e.edge.spec.sidewalk * 0.45 || 0.6));
      if (q.onOtherAsphalt(e.edge, p.x, p.y, j.z)) continue;
      out.signs.push({ kind: 'no-entry', x: p.x, y: p.y, z: j.z, fx: -e.dx, fy: -e.dy, approach: idOf(e) });
      take(p.x, p.y, 0.8);
    }
  }

  // ---- traffic lights and signs at junctions (first: they own the corners)
  for (const j of g.junctions) {
    if (j.kind === 'roundabout') {
      for (const e of j.ends) {
        const sp = e.edge.spec;
        // entries: give way + roundabout sign on the right of the incoming traffic
        if (!incoming(e)) continue;
        const side = -(e.aL + Math.min(1.2, sp.sidewalk * 0.6 || 0.6));
        const here = (kind: SignKind, p: { x: number; y: number } | null) => {
          if (!p) return;
          out.signs.push({ kind, x: p.x, y: p.y, z: j.z, fx: e.dx, fy: e.dy, ...(kind === 'yield' ? { approach: idOf(e) } : {}) });
          take(p.x, p.y, 0.8);
        };
        here('yield', post(j, e, 3, side));
        const p2 = at(j, e, e.trim + 9, side);
        here('roundabout', q.onOtherAsphalt(e.edge, p2.x, p2.y, j.z) ? null : p2);
      }
      // an olive tree on the island and bushes around it
      if (j.ring && j.ring.island > 3.5) {
        out.trees.push({ catalogId: 'olive-tree', x: j.x, y: j.y, z: j.z + 0.16, rotation: hashStr(j.id) * 6 });
        const n = j.ring.island > 6 ? 6 : 4;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + 0.4;
          const r = j.ring.island * 0.62;
          out.trees.push({ catalogId: 'bush', x: j.x + Math.cos(a) * r, y: j.y + Math.sin(a) * r, z: j.z + 0.16, rotation: a });
        }
      }
      continue;
    }
    if (j.kind === 'cell') {
      // grid streets: stop signs (and lines) where the smaller arms meet the through street
      for (const e of j.ends) {
        const a = approachOf(j, e);
        if (a?.kind !== 'stop') continue;
        const p = at(j, e, e.trim + 1.9, -(e.aL + 0.5));
        out.signs.push({ kind: 'stop', x: p.x, y: p.y, z: 0.12, fx: e.dx, fy: e.dy, approach: idOf(e) });
        take(p.x, p.y, 0.8);
        const l = at(j, e, e.trim + CELL_LINE - 0.225, -e.aL / 2);
        out.stopLines.push({ x: l.x, y: l.y, z: j.z, ux: -e.dy, uy: e.dx, half: e.aL / 2 - 0.12 });
      }
      continue;
    }
    if (j.kind !== 'junction' || j.ends.length < 3) continue;
    for (const e of j.ends) {
      const a = approachOf(j, e);
      if (!a) continue;
      const sp = e.edge.spec;
      const side = -(e.aL + (sp.sidewalk > 0 ? Math.min(0.9, sp.sidewalk * 0.4) : 0.7));
      const p = a.kind === 'free' ? null : post(j, e, 4.6, side);
      if (!p) continue;
      if (a.kind === 'signal') {
        const lanesW = e.aL - (sp.median?.half ?? 0);
        out.signals.push({ x: p.x, y: p.y, z: j.z, fx: e.dx, fy: e.dy, group: a.group, arm: sp.lanes.length >= 4 || lanesW > 5 ? Math.max(2.5, lanesW * 0.75) : 0, approach: idOf(e) });
        take(p.x, p.y, 1);
      } else if (a.kind === 'stop') {
        out.signs.push({ kind: 'stop', x: p.x, y: p.y, z: j.z, fx: e.dx, fy: e.dy, approach: idOf(e) });
        take(p.x, p.y, 0.8);
      }
    }
  }

  for (const e of g.edges) {
    if (e.cell || e.body.length < 2) continue;
    const sp = e.spec;
    const s0 = e.body[0].s;
    const s1 = e.body[e.body.length - 1].s;
    const L = s1 - s0;
    // ---- lamps
    if (sp.lampEvery > 0 && L > 8) {
      const n = Math.max(1, Math.round(L / sp.lampEvery));
      const step = L / n;
      for (let k = 0; k < n; k++) {
        const s = s0 + step * (k + 0.5);
        const p = lineAt(e.body, s);
        const rx = -p.ty;
        const ry = p.tx;
        if (sp.median) {
          // double-headed lamps in the median (which starts where the road has widened out of a grid street)
          if (s < e.mouthA + 1.5 || s > e.len - e.mouthB - 1.5) continue;
          if (!clear(e, p.x, p.y, p.z) || !free(p.x, p.y, 1)) continue;
          out.lamps.push({ x: p.x, y: p.y, z: p.z + (sp.median.kind === 'grass' ? 0.16 : 0.82), ax: rx, ay: ry, double: true });
          take(p.x, p.y, 1);
          continue;
        }
        // residential streets: alternating sides; ramps / one-way: the right side
        const side = sp.oneWay ? 1 : k % 2 ? -1 : 1;
        const edge = side > 0 ? sp.right : sp.left;
        const off = side * (edge + (sp.sidewalk > 0 ? sp.sidewalk - 0.45 : 0.75));
        const x = p.x + rx * off;
        const y = p.y + ry * off;
        if (!clear(e, x, y, p.z) || !free(x, y, 1.2)) continue;
        out.lamps.push({ x, y, z: p.z + (sp.sidewalk > 0 ? 0.12 : 0.04), ax: -rx * side, ay: -ry * side, double: false });
        take(x, y, 1);
      }
    }
    // ---- trees: palms along an avenue's median, shade trees in the residential sidewalks
    if (sp.median?.kind === 'grass' && L > 20) {
      const n = Math.floor(L / 13);
      for (let k = 0; k < n; k++) {
        const s = s0 + 6.5 + k * 13;
        if (s > s1 - 6 || s > e.len - e.mouthB - 2) break;
        if (s < e.mouthA + 2) continue;
        const p = lineAt(e.body, s);
        if (!free(p.x, p.y, 2.2) || !clear(e, p.x, p.y, p.z) || p.z > 0.3) continue;
        out.trees.push({ catalogId: 'palm-tree', x: p.x, y: p.y, z: p.z + 0.16, rotation: hashStr(e.id, k) * 6.28 });
        take(p.x, p.y, 1.6);
      }
    } else if ((e.kind === 'residential' || e.kind === 'oneway') && sp.sidewalk >= 2 && L > 24 && !e.elevated) {
      const n = Math.floor(L / 19);
      for (let k = 0; k < n; k++) {
        const s = s0 + 9 + k * 19;
        if (s > s1 - 8) break;
        const side = k % 2 ? 1 : -1;
        const p = lineAt(e.body, s);
        const off = side * ((side > 0 ? sp.right : sp.left) + sp.sidewalk - 0.55);
        const x = p.x - p.ty * off;
        const y = p.y + p.tx * off;
        const kind = hashStr(e.id, k) < 0.35 ? 'tree-cypress' : 'tree';
        if (!free(x, y, 2.6) || !clear(e, x, y, p.z) || !inSight(x, y, TREE_W[kind] * LEAVES)) continue;
        out.trees.push({ catalogId: kind, x, y, z: p.z + 0.12, rotation: hashStr(e.id, k + 7) * 6.28 });
        take(x, y, 1.8);
      }
    }
    // ---- signs along the way
    const right = (s: number, extra = 0) => {
      const p = lineAt(e.body, s);
      const off = sp.right + (sp.sidewalk > 0 ? Math.min(1, sp.sidewalk * 0.45) : 1.1) + extra;
      return { x: p.x - p.ty * off, y: p.y + p.tx * off, z: p.z + (sp.sidewalk > 0 ? 0.12 : 0.04), fx: -p.tx, fy: -p.ty };
    };
    const left = (s: number) => {
      const p = lineAt(e.body, s);
      const off = -(sp.left + (sp.sidewalk > 0 ? Math.min(1, sp.sidewalk * 0.45) : 1.1));
      return { x: p.x - p.ty * off, y: p.y + p.tx * off, z: p.z + (sp.sidewalk > 0 ? 0.12 : 0.04), fx: p.tx, fy: p.ty };
    };
    const put = (kind: SignKind, pl: { x: number; y: number; z: number; fx: number; fy: number }) => {
      if (!free(pl.x, pl.y, 0.8) || !clear(e, pl.x, pl.y, pl.z)) return;
      out.signs.push({ kind, ...pl });
      take(pl.x, pl.y, 0.8);
    };
    if (L > 40) {
      if (e.kind === 'highway' && L > 200) {
        for (let s = s0 + 60; s < s1 - 40; s += 420) {
          put('speed-90', right(s, 0.4));
          put('speed-90', left(s1 - (s - s0)));
        }
      } else if (e.kind === 'oneway') put('one-way', right(s0 + 8));
    }
  }

  // ---- the permitted speed (rules.ts): where a street with another limit begins, and now and then along the way
  const speed = (e: EdgeGeom, dir: 1 | -1, from: number) => {
    const s0 = e.body[0].s;
    const L = e.body[e.body.length - 1].s - s0;
    const side = dir > 0 ? e.spec.right : e.spec.left;
    const off = dir * (side + (e.spec.sidewalk > 0 ? Math.min(1, e.spec.sidewalk * 0.45) : 1.5));
    for (const shift of [0, 4, -4, 8, -7, 12]) {
      const d = from + shift;
      if (d < 3 || d > L - 7) continue;
      const p = lineAt(e.body, dir > 0 ? s0 + d : s0 + L - d);
      const x = p.x - p.ty * off;
      const y = p.y + p.tx * off;
      if (!free(x, y, 0.8) || !clear(e, x, y, p.z)) continue;
      out.signs.push({ kind: speedSign(SPEED_LIMIT[e.kind]), x, y, z: p.z + (e.spec.sidewalk > 0 ? 0.12 : 0.04), fx: -p.tx * dir, fy: -p.ty * dir });
      take(x, y, 0.8);
      return;
    }
  };
  for (const j of g.junctions) {
    for (const e of j.ends) {
      const edge = e.edge;
      if (!outgoing(e) || edge.kind === 'highway' || edge.body.length < 2) continue;
      const L = edge.body[edge.body.length - 1].s - edge.body[0].s;
      if (L < 18) continue;
      const other = j.kind === 'taper' || limitsInto(j, e).some((v) => v !== SPEED_LIMIT[edge.kind]);
      const dir = e.end === 'a' ? 1 : -1;
      // (avenues: every block; the quiet streets: where their limit begins and on one block in four)
      if (other || (L > 40 && (edge.kind === 'avenue' || (j.kind !== 'join' && hashStr(edge.id, dir + 11) < 0.25)))) speed(edge, dir, j.kind === 'taper' ? 34 : edge.cell ? 12 : 18);
    }
  }

  // ---- gantries with direction boards before every exit of a highway
  for (const j of g.junctions) {
    if (j.kind !== 'taper') continue;
    const e = j.ends[0];
    const host = hostOf(q, e.edge, j);
    if (!host || host.kind !== 'highway') continue;
    const pr = projectS(host, j.x, j.y);
    if (!outgoing(e)) {
      // a ramp joins the highway: its limit is posted again after the merge
      const dir = pr.off > 0 ? 1 : -1;
      const L = host.body[host.body.length - 1].s - host.body[0].s;
      const at = dir > 0 ? pr.s - host.body[0].s : L - (pr.s - host.body[0].s);
      if (at + 75 < L) speed(host, dir, at + 60);
      continue;
    }
    // which carriageway: the ramp leaves on the right of the host's direction a→b when off > 0
    const fwd = pr.off > 0;
    const s = fwd ? pr.s - 170 : pr.s + 170;
    if (s < host.body[0].s + 10 || s > host.body[host.body.length - 1].s - 10) continue;
    const p = lineAt(host.body, s);
    const sign = fwd ? 1 : -1;
    const span = host.spec.right + 1.2;
    const mid = (sign * span) / 2;
    const text = e.edge.name ? `יציאה: ${e.edge.name}` : 'יציאה ↗';
    out.signs.push({ kind: 'gantry', x: p.x - p.ty * mid, y: p.y + p.tx * mid, z: p.z, fx: -p.tx * sign, fy: -p.ty * sign, span, text });
  }
  return out;
}

function onJunction(list: JunctionGeom[], x: number, y: number): boolean {
  for (const j of list) {
    if (!j.asphalt.length) continue;
    const r = j.ring ? j.ring.outer : 0;
    if (r && Math.hypot(x - j.x, y - j.y) < r - 0.5) return true;
    if (!r && Math.hypot(x - j.x, y - j.y) < 40 && inside(j.asphalt, x, y)) return true;
  }
  return false;
}

function inside(poly: { x: number; y: number }[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const a = poly[i];
    const b = poly[k];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function hostOf(q: RoadQuery, self: EdgeGeom, j: JunctionGeom): EdgeGeom | null {
  for (const h of q.hits(j.x, j.y)) if (h.edge && h.edge !== self && h.kind === 'asphalt') return h.edge;
  return null;
}

function projectS(e: EdgeGeom, x: number, y: number): { s: number; off: number } {
  let best = { s: 0, off: 0, d: Infinity };
  for (let k = 0; k < e.body.length - 1; k++) {
    const p = e.body[k];
    const q = e.body[k + 1];
    const ux = q.x - p.x;
    const uy = q.y - p.y;
    const l2 = ux * ux + uy * uy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - p.x) * ux + (y - p.y) * uy) / l2));
    const cx = p.x + ux * t;
    const cy = p.y + uy * t;
    const d = Math.hypot(x - cx, y - cy);
    if (d < best.d) best = { s: p.s + (q.s - p.s) * t, off: (x - cx) * -p.ty + (y - cy) * p.tx, d };
  }
  return best;
}
