import type { FurnitureItem, Project, SiteArea } from './types';
import { getFurniture, itemSize } from '../catalog';
import { CITY_FORMS, formFloors } from './city/forms';
import { RING } from './city/map';
import { apronStands, HELIDECK_NET, HELIDECK_RAIL, RUNWAY_MARGIN } from '../catalog/items/airfield';

/**
 * The airfields and the roof helipads of the city (pure).
 *
 * Two airfields lie outside the ring highway, one on each side of town: a north–south runway with its
 * markings and lights, a parallel taxiway with links to both runway ends and the middle, an apron with
 * parked aircraft, a control tower, a hangar and a windsock. Two helipads stand on city roofs: a raised
 * helideck on the tallest office tower and one on the hospital, each with a helicopter on it and a sign
 * at street level where the lift goes up (walk mode: "🚁 לעלות למנחת").
 *
 * Plan coordinates: x east, y south. A placed item's local +Z points along plan (−sin θ, cos θ).
 * Everything is ordinary site content (areas and props), so the editor shows and edits it.
 */

/** half size of a site with the airfields */
export const AIRFIELD_SITE_SIZE = 650;

export const RUNWAY_ID = 'airfield-runway';
export const TAXIWAY_ID = 'airfield-taxiway';
export const APRON_ID = 'airfield-apron';
export const HELIDECK_ID = 'helideck';
export const HELIPAD_SIGN_ID = 'helipad-sign';

interface Field {
  key: 'w' | 'e';
  /** runway centre */
  x: number;
  /** +1: the apron is east of the runway, −1: west */
  side: 1 | -1;
  parked: string[];
  hangar: string;
}

const RUNWAY = { w: 30, d: 560 };
const TAXI_W = 16;

/** the two airfields: west of the ring (apron to the east of its runway) and east of it */
export function airfields(): Field[] {
  return [
    { key: 'w', x: RING.left - 145, side: 1, parked: ['plane-trainer', 'plane-sport', 'plane-sea', 'heli-light'], hangar: 'plane-trainer' },
    { key: 'e', x: RING.right + 165, side: -1, parked: ['plane-jet', 'plane-trainer', 'plane-sport', 'heli-light'], hangar: 'plane-sea' },
  ];
}

const prop = (id: string, catalogId: string, x: number, y: number, rotation = 0, extra: Partial<FurnitureItem> = {}): FurnitureItem => ({
  id,
  catalogId,
  x: +x.toFixed(2),
  y: +y.toFixed(2),
  rotation,
  elevation: 0,
  ...extra,
});

const area = (id: string, x0: number, y0: number, x1: number, y1: number, finish: string): SiteArea => ({ id, x0, y0, x1, y1, finish });

