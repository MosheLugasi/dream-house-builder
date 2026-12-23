/**
 * Runtime access to the downloaded assets under `public/assets/` (photographic models, PBR texture sets,
 * HDRIs; sources and licences in `public/assets/CREDITS.md`). URLs are relative to the page, so the
 * static build works from any sub-path (GitHub Pages).
 *
 * Everything here is optional: in Node (unit tests) or when a file fails to load, callers keep their
 * procedural fallback. Never await these from a `build()` – return the fallback and swap the asset in
 * when the promise resolves.
 *
 * Smoothness on slow connections (see downloads.ts and apply.ts):
 *  - every file goes through one download queue (priorities, a few at a time, code first);
 *  - pictures are decoded off the main thread (`createImageBitmap`), model geometry is decompressed in
 *    workers (meshopt);
 *  - a texture is uploaded to the GPU by the 3D view within a per-frame budget before its promise
 *    resolves, and callers swap models in through `applySoon` (nearest first, a few per frame);
 *  - the throughput of the downloads decides the asset tier during the session (tiers.ts).
 */
import * as THREE from 'three';
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DeviceTier } from '../render3d/render/deviceTier';
import { estimateThroughput, isPhone, parkAhead, pickAssetTier, readDownloads, readNetInfo, tieredPath as tierPath, ASSET_TIERS, type AssetTier, type Download } from './tiers';
import { DOWNLOAD_LIMIT, DownloadQueue, PRIORITY, defaultPriority, type Priority } from './downloads';
import { ApplyQueue } from './apply';
import { loadPart } from './loadPart';
import { fetchWhole, untilThere } from './lost';

/** true in a browser page (false in the Node test runner and in workers). */
export const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

/**
 * Absolute URL of `public/assets/<path>`. The dev server serves `public/` at its root (also for pages in
 * sub-folders such as tools/catalog-preview); the static build is relative to the page (`base: './'`).
 */
export function assetUrl(path: string): string {
  const base = hasDom ? document.baseURI : 'http://localhost/';
  return import.meta.env?.DEV ? new URL(`/assets/${path}`, base).href : new URL(`assets/${path}`, base).href;
}

// ---- asset tier (see tiers.ts) -------------------------------------------------------------------

const NET_KEY = 'dhb.net';
const OFFLINE_KEY = 'dhb.offline';

