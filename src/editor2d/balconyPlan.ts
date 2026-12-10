import { add, dist, dot, mul, norm, perp, snapTo, sub } from '../model/geom';
import {
  BALCONY_MIN_WIDTH,
  balconyLook,
  levelBalconyShapes,
  planterSpots,
  railingChains,
  snapToExteriorWall,
  clampBalcony,
  getBalconyStyle,
  type BalconyLook,
  type BalconyShape,
} from '../model/balcony';
import type { Balcony, Level, Vec2 } from '../model/types';
import { finishes } from '../materials/finishes';

/** Balconies in the 2D plan: drawing, handles and drag maths (used by PlanView). */

const INK = '#3d424b';
const ACCENT = '#e2703a';
const OK = '#2a9d6a';
const BAD = '#d04040';

/** How a balcony is drawn: on the level being edited, or as a guide from the storey below / above. */
export type BalconyDrawMode = 'current' | 'below' | 'above' | 'ok' | 'bad';

/** Trace a closed polygon into the current path. */
function trace(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

/** Diagonal hatch over a polygon (plan meters). */
function hatch(ctx: CanvasRenderingContext2D, pts: Vec2[], step: number, color: string, width: number): void {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  ctx.save();
  ctx.beginPath();
  trace(ctx, pts);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  const span = maxY - minY;
  for (let x = Math.floor((minX - span) / step) * step; x <= maxX; x += step) {
    ctx.moveTo(x, maxY);
    ctx.lineTo(x + span, minY);
  }
  ctx.stroke();
  ctx.restore();
}

function polyline(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
}

/** Points every `step` meters along a polyline (ends included). */
function along(pts: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = dist(a, b);
    const n = Math.max(1, Math.round(L / step));
    for (let k = i ? 1 : 0; k <= n; k++) out.push(add(a, mul(sub(b, a), k / n)));
  }
  return out;
}

/** The railing line of a balcony, drawn after its kind (plan meters). */
function drawRailing(ctx: CanvasRenderingContext2D, shape: BalconyShape, look: BalconyLook, tint: string | null): void {
  const kind = look.railing;
  const metal = tint ?? look.color;
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'butt';
  if (kind === 'parapet') {
    for (const chain of railingChains(shape, 0.1)) {
      polyline(ctx, chain);
      ctx.strokeStyle = tint ?? '#8d8a84';
      ctx.lineWidth = 0.2;
      ctx.stroke();
      ctx.strokeStyle = tint ?? INK;
      ctx.lineWidth = 0.02;
      ctx.stroke();
    }
    return;
  }
  for (const chain of railingChains(shape, 0.05)) {
    if (kind === 'glass') {
      polyline(ctx, chain);
      ctx.strokeStyle = tint ?? 'rgba(120,180,205,0.9)';
      ctx.lineWidth = 0.07;
      ctx.stroke();
      ctx.strokeStyle = tint ?? '#4f6b78';
      ctx.lineWidth = 0.018;
      ctx.stroke();
      continue;
    }
    polyline(ctx, chain);
    ctx.strokeStyle = kind === 'wood' ? (tint ?? look.color) : metal;
    ctx.lineWidth = kind === 'wood' ? 0.07 : 0.035;
    ctx.stroke();
    // posts (and the scrolls of an ornate railing) as small marks along the line
    ctx.fillStyle = kind === 'wood' ? (tint ?? look.color) : metal;
    const step = kind === 'ornate' ? 0.4 : kind === 'wood' ? 1.2 : kind === 'rods' ? 1.2 : 1.6;
    for (const p of along(chain, step)) {
      ctx.beginPath();
      if (kind === 'ornate' || kind === 'rods') ctx.arc(p.x, p.y, kind === 'ornate' ? 0.045 : 0.035, 0, Math.PI * 2);
      else ctx.rect(p.x - 0.045, p.y - 0.045, 0.09, 0.09);
      ctx.fill();
    }
  }
}