/** The areas and props of one airfield. */
export function airfieldContent(f: Field): { areas: SiteArea[]; props: FurnitureItem[] } {
  const id = (k: string) => `air-${f.key}-${k}`;
  const s = f.side;
  const rx = f.x;
  const half = RUNWAY.d / 2;
  const tx = rx + s * 46;
  const apronW = 60;
  const apronD = 150;
  const ax = tx + s * (TAXI_W / 2 + 4 + apronW / 2);
  const areas: SiteArea[] = [];
  const props: FurnitureItem[] = [];
  // runway, taxiway, three links and the apron (asphalt / concrete areas; markings and lights are props)
  areas.push(area(id('rwy'), rx - RUNWAY.w / 2 - 3, -half - 6, rx + RUNWAY.w / 2 + 3, half + 6, 'asphalt'));
  areas.push(area(id('twy'), tx - TAXI_W / 2, -half + 10, tx + TAXI_W / 2, half - 10, 'asphalt'));
  const lx0 = Math.min(rx, tx);
  const lx1 = Math.max(rx, tx);
  for (const [k, y] of [
    ['l1', -half + 22],
    ['l2', 0],
    ['l3', half - 22],
  ] as const)
    areas.push(area(id(k), lx0, y - TAXI_W / 2, lx1, y + TAXI_W / 2, 'asphalt'));
  areas.push(area(id('apron'), ax - apronW / 2 - 4, -apronD / 2, ax + apronW / 2, apronD / 2, 'concrete-smooth'));
  props.push(prop(id('runway'), RUNWAY_ID, rx, 0, 0, { size: { w: RUNWAY.w + 2 * RUNWAY_MARGIN, d: RUNWAY.d, h: 0.4 } }));
  props.push(prop(id('taxiway'), TAXIWAY_ID, tx, 0, 0, { size: { w: TAXI_W, d: RUNWAY.d - 20, h: 0.35 } }));
  // the apron's stands face the taxiway (local −X): turned round on the west field
  const apronRot = s > 0 ? 0 : Math.PI;
  props.push(prop(id('apron'), APRON_ID, ax, 0, apronRot, { size: { w: apronW, d: apronD, h: 0.35 } }));
  const stands = apronStands(apronW, apronD);
  const c = Math.cos(apronRot);
  const sn = Math.sin(apronRot);
  // aircraft face −X of the apron: plan heading towards the taxiway
  const faceRot = s > 0 ? Math.PI / 2 : -Math.PI / 2;
  stands.forEach((st, i) => {
    const cat = f.parked[i];
    if (!cat) return;
    props.push(prop(id(`p${i}`), cat, ax + st.x * c - st.z * sn, st.x * sn + st.z * c, faceRot));
  });
  // tower and hangar at the two ends of the apron (the ring highway is close behind it), windsocks across the runway
  props.push(prop(id('tower'), 'airfield-tower', ax + s * 12, -apronD / 2 - 16, Math.PI));
  const hx = ax + s * 2;
  const hy = apronD / 2 + 24;
  // the hangar's door looks at the apron (local +Z → plan −y)
  props.push(prop(id('hangar'), 'airfield-hangar', hx, hy, Math.PI));
  props.push(prop(id('hangar-plane'), f.hangar, hx, hy + 2, Math.PI));
  props.push(prop(id('sock'), 'airfield-windsock', rx - s * (RUNWAY.w / 2 + 22), -half / 2, 0));
  props.push(prop(id('sock2'), 'airfield-windsock', rx - s * (RUNWAY.w / 2 + 22), half / 2, 0));
  return { areas, props };
}

/** Does the project already have the airfields? */
export const hasAirfields = (p: Pick<Project, 'site'>): boolean => p.site.props.some((f) => f.id === 'air-w-runway');

/** The deck of a roof helipad on a city building (site point, plan rotation, deck size, elevation and height). */
export interface RoofPad {
  x: number;
  y: number;
  rotation: number;
  /** side of the square deck (without its safety net), m */
  size: number;
  /** the deck item's bottom (the roof) above the ground and its height (legs + deck + railing) */
  elevation: number;
  h: number;
  /** a spot at street level in front of the building, for the sign (lift up to the roof) */
  sign: { x: number; y: number; rotation: number };
}

const local = (f: FurnitureItem, lx: number, lz: number) => {
  const c = Math.cos(f.rotation);
  const s = Math.sin(f.rotation);
  return { x: f.x + lx * c - lz * s, y: f.y + lx * s + lz * c };
};

/** Where a helideck goes on a city building (null: not a building that takes one). */
export function roofPad(f: FurnitureItem): RoofPad | null {
  const def = getFurniture(f.catalogId);
  const form = CITY_FORMS[f.catalogId];
  if (!def || !form) return null;
  const s = itemSize(def, f);
  const n = formFloors(f.catalogId, s.h);
  const roofY = form.ground + (n - 1) * form.floor;
  const signAt = (lx: number) => {
    const p = local(f, lx, s.d / 2 + 1.6);
    return { ...p, rotation: f.rotation };
  };
  if (f.catalogId === 'city-office-tower') {
    // a raised deck above the plant room and the antenna
    const size = Math.max(12, Math.min(18, Math.min(s.w, s.d) - 6));
    return { ...local(f, 0, 0), rotation: f.rotation, size, elevation: roofY + 0.05, h: +(s.h - roofY + 0.35 + HELIDECK_RAIL).toFixed(2), sign: signAt(s.w / 2 - 3) };
  }
  if (f.catalogId === 'city-hospital') {
    // on the painted pad of the hospital's roof (see catalog/items/city/civic.ts)
    const canopy = 4.5;
    const w = s.w - 0.32;
    const d = s.d - 0.16;
    const D = d - canopy;
    const r = Math.min(7, Math.min(w, D) / 2 - 2.5);
    const hx = w / 2 - r - 1.5;
    const cz = -canopy / 2 + 0.08;
    return { ...local(f, hx, cz), rotation: f.rotation, size: Math.min(13, 2 * r - 1), elevation: roofY + 0.05, h: 0.95 + HELIDECK_RAIL, sign: signAt(s.w / 2 - 5) };
  }
  return null;
}

