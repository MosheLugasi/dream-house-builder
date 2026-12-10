import type { Building, FurnitureItem, SiteArea } from '../types';
import type { CityZone } from './zones';
export interface ZoneContent { buildings: Building[]; props: FurnitureItem[]; areas: SiteArea[] }

/*
 * PLACEHOLDER (Team W). The city buildings team ships the real `fillZone`; this one only dresses a zone
 * with what the catalog already has – a paved / green / parking area, trees, benches, lamps, a kiosk or
 * a playground – so the bigger map is not empty before their buildings arrive. Same contract: pure,
 * deterministic, nothing crosses the polygon.
 */

type Vec = { x: number; y: number };

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inside(poly: Vec[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const a = poly[i];
    const b = poly[k];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function edgeDist(poly: Vec[], x: number, y: number): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const l2 = ux * ux + uy * uy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ux + (y - a.y) * uy) / l2));
    d = Math.min(d, Math.hypot(x - a.x - ux * t, y - a.y - uy * t));
  }
  return d;
}

function area(poly: Vec[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** a large axis-aligned rectangle inside the polygon (shrunk from the bounding box around the centre) */
function innerRect(poly: Vec[], margin: number): [number, number, number, number] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let cx = 0;
  let cy = 0;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
    cx += p.x / poly.length;
    cy += p.y / poly.length;
  }
  if (!inside(poly, cx, cy)) {
    cx = (x0 + x1) / 2;
    cy = (y0 + y1) / 2;
    if (!inside(poly, cx, cy)) return null;
  }
  const ok = (r: [number, number, number, number]) => {
    for (let k = 0; k <= 12; k++) {
      const f = k / 12;
      const pts: Vec[] = [
        { x: r[0] + (r[2] - r[0]) * f, y: r[1] },
        { x: r[0] + (r[2] - r[0]) * f, y: r[3] },
        { x: r[0], y: r[1] + (r[3] - r[1]) * f },
        { x: r[2], y: r[1] + (r[3] - r[1]) * f },
      ];
      for (const p of pts) if (!inside(poly, p.x, p.y) || edgeDist(poly, p.x, p.y) < margin) return false;
    }
    return true;
  };
  for (let s = 1; s > 0.05; s -= 0.05) {
    const r: [number, number, number, number] = [cx - (cx - x0) * s, cy - (cy - y0) * s, cx + (x1 - cx) * s, cy + (y1 - cy) * s];
    if (r[2] - r[0] > 4 && r[3] - r[1] > 4 && ok(r)) return r;
  }
  return null;
}

const KIT: Record<CityZone['kind'], { finish: string | null; trees: string[]; per: number; extras: string[]; cap: number }> = {
  downtown: { finish: 'pavers', trees: ['palm-tree', 'tree-cypress', 'bush'], per: 1400, extras: ['street-bench', 'planter', 'kiosk', 'trash-bin', 'bike-rack', 'fountain'], cap: 10 },
  commercial: { finish: 'pavers', trees: ['tree-cypress', 'bush', 'tree'], per: 1500, extras: ['street-bench', 'planter', 'kiosk', 'trash-bin', 'bike-rack'], cap: 9 },
  apartments: { finish: null, trees: ['tree', 'tree-cypress', 'bush'], per: 1100, extras: ['street-bench', 'play-slide', 'play-swing-double', 'sandbox', 'flower-bed'], cap: 10 },
  residential: { finish: null, trees: ['olive-tree', 'tree-cypress', 'bush', 'tree-fruit'], per: 1000, extras: ['street-bench', 'flower-bed', 'hedge', 'swing-set'], cap: 10 },
  industrial: { finish: 'concrete-smooth', trees: ['tree-cypress'], per: 3000, extras: ['farm-crates', 'recycling-bins', 'trash-bin', 'bollard'], cap: 5 },
  civic: { finish: 'pavers', trees: ['olive-tree', 'tree-cypress'], per: 1400, extras: ['flagpole', 'street-bench', 'fountain', 'planter'], cap: 8 },
  park: { finish: null, trees: ['tree', 'olive-tree', 'tree-cypress', 'bush', 'tree-fruit'], per: 800, extras: ['street-bench', 'picnic-table', 'garden-lamp', 'drinking-fountain', 'play-climbing-frame'], cap: 20 },
  parking: { finish: 'asphalt', trees: ['tree-cypress'], per: 3000, extras: ['parking-sign', 'bollard'], cap: 4 },
};

/** Deterministic (same zone -> same content). Pure: no DOM, no store. Content must not cross the polygon. */
export function fillZone(zone: CityZone): ZoneContent {
  const out: ZoneContent = { buildings: [], props: [], areas: [] };
  const poly = zone.polygon;
  if (poly.length < 3) return out;
  const r = rng(zone.seed);
  const kit = KIT[zone.kind];
  const rect = innerRect(poly, 0.5);
  if (rect && kit.finish) out.areas.push({ id: `${zone.id}-a0`, x0: rect[0], y0: rect[1], x1: rect[2], y1: rect[3], finish: kit.finish });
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
  const taken: Array<[number, number, number]> = [];
  let n = 0;
  const put = (catalogId: string, clear: number, rotation?: number): boolean => {
    for (let tries = 0; tries < 30; tries++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0);
      if (!inside(poly, x, y) || edgeDist(poly, x, y) < clear + 0.3) continue;
      if (taken.some(([tx, ty, tr]) => Math.hypot(tx - x, ty - y) < tr + clear)) continue;
      taken.push([x, y, clear]);
      out.props.push({ id: `${zone.id}-p${n++}`, catalogId, x: +x.toFixed(2), y: +y.toFixed(2), rotation: +(rotation ?? r() * Math.PI * 2).toFixed(3), elevation: 0 });
      return true;
    }
    return false;
  };
  const size = area(poly);
  const trees = Math.min(kit.cap, Math.floor(size / kit.per));
  for (let i = 0; i < trees; i++) put(kit.trees[Math.floor(r() * kit.trees.length)], 2.4);
  const extras = Math.min(kit.extras.length + 4, Math.max(1, Math.floor(size / 900)));
  for (let i = 0; i < extras; i++) put(kit.extras[i % kit.extras.length], 1.6);
  return out;
}