function readJson<T>(key: string): T | null {
  try {
    const raw = hasDom ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** the tier whose whole set was downloaded for offline play (src/pwa/), if any */
export function offlineTier(): AssetTier | null {
  const o = readJson<{ tier?: string }>(OFFLINE_KEY);
  return o && ASSET_TIERS.includes(o.tier as AssetTier) ? (o.tier as AssetTier) : null;
}

/** throughput measured in an earlier session (a day at most): a revisit served from caches measures nothing */
function rememberedMbps(): number | null {
  const n = readJson<{ mbps?: number; at?: number }>(NET_KEY);
  return n && typeof n.mbps === 'number' && typeof n.at === 'number' && Date.now() - n.at < 86_400_000 ? n.mbps : null;
}

let device: DeviceTier = 'high';
const phone = hasDom && isPhone();
/** the line as the page's own code came over it (a megabyte: enough to tell a slow one before the first model is asked for) */
const startMbps = hasDom ? estimateThroughput(readDownloads()) ?? rememberedMbps() : null;
/** until the engine knows the device: by that, or what the browser says */
let tier: AssetTier = hasDom ? pickAssetTier(readNetInfo(), startMbps, device, { offline: offlineTier(), phone }) : 'standard';
/** the engine has confirmed the tier: from now on going up needs a margin */
let settled = false;
const tierListeners = new Set<(t: AssetTier) => void>();

/** Which downloads to use (light textures on slow connections, photographed skies on fast ones). */
export function assetTier(): AssetTier {
  return tier;
}

/** Change the asset tier (the engine, once it knows the device and the measured throughput). */
export function setAssetTier(t: AssetTier): void {
  queue.limit = DOWNLOAD_LIMIT[t];
  const mbps = measuredMbps() ?? rememberedMbps();
  // (unless the line is clearly fast, downloads fetched ahead of need wait until something needs them)
  queue.parkFrom = parkAhead(t, mbps) && !offlineTier() ? PRIORITY.ahead : Infinity;
  queue.bytesTarget = bytesTarget(mbps, t);
  if (t === tier) return;
  tier = t;
  for (const l of tierListeners) l(t);
  queue.next();
}

export function onAssetTier(fn: (t: AssetTier) => void): () => void {
  tierListeners.add(fn);
  return () => tierListeners.delete(fn);
}

/**
 * The file actually fetched for `path` at a tier: the light tier takes the half-resolution textures
 * (`*-lo.webp`, every set has them) and the light car / plant models (see tiers.ts).
 */
export function tieredPath(path: string, t: AssetTier = tier): string {
  return tierPath(path, t);
}

// ---- downloads -----------------------------------------------------------------------------------

const queue = new DownloadQueue(DOWNLOAD_LIMIT[tier]);
queue.parkFrom = parkAhead(tier, startMbps) && !offlineTier() ? PRIORITY.ahead : Infinity;

/**
 * Bytes to keep downloading at once: about two seconds of the line (see `DownloadQueue.bytesTarget`),
 * so that it does not stand idle while a slow device's long frames hold up the next download.
 */
function bytesTarget(mbps: number | null, t: AssetTier): number {
  const guess = t === 'lite' ? 2 : t === 'standard' ? 10 : 25;
  return Math.max(200_000, (mbps ?? guess) * 125_000 * 2);
}

/** file sizes from the build's offline list (`src/pwa/precache.ts`); the dev server has none */
let sizes: Record<string, [number, string]> | null = null;
queue.sizeOf = (key) => sizes?.[tieredPath(key)]?.[0];
queue.bytesTarget = bytesTarget(startMbps, tier);
if (hasDom && !import.meta.env?.DEV && typeof fetch === 'function') {
  fetch(new URL('offline-files.json', document.baseURI).href)
    .then((r) => (r.ok ? (r.json() as Promise<{ assets?: Record<string, [number, string]> }>) : null))
    .then((m) => {
      if (!m?.assets) return;
      sizes = m.assets;
      queue.next();
    })
    .catch(() => undefined);
}
/** the page's own asset downloads over the network (cache hits excluded) */
const samples: Download[] = [];
let sampleCount = 0;
const refreshers = new Set<() => void>();

if (hasDom) {
  try {
    // (the default of 250 entries is too few for ~150 asset files and the code chunks)
    performance.setResourceTimingBufferSize?.(2000);
  } catch {
    /* fine */
  }
}

/** No new asset download starts until `p` settles (code the player is waiting for comes first). */
export function holdDownloadsFor(p: Promise<unknown>): void {
  queue.holdFor(p);
}

/** Move waiting downloads of these files forward (e.g. models seen near the player). */
export function prioritizeAssets(paths: Iterable<string>, prio: Priority = 0): void {
  const want = new Set<string>();
  for (const p of paths) {
    want.add(p);
    want.add(tieredPath(p));
  }
  if (want.size) moveForward((k) => want.has(k), prio);
}

/** files that are being fetched, and how urgently (one that got lost waits outside the queue for its next try) */
const asked = new Map<string, { prio: Priority }>();
function moveForward(match: (key: string) => boolean, prio: Priority): void {
  for (const [key, a] of asked) if (prio < a.prio && match(key)) a.prio = prio;
  queue.prioritize(match, prio);
}

/** Downloads waiting or running, applies waiting (diagnostics, the offline button). */
export function assetQueueStats(): { downloads: number; running: number; applies: number; held: boolean } {
  return { downloads: queue.pending, running: queue.running, applies: applies.size, held: queue.held };
}

/** All network samples so far: the code chunks (resource timing) and the asset downloads. */
function allSamples(): Download[] {
  const own = new Set(samples.map((s) => `${Math.round(s.start)}|${s.bytes}`));
  return samples.concat(readDownloads().filter((d) => !own.has(`${Math.round(d.start)}|${d.bytes}`)));
}

/** Mbit/s measured so far in this session (null: not enough data). */
export function measuredMbps(): number | null {
  return estimateThroughput(allSamples());
}

/** The device tier the asset tier is capped by (the engine sets it once it knows the GPU). */
export function setAssetDevice(d: DeviceTier): void {
  device = d;
}

/**
 * Decide the asset tier again from everything known now (measured throughput, the browser's estimate,
 * the device, a set stored for offline play). Returns the tier.
 */
export function refreshAssetTier(): AssetTier {
  const measured = measuredMbps();
  if (measured !== null && hasDom) {
    try {
      localStorage.setItem(NET_KEY, JSON.stringify({ mbps: Math.round(measured * 10) / 10, at: Date.now() }));
    } catch {
      /* private mode */
    }
  }
  const t = pickAssetTier(readNetInfo(), measured ?? rememberedMbps(), device, { current: settled ? tier : undefined, offline: offlineTier(), phone });
  settled = true;
  setAssetTier(t);
  return t;
}

/** Called after the downloads themselves changed the tier (the engine shows it). */
export function onAssetTierRefresh(fn: () => void): () => void {
  refreshers.add(fn);
  return () => refreshers.delete(fn);
}

function timingOf(url: string): PerformanceResourceTiming | null {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByName !== 'function') return null;
  const list = performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[];
  return list.length ? list[list.length - 1] : null;
}

function record(url: string, res: Response, start: number, end: number, bytes: number): void {
  // served by our service worker from its cache, or by the browser's cache: says nothing about the line
  const sw = res.headers.get('x-dhb-sw');
  if (sw === 'hit') return;
  const rt = timingOf(url);
  if (rt && rt.transferSize > 0 && sw !== 'net') samples.push({ start: rt.requestStart > 0 ? rt.requestStart : rt.startTime, end: rt.responseEnd, bytes: rt.transferSize });
  else if (sw === 'net' || !rt) samples.push({ start, end, bytes });
  else return;
  // every few downloads: is the connection what we thought? (slow → light files from now on)
  if (++sampleCount % 4 === 0) {
    const before = tier;
    refreshAssetTier();
    if (tier !== before) for (const f of refreshers) f();
  }
}

/** a download that has been silent for this long is lost (ms; twice as long with every further try: some lines are just slow) */
const QUIET = 45_000;
/** tries for a file that something is better shown without than not at all */
export const FEW_TRIES = 5;

/**
 * Download a file under `assets/` through the queue (the tier's variant, decided when the download
 * starts). Resolves with its bytes. What the line loses is asked for again until it is there, or `tries`
 * times; a missing file rejects.
 */
export function fetchAsset(path: string, prio: Priority = defaultPriority(path), tries = Infinity): Promise<ArrayBuffer> {
  if (!hasDom) return Promise.reject(new Error('no DOM'));
  const me = asked.get(path) ?? { prio };
  me.prio = Math.min(me.prio, prio);
  asked.set(path, me);
  return untilThere(
    (lost) =>
      queue.add(path, me.prio, async () => {
        // (the tier may have dropped to light files while this one waited)
        const url = assetUrl(tieredPath(path));
        const t0 = performance.now();
        const { res, buf } = await fetchWhole(url, QUIET * 2 ** Math.min(lost, 3));
        record(url, res, t0, performance.now(), buf.byteLength);
        return buf;
      }),
    tries,
  ).finally(() => asked.delete(path));
}

// ---- applying (see apply.ts) ---------------------------------------------------------------------

const applies = new ApplyQueue();
let uploader: ((t: THREE.Texture) => void) | null = null;
let idleDrain = false;

/**
 * Run `fn` soon, within the 3D view's per-frame budget (nearest to the camera first when `at` tells where
 * it shows), or in idle time without a 3D view. For swapping downloaded models into the scene.
 */
export function applySoon(fn: () => void, at: (() => { x: number; y: number; z: number } | null) | null = null): void {
  if (!hasDom) {
    fn();
    return;
  }
  // (an object whose meshes were swapped: the 3D view batches it again)
  const obj = (at as { object?: THREE.Object3D } | null)?.object;
  applies.add(obj ? () => {
    fn();
    appliedHook?.(obj);
  } : fn, at);
  scheduleIdleDrain();
}

let appliedHook: ((o: THREE.Object3D) => void) | null = null;
/** The 3D view: told about objects changed by `applySoon` work (placed with `placeOf`). */
export function onAssetApplied(fn: ((o: THREE.Object3D) => void) | null): void {
  appliedHook = fn;
}

/** World position of an object for `applySoon` (null while it is not in a scene). */
export function placeOf(o: THREE.Object3D): (() => { x: number; y: number; z: number } | null) & { object: THREE.Object3D } {
  const v = new THREE.Vector3();
  const at = () => {
    let r: THREE.Object3D = o;
    while (r.parent) r = r.parent;
    if (!(r as THREE.Scene).isScene) return null;
    return o.getWorldPosition(v);
  };
  return Object.assign(at, { object: o });
}

/** The 3D view: run queued asset work for about `budgetMs` (nearest to `focus` first). */
export function pumpAssets(budgetMs: number, focus: THREE.Vector3 | null): number {
  return applies.pump(budgetMs, focus, () => performance.now());
}

/** The 3D view uploads arrived textures with this (renderer.initTexture); null = nobody uploads ahead. */
export function setTextureUploader(fn: ((t: THREE.Texture) => void) | null): void {
  uploader = fn;
}

/** Upload a texture to the GPU now, if a 3D view is running (call it from an `applySoon` job). */
export function uploadTexture(t: THREE.Texture): void {
  uploader?.(t);
}

function scheduleIdleDrain(): void {
  if (idleDrain || !hasDom) return;
  idleDrain = true;
  const tick = (deadline?: IdleDeadline) => {
    idleDrain = false;
    // a 3D view is pumping the queue frame by frame: leave it to that
    if (performance.now() - applies.lastPump < 400 || !applies.size) {
      if (applies.size) setTimeout(scheduleIdleDrain, 400);
      return;
    }
    const budget = deadline ? Math.max(4, deadline.timeRemaining() - 2) : 8;
    applies.pump(budget, null, () => performance.now());
    applies.lastPump = -Infinity;
    if (applies.size) scheduleIdleDrain();
  };
  const w = window as unknown as { requestIdleCallback?: (cb: (d: IdleDeadline) => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(tick, { timeout: 600 });
  else setTimeout(() => tick(), 100);
}

// ---- models --------------------------------------------------------------------------------------

let gltfLoader: Promise<GLTFLoader> | null = null;
function getLoader(): Promise<GLTFLoader> {
  // (without it there is not one model: lost on the way, it is asked for again for a good while, and by the next model)
  gltfLoader ??= loadPart(() => Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]), [500, 1500, 4000, 10_000, 30_000, 60_000]).then(
    ([{ GLTFLoader: Loader }, { MeshoptDecoder }]) => {
      // decompress geometry on worker threads, not in the middle of a frame
      try {
        const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
        MeshoptDecoder.useWorkers(Math.max(1, Math.min(2, cores - 1)));
      } catch {
        /* decoded on the main thread */
      }
      const l = new Loader();
      l.setMeshoptDecoder(MeshoptDecoder);
      return l;
    },
  );
  gltfLoader.catch(() => (gltfLoader = null));
  return gltfLoader;
}

/** Textures inside a parsed model (uploaded ahead, one model per frame). */
function texturesOf(root: THREE.Object3D): THREE.Texture[] {
  const out = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      for (const v of Object.values(mat)) if ((v as THREE.Texture)?.isTexture) out.add(v as THREE.Texture);
    }
  });
  return [...out];
}

