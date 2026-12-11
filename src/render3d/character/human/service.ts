/**
 * Getting realistic bodies without stopping a frame: a body that is not built yet is built by a worker
 * (`worker.ts`) and added to the cache when it arrives; characters keep what they show until then. Where no
 * worker can run (Node, tests, a failed worker) bodies are built synchronously and the caller budgets them.
 */
import type { CharacterLook } from '../../characterTypes';
import { humanData } from './asset';
import { type HumanArrays, type HumanBuild, acquireCachedHuman, acquireHuman, addHuman, humanKey } from './build';

let worker: Worker | null | undefined;
let allowWorker = true;
const pending = new Set<string>();
/** looks whose build failed (not asked for again) */
const failed = new Set<string>();

/** Tools: build on the main thread (deterministic screenshots). */
export function useHumanWorker(on: boolean): void {
  allowWorker = on;
}

function startWorker(): Worker | null {
  if (worker !== undefined) return worker;
  const data = humanData();
  if (!allowWorker) return null;
  if (!data || typeof Worker === 'undefined' || typeof document === 'undefined') return (worker = null);
  try {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<HumanArrays | { key: string; error: string }>) => {
      const a = e.data;
      pending.delete(a.key);
      if ('error' in a) {
        console.warn('realistic character build failed', a.key, a.error);
        failed.add(a.key);
        return;
      }
      addHuman(a);
    };
    w.onerror = (e) => {
      console.warn('realistic character worker failed: building on the main thread', e.message);
      w.terminate();
      worker = null;
      pending.clear();
    };
    const bytes = data.raw.slice();
    const hair = data.hair?.raw.slice();
    w.postMessage({ type: 'init', bytes, hair }, hair ? [bytes.buffer, hair.buffer] : [bytes.buffer]);
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** Bodies are built in the background (else synchronously, by `takeHuman(..., true)`). */
export function humansInBackground(): boolean {
  return startWorker() !== null;
}

/**
 * The realistic body for a look, held (release it with `releaseHuman`), or null while it is being built in the
 * background. `buildNow`: without a worker, build it here (the caller decided it can afford it).
 */
export function takeHuman(look: CharacterLook, buildNow = false): HumanBuild | null {
  const data = humanData();
  if (!data) return null;
  const hit = acquireCachedHuman(look);
  if (hit) return hit;
  const w = startWorker();
  if (w) {
    const key = humanKey(look);
    if (failed.has(key)) return null;
    if (!pending.has(key)) {
      pending.add(key);
      w.postMessage({ type: 'build', look: { ...look } });
    }
    return null;
  }
  return buildNow ? acquireHuman(data, look) : null;
}

/** Looks waiting for the worker (diagnostics). */
export function humansPending(): number {
  return pending.size;
}
