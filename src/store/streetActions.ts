import { audio } from '../audio';
import { useProgress } from '../game/progress';
import { installCity } from '../model/city/install';
import { installAirfields } from '../model/airfields';
import { installWilds } from '../model/terrain/wilds';
import {
  addEdge,
  addNode,
  bendEdge,
  edgesAt,
  moveNode,
  nearestEdge,
  nearestNode,
  portalNear,
  removeEdge,
  reverseEdge,
  smoothJoint,
  splitEdge,
  toggleRoundabout,
} from '../model/roads/edit';
import { ROAD_SPECS, type RoadKind, type StreetNetwork } from '../model/roads/types';
import type { Project, Vec2 } from '../model/types';
import { useStore } from './store';

/** Editing the street network of the site (model/roads/edit.ts) from the site editor. */

const S = () => useStore.getState();
const flash = (text: string) => useProgress.getState().setFlash(text);
const streets = (d: Project): StreetNetwork => (d.site.streets ??= { nodes: [], edges: [] });

/** Where a click lands: an existing node, a point on a street, a grid street's open end, or free ground. */
export type StreetTarget = { node: string; at: Vec2 } | { edge: string; t: number; at: Vec2 } | { at: Vec2; portal?: boolean };

/** Resolve a click (tolerance in meters) into a target to connect to. */
export function streetTarget(p: Vec2, tol: number): StreetTarget {
  const site = S().project.site;
  const net = site.streets;
  if (net) {
    const n = nearestNode(net, p, tol);
    if (n) return { node: n.id, at: { x: n.x, y: n.y } };
  }
  const portal = portalNear(site.roads, p, tol * 1.5);
  if (portal) return { at: portal, portal: true };
  if (net) {
    const e = nearestEdge(net, p, tol);
    if (e) return { edge: e.edge.id, t: e.t, at: e.p };
  }
  return { at: { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 } };
}

/** the node of a target inside a draft (created / split as needed) */
function nodeFor(net: StreetNetwork, t: StreetTarget): string | null {
  if ('node' in t) return net.nodes.some((n) => n.id === t.node) ? t.node : null;
  if ('edge' in t) return splitEdge(net, t.edge, t.t);
  // an existing node right there (e.g. made by an earlier click of this street)
  const near = nearestNode(net, t.at, 0.05);
  return near ? near.id : addNode(net, t.at);
}

/**
 * Draw a street piece from `from` to `to` (one undo step). `prevEdge`: the piece drawn just before (its end
 * is `from`): the joint is smoothed into a curve. Returns the new edge and its end node.
 */
export function drawStreet(from: StreetTarget, to: StreetTarget, kind: RoadKind, prevEdge?: string): { edge: string; node: string } | null {
  const a = from.at;
  const b = to.at;
  // (a piece much shorter than the road is wide is no road: its sides would cross the lanes of the next one)
  const spec = ROAD_SPECS[kind];
  const width = spec.left + spec.right;
  if (Math.hypot(a.x - b.x, a.y - b.y) < (width > 12 ? width * 0.9 : 6)) {
    flash('✋ קטע רחוב צריך להיות ארוך יותר');
    return null;
  }
  let out: { edge: string; node: string } | null = null;
  S().update((d) => {
    const net = streets(d);
    const na = nodeFor(net, from);
    const nb = nodeFor(net, to);
    if (!na || !nb) return;
    // a new street takes the name of the one it continues
    const prev = prevEdge ? net.edges.find((e) => e.id === prevEdge) : undefined;
    const id = addEdge(net, na, nb, kind, prev?.kind === kind ? prev.name : undefined);
    if (!id) return;
    if (prev && edgesAt(net, na).length === 2) smoothJoint(net, na, prev.id, id);
    out = { edge: id, node: nb };
  });
  if (out) audio.play('place');
  return out;
}

export function setStreetKind(edgeId: string, kind: RoadKind): void {
  S().update((d) => {
    const e = d.site.streets?.edges.find((x) => x.id === edgeId);
    if (e) e.kind = kind;
  });
}

export function renameStreet(edgeId: string, name: string, transient = false): void {
  S().update(
    (d) => {
      const e = d.site.streets?.edges.find((x) => x.id === edgeId);
      if (!e) return;
      if (name.trim()) e.name = name.slice(0, 60);
      else delete e.name;
    },
    { transient },
  );
}

export function bendStreet(edgeId: string, h: Vec2): void {
  S().update(
    (d) => {
      if (d.site.streets) bendEdge(d.site.streets, edgeId, h);
    },
    { transient: true },
  );
}

export function moveStreetNode(nodeId: string, p: Vec2): void {
  S().update(
    (d) => {
      if (d.site.streets) moveNode(d.site.streets, nodeId, p);
    },
    { transient: true },
  );
}

export function deleteStreet(edgeId: string): void {
  S().update((d) => {
    if (!d.site.streets) return;
    removeEdge(d.site.streets, edgeId);
    if (!d.site.streets.nodes.length) delete d.site.streets;
  });
  audio.play('delete', { volume: 0.7 });
  if (S().selection?.kind === 'street') S().select(null);
}

export function flipStreet(edgeId: string): void {
  S().update((d) => {
    if (d.site.streets) reverseEdge(d.site.streets, edgeId);
  });
}

/** Click with the roundabout tool: on a junction toggles it, on a street makes one there, elsewhere a new one. */
export function roundaboutAt(p: Vec2, tol: number): void {
  const t = streetTarget(p, Math.max(tol, 6));
  S().update((d) => {
    const net = streets(d);
    const id = nodeFor(net, t);
    if (id) toggleRoundabout(net, id);
  });
  audio.play('place');
}

/** Height of a street node above the ground (bridges; 0 = at grade). */
export function setNodeHeight(nodeId: string, z: number): void {
  S().update((d) => {
    const n = d.site.streets?.nodes.find((x) => x.id === nodeId);
    if (!n) return;
    if (z > 0.05) n.z = Math.min(12, +z.toFixed(1));
    else delete n.z;
  });
}

/** Grow the neighbourhood into the city (streets, districts) – one undo step. */
export function buildCity(): void {
  let done = false;
  S().update((d) => {
    done = installCity(d);
    // (also for a city grown before there were airfields)
    done = installAirfields(d) || done;
    // (and for a city grown before there was open country round it)
    done = installWilds(d) || done;
  });
  flash(done ? '🏙️ העיר גדלה! כבישים, כיכרות, מחלף, שכונות, שדות תעופה, הרים, אגם ויערות ⛰️' : 'העיר כבר כאן');
}
