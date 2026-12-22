import { FURNITURE, getFurniture } from '../../src/catalog';
import { OPENINGS } from '../../src/catalog/openings';
import { finishes } from '../../src/materials/finishes';
import { BALCONY_STYLES, balconyAtCursor } from '../../src/model/balcony';
import { getGraph } from '../../src/model/graph';
import { TEMPLATES } from '../../src/model/templates';
import { ROAD_KINDS } from '../../src/model/roads/types';
import { clampSize } from '../../src/catalog';
import type { Vec2 } from '../../src/model/types';
import * as A from '../../src/store/actions';
import * as B from '../../src/store/balconyActions';
import * as R from '../../src/store/streetActions';
import { useStore } from '../../src/store/store';

/** Random but valid editing: what a player can do in the editors, one step at a time. */

const S = () => useStore.getState();

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Op = (r: () => number) => string | void;
const pick = <T,>(r: () => number, l: readonly T[]): T => l[Math.min(l.length - 1, Math.floor(r() * l.length))];
const snap = (v: number, s: number) => Math.round(v / s) * s;
const inPlan = (r: () => number): Vec2 => ({ x: snap(r() * 16 - 2, 0.1), y: snap(r() * 14 - 2, 0.1) });
const inSite = (r: () => number, R = 140): Vec2 => ({ x: (r() - 0.5) * 2 * R, y: (r() - 0.5) * 2 * R });
const drag = (r: () => number, step: (k: number) => void) => {
  S().checkpoint();
  const n = 1 + Math.floor(r() * 4);
  for (let k = 1; k <= n; k++) step(k / n);
};
const FLOORS = finishes.list.filter((f) => f.kinds.includes('floor')).map((f) => f.id);
const GROUNDS = finishes.list.filter((f) => f.kinds.includes('ground')).map((f) => f.id);
const WALLS = finishes.list.filter((f) => f.kinds.includes('wall')).map((f) => f.id);

