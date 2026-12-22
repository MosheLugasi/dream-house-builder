/**
 * A floor's plan on a sheet of paper, to scale: what a ruler measures on the page is what the house measures,
 * divided by the scale. Coloured like the plan on the screen, or as a colouring page (outlines only).
 */
import { getFurniture, itemSize, resolveColors } from '../catalog';
import { getOpeningDef } from '../catalog/openings';
import { finishes } from '../materials/finishes';
import { levelBalconyShapes } from '../model/balcony';
import { add, dist, mul, norm, sub } from '../model/geom';
import { getGraph, styleOfRoom } from '../model/graph';
import { liftsArriving } from '../model/liftPlan';
import type { Building, FurnitureItem, Vec2 } from '../model/types';
import { drawLevelBalconies } from './balconyPlan';

export interface SheetOptions {
  /** an outline to colour in */
  outline: boolean;
  furniture: boolean;
  measures: boolean;
}

export interface Paper {
  /** mm */
  w: number;
  h: number;
}
export const A4: Paper = { w: 210, h: 297 };
/** what most printers cannot print on, mm */
const EDGE = 9;
const HEAD = 13;
const FOOT = 14;
/** room for the measures around the house, mm */
const AROUND = 8;
/** 1 : n */
export const SCALES = [10, 20, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000];

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The outline of all the floors (walls and balconies): every sheet shows the same piece of ground. */
export function planBox(b: Building): Box | null {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (p: Vec2, r = 0) => {
    box.x0 = Math.min(box.x0, p.x - r);
    box.y0 = Math.min(box.y0, p.y - r);
    box.x1 = Math.max(box.x1, p.x + r);
    box.y1 = Math.max(box.y1, p.y + r);
  };
  for (const l of b.levels) {
    for (const w of l.walls) for (const p of [w.a, w.b]) grow(p, w.thickness / 2);
    for (const s of levelBalconyShapes(l).values()) for (const p of s?.poly ?? []) grow(p);
  }
  return box.x0 < Infinity ? box : null;
}

/** The scales (1 : n) at which the house fits on a page, the biggest drawing first, and how the page lies. */
export function fittingScales(box: Box, paper: Paper = A4): Array<{ scale: number; landscape: boolean }> {
  const w = (box.x1 - box.x0) * 1000;
  const h = (box.y1 - box.y0) * 1000;
  const out: Array<{ scale: number; landscape: boolean }> = [];
  for (const scale of SCALES) {
    const fits = (landscape: boolean) => {
      const [pw, ph] = landscape ? [paper.h, paper.w] : [paper.w, paper.h];
      return w / scale <= pw - 2 * (EDGE + AROUND) && h / scale <= ph - 2 * EDGE - HEAD - FOOT - 2 * AROUND;
    };
    const wide = w >= h;
    if (fits(wide)) out.push({ scale, landscape: wide });
    else if (fits(!wide)) out.push({ scale, landscape: !wide });
  }
  return out;
}

/** "סנטימטר על הדף הוא 75 סנטימטר בבית" */
export function scaleWords(scale: number): string {
  const real = scale % 100 === 0 ? (scale === 100 ? 'מטר אחד' : `${scale / 100} מטר`) : scale === 50 ? 'חצי מטר' : `${scale} ס"מ`;
  return `1 ס"מ על הדף = ${real} בבית`;
}

const INK = '#2b2f36';

/**
 * Turns whatever is drawn into outlines: every filled shape becomes white with a thin line around it. Shadows
 * and other see-through tones are left out.
 */
