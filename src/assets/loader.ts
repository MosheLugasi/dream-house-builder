/**
 * Runtime access to the downloaded assets under `public/assets/` (photographic models, PBR texture sets,
 * HDRIs; sources and licences in `public/assets/CREDITS.md`). URLs are relative to the page, so the
 * static build works from any sub-path (GitHub Pages).
 *
 * Everything here is optional: in Node (unit tests) or when a file fails to load, callers keep their
 * procedural fallback. Never await these from a `build()` – return the fallback and swap the asset in
 * when the promise resolves.
 */
import * as THREE from 'three';
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pickAssetTier, readNetInfo, type AssetTier } from './tiers';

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

/** until the engine knows the device and has measured the first downloads: what the browser says */
let tier: AssetTier = hasDom ? pickAssetTier(readNetInfo(), null, 'high') : 'standard';
const tierListeners = new Set<(t: AssetTier) => void>();

/** Which downloads to use (light textures on slow connections, photographed skies on fast ones). */
export function assetTier(): AssetTier {
  return tier;
}

/** Change the asset tier (the engine, once it knows the device and the measured throughput). */
export function setAssetTier(t: AssetTier): void {
  if (t === tier) return;
  tier = t;
  for (const l of tierListeners) l(t);
}

export function onAssetTier(fn: (t: AssetTier) => void): () => void {
  tierListeners.add(fn);
  return () => tierListeners.delete(fn);
}

/**
 * The file actually fetched for `path` at a tier: the light tier takes the half-resolution textures
 * (`*-lo.webp`, every set has them) and the light car models (`vehicles/*-lo.glb`).
 */
export function tieredPath(path: string, t: AssetTier = tier): string {
  if (t !== 'lite') return path;
  if (/^textures\/.+\/(color|normal|rough)\.webp$/.test(path)) return path.replace(/\.webp$/, '-lo.webp');
  if (/^vehicles\/[a-z0-9_]+\.glb$/.test(path) && !path.endsWith('-lo.glb')) return path.replace(/\.glb$/, '-lo.glb');
  // sky panoramas, plant / furniture models and their textures: every file has a `-lo` copy
  if (/^(sky|plants|furniture)\/[a-z0-9_/-]+\.(webp|glb)$/.test(path) && !/-lo\.(webp|glb)$/.test(path)) return path.replace(/\.(webp|glb)$/, '-lo.$1');
  return path;
}

let gltfLoader: Promise<GLTFLoader> | null = null;
function getLoader(): Promise<GLTFLoader> {
  gltfLoader ??= Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]).then(
    ([{ GLTFLoader: Loader }, { MeshoptDecoder }]) => {
      const l = new Loader();
      l.setMeshoptDecoder(MeshoptDecoder);
      return l;
    },
  );
  return gltfLoader;
}

const glbs = new Map<string, Promise<GLTF>>();
/** Load (once) a GLB under `public/assets/`. Rejects in Node. */
export function loadGLB(path: string): Promise<GLTF> {
  path = tieredPath(path);
  let p = glbs.get(path);
  if (!p) {
    p = hasDom ? getLoader().then((l) => l.loadAsync(assetUrl(path))) : Promise.reject(new Error('no DOM'));
    // keep a rejected promise from being reported as unhandled when nobody listens yet
    p.catch(() => undefined);
    glbs.set(path, p);
  }
  return p;
}

const textures = new Map<string, THREE.Texture>();
const pending = new Map<string, Promise<THREE.Texture>>();

export interface TextureOpts {
  /** colour data (albedo) – sRGB; leave false for normal / roughness / AO maps */
  srgb?: boolean;
  /** anisotropic filtering samples (default 8) */
  anisotropy?: number;
}

/**
 * A repeating texture from `public/assets/<path>`, loaded once and shared. Resolves with the texture
 * once its image has arrived (so a material can switch from its procedural map without a blank frame).
 * Rejects in Node or when the file is missing.
 */
export function loadTexture(path: string, opts: TextureOpts = {}): Promise<THREE.Texture> {
  path = tieredPath(path);
  const key = `${path}|${opts.srgb ? 's' : 'l'}`;
  let p = pending.get(key);
  if (!p) {
    p = hasDom
      ? new THREE.TextureLoader().loadAsync(assetUrl(path)).then(async (t) => {
          // decode the picture off the main thread now; otherwise the browser decodes it in the middle of
          // the frame that first uploads it (a hitch the first time a textured surface comes into view)
          await (t.image as HTMLImageElement | undefined)?.decode?.().catch(() => undefined);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.anisotropy = opts.anisotropy ?? 8;
          t.name = path;
          textures.set(key, t);
          return t;
        })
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
export function whenIdle(fn: () => void, timeout = 2500): void {
  if (!hasDom) return;
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 600);
}
