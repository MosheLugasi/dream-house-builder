/**
 * "Download for offline use": every asset of a tier (models, textures, skies) into the service worker's
 * asset cache at once, with progress. Afterwards `dhb.offline` remembers the tier, so that the loader uses
 * those files even on a slow connection (they are local now: see loader.ts / tiers.ts).
 */
import { assetUrl } from '../assets/loader';
import { tierFiles, type AssetTier } from '../assets/tiers';
import { OFFLINE_LIST, bytesOf, type OfflineManifest } from './precache';

/** the worker's asset cache (sw-template.js) */
const ASSET_CACHE = 'dhb-assets';
const OFFLINE_KEY = 'dhb.offline';
const PARALLEL = 3;

/** The build's list of files (null in the dev server, or when it cannot be fetched). */
export async function offlineList(): Promise<OfflineManifest | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const res = await fetch(new URL(OFFLINE_LIST, document.baseURI).href);
    return res.ok ? ((await res.json()) as OfflineManifest) : null;
  } catch {
    return null;
  }
}

export interface OfflineStatus {
  tier: AssetTier;
  files: string[];
  bytes: number;
  /** not cached yet, or cached in an older version */
  missing: string[];
  missingBytes: number;
  /** of those, not cached at all */
  absent: number;
}

export async function offlineStatus(m: OfflineManifest, tier: AssetTier): Promise<OfflineStatus> {
  const files = tierFiles(Object.keys(m.assets), tier);
  const cache = await caches.open(ASSET_CACHE);
  const missing: string[] = [];
  let absent = 0;
  for (const p of files) {
    const hit = await cache.match(assetUrl(p));
    if (!hit) absent++;
    if (!hit || hit.headers.get('x-dhb-hash') !== m.assets[p][1]) missing.push(p);
  }
  return { tier, files, bytes: bytesOf(m, files), missing, missingBytes: bytesOf(m, missing), absent };
}

/** The tier stored for offline use (if any). */
export function storedOfflineTier(): AssetTier | null {
  try {
    const o = JSON.parse(localStorage.getItem(OFFLINE_KEY) ?? 'null') as { tier?: AssetTier } | null;
    return o?.tier ?? null;
  } catch {
    return null;
  }
}

/**
 * Download what is missing of a tier. `progress(done, total)` in bytes. Rejects when a download fails
 * (what arrived stays cached: trying again continues).
 */
export async function downloadForOffline(m: OfflineManifest, tier: AssetTier, progress: (done: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  // (asks the browser not to clear the cache under storage pressure; may be refused silently)
  void navigator.storage?.persist?.().catch(() => false);
  const st = await offlineStatus(m, tier);
  let done = st.bytes - st.missingBytes;
  progress(done, st.bytes);
  const cache = await caches.open(ASSET_CACHE);
  const queue = [...st.missing];
  const worker = async (): Promise<void> => {
    while (queue.length) {
      signal?.throwIfAborted();
      const p = queue.shift()!;
      const url = assetUrl(p);
      // (marked: the worker lets it through without caching a second copy)
      const res = await fetch(url, { headers: { 'x-dhb-offline': '1' }, cache: 'no-cache', signal });
      if (!res.ok) throw new Error(`${p}: ${res.status}`);
      const headers = new Headers(res.headers);
      headers.set('x-dhb-hash', m.assets[p][1]);
      await cache.put(url, new Response(await res.blob(), { status: 200, headers }));
      done += m.assets[p][0];
      progress(done, st.bytes);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  localStorage.setItem(OFFLINE_KEY, JSON.stringify({ tier, version: m.version, at: Date.now() }));
}

/**
 * At startup: forget a stored offline set whose files are gone (the browser may clear caches when space
 * runs out). Returns the share of its files still cached (1 = complete).
 */
export async function checkOfflineSet(m: OfflineManifest): Promise<number> {
  const tier = storedOfflineTier();
  if (!tier) return 0;
  const st = await offlineStatus(m, tier);
  // (files of an older version still play: only files that are gone count)
  const have = st.files.length ? 1 - st.absent / st.files.length : 1;
  if (have < 0.5) localStorage.removeItem(OFFLINE_KEY);
  return have;
}
