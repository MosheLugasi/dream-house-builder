import * as THREE from 'three';
import type { Quality } from '../../store/quality';
import { indoorView } from './indoorView';
import { Nap, napOf, setNap } from './napping';

/**
 * Distance culling of the things the static batches do not draw: placed vehicles, rides and pets (each
 * mesh its own draw call: a parked car is 10–40 of them) and the walk-mode stars. Seen from far away they
 * are a few pixels, but drawn one by one they were most of the draw calls while driving and flying
 * (≈1 300 of 3 000 in the city). An object is hidden when its bounding radius over its distance is below
 * `theta` (its size on the screen), which grows with a lower view budget (render/budget.ts), a high
 * camera (flying: the whole town is in view) and speed (driving: the eye is on the road).
 *
 * Hiding uses `visible` with a mark of its own: an object something else hid (a mini-game, the physics)
 * is never shown by the culler, and one the culler hid is shown again when it comes near.
 */

/** Screen size (bounding radius / distance) below which an object is not drawn, per preset at full budget. */
export const CULL_THETA: Record<Quality, number> = { low: 0.0075, high: 0.0042, ultra: 0.0028 };

export interface CullView {
  quality: Quality;
  /** the frame budget's view (0.4 … 1) */
  view: number;
  /** camera height above the ground (m) */
  height: number;
  /** speed of the camera (m/s) */
  speed: number;
}

/** The screen-size threshold for a view (pure). */
export function cullTheta(v: CullView): number {
  const base = CULL_THETA[v.quality] ?? CULL_THETA.high;
  const view = Math.max(0.4, Math.min(1, v.view));
  // (from 30 m up the view widens fast: at 150 m the threshold doubles)
  const high = 1 + Math.max(0, v.height - 30) / 120;
  const fast = 1 + Math.min(1, Math.max(0, v.speed) / 40) * 0.5;
  return (base / Math.pow(view, 1.5)) * high * fast;
}

/** Farthest distance an object of radius `r` is drawn at (never nearer than `minDist`). */
export function farLimit(r: number, theta: number, minDist = 0): number {
  return Math.max(minDist, r / Math.max(1e-6, theta));
}

export interface CullEntry {
  obj: THREE.Object3D;
  /** bounding radius (m) */
  r: number;
  /** never hidden nearer than this (m; Infinity: only behind the walls of a room) */
  minDist: number;
  /** where it is, for an object that never moves and whose origin is not its middle (world; else its matrixWorld) */
  center?: THREE.Vector3;
  /** makes the merged one-draw-call stand-in shown between the near and the far distance (render/farProxy.ts) */
  proxy?: () => THREE.BufferGeometry | null;
}

interface Entry extends CullEntry {
  /** the culler hid the object */
  hidden: boolean;
  /** the stand-in is shown instead of the object's own meshes */
  standIn: boolean;
  mesh: THREE.Mesh | null;
  /** the stand-in was made (or could not be): not tried again until the object loses it */
  made: boolean;
  /** hidden or behind its stand-in, the matrices of its own parts are not worked out (render/napping.ts) */
  nap: Nap | null;
}

const MARK = 'farCulled';
const now: () => number = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
const DETAIL = 'farDetail';
/** from this far (m) an object behind the walls of the room the camera is in is not drawn; nearer, its shadow may fall into the picture */
const WALL_DIST = 30;

/** the stand-in replaces the object's own meshes when it is this many times the cull size on screen */
export const PROXY_FACTOR = 5;
/** … and always beyond this distance at full view budget (m) */
export const PROXY_MAX = 240;

/**
 * Distance from which an object with a stand-in shows it instead of its own meshes (pure). The farthest one
 * shrinks fast on the steps for weak computers: the eight rides of the amusement park alone were 200 of the
 * 800 draw calls of a kitchen whose window looks towards it, 130–170 m away.
 */
export function proxyLimit(r: number, theta: number, view: number, minDist = 0): number {
  const v = Math.max(0.4, Math.min(1, view));
  return Math.min(Math.max(60, PROXY_MAX * v * v), Math.max(minDist, r / Math.max(1e-6, theta * PROXY_FACTOR)));
}

/** Keeps a list of objects and hides / shows them (or their stand-ins) by distance, a slice per frame. */
/** the layer new objects wait on until their shaders are ready (render/ShaderWarmup.ts) */
const WAIT_MASK = (1 << 31) >>> 0;
const drawable = (o: THREE.Object3D): boolean => o.layers.mask >>> 0 !== WAIT_MASK;

export class FarCuller {
  private list: Entry[] = [];
  private byObj = new Map<THREE.Object3D, Entry>();
  private at = 0;
  /** objects hidden now / shown as stand-ins now (diagnostics) */
  hidden = 0;
  standIns = 0;
  /** a stand-in mesh was made (the engine prepares its shader before it is drawn) */
  onCreate: ((mesh: THREE.Mesh) => void) | null = null;
  /** the stand-in material */
  material: THREE.Material | null = null;

