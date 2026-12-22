import * as THREE from 'three';

/**
 * Things that stand still are left alone. Before every render three walks the whole scene twice or more:
 * once to work out every object's matrix again, moved or not, then once per pass to find what to draw.
 * With the ~40 000 parts of the city's items – of which nearly none ever move, and which are drawn
 * through batches anyway – that was the largest cost of a frame on the main thread, most of it waiting for
 * memory.
 *
 * A `NapGroup` holds many such things. A child may carry a `Nap`:
 *  - its matrices are worked out only at its turn (`every` n-th frame), or when its root was moved. What its
 *    parts do on their own (a door swinging, a fan turning) is noticed at the next turn, and the owner of
 *    the nap then has it looked at every frame for a while (`StaticBatches.sync`). Things close to the eye
 *    have a turn every frame.
 *  - `shallow`: only the root and its visible children (a vehicle shown as its far stand-in, or hidden).
 *  - `quiet`: nothing in it is drawn by itself, so the renderer's walks pass it by (between `beginRender`
 *    and `endRender`).
 * Calling `updateMatrixWorld` / `updateWorldMatrix` on the thing itself always works in full.
 */
export class Nap {
  every = 1;
  /** the turns of many things are spread over the frames */
  phase = 0;
  shallow = false;
  quiet = false;
  /** its root was moved from outside (carried, dragged) since the owner last looked */
  stirred = false;
  /** where it is listed (kept by the group) */
  group: NapGroup | null = null;
  index = 0;
  /** the owner's own list of turns (by phase) */
  turns: Uint8Array | null = null;
  /** where the root was */
  private readonly at = new Float64Array(10);

  /** Did the root move, turn or change its size since the last call? */
  moved(o: THREE.Object3D): boolean {
    const a = this.at;
    const p = o.position;
    const q = o.quaternion;
    const s = o.scale;
    if (a[0] === p.x && a[1] === p.y && a[2] === p.z && a[3] === q.x && a[4] === q.y && a[5] === q.z && a[6] === q.w && a[7] === s.x && a[8] === s.y && a[9] === s.z) return false;
    a[0] = p.x;
    a[1] = p.y;
    a[2] = p.z;
    a[3] = q.x;
    a[4] = q.y;
    a[5] = q.z;
    a[6] = q.w;
    a[7] = s.x;
    a[8] = s.y;
    a[9] = s.z;
    return true;
  }

  /** Have a turn every `every` frames (1: at once, and in every frame). */
  rest(every: number): void {
    if (every === this.every) return;
    this.every = every;
    if (this.group) this.group.turns[this.index] = every;
    if (this.turns) this.turns[this.phase] = every;
  }

  hush(quiet: boolean): void {
    if (quiet === this.quiet) return;
    this.quiet = quiet;
    if (this.group) this.group.drawn = null;
  }
}

export const napClock = {
  /** the frame the turns are counted by (moved on by `StaticBatches.sync`, once per render) */
  frame: 0,
  /** everything has a turn at the next walk (the project or the view changed) */
  wake: true,
  /** those whose root moved, for the owner */
  stirred: [] as Nap[],
  /** children walked since the start (diagnostics) */
  walked: 0,
};

/** a root is looked at every frame for being moved up to this many frames between turns, else at its turn */
const WATCHED = 4;

type Napping = THREE.Object3D & { nap?: Nap | null };
const NO_TURNS = new Uint8Array(0);
const NO_PHASES = new Uint32Array(0);

export class NapGroup extends THREE.Group {
  /** per child: a turn every n-th frame, at this phase (flat arrays: the children themselves are not touched) */
  turns = NO_TURNS;
  private phases = NO_PHASES;
  private naps: Array<Nap | null> = [];
  private listed = false;
  private readonly base = new Float64Array(16);
  /** the children the renderer looks at (null: to be made again) */
  drawn: THREE.Object3D[] | null = null;
  /** all children, while the renderer is given only those */
  private all: THREE.Object3D[] | null = null;

