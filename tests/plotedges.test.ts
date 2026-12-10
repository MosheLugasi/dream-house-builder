import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { ROAD_CELL } from '../src/model/types';
import { plotEdgeItems } from '../src/render3d/plotEdges';

describe('garden walls along the sidewalks', () => {
  const p = sampleProject();
  const items = plotEdgeItems(p.site, p.buildings);
  const roads = new Set(p.site.roads.map(([i, j]) => `${i},${j}`));

  it('lines the home plots and leaves the path to the front door open', () => {
    const home = p.buildings.find((b) => b.name === 'הבית שלי')!;
    const mine = items.filter((i) => i.id.startsWith(`plot:${home.id}:`));
    // a stone house gets a stone wall along the main street (sidewalk edge at y = 0) …
    const front = mine.filter((i) => Math.abs(i.y + 0.35) < 1e-6);
    expect(front.length).toBeGreaterThan(3);
    expect(front.every((i) => i.catalogId === 'stone-wall')).toBe(true);
    // … with a gap at the door (x = -44 + 3.4)
    const door = -44 + 3.4;
    for (const i of front) expect(Math.abs(i.x - door)).toBeGreaterThan(i.size!.w / 2 + 0.5);
  });

  it('never stands on a road and only lines homes', () => {
    for (const i of items) {
      expect(roads.has(`${Math.floor(i.x / ROAD_CELL)},${Math.floor(i.y / ROAD_CELL)}`)).toBe(false);
      const id = i.id.split(':')[1];
      expect(p.buildings.find((b) => b.id === id)?.kind ?? 'house').toBe('house');
    }
  });
});
