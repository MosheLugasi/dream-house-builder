import { describe, expect, it } from 'vitest';
import { clampSize, getFurniture, itemSize } from '../src/catalog';
import { fillZone } from '../src/model/city/fill';
import { CITY_FORMS, formFloors, formHeight } from '../src/model/city/forms';
import { axisZ, distToSegment, obbCorners, obbInside, obbOverlap, pointInPolygon, type OBB } from '../src/model/city/geom';
import { parkingLayout } from '../src/model/city/parking';
import type { CityZone, ZoneKind } from '../src/model/city/zones';
import type { FurnitureItem, Vec2 } from '../src/model/types';
import { cityDemoZones } from '../src/dev/cityDemo';

const KINDS: ZoneKind[] = ['downtown', 'commercial', 'apartments', 'residential', 'industrial', 'civic', 'park', 'parking'];
const GROUND = new Set(['city-paving', 'city-lawn', 'city-asphalt', 'city-parking-lot']);

function rect(x0: number, y0: number, x1: number, y1: number): Vec2[] {
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

/** A rotated rectangle, a pentagon, a triangle, a concave U – shapes the streets may leave. */
function oddZones(): CityZone[] {
  const out: CityZone[] = [];
  const rot = (p: Vec2[], a: number, c: Vec2): Vec2[] => p.map((q) => ({ x: c.x + (q.x - c.x) * Math.cos(a) - (q.y - c.y) * Math.sin(a), y: c.y + (q.x - c.x) * Math.sin(a) + (q.y - c.y) * Math.cos(a) }));
  KINDS.forEach((kind, i) => {
    out.push({ id: `rot-${kind}`, kind, polygon: rot(rect(0, 0, 110, 80), 0.37 + i * 0.2, { x: 55, y: 40 }), frontage: [0, 1, 2, 3], seed: 7 + i });
    out.push({ id: `pent-${kind}`, kind, polygon: [{ x: 0, y: 0 }, { x: 90, y: -10 }, { x: 120, y: 50 }, { x: 60, y: 100 }, { x: -10, y: 70 }], frontage: [0, 2, 4], seed: 11 + i });
    out.push({ id: `tri-${kind}`, kind, polygon: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 30, y: 90 }], frontage: [0, 1], seed: 13 + i });
    out.push({ id: `u-${kind}`, kind, polygon: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 80, y: 90 }, { x: 80, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 90 }, { x: 0, y: 90 }], frontage: [0, 1, 7], seed: 17 + i });
    // clockwise, tiny and degenerate polygons must not break it
    out.push({ id: `cw-${kind}`, kind, polygon: rect(0, 0, 90, 70).reverse(), frontage: [0], seed: 19 + i });
  });
  return out;
}

const ZONES: CityZone[] = [...cityDemoZones(), ...oddZones()];

function obbOf(p: FurnitureItem): OBB {
  const def = getFurniture(p.catalogId)!;
  const s = itemSize(def, p);
  return { x: p.x, y: p.y, hw: s.w / 2, hd: s.d / 2, rot: p.rotation };
}

const fills = new Map(ZONES.map((z) => [z.id, fillZone(z)]));

