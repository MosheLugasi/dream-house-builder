import { FURNITURE, getFurniture, resolveColors } from '../catalog';
import { buildForWarmup } from '../catalog/items/_vehicleModels';
import { isRoadCar } from '../catalog/items/roadCarIds';
import { placedSize } from '../catalog/placed';
import { finishes } from '../materials/finishes';
import { holdDownloadsFor } from '../assets/loader';
import { preloadPhysics } from '../physics';
import type { Object3D } from 'three';
import type { FurnitureDef, ItemSize } from '../catalog/types';
import type { FurnitureItem, Project } from '../model/types';

/** a unit of work */
type Job = () => void;

/**
 * Items that are built fresh for every placement (`noBake`: pets, people, vehicles, rides – they animate
 * their own parts) cannot share a template; one object per placement is built ahead instead and handed
 * to the 3D view when it places the item.
 */
const fresh = new Map<string, Object3D[]>();

export function freshKey(def: FurnitureDef, colors: Record<string, string>, size: ItemSize): string {
  return `${def.id}|${JSON.stringify(colors)}|${def.parametric ? `${size.w},${size.d},${size.h}` : ''}`;
}

/** An object built ahead for this item (or undefined: build it now). */
export function takePrebuilt(key: string): Object3D | undefined {
  const list = fresh.get(key);
  const obj = list?.pop();
  if (list && !list.length) fresh.delete(key);
  return obj;
}

/**
 * Builds what the 3D view will need while the player is still in the 2D editor, in idle slots: the baked
 * templates of the project's catalog items (the 3D view then only clones them) and the finishes'
 * materials. Opening the 3D view the first time used to build all of it at once – a freeze of several
 * seconds on an ordinary laptop. Each slot does a little; anything not done yet when the view opens is
 * simply built then, as before.
 */
export class Prebuilder {
  private queue: Job[] = [];
  /** the vehicles' first builds (listVehicles) */
  private vehicles: Job[] = [];
  /** … and those of the detailed road cars, only in the editor's idle time: walk mode does not wait for them */
  private detailed: Job[] = [];
  /** detailed road cars built once (their bodies are laid out: building one again takes no time) */
  readonly laidOut = new Set<string>();
  private vehiclesListed = false;
  private seen = new Set<string>();
  private handle = 0;
  private project: Project | null = null;
  /** jobs done (diagnostics / tests) */
  done = 0;
  /**
   * Wait while this says so (walk mode: everything shown is built by then, and a job of up to a few hundred
   * ms in an idle slot would be a hitch while driving or flying, when no key repeats to hold it back).
   */
  paused: () => boolean = () => false;

