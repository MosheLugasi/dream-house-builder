import * as THREE from 'three';
import { getFurniture, resolveColors } from '../../src/catalog';
import { roadQuery, type RoadQuery } from '../../src/model/roads/query';
import { laneAt, type Lane } from '../../src/model/roads/geometry';
import { loadPhysics, type WalkPhysics } from '../../src/physics';
import { Engine } from '../../src/render3d/Engine';
import { ItemLayer } from '../../src/render3d/ItemLayer';
import { PlotEdges } from '../../src/render3d/plotEdges';
import { RoadView } from '../../src/render3d/roads/RoadView';
import { groundKindAt } from '../../src/render3d/drive/ground';
import { roadSet } from '../../src/render3d/buildSite';
import { WalkController, type WalkBox, type WalkWorld } from '../../src/render3d/WalkController';
import { surfaceTop } from '../../src/render3d/walkSurfaces';
import type { RoadKind } from '../../src/model/roads/types';
import { useStore } from '../../src/store/store';
import { drawStreet, setNodeHeight, streetTarget } from '../../src/store/streetActions';

/**
 * Drives real cars over the roads of the project in the store, without a browser: the walk world is
 * made by the engine's own code (`Engine#buildWalkWorld` on a stand-in without a renderer), the car is
 * the walk controller's with the real physics, and a simple driver holds it on a lane with the keys.
 */
export interface RoadWorld {
  world: WalkWorld;
  q: RoadQuery;
  scene: THREE.Group;
  groundKind: NonNullable<WalkController['groundKind']>;
}

/** a canvas that swallows every drawing call (materials are made, never looked at) */
export function fakeCanvas(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (g.document) return;
  const ctx: unknown = new Proxy(function () {} as object, {
    get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * (w > 1 ? w : 1) * (h > 1 ? h : 1)) }) : k === Symbol.toPrimitive ? () => 0 : ctx),
    set: () => true,
    apply: () => ctx,
  });
  g.document = { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) };
  g.Path2D ??= class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    arc() {}
    rect() {}
    ellipse() {}
    quadraticCurveTo() {}
    bezierCurveTo() {}
  };
  g.ImageData ??= class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
}

const views = { roads: new RoadView(), plots: new PlotEdges(), props: null as ItemLayer | null };

export function buildRoadWorld(): RoadWorld {
  fakeCanvas();
  const project = useStore.getState().project;
  const site = project.site;
  const q = roadQuery(site);
  q.setTerrain(site);
  const scene = new THREE.Group();
  views.props ??= new ItemLayer();
  const props = views.props;
  props.sync(site.props, { levelHeight: 2.7, rise: 3, lights: false });
  views.roads.update(site);
  views.plots.update(site, project.buildings);
  scene.add(props.group, views.roads.group);
  const stub = Object.create(Engine.prototype) as Record<string, unknown>;
  Object.assign(stub, {
    rq: q,
    roads: roadSet(site),
    roadView: views.roads,
    plots: views.plots,
    props,
    buildings: new Map(),
    buildingsGroup: new THREE.Group(),
    lifts: { beginWorld() {}, addToWorld: () => [] },
    stars: { build() {} },
    traffic: { setRoads() {}, boxes: [], vehicles: [] },
    summoner: { extend() {} },
  });
  for (const e of props.entries.values()) {
    e.holder.position.y = e.item.elevation + (stub as unknown as { propFloor(f: unknown): number }).propFloor(e.item);
    e.holder.updateWorldMatrix(true, true);
  }
  const world = (stub as unknown as { buildWalkWorld(): WalkWorld }).buildWalkWorld();
  const kindAt = (x: number, z: number) => groundKindAt(site, q.onRoad(x, z) ? 1 : 0, x, z);
  return { world, q, scene, groundKind: kindAt };
}

