import { describe, expect, it } from 'vitest';
import { cityStreets, cityZones, OLD_TOWN, RING } from '../src/model/city/map';
import { CITY_SIZE, hasCity, installCity } from '../src/model/city/install';
import { AIRFIELD_SITE_SIZE } from '../src/model/airfields';
import { TRAILHEAD, WILDS_SITE_SIZE } from '../src/model/terrain/wilds';
import { fillZone } from '../src/model/city/fill';
import { sampleProject } from '../src/model/neighborhood';
import { emptyProject } from '../src/model/defaults';
import { bezierAt, cubicOf, pointInPolygon } from '../src/model/roads/geometry';
import { roadQuery } from '../src/model/roads/query';
import { roadClock } from '../src/model/roads/signals';
import { sanitizeStreets, type StreetNetwork } from '../src/model/roads/types';
import { bendEdge, edgeMiddle, nearestEdge, portalNear, removeEdge, smoothJoint, splitEdge } from '../src/model/roads/edit';
import { parseProject } from '../src/io/storage';
import { getFurniture } from '../src/catalog';
import type { WalkController } from '../src/render3d/WalkController';

const sample = sampleProject();
const q = roadQuery(sample.site);
const zones = cityZones(q.geom);
/** the ring highway's north side (y) */
const RING_NORTH = Math.min(...cityStreets().nodes.filter((n) => n.id.startsWith('c-rN')).map((n) => n.y)) + 10;

const area = (p: { x: number; y: number }[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2;
const edgeDist = (poly: { x: number; y: number }[], x: number, y: number) => {
  let d = Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ux + (y - a.y) * uy) / (ux * ux + uy * uy || 1)));
    d = Math.min(d, Math.hypot(a.x + ux * t - x, a.y + uy * t - y));
  });
  return d;
};

