import type { EdgeGeom, JunctionGeom, Sample } from '../model/roads/geometry';
import { roadQuery } from '../model/roads/query';
import { edgeMiddle } from '../model/roads/edit';
import type { StreetNetwork } from '../model/roads/types';
import type { Site, Vec2 } from '../model/types';

/** The street network on the site map (world coordinates: the context is already scaled to meters). */

const C = {
  asphalt: '#70747b',
  bridge: '#7d8188',
  sidewalk: '#d4cfc4',
  mark: '#f6f4ea',
  yellow: '#e2b12c',
  grass: '#8fb86a',
  apron: '#b7a993',
  rail: '#4a4f57',
  shadow: 'rgba(0,0,0,0.22)',
  label: '#2f3339',
};

const offsetLine = (line: Sample[], o: number): Vec2[] => line.map((p) => ({ x: p.x - p.ty * o, y: p.y + p.tx * o }));

function poly(ctx: CanvasRenderingContext2D, pts: Vec2[], close = true): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (close) ctx.closePath();
}

function band(ctx: CanvasRenderingContext2D, line: Sample[], o0: number, o1: number, color: string): void {
  if (line.length < 2) return;
  poly(ctx, [...offsetLine(line, o0), ...offsetLine(line, o1).reverse()]);
  ctx.fillStyle = color;
  ctx.fill();
}

