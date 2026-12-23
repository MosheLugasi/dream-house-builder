/**
 * Files on a line that comes and goes (a phone's hotspot in a car): a request that got lost, or that has gone
 * silent, is asked for again – soon at first, then once a minute, and at once when the browser says that the
 * line is back. Nobody waits in front of a blank screen for these: until a file is there its stand-in shows
 * (loader.ts), and it changes places with the real thing whenever that arrives.
 */

/** The request got lost on the way (no answer, or an overloaded server): worth asking again. A missing file is not. */
export class LostRequest extends Error {}

const passing = (status: number): boolean => status === 408 || status === 429 || status >= 500;

/** All that arrives of `res`; `alive` hears of every piece. */
async function bytesOf(res: Response, alive: () => void): Promise<ArrayBuffer> {
  if (!res.body) return res.arrayBuffer();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    alive();
    parts.push(value);
    size += value.length;
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all.buffer;
}

/** The whole of `url`; lost when nothing of it arrives for `quiet` ms. */
export async function fetchWhole(url: string, quiet: number): Promise<{ res: Response; buf: ArrayBuffer }> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), quiet);
  };
  const lost = (err: unknown): never => {
    throw new LostRequest(`${url}: ${String(err)}`);
  };
  alive();
  try {
    const res = await fetch(url, { signal: stop.signal }).catch(lost);
    if (passing(res.status)) lost(res.status);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return { res, buf: await bytesOf(res, alive).catch(lost) };
  } finally {
    clearTimeout(timer);
  }
}

/** ms before the second, third … try; the last one is repeated */
const PAUSES = [1000, 3000, 10_000, 30_000, 60_000];

/** Resolves when it is time for the next try after `failed` lost ones. `patient`: without a connection there is no hurry, it waits for one. */
export function pauseAfter(failed: number, patient: boolean): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const w = typeof window === 'undefined' ? null : window;
    const go = () => {
      clearTimeout(timer);
      w?.removeEventListener('online', go);
      resolve();
    };
    w?.addEventListener('online', go);
    if (patient && typeof navigator !== 'undefined' && navigator.onLine === false) return;
    timer = setTimeout(go, PAUSES[Math.min(failed, PAUSES.length) - 1]);
  });
}

/** Ask until it is there (or `tries` were lost, or it turns out to be missing: rejects). */
export async function untilThere<T>(ask: (lost: number) => Promise<T>, tries = Infinity, pause = pauseAfter): Promise<T> {
  for (let lost = 0; ; ) {
    try {
      return await ask(lost);
    } catch (err) {
      if (!(err instanceof LostRequest) || ++lost >= tries) throw err;
      await pause(lost, tries === Infinity);
    }
  }
}
