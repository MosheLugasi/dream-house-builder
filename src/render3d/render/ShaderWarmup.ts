import * as THREE from 'three';
import { bodyShadows } from '../character/bodyShadows';

/** a WebGLProgram as three keeps it (`renderer.info.programs`) */
interface Program {
  id: number;
  /** the GL program; undefined once three has released it (its material was disposed meanwhile) */
  program?: WebGLProgram;
  isReady(): boolean;
  getUniforms(): unknown;
}

/**
 * Objects queued together: if they wait (hidden) for their shaders, each is shown again as soon as the
 * group has been compiled and its own program and textures are ready – not when all the warm-up work is
 * done (assets keep arriving for a minute on a slow connection, and new things would wait all that time).
 */
interface Group {
  objects: THREE.Object3D[];
  /** compile passes still to do (0 once every object has been through every light state) */
  jobs: number;
  wait: boolean;
  /**
   * objects compiled in every light state, still hidden: each is shown as soon as its programs are ready
   * (a group of hundreds – everything that came into view after a teleport – appears chunk by chunk, not
   * once the last chunk is done)
   */
  compiled: THREE.Object3D[];
}

/**
 * The compile pass over a group of objects: a chunk at a time, each chunk in every light state (as it is,
 * then each of `variants`) before the next.
 */
interface Job {
  group: Group;
  next: number;
}

/** One low-priority compile pass (`prepare`): objects that are not in the scene. */
interface IdleJob {
  objects: THREE.Object3D[];
  next: number;
  variant: (() => () => void) | null;
}

/** objects that appear this close to the camera (m) are prepared first */
const NEAR = 30;

/** a layer no camera looks at: objects whose shaders are still compiling wait on it */
const WAIT_LAYER = 31;
const WAIT_MASK = (1 << WAIT_LAYER) >>> 0;

const renderable = (o: THREE.Object3D): boolean =>
  !!(o as THREE.Mesh).material && ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite);

/**
 * Compiles shaders before anything is drawn with them, so that the frame does not stop for them.
 *
 * three.js compiles a material's program the first time an object with it is drawn, and the frame then
 * waits for the GPU driver: tens of milliseconds per program on an ordinary laptop (ANGLE / D3D), more
 * than a hundred programs when walk mode starts – a freeze of several seconds. Here programs are created
 * ahead of time (`renderer.compile`, a few objects per frame within a time budget) and the frame only uses
 * them once the driver reports them ready (`KHR_parallel_shader_compile`, which compiles on background
 * threads; without it one program is finished per frame). Meanwhile
 *  - after a big change (the 3D view opens, walking starts, the scope changes) the engine keeps showing
 *    the last image (`holding`) for up to a few seconds,
 *  - objects that appear later (furniture of a house one walks up to, a game's props, a model that has
 *    just loaded) wait on a hidden layer and pop in a few frames later instead of stopping the frame.
 *
 * The shadow maps' own shaders (one per way of drawing: batched, instanced or skinned, side, with a texture
 * or not) are prepared the same way: the renderer makes them the first time such a thing casts a shadow,
 * which was a hitch each time the first palm, pine or neighbour came near (`compileDepth`).
 *
 * Only what the frame would draw is compiled: visible objects (the hidden originals of batched meshes
 * would compile programs that are never used), into the render target the scene is drawn into (the
 * canvas and an off-screen target need different programs).
 */