/** What is in the way of a car that follows a lane: found by sweeping its outline along the lane. */
export interface Fault {
  what: 'wall' | 'box' | 'step';
  lane: Lane;
  s: number;
  x: number;
  y: number;
  z: number;
  /** wall / box in the way, or the height of the ground against the lane's */
  detail: string;
}

const HALF_W = 0.95;
const HALF_L = 2.2;

/** oriented rectangle against oriented rectangle, plan (separating axes) */
function overlap(ax: number, ay: number, ahw: number, ahd: number, ar: number, bx: number, by: number, bhw: number, bhd: number, br: number): boolean {
  const axes = [ar, ar + Math.PI / 2, br, br + Math.PI / 2];
  const dx = bx - ax;
  const dy = by - ay;
  for (const t of axes) {
    const ux = Math.cos(t);
    const uy = Math.sin(t);
    const r = (hw: number, hd: number, rot: number) => Math.abs(hw * (Math.cos(rot) * ux + Math.sin(rot) * uy)) + Math.abs(hd * (-Math.sin(rot) * ux + Math.cos(rot) * uy));
    if (Math.abs(dx * ux + dy * uy) >= r(ahw, ahd, ar) + r(bhw, bhd, br)) return false;
  }
  return true;
}

export function sweepLanes(w: RoadWorld, opts: { step?: number; lanes?: (l: Lane) => boolean } = {}): Fault[] {
  const { world, q } = w;
  const out: Fault[] = [];
  const step = opts.step ?? 0.75;
  const C = 16;
  const grid = new Map<string, Array<{ b?: WalkBox; w?: WalkWorld['walls'][number]; x: number; y: number; hw: number; hd: number; rot: number; y0: number; y1: number }>>();
  const put = (o: { b?: WalkBox; w?: WalkWorld['walls'][number]; x: number; y: number; hw: number; hd: number; rot: number; y0: number; y1: number }) => {
    const r = Math.hypot(o.hw, o.hd) + 3;
    for (let i = Math.floor((o.x - r) / C); i <= Math.floor((o.x + r) / C); i++)
      for (let j = Math.floor((o.y - r) / C); j <= Math.floor((o.y + r) / C); j++) {
        const k = `${i},${j}`;
        const l = grid.get(k);
        if (l) l.push(o);
        else grid.set(k, [o]);
      }
  };
  for (const b of world.boxes) if (!b.foliage) put({ b, x: b.x, y: b.y, hw: b.hw, hd: b.hd, rot: b.rotation, y0: b.y0, y1: b.y1 });
  for (const v of world.walls) {
    const dx = v.b.x - v.a.x;
    const dy = v.b.y - v.a.y;
    put({ w: v, x: (v.a.x + v.b.x) / 2, y: (v.a.y + v.b.y) / 2, hw: Math.hypot(dx, dy) / 2, hd: v.half, rot: Math.atan2(dy, dx), y0: v.y0, y1: v.y1 });
  }
  const at = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  for (const lane of q.geom.lanes) {
    if (opts.lanes && !opts.lanes(lane)) continue;
    let lastBad: unknown = null;
    let lastStep = false;
    for (let s = 0; s <= lane.len; s += step) {
      laneAt(lane, s, at);
      const rot = Math.atan2(-at.hx, at.hy);
      let ground = world.groundAt(at.x, at.y);
      const top = surfaceTop(world.surfaces, at.x, at.y, at.z + 0.4);
      if (top && top.h > ground) ground = top.h;
      const off = Math.abs(ground - at.z - 0.035) > 0.14;
      if (off && !lastStep) out.push({ what: 'step', lane, s, x: at.x, y: at.y, z: at.z, detail: `ground ${ground.toFixed(2)} lane ${at.z.toFixed(2)}` });
      lastStep = off;
      let bad: unknown = null;
      for (const o of grid.get(`${Math.floor(at.x / C)},${Math.floor(at.y / C)}`) ?? []) {
        if (o.y1 < at.z + 0.22 || o.y0 > at.z + 1.4) continue;
        if (!overlap(at.x, at.y, HALF_W, HALF_L, rot, o.x, o.y, o.hw, o.hd, o.rot)) continue;
        bad = o.b ?? o.w;
        if (bad !== lastBad)
          out.push({ what: o.b ? 'box' : 'wall', lane, s, x: at.x, y: at.y, z: at.z, detail: `${o.b?.id ?? ''} ${(o.hw * 2).toFixed(1)}x${(o.hd * 2).toFixed(1)} y ${o.y0.toFixed(2)}..${o.y1.toFixed(2)}` });
        break;
      }
      lastBad = bad;
    }
  }
  return out;
}

