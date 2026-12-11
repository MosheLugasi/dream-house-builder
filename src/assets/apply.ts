/**
 * Applying downloaded assets without hitches (pure scheduling, no DOM).
 *
 * A model or texture that arrives is not put into the scene at once: uploading a 1024² texture with its
 * mipmaps, or swapping the fallback of a thousand trees for the real model, is tens to hundreds of
 * milliseconds – one long frame each time something arrives. Instead the work is queued here and the
 * 3D view runs a little of it per frame (`pump`, within a time budget, nearest to the camera first).
 * Without a 3D view running (the 2D editor, a thumbnail) the queue drains in idle time.
 */

export interface ApplyJob {
  run: () => void;
  /** where the work shows (world position, for nearest-first); null = no place (do it soon) */
  at: (() => { x: number; y: number; z: number } | null) | null;
  seq: number;
}

export class ApplyQueue {
  private jobs: ApplyJob[] = [];
  private seq = 0;
  /** last time a frame pumped the queue (ms): while frames pump it, idle time does not */
  lastPump = -Infinity;
  /** jobs run so far (diagnostics, tests) */
  done = 0;

  get size(): number {
    return this.jobs.length;
  }

  add(run: () => void, at: ApplyJob['at'] = null): void {
    this.jobs.push({ run, at, seq: this.seq++ });
  }

  /**
   * Run jobs for about `budgetMs` (at least one), nearest to `focus` first (jobs without a place before
   * all others). Returns the jobs run.
   */
  pump(budgetMs: number, focus: { x: number; y: number; z: number } | null, now: () => number): number {
    const t0 = now();
    this.lastPump = t0;
    if (!this.jobs.length) return 0;
    // order once per pump: placeless first, then by distance (the camera moves little within a frame)
    if (this.jobs.length > 1) {
      const d = new Map<ApplyJob, number>();
      for (const j of this.jobs) {
        let p: { x: number; y: number; z: number } | null = null;
        try {
          p = j.at ? j.at() : null;
        } catch {
          p = null;
        }
        d.set(j, !p || !focus ? -1 : (p.x - focus.x) ** 2 + (p.y - focus.y) ** 2 + (p.z - focus.z) ** 2);
      }
      this.jobs.sort((a, b) => d.get(a)! - d.get(b)! || a.seq - b.seq);
    }
    let n = 0;
    while (this.jobs.length && (n === 0 || now() - t0 < budgetMs)) {
      const j = this.jobs.shift()!;
      try {
        j.run();
      } catch (err) {
        console.warn('applying an asset failed', err);
      }
      n++;
      this.done++;
    }
    return n;
  }
}