export class ShaderWarmup {
  private jobs: Job[] = [];
  private pending: Program[] = [];
  /** low-priority work (`prepare`): only when nothing waits; never holds the frame or hidden objects */
  private idle: IdleJob[] = [];
  private idlePending: Program[] = [];
  /** textures of queued objects that still have to be uploaded */
  private textures = new Set<THREE.Texture>();
  /** objects waiting on the hidden layer → their own layer mask */
  private waiting = new Map<THREE.Object3D, number>();
  /** objects handled, with the material they were compiled for */
  private seen = new WeakMap<THREE.Object3D, THREE.Material | THREE.Material[]>();
  /** groups not done yet */
  private groups: Group[] = [];
  /** the group that objects found until the next `pump` join (one group per frame, not one per object) */
  private open: Group | null = null;
  /** the same for objects that appear near the camera: they go first (the walker, a summoned car) */
  private openNear: Group | null = null;
  /** the camera's position (objects within `NEAR` m of it are prepared before the rest) */
  focus: THREE.Vector3 | null = null;
  private holdUntil = 0;
  private readonly parallel: boolean;
  private lightStates: (() => () => void)[] = [];
  /** other light states the scene switches to by itself (e.g. the window lights joining it) */
  get variants(): (() => () => void)[] {
    return this.lightStates;
  }
  set variants(v: (() => () => void)[]) {
    const old = this.lightStates;
    // (other light states: their lights are collected again before the next compile)
    if (v.length !== old.length || v.some((f, i) => f !== old[i])) this.lightsOf = null;
    this.lightStates = v;
  }
  /** programs compiled ahead of time / finished (diagnostics) */
  stats = { compiled: 0, scans: 0, held: 0 };
  private proxy = new THREE.Object3D();
  private list: THREE.Object3D[] = [];
  /**
   * The lights under the scene, visible or not (`compile` gathers the lights of the target scene with a
   * `traverseVisible` over all of it – ~60 000 nodes in the city, 5–15 ms for every chunk compiled; here it
   * gets this list, filtered by visibility at that moment, instead). Kept current by a background sweep
   * (`sweepLights`) and by the scans (a light that appears visible is added when they pass it).
   */
  private lights: THREE.Object3D[] = [];
  private lightSet = new Set<THREE.Object3D>();
  private lightsOf: THREE.Object3D | null = null;
  /** the light sweep's nodes still to visit and what it found so far; when the last sweep ended */
  private lightSweep: THREE.Object3D[] = [];
  private lightFound: THREE.Object3D[] = [];
  private lightsAt = -Infinity;
  /** the scene whose `traverseVisible` yields the known lights during `compile` */
  private lightScene: THREE.Object3D | null = null;
  private readonly visibleLights = (cb: (o: THREE.Object3D) => void): void => {
    const scene = this.lightScene;
    for (const l of this.lights) {
      // (as traverseVisible: the light and every ancestor up to the scene visible; a light taken out of
      // the scene meanwhile is skipped)
      let o: THREE.Object3D | null = l;
      while (o && o.visible && o !== scene) o = o.parent;
      if (o && o === scene && o.visible) cb(l);
    }
  };

