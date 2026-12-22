import * as THREE from 'three';
import { finishes } from '../../materials/finishes';
import { cutLine, lineAt, type EdgeEnd, type EdgeGeom, type JunctionGeom, type Sample } from '../../model/roads/geometry';
import { DECK_THICKNESS, RAIL_FROM, SOLID_DECK, splitSolid, type RoadQuery } from '../../model/roads/query';
import { ASPHALT_Y, ISLAND_H, MARK_Y, SIDEWALK_H, type RoadSpec } from '../../model/roads/types';
import { hashStr } from '../../model/roads/furniture';
import { CURB, CURB_RED, CURB_WHITE, detailMaterial, MANHOLE } from '../facadeDetails';
import { MeshBuilder, type V3, type UV } from '../MeshBuilder';

/**
 * Meshes of the street network: asphalt along the curves (world-space texture), lane markings
 * (dashed / solid / yellow edge lines, stop lines, zebra crossings, arrows), kerbs and paved
 * sidewalks that follow the curves, planted medians and highway barriers, junction surfaces with
 * rounded kerb corners (red-white where stopping is forbidden), roundabout islands, and the bridges:
 * decks with fascias and parapets, stone retaining walls along the low ramps, and piers.
 *
 * Everything is merged per material inside square chunks (CHUNK meters), so the far chunks are
 * culled by the camera and a frame draws a few dozen meshes for the whole city.
 */

export const CHUNK = 96;
export const MARK = '__rmark';
export const MARK_YELLOW = '__rmarky';
export const STEEL = '__rsteel';
const CONCRETE = 'concrete-smooth';
const STONE = 'jerusalem-stone';

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

/** materials of the keys that are not finishes */
const own = new Map<string, THREE.Material>();
export function roadMaterial(key: string): THREE.Material {
  const d = detailMaterial(key);
  if (d) return d;
  let m = own.get(key);
  if (m) return m;
  if (key === MARK) m = new THREE.MeshStandardMaterial({ color: '#efede4', roughness: 0.72 });
  else if (key === MARK_YELLOW) m = new THREE.MeshStandardMaterial({ color: '#e2b12c', roughness: 0.7 });
  else if (key === STEEL) m = new THREE.MeshStandardMaterial({ color: '#b4b8bb', roughness: 0.38, metalness: 0.75 });
  if (m) {
    own.set(key, m);
    return m;
  }
  return finishes.material(key);
}

/** keys whose meshes cast shadows (the rest lies flat on the ground) */
const CASTS = new Set([CONCRETE, STONE, STEEL]);
/** keys that lie on the asphalt (pushed back / forward in depth) */
export const FLAT_ROAD = new Set(['asphalt']);
export const FLAT_MARK = new Set([MARK, MARK_YELLOW]);

