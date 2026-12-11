import { describe, expect, it } from 'vitest';
import { buildRoadGeometry, laneAt, pointInPolygon, sampleCurve, cubicOf } from '../src/model/roads/geometry';
import { roadQuery, RoadQuery } from '../src/model/roads/query';
import { ASPHALT_Y, SIDEWALK_H, ISLAND_H, type StreetNetwork } from '../src/model/roads/types';
import { signalState, SIGNAL_CYCLE } from '../src/model/roads/signals';

const N = (id: string, x: number, y: number, extra: object = {}) => ({ id, x, y, ...extra });

function polyArea(p: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i];
    const r = p[(i + 1) % p.length];
    a += q.x * r.y - r.x * q.y;
  }
  return a / 2;
}

/** lanes reachable from lane 0 following `next` */
function reachable(lanes: { next: number[] }[], from = 0): Set<number> {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) {
    const l = stack.pop()!;
    for (const n of lanes[l].next) if (!seen.has(n)) (seen.add(n), stack.push(n));
  }
  return seen;
}

describe('road network geometry', () => {
  it('samples a cubic curve evenly, with tangents and eased heights', () => {
    const c = cubicOf({ x: 0, y: 0 }, { x: 100, y: 0 }, { c1: { x: 50, y: 60 } });
    const line = sampleCurve(c, 0, 6, true);
    const len = line[line.length - 1].s;
    expect(len).toBeGreaterThan(100);
    for (let i = 1; i < line.length; i++) {
      const d = Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
      expect(d).toBeLessThan(1.7);
      expect(Math.hypot(line[i].tx, line[i].ty)).toBeCloseTo(1, 5);
    }
    // flat at both ends, climbing in the middle
    expect(line[0].z).toBe(0);
    expect(line[line.length - 1].z).toBeCloseTo(6, 5);
    expect(line[1].z).toBeLessThan(0.01);
    const mid = line[Math.floor(line.length / 2)];
    expect(mid.z).toBeGreaterThan(2.5);
    expect(mid.z).toBeLessThan(3.5);
  });

  it('builds a T junction with rounded kerbs, trimmed edges, sidewalk corners and turning lanes', () => {
    const net: StreetNetwork = {
      nodes: [N('w', -60, 0), N('e', 60, 0), N('c', 0, 0), N('s', 0, 60)],
      edges: [
        { id: 'a', a: 'w', b: 'c', kind: 'residential' },
        { id: 'b', a: 'c', b: 'e', kind: 'residential' },
        { id: 'c', a: 'c', b: 's', kind: 'residential' },
      ],
    };
    const g = buildRoadGeometry({ roads: [], streets: net });
    const j = g.junctionById.get('c')!;
    expect(j.kind).toBe('junction');
    expect(j.ends).toHaveLength(3);
    for (const e of j.ends) expect(e.trim).toBeGreaterThan(5);
    expect(Math.abs(polyArea(j.asphalt))).toBeGreaterThan(100);
    // the corner between the side street and the main street is a rounded fillet (not a sharp corner)
    expect(pointInPolygon(j.asphalt, 0, 0)).toBe(true);
    expect(pointInPolygon(j.asphalt, 3.5, 3.5)).toBe(true); // inside the rounded corner
    expect(pointInPolygon(j.asphalt, 4.8, 4.8)).toBe(false); // the kerb corner itself is sidewalk
    // dead ends: round caps
    expect(g.junctionById.get('w')!.kind).toBe('end');
    // lanes: from the side street one can turn both ways; everything is reachable
    const lanes = g.lanes;
    const links = lanes.filter((l) => l.kind === 'link' && l.node === 'c');
    expect(links.some((l) => l.turn === 1)).toBe(true);
    expect(links.some((l) => l.turn === -1)).toBe(true);
    expect(links.some((l) => l.turn === 0)).toBe(true);
    expect(reachable(lanes).size).toBe(lanes.length);
    // the side street gives way (stop) to the through road
    const fromSide = links.filter((l) => g.lanes.some((r) => r.edge === 'c' && r.next.includes(l.id)));
    expect(fromSide.every((l) => l.control?.kind === 'stop')).toBe(true);
  });

  it('answers ground height and surface kind queries', () => {
    const net: StreetNetwork = {
      nodes: [N('a', 0, 0), N('b', 100, 0)],
      edges: [{ id: 'r', a: 'a', b: 'b', kind: 'avenue' }],
    };
    const q = new RoadQuery({ roads: [], streets: net });
    expect(q.groundAt(50, 4)).toBeCloseTo(ASPHALT_Y, 5);
    expect(q.kindAt(50, 4)).toBe('asphalt');
    expect(q.kindAt(50, 0)).toBe('median');
    expect(q.groundAt(50, 0)).toBeCloseTo(ISLAND_H, 5);
    expect(q.kindAt(50, 9.5)).toBe('sidewalk');
    expect(q.groundAt(50, 9.5)).toBeCloseTo(SIDEWALK_H, 5);
    expect(q.groundAt(50, 30)).toBe(0);
    expect(q.kindAt(50, 30)).toBeNull();
    // the heading on the right-hand lane of an east-bound avenue (y grows south: right = south)
    const h = q.headingAt(50, 5)!;
    expect(Math.sin(h)).toBeCloseTo(1, 2); // atan2(dx, dy): east
    expect(q.headingAt(50, -5)!).toBeCloseTo(-Math.PI / 2, 2); // west on the other side
  });

  it('builds a roundabout: island, ring lanes going counter-clockwise on the map, yield on entry', () => {
    const net: StreetNetwork = {
      nodes: [N('o', 0, 0, { roundabout: 16 }), N('n', 0, -80), N('e', 80, 0), N('s', 0, 80), N('w', -80, 0)],
      edges: ['n', 'e', 's', 'w'].map((id) => ({ id: `r${id}`, a: 'o', b: id, kind: 'residential' as const })),
    };
    const g = buildRoadGeometry({ roads: [], streets: net });
    const j = g.junctionById.get('o')!;
    expect(j.kind).toBe('roundabout');
    expect(j.ring!.island).toBeGreaterThan(5);
    const q = new RoadQuery({ roads: [], streets: net });
    expect(q.kindAt(0, 0)).toBe('island');
    expect(q.kindAt(12.5, 0.5)).toBe('asphalt');
    const ring = g.lanes.filter((l) => l.kind === 'ring');
    expect(ring.length).toBe(8);
    // going round: at the south of the island (y > 0) traffic goes east (+x)
    for (const l of ring) {
      const p = laneAt(l, l.len / 2);
      if (p.y > 8) expect(p.hx).toBeGreaterThan(0.5);
      if (p.y < -8) expect(p.hx).toBeLessThan(-0.5);
    }
    const entries = g.lanes.filter((l) => l.control?.kind === 'ring');
    expect(entries).toHaveLength(4);
    expect(reachable(g.lanes).size).toBe(g.lanes.length);
  });

  it('lifts a road over another on a bridge: decks, barriers, piers off the road below', () => {
    const net: StreetNetwork = {
      nodes: [N('w', -150, 0), N('top', 0, 0, { z: 7 }), N('e', 150, 0), N('n', 0, -150), N('s', 0, 150)],
      edges: [
        { id: 'up', a: 'w', b: 'top', kind: 'avenue' },
        { id: 'down', a: 'top', b: 'e', kind: 'avenue' },
        { id: 'under', a: 'n', b: 's', kind: 'highway' },
      ],
    };
    const q = new RoadQuery({ roads: [], streets: net });
    expect(q.geom.junctionById.get('top')!.kind).toBe('join');
    // under the bridge, the highway is the ground; the bridge is a level above it
    expect(q.groundAt(5, 0)).toBeCloseTo(ASPHALT_Y, 5);
    const levels = q.levelsAt(0, -3);
    expect(levels.length).toBeGreaterThanOrEqual(2);
    expect(levels[levels.length - 1]).toBeGreaterThan(6.5);
    const w = q.walk();
    expect(w.decks.length).toBeGreaterThan(4);
    // a deck right above the highway: thin (open below), at the bridge's height
    const over = w.decks.find((d) => Math.abs(d.x) < 14 && Math.abs(d.y) < 1)!;
    expect(over).toBeTruthy();
    expect(over.y0).toBeGreaterThan(5);
    expect(w.barriers.some((b) => b.y0 > 6)).toBe(true);
    expect(w.piers.length).toBeGreaterThan(2);
    for (const p of w.piers) {
      // never on the highway's asphalt
      expect(q.kindAt(p.x, p.y) === 'asphalt').toBe(false);
    }
    // traffic lanes on the bridge carry its height
    const bridgeLane = q.geom.lanes.find((l) => l.edge === 'up')!;
    expect(Math.max(...bridgeLane.pts.filter((_, i) => i % 3 === 2))).toBeGreaterThan(6.5);
  });

  it('turns grid cells into a network and continues them through portals', () => {
    // an L of cells: (0,0) … (4,0), then down (4,1) … (4,3); a street leaves the east side of (0..)
    const roads: [number, number][] = [];
    for (let i = 0; i <= 4; i++) roads.push([i, 0]);
    for (let j = 1; j <= 3; j++) roads.push([4, j]);
    // the network street starts in the middle of the bottom side of cell (4, 3)
    const net: StreetNetwork = { nodes: [N('p', 45, 40), N('far', 45, 120)], edges: [{ id: 'cont', a: 'p', b: 'far', kind: 'residential' }] };
    const g = buildRoadGeometry({ roads, streets: net });
    expect(g.portals).toHaveLength(1);
    expect(g.portalArms.has('4,3,2')).toBe(true);
    expect(g.junctionById.get('p')!.kind).toBe('portal');
    expect(g.junctionById.get('c:4,0')!.kind).toBe('cell');
    expect(g.edges.filter((e) => e.cell).length).toBe(2);
    // the cell side towards the portal is open asphalt now
    const q = new RoadQuery({ roads, streets: net });
    expect(q.groundAt(45, 39.5)).toBeCloseTo(ASPHALT_Y, 5);
    expect(q.groundAt(45, 45)).toBeCloseTo(ASPHALT_Y, 5);
    // one connected route graph across both kinds of street
    expect(reachable(g.lanes).size).toBe(g.lanes.length);
    // pedestrians can walk from the grid's sidewalks onto the street's
    expect(g.ped.adj.every((a) => a.length > 0)).toBe(true);
  });

  it('merges a ramp into a highway lane (taper) and lets it leave again', () => {
    const net: StreetNetwork = {
      nodes: [N('h0', 0, 0), N('h1', 400, 0), N('r0', 100, 8.3), N('r1', 60, 80), N('x0', 300, 8.3), N('x1', 340, 80)],
      edges: [
        { id: 'hw', a: 'h0', b: 'h1', kind: 'highway' },
        // on-ramp joining the east-bound carriageway (south side, y > 0) from the south-west
        { id: 'on', a: 'r1', b: 'r0', kind: 'ramp', c1: { x: 40, y: 8.3 } },
        // off-ramp leaving it to the south-east
        { id: 'off', a: 'x0', b: 'x1', kind: 'ramp', c1: { x: 360, y: 8.3 } },
      ],
    };
    const g = buildRoadGeometry({ roads: [], streets: net });
    expect(g.junctionById.get('r0')!.kind).toBe('taper');
    expect(g.junctionById.get('x0')!.kind).toBe('taper');
    const onLane = g.lanes.find((l) => l.edge === 'on')!;
    const offLane = g.lanes.find((l) => l.edge === 'off')!;
    expect(onLane.next.length).toBe(1);
    const merge = g.lanes[onLane.next[0]];
    expect(merge.control?.kind).toBe('yield');
    // from the on-ramp one reaches the off-ramp along the highway
    expect(reachable(g.lanes, onLane.id).has(offLane.id)).toBe(true);
  });
});

describe('traffic lights', () => {
  it('never shows green to both groups at once and gives each its turn', () => {
    let both = 0;
    const greens = [0, 0];
    for (let t = 0; t < SIGNAL_CYCLE * 2; t += 0.25) {
      const a = signalState(0, t);
      const b = signalState(1, t);
      if (a === 'green' && b === 'green') both++;
      if (a === 'green') greens[0]++;
      if (b === 'green') greens[1]++;
      if (a !== 'red') expect(b).toBe('red');
    }
    expect(both).toBe(0);
    expect(greens[0]).toBeGreaterThan(20);
    expect(greens[0]).toBe(greens[1]);
  });
});

describe('road query cache', () => {
  it('reuses the query while the roads are unchanged', () => {
    const site = { roads: [[0, 0]] as [number, number][], streets: { nodes: [], edges: [] } };
    expect(roadQuery(site)).toBe(roadQuery({ ...site }));
    expect(roadQuery(site)).not.toBe(roadQuery({ ...site, roads: [[1, 1]] as [number, number][] }));
  });
});
