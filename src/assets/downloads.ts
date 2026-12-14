/**
 * The asset download queue (pure scheduling, no DOM): every file under `assets/` is fetched through it.
 *
 * On a slow connection (a phone hotspot) everything fetched at once shares the line: the 3D engine's code
 * waited half a minute behind 20 MB of models and textures that the 2D editor had started preloading, and
 * the textures of the street the player stands in arrived last. So:
 *  - at most `limit` asset downloads run at the same time (fewer on slow tiers), the rest wait in order of
 *    priority (lower first: the player's own body, ground and walls, vehicles, plants, skies);
 *  - while code the player is waiting for is loading (the engine, walk-mode physics: `holdFor`), no new
 *    asset download starts;
 *  - a waiting download can be moved forward (`prioritize`, e.g. models seen near the player);
 *  - downloads fetched ahead of need (`PRIORITY.ahead`: the catalog's vehicle and plant models) come after
 *    everything else, and on a slow connection they wait (`parkFrom`) until someone actually needs them;
 *  - when file sizes are known (`sizeOf`), small files may run beyond `limit` while less than `bytesTarget`
 *    is downloading: a download only gives its place to the next one between two frames, and on a slow
 *    device (half-second frames while the city is built) a queue of small textures otherwise trickles in
 *    at two per frame while the line stands idle.
 */

/** lower starts first */
export type Priority = number;

export const PRIORITY = {
  /** the walker's own body and clothes */
  people: 0,
  /** ground, roads, walls, floors (photographic texture sets) */
  textures: 1,
  vehicles: 2,
  plants: 3,
  furniture: 3,
  /** sky panoramas: the procedural sky is fine meanwhile */
  sky: 4,
  hdri: 5,
  other: 3,
  /**
   * a finer model of something already shown in a fine enough look (the studio model of the car the player
   * drives, on the light tier): after everything the player is waiting for, but never parked
   */
  upgrade: 6,
  /** fetched ahead of need (preloads): after everything else, parked on slow connections */
  ahead: 8,
} as const;

/** Default priority of a file under `assets/` by its folder. */
export function defaultPriority(path: string): Priority {
  const folder = path.slice(0, path.indexOf('/')) as keyof typeof PRIORITY;
  return PRIORITY[folder] ?? PRIORITY.other;
}

interface Waiting {
  key: string;
  prio: Priority;
  seq: number;
  start: (bytes: number) => void;
}

export class DownloadQueue {
  /** downloads running at the same time */
  limit: number;
  private waiting: Waiting[] = [];
  private active = 0;
  private holds = 0;
  private seq = 0;
  /** downloads started so far (diagnostics, tests) */
  started = 0;
  /** waiting downloads of this priority or lower do not start (until moved forward) */
  parkFrom: Priority = Infinity;
  /** a file's size in bytes, when known */
  sizeOf: ((key: string) => number | undefined) | null = null;
  /** keep up to about this many bytes of known-size files downloading, beyond `limit` (0: off) */
  bytesTarget = 0;
  /** never more downloads at once than this */
  maxActive = 16;
  /** bytes of the running downloads whose size is known */
  private inflight = 0;

  constructor(limit = 4) {
    this.limit = limit;
  }

  /** downloads running + waiting */
  get pending(): number {
    return this.active + this.waiting.length;
  }

  get running(): number {
    return this.active;
  }

  /** Queue a download; `run` starts it (returns when its body is complete). */
  add<T>(key: string, prio: Priority, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = (bytes: number) => {
        this.active++;
        this.started++;
        this.inflight += bytes;
        let p: Promise<T>;
        try {
          p = run();
        } catch (err) {
          p = Promise.reject(err);
        }
        p.then(resolve, reject).finally(() => {
          this.active--;
          this.inflight -= bytes;
          this.next();
        });
      };
      this.waiting.push({ key, prio, seq: this.seq++, start });
      this.next();
    });
  }

  /** Move waiting downloads whose key matches forward (never backwards). */
  prioritize(match: (key: string) => boolean, prio: Priority): void {
    let moved = false;
    for (const w of this.waiting) {
      if (match(w.key) && prio < w.prio) {
        w.prio = prio;
        moved = true;
      }
    }
    if (moved) this.next();
  }

  /** No new download starts until `p` settles (code the player is waiting for). */
  holdFor(p: Promise<unknown>): void {
    this.holds++;
    const done = () => {
      this.holds--;
      this.next();
    };
    p.then(done, done);
  }

  get held(): boolean {
    return this.holds > 0;
  }

  /** Start what may start now. */
  next(): void {
    while (this.holds === 0 && this.waiting.length && this.active < this.maxActive) {
      let best = 0;
      for (let i = 1; i < this.waiting.length; i++) {
        const a = this.waiting[i];
        const b = this.waiting[best];
        if (a.prio < b.prio || (a.prio === b.prio && a.seq < b.seq)) best = i;
      }
      const w = this.waiting[best];
      if (w.prio >= this.parkFrom) return;
      const size = this.sizeOf?.(w.key);
      // (in order: a big file is not overtaken by small ones behind it)
      if (this.active >= this.limit && (size === undefined || this.inflight + size > this.bytesTarget)) return;
      this.waiting.splice(best, 1);
      w.start(size ?? 0);
    }
  }
}

/** Concurrent asset downloads per tier: few on a slow line (each gets a usable share), more on a fast one. */
export const DOWNLOAD_LIMIT = { lite: 2, standard: 4, full: 6 } as const;
