import type { StoreApi, UseBoundStore } from 'zustand';
import { FURNITURE } from '../catalog';
import { fillZone } from '../model/city/fill';
import type { CityZone, ZoneKind } from '../model/city/zones';
import { ROAD_CELL, type Vec2 } from '../model/types';
import type { useStore } from '../store/store';

/**
 * Development only: `window.__cityDemo()` lays a demo district east of the neighborhood – a grid of city
 * blocks of every zone kind (some curved / L-shaped) with streets between them – and fills it with
 * `fillZone`, for screenshots and frame-time measurements. Never part of a production build (imported
 * behind `import.meta.env.DEV` in main.tsx); `sampleProject()` is not touched.
 *
 * `__cityDemo({ only: true })` first clears the site's props, areas and roads (the houses stay);
 * `__cityDemo({ kinds: ['downtown'] })` fills only some kinds. Returns the zones with their centres.
 */

type Store = UseBoundStore<StoreApi<ReturnType<typeof useStore.getState>>>;

interface DemoOpts {
  only?: boolean;
  kinds?: ZoneKind[];
}

const COLS = [
  [160, 250],
  [260, 350],
  [360, 440],
] as const;
const ROWS = [
  [-200, -110],
  [-100, -10],
  [0, 90],
  [100, 190],
] as const;

const LAYOUT: Array<{ kind: ZoneKind; col: number; row: number; shape?: 'curve' | 'L' | 'cut' }> = [
  { kind: 'downtown', col: 1, row: 1 },
  { kind: 'downtown', col: 1, row: 2, shape: 'cut' },
  { kind: 'commercial', col: 0, row: 1 },
  { kind: 'apartments', col: 0, row: 2 },
  { kind: 'apartments', col: 2, row: 2, shape: 'curve' },
  { kind: 'residential', col: 0, row: 3, shape: 'L' },
  { kind: 'civic', col: 2, row: 1 },
  { kind: 'park', col: 1, row: 3 },
  { kind: 'parking', col: 2, row: 3 },
  { kind: 'industrial', col: 0, row: 0 },
  { kind: 'commercial', col: 1, row: 0 },
  { kind: 'apartments', col: 2, row: 0 },
];

function zonePolygon(x0: number, y0: number, x1: number, y1: number, shape?: 'curve' | 'L' | 'cut'): { polygon: Vec2[]; frontage: number[] } {
  if (shape === 'curve') {
    // the south side bulges along a curved street
    const pts: Vec2[] = [];
    const n = 10;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push({ x: x0 + (x1 - x0) * t, y: y0 + Math.sin(t * Math.PI) * 12 });
    }
    pts.push({ x: x1, y: y1 }, { x: x0, y: y1 });
    return { polygon: pts, frontage: [...Array(n).keys(), n + 1] };
  }
  if (shape === 'L') {
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    return { polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: my }, { x: mx, y: my }, { x: mx, y: y1 }, { x: x0, y: y1 }], frontage: [0, 1, 4, 5] };
  }
  if (shape === 'cut') {
    // a corner cut off by a diagonal street
    return { polygon: [{ x: x0, y: y0 }, { x: x1 - 25, y: y0 }, { x: x1, y: y0 + 25 }, { x: x1, y: y1 }, { x: x0, y: y1 }], frontage: [0, 1, 2, 3] };
  }
  return { polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], frontage: [0, 1, 2, 3] };
}

export function cityDemoZones(kinds?: ZoneKind[]): CityZone[] {
  return LAYOUT.filter((z) => !kinds || kinds.includes(z.kind)).map((z, i) => {
    const [x0, x1] = COLS[z.col];
    const [y0, y1] = ROWS[z.row];
    // 1 m between the block and the sidewalk of the street
    const { polygon, frontage } = zonePolygon(x0 + 1, y0 + 1, x1 - 1, y1 - 1, z.shape);
    return { id: `demo-${z.kind}-${i}`, kind: z.kind, polygon, frontage, seed: 1000 + i * 77 };
  });
}

/** road cells round the demo blocks */
function demoRoads(): [number, number][] {
  const cells = new Set<string>();
  const add = (i: number, j: number) => cells.add(`${i},${j}`);
  const xs = [150, 250, 350, 440];
  const ys = [-210, -110, -10, 90, 190];
  for (const x of xs) for (let y = -210; y < 200; y += ROAD_CELL) add(Math.floor(x / ROAD_CELL), Math.floor(y / ROAD_CELL));
  for (const y of ys) for (let x = 150; x < 450; x += ROAD_CELL) add(Math.floor(x / ROAD_CELL), Math.floor(y / ROAD_CELL));
  return [...cells].map((k) => k.split(',').map(Number) as [number, number]);
}

export function installCityDemo(store: Store): void {
  const w = window as unknown as Record<string, unknown>;
  w.__cityDemo = (opts: DemoOpts = {}) => {
    const zones = cityDemoZones(opts.kinds);
    const t0 = performance.now();
    const contents = zones.map((z) => fillZone(z));
    const ms = performance.now() - t0;
    store.getState().update((p) => {
      if (opts.only) {
        p.site.props = [];
        p.site.areas = [];
        p.site.roads = [];
      }
      const have = new Set(p.site.roads.map(([i, j]) => `${i},${j}`));
      for (const r of demoRoads()) if (!have.has(`${r[0]},${r[1]}`)) p.site.roads.push(r);
      for (const c of contents) {
        p.site.props.push(...c.props);
        p.site.areas.push(...c.areas);
        p.buildings.push(...c.buildings);
      }
      p.site.size = Math.max(p.site.size, 450);
    });
    const props = contents.reduce((n, c) => n + c.props.length, 0);
    const buildings = contents.reduce((n, c) => n + c.props.filter((q) => /^city-(?!paving|lawn|asphalt|parking-lot)/.test(q.catalogId)).length, 0);
    return {
      fillMs: Math.round(ms),
      props,
      buildings,
      zones: zones.map((z) => {
        const xs = z.polygon.map((p) => p.x);
        const ys = z.polygon.map((p) => p.y);
        return { id: z.id, kind: z.kind, center: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 } };
      }),
    };
  };
  // every city building in rows (with `only`, on an empty site), for close-ups: returns where each stands
  w.__cityGallery = (opts: { only?: boolean; at?: { x: number; y: number } } = {}) => {
    const defs = FURNITURE.filter((d) => d.id.startsWith('city-') && d.group === 'בניינים בעיר');
    const at = opts.at ?? { x: 160, y: -200 };
    const placed: Array<{ id: string; x: number; y: number; w: number; d: number; h: number }> = [];
    let x = at.x;
    let y = at.y;
    let rowD = 0;
    for (const def of defs) {
      const { w, d, h } = def.size;
      if (x + w > at.x + 300) {
        x = at.x;
        y += rowD + 24;
        rowD = 0;
      }
      placed.push({ id: def.id, x: x + w / 2, y: y + d / 2, w, d, h });
      x += w + 16;
      rowD = Math.max(rowD, d);
    }
    store.getState().update((p) => {
      if (opts.only) {
        p.site.props = [];
        p.site.areas = [];
        p.site.roads = [];
      }
      for (const g of placed) p.site.props.push({ id: `gallery-${g.id}`, catalogId: g.id, x: g.x, y: g.y, rotation: 0, elevation: 0 });
      p.site.size = Math.max(p.site.size, Math.max(Math.abs(at.x) + 320, Math.abs(y) + 80));
    });
    return placed;
  };
  w.__cityZones = cityDemoZones;
  w.__cityFill = fillZone;
}
