import type { Vec2 } from '../types';

/**
 * Small 2D geometry for filling city zones (pure, no three.js): polygons, oriented boxes (the footprint
 * of a placed item) and the tests that keep zone content inside its polygon and apart.
 *
 * An oriented box uses the convention of a placed `FurnitureItem`: centre (x, y), half sizes along the
 * item's local X (`hw`) and local Z (`hd`, the depth; +Z is the item's front) and the plan rotation
 * `rot` – local X points along (cos rot, sin rot) and local Z (the front) along (-sin rot, cos rot).
 */
export interface OBB {
  x: number;
  y: number;
  hw: number;
  hd: number;
  rot: number;
}

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const norm = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
export const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Signed area (shoelace); positive when the vertices turn from +x towards +y. */
export function signedArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to the segment a–b. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, add(a, mul(ab, t))));
}

/** Distance from p to the polygon's boundary. */
export function distToBoundary(p: Vec2, poly: Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/** Do the segments a–b and c–d cross (touching counts)? */
export function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  // (nearly always far apart: a glance at their bounds first)
  const e = 1e-6;
  if (Math.max(a.x, b.x) + e < Math.min(c.x, d.x) || Math.max(c.x, d.x) + e < Math.min(a.x, b.x)) return false;
  if (Math.max(a.y, b.y) + e < Math.min(c.y, d.y) || Math.max(c.y, d.y) + e < Math.min(a.y, b.y)) return false;
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Vec2, q: Vec2, r: Vec2, v: number) => Math.abs(v) < 1e-9 && Math.min(p.x, q.x) - 1e-9 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-9 && Math.min(p.y, q.y) - 1e-9 <= r.y && r.y <= Math.max(p.y, q.y) + 1e-9;
  return on(a, b, c, d1) || on(a, b, d, d2) || on(c, d, a, d3) || on(c, d, b, d4);
}

export const axisX = (rot: number): Vec2 => ({ x: Math.cos(rot), y: Math.sin(rot) });
/** the item's front (+Z) direction in plan */
export const axisZ = (rot: number): Vec2 => ({ x: -Math.sin(rot), y: Math.cos(rot) });

/** Plan rotation that turns an item's front (+Z) towards `dir`. */
export function rotationFacing(dir: Vec2): number {
  return Math.atan2(-dir.x, dir.y);
}

export function obbCorners(o: OBB): Vec2[] {
  const ax = mul(axisX(o.rot), o.hw);
  const az = mul(axisZ(o.rot), o.hd);
  const c = { x: o.x, y: o.y };
  return [add(sub(c, ax), az), add(add(c, ax), az), sub(add(c, ax), az), sub(sub(c, ax), az)];
}

/** A local point of the box (local x, local z) in plan coordinates. */
export function obbPoint(o: OBB, lx: number, lz: number): Vec2 {
  const ax = axisX(o.rot);
  const az = axisZ(o.rot);
  return { x: o.x + ax.x * lx + az.x * lz, y: o.y + ax.y * lx + az.y * lz };
}

export function grow(o: OBB, m: number): OBB {
  return { ...o, hw: o.hw + m, hd: o.hd + m };
}

/** Is the box (grown by `margin`) entirely inside the polygon? */
export function obbInside(o: OBB, poly: Vec2[], margin = 0): boolean {
  const g = margin ? grow(o, margin) : o;
  const cs = obbCorners(g);
  for (const c of cs) if (!pointInPolygon(c, poly)) return false;
  for (let i = 0; i < 4; i++) {
    const a = cs[i];
    const b = cs[(i + 1) % 4];
    for (let j = 0; j < poly.length; j++) if (segmentsCross(a, b, poly[j], poly[(j + 1) % poly.length])) return false;
  }
  // (a reflex vertex of a concave polygon poking into the box)
  for (const p of poly) if (pointInObb(p, g, -1e-6)) return false;
  return true;
}

export function pointInObb(p: Vec2, o: OBB, margin = 0): boolean {
  const d = sub(p, o);
  return Math.abs(dot(d, axisX(o.rot))) <= o.hw + margin && Math.abs(dot(d, axisZ(o.rot))) <= o.hd + margin;
}

/** Separating-axis test of two boxes, each grown by `margin` / 2 (so `margin` is the free gap kept between them). */
export function obbOverlap(a: OBB, b: OBB, margin = 0): boolean {
  const m = margin / 2;
  // (the circles around them do not meet: nearly all of the pairs a town is laid out with)
  const r = Math.sqrt((a.hw + m) ** 2 + (a.hd + m) ** 2) + Math.sqrt((b.hw + m) ** 2 + (b.hd + m) ** 2);
  if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 > r * r) return false;
  const d = sub(b, a);
  for (const axis of [axisX(a.rot), axisZ(a.rot), axisX(b.rot), axisZ(b.rot)]) {
    const ra = (a.hw + m) * Math.abs(dot(axisX(a.rot), axis)) + (a.hd + m) * Math.abs(dot(axisZ(a.rot), axis));
    const rb = (b.hw + m) * Math.abs(dot(axisX(b.rot), axis)) + (b.hd + m) * Math.abs(dot(axisZ(b.rot), axis));
    if (Math.abs(dot(d, axis)) >= ra + rb - 1e-6) return false;
  }
  return true;
}

/** Axis-aligned bounds of a polygon. */
export function bounds(poly: Vec2[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/** Deterministic random numbers (mulberry32). */
export function seeded(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable 32-bit hash of a string (zone ids → seeds). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