export function outlined(ctx: CanvasRenderingContext2D, line: () => number): CanvasRenderingContext2D {
  let fill: unknown = '#000';
  let stroke: unknown = '#000';
  const faint = (c: unknown): boolean => {
    if (ctx.globalAlpha < 0.45) return true;
    if (typeof c !== 'string') return false;
    const m = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(c.trim());
    if (m) return Number(m[1]) < 0.45;
    return /^#[0-9a-f]{8}$/i.test(c) && parseInt(c.slice(7), 16) < 115;
  };
  const ink = (draw: () => void, edge: () => void) => {
    if (faint(fill)) return;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    draw();
    ctx.strokeStyle = INK;
    ctx.lineWidth = line();
    ctx.setLineDash([]);
    edge();
    ctx.restore();
  };
  const own: Record<string, unknown> = {
    fill: (...a: [CanvasFillRule?]) => ink(() => ctx.fill(...a), () => ctx.stroke()),
    fillRect: (x: number, y: number, w: number, h: number) => ink(() => ctx.fillRect(x, y, w, h), () => ctx.strokeRect(x, y, w, h)),
    stroke: (...a: []) => {
      if (faint(stroke)) return;
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = INK;
      // (thick strokes are pipes and frames: a line along them says enough)
      ctx.lineWidth = Math.min(ctx.lineWidth, line());
      ctx.stroke(...a);
      ctx.restore();
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      if (faint(stroke)) return;
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.min(ctx.lineWidth, line());
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    },
    save: () => {
      kept.push([fill, stroke]);
      ctx.save();
    },
    restore: () => {
      [fill, stroke] = kept.pop() ?? [fill, stroke];
      ctx.restore();
    },
  };
  const kept: Array<[unknown, unknown]> = [];
  return new Proxy(ctx, {
    get(t, key) {
      if (typeof key === 'string' && Object.hasOwn(own, key)) return own[key];
      if (key === 'fillStyle') return fill;
      if (key === 'strokeStyle') return stroke;
      const v = Reflect.get(t, key, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
    set(t, key, v) {
      if (key === 'fillStyle') fill = v;
      else if (key === 'strokeStyle') stroke = v;
      return Reflect.set(t, key, v, t);
    },
  });
}

/** Draw one floor on a page; `ctx` is `px` pixels per millimetre and stands at the page's corner. */
export function drawSheet(ctx: CanvasRenderingContext2D, b: Building, index: number, box: Box, scale: number, landscape: boolean, px: number, o: SheetOptions, paper: Paper = A4): void {
  const [pw, ph] = landscape ? [paper.h, paper.w] : [paper.w, paper.h];
  const lvl = b.levels[index];
  const graph = getGraph(lvl.walls);
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, pw, ph);
  const area = { x: EDGE, y: EDGE + HEAD, w: pw - 2 * EDGE, h: ph - 2 * EDGE - HEAD - FOOT };
  ctx.strokeStyle = '#b9b4a8';
  ctx.lineWidth = 0.25;
  ctx.strokeRect(area.x, area.y, area.w, area.h);

  // ---- the house: metres from here on
  const k = 1000 / scale;
  const ox = area.x + area.w / 2 - ((box.x0 + box.x1) / 2) * k;
  const oy = area.y + area.h / 2 - ((box.y0 + box.y1) / 2) * k;
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.w, area.h);
  ctx.clip();
  ctx.translate(ox, oy);
  ctx.scale(k, k);
  const g = o.outline ? outlined(ctx, () => 0.22 / k) : ctx;
  const trace = (pts: readonly Vec2[]) => {
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  };
  if (!o.outline) {
    for (const room of graph.rooms) {
      ctx.beginPath();
      trace(room.polygon);
      for (const h of room.holes) trace(h);
      ctx.fillStyle = finishes.get(styleOfRoom(graph, room, lvl.roomStyles)?.floor ?? b.defaultFloor).color2d;
      ctx.globalAlpha = 0.45;
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
    }
  }
  drawLevelBalconies(g, lvl, 'current', k * px);
  const put = (f: FurnitureItem) => {
    const def = getFurniture(f.catalogId);
    if (!def) return;
    // (rugs and lamps would cover the page with lines)
    if (o.outline && def.mount === 'ceiling') return;
    g.save();
    g.translate(f.x, f.y);
    g.rotate(f.rotation);
    g.globalAlpha = def.mount === 'ceiling' ? 0.55 : 1;
    g.lineWidth = 0.02;
    g.lineJoin = 'round';
    if (f.mirror) g.scale(-1, 1);
    const size = itemSize(def, f);
    try {
      def.draw2d(g, resolveColors(def, f.colors), size);
    } catch {
      g.strokeRect(-size.w / 2, -size.d / 2, size.w, size.d);
    }
    g.restore();
  };
  const order = (f: FurnitureItem) => {
    const d = getFurniture(f.catalogId);
    return d?.walkable ? 0 : d?.mount === 'ceiling' ? 3 : d?.mount === 'wall' ? 2 : 1;
  };
  // stairs and lifts belong to the building, not to its furniture
  const fixed = (f: FurnitureItem) => !!(getFurniture(f.catalogId)?.stair || getFurniture(f.catalogId)?.lift);
  for (const f of index ? b.levels[index - 1].furniture : []) if (getFurniture(f.catalogId)?.stair) put(f);
  for (const l of liftsArriving(b.levels, index)) put(l.item);
  for (const f of lvl.furniture.slice().sort((p, q) => order(p) - order(q))) if (o.furniture || fixed(f)) put(f);
  ctx.fillStyle = o.outline ? INK : '#3d424b';
  for (const e of graph.edges) {
    ctx.beginPath();
    trace([e.aNeg, e.pa, e.aPos, e.bPos, e.pb, e.bNeg]);
    ctx.fill();
  }
  for (const op of lvl.openings) {
    const w = lvl.walls.find((x) => x.id === op.wallId);
    if (!w) continue;
    const d = norm(sub(w.b, w.a));
    const c = add(w.a, mul(d, op.offset));
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(Math.atan2(d.y, d.x));
    ctx.fillStyle = '#fff';
    ctx.fillRect(-op.width / 2, -w.thickness / 2 - 0.01, op.width, w.thickness + 0.02);
    getOpeningDef(op.style, op.type).draw2d(ctx, op, w.thickness);
    ctx.restore();
  }
  ctx.restore();

  // ---- words, in millimetres
  const at = (p: Vec2): Vec2 => ({ x: ox + p.x * k, y: oy + p.y * k });
  ctx.textBaseline = 'middle';
  const font = (mm: number, bold = false) => (ctx.font = `${bold ? '700 ' : ''}${mm}px system-ui, "Segoe UI", Arial, sans-serif`);
  ctx.direction = 'rtl';
  for (const room of graph.rooms) {
    const p = at(room.labelPoint);
    const name = styleOfRoom(graph, room, lvl.roomStyles)?.name ?? '';
    const size = `${room.area.toFixed(1)} מ"ר`;
    // (as large as the room allows)
    const side = Math.sqrt(room.area) * k;
    const mm = Math.max(1.7, Math.min(3.6, side / 9));
    ctx.textAlign = 'center';
    const rows = [...(name ? [name] : []), ...(o.measures ? [size] : [])];
    if (!rows.length) continue;
    font(mm, true);
    const tw = Math.max(...rows.map((r) => ctx.measureText(r).width)) + mm;
    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.fillRect(p.x - tw / 2, p.y - (rows.length * mm * 1.25) / 2, tw, rows.length * mm * 1.25);
    rows.forEach((r, i) => {
      font(i === 0 && name ? mm : mm * 0.85, i === 0 && !!name);
      ctx.fillStyle = i === 0 && name ? INK : '#5d626a';
      ctx.fillText(r, p.x, p.y + (i - (rows.length - 1) / 2) * mm * 1.2);
    });
  }
  if (o.measures) {
    const mm = 2.3;
    for (const w of lvl.walls) {
      const L = dist(w.a, w.b);
      if (L * k < 9) continue;
      const a = at(w.a);
      const c = at(w.b);
      const d = norm(sub(c, a));
      const e = graph.edges.find((x) => x.wallId === w.id);
      // outdoors where there is one
      const out = e && e.negRoom >= 0 && e.posRoom < 0 ? 1 : -1;
      const off = (w.thickness / 2) * k + 2.2;
      let turn = Math.atan2(d.y, d.x);
      if (turn > Math.PI / 2 + 0.01 || turn < -Math.PI / 2 + 0.01) turn += Math.PI;
      ctx.save();
      ctx.translate((a.x + c.x) / 2 - d.y * off * out, (a.y + c.y) / 2 + d.x * off * out);
      ctx.rotate(turn);
      font(mm);
      ctx.textAlign = 'center';
      const text = L.toFixed(2);
      const tw = ctx.measureText(text).width + 1;
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      ctx.fillRect(-tw / 2, -mm * 0.6, tw, mm * 1.2);
      ctx.fillStyle = '#5d626a';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
  }

  // ---- the head and the foot of the page
  ctx.textAlign = 'right';
  ctx.fillStyle = INK;
  font(6, true);
  const title = b.levels.length > 1 ? `${b.name} · ${lvl.name}` : b.name;
  ctx.fillText(title, pw - EDGE, EDGE + 5, pw - 2 * EDGE - 72);
  font(3.6);
  ctx.textAlign = 'left';
  ctx.fillText('האדריכל/ית: ______________________', EDGE, EDGE + 5.6);
  const y = ph - EDGE - 5;
  ctx.textAlign = 'right';
  font(3.8, true);
  ctx.fillText(`קנה מידה 1:${scale}`, pw - EDGE, y - 2.6);
  font(3.3);
  ctx.fillStyle = '#5d626a';
  ctx.fillText(scaleWords(scale), pw - EDGE, y + 2.4);
  // the bar: metres of the house, and centimetres of the page to check the printer with
  const metres = [1, 2, 5, 10, 20, 50].filter((m) => m * k <= 75).pop() ?? 1;
  const part = (metres * k) / 5;
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = i % 2 ? '#fff' : INK;
    ctx.fillRect(EDGE + i * part, y - 3, part, 1.8);
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.2;
  ctx.strokeRect(EDGE, y - 3, part * 5, 1.8);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  font(3);
  ctx.fillText(`${metres} מ' · על הדף ${((metres * k) / 10).toFixed(1)} ס"מ – בדקו עם סרגל`, EDGE, y + 2.4);
  ctx.restore();
}
