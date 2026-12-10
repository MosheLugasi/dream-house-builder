/**
 * Which downloaded assets to use, by the network and the device (pure decisions + the browser probes).
 *
 *  - `lite`: 512 px textures (`*-lo.webp`), light car models, no photographed skies. Slow or metered
 *    connections ("save data", 2G/3G, little measured throughput) and weak devices.
 *  - `standard`: the 1024 px textures and full models (the game as it always was).
 *  - `full`: standard + the photographed skies (HDRI image-based light, 4.5 MB) – fast connections on
 *    capable devices only.
 * The game never waits for any of it (every asset has a procedural fallback); a better tier is picked up
 * in idle time once the first downloads show that the connection allows it.
 */
import type { DeviceTier } from '../render3d/render/deviceTier';

export type AssetTier = 'lite' | 'standard' | 'full';
export const ASSET_TIERS: readonly AssetTier[] = ['lite', 'standard', 'full'];

export interface NetInfo {
  /** navigator.connection.effectiveType: 'slow-2g' | '2g' | '3g' | '4g' */
  effectiveType?: string;
  /** navigator.connection.downlink, Mbit/s (Chrome rounds and caps it at 10) */
  downlinkMbps?: number;
  /** navigator.connection.saveData: the player asked for less data */
  saveData?: boolean;
}

export interface Download {
  /** start and end time, ms */
  start: number;
  end: number;
  /** bytes over the network (0 = from the cache: says nothing about the connection) */
  bytes: number;
}

/** below this many bytes a download is mostly latency, not throughput */
const MIN_SAMPLE_BYTES = 40_000;

/**
 * Throughput of the connection from finished downloads, Mbit/s: all bytes over the time during which
 * at least one download was running (parallel downloads share the line). Null without enough data.
 */
export function estimateThroughput(samples: readonly Download[]): number | null {
  const big = samples.filter((s) => s.bytes >= MIN_SAMPLE_BYTES && s.end > s.start);
  const bytes = big.reduce((a, s) => a + s.bytes, 0);
  if (big.length === 0 || bytes < 150_000) return null;
  const spans = big.map((s) => [s.start, s.end] as [number, number]).sort((a, b) => a[0] - b[0]);
  let busy = 0;
  let [cs, ce] = spans[0];
  for (const [s, e] of spans.slice(1)) {
    if (s > ce) {
      busy += ce - cs;
      cs = s;
      ce = e;
    } else ce = Math.max(ce, e);
  }
  busy += ce - cs;
  if (busy <= 0) return null;
  return (bytes * 8) / (busy * 1000);
}

/**
 * The asset tier for a connection and a device. `measuredMbps` (from `estimateThroughput`) outranks the
 * browser's own estimate; "save data" always wins.
 */
export function pickAssetTier(net: NetInfo, measuredMbps: number | null, device: DeviceTier): AssetTier {
  if (net.saveData) return 'lite';
  const type = net.effectiveType ?? '';
  let tier: AssetTier;
  if (measuredMbps !== null) tier = measuredMbps < 2 ? 'lite' : measuredMbps < 12 ? 'standard' : 'full';
  else if (type === 'slow-2g' || type === '2g' || type === '3g') tier = 'lite';
  else if (net.downlinkMbps !== undefined && net.downlinkMbps > 0) tier = net.downlinkMbps < 1.5 ? 'lite' : net.downlinkMbps >= 8 ? 'full' : 'standard';
  else tier = 'standard';
  // a 2G/3G connection that measured fast (e.g. a cache nearby) still gets no extras
  if (tier === 'full' && (type === 'slow-2g' || type === '2g' || type === '3g')) tier = 'standard';
  // photographed skies only where the GPU can afford pre-filtering them; weak devices get light textures
  if (tier === 'full' && (device === 'low' || device === 'mid')) tier = 'standard';
  if (device === 'low' && tier === 'standard' && measuredMbps !== null && measuredMbps < 6) tier = 'lite';
  return tier;
}

/** Short Hebrew description of a tier for the quality chip's tooltip. */
export const ASSET_TIER_LABEL: Record<AssetTier, string> = {
  lite: 'טקסטורות קלות (חיבור איטי)',
  standard: 'טקסטורות חדות',
  full: 'טקסטורות חדות ושמיים מצולמים',
};

// ---- browser side --------------------------------------------------------------------------------

/** What `navigator.connection` says (empty outside Chromium-based browsers and in Node). */
export function readNetInfo(): NetInfo {
  const c = (typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: { effectiveType?: string; downlink?: number; saveData?: boolean } }).connection : undefined) ?? null;
  if (!c) return {};
  return { effectiveType: c.effectiveType, downlinkMbps: c.downlink, saveData: c.saveData };
}

/** Finished same-origin downloads so far (resource timing), for `estimateThroughput`. */
export function readDownloads(): Download[] {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return [];
  const out: Download[] = [];
  for (const e of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
    // (transferSize is 0 for cached files and for cross-origin files without timing permission)
    if (!(e.transferSize > 0) || !(e.responseEnd > 0)) continue;
    out.push({ start: e.requestStart > 0 ? e.requestStart : e.startTime, end: e.responseEnd, bytes: e.transferSize });
  }
  return out;
}
