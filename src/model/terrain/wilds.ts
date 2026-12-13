import type { FurnitureItem, Project, SiteArea, Vec2 } from '../types';
import type { StreetEdge, StreetNode } from '../roads/types';
import { RING } from '../city/map';
import { hasCity } from '../city/install';
import { hash2 } from './noise';
import type { Terrain, TerrainFeature, TerrainRect } from './types';

/**
 * The open country round the sample city (pure): what makes the world more than a town.
 *
 *  - North: foothills and meadows, then a mountain range with three summits (snow on the highest,
 *    "הר הנשר"), pine woods on its slopes, a trail that spirals up to the top;
 *  - North-west: a big lake ("אגם הצפון") with a sandy beach, an island, a pier and boats, fed by a
 *    stream that runs down from the mountains ("נחל הנשר");
 *  - North-east: an oak wood, a second stream ("נחל האלונים") that ends in a muddy marsh with a frog
 *    pond and a mud track for off-road driving;
 *  - West and east: rolling hills with olive groves, a rocky mesa ("שולחן הסלע");
 *  - South: sand dunes with a palm oasis, a sandy wadi and farmland plains.
 *
 * A road leaves the city under the ring highway (a new bridge span on its north side) to a trailhead,
 * from where dirt and sand trails lead everywhere. The runway approach corridors stay low (`caps`).
 * Plan coordinates: x east, y south (north = −y).
 */

/** half size of a site with the open country round the city */
export const WILDS_SITE_SIZE = 1100;
export const TRAILHEAD = { x: 70, y: -506 } as const;
export const SOUTH_TRAILHEAD = { x: 5, y: 500 } as const;
export const LAKE_ID = 'lake-north';
/** where the boats wait: the pier's shore end on the lake's east beach */
export const LAKE_PIER = { x: -666, y: -630 } as const;

/** a wobbly closed outline round (cx, cy) */
export function blob(cx: number, cy: number, rx: number, ry: number, seed: number, n = 16, wobble = 0.16, rot = 0): Vec2[] {
  const out: Vec2[] = [];
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const f = 1 + (hash2(k, seed, 7) - 0.5) * 2 * wobble;
    const lx = Math.cos(a) * rx * f;
    const ly = Math.sin(a) * ry * f;
    out.push({ x: +(cx + lx * c - ly * s).toFixed(1), y: +(cy + lx * s + ly * c).toFixed(1) });
  }
  return out;
}

const P = (x: number, y: number): Vec2 => ({ x, y });

/** A trail that spirals up round a summit from its southern foot (normalised radius r0 → r1). */
function spiral(cx: number, cy: number, rx: number, ry: number, turns: number, r0: number, r1: number, start = Math.PI / 2): Vec2[] {
  const out: Vec2[] = [];
  const steps = Math.ceil(turns * 18);
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const a = start + t * turns * Math.PI * 2;
    const r = r0 + (r1 - r0) * t;
    out.push(P(+(cx + Math.cos(a) * rx * r).toFixed(1), +(cy + Math.sin(a) * ry * r).toFixed(1)));
  }
  return out;
}