export const describeFault = (f: Fault): string => `${f.what} on ${f.lane.kind} ${f.lane.edge ?? f.lane.node ?? ''} s=${f.s.toFixed(1)}/${f.lane.len.toFixed(1)} (${f.x.toFixed(1)}, ${f.y.toFixed(1)}, z ${f.z.toFixed(2)}): ${f.detail}`;

/** One drive along a route of lanes, with what went wrong on the way. */
export interface DriveResult {
  /** meters covered along the route / its length */
  done: number;
  length: number;
  seconds: number;
  /** stopped although the driver kept the accelerator down */
  stuck: { x: number; y: number; z: number; s: number; off: number } | null;
  /** hard losses of speed within one tick (m/s), hits against something solid */
  hits: Array<{ dv: number; x: number; y: number; s: number; off: number; other: string }>;
  /** the car left the road's height: fell through a hole / climbed something */
  offRoad: Array<{ x: number; y: number; s: number; car: number; road: number }>;
  /** slowest speed on the way after setting off, m/s */
  slowest: number;
  nan: boolean;
}

export interface RoadDriver {
  drive(lanes: readonly Lane[], opts?: { from?: number; to?: number; speed?: number; assist?: 'easy' | 'realistic'; limit?: number }): DriveResult;
  /** the project was edited: go on in the world as it is now */
  setWorld(w: RoadWorld): void;
  /** hold the keys for a while (gas / steering −1…1) */
  hold(gas: number, turn: number, seconds: number): void;
  holder: THREE.Group;
  walk: WalkController;
  physics: WalkPhysics;
  dispose(): void;
}