  /** ways of drawing whose shadow shaders were prepared (per light state) → the materials that keep them */
  private readonly depthMade = new Map<string, THREE.Material>();
  /** the programs made for them */
  private readonly depthIds: number[] = [];
  private readonly depthScene = new THREE.Scene();
  /** stands for the scene in its other light states */
  private readonly stage = new THREE.Scene();
  private depthTarget: THREE.WebGLRenderTarget | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    // (enabling the extension is what lets `isReady()` ask without blocking)
    this.parallel = !!renderer.extensions.get('KHR_parallel_shader_compile');
    // compile() walks `scene.traverse` for materials and `traverseVisible` for lights: a stand-in that
    // yields just the chosen objects (the lights come from the real scene, passed as the target)
    this.proxy.traverse = (cb: (o: THREE.Object3D) => void) => {
      for (const o of this.list) cb(o);
    };
    this.proxy.traverseVisible = () => {};
    this.depthScene.traverseVisible = this.visibleLights;
  }

  /** How many objects wait hidden for their shaders. */
  get hidden(): number {
    return this.waiting.size;
  }

  /** Something is still being prepared. */
  get busy(): boolean {
    return this.jobs.length > 0 || this.pending.length > 0 || this.textures.size > 0;
  }

  /** The frame should keep the previous image (a big change is being prepared). */
  get holding(): boolean {
    if (!this.busy) this.holdUntil = 0;
    return this.holdUntil > 0 && performance.now() < this.holdUntil;
  }

  /**
   * Prepare the scene as it will be drawn now. `all`: every visible object (a new view or light state),
   * otherwise only objects not seen before (or with another material). `hold`: keep the last image for
   * up to that many ms instead of drawing with half the scene compiled. Returns the objects queued.
   */
  scan(scene: THREE.Object3D, opts: { all?: boolean; hold?: number } = {}): number {
    this.stats.scans++;
    // (a big change: the lights are collected again, all at once, before the next compile)
    if (opts.hold) this.lightsOf = null;
    const objects: THREE.Object3D[] = [];
    scene.traverseVisible((o) => {
      if (!renderable(o)) {
        if ((o as THREE.Light).isLight) this.noteLight(o, scene);
        return;
      }
      const mask = this.waiting.get(o);
      if (mask !== undefined) {
        if (!opts.hold) return;
        // a big change: what waited is prepared with everything else, behind the last image
        o.layers.mask = mask;
        this.waiting.delete(o);
      }
      // (a copy made of an object while it waited would wait forever)
      if (o.layers.mask >>> 0 === WAIT_MASK) o.layers.set(0);
      const mat = (o as THREE.Mesh).material;
      if (!opts.all && this.seen.get(o) === mat) return;
      this.seen.set(o, mat);
      objects.push(o);
    });
    if (!objects.length) return 0;
    if (opts.hold) {
      this.addGroup(objects, false);
      this.holdUntil = Math.max(this.holdUntil, performance.now() + opts.hold);
      this.stats.held++;
    } else this.queue(objects);
    return objects.length;
  }

  /** the background sweep's nodes still to visit (see `scanSlice`) */
  private sweep: THREE.Object3D[] = [];

  /**
   * The background check for new objects, spread over the frames: visits up to `max` nodes of the scene
   * per call and carries on where it stopped (a sweep over the whole city takes about twenty frames).
   * Replaces a full `scan` every half second, which was a 10–20 ms spike on its own with ~60 000 nodes.
   * Also stops after about `maxMs` (a slow device sweeps the city in more frames instead of spending
   * several milliseconds of each one on it).
   */
  scanSlice(scene: THREE.Object3D, max = 4000, maxMs = 0.8): number {
    if (!this.sweep.length) this.sweep.push(scene);
    const objects: THREE.Object3D[] = [];
    let n = 0;
    const t0 = performance.now();
    while (this.sweep.length && n < max) {
      if ((n & 127) === 127 && performance.now() - t0 > maxMs) break;
      const o = this.sweep.pop()!;
      n++;
      if (!o.visible) continue;
      if ((o as THREE.Light).isLight) this.noteLight(o, scene);
      else if (renderable(o) && !this.waiting.has(o)) {
        if (o.layers.mask >>> 0 === WAIT_MASK) o.layers.set(0);
        const mat = (o as THREE.Mesh).material;
        if (this.seen.get(o) !== mat) {
          this.seen.set(o, mat);
          objects.push(o);
        }
      }
      const ch = o.children;
      for (let i = ch.length - 1; i >= 0; i--) this.sweep.push(ch[i]);
    }
    if (objects.length) this.queue(objects);
    return objects.length;
  }

  /** Prepare an object that has just been made (it waits hidden until its shaders are ready). */
  hold(o: THREE.Object3D): void {
    if (!renderable(o) || this.waiting.has(o)) return;
    this.seen.set(o, (o as THREE.Mesh).material);
    this.queue([o]);
  }

  /** Until their shaders are ready, new objects are not drawn (nor cast shadows). */
  private queue(objects: THREE.Object3D[]): void {
    for (const o of objects) {
      this.waiting.set(o, o.layers.mask);
      o.layers.set(WAIT_LAYER);
    }
    let near: THREE.Object3D[] = [];
    let far = objects;
    const f = this.focus;
    if (f) {
      far = [];
      for (const o of objects) {
        const e = o.matrixWorld.elements;
        ((e[12] - f.x) ** 2 + (e[13] - f.y) ** 2 + (e[14] - f.z) ** 2 < NEAR * NEAR ? near : far).push(o);
      }
    }
    // (joining a group whose passes have not started yet: they see the longer list)
    if (near.length) {
      if (this.openNear) this.openNear.objects.push(...near);
      else this.openNear = this.addGroup(near, true, true);
    }
    if (!far.length) return;
    if (this.open) this.open.objects.push(...far);
    else this.open = this.addGroup(far, true);
  }

  /** `first`: ahead of everything queued so far (the pass in progress resumes afterwards) */
  private addGroup(objects: THREE.Object3D[], wait: boolean, first = false): Group {
    for (const o of objects) onePass(o);
    const g: Group = { objects, jobs: 1, wait, compiled: [] };
    this.groups.push(g);
    const job: Job = { group: g, next: 0 };
    if (first) this.jobs.unshift(job);
    else this.jobs.push(job);
    return g;
  }

  /**
   * Compile the shaders of objects that are not in the scene yet (e.g. one mesh per vehicle material,
   * before any vehicle is summoned). Low priority: done only while the scene's own work is finished and
   * nothing waits, a little per frame; it never counts as `busy`, so objects that appear meanwhile (a
   * summoned vehicle) are shown as soon as their own shaders are ready, not after this whole list.
   */
  prepare(objects: THREE.Object3D[]): void {
    const list = objects.filter(renderable);
    for (const o of list) onePass(o);
    if (!list.length) return;
    this.idle.push({ objects: list, next: 0, variant: null });
    for (const v of this.variants) this.idle.push({ objects: list, next: 0, variant: v });
  }

  /**
   * Do some of the work (call once per frame, before rendering): create programs for queued objects
   * for about `budgetMs`, and hand out the ones the driver has finished.
   * @param target the render target the scene is drawn into (null: the canvas)
   */
  pump(scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, budgetMs = 6): void {
    this.open = null;
    this.openNear = null;
    if (!this.busy && !this.waiting.size && !this.idle.length && !this.idlePending.length) return;
    const holding = this.holding;
    const r = this.renderer;
    const t0 = performance.now();
    if (this.jobs.length || this.idle.length) this.sweepLights(scene, LIGHT_SWEEP_NODES);
    // 1. create programs (CPU side: building the source, handing it to the driver), a chunk at a time
    while (this.jobs.length && performance.now() - t0 < budgetMs) {
      const job = this.jobs[0];
      const g = job.group;
      if (!g.wait && !holding) {
        // the last image is no longer kept: those objects have been drawn (and their shaders made) since
        this.jobs.shift();
        g.jobs--;
        continue;
      }
      this.list = g.objects.slice(job.next, job.next + 24);
      job.next += this.list.length;
      if (job.next >= g.objects.length) {
        this.jobs.shift();
        g.jobs--;
      }
      // (the chunk in every light state the scene switches to: then it may be shown)
      this.compileList(null, scene, camera, target, this.pending);
      for (const v of this.variants) this.compileList(v, scene, camera, target, this.pending);
      this.collectTextures(this.list);
      if (g.wait) for (const o of this.list) g.compiled.push(o);
      this.list = [];
    }
    // 1b. low-priority work, only when the scene's own work is done (a smaller chunk and budget)
    const idleBudget = Math.min(budgetMs, 2);
    if (!this.busy && !this.waiting.size) {
      while (this.idle.length && performance.now() - t0 < idleBudget) {
        const job = this.idle[0];
        this.list = job.objects.slice(job.next, job.next + 8);
        job.next += this.list.length;
        if (job.next >= job.objects.length) this.idle.shift();
        this.compileList(job.variant, scene, camera, target, this.idlePending);
        this.list = [];
      }
    }
    // 2. finish the programs the driver is done with (first use: link check and uniform locations)
    let finished = this.finish(this.pending, t0, budgetMs, 0);
    if (!this.pending.length) finished = this.finish(this.idlePending, t0, idleBudget, finished);
    // 3. upload their textures (the first frame that draws a new texture uploads it – and builds its
    // mipmaps – in the middle of the frame: a whole neighborhood's worth at once when the 3D view opens)
    let uploaded = 0;
    for (const t of this.textures) {
      if (uploaded > 0 && performance.now() - t0 >= budgetMs) break;
      this.textures.delete(t);
      if (!needsUpload(r, t)) continue;
      try {
        r.initTexture(t);
      } catch {
        /* drawn (and reported) by the frame instead */
      }
      uploaded++;
    }
    // 4. show what is ready (everything, once nothing is left to do)
    if (!this.busy) this.release();
    else if (this.groups.length) {
      const compiling = new Set<number>();
      // (a program `prepare` started is shared by a new object with the same material)
      for (const p of this.pending) compiling.add(p.id);
      for (const p of this.idlePending) compiling.add(p.id);
      this.groups = this.groups.filter((g) => {
        if (!g.wait) return g.jobs > 0;
        // one by one as their programs finish and their textures are uploaded (a group can hold
        // hundreds of objects; without parallel compiling a program is finished per frame)
        g.compiled = g.compiled.filter((o) => {
          if (!this.waiting.has(o)) return false;
          if (!this.compiled(o, compiling) || !this.uploaded(o)) return true;
          this.show([o]);
          return false;
        });
        return g.jobs > 0 || g.compiled.length > 0;
      });
    }
  }

  /** create the programs of `this.list` (in the job's light state); new programs go to `out` */
  private compileList(variant: (() => () => void) | null, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, out: Program[]): void {
    const r = this.renderer;
    const before = maxId(r);
    const undo = variant ? variant() : null;
    const prev = r.getRenderTarget();
    r.setRenderTarget(target);
    // (the scene's lights from the list, not from a walk over the whole scene: see `lights`)
    if (this.lightsOf !== scene) this.sweepLights(scene, Infinity);
    this.lightScene = scene;
    // Another light state is compiled for a stand-in of the scene: in the scene's own name the renderer took
    // the lights for changed, twice, and checked the shader of every material on screen again in that frame.
    const as = variant ? this.stage : scene;
    if (variant) {
      as.fog = scene.fog;
      as.environment = scene.environment;
      as.environmentRotation = scene.environmentRotation;
    }
    const own = Object.prototype.hasOwnProperty.call(scene, 'traverseVisible');
    const walk = scene.traverseVisible;
    as.traverseVisible = this.visibleLights;
    try {
      r.compile(this.proxy, camera, as);
      if (variant) this.recheck(this.list);
      this.compileDepth(camera);
    } catch (err) {
      console.warn('shader warm-up failed', err);
    } finally {
      if (!variant) {
        if (own) scene.traverseVisible = walk;
        else delete (scene as Partial<THREE.Object3D>).traverseVisible;
      }
      this.lightScene = null;
    }
    r.setRenderTarget(prev);
    undo?.();
    for (const p of programs(r)) if (p.id > before) out.push(p);
  }

  /** The next draw of these materials picks its shader anew (they hold the one of another light state). */
  private recheck(list: readonly THREE.Object3D[]): void {
    for (const o of list) {
      const mats = (o as THREE.Mesh).material;
      for (const m of Array.isArray(mats) ? mats : [mats]) {
        const props = this.renderer.properties?.get(m) as { lightsStateVersion?: number } | undefined;
        if (props?.lightsStateVersion !== undefined) props.lightsStateVersion = -1;
      }
    }
  }

  /** … and those with which `this.list` casts shadows, in the same light state */
  private compileDepth(camera: THREE.Camera): void {
    const r = this.renderer;
    if (!r.shadowMap?.enabled) return;
    let state = '';
    let points = false;
    this.visibleLights((o) => {
      const l = o as THREE.PointLight;
      state += `${l.type[0]}${l.castShadow ? 1 : 0}`;
      points ||= !!l.isPointLight && l.castShadow;
    });
    const stand: THREE.Object3D[] = [];
    for (const o of this.list) {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.castShadow || m.customDepthMaterial) continue;
      const mats = bodyShadows.materials(m);
      for (const mat of Array.isArray(mats) ? mats : [mats]) {
        for (const point of points ? [false, true] : [false]) {
          const key = `${state}|${point ? 1 : 0}${depthLook(m, mat)}`;
          if (this.depthMade.has(key)) continue;
          const d = depthMaterial(mat as THREE.MeshStandardMaterial, point);
          this.depthMade.set(key, d);
          // (the object itself, seen with that material – batches leave their colours out: `CulledBatch.uncoloured`)
          stand.push(Object.create(m, { material: { value: d }, _colorsTexture: { value: null } }) as THREE.Object3D);
        }
      }
    }
    if (!stand.length) return;
    const list = this.list;
    const before = maxId(r);
    this.list = stand;
    // (a shadow map is always off screen, and never in the haze)
    this.depthTarget ??= new THREE.WebGLRenderTarget(1, 1);
    r.setRenderTarget(this.depthTarget);
    r.compile(this.proxy, camera, this.depthScene);
    this.list = list;
    for (const p of programs(r)) if (p.id > before) this.depthIds.push(p.id);
    // (what is left of them is their program: not somebody's textures)
    for (const o of stand) {
      const d = (o as THREE.Mesh).material as THREE.MeshDepthMaterial;
      d.map = d.alphaMap = null;
    }
  }

  /** a light a scan passed (visible): known at once, not only after the next sweep */
  private noteLight(o: THREE.Object3D, scene: THREE.Object3D): void {
    if (this.lightsOf !== scene || this.lightSet.has(o)) return;
    this.lightSet.add(o);
    this.lights.push(o);
  }

  /**
   * Collect the scene's lights (visible or not): all at once the first time (and after a big change), then
   * again every `LIGHT_SWEEP_MS`, up to `max` nodes per call. A light that was known and is still in the
   * scene stays known (it may have been added where the sweep had already passed).
   */
  private sweepLights(scene: THREE.Object3D, max: number): void {
    if (this.lightsOf !== scene) {
      this.lightsOf = scene;
      this.lightSweep = [scene];
      this.lightFound = [];
      this.lights = [];
      this.lightSet.clear();
      max = Infinity;
    } else if (!this.lightSweep.length) {
      if (performance.now() - this.lightsAt < LIGHT_SWEEP_MS) return;
      this.lightSweep.push(scene);
      this.lightFound = [];
    }
    let n = 0;
    while (this.lightSweep.length && n++ < max) {
      const o = this.lightSweep.pop()!;
      if ((o as THREE.Light).isLight) this.lightFound.push(o);
      const ch = o.children;
      for (let i = ch.length - 1; i >= 0; i--) this.lightSweep.push(ch[i]);
    }
    if (this.lightSweep.length) return;
    const next = new Set(this.lightFound);
    for (const l of this.lights) if (!next.has(l) && attached(l, scene)) next.add(l);
    this.lightSet = next;
    this.lights = [...next];
    this.lightFound = [];
    this.lightsAt = performance.now();
  }

  /** finish the programs of `list` the driver is done with; returns the running count of finished ones */
  private finish(list: Program[], t0: number, budgetMs: number, finished: number): number {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.program) {
        // released before it was ever used: asking WebGL about it would only log errors
        list.splice(i--, 1);
        continue;
      }
      const ready = this.parallel ? safeReady(p) : finished === 0 || performance.now() - t0 < budgetMs;
      if (!ready) continue;
      try {
        p.getUniforms();
      } catch {
        /* a disposed program */
      }
      finished++;
      this.stats.compiled++;
      list.splice(i--, 1);
    }
    return finished;
  }

  private collectTextures(objects: THREE.Object3D[]): void {
    for (const o of objects) {
      const mats = (o as THREE.Mesh).material;
      for (const m of Array.isArray(mats) ? mats : [mats]) {
        for (const key of TEXTURE_SLOTS) {
          const t = (m as unknown as Record<string, THREE.Texture | null | undefined>)[key];
          if (t?.isTexture && needsUpload(this.renderer, t)) this.textures.add(t);
        }
      }
    }
  }

  /** The programs its material was prepared with (in every light state) are ready. */
  private compiled(o: THREE.Object3D, compiling: Set<number>): boolean {
    if (!compiling.size) return true;
    if (o.castShadow && this.depthIds.some((id) => compiling.has(id))) return false;
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : [mats]) {
      const props = this.renderer.properties.get(m) as { currentProgram?: Program; programs?: Map<string, Program> };
      if (props.programs) {
        for (const p of props.programs.values()) if (compiling.has(p.id)) return false;
      } else if (props.currentProgram && compiling.has(props.currentProgram.id)) return false;
    }
    return true;
  }

  /** None of the object's textures is still queued for upload. */
  private uploaded(o: THREE.Object3D): boolean {
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : [mats]) {
      for (const key of TEXTURE_SLOTS) {
        const t = (m as unknown as Record<string, THREE.Texture | null | undefined>)[key];
        if (t && this.textures.has(t)) return false;
      }
    }
    return true;
  }

  private show(objects: THREE.Object3D[]): void {
    for (const o of objects) {
      const mask = this.waiting.get(o);
      if (mask === undefined) continue;
      o.layers.mask = mask;
      this.waiting.delete(o);
    }
  }

  private release(): void {
    for (const [o, mask] of this.waiting) o.layers.mask = mask;
    this.waiting.clear();
    this.groups = [];
    this.open = null;
    this.openNear = null;
  }

  /** Drop all work (e.g. the renderer is going away); waiting objects are shown again. */
  clear(): void {
    this.jobs = [];
    this.pending = [];
    this.sweep = [];
    this.idle = [];
    this.idlePending = [];
    this.textures.clear();
    this.holdUntil = 0;
    this.lightsOf = null;
    this.lightSweep = [];
    this.lightFound = [];
    this.lights = [];
    this.lightSet.clear();
    this.release();
  }
}

