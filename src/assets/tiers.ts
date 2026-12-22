/**
 * Which downloaded assets to use, by the network and the device (pure decisions + the browser probes).
 *
 *  - `lite`: 512 px textures (`*-lo.webp`), light car / plant models, no photographed skies. Slow or metered
 *    connections ("save data", 2G/3G, a phone hotspot: less than ~8 Mbit/s measured), weak devices, and phones:
 *    their small picture shows no difference, and the sharp set takes over a gigabyte of their memory.
 *  - `standard`: the 1024 px textures and full models (the game as it always was).
 *  - `full`: standard + the photographed skies (HDRI image-based light, 4.5 MB) – fast connections on
 *    capable devices only.
 * The game never waits for any of it (every asset has a procedural fallback). The throughput is measured
 * from the page's own downloads (the code chunks first, then every asset); the tier follows it during the
 * session: down to `lite` as soon as downloads turn out slow, up only with a clear margin. A set downloaded
 * for offline play (`dhb.offline`, see src/pwa/) is local: that tier is used whatever the connection.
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

/** measured Mbit/s at or above which the sharp textures are worth it (about 20 MB: 20 s at 8 Mbit/s) */
export const STANDARD_MBPS = 8;
/** … and the photographed skies on top (4.5 MB more) */
export const FULL_MBPS = 12;

export interface TierOptions {
  /** the tier in use now: going up from it needs a clear margin (no flapping between two tiers) */
  current?: AssetTier;
  /** the tier whose whole set is stored on this device (downloaded for offline play) */
  offline?: AssetTier | null;
  /** a phone (`isPhone`) */
  phone?: boolean;
}

const rank = (t: AssetTier): number => ASSET_TIERS.indexOf(t);

/**
 * The asset tier for a connection and a device. `measuredMbps` (from `estimateThroughput`) outranks the
 * browser's own estimate; "save data" always wins (unless the set is on the device already).
 */
export function pickAssetTier(net: NetInfo, measuredMbps: number | null, device: DeviceTier, opts: TierOptions = {}): AssetTier {
  const type = net.effectiveType ?? '';
  let tier: AssetTier;
  if (net.saveData) tier = 'lite';
  else if (measuredMbps !== null) {
    // going up needs half as much again (a connection measured just above the bar may well drop below it)
    const up = (t: AssetTier) => (opts.current !== undefined && rank(opts.current) < rank(t) ? 1.5 : 1);
    tier = measuredMbps >= FULL_MBPS * up('full') ? 'full' : measuredMbps >= STANDARD_MBPS * up('standard') ? 'standard' : 'lite';
  } else if (type === 'slow-2g' || type === '2g' || type === '3g') tier = 'lite';
  // (Chrome rounds `downlink` and caps it at 10: a phone hotspot often reads 1.5 … 6)
  else if (net.downlinkMbps !== undefined && net.downlinkMbps > 0) tier = net.downlinkMbps < 6 ? 'lite' : net.downlinkMbps >= 10 ? 'full' : 'standard';
  else tier = 'standard';
  // a 2G/3G connection that measured fast (e.g. a cache nearby) still gets no extras
  if (tier === 'full' && (type === 'slow-2g' || type === '2g' || type === '3g')) tier = 'standard';
  // photographed skies only where the GPU can afford pre-filtering them; weak devices get light textures
  if (tier === 'full' && (device === 'low' || device === 'mid')) tier = 'standard';
  if (device === 'low' && tier === 'standard' && measuredMbps !== null && measuredMbps < 16) tier = 'lite';
  if (opts.phone) tier = 'lite';
  // a set stored on the device costs no download at all
  const off = opts.offline;
  if (off && rank(off) > rank(tier)) tier = off === 'full' && (device === 'low' || device === 'mid') ? 'standard' : off;
  return tier;
}

/** measured Mbit/s from which downloads ahead of need (the catalog's models) are fetched in idle time */
export const AHEAD_MBPS = 16;

/**
 * Should downloads fetched ahead of need wait until something needs them? On anything but a clearly fast
 * line, yes: on a phone hotspot (often 8–15 Mbit/s, variable, maybe metered) idle-time preloads of every
 * vehicle and plant model compete with what the player needs now and spend the data plan on models that
 * may never be shown. `mbps`: measured (null: not known yet – then only the `full` tier preloads).
 */
export function parkAhead(tier: AssetTier, mbps: number | null): boolean {
  if (tier === 'lite') return true;
  if (mbps !== null) return mbps < AHEAD_MBPS;
  return tier !== 'full';
}

/**
 * The file actually fetched for `path` at a tier: the light tier takes the half-resolution textures
 * (`*-lo.webp`, every set has them), the light car / plant / furniture models and the people's light
 * textures.
 */
export function tieredPath(path: string, t: AssetTier): string {
  if (t !== 'lite') return path;
  if (/^textures\/.+\/(color|normal|rough)\.webp$/.test(path)) return path.replace(/\.webp$/, '-lo.webp');
  if (/^vehicles\/[a-z0-9_]+\.glb$/.test(path) && !path.endsWith('-lo.glb')) return path.replace(/\.glb$/, '-lo.glb');
  // sky panoramas, plant / furniture models and their textures, people's textures: every file has a `-lo` copy
  if (/^(sky|plants|furniture|people)\/[a-z0-9_/-]+\.(webp|glb)$/.test(path) && !/-lo\.(webp|glb)$/.test(path)) return path.replace(/\.(webp|glb)$/, '-lo.$1');
  return path;
}

/**
 * The files (paths under `assets/`) a tier downloads, out of all the asset files of a build: what "download
 * for offline play" fetches. Every file the game can ask for maps through `tieredPath`; the photographed
 * skies (`hdri/`) belong to `full` only. (The standard tier also uses the cars' light far models.)
 */
export function tierFiles(all: readonly string[], tier: AssetTier): string[] {
  const have = new Set(all);
  const out = new Set<string>();
  for (const p of all) {
    if (!/\.(webp|glb|bin|hdr|jpg|png)$/.test(p)) continue;
    if (p.startsWith('hdri/') && tier !== 'full') continue;
    const lo = /-lo\.(webp|glb)$/.test(p);
    // a light copy is only fetched by the light tier (and as the cars' far model)
    if (lo && tier !== 'lite' && !p.startsWith('vehicles/')) continue;
    const q = tieredPath(p, tier);
    out.add(have.has(q) ? q : p);
  }
  return [...out].sort();
}

/** Short Hebrew description of a tier for the quality chip's tooltip. */
export const ASSET_TIER_LABEL: Record<AssetTier, string> = {
  lite: 'טקסטורות קלות (חיבור איטי)',
  standard: 'טקסטורות חדות',
  full: 'טקסטורות חדות ושמיים מצולמים',
};

// ---- browser side --------------------------------------------------------------------------------

/** A phone: a finger for a pointer and a screen narrower than any tablet's (CSS pixels). */
export function isPhone(): boolean {
  if (typeof screen === 'undefined' || typeof matchMedia !== 'function') return false;
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 500;
}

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