/** Roof or pergola over a balcony: dashed outline (and rafters for a pergola). */
function drawCover(ctx: CanvasRenderingContext2D, shape: BalconyShape, look: BalconyLook, scale: number): void {
  if (look.cover === 'none') return;
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.globalAlpha *= 0.7;
  ctx.lineWidth = 1.2 / scale;
  ctx.setLineDash([6 / scale, 4 / scale]);
  ctx.beginPath();
  trace(ctx, shape.poly);
  ctx.stroke();
  if (look.cover === 'pergola') {
    const { frame, u0, u1, depth } = shape;
    const F = (u: number, v: number) => add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half + v));
    ctx.setLineDash([]);
    ctx.beginPath();
    for (let u = u0 + 0.2; u < u1 - 0.1; u += 0.45) {
      const a = F(u, 0);
      const b = F(u, depth);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  } else {
    // a roof: an X like a plan symbol for "above"
    const p = shape.pieces[0];
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    ctx.lineTo(p[2].x, p[2].y);
    ctx.moveTo(p[1].x, p[1].y);
    ctx.lineTo(p[3].x, p[3].y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw one balcony (plan meters; the context is already scaled). `scale` is px per meter (for
 * hairlines); guides from other storeys are dimmed and dashed, previews tinted green / red.
 */
export function drawBalconyShape(ctx: CanvasRenderingContext2D, shape: BalconyShape, mode: BalconyDrawMode, scale: number): void {
  const look = balconyLook(shape.balcony);
  ctx.save();
  if (mode === 'below' || mode === 'above') {
    ctx.globalAlpha = mode === 'below' ? 0.45 : 0.5;
    ctx.beginPath();
    trace(ctx, shape.poly);
    ctx.fillStyle = 'rgba(160,155,145,0.18)';
    if (mode === 'below') ctx.fill();
    ctx.setLineDash([7 / scale, 5 / scale]);
    ctx.lineWidth = 1.4 / scale;
    ctx.strokeStyle = mode === 'above' ? '#5b7f9a' : '#8b877e';
    ctx.stroke();
    ctx.restore();
    return;
  }
  const tint = mode === 'ok' ? OK : mode === 'bad' ? BAD : null;
  ctx.beginPath();
  trace(ctx, shape.poly);
  ctx.fillStyle = tint ?? finishes.get(look.floor).color2d;
  ctx.globalAlpha = tint ? 0.22 : look.walkable ? 0.6 : 0.4;
  ctx.fill();
  ctx.globalAlpha = tint ? 0.9 : 1;
  hatch(ctx, shape.poly, 0.16, tint ? `${tint}88` : 'rgba(61,66,75,0.28)', 1 / scale);
  // planters
  if (look.planters) {
    for (const s of planterSpots(shape, look.railing)) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rotation);
      ctx.fillStyle = tint ?? '#9a6a4a';
      ctx.fillRect(-s.hw, -s.hd, s.hw * 2, s.hd * 2);
      ctx.fillStyle = tint ? '#ffffff55' : '#5f8f3e';
      ctx.fillRect(-s.hw + 0.04, -s.hd + 0.04, s.hw * 2 - 0.08, s.hd * 2 - 0.08);
      ctx.restore();
    }
  }
  // slab outline
  ctx.beginPath();
  trace(ctx, shape.poly);
  ctx.strokeStyle = tint ?? INK;
  ctx.lineWidth = 1.2 / scale;
  ctx.stroke();
  drawRailing(ctx, shape, look, tint);
  drawCover(ctx, shape, look, scale);
  ctx.restore();
}

/** Draw the balconies of a level (plan meters). */
export function drawLevelBalconies(ctx: CanvasRenderingContext2D, level: Level | null | undefined, mode: BalconyDrawMode, scale: number): void {
  if (!level?.balconies?.length) return;
  for (const shape of levelBalconyShapes(level).values()) if (shape) drawBalconyShape(ctx, shape, mode, scale);
}

// ---- handles ------------------------------------------------------------------------------------

export type BalconyHandleKind = 'end0' | 'end1' | 'depth' | 'wrap';