  /** Queue the work for a project (only what was not prepared before). */
  plan(project: Project): void {
    if (project === this.project) return;
    this.project = project;
    const finish = (id: string | undefined) => {
      if (!id || this.seen.has(`f:${id}`)) return;
      this.seen.add(`f:${id}`);
      this.queue.push(() => void finishes.material(id));
    };
    const item = (f: FurnitureItem) => {
      const def = getFurniture(f.catalogId);
      if (!def) return;
      const size = placedSize(def, f);
      const colors = resolveColors(def, f.colors);
      if (def.noBake) {
        // one per placement (stairs and lifts depend on the storey heights: built in place)
        if (def.stair || def.lift || this.seen.has(`n:${f.id}`)) return;
        this.seen.add(`n:${f.id}`);
        const k = freshKey(def, colors, size);
        this.queue.push(() => {
          try {
            const obj = def.build({ colors, rise: 3, size });
            const list = fresh.get(k) ?? [];
            list.push(obj);
            fresh.set(k, list);
          } catch {
            /* reported when the 3D view builds it */
          }
        });
        return;
      }
      const key = `i:${f.catalogId}|${JSON.stringify(colors)}|${def.parametric ? `${size.w},${size.d},${size.h}` : ''}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      this.queue.push(() => {
        try {
          def.build({ colors, rise: 3, size });
        } catch {
          /* the 3D view reports it when it builds the item */
        }
      });
    };
    finish(project.site.ground);
    for (const a of project.site.areas) finish(a.finish);
    for (const b of project.buildings) {
      finish(b.exterior);
      finish(b.defaultFloor);
      finish(b.defaultWall);
      finish(b.roof.finish);
      for (const lvl of b.levels) {
        for (const s of lvl.roomStyles) {
          finish(s.floor);
          finish(s.wall);
        }
      }
    }
    // the building being edited first, then the neighborhood
    for (const b of project.buildings) for (const lvl of b.levels) lvl.furniture.forEach(item);
    project.site.props.forEach(item);
    this.schedule();
  }

  /**
   * List every vehicle once: walk mode builds them all for their shaders (render3d/vehicleWarmup.ts), and a
   * first build takes some time. Done in the editor's idle time – or, if walk mode comes first, while it
   * prepares (`buildVehicles`) – it is no hitch while walking, driving or flying. The five detailed road cars
   * take 200–700 ms each to lay out their bodies (later builds reuse that), together most of what a slow
   * computer waited for at the door: walk mode opens without them, and one that was never laid out is when
   * it is first needed – in the vehicle picker, or placed in the project.
   */
  listVehicles(): void {
    if (this.vehiclesListed) return;
    this.vehiclesListed = true;
    for (const def of FURNITURE) {
      if (!def.vehicle) continue;
      const detailed = isRoadCar(def.id);
      (detailed ? this.detailed : this.vehicles).push(() => {
        try {
          buildForWarmup(() => def.build({ colors: resolveColors(def) }));
          if (detailed) this.laidOut.add(def.id);
        } catch {
          /* reported when it is summoned */
        }
      });
    }
    this.schedule();
  }

  /**
   * Walk mode is preparing: run the vehicles' first builds not done yet, for about `budgetMs` (at least
   * one). Returns whether some are left (the engine keeps preparing until none are).
   */
  buildVehicles(budgetMs: number): boolean {
    const t0 = performance.now();
    while (this.vehicles.length) {
      this.vehicles.shift()!();
      this.done++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    return this.vehicles.length > 0;
  }

  /**
   * Walk mode or the 3D view opens before the editor's idle time built the project's items: build them
   * now for about `budgetMs` (at least one), a slice per frame behind the "preparing" screen, instead of
   * all of them inside the view's first sync (seconds on end without a frame). Returns the items left.
   */
  buildItems(budgetMs: number): number {
    const t0 = performance.now();
    while (this.queue.length) {
      this.queue.shift()!();
      this.done++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    return this.queue.length;
  }

  /** (what every 3D view needs first) */
  private next(): Job | undefined {
    return this.queue.shift() ?? this.vehicles.shift() ?? this.detailed.shift();
  }

  private get left(): number {
    return this.vehicles.length + this.queue.length + this.detailed.length;
  }

  /** Run jobs for at most `budgetMs` (or until the queue is empty); returns the jobs left. */
  runFor(budgetMs: number): number {
    const t0 = performance.now();
    while (this.left && performance.now() - t0 < budgetMs) {
      this.next()!();
      this.done++;
    }
    return this.left;
  }

  private schedule(): void {
    if (this.handle || !this.left || typeof requestIdleCallback !== 'function') return;
    this.handle = requestIdleCallback((deadline) => {
      this.handle = 0;
      // the player is drawing / dragging: a job (up to ~100 ms) now would make it stutter – wait
      const paused = this.paused();
      if (paused || performance.now() - lastInput < 700) {
        this.handle = window.setTimeout(() => {
          this.handle = 0;
          this.schedule();
        }, paused ? 2000 : 400);
        return;
      }
      // at least one job per slot; another only while a good part of the slot is left (a 3D view that opened
      // since this slot was asked for may have built everything already)
      for (let first = true; this.left && (first || deadline.timeRemaining() > 8); first = false) {
        this.next()!();
        this.done++;
      }
      this.schedule();
    });
  }
}

export const prebuilder = new Prebuilder();

let lastInput = -1e9;
const onInput = (): void => {
  lastInput = performance.now();
};

/** Keep preparing the project in the store (a second after it last changed). */
export function startPrebuilding(store: { getState(): { project: Project; mode?: string }; subscribe(fn: (s: { project: Project }, p: { project: Project }) => void): () => void }): void {
  if (typeof requestIdleCallback !== 'function') return;
  prebuilder.paused = () => store.getState().mode === 'walk';
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown']) window.addEventListener(type, onInput, { passive: true, capture: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => prebuilder.plan(store.getState().project), 1000);
  };
  store.subscribe((s, p) => {
    if (s.project !== p.project) later();
  });
  later();
  // fetch and parse the 3D engine's code (its own chunk) before the player asks for the 3D view, then the
  // walk-mode physics; asset downloads wait meanwhile (on a slow line the code the player needs comes first)
  requestIdleCallback(() => {
    const engine = import('./Engine');
    holdDownloadsFor(engine);
    engine
      .then(() => requestIdleCallback(() => holdDownloadsFor(preloadPhysics()), { timeout: 4000 }))
      .catch(() => undefined);
  });
  // (after the engine's code is asked for: the first idle slot goes to that)
  prebuilder.listVehicles();
}