  override add(...o: THREE.Object3D[]): this {
    this.relist();
    return super.add(...o);
  }

  override remove(...o: THREE.Object3D[]): this {
    this.relist();
    return super.remove(...o);
  }

  override clear(): this {
    this.relist();
    return super.clear();
  }

  /** The children, their naps or the phases of those changed. */
  relist(): void {
    this.endRender();
    this.listed = false;
    this.drawn = null;
  }

  private list(): void {
    const n = this.children.length;
    if (this.turns.length < n) {
      this.turns = new Uint8Array(Math.ceil(n * 1.3));
      this.phases = new Uint32Array(this.turns.length);
    }
    this.naps.length = n;
    for (let i = 0; i < n; i++) {
      const nap = (this.children[i] as Napping).nap ?? null;
      this.naps[i] = nap;
      this.turns[i] = nap ? nap.every : 1;
      this.phases[i] = nap ? nap.phase : 0;
      if (nap) {
        nap.group = this;
        nap.index = i;
      }
    }
    this.listed = true;
  }

  override updateMatrixWorld(force?: boolean): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.matrixWorldNeedsUpdate || force) {
      if (this.matrixWorldAutoUpdate) {
        if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
        else this.matrixWorld.copy(this.matrix);
      }
      this.matrixWorldNeedsUpdate = false;
    }
    // (the group itself moved: everything again)
    let every = napClock.wake;
    if (!this.listed) this.list();
    const w = this.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (this.base[i] !== w[i]) {
        this.base[i] = w[i];
        every = true;
      }
    }
    const { children, turns, phases, naps } = this;
    const frame = napClock.frame;
    for (let i = 0, l = children.length; i < l; i++) {
      const n = turns[i];
      const due = every || n <= 1 || (frame + phases[i]) % n === 0;
      if (!due && n > WATCHED) continue;
      const nap = naps[i];
      const c = children[i];
      if (nap) {
        const moved = nap.moved(c);
        if (!moved && !due) continue;
        if (moved && !nap.stirred) {
          nap.stirred = true;
          napClock.stirred.push(nap);
        }
        napClock.walked++;
        if (nap.shallow) {
          shallow(c, this.matrixWorld);
          continue;
        }
      }
      // (a group with an automatic matrix always hands its place on, as in three itself)
      c.updateMatrixWorld(true);
    }
  }

  /** Give the renderer only the children with something to draw of their own. */
  beginRender(): void {
    if (this.all) this.endRender();
    if (!this.listed) this.list();
    if (!this.drawn) {
      this.drawn = [];
      const { children, naps } = this;
      for (let i = 0, l = children.length; i < l; i++) if (!naps[i]?.quiet) this.drawn.push(children[i]);
    }
    this.all = this.children;
    this.children = this.drawn;
  }

  endRender(): void {
    if (!this.all) return;
    this.children = this.all;
    this.all = null;
  }
}

/** The root's own matrix and its visible children's only. */
function shallow(o: THREE.Object3D, parent: THREE.Matrix4): void {
  if (o.matrixAutoUpdate) o.updateMatrix();
  o.matrixWorld.multiplyMatrices(parent, o.matrix);
  o.matrixWorldNeedsUpdate = false;
  if (!o.visible) return;
  const ch = o.children;
  for (let i = 0, l = ch.length; i < l; i++) if (ch[i].visible) ch[i].updateMatrixWorld(true);
}

/** The nap of an object (null: it has none, and is walked every frame). */
export function setNap(o: THREE.Object3D, nap: Nap | null): void {
  const old = (o as Napping).nap;
  if (old) old.group = null;
  (o as Napping).nap = nap;
  if (o.parent instanceof NapGroup) o.parent.relist();
}
export const napOf = (o: THREE.Object3D): Nap | null => (o as Napping).nap ?? null;
