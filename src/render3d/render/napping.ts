import * as THREE from 'three';

/**
 * Things that stand still are left alone. Before every render three walks the whole scene and works out
 * every object's matrix again, moved or not: with the ~40 000 parts of the city's items that was the
 * largest single cost of a frame on the main thread – for things of which nearly all never move.
 *
 * A group made with `napGroup` asks each child that carries a `Nap` first: did its root move (or what it
 * stands on)? Is it its turn (`every` n-th frame)? If neither, the walk passes it by with all its parts.
 * What the parts do on their own (a door swinging, a fan turning) is noticed at the next turn, and the
 * owner of the nap then looks at every frame for a while (`StaticBatches.sync`). Things close to the eye
 * have a turn every frame.
 *
 * Calling `updateMatrixWorld` / `updateWorldMatrix` on the thing itself always works in full.
 */
export class Nap {
  /** a turn every n-th frame … */
  every = 1;
  /** … at this offset (the turns of many things are spread over the frames) */
  phase = 0;
  /** its matrices were worked out since the owner last looked */
  fresh = true;
  /** a turn at the next walk, whatever the frame */
  awake = false;
  /** its root was moved from outside (carried, dragged) */
  stirred = false;
  /** where the root and its parent were */
  private readonly at = new Float64Array(18);

  /** Did the root (its place, turn and size) or its parent move since the last call? */
  moved(o: THREE.Object3D): boolean {
    const a = this.at;
    const p = o.position;
    const q = o.quaternion;
    const s = o.scale;
    const w = o.parent ? o.parent.matrixWorld.elements : null;
    if (
      a[0] === p.x && a[1] === p.y && a[2] === p.z && a[3] === q.x && a[4] === q.y && a[5] === q.z && a[6] === q.w && a[7] === s.x && a[8] === s.y && a[9] === s.z &&
      (!w || (a[10] === w[12] && a[11] === w[13] && a[12] === w[14] && a[13] === w[0] && a[14] === w[2] && a[15] === w[5] && a[16] === w[8] && a[17] === w[10]))
    )
      return false;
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
    if (w) {
      a[10] = w[12];
      a[11] = w[13];
      a[12] = w[14];
      a[13] = w[0];
      a[14] = w[2];
      a[15] = w[5];
      a[16] = w[8];
      a[17] = w[10];
    }
    return true;
  }

  /** Is it its turn in this frame? */
  due(): boolean {
    return this.awake || this.every <= 1 || (napClock.frame + this.phase) % this.every === 0;
  }
}

/** The frame the turns are counted by (moved on by `StaticBatches.sync`, once per render). */
export const napClock = { frame: 0, walked: 0, passed: 0 };

type Napping = THREE.Object3D & { nap?: Nap | null };

/** The nap of an object (null: it has none, and is walked every frame). */
export function setNap(o: THREE.Object3D, nap: Nap | null): void {
  (o as Napping).nap = nap;
}
export const napOf = (o: THREE.Object3D): Nap | null => (o as Napping).nap ?? null;

/** Make `group` pass by its napping children when the matrices are worked out. */
export function napGroup<T extends THREE.Object3D>(group: T): T {
  group.updateMatrixWorld = function (this: T, force?: boolean): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.matrixWorldNeedsUpdate || force) {
      if (this.matrixWorldAutoUpdate) {
        if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
        else this.matrixWorld.copy(this.matrix);
      }
      this.matrixWorldNeedsUpdate = false;
    }
    const children = this.children;
    for (let i = 0, l = children.length; i < l; i++) {
      const c = children[i] as Napping;
      const nap = c.nap;
      if (nap) {
        const moved = nap.moved(c);
        if (!moved && !nap.due()) {
          napClock.passed++;
          continue;
        }
        if (moved) nap.stirred = true;
        nap.fresh = true;
        napClock.walked++;
      }
      // (a group with an automatic matrix always hands its place on, as in three itself)
      c.updateMatrixWorld(true);
    }
  };
  return group;
}