describe('city zones', () => {
  it('fill deterministically', () => {
    for (const z of ZONES.slice(0, 12)) expect(fillZone(z)).toEqual(fills.get(z.id));
    // a different seed gives a different city
    const z = ZONES[0];
    expect(fillZone({ ...z, seed: z.seed + 1 })).not.toEqual(fills.get(z.id));
  });

  it('use existing catalog items at sizes they accept', () => {
    const problems: string[] = [];
    for (const [id, c] of fills) {
      for (const p of c.props) {
        const def = getFurniture(p.catalogId);
        if (!def) {
          problems.push(`${id}: unknown ${p.catalogId}`);
          continue;
        }
        if (p.size) {
          const k = clampSize(def, p.size);
          if (Math.abs(k.w - p.size.w) > 1e-6 || Math.abs(k.d - p.size.d) > 1e-6 || Math.abs(k.h - p.size.h) > 1e-6) problems.push(`${id}: ${p.catalogId} ${JSON.stringify(p.size)} outside its range`);
        }
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.rotation)) problems.push(`${id}: ${p.catalogId} not finite`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('keep everything inside the zone polygon', () => {
    const problems: string[] = [];
    for (const z of ZONES) {
      const c = fills.get(z.id)!;
      for (const p of c.props) if (!obbInside(obbOf(p), z.polygon, -0.01)) problems.push(`${z.id}: ${p.catalogId} at ${p.x},${p.y} crosses the polygon`);
      for (const a of c.areas) {
        const o: OBB = { x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2, hw: (a.x1 - a.x0) / 2, hd: (a.y1 - a.y0) / 2, rot: 0 };
        if (!obbInside(o, z.polygon, -0.01)) problems.push(`${z.id}: area ${a.finish} crosses the polygon`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('never overlaps solid things, nor ground patches with each other', () => {
    const problems: string[] = [];
    for (const z of ZONES) {
      const c = fills.get(z.id)!;
      const solids: Array<[FurnitureItem, OBB]> = [];
      const ground: OBB[] = c.areas.map((a) => ({ x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2, hw: (a.x1 - a.x0) / 2, hd: (a.y1 - a.y0) / 2, rot: 0 }));
      for (const p of c.props) {
        const def = getFurniture(p.catalogId)!;
        if (GROUND.has(p.catalogId) || def.walkable) ground.push(obbOf(p));
        else solids.push([p, obbOf(p)]);
      }
      for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) if (obbOverlap(solids[i][1], solids[j][1], -0.01)) problems.push(`${z.id}: ${solids[i][0].catalogId} overlaps ${solids[j][0].catalogId}`);
      for (let i = 0; i < ground.length; i++) for (let j = i + 1; j < ground.length; j++) if (obbOverlap(ground[i], ground[j], -0.03)) problems.push(`${z.id}: ground patches overlap`);
    }
    expect(problems).toEqual([]);
  });

  it('puts real content in every kind of zone, even odd-shaped ones', () => {
    const problems: string[] = [];
    const building = (p: FurnitureItem) => p.catalogId.startsWith('city-') && !GROUND.has(p.catalogId) && p.catalogId !== 'city-kiosk' && p.catalogId !== 'city-billboard';
    for (const z of ZONES) {
      const c = fills.get(z.id)!;
      const n = c.props.length + c.areas.length;
      const b = c.props.filter(building).length;
      if (n < 5) problems.push(`${z.id}: only ${n} things`);
      const big = !z.id.startsWith('tri') && !z.id.startsWith('u-');
      if (big && ['downtown', 'commercial', 'apartments', 'residential', 'industrial', 'civic'].includes(z.kind) && b < 2) problems.push(`${z.id}: ${b} buildings`);
      if (z.kind === 'park' && !c.props.some((p) => /tree/.test(p.catalogId))) problems.push(`${z.id}: a park without trees`);
      if (z.kind === 'parking' && !c.props.some((p) => p.catalogId === 'city-parking-lot' || p.catalogId === 'city-parking-garage')) problems.push(`${z.id}: no parking`);
    }
    expect(problems).toEqual([]);
  });

  it('turns buildings to the streets (or to the lanes inside deep blocks)', () => {
    const problems: string[] = [];
    for (const z of cityDemoZones()) {
      const c = fills.get(z.id)!;
      const front = z.frontage.map((i) => [z.polygon[i], z.polygon[(i + 1) % z.polygon.length]] as const);
      // inner lanes: long strips of paving / asphalt
      const lanes: OBB[] = [
        ...c.props.filter((p) => p.catalogId === 'city-paving' || p.catalogId === 'city-asphalt').map(obbOf),
        ...c.areas.filter((a) => a.finish !== 'grass').map((a) => ({ x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2, hw: (a.x1 - a.x0) / 2, hd: (a.y1 - a.y0) / 2, rot: 0 })),
      ].filter((o) => Math.max(o.hw, o.hd) >= 8 && Math.min(o.hw, o.hd) >= 2.5);
      for (const p of c.props) {
        if (!/^city-(apartments|walkup|house|mixed|office|supermarket|mall|school|clinic|hospital|police|fire|warehouse|workshop)/.test(p.catalogId)) continue;
        const o = obbOf(p);
        const f = axisZ(o.rot);
        const at = (k: number) => ({ x: o.x + f.x * o.hd * k, y: o.y + f.y * o.hd * k });
        const dist = (q: Vec2) => Math.min(...front.map(([a, b]) => distToSegment(q, a, b)));
        const onLane = lanes.some((l) => obbOverlap({ x: at(1).x + f.x * 3, y: at(1).y + f.y * 3, hw: 0.5, hd: 3, rot: o.rot }, l, 0));
        if (dist(at(1)) > dist(at(-1)) + 1e-6 && !onLane) problems.push(`${z.id}: ${p.catalogId} turns its back to the street`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('keeps the project compact', () => {
    let props = 0;
    let buildings = 0;
    for (const z of cityDemoZones()) {
      const c = fills.get(z.id)!;
      props += c.props.length;
      buildings += c.buildings.length;
    }
    // a dozen blocks of city: a few hundred site props, no full Buildings
    expect(buildings).toBe(0);
    expect(props).toBeLessThan(2500);
    expect(JSON.stringify([...fills.values()].slice(0, 12)).length).toBeLessThan(600_000);
  });
});

describe('city helpers', () => {
  it('computes floors and heights consistently', () => {
    for (const [id, f] of Object.entries(CITY_FORMS)) {
      for (let n = f.min; n <= f.max; n++) expect(formFloors(id, formHeight(id, n))).toBe(n);
    }
  });

  it('lays parking bays inside the lot without overlaps', () => {
    for (const [w, d] of [[30, 16], [12, 11], [50, 40], [7.5, 30]]) {
      const lay = parkingLayout(w, d);
      for (const b of lay.bays) {
        expect(Math.abs(b.x) + 1.25).toBeLessThanOrEqual(w / 2 + 1e-6);
        expect(Math.abs(b.z) + 2.5).toBeLessThanOrEqual(d / 2 + 1e-6);
      }
      for (let i = 0; i < lay.bays.length; i++) for (let j = i + 1; j < lay.bays.length; j++) {
        const a = lay.bays[i];
        const b = lay.bays[j];
        expect(Math.abs(a.x - b.x) >= 2.5 - 1e-6 || Math.abs(a.z - b.z) >= 5 - 1e-6).toBe(true);
      }
    }
  });

  it('polygon helpers agree with obvious cases', () => {
    const sq = rect(0, 0, 10, 10);
    expect(pointInPolygon({ x: 5, y: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 11, y: 5 }, sq)).toBe(false);
    expect(obbInside({ x: 5, y: 5, hw: 2, hd: 2, rot: 0.5 }, sq)).toBe(true);
    expect(obbInside({ x: 9, y: 5, hw: 2, hd: 2, rot: 0 }, sq)).toBe(false);
    expect(obbCorners({ x: 0, y: 0, hw: 1, hd: 2, rot: 0 })).toHaveLength(4);
  });
});