/** A point on a balcony's frame: `u` along the wall, `v` out from its outer face. */
function framePoint(shape: BalconyShape, u: number, v: number): Vec2 {
  const { frame } = shape;
  return add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half + v));
}

/** Resize handles of a balcony (an end that sits on a building corner has none). */
export function balconyHandles(shape: BalconyShape): { kind: BalconyHandleKind; p: Vec2 }[] {
  const { u0, u1, depth, wrap } = shape;
  const out: { kind: BalconyHandleKind; p: Vec2 }[] = [];
  if (wrap?.end !== 'a') out.push({ kind: 'end0', p: framePoint(shape, u0, depth / 2) });
  if (wrap?.end !== 'b') out.push({ kind: 'end1', p: framePoint(shape, u1, depth / 2) });
  out.push({ kind: 'depth', p: framePoint(shape, (u0 + u1) / 2, depth) });
  if (wrap) {
    const c = wrap.corner;
    out.push({ kind: 'wrap', p: add(add(c.point, mul(c.leg, wrap.length)), mul(c.legOut, depth / 2)) });
  }
  return out;
}

/** The change a handle drag to plan point `p` asks for. */
export function balconyHandlePatch(shape: BalconyShape, handle: BalconyHandleKind, p: Vec2, step: number): Partial<Balcony> {
  const { frame, u0, u1, wrap } = shape;
  const b = shape.balcony;
  const style = getBalconyStyle(b.style);
  if (handle === 'depth') {
    const v = dot(sub(p, frame.wall.a), frame.out) - frame.half;
    return { depth: Math.max(style.minDepth, Math.min(style.maxDepth, snapTo(v, step))) };
  }
  if (handle === 'wrap' && wrap) {
    const s = dot(sub(p, wrap.corner.point), wrap.corner.leg);
    const length = Math.max(BALCONY_MIN_WIDTH, Math.min(wrap.corner.legMax - 0.05, snapTo(s, step)));
    return { wrap: { end: wrap.end, length } };
  }
  const u = snapTo(dot(sub(p, frame.wall.a), frame.dir), step);
  let a = u0;
  let c = u1;
  if (handle === 'end0') a = Math.max(frame.uMin, Math.min(u1 - BALCONY_MIN_WIDTH, u));
  else c = Math.min(frame.uMax, Math.max(u0 + BALCONY_MIN_WIDTH, u));
  return { width: c - a, offset: (a + c) / 2 };
}

/**
 * Moving a whole balcony: along its wall (keeping where it was grabbed) or onto another exterior
 * wall. A corner balcony jumps to the corner nearest to the cursor. null: nowhere to go.
 */
export function movedBalcony(level: Level, shape: BalconyShape, p: Vec2, grab: number, reach: number, step: number): { balcony: Balcony; sameWall: boolean } | null {
  const b = shape.balcony;
  const snap = snapToExteriorWall(level, p, reach, b.wallId);
  if (!snap) return null;
  const sameWall = snap.wallId === b.wallId && snap.side === shape.frame.side;
  const f = snap.frame;
  const next: Balcony = { ...b, wallId: snap.wallId, side: snap.side, offset: snapTo(snap.u - (sameWall ? grab : 0), step) };
  if (b.wrap) {
    const ends = (['a', 'b'] as const).filter((e) => (e === 'a' ? f.cornerA : f.cornerB));
    if (!ends.length) return null;
    const end = ends.sort((m, n) => Math.abs((m === 'a' ? f.uMin : f.uMax) - snap.u) - Math.abs((n === 'a' ? f.uMin : f.uMax) - snap.u))[0];
    const corner = (end === 'a' ? f.cornerA : f.cornerB)!;
    next.wrap = { end, length: Math.max(BALCONY_MIN_WIDTH, Math.min(b.wrap.length, corner.legMax - 0.05)) };
    next.offset = end === 'a' ? f.uMin + b.width / 2 : f.uMax - b.width / 2;
  }
  return { balcony: clampBalcony(level, next), sameWall };
}

/** Where along its wall a plan point is, relative to a balcony's middle (for grabbing it). */
export function grabOffset(shape: BalconyShape, p: Vec2): number {
  return dot(sub(p, shape.frame.wall.a), shape.frame.dir) - shape.balcony.offset;
}

