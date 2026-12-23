/**
 * Loading of the realistic human asset (`public/assets/people/`): the body data (`humans.bin`, gzip) and its
 * textures. Characters are built procedurally until it has arrived (and always in Node); then they switch to the
 * realistic bodies (see `Character`). Nothing here ever blocks a frame: the file is fetched and unpacked in the
 * background and the first character that needs it starts the download (or `preloadHumans` in idle time).
 */
import * as THREE from 'three';
import { assetTier, FEW_TRIES, fetchAsset, hasDom, loadTexture } from '../../../assets/loader';
import { HumanData } from './data';
import { HairData, type HairProxyName } from './hairData';

export interface HumanTextures {
  /** skin detail (linear RGB around 0.5 = ×1; tinted by the skin colour) */
  skin: THREE.Texture | null;
  /** R = eyebrows, G = scalp (hairline), B = beard, A = lips */
  skinMask: THREE.Texture | null;
  /** fine pores (tiled normal map) */
  pores: THREE.Texture | null;
  /** eyeballs: RGB, A = iris */
  eye: THREE.Texture | null;
  lashes: THREE.Texture | null;
  /** fabrics (tiled normal maps) */
  knit: THREE.Texture | null;
  denim: THREE.Texture | null;
  fleece: THREE.Texture | null;
}

/** hair card textures (grey shading + coverage; tinted by the hair colour), per hair style */
export const hairTextures: Partial<Record<HairProxyName, THREE.Texture>> = {};
const HAIR_STYLES: HairProxyName[] = ['short-m', 'short-f', 'buzz', 'bob', 'long', 'ponytail', 'braid', 'afro', 'bun'];

let data: HumanData | null = null;
let loading: Promise<HumanData | null> | null = null;
let failed = false;
let version = 0;
const listeners = new Set<() => void>();
export const humanTextures: HumanTextures = { skin: null, skinMask: null, pores: null, eye: null, lashes: null, knit: null, denim: null, fleece: null };

/** The realistic bodies, once loaded (null before, in Node, after a failure or when disabled). */
export function humanData(): HumanData | null {
  return enabled ? data : null;
}

/** Bumps whenever the realistic bodies become available or are switched on / off. */
export function humanVersion(): number {
  return version;
}

let enabled = true;
/** Switch the realistic bodies off / on (diagnostics, comparisons). */
export function setHumansEnabled(on: boolean): void {
  if (on === enabled) return;
  enabled = on;
  version++;
  for (const l of listeners) l();
}

export function onHumansReady(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Install already-loaded data (tests, tools). */
export function installHumanData(d: HumanData): void {
  data = d;
  version++;
  for (const l of listeners) l();
}

async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buf);
  // already unpacked (a server that decoded it on the way)
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const DS = (globalThis as unknown as { DecompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream;
  if (DS) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DS('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  return gunzipSync(bytes);
}

const TEX: [keyof HumanTextures, string, boolean][] = [
  ['skin', 'people/skin.webp', false],
  ['skinMask', 'people/skin-mask.webp', false],
  ['pores', 'people/pores.webp', false],
  ['eye', 'people/eye.webp', true],
  ['lashes', 'people/lashes.webp', true],
  ['knit', 'people/knit.webp', false],
  ['denim', 'people/denim.webp', false],
  ['fleece', 'people/fleece.webp', false],
];

/** the light tier takes the half-size textures of this folder too */
function peoplePath(path: string): string {
  return assetTier() === 'lite' && /people\/[a-z-]+\.webp$/.test(path) && !path.endsWith('-lo.webp') ? path.replace(/\.webp$/, '-lo.webp') : path;
}

/** Start loading (once). Resolves with the data, or null where it cannot load. */
export function preloadHumans(): Promise<HumanData | null> {
  if (loading) return loading;
  if (!hasDom || failed) return (loading = Promise.resolve(null));
  loading = (async () => {
    try {
      const texs = Promise.all(
        TEX.map(([key, path, srgb]) =>
          loadTexture(peoplePath(path), { srgb, anisotropy: 4, tries: FEW_TRIES })
            .then((t) => {
              t.wrapS = t.wrapT = key === 'pores' || key === 'knit' || key === 'denim' || key === 'fleece' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
              t.needsUpdate = true;
              humanTextures[key] = t;
            })
            .catch(() => undefined),
        ),
      );
      // the hair cards are optional: without them the procedural hair is used
      // (through the download queue: the player's own body comes first on a slow line)
      const hair = fetchAsset('people/hair.bin', undefined, FEW_TRIES)
        .then(async (buf) => new HairData(await gunzip(buf)))
        .catch(() => null);
      const hairTexs = Promise.all(
        HAIR_STYLES.map((name) =>
          loadTexture(peoplePath(`people/hair-${name}.webp`), { srgb: true, anisotropy: 4, tries: FEW_TRIES })
            .then((t) => {
              t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
              t.needsUpdate = true;
              hairTextures[name] = t;
            })
            .catch(() => undefined),
        ),
      );
      const bytes = await gunzip(await fetchAsset('people/humans.bin'));
      const d = new HumanData(bytes);
      d.hair = await hair;
      await Promise.all([texs, hairTexs]);
      installHumanData(d);
      return d;
    } catch (err) {
      console.warn('realistic characters unavailable', err);
      failed = true;
      return null;
    }
  })();
  return loading;
}