export const OPS: Record<string, Op> = {
  room: (r) => A.addRoomRect(inPlan(r), inPlan(r), pick(r, [0.1, 0.2, 0.3])),
  wall: (r) => A.addWalls([[inPlan(r), inPlan(r)]], 0.2),
  opening: (r) => {
    const w = pick(r, A.level().walls);
    if (w) A.placeOpening(w, pick(r, OPENINGS).id, r() * 6);
  },
  moveOpening: (r) => {
    const o = pick(r, A.level().openings);
    if (o) drag(r, () => A.updateOpening(o.id, { offset: r() * 8, width: 0.6 + r() * 2 }, true));
  },
  furniture: (r) => void A.addFurniture(pick(r, FURNITURE).id, inPlan(r), r() * 6.3),
  moveFurniture: (r) => {
    const f = pick(r, A.level().furniture);
    if (f) drag(r, () => A.updateFurniture(f.id, { ...inPlan(r), rotation: r() * 6 }, true));
  },
  resize: (r) => {
    const f = pick(r, A.level().furniture);
    const def = f && getFurniture(f.catalogId);
    if (def) A.updateFurniture(f.id, { size: clampSize(def, { w: def.size.w * (0.4 + r() * 2), d: def.size.d * (0.4 + r() * 2), h: def.size.h * (0.4 + r() * 2) }), mirror: r() < 0.5 });
  },
  moveNode: (r) => {
    const w = pick(r, A.level().walls);
    if (!w) return;
    let at = r() < 0.5 ? w.a : w.b;
    drag(r, () => {
      const to = r() < 0.15 ? { ...w.a } : inPlan(r);
      A.moveNode(at, to);
      at = to;
    });
    A.pruneRoomStyles();
  },
  wallProps: (r) => {
    const w = pick(r, A.level().walls);
    if (w) A.updateWall(w.id, { thickness: pick(r, [0.08, 0.2, 0.4]) });
  },
  style: (r) => {
    const rooms = getGraph(A.level().walls).rooms;
    if (rooms.length) A.setRoomStyle(pick(r, rooms).labelPoint, r() < 0.5 ? { floor: pick(r, FLOORS) } : { wall: pick(r, WALLS) });
  },
  addLevel: () => {
    if (A.level() && S().project.buildings[S().buildingIndex].levels.length < 4) A.addLevel();
  },
  removeLevel: (r) => A.removeLevel(Math.floor(r() * S().project.buildings[S().buildingIndex].levels.length)),
  goLevel: (r) => S().setLevelIndex(Math.floor(r() * S().project.buildings[S().buildingIndex].levels.length)),
  roof: (r) => A.updateRoof({ type: pick(r, ['flat', 'gable', 'hip', 'none', 'shed'] as never[]), pitch: 10 + r() * 45, overhang: r() }),
  balcony: (r) => {
    const b = balconyAtCursor(A.level(), pick(r, BALCONY_STYLES).id, inPlan(r), 3);
    if (b) B.addBalcony(b);
  },
  moveBalcony: (r) => {
    const b = pick(r, A.level().balconies ?? []);
    if (!b) return;
    if (r() < 0.4) B.restyleBalcony(b.id, pick(r, BALCONY_STYLES).id);
    else drag(r, () => void B.updateBalcony(b.id, { offset: r() * 8, width: 1 + r() * 4, depth: 0.5 + r() * 2 }, true));
  },
  delete: (r) => {
    const l = A.level();
    const all = [
      ...l.walls.map((w) => ({ kind: 'wall' as const, id: w.id })),
      ...l.openings.map((w) => ({ kind: 'opening' as const, id: w.id })),
      ...l.furniture.map((w) => ({ kind: 'furniture' as const, id: w.id })),
      ...(l.balconies ?? []).map((w) => ({ kind: 'balcony' as const, id: w.id })),
    ];
    if (all.length) A.deleteSelection(pick(r, all));
  },
  duplicate: (r) => {
    const s = S().project.site;
    const kind = pick(r, ['furniture', 'prop', 'building'] as const);
    if (kind === 'building' && S().project.buildings.length > 4) return;
    const from = kind === 'furniture' ? A.level().furniture : kind === 'prop' ? s.props : S().project.buildings;
    if (!from.length) return;
    S().select({ kind, id: pick(r, from as { id: string }[]).id });
    A.duplicateSelection();
  },
  prop: (r) => void A.addProp(pick(r, FURNITURE).id, inSite(r), r() * 6),
  moveProp: (r) => {
    const f = pick(r, S().project.site.props);
    if (f) drag(r, () => A.updateProp(f.id, inSite(r), true));
  },
  deleteProp: (r) => {
    const f = pick(r, S().project.site.props);
    if (f) A.deleteSelection({ kind: 'prop', id: f.id });
  },
  building: (r) => {
    if (S().project.buildings.length < 5) A.addBuilding(pick(r, TEMPLATES).id, inSite(r, 80));
  },
  moveBuilding: (r) => {
    const b = pick(r, S().project.buildings);
    drag(r, () => A.updateBuilding(b.id, { ...inSite(r, 100), rotation: r() * 6 }, true));
  },
  deleteBuilding: (r) => {
    if (r() < 0.5) A.deleteBuilding(pick(r, S().project.buildings).id);
  },
  goBuilding: (r) => S().editBuilding(pick(r, S().project.buildings).id),
  road: (r) => {
    const i = Math.floor(r() * 16 - 8);
    const j = Math.floor(r() * 16 - 8);
    const on = r() < 0.8;
    const across = r() < 0.5;
    const cells = new Set<string>();
    drag(r, (k) => {
      const at = Math.round(k * 5);
      const c: [number, number] = across ? [i + at, j] : [i, j + at];
      A.setRoad(c[0], c[1], on, true);
      cells.add(c.join(','));
    });
    if (on) R.makeWay({ cells });
  },
  area: (r) => void A.addArea(inSite(r), inSite(r), pick(r, GROUNDS)),
  moveArea: (r) => {
    const a = pick(r, S().project.site.areas);
    if (a) drag(r, () => A.updateArea(a.id, { x0: a.x0 + r() * 9, x1: a.x1 + r() * 9 }, true));
  },
  street: (r) => {
    let from = R.streetTarget(inSite(r), 3);
    const kind = pick(r, ROAD_KINDS);
    let prev: string | undefined;
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const to = R.streetTarget({ x: from.at.x + (r() - 0.5) * 120, y: from.at.y + (r() - 0.5) * 120 }, 3);
      const done = R.drawStreet(from, to, kind, prev);
      if (!done) return;
      prev = done.edge;
      from = { node: done.node, at: to.at };
    }
  },
  bend: (r) => {
    const e = pick(r, S().project.site.streets?.edges ?? []);
    if (!e) return;
    drag(r, () => R.bendStreet(e.id, inSite(r)));
    R.streetChanged({ edge: e.id });
  },
  moveStreetNode: (r) => {
    const n = pick(r, S().project.site.streets?.nodes ?? []);
    if (!n) return;
    drag(r, () => R.moveStreetNode(n.id, { x: n.x + (r() - 0.5) * 40, y: n.y + (r() - 0.5) * 40 }));
    R.streetChanged({ node: n.id });
  },
  streetKind: (r) => {
    const e = pick(r, S().project.site.streets?.edges ?? []);
    if (e) R.setStreetKind(e.id, pick(r, ROAD_KINDS));
  },
  flip: (r) => {
    const e = pick(r, S().project.site.streets?.edges ?? []);
    if (e) R.flipStreet(e.id);
  },
  height: (r) => {
    const n = pick(r, S().project.site.streets?.nodes ?? []);
    if (n) R.setNodeHeight(n.id, pick(r, [0, 1.5, 6, 12]));
  },
  roundabout: (r) => {
    const n = pick(r, S().project.site.streets?.nodes ?? []);
    R.roundaboutAt(n && r() < 0.7 ? n : inSite(r), 6);
  },
  deleteStreet: (r) => {
    const e = pick(r, S().project.site.streets?.edges ?? []);
    if (e && r() < 0.6) R.deleteStreet(e.id);
  },
};