const glbs = new Map<string, Promise<GLTF>>();
/** Load (once) a GLB under `public/assets/`. Rejects in Node. */
export function loadGLB(path: string, prio: Priority = defaultPriority(path)): Promise<GLTF> {
  const key = tieredPath(path);
  let p = glbs.get(key);
  // (asked for again by someone who needs it: a download queued ahead of need moves forward)
  if (p) moveForward((k) => k === key, prio);
  else {
    p = hasDom
      ? // (the light far model beside a full one is a bonus: the full one does not wait for it for ever)
        Promise.all([getLoader(), fetchAsset(key, prio, path.endsWith('-lo.glb') ? FEW_TRIES : undefined)]).then(async ([l, buf]) => {
          const gltf = await l.parseAsync(buf, '');
          // upload its textures within a frame's budget before anyone shows it
          await new Promise<void>((resolve) =>
            applySoon(() => {
              if (uploader) for (const t of texturesOf(gltf.scene)) uploader(t);
              resolve();
            }),
          );
          return gltf;
        })
      : Promise.reject(new Error('no DOM'));
    // keep a rejected promise from being reported as unhandled when nobody listens yet
    p.catch(() => undefined);
    glbs.set(key, p);
  }
  return p;
}

// ---- textures ------------------------------------------------------------------------------------