/** A car (any catalog vehicle) in the walk world of `w`, driven with the keys by a simple lane follower. */
export async function roadDriver(w: RoadWorld, catalogId = 'car-compact'): Promise<RoadDriver> {
  const def = getFurniture(catalogId)!;
  const physics = await loadPhysics();
  physics.setWorld(w.world);
  const walk = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
  walk.world = w.world;
  walk.physics = physics;
  walk.groundKind = w.groundKind;
  const body = def.build({ colors: resolveColors(def) });
  const holder = new THREE.Group();
  holder.add(body);
  holder.userData.body = body;
  holder.rotation.order = 'YXZ';
  w.scene.add(holder);
  const id = 'test-car';
  const vehicle = { id, def, holder, transient: true };
  let impact: { other: string } | null = null;
  physics.impacts.add((e) => {
    if (e.id === id) impact = { other: `${e.otherKind} ${e.otherId ?? ''}` };
  });
  const at = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
  /** what the car's body touches right now (for the messages) */
  const touching = (): string => {
    type Col = import('@dimforge/rapier3d-compat').Collider;
    const inner = physics as unknown as { world: import('@dimforge/rapier3d-compat').World; recs: Map<string, { collider: Col }> };
    const me = inner.recs.get(id)?.collider;
    if (!me) return '';
    const list: string[] = [];
    inner.world.contactPairsWith(me, (c) => {
      let n = 0;
      let ny = 0;
      inner.world.contactPair(me, c, (m) => {
        n += m.numSolverContacts();
        ny = m.normal().y;
      });
      if (!n) return;
      const t = c.translation();
      const h = (c as unknown as { halfExtents(): { x: number; y: number; z: number } | null }).halfExtents?.();
      list.push(`[shape ${c.shapeType()} at ${t.x.toFixed(1)},${t.y.toFixed(2)},${t.z.toFixed(1)}${h ? ` ±${h.x.toFixed(2)},${h.y.toFixed(2)},${h.z.toFixed(2)}` : ''} group ${(c.collisionGroups() >>> 16).toString(2)} ny ${ny.toFixed(2)}]`);
    });
    return list.join(' ');
  };
  walk.ride(vehicle);
  const keys = (gas: number, turn: number) => {
    walk.setVirtualKey('KeyW', gas > 0);
    walk.setVirtualKey('KeyS', gas < 0);
    walk.setVirtualKey('KeyD', turn > 0);
    walk.setVirtualKey('KeyA', turn < 0);
  };
  return {
    walk,
    physics,
    holder,
    setWorld(next) {
      w.scene.remove(holder);
      w = next;
      w.scene.add(holder);
      walk.world = w.world;
      walk.groundKind = w.groundKind;
      physics.setWorld(w.world);
    },
    hold(gas, turn, seconds) {
      keys(gas, turn);
      for (let t = 0; t < seconds; t += 1 / 60) walk.update(1 / 60);
      keys(0, 0);
    },
    drive(lanes, opts = {}) {
      // the route as one line of points
      const cum: number[] = [0];
      for (const l of lanes) cum.push(cum[cum.length - 1] + l.len);
      const total = cum[cum.length - 1];
      const pointAt = (s: number, out = at) => {
        s = Math.max(0, Math.min(total, s));
        let k = 0;
        while (k < lanes.length - 1 && cum[k + 1] < s) k++;
        return laneAt(lanes[k], s - cum[k], out);
      };
      const from = opts.from ?? 0;
      const to = Math.min(total, opts.to ?? total);
      const cruise = opts.speed ?? 11;
      walk.driveAssist = opts.assist ?? 'easy';
      const p0 = { ...pointAt(from) };
      const yaw = Math.atan2(p0.hx, p0.hy);
      let y0 = w.world.groundAt(p0.x, p0.y);
      const deck = surfaceTop(w.world.surfaces, p0.x, p0.y, p0.z + 0.4);
      if (deck && deck.h > y0) y0 = deck.h;
      holder.position.set(p0.x, y0, p0.y);
      holder.rotation.set(0, yaw, 0);
      keys(0, 0);
      walk.unstick();
      walk.setVehicleSpeed(Math.min(6, cruise));
      const res: DriveResult = { done: 0, length: to - from, seconds: 0, stuck: null, hits: [], offRoad: [], slowest: Infinity, nan: false };
      let s = from;
      let bestS = from;
      let bestT = 0;
      let off = false;
      const dt = 1 / 60;
      const limit = opts.limit ?? 20 + (to - from) / 2;
      const look = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
      const near = { x: 0, y: 0, z: 0, hx: 0, hy: 1 };
      let sink = 0;
      for (let t = 0; t < limit; t += dt) {
        const v = walk.vehicleSpeed;
        const x = holder.position.x;
        const z = holder.position.z;
        // progress: the nearest point of the route a little around the last one
        let bd = Infinity;
        let bs = s;
        for (let k = -4; k <= 14; k++) {
          const q = Math.max(from, Math.min(to, s + k * 0.4));
          pointAt(q, near);
          const d = Math.hypot(near.x - x, near.y - z);
          if (d < bd) {
            bd = d;
            bs = q;
          }
        }
        s = bs;
        if (s > bestS + 0.5) {
          bestS = s;
          bestT = t;
        }
        if (s >= to - 1.2) break;
        // steering: pure pursuit, held on the keys
        const ahead = Math.max(4, Math.min(12, 3 + Math.abs(v) * 0.7));
        pointAt(s + ahead, look);
        const h = holder.rotation.y;
        const lx = look.x - x;
        const lz = look.y - z;
        const side = lx * Math.cos(h) - lz * Math.sin(h);
        const front = lx * Math.sin(h) + lz * Math.cos(h);
        const base = def.vehicle!.wheelbase;
        const want = Math.atan2(-2 * base * side, lx * lx + lz * lz);
        const steer = walk.motorDriver ? walk.motorDriver.steer : (walk as unknown as { steer: number }).steer;
        const turn = front < 0 ? Math.sign(want) || 1 : want > steer + 0.015 ? 1 : want < steer - 0.015 ? -1 : 0;
        // slower into bends
        let bend = 0;
        const h0 = Math.atan2(near.hx, near.hy);
        for (const a of [4, 8, 14, 20]) {
          pointAt(s + a, look);
          let d = Math.atan2(look.hx, look.hy) - h0;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          bend = Math.max(bend, Math.abs(d) / a);
        }
        const target = Math.min(cruise, bend > 0.005 ? Math.sqrt(1.8 / bend) : Infinity);
        keys(v < target ? 1 : v > target * 1.15 ? -1 : 0, turn);
        impact = null;
        walk.update(dt);
        res.seconds = t + dt;
        const v1 = walk.vehicleSpeed;
        if (!Number.isFinite(v1) || !Number.isFinite(holder.position.x) || !Number.isFinite(holder.position.y)) {
          res.nan = true;
          break;
        }
        // (the first moments: the car was set down level, on a slope it settles first)
        if (t > 0.6 && Math.abs(v) - Math.abs(v1) > 1.2) res.hits.push({ dv: Math.abs(v) - Math.abs(v1), x, y: z, s, off: bd, other: `${(impact as { other: string } | null)?.other ?? ''} ${touching()}` });
        if (t > 1.5) res.slowest = Math.min(res.slowest, v1);
        pointAt(s, near);
        const dy = holder.position.y - near.z;
        const bad = Math.abs(dy) > 0.6;
        sink = bad ? sink + 1 : 0;
        if (sink === 8 && !off) {
          off = true;
          res.offRoad.push({ x, y: z, s, car: holder.position.y, road: near.z });
        }
        if (!bad) off = false;
        if (t - bestT > 4) {
          res.stuck = { x, y: z, z: holder.position.y, s, off: bd };
          break;
        }
      }
      keys(0, 0);
      res.done = s - from;
      return res;
    },
    dispose() {
      w.scene.remove(holder);
      physics.dispose();
    },
  };
}