class Chunks {
  readonly map = new Map<string, MeshBuilder>();
  at(x: number, y: number): MeshBuilder {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)}`;
    let mb = this.map.get(key);
    if (!mb) this.map.set(key, (mb = new MeshBuilder()));
    return mb;
  }
}

const P = (p: { x: number; y: number; tx: number; ty: number }, o: number, h: number): V3 => [p.x - p.ty * o, h, p.y + p.tx * o];

function normalOf(a: V3, b: V3, c: V3): V3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

const kerbStone = (key: string) => key === CURB || key === CURB_WHITE || key === CURB_RED;

/** a surface strip between lateral offsets o0 < o1 along samples, at height h(p) (world UVs) */
function strip(mb: MeshBuilder, key: string, pts: Sample[], o0: number, o1: number, h: (p: Sample) => number, down = false, spec?: RoadSpec): void {
  const lane = spec?.lanes.find(l => l.off > o0 && l.off < o1);
  for (let k = 0; k < pts.length - 1; k++) {
    const p = pts[k];
    const q = pts[k + 1];
    const a = P(p, o0, h(p));
    const b = P(p, o1, h(p));
    const c = P(q, o1, h(q));
    const d = P(q, o0, h(q));
    let n = normalOf(a, b, c);
    if (down) n = [-n[0], -n[1], -n[2]];
    mb.quad(key, a, b, c, d, n, kerbStone(key) ? [
      [p.s * 2, .36], [p.s * 2, .98], [q.s * 2, .98], [q.s * 2, .36],
    ] : [
      [a[0], a[2]],
      [b[0], b[2]],
      [c[0], c[2]],
      [d[0], d[2]],
    ]);
    if (lane) mb.laneQuad(key, [(o0-lane.off)/lane.w, 0, o1-o0], [(o1-lane.off)/lane.w, o1-o0, 0]);
  }
}

/** a vertical face at offset o between heights lo(p) and hi(p), facing `side` (+1 = right of a→b) */
function face(mb: MeshBuilder, key: string, pts: Sample[], o: number, lo: (p: Sample) => number, hi: (p: Sample) => number, side: number): void {
  for (let k = 0; k < pts.length - 1; k++) {
    const p = pts[k];
    const q = pts[k + 1];
    const nx = -((p.ty + q.ty) / 2) * side;
    const nz = ((p.tx + q.tx) / 2) * side;
    const l = Math.hypot(nx, nz) || 1;
    const a = P(p, o, lo(p));
    const b = P(q, o, lo(q));
    const c = P(q, o, hi(q));
    const d = P(p, o, hi(p));
    mb.quad(key, a, b, c, d, [nx / l, 0, nz / l], kerbStone(key) ? [
      [p.s * 2, .01], [q.s * 2, .01], [q.s * 2, .36], [p.s * 2, .36],
    ] : [
      [p.s, lo(p)],
      [q.s, lo(q)],
      [q.s, hi(q)],
      [p.s, hi(p)],
    ]);
  }
}

/** an axis box rotated in plan by `rot` (local x → (cos, sin)) */
export function planBox(mb: MeshBuilder, key: string, x: number, y: number, hw: number, hd: number, rot: number, y0: number, y1: number, top = true): void {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const pt = (lx: number, ly: number, h: number): V3 => [x + lx * c - ly * s, h, y + lx * s + ly * c];
  const sides: [number, number, number, number, V3][] = [
    [-hw, -hd, hw, -hd, [s, 0, -c]],
    [hw, -hd, hw, hd, [c, 0, s]],
    [hw, hd, -hw, hd, [-s, 0, c]],
    [-hw, hd, -hw, -hd, [-c, 0, -s]],
  ];
  for (const [ax, ay, bx, by, n] of sides) {
    const L = Math.hypot(bx - ax, by - ay);
    mb.quad(key, pt(ax, ay, y0), pt(bx, by, y0), pt(bx, by, y1), pt(ax, ay, y1), n, [
      [0, y0],
      [L, y0],
      [L, y1],
      [0, y1],
    ]);
  }
  if (top) mb.quad(key, pt(-hw, -hd, y1), pt(hw, -hd, y1), pt(hw, hd, y1), pt(-hw, hd, y1), UP, [[0, 0], [hw * 2, 0], [hw * 2, hd * 2], [0, hd * 2]]);
}

/** pieces of a centre line of at most `max` meters (for chunking) */
function runs(body: Sample[], max: number): Sample[][] {
  const out: Sample[][] = [];
  let cur: Sample[] = [body[0]];
  for (let k = 1; k < body.length; k++) {
    cur.push(body[k]);
    if (body[k].s - cur[0].s >= max && k < body.length - 1) {
      out.push(cur);
      cur = [body[k]];
    }
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

/** the subdivided centre line between s0 and s1 with points at most `step` apart (for markings) */
function piece(body: Sample[], s0: number, s1: number, step = 3): Sample[] {
  const base = cutLine(body, s0, s1);
  const out: Sample[] = [base[0]];
  for (let k = 1; k < base.length; k++) {
    const a = base[k - 1];
    const b = base[k];
    const n = Math.ceil((b.s - a.s) / step);
    for (let i = 1; i < n; i++) out.push(lineAt(body, a.s + ((b.s - a.s) * i) / n));
    out.push(b);
  }
  return out;
}

interface Line {
  off: number;
  w: number;
  kind: 'dash' | 'solid' | 'double';
  key: string;
  on: number;
  gap: number;
}

/** the longitudinal markings of a cross-section */
function markingLines(sp: RoadSpec): Line[] {
  const out: Line[] = [];
  const mh = sp.median?.half ?? 0;
  const fast = sp.kind === 'highway' || sp.kind === 'ramp';
  const dash = (off: number): Line => ({ off, w: 0.12, kind: 'dash', key: MARK, on: fast ? 3 : 2.6, gap: fast ? 9 : 4.4 });
  const solid = (off: number, key = MARK, w = 0.13): Line => ({ off, w, kind: 'solid', key, on: 0, gap: 0 });
  // lanes of each direction, sorted by offset
  for (const dir of [1, -1]) {
    const ls = sp.lanes.filter((l) => l.dir === dir).sort((a, b) => a.off - b.off);
    for (let i = 0; i < ls.length - 1; i++) out.push(dash((ls[i].off + ls[i].w / 2 + ls[i + 1].off - ls[i + 1].w / 2) / 2));
  }
  if (sp.oneWay && sp.lanes.length === 1) {
    const l = sp.lanes[0];
    out.push(solid(l.off - l.w / 2 - 0.05, MARK_YELLOW), solid(l.off + l.w / 2 + 0.05));
    return out;
  }
  if (!sp.oneWay) {
    if (sp.median) {
      // the edge of each carriageway next to the median
      const key = fast ? MARK_YELLOW : MARK;
      out.push(solid(mh + 0.35, key), solid(-mh - 0.35, key));
    } else if (sp.centre === 'dashed') out.push(dash(0));
    else if (sp.centre === 'solid') out.push(solid(0));
    else if (sp.centre === 'double') out.push(solid(0.12), solid(-0.12));
  }
  if (sp.edgeLines) {
    // outer edge of the outermost lanes (the shoulder beyond)
    const right = Math.max(...sp.lanes.map((l) => l.off + l.w / 2));
    const left = Math.min(...sp.lanes.map((l) => l.off - l.w / 2));
    out.push(solid(Math.min(right + 0.08, sp.right - 0.2)), solid(Math.max(left - 0.08, -sp.left + 0.2)));
  }
  return out;
}

/** a junction end: the junction kind and whether this end gets a zebra / stop line */
interface EndInfo {
  j: JunctionGeom | undefined;
  zebra: boolean;
  stop: boolean;
  giveWay: boolean;
  signal: boolean;
}

export function endInfo(q: RoadQuery, e: EdgeGeom, end: 'a' | 'b'): EndInfo {
  const j = q.geom.junctionById.get(end === 'a' ? e.a : e.b);
  const real = !!j && j.kind === 'junction' && j.ends.length >= 3;
  const round = !!j && j.kind === 'roundabout';
  const walk = e.spec.sidewalk > 0;
  return { j, zebra: walk && (real || round), stop: real, giveWay: round, signal: real && !!j?.signals };
}

/** Build the meshes of a road query's street network (not the grid cells – buildSite draws those). */
export function buildRoads(q: RoadQuery): THREE.Group {
  const chunks = new Chunks();
  const g = q.geom;
  const walk = q.walk();
  for (const e of g.edges) if (!e.cell && e.body.length >= 2) edgeMeshes(q, e, chunks);
  for (const j of g.junctions) junctionMeshes(j, chunks);
  for (const p of walk.piers) {
    const mb = chunks.at(p.x, p.y);
    planBox(mb, CONCRETE, p.x, p.y, Math.min(p.hw, 1.1), p.hd, p.rotation, p.y0, p.y1 - 0.75);
    // a cap beam across under the deck
    planBox(mb, CONCRETE, p.x, p.y, p.hw + 1.2, p.hd + 0.25, p.rotation, p.y1 - 0.75, p.y1);
  }
  const group = new THREE.Group();
  group.name = 'roads';
  for (const [key, mb] of chunks.map) {
    const cg = mb.build(roadMaterial);
    cg.name = `roads:${key}`;
    cg.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = CASTS.has(m.name);
      m.receiveShadow = true;
    });
    group.add(cg);
  }
  return group;
}

function edgeMeshes(q: RoadQuery, e: EdgeGeom, chunks: Chunks): void {
  const sp = e.spec;
  const body = e.body;
  const mh = sp.median?.half ?? 0;
  const sw = sp.sidewalk;
  const hA = (p: Sample) => p.z + ASPHALT_Y;
  const hS = (p: Sample) => p.z + SIDEWALK_H;
  const hI = (p: Sample) => p.z + ISLAND_H;
  const ground = () => 0;
  const ends = [endInfo(q, e, 'a'), endInfo(q, e, 'b')];
  const s0 = body[0].s;
  const s1 = body[body.length - 1].s;
  const nearJunction = (s: number) => (ends[0].stop && s - s0 < 9) || (ends[1].stop && s1 - s < 9);
  const outerL = -(sp.left + sw);
  const outerR = sp.right + sw;

  // (kerbs, medians and barriers have gaps where another road runs through)
  const parts = new Map<number, Sample[][]>();
  const open = (run: Sample[], off: number): Sample[][] => {
    let list = parts.get(off);
    if (!list) parts.set(off, (list = q.openParts(e, body, off)));
    if (list.length === 1 && list[0] === body) return [run];
    const a = run[0].s;
    const b = run[run.length - 1].s;
    const out: Sample[][] = [];
    for (const part of list) {
      const from = Math.max(a, part[0].s);
      const to = Math.min(b, part[part.length - 1].s);
      if (to - from > 0.05) out.push(cutLine(run, from, to));
    }
    return out;
  };

  for (const run of runs(body, 20).flatMap(splitSolid)) {
    const mid = run[Math.floor(run.length / 2)];
    const mb = chunks.at(mid.x, mid.y);
    const zMax = Math.max(...run.map((p) => p.z));
    const elevated = zMax > 0.12;
    const high = zMax >= SOLID_DECK;
    // asphalt
    if (sp.median) {
      strip(mb, 'asphalt', run, -sp.left, -mh, hA, false, sp);
      strip(mb, 'asphalt', run, mh, sp.right, hA, false, sp);
      const islands = open(run, 0);
      if (islands.length !== 1 || islands[0] !== run) strip(mb, 'asphalt', run, -mh, mh, hA);
      for (const part of islands) {
        if (sp.median.kind === 'grass') {
          strip(mb, 'grass', part, -mh + 0.15, mh - 0.15, hI);
          strip(mb, CURB, part, -mh, -mh + 0.15, (p) => hI(p) + 0.004);
          strip(mb, CURB, part, mh - 0.15, mh, (p) => hI(p) + 0.004);
          face(mb, CURB, part, -mh, hA, (p) => hI(p) + 0.004, -1);
          face(mb, CURB, part, mh, hA, (p) => hI(p) + 0.004, 1);
        } else jersey(mb, part, 0, hA);
      }
    } else strip(mb, 'asphalt', run, -sp.left, sp.right, hA, false, sp);

    // sidewalks with kerbs, or the bare asphalt edge
    for (const side of [-1, 1]) {
      const edge = side < 0 ? -sp.left : sp.right;
      if (sw > 0) {
        const outer = edge + side * sw;
        for (const part of open(run, edge + (side * sw) / 2)) {
          strip(mb, 'pavers', part, Math.min(edge + side * 0.16, outer), Math.max(edge + side * 0.16, outer), hS);
          // kerb stones: red and white near junctions (no stopping), plain concrete elsewhere
          kerb(mb, part, edge, side, hA, hS, nearJunction);
          if (!elevated) face(mb, 'concrete-smooth', part, outer, ground, hS, side);
        }
      } else if (!elevated) face(mb, 'asphalt', run, edge, ground, hA, side);
    }

    // bridges and ramps
    if (elevated) {
      const W = (side: number) => (side < 0 ? outerL - 0.45 : outerR + 0.45);
      for (const side of [-1, 1]) {
        const o = W(side);
        const edge = side < 0 ? outerL : outerR;
        // the strip between the pavement and the parapet
        strip(mb, CONCRETE, run, Math.min(edge, o), Math.max(edge, o), (p) => (sw > 0 ? hS(p) : hA(p)));
        if (high) face(mb, CONCRETE, run, o, (p) => p.z - DECK_THICKNESS, (p) => (sw > 0 ? hS(p) : hA(p)), side);
        else face(mb, STONE, run, o, ground, (p) => (sw > 0 ? hS(p) : hA(p)), side);
        for (const part of open(run, edge + side * 0.25)) parapet(mb, part, o, side, (p) => (sw > 0 ? hS(p) : hA(p)));
      }
      if (high) strip(mb, CONCRETE, run, W(-1), W(1), (p) => p.z - DECK_THICKNESS, true);
    } else if (sp.edge !== 'kerb') {
      // highway guardrails / ramp barriers at grade
      for (const side of [-1, 1]) {
        const o = side < 0 ? -sp.left - 0.25 : sp.right + 0.25;
        for (const part of open(run, o)) {
          if (sp.edge === 'guardrail') guardrail(mb, part, o, side, hA);
          else parapet(mb, part, o, side, hA);
        }
      }
    }
  }
  // an open bridge deck ends against the solid ramp: the abutment's face
  for (let k = 0; k < body.length - 1; k++) {
    const p = body[k];
    const n = body[k + 1];
    const wasOpen = p.z >= SOLID_DECK;
    const isOpen = n.z >= SOLID_DECK;
    if (wasOpen === isOpen) continue;
    const at = wasOpen ? n : p;
    const mb = chunks.at(at.x, at.y);
    const facing = isOpen ? 1 : -1;
    const W0 = outerL - 0.45;
    const W1 = outerR + 0.45;
    const a = P(at, W0, 0);
    const b = P(at, W1, 0);
    const c = P(at, W1, at.z - DECK_THICKNESS + 0.02);
    const d = P(at, W0, at.z - DECK_THICKNESS + 0.02);
    mb.quad(STONE, a, b, c, d, [at.tx * facing, 0, at.ty * facing], [[0, 0], [W1 - W0, 0], [W1 - W0, at.z], [0, at.z]]);
  }

  // ---- markings
  const lines = markingLines(sp);
  const inGap = (s: number, off: number) => {
    // (the median's own lines start with it, where the road has widened out of a grid street)
    if (sp.median && Math.abs(off) < mh + 0.5 && (s < e.mouthA || s > e.len - e.mouthB)) return true;
    const p = lineAt(body, s);
    return q.onOtherAsphalt(e, p.x - p.ty * off, p.y + p.tx * off, p.z);
  };
  // keep the crossings and stop lines clear of the long lines
  const m0 = s0 + (ends[0].zebra ? 5 : ends[0].giveWay ? 1 : 0.3);
  const m1 = s1 - (ends[1].zebra ? 5 : ends[1].giveWay ? 1 : 0.3);
  for (const ln of lines) {
    const key = ln.key;
    const lay = (a: number, b: number) => {
      if (b - a < 0.3) return;
      if (inGap((a + b) / 2, ln.off)) return;
      const pts = piece(body, a, b, 3);
      const mid = pts[Math.floor(pts.length / 2)];
      strip(chunks.at(mid.x, mid.y), key, pts, ln.off - ln.w / 2, ln.off + ln.w / 2, (p) => p.z + MARK_Y);
    };
    if (ln.kind === 'dash') {
      // the centre line of a two-way street turns solid before a junction
      const solidEnds = ln.off === 0 && !sp.oneWay;
      const a0 = solidEnds && ends[0].stop ? m0 + 12 : m0;
      const a1 = solidEnds && ends[1].stop ? m1 - 12 : m1;
      if (a0 > m0) lay(m0, Math.min(a0, m1));
      if (a1 < m1) lay(Math.max(a1, m0), m1);
      const period = ln.on + ln.gap;
      for (let s = a0 + ln.gap / 2; s < a1; s += period) lay(s, Math.min(s + ln.on, a1));
    } else {
      for (let s = m0; s < m1; s += 6) lay(s, Math.min(s + 6, m1));
    }
  }
  // crossings, stop / give-way lines and arrows at both ends
  for (const [i, info] of ends.entries()) {
    const fromEnd = (d: number) => (i === 0 ? s0 + d : s1 - d);
    const L = s1 - s0;
    if (L < 6) continue;
    // incoming lanes at this end: travelling towards it
    const inLanes = sp.lanes.filter((l) => (i === 0 ? l.dir === -1 : l.dir === 1));
    const allLanes = sp.lanes;
    const zebra = (d0: number, d1: number) => {
      // stripes across every carriageway (not the median)
      const lo = -sp.left + 0.3;
      const hi = sp.right - 0.3;
      const n = Math.floor((hi - lo) / 1.0);
      const pts = piece(body, Math.min(fromEnd(d0), fromEnd(d1)), Math.max(fromEnd(d0), fromEnd(d1)), 3);
      const mid = pts[Math.floor(pts.length / 2)];
      const mb = chunks.at(mid.x, mid.y);
      for (let k = 0; k < n; k++) {
        const o = lo + (hi - lo - n * 1.0) / 2 + k * 1.0 + 0.25;
        if (sp.median && Math.abs(o + 0.25) < sp.median.half + 0.2) continue;
        strip(mb, MARK, pts, o, o + 0.5, (p) => p.z + MARK_Y);
      }
    };
    if (info.zebra) zebra(info.giveWay ? 5.5 : 0.9, info.giveWay ? 8.5 : 3.9);
    if ((info.stop || info.giveWay) && inLanes.length) {
      const lo = Math.min(...inLanes.map((l) => l.off - l.w / 2));
      const hi = Math.max(...inLanes.map((l) => l.off + l.w / 2));
      const d = info.giveWay ? 0.5 : info.zebra ? 4.5 : 1.2;
      const pts = piece(body, Math.min(fromEnd(d), fromEnd(d + 0.45)), Math.max(fromEnd(d), fromEnd(d + 0.45)), 1);
      const mid = pts[0];
      const mb = chunks.at(mid.x, mid.y);
      if (info.giveWay) {
        // a dashed give-way line
        for (let o = lo + 0.1; o < hi - 0.3; o += 0.9) strip(mb, MARK, pts, o, o + 0.45, (p) => p.z + MARK_Y);
      } else strip(mb, MARK, pts, lo + 0.1, hi - 0.1, (p) => p.z + MARK_Y);
    }
    // arrows on the lanes before signals (avenues) and before roundabouts
    if ((info.signal || info.giveWay) && L > 30 && allLanes.length >= 2) {
      for (const l of inLanes) arrow(chunks, body, fromEnd(info.giveWay ? 16 : 14), l.off, i === 0 ? -1 : 1);
    }
  }
  // manholes along the lanes now and then
  if (sp.kind !== 'highway' && sp.kind !== 'ramp' && s1 - s0 > 20) {
    for (let s = s0 + 11 + hashStr(e.id) * 14; s < s1 - 8; s += 37 + hashStr(e.id, Math.round(s)) * 20) {
      const p = lineAt(body, s);
      const l = sp.lanes[Math.floor(hashStr(e.id, Math.round(s) + 1) * sp.lanes.length)];
      const x = p.x - p.ty * l.off;
      const y = p.y + p.tx * l.off;
      disc(chunks.at(x, y), MANHOLE, x, y, p.z + ASPHALT_Y + 0.004, 0.33, 14);
    }
  }
}

function kerb(mb: MeshBuilder, run: Sample[], edge: number, side: number, hA: (p: Sample) => number, hS: (p: Sample) => number, red: (s: number) => boolean): void {
  const top = (p: Sample) => hS(p) + 0.005;
  // split into stones of 0.5 m where painted
  for (let k = 0; k < run.length - 1; k++) {
    const p = run[k];
    const q = run[k + 1];
    if (!red(p.s) && !red(q.s)) {
      face(mb, CURB, [p, q], edge, hA, top, -side);
      strip(mb, CURB, [p, q], Math.min(edge, edge + side * 0.16), Math.max(edge, edge + side * 0.16), top);
      continue;
    }
    const n = Math.max(1, Math.round((q.s - p.s) / 0.5));
    for (let i = 0; i < n; i++) {
      const a = lerpS(p, q, i / n);
      const b = lerpS(p, q, (i + 1) / n);
      const key = Math.floor(a.s / 0.5 + 0.01) % 2 ? CURB_WHITE : CURB_RED;
      face(mb, key, [a, b], edge, hA, top, -side);
      strip(mb, key, [a, b], Math.min(edge, edge + side * 0.16), Math.max(edge, edge + side * 0.16), top);
    }
  }
}

function lerpS(p: Sample, q: Sample, f: number): Sample {
  const tx = p.tx + (q.tx - p.tx) * f;
  const ty = p.ty + (q.ty - p.ty) * f;
  const l = Math.hypot(tx, ty) || 1;
  return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z + (q.z - p.z) * f, tx: tx / l, ty: ty / l, s: p.s + (q.s - p.s) * f };
}

/** concrete "New Jersey" barrier centred on offset o */
function jersey(mb: MeshBuilder, run: Sample[], o: number, base: (p: Sample) => number): void {
  const prof: [number, number][] = [
    [-0.3, 0],
    [-0.24, 0.08],
    [-0.1, 0.33],
    [-0.075, 0.82],
    [0.075, 0.82],
    [0.1, 0.33],
    [0.24, 0.08],
    [0.3, 0],
  ];
  for (let i = 0; i < prof.length - 1; i++) {
    const [o0, h0] = prof[i];
    const [o1, h1] = prof[i + 1];
    for (let k = 0; k < run.length - 1; k++) {
      const p = run[k];
      const q = run[k + 1];
      const a = P(p, o + o0, base(p) + h0);
      const b = P(q, o + o0, base(q) + h0);
      const c = P(q, o + o1, base(q) + h1);
      const d = P(p, o + o1, base(p) + h1);
      // outward normal of the profile segment (in the cross-section), turned into the world
      const no = h1 - h0;
      const nh = -(o1 - o0);
      const l = Math.hypot(no, nh) || 1;
      const nx = -p.ty * (no / l) * -1;
      const nz = p.tx * (no / l) * -1;
      mb.quad(CONCRETE, a, b, c, d, [nx, Math.abs(nh / l), nz], [
        [p.s, h0],
        [q.s, h0],
        [q.s, h1],
        [p.s, h1],
      ] as [UV, UV, UV, UV]);
    }
  }
}

/** a concrete parapet with a steel rail on top, its inner face at offset o (outer face towards `side`) */
function parapet(mb: MeshBuilder, run: Sample[], o: number, side: number, base: (p: Sample) => number): void {
  const t = 0.3;
  const H = 0.95;
  const inner = o - side * t;
  face(mb, CONCRETE, run, inner, base, (p) => base(p) + H, -side);
  face(mb, CONCRETE, run, o, (p) => base(p) - 0.02, (p) => base(p) + H, side);
  strip(mb, CONCRETE, run, Math.min(inner, o), Math.max(inner, o), (p) => base(p) + H);
  // tubular rail on short posts
  const r0 = inner + side * 0.1;
  const r1 = inner + side * 0.2;
  strip(mb, STEEL, run, Math.min(r0, r1), Math.max(r0, r1), (p) => base(p) + H + 0.2);
  face(mb, STEEL, run, Math.min(r0, r1) === r0 ? r0 : r1, (p) => base(p) + H + 0.12, (p) => base(p) + H + 0.2, -side);
  for (let k = 0; k < run.length; k++) {
    const p = run[k];
    if (k % 2 && k !== run.length - 1) continue;
    const c = P(p, inner + side * 0.15, 0);
    planBox(mb, STEEL, c[0], c[2], 0.03, 0.03, Math.atan2(p.ty, p.tx), base(p) + H, base(p) + H + 0.2, false);
  }
}

/** steel W-beam guardrail on posts at offset o */
function guardrail(mb: MeshBuilder, run: Sample[], o: number, side: number, base: (p: Sample) => number): void {
  face(mb, STEEL, run, o, (p) => base(p) + 0.5, (p) => base(p) + 0.82, -side);
  face(mb, STEEL, run, o + side * 0.04, (p) => base(p) + 0.5, (p) => base(p) + 0.82, side);
  strip(mb, STEEL, run, Math.min(o, o + side * 0.04), Math.max(o, o + side * 0.04), (p) => base(p) + 0.82);
  for (let k = 0; k < run.length - 1; k++) {
    const p = run[k];
    const q = run[k + 1];
    for (let s = Math.ceil(p.s / 4) * 4; s < q.s; s += 4) {
      const f = (s - p.s) / (q.s - p.s || 1);
      const x = p.x + (q.x - p.x) * f;
      const y = p.y + (q.y - p.y) * f;
      const off = o + side * 0.14;
      planBox(mb, STEEL, x - p.ty * off, y + p.tx * off, 0.06, 0.06, Math.atan2(p.ty, p.tx), base(p) - 0.03, base(p) + 0.76);
    }
  }
}

/** a painted arrow pointing along the lane towards the junction (dir: +1 a→b) */
function arrow(chunks: Chunks, body: Sample[], s: number, off: number, dir: number): void {
  const p = lineAt(body, s);
  const fx = p.tx * dir;
  const fy = p.ty * dir;
  const rx = -fy;
  const ry = fx;
  const mb = chunks.at(p.x, p.y);
  const h = p.z + MARK_Y + 0.002;
  const c = { x: p.x - p.ty * off, y: p.y + p.tx * off };
  const pt = (a: number, b: number): V3 => [c.x + fx * a + rx * b, h, c.y + fy * a + ry * b];
  const uv = (v: V3): UV => [v[0], v[2]];
  // shaft and head
  const q = [pt(-2.2, -0.09), pt(0.6, -0.09), pt(0.6, 0.09), pt(-2.2, 0.09)];
  mb.quad(MARK, q[0], q[1], q[2], q[3], UP, [uv(q[0]), uv(q[1]), uv(q[2]), uv(q[3])]);
  const t = [pt(0.6, -0.3), pt(1.8, 0), pt(0.6, 0.3)];
  mb.tri(MARK, t[0], t[1], t[2], UP, [uv(t[0]), uv(t[1]), uv(t[2])]);
}

function disc(mb: MeshBuilder, key: string, x: number, y: number, h: number, r: number, seg: number): void {
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const p = (a: number, rr: number): V3 => [x + Math.cos(a) * rr, h, y + Math.sin(a) * rr];
    mb.tri(key, [x, h, y], p(a0, r), p(a1, r), UP, [[0.5, 0.5], [0.5 + Math.cos(a0) / 2, 0.5 + Math.sin(a0) / 2], [0.5 + Math.cos(a1) / 2, 0.5 + Math.sin(a1) / 2]]);
    mb.quad(CURB, p(a0, r), p(a1, r), p(a1, r + 0.08), p(a0, r + 0.08), UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}

// ---- junctions ------------------------------------------------------------------------------------

function polygonTris(mb: MeshBuilder, key: string, poly: { x: number; y: number }[], h: number): void {
  if (poly.length < 3) return;
  const contour = poly.map((p) => new THREE.Vector2(p.x, p.y));
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch {
    return;
  }
  for (const [a, b, c] of tris) {
    const A = contour[a];
    const B = contour[b];
    const C = contour[c];
    if (!A || !B || !C) continue;
    mb.tri(key, [A.x, h, A.y], [B.x, h, B.y], [C.x, h, C.y], UP, [
      [A.x, A.y],
      [B.x, B.y],
      [C.x, C.y],
    ]);
  }
}

/** a polyline as fake samples (for the strip / face helpers): tangent from the neighbours */
function asSamples(pts: { x: number; y: number }[], z: number): Sample[] {
  const out: Sample[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    if (i) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    out.push({ x: pts[i].x, y: pts[i].y, z, tx: dx / l, ty: dy / l, s });
  }
  return out;
}

function junctionMeshes(j: JunctionGeom, chunks: Chunks): void {
  if (!j.asphalt.length) return;
  const mb = chunks.at(j.x, j.y);
  const hA = j.z + ASPHALT_Y;
  const hS = j.z + SIDEWALK_H;
  polygonTris(mb, 'asphalt', j.asphalt, hA);
  const painted = j.kind === 'junction' && j.ends.length >= 3;
  for (const c of j.corners) {
    const n = c.kerb.length;
    if (n < 2) continue;
    // sidewalk quads between the kerb line and the outer line
    if (c.walk) {
      for (let k = 0; k < n - 1; k++) {
        const a = c.kerb[k];
        const b = c.kerb[k + 1];
        const d = c.outer[k];
        const e = c.outer[k + 1];
        if (Math.hypot(a.x - d.x, a.y - d.y) < 0.05 && Math.hypot(b.x - e.x, b.y - e.y) < 0.05) continue;
        mb.quad('pavers', [a.x, hS, a.y], [b.x, hS, b.y], [e.x, hS, e.y], [d.x, hS, d.y], UP, [
          [a.x, a.y],
          [b.x, b.y],
          [e.x, e.y],
          [d.x, d.y],
        ]);
      }
    }
    // kerb stones along the corner (painted red-white at real junctions)
    const top = c.walk ? hS + 0.005 : hA + 0.1;
    let along = 0;
    for (let k = 0; k < n - 1; k++) {
      const a = c.kerb[k];
      const b = c.kerb[k + 1];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-3) continue;
      // face looks back to the junction (towards the asphalt): the inner side of the kerb line
      const ox = c.outer[k].x - a.x;
      const oy = c.outer[k].y - a.y;
      let nx = -(b.y - a.y) / L;
      let nz = (b.x - a.x) / L;
      if (nx * ox + nz * oy > 0) {
        nx = -nx;
        nz = -nz;
      }
      const key = painted ? (Math.floor(along / 0.5) % 2 ? CURB_WHITE : CURB_RED) : CURB;
      along += L;
      mb.quad(key, [a.x, hA, a.y], [b.x, hA, b.y], [b.x, top, b.y], [a.x, top, a.y], [nx, 0, nz], [[0, 0], [L, 0], [L, top - hA], [0, top - hA]]);
      if (c.walk) {
        // the kerb's top: 16 cm towards the sidewalk
        const w = 0.16;
        const ka = { x: a.x - nx * w, y: a.y - nz * w };
        const kb = { x: b.x - nx * w, y: b.y - nz * w };
        mb.quad(key, [a.x, top, a.y], [b.x, top, b.y], [kb.x, top, kb.y], [ka.x, top, ka.y], UP, [[0, 0], [L, 0], [L, w], [0, w]]);
      }
    }
    // the outer edge of the sidewalk, down to the ground
    if (c.walk && j.z < 0.1) {
      const pts = asSamples(c.outer, j.z);
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 1e-3) continue;
        const kk = c.kerb[k];
        let nx = -(b.y - a.y) / L;
        let nz = (b.x - a.x) / L;
        if (nx * (a.x - kk.x) + nz * (a.y - kk.y) < 0) {
          nx = -nx;
          nz = -nz;
        }
        mb.quad('concrete-smooth', [a.x, 0, a.y], [b.x, 0, b.y], [b.x, hS, b.y], [a.x, hS, a.y], [nx, 0, nz], [[0, 0], [L, 0], [L, hS], [0, hS]]);
      }
    }
  }
  if (j.z > 0.12) raisedJunction(mb, j);
  if (j.ring) roundaboutIsland(mb, j);
}

/** The sides of a junction on a bridge or a bank: fascia or retaining wall, underside and parapet. */
function raisedJunction(mb: MeshBuilder, j: JunctionGeom): void {
  const high = j.z >= SOLID_DECK;
  const W = 0.45;
  for (const c of j.corners) {
    const top = j.z + (c.walk ? SIDEWALK_H : ASPHALT_Y);
    const pts = asSamples(c.outer.filter((p, k) => !k || Math.hypot(p.x - c.outer[k - 1].x, p.y - c.outer[k - 1].y) > 0.02), j.z);
    if (pts.length < 2) continue;
    // (a corner runs from the right side of one road to the left side of the next: outside is on its left)
    strip(mb, CONCRETE, pts, -W, 0, () => top);
    if (high) face(mb, CONCRETE, pts, -W, () => j.z - DECK_THICKNESS, () => top, -1);
    else face(mb, STONE, pts, -W, () => 0, () => top, -1);
    if (j.z > RAIL_FROM) parapet(mb, pts, -W, -1, () => top);
  }
  if (!high) return;
  const h = j.z - DECK_THICKNESS;
  let tris: number[][] = [];
  const contour = j.outer.map((p) => new THREE.Vector2(p.x, p.y));
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch {
    return;
  }
  for (const [a, b, c] of tris) {
    const [A, B, C] = [contour[a], contour[b], contour[c]];
    if (A && B && C) mb.tri(CONCRETE, [A.x, h, A.y], [B.x, h, B.y], [C.x, h, C.y], DOWN, [[A.x, A.y], [B.x, B.y], [C.x, C.y]]);
  }
}

function roundaboutIsland(mb: MeshBuilder, j: JunctionGeom): void {
  const ring = j.ring!;
  const seg = 48;
  const apron = Math.max(1.2, ring.island - 1.6);
  const hA = j.z + ASPHALT_Y;
  const hP = j.z + 0.075;
  const hI = j.z + ISLAND_H + 0.05;
  const pt = (a: number, r: number, h: number): V3 => [j.x + Math.cos(a) * r, h, j.y + Math.sin(a) * r];
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    // grass island, mountable cobbled apron, kerbs
    mb.tri('grass', [j.x, hI, j.y], pt(a0, apron, hI), pt(a1, apron, hI), UP, [[j.x, j.y], [j.x + Math.cos(a0) * apron, j.y + Math.sin(a0) * apron], [j.x + Math.cos(a1) * apron, j.y + Math.sin(a1) * apron]]);
    const uvs = (r0: number, r1: number): [UV, UV, UV, UV] => [
      [j.x + Math.cos(a0) * r0, j.y + Math.sin(a0) * r0],
      [j.x + Math.cos(a1) * r0, j.y + Math.sin(a1) * r0],
      [j.x + Math.cos(a1) * r1, j.y + Math.sin(a1) * r1],
      [j.x + Math.cos(a0) * r1, j.y + Math.sin(a0) * r1],
    ];
    mb.quad('cobblestone', pt(a0, apron + 0.15, hP), pt(a1, apron + 0.15, hP), pt(a1, ring.island, hP), pt(a0, ring.island, hP), UP, uvs(apron + 0.15, ring.island));
    const n0: V3 = [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)];
    const L = ((a1 - a0) * ring.island) | 0;
    mb.quad(CURB, pt(a0, ring.island, hA), pt(a1, ring.island, hA), pt(a1, ring.island, hP), pt(a0, ring.island, hP), n0, [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
    mb.quad(k % 2 ? CURB_WHITE : CURB_RED, pt(a0, apron, hP), pt(a1, apron, hP), pt(a1, apron, hI), pt(a0, apron, hI), n0, [[0, 0], [1, 0], [1, 0.1], [0, 0.1]]);
    mb.quad(k % 2 ? CURB_WHITE : CURB_RED, pt(a0, apron, hI), pt(a1, apron, hI), pt(a1, apron + 0.15, hP + 0.004), pt(a0, apron + 0.15, hP + 0.004), UP, [[0, 0], [1, 0], [1, 0.15], [0, 0.15]]);
  }
}

/** for the 2D plan: the asphalt outlines of an edge (left / right of the median) as polygons */
export function edgeOutline(e: EdgeGeom, o0: number, o1: number): { x: number; y: number }[] {
  const a = e.body.map((p) => ({ x: p.x - p.ty * o0, y: p.y + p.tx * o0 }));
  const b = e.body.map((p) => ({ x: p.x - p.ty * o1, y: p.y + p.tx * o1 })).reverse();
  return [...a, ...b];
}

export type { EdgeEnd };