const textures = new Map<string, THREE.Texture>();
const pending = new Map<string, Promise<THREE.Texture>>();

export interface TextureOpts {
  /** colour data (albedo) – sRGB; leave false for normal / roughness / AO maps */
  srgb?: boolean;
  /** anisotropic filtering samples (default 8) */
  anisotropy?: number;
  /** give up after so many lost downloads (default: never) */
  tries?: number;
}

/** createImageBitmap decodes off the main thread; old Safari / Firefox get it wrong (as GLTFLoader decides) */
const bitmaps = ((): boolean => {
  if (!hasDom || typeof createImageBitmap === 'undefined') return false;
  const ua = navigator.userAgent;
  const safari = /^((?!chrome|android).)*safari/i.test(ua);
  const sv = safari ? parseInt(/Version\/(\d+)/.exec(ua)?.[1] ?? '0', 10) : -1;
  const ff = ua.includes('Firefox') ? parseInt(/Firefox\/(\d+)\./.exec(ua)?.[1] ?? '0', 10) : -1;
  return !(safari && sv < 17) && !(ff >= 0 && ff < 98);
})();

async function decodeTexture(path: string, tries?: number): Promise<THREE.Texture> {
  const buf = await fetchAsset(path, undefined, tries);
  const type = path.endsWith('.png') ? 'image/png' : path.endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
  const blob = new Blob([buf], { type });
  if (bitmaps) {
    // decoded on a browser thread; flipped here because the upload cannot flip a bitmap
    const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const t = new THREE.Texture(bmp);
    t.flipY = false;
    return t;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return new THREE.Texture(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A repeating texture from `public/assets/<path>`, loaded once and shared. Resolves with the texture
 * once its image has arrived and (in the 3D view) reached the GPU – so a material can switch from its
 * procedural map without a blank frame or an upload in the middle of a frame. Rejects in Node or when
 * the file is missing.
 */
export function loadTexture(path: string, opts: TextureOpts = {}): Promise<THREE.Texture> {
  path = tieredPath(path);
  const key = `${path}|${opts.srgb ? 's' : 'l'}`;
  let p = pending.get(key);
  if (!p) {
    p = hasDom
      ? decodeTexture(path, opts.tries).then(
          (t) =>
            new Promise<THREE.Texture>((resolve) => {
              t.wrapS = t.wrapT = THREE.RepeatWrapping;
              t.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              t.anisotropy = opts.anisotropy ?? 8;
              t.name = path;
              t.needsUpdate = true;
              textures.set(key, t);
              // to the GPU within the frame budget, then to whoever waits for it
              applySoon(() => {
                if (uploader) uploader(t);
                resolve(t);
              });
            }),
        )
      : Promise.reject(new Error('no DOM'));
    p.catch(() => undefined);
    pending.set(key, p);
  }
  return p;
}

/** The texture if it has already loaded (synchronous), else null. */
export function loadedTexture(path: string, srgb = false): THREE.Texture | null {
  return textures.get(`${tieredPath(path)}|${srgb ? 's' : 'l'}`) ?? null;
}

/** Run `fn` when the browser is idle (or soon), never in Node. Used to preload assets after start-up. */
/**
 * Fetch something ahead of need (models the catalog will probably show): in idle time, at the lowest
 * priority (`PRIORITY.ahead`: after everything someone waits for, and parked on a slow connection until
 * something needs it). `fn` should load with that priority.
 */
export function preloadAhead(fn: () => void): void {
  whenIdle(fn, 5000);
}

export function whenIdle(fn: () => void, timeout = 2500): void {
  if (!hasDom) return;
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 600);
}