/**
 * Two-sided glass is drawn in two passes by three (the far faces, then the near ones), each with a check of
 * all the parameters of its shader: twice the draw calls, a fifth of all in town. Where nothing is written to
 * the depth buffer both faces are blended in one pass just as well; which of two panes of one tint comes
 * first does not show.
 */
export function onePass(o: THREE.Object3D): void {
  const mats = (o as THREE.Mesh).material;
  for (const m of Array.isArray(mats) ? mats : [mats]) {
    if (!m?.transparent || m.side !== THREE.DoubleSide || m.depthWrite || m.forceSinglePass) continue;
    m.forceSinglePass = true;
    m.needsUpdate = true;
  }
}

const SHADOW_SIDE: Record<number, THREE.Side> = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/** All that the shader of a mesh's shadow depends on (three: WebGLShadowMap `getDepthMaterial`, WebGLPrograms). */
export function depthLook(o: THREE.Mesh, material: THREE.Material): string {
  const m = material as THREE.MeshStandardMaterial;
  const b = o as unknown as { isBatchedMesh?: boolean; isInstancedMesh?: boolean; instanceColor?: unknown; morphTexture?: unknown; isSkinnedMesh?: boolean };
  const how = b.isBatchedMesh ? 'B' : b.isInstancedMesh ? `I${b.instanceColor ? 'c' : ''}${b.morphTexture ? 'm' : ''}` : b.isSkinnedMesh ? 'S' : 'M';
  const g = o.geometry;
  const morph = g.morphAttributes;
  return [how, m.shadowSide ?? SHADOW_SIDE[m.side], m.map ? m.map.channel : '-', m.alphaMap ? m.alphaMap.channel : '-', m.alphaTest > 0 || m.alphaToCoverage ? 1 : 0, g.attributes.normal ? 1 : 0, morph?.position ? `${morph.position.length}${morph.normal ? 'n' : ''}${morph.color ? 'c' : ''}` : ''].join();
}