/** The first number in a value that is not finite (path), or null. */
export function firstBad(v: unknown, path = ''): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : path;
  if (v && typeof v === 'object') for (const k in v as object) {
    const b = firstBad((v as Record<string, unknown>)[k], `${path}.${k}`);
    if (b) return b;
  }
  return null;
}

/** Streets as a player clicks them: a grid road with side streets and chains of 1–4 pieces that turn gently, some raised. */
export function randomStreets(seed: number): void {
  const r = seeded(seed * 7919);
  for (let i = -8; i <= 8; i++) A.setRoad(i, 0, true);
  if (r() < 0.6) for (let j = 1; j <= 8; j++) A.setRoad(4, j, true);
  const sides = [{ x: -35, y: 10 }, { x: 25, y: 10 }, { x: 90, y: 5 }, { x: -80, y: 5 }, { x: 65, y: 0 }, { x: -55, y: 0 }];
  const chains = 3 + Math.floor(r() * 4);
  for (let k = 0; k < chains; k++) {
    const kind = pick(r, ROAD_KINDS);
    let from = R.streetTarget(r() < 0.4 ? pick(r, sides) : inSite(r, 120), 3);
    let heading = r() * 6.28;
    let prev: string | undefined;
    const pieces = 1 + Math.floor(r() * 4);
    for (let q = 0; q < pieces; q++) {
      heading += (r() - 0.5) * 1.6;
      const len = 25 + r() * 55;
      const to = R.streetTarget({ x: from.at.x + Math.cos(heading) * len, y: from.at.y + Math.sin(heading) * len }, 3);
      const made = R.drawStreet(from, to, kind, prev);
      if (!made) break;
      prev = made.edge;
      from = { node: made.node, at: to.at };
      if ('node' in to || 'edge' in to || to.portal) break;
    }
  }
  const nodes = [...(S().project.site.streets?.nodes ?? [])];
  for (const n of nodes) if (r() < 0.12) R.setNodeHeight(n.id, pick(r, [1.5, 6]));
  if (nodes.length && r() < 0.5) R.roundaboutAt(pick(r, nodes), 6);
}
