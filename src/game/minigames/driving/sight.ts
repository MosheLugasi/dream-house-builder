import { getFurniture, itemSize } from '../../../catalog';
import { roadFurniture } from '../../../model/roads/furniture';
import { lineAt } from '../../../model/roads/geometry';
import type { RoadQuery } from '../../../model/roads/query';
import { drivesIn, drivesOut } from '../../../model/roads/rules';
import { toSite, type Project } from '../../../model/types';
import { NO_ENTRY, noEntryId, type RoadLocator } from './locate';

/**
 * Signs and lights nobody can see: the player has planted a tree before the stop sign, put a house on the corner,
 * or laid the streets so that the sign has no room at all. Whoever misses such a sign made no mistake. Pure.
 */

/** heights of a driver's eye, of the face of a sign and of the lights over the road, m */
const EYE = 1.3;
const FACE = 2.3;
const LAMP = 2.75;
/** the driver looks for a sign from these distances before its line, m; seen from two of them is seen */
const LOOKS = [9, 15, 22];
const NEAR = 32;

interface Thing {
  x: number;
  y: number;
  /** half sizes, top, plan rotation */
  hw: number;
  hd: number;
  top: number;
  c: number;
  s: number;
}

/** Ids of the approaches (`rules.ts#Approach.id`) whose sign or light is missing or hidden. */
export function unseenSigns(loc: RoadLocator, project: Pick<Project, 'site' | 'buildings'>): Set<string> {
  const q: RoadQuery = loc.q;
  const f = roadFurniture(q);
  const things: Thing[] = [];
  const thing = (id: string, x: number, y: number, rotation: number, up: number, item?: Parameters<typeof itemSize>[1]) => {
    const def = getFurniture(id);
    if (!def) return;
    const { w, d, h } = itemSize(def, item);
    // (what is low, and what is only a post)
    if (up + h < 1.5 || Math.min(w, d) < 0.35 || (def.light && h > 2)) return;
    // (trees and the like are round, most things do not fill their box)
    things.push({ x, y, hw: w * 0.4, hd: d * 0.4, top: up + h, c: Math.cos(rotation), s: Math.sin(rotation) });
  };
  for (const it of project.site.props) thing(it.catalogId, it.x, it.y, it.rotation, it.elevation, it);
  for (const t of f.trees) thing(t.catalogId, t.x, t.y, 0, 0);
  const walls: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const b of project.buildings)
    for (const w of b.levels[0]?.walls ?? []) {
      const p = toSite(b, w.a);
      const r = toSite(b, w.b);
      walls.push({ x1: p.x, y1: p.y, x2: r.x, y2: r.y });
    }

  const out = new Set<string>();
  const signs = new Map<string, { x: number; y: number; fx: number; fy: number }>();
  for (const s of f.signs) if (s.approach) signs.set(s.kind === 'no-entry' ? NO_ENTRY + s.approach : s.approach, s);
  for (const s of f.signals) signs.set(s.approach, s);
  // (an arm holds the lights over the lanes)
  const over = new Set(f.signals.filter((s) => s.arm > 0).map((s) => s.approach));

  const sees = (sign: { x: number; y: number }, eyes: Array<{ x: number; y: number }>, face: number): boolean => {
    const near = things.filter((t) => Math.hypot(t.x - sign.x, t.y - sign.y) < NEAR);
    const about = walls.filter((w) => Math.min(Math.hypot(w.x1 - sign.x, w.y1 - sign.y), Math.hypot(w.x2 - sign.x, w.y2 - sign.y)) < NEAR + 12);
    let n = 0;
    for (const e of eyes) if (!about.some((w) => crosses(e, sign, w)) && !near.some((t) => covers(t, e, sign, face))) n++;
    return n >= Math.min(2, eyes.length);
  };

  for (const a of loc.approaches.values()) {
    if (a.kind === 'free') continue;
    const sign = signs.get(a.id);
    if (!sign) out.add(a.id);
    else if (!over.has(a.id)) {
      const body = a.edge.body;
      const s0 = body[0].s;
      const s1 = body[body.length - 1].s;
      const lane = a.edge.spec.lanes.filter((l) => l.dir === a.dir).pop();
      const eyes: Array<{ x: number; y: number }> = [];
      for (const back of LOOKS) {
        const s = a.dir > 0 ? s1 - a.line - back : s0 + a.line + back;
        if (s < s0 || s > s1) continue;
        const p = lineAt(body, s);
        const off = lane?.off ?? 0;
        eyes.push({ x: p.x - p.ty * off, y: p.y + p.tx * off });
      }
      if (!sees(sign, eyes, a.kind === 'signal' ? LAMP : FACE)) out.add(a.id);
    }
  }
  for (const j of q.geom.junctions)
    for (const e of j.ends) {
      if (!e.edge.spec.oneWay || drivesOut(e) || !j.ends.some((o) => o !== e && drivesIn(o))) continue;
      const id = noEntryId(e.edge.id, e.end);
      const sign = signs.get(id);
      // (seen by whoever comes round the corner, a few steps before it)
      if (!sign || !sees(sign, [{ x: sign.x + sign.fx * 8 - sign.fy * 3, y: sign.y + sign.fy * 8 + sign.fx * 3 }], FACE)) out.add(id);
    }
  return out;
}

/** the sight line runs through the thing */
function covers(t: Thing, eye: { x: number; y: number }, sign: { x: number; y: number }, face: number): boolean {
  // clip the line against the box, in the box's own directions
  const ex = (eye.x - t.x) * t.c + (eye.y - t.y) * t.s;
  const ey = -(eye.x - t.x) * t.s + (eye.y - t.y) * t.c;
  const dx = (sign.x - eye.x) * t.c + (sign.y - eye.y) * t.s;
  const dy = -(sign.x - eye.x) * t.s + (sign.y - eye.y) * t.c;
  let k0 = 0.03;
  let k1 = 0.99;
  for (const [o, d, h] of [
    [ex, dx, t.hw],
    [ey, dy, t.hd],
  ]) {
    if (Math.abs(d) < 1e-6) {
      if (Math.abs(o) > h) return false;
      continue;
    }
    const a = (-h - o) / d;
    const b = (h - o) / d;
    k0 = Math.max(k0, Math.min(a, b));
    k1 = Math.min(k1, Math.max(a, b));
  }
  // (the line climbs from the eye to the sign: lowest where it enters)
  return k0 < k1 && EYE + (face - EYE) * k0 < t.top;
}

function crosses(a: { x: number; y: number }, b: { x: number; y: number }, w: { x1: number; y1: number; x2: number; y2: number }): boolean {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const wx = w.x2 - w.x1;
  const wy = w.y2 - w.y1;
  const d = wx * ry - wy * rx;
  if (Math.abs(d) < 1e-9) return false;
  const u = ((a.x - w.x1) * ry - (a.y - w.y1) * rx) / d;
  const v = ((a.x - w.x1) * wy - (a.y - w.y1) * wx) / d;
  return u > 0 && u < 1 && v > 0 && v < 1;
}