describe('the sample city', () => {
  it('carries the old grid streets on into the city through portals', () => {
    expect(hasCity(sample)).toBe(true);
    // (the airfields outside the ring highway and the open country round the city make the site bigger
    // still: model/airfields.ts, model/terrain/wilds.ts)
    expect(sample.site.size).toBe(Math.max(CITY_SIZE, AIRFIELD_SITE_SIZE, WILDS_SITE_SIZE));
    const portals = new Set(q.geom.portals.map((p) => p.node));
    for (const id of ['c-pN', 'c-pS', 'c-pE1', 'c-pE2', 'c-pE3', 'c-pW1', 'c-pW2', 'c-pW3']) expect(portals.has(id)).toBe(true);
    // the city street that continues a grid street has the grid street's name
    expect(q.streetNameAt(170, -55)?.name).toBe('רחוב הרימון');
  });

  it('has roundabouts, signalised junctions and a diamond interchange with a bridge', () => {
    const kinds = new Map(q.geom.junctions.map((j) => [j.id, j.kind]));
    for (const id of ['c-RN', 'c-NE', 'c-SW', 'c-RS']) expect(kinds.get(id)).toBe('roundabout');
    for (const id of ['c-tE1', 'c-tE2', 'c-tW1', 'c-tW2']) expect(kinds.get(id)).toBe('taper');
    expect(q.geom.junctionById.get('c-NT')!.signals).toBe(true);
    // the highway climbs over the main road; the main road stays at grade under it
    expect(q.geom.edgeById.get('c-h7')!.zMax).toBeCloseTo(RING.bridge, 1);
    expect(q.groundAt(1.8, 383)).toBeLessThan(0.1);
    expect(Math.max(...q.levelsAt(-10, 383.4))).toBeGreaterThan(RING.bridge);
    // piers stand off the carriageways
    const walk = q.walk();
    expect(walk.piers.length).toBeGreaterThan(4);
    for (const p of walk.piers) expect(q.kindAt(p.x, p.y)).not.toBe('asphalt');
  });

  it('lets traffic get everywhere: highway, ramps, avenues, roundabouts and the old town', () => {
    const lanes = q.geom.lanes;
    const start = lanes.findIndex((l) => l.edge === 'c-s1');
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) for (const n of lanes[stack.pop()!].next) if (!seen.has(n)) (seen.add(n), stack.push(n));
    const reached = new Set([...seen].map((i) => lanes[i].edge).filter(Boolean));
    for (const e of ['c-h1', 'c-h7', 'c-xE', 'c-nE', 'c-xW', 'c-nW', 'c-a1', 'c-a7', 'c-w5', 'c-s4', 'c-d5']) expect(reached.has(e)).toBe(true);
    // grid streets too
    expect([...seen].some((i) => lanes[i].edge?.startsWith('g'))).toBe(true);
  });

  it('builds districts that stay off the streets, the old town and each other', () => {
    expect(zones.length).toBeGreaterThanOrEqual(20);
    const kinds = new Set(zones.map((z) => z.kind));
    for (const k of ['downtown', 'commercial', 'apartments', 'residential', 'industrial', 'civic', 'park', 'parking']) expect(kinds.has(k as never)).toBe(true);
    for (const z of zones) {
      expect(area(z.polygon)).toBeGreaterThan(2000);
      for (const i of z.frontage) expect(i).toBeLessThan(z.polygon.length);
      const xs = z.polygon.map((p) => p.x);
      const ys = z.polygon.map((p) => p.y);
      for (let x = Math.min(...xs); x < Math.max(...xs); x += 3) {
        for (let y = Math.min(...ys); y < Math.max(...ys); y += 3) {
          if (!pointInPolygon(z.polygon, x, y) || edgeDist(z.polygon, x, y) < 0.5) continue;
          // (the road out to the hills runs north through the forest park beyond the ring: wilds.ts#addNorthRoad)
          if (z.kind === 'park' && Math.abs(x - TRAILHEAD.x) < 13 && y < RING_NORTH) continue;
          expect(q.kindAt(x, y), `${z.id} at ${x},${y}`).toBeNull();
          expect(q.levelsAt(x, y).length).toBe(0);
          expect(x > OLD_TOWN.x0 && x < OLD_TOWN.x1 && y > OLD_TOWN.y0 && y < OLD_TOWN.y1).toBe(false);
          expect(Math.abs(x) < CITY_SIZE - 2 && Math.abs(y) < CITY_SIZE - 2).toBe(true);
          for (const o of zones) if (o !== z) expect(pointInPolygon(o.polygon, x, y)).toBe(false);
        }
      }
    }
  });

  it('fills the districts deterministically, inside their polygons, with catalog items', () => {
    for (const z of zones) {
      const a = fillZone(z);
      expect(JSON.stringify(fillZone(z))).toBe(JSON.stringify(a));
      for (const f of a.props) {
        expect(getFurniture(f.catalogId)).toBeTruthy();
        expect(pointInPolygon(z.polygon, f.x, f.y)).toBe(true);
      }
    }
  });

  it('installs once, after what was there (missions and games find their places by order)', () => {
    const p = sampleProject();
    const before = JSON.stringify(p);
    expect(installCity(p)).toBe(false);
    expect(JSON.stringify(p)).toBe(before);
    // a fresh project: content appended, nothing replaced
    const e = emptyProject();
    const props = e.site.props.length;
    expect(installCity(e)).toBe(true);
    expect(e.site.props.length).toBeGreaterThan(props);
    expect(e.site.streets!.edges.length).toBe(cityStreets().edges.length);
    expect(installCity(e)).toBe(false);
    // the old neighbourhood's content comes first in the sample
    const cityAt = sample.site.props.findIndex((f) => f.id.startsWith('city-'));
    expect(sample.site.props.slice(cityAt).every((f) => f.id.startsWith('city-') || f.id.startsWith('air-') || f.id.startsWith('wild-'))).toBe(true);
  });

  it('survives saving and loading', () => {
    const p = parseProject(JSON.stringify(sample));
    expect(p.site.streets).toEqual(sample.site.streets);
  });

  it('runs traffic round the city without cars getting stuck', async () => {
    const { Traffic } = await import('../src/render3d/Traffic');
    const { DEFAULT_LOOK } = await import('../src/render3d/characterTypes');
    const t = new Traffic();
    t.setRoads(sample.site.roads, (x, y) => q.groundAt(x, y), () => DEFAULT_LOOK, q);
    const cars = (t as unknown as { cars: { id: string; pos: { x: number; y: number }; speed: number }[] }).cars;
    expect(cars.length).toBeGreaterThan(4);
    const me = { pos: { x: 5, y: 250 }, y: 0, driving: false, currentVehicle: null } as unknown as WalkController;
    const moved = new Map<string, number>();
    const last = new Map<string, { x: number; y: number }>();
    const still = new Map<string, number>();
    let longest = 0;
    for (let i = 0; i < 15 * 90; i++) {
      roadClock.t += 1 / 15;
      t.update(1 / 15, me, () => {});
      for (const c of cars) {
        const p = last.get(c.id);
        if (p) moved.set(c.id, (moved.get(c.id) ?? 0) + Math.min(5, Math.hypot(c.pos.x - p.x, c.pos.y - p.y)));
        last.set(c.id, { ...c.pos });
        const s = c.speed < 0.1 ? (still.get(c.id) ?? 0) + 1 / 15 : 0;
        still.set(c.id, s);
        longest = Math.max(longest, s);
      }
    }
    // (a red light and a queue behind it last well under a minute)
    expect(longest).toBeLessThan(60);
    for (const d of moved.values()) expect(d).toBeGreaterThan(150);
  });

  it('runs fewer cars on a short simulation budget, out of sight, and brings them back', async () => {
    const { Traffic } = await import('../src/render3d/Traffic');
    const { DEFAULT_LOOK } = await import('../src/render3d/characterTypes');
    const { setBudget } = await import('../src/render3d/render/budget');
    const t = new Traffic();
    t.setRoads(sample.site.roads, (x, y) => q.groundAt(x, y), () => DEFAULT_LOOK, q);
    type Car = { id: string; pos: { x: number; y: number }; speed: number; offstage?: boolean; borrowed: boolean; holder: { visible: boolean } };
    const cars = (t as unknown as { cars: Car[] }).cars;
    const me = { pos: { x: 5, y: 250 }, y: 0, driving: false, currentVehicle: null } as unknown as WalkController;
    const run = (secs: number) => {
      for (let i = 0; i < secs * 15; i++) {
        roadClock.t += 1 / 15;
        t.update(1 / 15, me, () => {});
      }
    };
    const on = () => cars.filter((c) => !c.offstage);
    try {
      setBudget({ sim: 0.25 });
      run(20);
      expect(on().length).toBeGreaterThanOrEqual(3);
      expect(on().length).toBeLessThan(cars.length);
      for (const c of cars.filter((x) => x.offstage)) expect(c.holder.visible).toBe(false);
      // the cars left on the streets still drive
      const before = new Map(on().map((c) => [c.id, { ...c.pos }]));
      run(20);
      const moved = on().filter((c) => before.has(c.id) && Math.hypot(c.pos.x - before.get(c.id)!.x, c.pos.y - before.get(c.id)!.y) > 20);
      expect(moved.length).toBeGreaterThan(0);
      // budget back: every car back on a street near the player
      setBudget({ sim: 1 });
      run(5);
      expect(on().length).toBe(cars.length);
      for (const c of cars) expect(c.holder.visible).toBe(true);
    } finally {
      setBudget({ sim: 1 });
    }
  });
});

