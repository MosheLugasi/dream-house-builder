import { seeded } from '../../src/game/minigames/driving/route';
import type { RoadKind, StreetEdge, StreetNode } from '../../src/model/roads/types';

/** a crooked 4 × 4 town: streets of all kinds, straight and curved, some roundabouts, some streets missing */
export function town(n: number): { nodes: StreetNode[]; edges: StreetEdge[] } {
  const r = seeded(n * 77 + 1);
  const kinds: RoadKind[] = ['residential', 'residential', 'avenue', 'residential', 'lane', 'oneway'];
  const size = 70 + r() * 50;
  const crooked = r() * 22;
  const nodes: StreetNode[] = [];
  const edges: StreetEdge[] = [];
  const off = (by: number) => (r() - 0.5) * by;
  for (let i = 0; i < 16; i++) nodes.push({ id: `n${i}`, x: (i % 4) * size + off(crooked * 2), y: Math.floor(i / 4) * size + off(crooked * 2), ...(r() < 0.2 ? { roundabout: 12 + Math.floor(r() * 6) } : {}) });
  const add = (a: StreetNode, b: StreetNode) => {
    if (r() < 0.12) return;
    const c1 = r() < 0.4 ? { x: (a.x + b.x) / 2 + off(24), y: (a.y + b.y) / 2 + off(24) } : undefined;
    edges.push({ id: `e${edges.length}`, a: a.id, b: b.id, kind: kinds[Math.floor(r() * kinds.length)], ...(c1 ? { c1 } : {}) });
  };
  for (let i = 0; i < 16; i++) {
    if (i % 4 < 3) add(nodes[i], nodes[i + 1]);
    if (i < 12) add(nodes[i], nodes[i + 4]);
  }
  return { nodes, edges };
}
