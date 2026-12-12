import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

// (the finish library paints its textures on canvases: Node has none)
vi.mock('../src/materials/finishes', () => ({ finishes: { material: () => new THREE.MeshStandardMaterial() } }));
import {separatePlants} from '../src/physics/foliage';
import {emptyWorld} from '../src/render3d/WalkController';
import { sampleProject } from '../src/model/neighborhood';
import { ROAD_CELL } from '../src/model/types';
import { PlotEdges, plotEdgeItems } from '../src/render3d/plotEdges';

describe('garden walls along the sidewalks', () => {
  const p = sampleProject();
  // Non-stone homes get a hedge or wall based on their generated ID. Pin one
  // neighbour to the hedge variant so this fixture always exercises both.
  const neighbour = p.buildings.find((b) => b.name === 'בית קטן')!;
  neighbour.id = 'hedge-home';
  neighbour.exterior = 'plaster-white';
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

  it('leaves no stubs of wall', () => {
    for (const i of items) expect(i.size!.w).toBeGreaterThan(1.19);
  });

  it('draws the stone walls as a few plain boxes and gives only stone edges solid colliders', () => {
    const edges = new PlotEdges();
    expect(edges.update(p.site, p.buildings)).toBe(true);
    expect(edges.update(p.site, p.buildings)).toBe(false);
    expect(edges.boxes.length).toBe(items.length);
    const stone = items.filter((i) => i.catalogId === 'stone-wall').length;
    expect(items.some((i) => i.id.startsWith('plot:hedge-home:') && i.catalogId === 'hedge')).toBe(true);
    const world = emptyWorld();
    world.boxes = edges.boxes.slice();
    separatePlants(world);
    expect(world.boxes).toHaveLength(stone);
    expect(world.foliage).toBeDefined();
    let tris = 0;
    edges.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /stone|__trim/.test(m.name)) tris += m.geometry.index!.count / 3;
    });
    // two boxes a piece (the catalog wall has thousands of triangles)
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThanOrEqual(stone * 24);
    edges.dispose();
    expect(edges.boxes.length).toBe(0);
  });
});