/** The roof helipads' props: the deck, the helicopter on it and the sign in the street. */
export function helipadContent(p: Pick<Project, 'site'>): FurnitureItem[] {
  const out: FurnitureItem[] = [];
  const towers = p.site.props.filter((f) => f.catalogId === 'city-office-tower');
  const tallest = towers.reduce<FurnitureItem | null>((best, f) => {
    const h = itemSize(getFurniture(f.catalogId)!, f).h;
    return !best || h > itemSize(getFurniture(best.catalogId)!, best).h ? f : best;
  }, null);
  const hospital = p.site.props.find((f) => f.catalogId === 'city-hospital');
  const add = (key: string, b: FurnitureItem | null | undefined, heli: string) => {
    const pad = b && roofPad(b);
    if (!pad) return;
    const top = pad.elevation + pad.h - HELIDECK_RAIL;
    const side = +(pad.size + 2 * HELIDECK_NET).toFixed(2);
    out.push(prop(`air-pad-${key}`, HELIDECK_ID, pad.x, pad.y, pad.rotation, { elevation: +pad.elevation.toFixed(2), size: { w: side, d: side, h: pad.h } }));
    out.push(prop(`air-pad-${key}-heli`, heli, pad.x, pad.y, pad.rotation, { elevation: +top.toFixed(2) }));
    out.push(prop(`air-pad-${key}-sign`, HELIPAD_SIGN_ID, pad.sign.x, pad.sign.y, pad.sign.rotation));
  };
  add('tower', tallest, 'heli-police');
  add('hospital', hospital, 'heli-rescue');
  return out;
}

/**
 * Add the airfields (and, with the city there, the roof helipads) to a project: a bigger site, the
 * areas and props, appended after everything already there. Idempotent; mutates `p` (call inside
 * `update()` for the store's project). Returns whether it changed. Things that would land on something
 * already there are left out.
 */
export function installAirfields(p: Project): boolean {
  if (hasAirfields(p)) return false;
  p.site.size = Math.max(p.site.size ?? 150, AIRFIELD_SITE_SIZE);
  const ids = new Set<string>(p.site.props.map((f) => f.id));
  const areaIds = new Set<string>(p.site.areas.map((a) => a.id));
  for (const f of airfields()) {
    const c = airfieldContent(f);
    for (const a of c.areas) if (!areaIds.has(a.id)) p.site.areas.push(a);
    for (const it of c.props) if (!ids.has(it.id)) p.site.props.push(it);
  }
  for (const it of helipadContent(p)) if (!ids.has(it.id)) p.site.props.push(it);
  return true;
}

/** Runway ends to start a take-off from: site point (on the centre line, a little in) and plan heading (rotation.y). */
export function runwayStarts(props: readonly FurnitureItem[]): Array<{ x: number; y: number; heading: number }> {
  const out: Array<{ x: number; y: number; heading: number }> = [];
  for (const f of props) {
    if (f.catalogId !== RUNWAY_ID) continue;
    const d = f.size?.d ?? 560;
    for (const end of [1, -1]) {
      // from the local +Z end, rolling towards −Z (and the other way round)
      const at = local(f, 0, end * (d / 2 - 30));
      const dir = { x: -Math.sin(f.rotation) * -end, y: Math.cos(f.rotation) * -end };
      out.push({ ...at, heading: Math.atan2(dir.x, dir.y) });
    }
  }
  return out;
}