// ---- screen-space overlay -----------------------------------------------------------------------

export interface PlanPainter {
  ctx: CanvasRenderingContext2D;
  scale: number;
  toScreen(p: Vec2): Vec2;
  dimension(a: Vec2, b: Vec2, offsetPx: number, color: string, bold?: boolean): void;
}

/** Selection outline, handles and sizes of a balcony (screen pixels). */
export function drawBalconySelection(P: PlanPainter, shape: BalconyShape): void {
  const { ctx } = P;
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  shape.poly.forEach((q, i) => {
    const s = P.toScreen(q);
    if (i) ctx.lineTo(s.x, s.y);
    else ctx.moveTo(s.x, s.y);
  });
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  for (const h of balconyHandles(shape)) {
    const s = P.toScreen(h.p);
    ctx.beginPath();
    if (h.kind === 'depth' || h.kind === 'wrap') ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
    else ctx.rect(s.x - 5, s.y - 7, 10, 14);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = ACCENT;
    ctx.stroke();
  }
  ctx.restore();
  balconyDimensions(P, shape, ACCENT);
}

/** Width (and corner leg) along the outer edge, depth across it. */
export function balconyDimensions(P: PlanPainter, shape: BalconyShape, color: string): void {
  const { u0, u1, depth, wrap } = shape;
  const a = framePoint(shape, u0, depth);
  const b = framePoint(shape, u1, depth);
  // keep the label outside the balcony: offset away from the wall
  const d = norm(sub(P.toScreen(b), P.toScreen(a)));
  const n = perp(d);
  const out = P.toScreen(framePoint(shape, 0, 1));
  const base = P.toScreen(framePoint(shape, 0, 0));
  const sign = dot(sub(out, base), n) >= 0 ? 1 : -1;
  P.dimension(a, b, 14 * sign, color, true);
  const m0 = framePoint(shape, (u0 + u1) / 2, 0);
  const m1 = framePoint(shape, (u0 + u1) / 2, depth);
  P.dimension(m0, m1, 14, color, true);
  if (wrap) {
    const c = wrap.corner;
    const e0 = add(c.point, mul(c.legOut, depth));
    const e1 = add(e0, mul(c.leg, wrap.length));
    const dd = norm(sub(P.toScreen(e1), P.toScreen(e0)));
    const nn = perp(dd);
    const o = P.toScreen(add(e0, c.legOut));
    const s = dot(sub(o, P.toScreen(e0)), nn) >= 0 ? 1 : -1;
    P.dimension(e0, e1, 14 * s, color, true);
  }
}

/** Small name tags on the balconies of the level (screen pixels). */
export function drawBalconyLabels(P: PlanPainter, level: Level): void {
  if (P.scale < 26 || !level.balconies?.length) return;
  const { ctx } = P;
  ctx.save();
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const shape of levelBalconyShapes(level).values()) {
    if (!shape || shape.depth * P.scale < 22) continue;
    const name = getBalconyStyle(shape.balcony.style).name;
    const s = P.toScreen(shape.center);
    const w = ctx.measureText(name).width + 10;
    // only where the tag fits inside the balcony's main part
    const xs = shape.pieces[0].map((q) => P.toScreen(q).x);
    if (w > Math.max(...xs) - Math.min(...xs) - 4) continue;
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillRect(s.x - w / 2, s.y - 8, w, 16);
    ctx.fillStyle = INK;
    ctx.fillText(name, s.x, s.y + 0.5);
  }
  ctx.restore();
}

/** A short message pill next to the cursor (why a balcony cannot go there). */
export function drawCursorNote(P: PlanPainter, at: Vec2, text: string): void {
  const { ctx } = P;
  const s = P.toScreen(at);
  ctx.save();
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 14;
  ctx.fillStyle = 'rgba(208,64,64,0.92)';
  ctx.fillRect(s.x - w / 2, s.y + 18, w, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, s.x, s.y + 28.5);
  ctx.restore();
}