  /** Replace the list (objects that left it are restored if the culler changed them). */
  set(entries: CullEntry[]): void {
    const next = new Map<THREE.Object3D, Entry>();
    const list: Entry[] = [];
    for (const c of entries) {
      const old = this.byObj.get(c.obj);
      const e: Entry = old ? Object.assign(old, { r: c.r, minDist: c.minDist, center: c.center, proxy: c.proxy ?? old.proxy }) : { ...c, hidden: false, standIn: false, mesh: null, made: false, nap: c.center ? null : new Nap() };
      if (next.has(c.obj)) continue;
      next.set(c.obj, e);
      list.push(e);
      if (e.nap && napOf(c.obj) !== e.nap) setNap(c.obj, e.nap);
    }
    for (const [o, e] of this.byObj) if (!next.has(o)) FarCuller.restore(e);
    this.byObj = next;
    this.list = list;
    this.at = 0;
    this.recount();
  }

  /** Restore everything the culler changed (culling off). */
  clear(): void {
    for (const e of this.list) FarCuller.restore(e);
    this.list = [];
    this.byObj.clear();
    this.hidden = this.standIns = 0;
  }

  private static restore(e: Entry): void {
    if (e.nap && napOf(e.obj) === e.nap) setNap(e.obj, null);
    FarCuller.detail(e, true);
    if (e.obj.userData[MARK]) {
      delete e.obj.userData[MARK];
      e.obj.visible = true;
    }
    e.hidden = false;
  }

  /** Show the object's own meshes (`on`) or its stand-in. */
  private static detail(e: Entry, on: boolean): void {
    if (!e.standIn === on) return;
    e.standIn = !on;
    const mesh = e.mesh;
    if (on) {
      for (const c of e.obj.children) {
        if (c !== mesh && c.userData[DETAIL]) {
          delete c.userData[DETAIL];
          c.visible = true;
        }
      }
    } else FarCuller.hideDetail(e);
    if (mesh) mesh.visible = !on;
    if (e.nap) e.nap.shallow = !on || e.hidden;
  }

  /** Hide the object's own meshes behind its stand-in (also a model that arrived while it shows). */
  private static hideDetail(e: Entry): void {
    for (const c of e.obj.children) {
      if (c !== e.mesh && c.visible) {
        c.visible = false;
        c.userData[DETAIL] = true;
      }
    }
  }

  private recount(): void {
    let n = 0;
    let p = 0;
    for (const e of this.list) {
      if (e.hidden) n++;
      else if (e.standIn) p++;
    }
    this.hidden = n;
    this.standIns = p;
  }

  /** time per call for building stand-ins (ms; at least one is built per call, the cached looks are free) */
  buildMs = 2;

  /**
   * Check a slice of the list (`share` of it, at least `min` objects) against the eye position. Returns
   * true when anything changed. Stand-ins are built within `buildMs` per call (cached per look).
   */
  update(eye: THREE.Vector3, theta: number, share = 0.34, min = 150, view = 1): boolean {
    const list = this.list;
    const n = list.length;
    if (!n) return false;
    const k = Math.min(n, Math.max(min, Math.ceil(n * share)));
    let changed = false;
    const t0 = now();
    let built = 0;
    for (let i = 0; i < k; i++) {
      if (this.at >= n) this.at = 0;
      const e = list[this.at++];
      const o = e.obj;
      const m = o.matrixWorld.elements;
      const x = e.center ? e.center.x : m[12];
      const y = e.center ? e.center.y : m[13];
      const z = e.center ? e.center.z : m[14];
      const d = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
      // (an object's origin is at its foot: twice its radius holds all of it)
      const behind = indoorView.on && d - e.r > WALL_DIST && !indoorView.sees(x, y, z, e.center ? e.r : e.r * 2);
      const far = behind || d > farLimit(e.r, theta, e.minDist) * (e.hidden ? 0.92 : 1);
      if (far) {
        if (!e.hidden && o.visible && !o.userData[MARK]) {
          o.visible = false;
          o.userData[MARK] = true;
          e.hidden = true;
          if (e.nap) e.nap.shallow = true;
          changed = true;
        }
        continue;
      }
      if (e.hidden) {
        e.hidden = false;
        if (e.nap) e.nap.shallow = e.standIn;
        if (o.userData[MARK]) {
          delete o.userData[MARK];
          // (someone else may have shown it meanwhile: then it simply stays)
          o.visible = true;
        }
        changed = true;
      }
      // (the object was rebuilt or lost its stand-in: its own meshes again, and a new stand-in when needed)
      if (e.mesh && e.mesh.parent !== o) {
        FarCuller.detail(e, true);
        e.mesh = null;
        e.made = false;
        changed = true;
      }
      if (!e.mesh && (!e.proxy || e.made)) continue;
      const standIn = d > proxyLimit(e.r, theta, view, e.minDist) * (e.standIn ? 0.92 : 1);
      if (standIn === e.standIn) {
        if (standIn) FarCuller.hideDetail(e);
        continue;
      }
      if (standIn && !e.mesh) {
        if (built > 0 && now() - t0 > this.buildMs) continue;
        built++;
        e.made = true;
        const g = e.proxy!();
        if (!g || !this.material) continue;
        const mesh = new THREE.Mesh(g, this.material);
        mesh.name = 'far-proxy';
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.visible = false;
        mesh.userData.farProxy = true;
        o.add(mesh);
        mesh.updateMatrixWorld();
        e.mesh = mesh;
        this.onCreate?.(mesh);
      }
      // (a new stand-in waits for its shader on the warm-up layer: the object itself stays until then)
      if (standIn && e.mesh && !drawable(e.mesh)) continue;
      FarCuller.detail(e, !standIn);
      changed = true;
    }
    if (changed) this.recount();
    return changed;
  }
}