/** Every way through the network: a run-up on each road lane, each link out of it, and a run-out. */
export function routesOf(q: RoadQuery, run = 45): Array<{ lanes: Lane[]; from: number; to: number; name: string }> {
  const lanes = q.geom.lanes;
  const out: Array<{ lanes: Lane[]; from: number; to: number; name: string }> = [];
  for (const l of lanes) {
    if (l.kind !== 'road') continue;
    if (!l.next.length || l.len > run * 1.6) out.push({ lanes: [l], from: 0, to: l.len, name: `${l.edge} whole` });
    for (const n of l.next) {
      // (turning round in a dead end takes a three-point turn: not for this driver)
      const node = lanes[n].node ? q.geom.junctionById.get(lanes[n].node!) : undefined;
      if (node?.kind === 'end' || (node?.kind === 'cell' && node.ends.length === 1)) continue;
      const chain = [l];
      let cur = lanes[n];
      let extra = 0;
      const seen = new Set<number>([l.id]);
      while (cur && !seen.has(cur.id)) {
        chain.push(cur);
        seen.add(cur.id);
        extra += cur.len;
        if (extra > run || !cur.next.length) break;
        const next = lanes[cur.next[0]];
        const nn = next.node ? q.geom.junctionById.get(next.node) : undefined;
        if (nn && nn.ends.length === 1 && nn.kind !== 'taper') break;
        cur = next;
      }
      const from = Math.max(0, l.len - run);
      out.push({ lanes: chain, from, to: Math.min(from + run * 2, chain.reduce((a, c) => a + c.len, 0)), name: `${l.edge} → ${chain.slice(1).map((c) => c.edge ?? c.kind).join(' → ')}` });
    }
  }
  return out;
}