describe('street network editing', () => {
  const net = (): StreetNetwork => ({
    nodes: [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 100, y: 0 },
      { id: 'c', x: 160, y: 60 },
    ],
    edges: [
      { id: 'e1', a: 'a', b: 'b', kind: 'residential', c1: { x: 50, y: -40 } },
      { id: 'e2', a: 'b', b: 'c', kind: 'residential' },
    ],
  });

  it('splits a curved street keeping its shape', () => {
    const n = net();
    const curve = cubicOf(n.nodes[0], n.nodes[1], n.edges[0]);
    const mid = splitEdge(n, 'e1', 0.3)!;
    const node = n.nodes.find((x) => x.id === mid)!;
    const p = bezierAt(curve, 0.3);
    expect(Math.hypot(node.x - p.x, node.y - p.y)).toBeLessThan(0.02);
    const halves = n.edges.filter((e) => e.a === mid || e.b === mid);
    expect(halves.length).toBe(2);
    // the second half still passes through the old curve
    const h2 = halves.find((e) => e.a === mid)!;
    const q2 = bezierAt(cubicOf(node, n.nodes.find((x) => x.id === h2.b)!, h2), 0.5);
    const near = nearestEdge({ nodes: [n.nodes[0], n.nodes[1]], edges: [{ id: 'o', a: 'a', b: 'b', kind: 'residential', c1: { x: 50, y: -40 } }] }, q2, 1);
    expect(near).not.toBeNull();
  });

  it('bends a street through the handle and smooths a joint', () => {
    const n = net();
    bendEdge(n, 'e2', { x: 120, y: 50 });
    const m = edgeMiddle(n, n.edges[1])!;
    expect(Math.hypot(m.x - 120, m.y - 50)).toBeLessThan(0.05);
    smoothJoint(n, 'b', 'e1', 'e2');
    // tangents meet in a straight line through b
    const t1 = { x: 100 - n.edges[0].c2!.x, y: 0 - n.edges[0].c2!.y };
    const t2 = { x: n.edges[1].c1!.x - 100, y: n.edges[1].c1!.y - 0 };
    expect(Math.abs(t1.x * t2.y - t1.y * t2.x)).toBeLessThan(1e-3 * Math.hypot(t1.x, t1.y) * Math.hypot(t2.x, t2.y) + 0.05);
  });

  it('removes a street and the nodes it leaves alone', () => {
    const n = net();
    removeEdge(n, 'e2');
    expect(n.nodes.map((x) => x.id).sort()).toEqual(['a', 'b']);
  });

  it('finds the open end of a grid street', () => {
    const p = portalNear(
      [
        [0, 0],
        [1, 0],
      ],
      { x: 21, y: 6 },
      3,
    );
    expect(p).toEqual({ x: 20, y: 5 });
  });

  it('cleans up a street network read from a file', () => {
    expect(sanitizeStreets(null)).toBeUndefined();
    expect(sanitizeStreets({ nodes: 3, edges: [] })).toBeUndefined();
    const s = sanitizeStreets({
      nodes: [{ id: 'a', x: 0, y: 0, z: 7, roundabout: 'big' }, { id: 'b', x: 50, y: 0 }, { id: 'c', x: NaN, y: 0 }, { id: 'a', x: 1, y: 1 }],
      edges: [
        { id: '1', a: 'a', b: 'b', kind: 'avenue', c1: { x: 20, y: 5 }, name: 'שדרה' },
        { id: '2', a: 'a', b: 'c', kind: 'avenue' },
        { id: '3', a: 'a', b: 'a', kind: 'avenue' },
        { id: '4', a: 'a', b: 'b', kind: 'boulevard' },
      ],
    })!;
    expect(s.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(s.nodes[0]).toEqual({ id: 'a', x: 0, y: 0, z: 7 });
    expect(s.edges.map((e) => e.id)).toEqual(['1']);
    // and a project with a broken network still loads
    const p = JSON.parse(JSON.stringify(sample));
    p.site.streets = { nodes: 'x' };
    expect(parseProject(JSON.stringify(p)).site.streets).toBeUndefined();
  });
});
