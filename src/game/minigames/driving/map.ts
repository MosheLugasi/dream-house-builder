import type { RoadGeometry } from '../../../model/roads/geometry';
import { ROAD_CELL } from '../../../model/types';
import type { RoutePlan } from './route';
import type { RouteMap } from './store';

const r = (v: number) => Math.round(v * 10) / 10;

/** A small plan of the streets with the route on it, cropped to the route. */
export function routeMap(g: RoadGeometry, plan: Pick<RoutePlan, 'pts' | 'cum'>): RouteMap {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let route = '';
  const n = plan.cum.length;
  const at = (i: number) => ({ x: plan.pts[i * 3], y: plan.pts[i * 3 + 1] });
  for (let i = 0; i < n; i++) {
    const p = at(i);
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
    // (a point every few meters is plenty)
    if (i % 3 === 0 || i === n - 1) route += `${route ? 'L' : 'M'}${r(p.x)} ${r(p.y)}`;
  }
  const pad = 30;
  // not flatter than the frame it is shown in
  const w = Math.max(x1 - x0 + pad * 2, (y1 - y0 + pad * 2) * 1.5);
  const h = Math.max(y1 - y0 + pad * 2, w / 2.4);
  const box: RouteMap['box'] = [r((x0 + x1 - w) / 2), r((y0 + y1 - h) / 2), r(w), r(h)];
  const seen = (x: number, y: number) => x > box[0] - 40 && x < box[0] + w + 40 && y > box[1] - 40 && y < box[1] + h + 40;
  const roads: RouteMap['roads'] = [];
  for (const e of g.edges) {
    if (!e.line.some((p) => seen(p.x, p.y))) continue;
    let d = '';
    e.line.forEach((p, i) => {
      if (i % 4 === 0 || i === e.line.length - 1) d += `${d ? 'L' : 'M'}${r(p.x)} ${r(p.y)}`;
    });
    roads.push({ d, w: e.cell ? ROAD_CELL * 0.6 : e.spec.left + e.spec.right });
  }
  for (const j of g.junctions) {
    if (!j.ring || !seen(j.x, j.y)) continue;
    const q = j.ring.lane;
    roads.push({ d: `M${r(j.x - q)} ${r(j.y)}a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0`, w: 6 });
  }
  return { box, roads, route, start: at(0), end: at(n - 1) };
}
