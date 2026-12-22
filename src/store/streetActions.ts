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
  portalOut,
  removeEdge,
  reverseEdge,
  smoothJoint,
  splitEdge,
  squareToGrid,
  toggleRoundabout,
} from '../model/roads/edit';
import { roadClearance, type RoadClearance, type RoadScope } from '../model/roads/clearance';
import { roadQuery } from '../model/roads/query';
import { ROAD_SPECS, type RoadKind, type StreetNetwork } from '../model/roads/types';
import { ROAD_CELL, type Project, type Vec2 } from '../model/types';
import { getFurniture } from '../catalog';
import { collisionFootprint } from './actions';
import { useStore } from './store';

/** Editing the street network of the site (model/roads/edit.ts) from the site editor. */

const S = () => useStore.getState();
const flash = (text: string) => useProgress.getState().setFlash(text);
const streets = (d: Project): StreetNetwork => (d.site.streets ??= { nodes: [], edges: [] });

/** What stands on the roads of the scope (default: all of them). */
export function roadObstacles(scope?: RoadScope): RoadClearance {
  const { site, buildings } = S().project;
  const all: RoadScope = { edges: new Set((site.streets?.edges ?? []).map((e) => e.id)), cells: new Set(site.roads.map(([i, j]) => `${i},${j}`)) };
  return roadClearance(site, buildings, roadQuery(site), scope ?? all, collisionFootprint);
}

/**
 * What stands where a road was just built makes way: plants go, loose things are put down beside the road,
 * and the player is told; buildings and big things stay, with a warning. Part of the undo step of the edit
 * before it (`ownStep`: a step of its own).
 */
export function makeWay(scope?: RoadScope, ownStep = false): RoadClearance {
  const c = roadObstacles(scope);
  if (c.plants.length || c.aside.length) {
    const gone = new Set(c.plants);
    const moved = new Map(c.aside.map((a) => [a.id, a]));
    S().update(
      (d) => {
        if (gone.size) d.site.props = d.site.props.filter((f) => !gone.has(f.id));
        for (const f of d.site.props) {
          const to = moved.get(f.id);
          if (to) {
            f.x = to.x;
            f.y = to.y;
          }
        }
      },
      { transient: !ownStep },
    );
  }
  const text = clearanceText(c);
  if (text) flash(text);
  // (raising a bridge takes two steps: the warning after the first one goes with the second)
  else if (useProgress.getState().flash.startsWith(LOW_BRIDGE)) flash('');
  return c;
}

const LOW_BRIDGE = '🌉';
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** What happened to the things on a road, in words ('' = nothing stood there). */
export function clearanceText(c: RoadClearance): string {
  const out: string[] = [];
  if (c.plants.length) out.push(`🌳 ${count(c.plants.length, 'צמח אחד פינה', 'צמחים פינו')} מקום לכביש`);
  if (c.aside.length) out.push(`📦 ${count(c.aside.length, 'דבר אחד הוזז', 'דברים הוזזו')} לצד הכביש`);
  if (c.stuck.length) out.push(`⚠️ נשאר על הכביש: ${stuckNames(c)}`);
  if (c.buildings.length) out.push(`🏠 הכביש עובר דרך ${count(c.buildings.length, 'בניין – כדאי להזיז אותו', 'בניינים – כדאי להזיז אותם')}`);
  if (c.low) out.push(`${LOW_BRIDGE} הגשר נמוך מדי למעבר מתחתיו – הגביהו אותו ל-6 מ׳ לפחות, או לגובה 0`);
  return out.join(' · ');
}

function stuckNames(c: RoadClearance): string {
  const props = S().project.site.props;
  const names = [...new Set(c.stuck.map((id) => getFurniture(props.find((f) => f.id === id)?.catalogId ?? '')?.name ?? ''))].filter(Boolean);
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} ועוד` : names.join(', ');
}

/** After the shape of a street changed (bent, moved, another kind): the edges round it make room. */
export function streetChanged(ids: { edge?: string; node?: string }): void {
  const net = S().project.site.streets;
  if (!net) return;
  const edges = new Set<string>();
  for (const e of net.edges) if (e.id === ids.edge || e.a === ids.node || e.b === ids.node) edges.add(e.id);
  if (edges.size) makeWay({ edges });
}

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
 * A street that would fold back over the grid street it was started on leaves that street on the side it is
 * going to: of the open sides of the same cell, the one that faces it.
 */
function facingSide(t: StreetTarget, other: Vec2): StreetTarget {
  if (!('portal' in t) || !t.portal) return t;
  const { roads } = S().project.site;
  const out = portalOut(roads, t.at);
  if (!out) return t;
  const facing = (at: Vec2, d: Vec2) => (d.x * (other.x - at.x) + d.y * (other.y - at.y)) / (Math.hypot(other.x - at.x, other.y - at.y) || 1);
  const half = ROAD_CELL / 2;
  const mid = { x: t.at.x - out.x * half, y: t.at.y - out.y * half };
  const now = facing(t.at, out);
  if (now > 0) return t;
  let best = now + 0.3;
  let side = t;
  for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
    const at = { x: mid.x + d.x * half, y: mid.y + d.y * half };
    const open = portalOut(roads, at);
    const f = facing(at, d);
    if (open && open.x === d.x && open.y === d.y && f > best) {
      best = f;
      side = { at, portal: true };
    }
  }
  return side;
}

/**
 * Draw a street piece from `from` to `to` (one undo step). `prevEdge`: the piece drawn just before (its end
 * is `from`): the joint is smoothed into a curve. Returns the new edge and its end node.
 */
export function drawStreet(from: StreetTarget, to: StreetTarget, kind: RoadKind, prevEdge?: string): { edge: string; node: string } | null {
  from = facingSide(from, to.at);
  to = facingSide(to, from.at);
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
    squareToGrid(net, id, d.site.roads);
    if (prev && edgesAt(net, na).length === 2) smoothJoint(net, na, prev.id, id);
    out = { edge: id, node: nb };
  });
  const made = out as { edge: string; node: string } | null;
  if (made) {
    audio.play('place');
    makeWay({ edges: new Set(prevEdge ? [made.edge, prevEdge] : [made.edge]) });
  }
  return made;
}

export function setStreetKind(edgeId: string, kind: RoadKind): void {
  S().update((d) => {
    const e = d.site.streets?.edges.find((x) => x.id === edgeId);
    if (e) e.kind = kind;
  });
  streetChanged({ edge: edgeId });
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
  let node: string | null = null;
  S().update((d) => {
    const net = streets(d);
    node = nodeFor(net, t);
    if (node) toggleRoundabout(net, node);
  });
  audio.play('place');
  if (node) streetChanged({ node });
}

/** Height of a street node above the ground (bridges; 0 = at grade). */
export function setNodeHeight(nodeId: string, z: number): void {
  S().update((d) => {
    const n = d.site.streets?.nodes.find((x) => x.id === nodeId);
    if (!n) return;
    if (z > 0.05) n.z = Math.min(12, +z.toFixed(1));
    else delete n.z;
  });
  streetChanged({ node: nodeId });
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