/** A material whose shader is the one the shadow maps use for `m`. */
function depthMaterial(m: THREE.MeshStandardMaterial, point: boolean): THREE.Material {
  const d = point ? new THREE.MeshDistanceMaterial() : new THREE.MeshDepthMaterial();
  d.side = m.shadowSide ?? SHADOW_SIDE[m.side];
  d.map = m.map;
  d.alphaMap = m.alphaMap;
  d.alphaTest = m.alphaToCoverage ? 0.5 : m.alphaTest;
  return d;
}

/** the scene's lights are collected again this often (ms) while there is something to compile … */
const LIGHT_SWEEP_MS = 1000;
/** … a few thousand nodes per frame */
const LIGHT_SWEEP_NODES = 2500;

/** `o` is (still) somewhere under `scene` */
function attached(o: THREE.Object3D, scene: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = o;
  while (p && p !== scene) p = p.parent;
  return p === scene;
}

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'lightMap', 'specularMap'];

/** a texture whose current version has not reached the GPU yet (and can: its image is there) */
export function needsUpload(r: THREE.WebGLRenderer, t: THREE.Texture): boolean {
  if (t.version === 0 || (t as THREE.CubeTexture).isCubeTexture || (t as THREE.Data3DTexture).isData3DTexture) return false;
  const img = t.image as { width?: number; complete?: boolean } | null;
  if (!img || (img.complete === false && !(t as THREE.DataTexture).isDataTexture)) return false;
  return (r.properties.get(t) as { __version?: number }).__version !== t.version;
}

function programs(r: THREE.WebGLRenderer): Program[] {
  return (r.info.programs ?? []) as unknown as Program[];
}

function maxId(r: THREE.WebGLRenderer): number {
  let m = -1;
  for (const p of programs(r)) if (p.id > m) m = p.id;
  return m;
}

function safeReady(p: Program): boolean {
  try {
    return p.isReady() !== false;
  } catch {
    return true;
  }
}
