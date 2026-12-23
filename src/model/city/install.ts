import type { Project } from '../types';
import { buildRoadGeometry } from '../roads/geometry';
import type { StreetNetwork } from '../roads/types';
import { cityStreets, cityZones } from './map';
import { fillZone } from './fill';

/** the half-size of a site with the city (the ring highway and the land beyond it fit inside) */
export const CITY_SIZE = 480;

/** Does the project already have the sample city's streets? */
export const hasCity = (p: Pick<Project, 'site'>): boolean => !!p.site.streets?.edges.some((e) => e.id.startsWith('c-'));

/**
 * Add the city round the neighbourhood: its street network, a bigger site and the districts' content
 * (`fillZone`), appended after everything already there (missions and games find places by order).
 * Idempotent. Mutates `p` (call inside `update()` for the store's project). Returns whether it changed.
 * In a project of one's own, generated things that would land on something already there are left out.
 */
export function installCity(p: Project): boolean {
  if (hasCity(p)) return false;
  const city = cityStreets();
  const own: StreetNetwork = p.site.streets ?? { nodes: [], edges: [] };
  const taken = new Set(own.nodes.map((n) => n.id));
  p.site.streets = {
    nodes: [...own.nodes, ...city.nodes.filter((n) => !taken.has(n.id))],
    edges: [...own.edges, ...city.edges],
  };
  p.site.size = Math.max(p.site.size ?? 150, CITY_SIZE);

  // what is already on the site (circles: x, y, r) – generated content keeps off it
  const busy: Array<[number, number, number]> = [];
  for (const f of p.site.props) busy.push([f.x, f.y, 1.5]);
  for (const b of p.buildings) {
    let r = 6;
    for (const l of b.levels) for (const w of l.walls) r = Math.max(r, Math.hypot(w.a.x, w.a.y) + 1, Math.hypot(w.b.x, w.b.y) + 1);
    busy.push([b.x, b.y, r]);
  }
  for (const a of p.site.areas) busy.push([(a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2, Math.hypot(a.x1 - a.x0, a.y1 - a.y0) / 2]);
  const free = (x: number, y: number, r: number) => !busy.some(([bx, by, br]) => (bx - x) ** 2 + (by - y) ** 2 < (br + r) ** 2);
  const ids = new Set<string>([...p.site.props.map((f) => f.id), ...p.buildings.map((b) => b.id), ...p.site.areas.map((a) => a.id)]);

  const geom = buildRoadGeometry(p.site);
  for (const zone of cityZones(geom)) {
    const c = fillZone(zone);
    for (const b of c.buildings) if (!ids.has(b.id) && free(b.x, b.y, 4)) p.buildings.push(b);
    for (const f of c.props) if (!ids.has(f.id) && free(f.x, f.y, 0.5)) p.site.props.push(f);
    for (const a of c.areas) {
      // (an area may lie under things of its own zone, not under what was there before)
      const clash = busy.some(([bx, by, br]) => bx > a.x0 - br && bx < a.x1 + br && by > a.y0 - br && by < a.y1 + br);
      if (!ids.has(a.id) && !clash) p.site.areas.push(a);
    }
  }
  return true;
}