function stroke(ctx: CanvasRenderingContext2D, pts: Vec2[], color: string, width: number, dash: number[] = []): void {
  if (pts.length < 2) return;
  poly(ctx, pts, false);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawEdge(ctx: CanvasRenderingContext2D, e: EdgeGeom, px: number): void {
  const sp = e.spec;
  const line = e.body;
  if (line.length < 2) return;
  const raised = e.zMax > 0.3;
  if (raised) band(ctx, line.map((p) => ({ ...p, x: p.x + 0.8, y: p.y + 0.8 })), -sp.left - 0.6, sp.right + 0.6, C.shadow);
  if (sp.sidewalk > 0) band(ctx, line, -sp.left - sp.sidewalk, sp.right + sp.sidewalk, C.sidewalk);
  band(ctx, line, -sp.left - (sp.sidewalk > 0 ? 0 : 0.5), sp.right + (sp.sidewalk > 0 ? 0 : 0.5), raised ? C.bridge : C.asphalt);
  if (sp.median) band(ctx, line, -sp.median.half, sp.median.half, sp.median.kind === 'grass' ? C.grass : '#c9c6bd');
  // lane markings (only when they would show)
  if (px < 0.25) {
    const w = Math.max(0.15, px * 1.2);
    const lanes = sp.lanes.slice().sort((a, b) => a.off - b.off);
    for (let k = 0; k < lanes.length - 1; k++) {
      const l1 = lanes[k];
      const l2 = lanes[k + 1];
      const at = (l1.off + l1.w / 2 + l2.off - l2.w / 2) / 2;
      if (sp.median && Math.abs(at) < sp.median.half + 0.1) continue;
      const centre = l1.dir !== l2.dir;
      if (centre && sp.centre === 'none') continue;
      const color = centre && sp.centre === 'double' ? C.yellow : C.mark;
      stroke(ctx, offsetLine(line, at), color, w, centre && sp.centre !== 'dashed' ? [] : [3, 4.5]);
    }
  }
  if (raised) {
    // parapets
    stroke(ctx, offsetLine(line, -sp.left - 0.5), C.rail, Math.max(0.3, px * 1.5));
    stroke(ctx, offsetLine(line, sp.right + 0.5), C.rail, Math.max(0.3, px * 1.5));
  } else if (sp.edge !== 'kerb') {
    stroke(ctx, offsetLine(line, -sp.left - 0.4), C.rail, Math.max(0.12, px), [2, 0.6]);
    stroke(ctx, offsetLine(line, sp.right + 0.4), C.rail, Math.max(0.12, px), [2, 0.6]);
  }
  // one-way: arrows along the street
  if (sp.oneWay && px < 0.4) {
    ctx.fillStyle = C.mark;
    for (let s = 12; s < e.len - e.trimA - e.trimB - 6; s += 24) {
      const i = Math.min(line.length - 1, Math.round((s / Math.max(1, e.len - e.trimA - e.trimB)) * (line.length - 1)));
      const p = line[i];
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.atan2(p.ty, p.tx));
      ctx.beginPath();
      ctx.moveTo(1.6, 0);
      ctx.lineTo(-1, -0.9);
      ctx.lineTo(-1, 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

function drawJunction(ctx: CanvasRenderingContext2D, j: JunctionGeom): void {
  if (j.outer.length > 2) {
    poly(ctx, j.outer);
    ctx.fillStyle = C.sidewalk;
    ctx.fill();
  }
  if (j.asphalt.length > 2) {
    poly(ctx, j.asphalt);
    ctx.fillStyle = j.z > 0.3 ? C.bridge : C.asphalt;
    ctx.fill();
  }
  if (j.ring) {
    ctx.beginPath();
    ctx.arc(j.x, j.y, j.ring.island + 1.2, 0, Math.PI * 2);
    ctx.fillStyle = C.apron;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(j.x, j.y, j.ring.island, 0, Math.PI * 2);
    ctx.fillStyle = C.grass;
    ctx.fill();
  }
}

/** Draw the site's street network (skips the grid cells, which the cell renderer draws). */
export function drawStreets(ctx: CanvasRenderingContext2D, site: Site, px: number): void {
  if (!site.streets?.edges.length) return;
  const g = roadQuery(site).geom;
  ctx.save();
  ctx.lineJoin = 'round';
  // at grade first, then the bridges over them
  for (const pass of [false, true]) {
    for (const e of g.edges) if (!e.cell && e.zMax > 0.3 === pass) drawEdge(ctx, e, px);
    for (const j of g.junctions) if (j.kind !== 'cell' && j.z > 0.3 === pass) drawJunction(ctx, j);
  }
  ctx.restore();
}

/** Street names along the streets (screen space: `toScreen` maps world → screen). */
export function drawStreetNames(ctx: CanvasRenderingContext2D, site: Site, toScreen: (p: Vec2) => Vec2, scale: number): void {
  if (!site.streets?.edges.length || scale < 2.2) return;
  const g = roadQuery(site).geom;
  ctx.save();
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const seen = new Set<string>();
  for (const e of g.edges) {
    if (e.cell || !e.name || e.body.length < 2) continue;
    const len = e.len - e.trimA - e.trimB;
    if (len * scale < ctx.measureText(e.name).width + 30) continue;
    // one label per street name and ~150 m
    const key = `${e.name}:${Math.round(e.body[0].x / 150)},${Math.round(e.body[0].y / 150)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = e.body[Math.floor(e.body.length / 2)];
    const s = toScreen(p);
    let ang = Math.atan2(p.ty, p.tx);
    if (ang > Math.PI / 2) ang -= Math.PI;
    if (ang < -Math.PI / 2) ang += Math.PI;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(ang);
    const w = ctx.measureText(e.name).width + 10;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.beginPath();
    ctx.roundRect(-w / 2, -8, w, 16, 5);
    ctx.fill();
    ctx.fillStyle = C.label;
    ctx.fillText(e.name, 0, 0.5);
    ctx.restore();
  }
  ctx.restore();
}

/** The selected street: outline, its end nodes and the bend handle (screen space). */
export function drawStreetSelection(ctx: CanvasRenderingContext2D, site: Site, edgeId: string, toScreen: (p: Vec2) => Vec2, accent: string): void {
  const net = site.streets;
  const e = net?.edges.find((x) => x.id === edgeId);
  if (!net || !e) return;
  const g = roadQuery(site).geom.edgeById.get(edgeId);
  ctx.save();
  if (g) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    poly(ctx, g.line.map(toScreen), false);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const dot = (p: Vec2, r: number, fill: string) => {
    const s = toScreen(p);
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  };
  for (const id of [e.a, e.b]) {
    const n = net.nodes.find((x) => x.id === id);
    if (n) dot(n, 6, '#fff');
  }
  const m = edgeMiddle(net, e);
  if (m) dot(m, 7, accent);
  ctx.restore();
}

/** the bend handle of a street (world) */
export const streetHandle = (net: StreetNetwork, edgeId: string): Vec2 | null => {
  const e = net.edges.find((x) => x.id === edgeId);
  return e ? edgeMiddle(net, e) : null;
};

/** Fill the ground the street network covers (asphalt, sidewalks, junctions, roundabouts), world coordinates. */
export function fillStreetFootprint(ctx: CanvasRenderingContext2D, site: Site): void {
  if (!site.streets?.edges.length) return;
  const g = roadQuery(site).geom;
  for (const e of g.edges) {
    if (e.cell || e.body.length < 2) continue;
    const sp = e.spec;
    poly(ctx, [...offsetLine(e.body, -sp.left - sp.sidewalk - 0.6), ...offsetLine(e.body, sp.right + sp.sidewalk + 0.6).reverse()]);
    ctx.fill();
  }
  for (const j of g.junctions) {
    if (j.kind === 'cell') continue;
    if (j.outer.length > 2) {
      poly(ctx, j.outer);
      ctx.fill();
    }
    if (j.ring) {
      ctx.beginPath();
      ctx.arc(j.x, j.y, j.ring.outer + 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