export const failed = (r: DriveResult): boolean => r.nan || !!r.stuck || r.offRoad.length > 0 || r.hits.length > 0 || r.done < r.length - 3;
export const describeDrive = (r: DriveResult): string =>
  [
    r.nan ? 'NaN' : '',
    r.stuck ? `STUCK at (${r.stuck.x.toFixed(1)}, ${r.stuck.y.toFixed(1)}, h ${r.stuck.z.toFixed(2)}) s=${r.stuck.s.toFixed(1)}, ${r.stuck.off.toFixed(1)} m beside the lane` : '',
    ...r.offRoad.slice(0, 2).map((o) => `off road at (${o.x.toFixed(1)}, ${o.y.toFixed(1)}): car ${o.car.toFixed(2)} road ${o.road.toFixed(2)}`),
    ...r.hits.slice(0, 3).map((h) => `hit −${h.dv.toFixed(1)} m/s at (${h.x.toFixed(1)}, ${h.y.toFixed(1)}), ${h.off.toFixed(1)} m beside the lane: ${h.other}`),
    `${r.done.toFixed(0)}/${r.length.toFixed(0)} m in ${r.seconds.toFixed(1)} s`,
  ]
    .filter(Boolean)
    .join('; ');

/** Draw a street through the points the way the editor does (click by click: joins, splits, smooth bends). */
export function drawLine(pts: Array<[number, number]>, kind: RoadKind, tol = 3): string[] {
  const made: string[] = [];
  let prev: { edge: string; node: string } | null = null;
  let from = streetTarget({ x: pts[0][0], y: pts[0][1] }, tol);
  for (const [x, y] of pts.slice(1)) {
    const to = streetTarget({ x, y }, tol);
    const r = drawStreet(from, to, kind, prev?.edge);
    if (!r) {
      from = to;
      continue;
    }
    prev = r;
    made.push(r.edge);
    const n = useStore.getState().project.site.streets!.nodes.find((q) => q.id === r.node)!;
    from = { node: r.node, at: { x: n.x, y: n.y } };
  }
  return made;
}

/** Set the height of every node in reach of a point. */
export function raiseNodes(at: (n: { x: number; y: number }) => boolean, z: number): void {
  for (const n of [...(useStore.getState().project.site.streets?.nodes ?? [])]) if (at(n)) setNodeHeight(n.id, z);
}

/** Everything wrong with the roads of the project: what stands in a lane, and what stops a car that drives along it. */
export async function roadFaults(opts: { car?: string; only?: ReadonlySet<string> | 'streets'; speed?: number } = {}): Promise<string[]> {
  const w = buildRoadWorld();
  const { only } = opts;
  const mine = (id?: string) => !only || (!!id && (only === 'streets' ? !id.startsWith('g:') : only.has(id)));
  const out = sweepLanes(w, { lanes: (l) => mine(l.edge) }).map(describeFault);
  const d = await roadDriver(w, opts.car);
  for (const r of routesOf(w.q)) {
    if (!r.lanes.some((l) => mine(l.edge))) continue;
    // (narrow lanes have tight corners: the driver takes them slowly)
    const narrow = r.lanes.some((l) => l.edge && w.q.geom.edgeById.get(l.edge)?.kind === 'lane');
    const res = d.drive(r.lanes, { from: r.from, to: r.to, speed: opts.speed ?? (narrow ? 6 : 10) });
    if (failed(res)) out.push(`${r.name}: ${describeDrive(res)}`);
  }
  d.dispose();
  return out;
}