/** The terrain of the sample city's country. */
export function wildTerrain(): Terrain {
  const { left: L, right: R, top: T, bottom: B } = RING;
  const keep: TerrainRect[] = [
    // the ring highway and everything inside it
    [L - 30, T - 32, R + 30, B + 32],
    // the park beyond the north side of the ring, the parking and park beyond the south side
    [-312, -470, 282, T],
    [-125, B, 145, 492],
    // the two airfields (runways, aprons, hangars, terminals)
    [-650, -330, L, 330],
    [R, -330, 650, 330],
  ];
  // the runways' approach corridors stay low out to the edge of the site
  const caps = [
    { r: [-640, -1200, -530, -330] as TerrainRect, h: 3 },
    { r: [-640, 330, -530, 1200] as TerrainRect, h: 3 },
    { r: [520, -1200, 630, -330] as TerrainRect, h: 3 },
    { r: [520, 330, 630, 1200] as TerrainRect, h: 3 },
  ];
  const f: TerrainFeature[] = [];

  // ---- the mountains --------------------------------------------------------------------------
  f.push({ kind: 'ridge', pts: [P(-440, -885), P(-200, -862), P(0, -852), P(200, -858), P(430, -878)], w: 235, h: 36 });
  f.push({ kind: 'hill', shape: 'peak', x: -40, y: -842, rx: 290, ry: 225, h: 88 }); // הר הנשר
  f.push({ kind: 'hill', shape: 'peak', x: 275, y: -828, rx: 175, ry: 150, h: 54 }); // הר האורן
  f.push({ kind: 'hill', shape: 'peak', x: -335, y: -852, rx: 150, ry: 130, h: 48 }); // הר הצוק
  // foothills
  f.push({ kind: 'hill', x: -262, y: -612, rx: 125, ry: 72, h: 16, rot: 0.2 });
  f.push({ kind: 'hill', x: 182, y: -622, rx: 102, ry: 80, h: 13 });
  f.push({ kind: 'hill', x: 392, y: -602, rx: 92, ry: 70, h: 17, rot: -0.4 });
  f.push({ kind: 'hill', x: -128, y: -566, rx: 60, ry: 48, h: 7 });
  // the summit: a small level top with the lookout
  f.push({ kind: 'flat', poly: blob(-40, -842, 16, 13, 3, 10, 0.1), h: 0, soft: 0 });

  // ---- the north lake, its island and the stream that feeds it ---------------------------------
  const lake = blob(-790, -650, 122, 178, 11, 18, 0.14);
  f.push({ kind: 'lake', id: LAKE_ID, name: 'אגם הצפון', poly: lake, level: 3, depth: 2.6, beach: true, islands: [blob(-812, -712, 24, 18, 13, 12, 0.15)] });
  f.push({ kind: 'hill', x: -812, y: -712, rx: 36, ry: 28, h: 10 });
  f.push({
    kind: 'stream',
    id: 'stream-nesher',
    name: 'נחל הנשר',
    pts: [P(-330, -838), P(-362, -792), P(-424, -752), P(-494, -716), P(-562, -690), P(-622, -664), P(-700, -646)],
    w: 2.4,
    depth: 0.9,
  });
  // the hills west of the lake
  f.push({ kind: 'hill', x: -985, y: -640, rx: 120, ry: 170, h: 24 });

  // ---- north-east: oak wood, stream, marsh, frog pond, mud track -------------------------------
  f.push({
    kind: 'stream',
    id: 'stream-alonim',
    name: 'נחל האלונים',
    pts: [P(372, -800), P(436, -744), P(520, -698), P(606, -656), P(684, -618), P(748, -572)],
    w: 1.9,
    depth: 0.75,
  });
  const pond = blob(776, -556, 44, 30, 23, 12, 0.18);
  f.push({ kind: 'lake', id: 'pond-frogs', name: 'בריכת הצפרדעים', poly: pond, level: 2.2, depth: 1.3 });
  f.push({ kind: 'patch', poly: blob(770, -560, 120, 86, 29, 14, 0.2), surface: 'mud', soft: 14, bumps: 0.5 });
  f.push({ kind: 'hill', x: 900, y: -780, rx: 160, ry: 130, h: 30 });
  f.push({ kind: 'hill', x: 760, y: -880, rx: 120, ry: 90, h: 22 });

  // ---- west and east: hills, olive groves, the mesa ---------------------------------------------
  f.push({ kind: 'hill', x: -860, y: -150, rx: 140, ry: 120, h: 26 });
  f.push({ kind: 'hill', x: -885, y: 160, rx: 130, ry: 110, h: 21 });
  f.push({ kind: 'hill', x: -820, y: 420, rx: 120, ry: 90, h: 15 });
  f.push({ kind: 'hill', shape: 'mesa', x: 830, y: -60, rx: 105, ry: 78, h: 30, rot: 0.3 }); // שולחן הסלע
  f.push({ kind: 'hill', x: 790, y: 220, rx: 120, ry: 100, h: 20 });
  f.push({ kind: 'patch', poly: blob(830, -60, 150, 120, 31, 14, 0.15, 0.3), surface: 'dry', soft: 30 });

  // ---- south: dunes, oasis, wadi, plains -------------------------------------------------------
  f.push({ kind: 'patch', poly: blob(-500, 705, 270, 165, 37, 16, 0.18), surface: 'sand', soft: 34, bumps: 3.2 });
  const oasis = blob(-470, 690, 38, 29, 41, 12, 0.15);
  f.push({ kind: 'lake', id: 'pond-oasis', name: 'נווה המדבר', poly: oasis, level: 1.4, depth: 1.2, beach: true });
  f.push({ kind: 'hill', x: 410, y: 715, rx: 165, ry: 120, h: 18 });
  f.push({ kind: 'hill', x: 735, y: 560, rx: 125, ry: 110, h: 22 });
  f.push({ kind: 'hill', x: -150, y: 820, rx: 160, ry: 90, h: 14 });

  // ---- woods ------------------------------------------------------------------------------------
  f.push({ kind: 'forest', id: 'wood-pines-w', name: 'יער האורנים', trees: 'pine', density: 1.25, poly: [P(-470, -950), P(-150, -955), P(-170, -800), P(-215, -730), P(-330, -700), P(-470, -740)] });
  f.push({ kind: 'forest', id: 'wood-pines-e', name: 'יער האורנים', trees: 'pine', density: 1.25, poly: [P(95, -950), P(470, -950), P(480, -760), P(400, -715), P(240, -712), P(110, -770)] });
  f.push({ kind: 'forest', id: 'wood-oaks', name: 'יער האלונים', trees: 'mixed', density: 0.95, poly: [P(660, -950), P(975, -950), P(975, -640), P(850, -660), P(700, -700), P(650, -800)] });
  f.push({ kind: 'forest', id: 'grove-foothill', name: 'חורשת האלונים', trees: 'oak', density: 0.32, poly: blob(182, -622, 88, 64, 43, 12, 0.15) });
  f.push({ kind: 'forest', id: 'wood-lake', name: 'חורשת האגם', trees: 'mixed', density: 0.7, poly: [P(-960, -830), P(-760, -880), P(-660, -860), P(-680, -790), P(-890, -760), P(-975, -740)] });
  f.push({ kind: 'forest', id: 'grove-olives-w', name: 'כרם הזיתים', trees: 'olive', density: 0.42, poly: [P(-950, -280), P(-730, -280), P(-725, 40), P(-950, 60)] });
  f.push({ kind: 'forest', id: 'grove-olives-s', name: 'מטע הזיתים', trees: 'olive', density: 0.4, poly: [P(250, 600), P(560, 590), P(560, 760), P(260, 800)] });
  f.push({ kind: 'forest', id: 'oasis-palms', name: 'דקלי הנווה', trees: 'palm', density: 0.55, poly: blob(-470, 690, 70, 58, 47, 12, 0.12) });

  // ---- trails ----------------------------------------------------------------------------------
  const th = TRAILHEAD;
  // up the mountain: from the trailhead north to the summit's southern foot, then round and up
  const up = spiral(-40, -842, 290, 225, 1.15, 1.08, 0.1, Math.PI / 2 + 0.25);
  f.push({ kind: 'path', id: 'trail-summit', name: 'שביל הפסגה', surface: 'dirt', w: 2.6, pts: [P(th.x, th.y - 8), P(64, -540), P(30, -580), ...up] });
  // to the lake's beach and pier
  f.push({ kind: 'path', id: 'trail-lake', name: 'שביל החוף', surface: 'sand', w: 2.1, pts: [P(th.x - 14, th.y - 4), P(-40, -522), P(-190, -540), P(-340, -560), P(-470, -582), P(-580, -606), P(LAKE_PIER.x + 6, LAKE_PIER.y)] });
  // through the oak wood and down to the marsh
  f.push({ kind: 'path', id: 'trail-forest', name: 'שביל היער', surface: 'dirt', w: 1.9, pts: [P(th.x + 16, th.y - 2), P(240, -530), P(410, -548), P(560, -600), P(690, -668), P(800, -730), P(900, -830), P(800, -905), P(700, -840), P(640, -740), P(700, -640)] });
  // the mud track round the frog pond
  f.push({ kind: 'path', id: 'trail-mud', name: 'מסלול הבוץ', surface: 'mud', w: 3, pts: [P(700, -640), ...blob(774, -556, 88, 64, 53, 14, 0.12), P(700, -628)] });
  // from the lake south along the west, past the olive grove, to the dunes
  f.push({ kind: 'path', id: 'trail-west', name: 'שביל המערב', surface: 'sand', w: 2.2, pts: [P(-760, -462), P(-712, -400), P(-700, -250), P(-742, -60), P(-735, 150), P(-690, 360), P(-640, 520), P(-560, 620), P(-505, 680)] });
  // the east: from the marsh past the mesa to the southern hills
  f.push({ kind: 'path', id: 'trail-east', name: 'שביל המצפה', surface: 'dirt', w: 2, pts: [P(690, -520), P(705, -400), P(735, -240), P(720, -120), P(705, 40), P(700, 160), P(730, 330), P(720, 470)] });
  // south: the sandy wadi to the oasis, and the farm track east
  const st = SOUTH_TRAILHEAD;
  f.push({ kind: 'path', id: 'trail-wadi', name: 'ואדי החול', surface: 'sand', w: 3.6, pts: [P(st.x, st.y + 4), P(-60, 560), P(-160, 602), P(-282, 650), P(-400, 688), P(-428, 690)] });
  f.push({ kind: 'path', id: 'trail-fields', name: 'שביל השדות', surface: 'dirt', w: 2.2, pts: [P(st.x + 8, st.y + 4), P(120, 560), P(300, 640), P(500, 860), P(700, 680), P(720, 470), P(620, 400)] });

  return { seed: 1717, keep, margin: 70, caps, roll: 5, snowLine: 112, features: f };
}

// ---- content (stored): the road out of town, trailheads, the pier and boats, benches ------------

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

const W = Math.PI / 2;
const E = -Math.PI / 2;
const N = Math.PI;

/** The props and areas of the country (trailheads, lake shore, summit, oasis). */
export function wildContent(): { areas: SiteArea[]; props: FurnitureItem[] } {
  const areas: SiteArea[] = [];
  const props: FurnitureItem[] = [];
  const th = TRAILHEAD;
  // the trailhead: a gravel car park, picnic tables, a fountain and a bench
  areas.push(area('wild-trailhead', th.x + 12, th.y - 18, th.x + 46, th.y + 8, 'gravel'));
  props.push(prop('wild-th-picnic1', 'picnic-table', th.x + 20, th.y - 26));
  props.push(prop('wild-th-picnic2', 'picnic-table', th.x + 32, th.y - 27));
  props.push(prop('wild-th-bench', 'street-bench', th.x - 14, th.y + 2, E));
  props.push(prop('wild-th-bin', 'trash-bin', th.x + 9, th.y - 20));
  props.push(prop('wild-th-water', 'drinking-fountain', th.x - 12, th.y - 12));
  props.push(prop('wild-th-jeep', 'car-jeep', th.x + 20, th.y - 6, N));
  props.push(prop('wild-th-quad', 'atv-quad', th.x + 28, th.y - 6, N));
  props.push(prop('wild-th-mtb', 'bicycle', th.x + 36, th.y - 6, N));
  // the lake: a pier from the east beach, boats along it, a lifeguard's bench and picnic tables
  const px = LAKE_PIER.x;
  const py = LAKE_PIER.y;
  // (the beach shelves gently: the shore is ~9 m west of LAKE_PIER and runs NNW; piers start on the sand
  // and reach out to about 1.5 m of water, the boats are moored where the water is deeper than their hulls)
  props.push(prop('wild-lake-pier', 'fishing-pier', px - 15, py, W, { size: { w: 2.6, d: 18, h: 1 } }));
  props.push(prop('wild-lake-pier2', 'fishing-pier', px - 20.5, py + 24, W, { size: { w: 2.2, d: 10, h: 1 } }));
  props.push(prop('wild-boat-row', 'rowboat', px - 18, py - 3.2, W));
  props.push(prop('wild-boat-kayak', 'boat-kayak', px - 22, py - 3.4, W));
  props.push(prop('wild-boat-swan', 'boat-swan', px - 20, py + 3.6, W));
  props.push(prop('wild-boat-motor', 'boat-motor', px - 27, py + 4, W));
  props.push(prop('wild-boat-jetski', 'boat-jetski', px - 26, py + 27, W));
  props.push(prop('wild-boat-sail', 'boat-sail', px - 30, py - 6, W));
  props.push(prop('wild-lake-seaplane', 'plane-sea', -790, -540, N));
  props.push(prop('wild-lake-picnic1', 'picnic-table', px + 18, py - 14));
  props.push(prop('wild-lake-picnic2', 'picnic-table', px + 20, py + 12));
  props.push(prop('wild-lake-bench1', 'street-bench', px + 10, py - 24, W));
  props.push(prop('wild-lake-bench2', 'street-bench', px + 11, py + 34, W));
  props.push(prop('wild-lake-reeds1', 'lake-reeds', -700, -700));
  props.push(prop('wild-lake-reeds2', 'lake-reeds', -720, -548, 1));
  props.push(prop('wild-lake-lily', 'lily-pads', -760, -560));
  props.push(prop('wild-lake-lily2', 'lily-pads', -840, -600, 2));
  // the summit: a flag and benches looking over the city
  props.push(prop('wild-summit-flag', 'flagpole', -40, -846));
  props.push(prop('wild-summit-bench1', 'street-bench', -46, -834, 0));
  props.push(prop('wild-summit-bench2', 'street-bench', -34, -834, 0));
  // the frog pond and the marsh
  props.push(prop('wild-pond-reeds1', 'lake-reeds', 742, -560));
  props.push(prop('wild-pond-reeds2', 'lake-reeds', 812, -548, 2));
  props.push(prop('wild-pond-lily', 'lily-pads', 776, -556));
  props.push(prop('wild-marsh-quad', 'atv-quad', 700, -650, 0.4));
  // the south trailhead and the oasis
  const st = SOUTH_TRAILHEAD;
  areas.push(area('wild-trailhead-s', st.x + 10, st.y - 6, st.x + 40, st.y + 18, 'gravel'));
  props.push(prop('wild-sth-buggy', 'car-jeep', st.x + 18, st.y + 8, 0));
  props.push(prop('wild-sth-dirtbike', 'moto-dirt', st.x + 28, st.y + 8, 0));
  props.push(prop('wild-sth-picnic', 'picnic-table', st.x + 34, st.y - 12));
  props.push(prop('wild-oasis-swan', 'boat-swan', -470, 676, 0));
  props.push(prop('wild-oasis-bench', 'street-bench', -430, 700, E));
  props.push(prop('wild-oasis-picnic', 'picnic-table', -505, 722));
  return { areas, props };
}

/** Does the project already have the open country? */
export const hasWilds = (p: Pick<Project, 'site'>): boolean => !!p.site.terrain?.features.some((f) => 'id' in f && f.id === LAKE_ID);

/**
 * The road out of town to the northern trailhead: the ring highway's north side gets a bridge span
 * (like the east side over the airport road) and the park lane continues under it.
 */
function addNorthRoad(p: Project): void {
  const net = p.site.streets;
  if (!net || net.edges.some((e) => e.id === 'w-north-road')) return;
  const h1 = net.edges.find((e) => e.id === 'c-h1');
  const park = net.nodes.find((n) => n.id === 'c-park');
  if (!h1 || !park) return;
  const a = net.nodes.find((n) => n.id === h1.a);
  const b = net.nodes.find((n) => n.id === h1.b);
  if (!a || !b || Math.abs(a.y - b.y) > 1e-6) return;
  const y = a.y;
  const nodes: StreetNode[] = [
    { id: 'w-N-w', x: park.x - 22, y, z: RING.bridge },
    { id: 'w-N-e', x: park.x + 22, y, z: RING.bridge },
    { id: 'w-trailhead', x: TRAILHEAD.x, y: TRAILHEAD.y },
  ];
  net.nodes.push(...nodes);
  const ring = h1.name;
  const at = net.edges.indexOf(h1);
  const span: StreetEdge[] = [
    { ...h1, b: 'w-N-w' },
    { id: 'w-north-span', a: 'w-N-w', b: 'w-N-e', kind: 'highway', ...(ring ? { name: ring } : {}) },
    { id: 'w-north-descent', a: 'w-N-e', b: h1.b, kind: 'highway', ...(ring ? { name: ring } : {}) },
  ];
  net.edges.splice(at, 1, ...span);
  net.edges.push({ id: 'w-north-road', a: 'c-park', b: 'w-trailhead', kind: 'lane', name: 'דרך ההרים' });
  // clear the park beyond the ring where the road runs
  const clear = (x: number, yy: number) => Math.abs(x - park.x) < 13 && yy < y + 8 && yy > TRAILHEAD.y - 6;
  p.site.props = p.site.props.filter((f) => !clear(f.x, f.y));
  p.site.areas = p.site.areas.filter((ar) => !(Math.max(ar.x0, ar.x1) > park.x - 13 && Math.min(ar.x0, ar.x1) < park.x + 13 && Math.min(ar.y0, ar.y1) < y + 8 && Math.max(ar.y0, ar.y1) > TRAILHEAD.y - 6));
  p.buildings = p.buildings.filter((bd) => !clear(bd.x, bd.y));
}

/**
 * Add the open country round the city: the terrain, a bigger site, the road out of town and the
 * stored content. Needs the city (does nothing without it). Idempotent; mutates `p` (call inside
 * `update()` for the store's project). Returns whether it changed.
 */
export function installWilds(p: Project): boolean {
  if (hasWilds(p) || !hasCity(p)) return false;
  p.site.size = Math.max(p.site.size ?? 150, WILDS_SITE_SIZE);
  p.site.terrain = wildTerrain();
  addNorthRoad(p);
  const ids = new Set<string>(p.site.props.map((f) => f.id));
  const areaIds = new Set<string>(p.site.areas.map((a) => a.id));
  const c = wildContent();
  for (const a of c.areas) if (!areaIds.has(a.id)) p.site.areas.push(a);
  for (const it of c.props) if (!ids.has(it.id)) p.site.props.push(it);
  return true;
}
