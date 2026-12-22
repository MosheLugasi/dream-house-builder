import { bakeCracks } from './roadWear';
import * as THREE from 'three';
import type { FinishDef, FinishKind, FinishLibrary } from './types';
import {
  type Surface,
  createCanvas,
  fbm,
  heightToNormal,
  canvasFromRGBA,
  hexToRgb,
  makeTexture,
  rgbToHex,
  imagesToTextures,
  surfaceSwatch,
  surfaceToTextures,
  trackTexture,
  type SurfaceImages,
  type SurfaceTextures,
} from './textureGen';
import { CATALOG, type FinishSpec } from './catalog';
import { applySoon, hasDom, loadTexture, onAssetTier, uploadTexture } from '../assets/loader';
import type { FinishReply, FinishRequest } from './finishWorker';
import { applyShaderPatches } from './shaderPatches';

export { setMaxAnisotropy } from './textureGen';

/** Hebrew label for each finish kind (catalog tabs) */
export const FINISH_KIND_LABELS: Record<FinishKind, string> = {
  floor: 'ריצוף',
  wall: 'קירות',
  exterior: 'חיפוי חוץ',
  roof: 'גג',
  ground: 'קרקע וחצר',
};

const PAINT_PREFIX = 'paint:';
const SWATCH_SIZE = 96;

const specById = new Map<string, FinishSpec>();
for (const spec of CATALOG) specById.set(spec.id, spec);

const list: FinishDef[] = CATALOG.map(({ id, name, kinds, color2d }) => ({ id, name, kinds, color2d }));
const defById = new Map<string, FinishDef>();
for (const def of list) defById.set(def.id, def);

const materialCache = new Map<string, THREE.MeshStandardMaterial>();
const swatchCache = new Map<string, string>();
const warned = new Set<string>();

/** `paint:#abc` / `paint:#AABBCC` -> `#aabbcc`, or null when the id is not a valid paint id */
function paintColor(id: string): string | null {
  if (!id.startsWith(PAINT_PREFIX)) return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(id.slice(PAINT_PREFIX.length).trim());
  if (!m) return null;
  const [r, g, b] = hexToRgb(m[1]);
  return rgbToHex(r, g, b);
}

function fallbackDef(id: string): FinishDef {
  if (!warned.has(id)) {
    warned.add(id);
    console.warn(`[finishes] unknown finish id "${id}"`);
  }
  return { id, name: id, kinds: ['wall'], color2d: '#cfcfcf' };
}

function get(id: string): FinishDef {
  const def = defById.get(id);
  if (def) return def;
  const hex = paintColor(id);
  if (hex) return { id, name: `צבע ${hex}`, kinds: ['wall', 'exterior'], color2d: hex };
  return fallbackDef(id);
}

// --- paint ------------------------------------------------------------------------------------

let paintNormal: THREE.CanvasTexture | null = null;

/** very subtle roller / orange-peel relief shared by every paint color */
function getPaintNormal(): THREE.CanvasTexture {
  if (paintNormal) return paintNormal;
  const n = 256;
  const tile = 0.32; // m
  const a = fbm(n, 72, 72, 2, 9001, 0.45);
  const b = fbm(n, 10, 10, 2, 9002);
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = (a[i] - 0.5) * 0.11 + (b[i] - 0.5) * 0.12;
  const nrm = heightToNormal(h, n, (tile * 1000) / n, (tile * 1000) / n, 1);
  paintNormal = makeTexture(canvasFromRGBA(nrm, n), false, tile, tile);
  return paintNormal;
}

function paintMaterial(hex: string): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    roughness: 0.9,
    metalness: 0,
    normalMap: getPaintNormal(),
  });
  mat.normalScale.set(0.6, 0.6);
  mat.name = `paint:${hex}`;
  return mat;
}

// --- macro variation --------------------------------------------------------------------------

// Shared with the tyre model. Reuse the two existing noise samples for damp patches.
export const roadWetness = { value: 0 };

let macroTexture: THREE.CanvasTexture | null = null;

/** small smooth noise texture shared by all finishes that use macro variation */
function getMacroTexture(): THREE.CanvasTexture {
  if (macroTexture) return macroTexture;
  const n = 256;
  const f = fbm(n, 4, 4, 5, 4242, 0.5);
  const data = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < f.length; i++) {
    const v = f[i] * 255;
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  bakeCracks(data, n);
  macroTexture = makeTexture(canvasFromRGBA(data, n), false, 1, 1);
  return macroTexture;
}

/**
 * Hide texture tiling on large areas: multiply the albedo by two layers of very low
 * frequency noise (9.7 m and 23 m periods, rotated against each other, so the combination
 * practically never repeats). Implemented as a small patch of the standard shader; if the
 * hook is not supported (or the material is cloned) the finish simply renders without it.
 */
function addMacroVariation(
  mat: THREE.MeshStandardMaterial,
  tileW: number,
  tileH: number,
  macro: NonNullable<FinishSpec['macro']>,
): void {
  const asphalt = mat.name === 'asphalt';
  const paving = ['asphalt', 'pavers', 'cobblestone'].includes(mat.name);
  const uniforms = {
    roadWetness,
    finishMacroMap: { value: getMacroTexture() },
    // map-uv -> macro-uv scales for both layers, strength, tint amount
    finishMacroScale: { value: new THREE.Vector4(tileW / 9.7, tileH / 9.7, tileW / 23.3, tileH / 23.3) },
    finishMacroParams: { value: new THREE.Vector2(macro.strength, macro.tintAmount ?? 0) },
    finishMacroTint: { value: new THREE.Color(macro.tint ?? '#ffffff') },
  };
  // kept so a photographic texture set with a different tile size can rescale the macro noise
  mat.userData.finishMacro = uniforms;
  mat.onBeforeCompile = (shader) => {
    applyShaderPatches(shader);
    Object.assign(shader.uniforms, uniforms);
    if (asphalt) {
      shader.vertexShader = 'attribute vec3 roadSection; varying vec3 roadCoord;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nroadCoord = roadSection;',
      );
      shader.fragmentShader = 'varying vec3 roadCoord;\n' + shader.fragmentShader;
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_pars_fragment>',
        `#include <map_pars_fragment>
uniform float roadWetness;
uniform sampler2D finishMacroMap;
uniform vec4 finishMacroScale;
uniform vec2 finishMacroParams;
uniform vec3 finishMacroTint;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float film=0., poolMask=0.;
#ifdef USE_MAP
{
  vec2 fmUv = vMapUv;
  vec2 wear = texture2D( finishMacroMap, fmUv * finishMacroScale.xy ).rg;
  float fm1 = wear.r;
  vec2 fmRot = vec2( fmUv.x * 0.8 - fmUv.y * 0.6, fmUv.x * 0.6 + fmUv.y * 0.8 );
  float fm2 = texture2D( finishMacroMap, fmRot * finishMacroScale.zw + 0.37 ).r;
  float fm = ( fm1 * 0.55 + fm2 * 0.45 - 0.5 ) * 2.6;
  ${asphalt ? `
  // Measured laterally in lane widths and metres to each gutter. Fade the
  // rubber bands beyond the distance where individual tracks alias.
  if (roadCoord.y + roadCoord.z > .1) {
    float edge = min(roadCoord.y,roadCoord.z);
    float track = abs(abs(fract(roadCoord.x+.5+fm*.045)-.5)-.235);
    float polish = (1.-smoothstep(.015,.135,track))*(1.-smoothstep(25.,70.,vViewPosition.z));
    diffuseColor.rgb *= 1.-polish*(.12+.08*fm2)-.38*(1.-smoothstep(.0,.26,edge));
  }
  // Fade out whole cracks where the slower, rotated noise indicates fresh asphalt.
  diffuseColor.rgb *= 1. - .68 * wear.g * smoothstep(.31,.59,fm2);
  poolMask = smoothstep(.27,.92,roadWetness) * smoothstep(.21,.32,-fm);
  ` : ''}
  ${paving ? `
  film = roadWetness * (.48+.52*smoothstep(-.5,.54,-fm));
  diffuseColor.rgb *= 1.-.42*film-.12*poolMask;
  ` : ''}
  diffuseColor.rgb *= 1.0 + clamp( fm, -1.0, 1.0 ) * finishMacroParams.x;
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * finishMacroTint, clamp( fm, 0.0, 1.0 ) * finishMacroParams.y );
}
#endif`,
      );
    if (paving) shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor=mix(mix(roughnessFactor,.32,film),.105,poolMask);',
    );
    // Smooth the aggregate only under standing water. Standard lighting then
    // reflects the current environment without rendering another camera.
    if (asphalt) shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      '#include <normal_fragment_maps>\nnormal=normalize(mix(normal, nonPerturbedNormal, poolMask*.93));',
    );
  };
  mat.customProgramCacheKey = () => asphalt ? 'finish-road-pools' : paving ? 'finish-wet-paving' : 'finish-macro-variation';
}

// --- catalog finishes -------------------------------------------------------------------------

/** resolution of the instant first version of a finish (see {@link setProgressiveFinishes}) */
const PREVIEW_RES = 256;

let progressive = typeof window !== 'undefined';
const upgradeQueue: Array<{ spec: FinishSpec; mat: THREE.MeshStandardMaterial }> = [];
let upgradeScheduled = false;
const listeners = new Set<(id: string) => void>();

/**
 * Progressive generation (default on in browsers): `material(id)` returns immediately with
 * 256 px textures (a few ms) and the full resolution textures are generated shortly after,
 * one finish per idle slot, and swapped into the same material. Turn it off to always
 * generate at full resolution synchronously (screenshots, tests).
 */
export function setProgressiveFinishes(enabled: boolean): void {
  progressive = enabled;
  if (!enabled) flushFinishUpgrades();
}

/**
 * Subscribe to "textures of finish `id` were upgraded to full resolution". Apps that render
 * on demand should request a new frame from the listener. Returns an unsubscribe function.
 */
export function onFinishTexturesUpdated(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** finish all pending full-resolution upgrades right now (blocking) */
export function flushFinishUpgrades(): void {
  for (const swap of [...installs]) swap();
  while (upgradeQueue.length) upgradeNext();
}

function applyTextures(spec: FinishSpec, mat: THREE.MeshStandardMaterial, n: number): void {
  // a photographic set has replaced the generated textures: never overwrite it
  if (mat.userData.photo) return;
  const surface: Surface = spec.gen(n, spec.tile[0], spec.tile[1]);
  swapTextures(mat, surfaceToTextures(surface, spec.normalStrength ?? 1, spec.rotation ?? 0), surface.uniformRough);
}

function swapTextures(mat: THREE.MeshStandardMaterial, tex: SurfaceTextures, uniformRough: number | undefined): void {
  const old = [mat.map, mat.normalMap, mat.roughnessMap];
  mat.map = tex.map;
  mat.normalMap = tex.normalMap;
  mat.roughnessMap = tex.roughnessMap;
  mat.roughness = uniformRough ?? 1;
  for (const t of old) t?.dispose();
}

function upgradeNext(): void {
  const job = upgradeQueue.shift();
  if (!job) return;
  applyTextures(job.spec, job.mat, job.spec.res);
  for (const l of listeners) l(job.spec.id);
}

// --- full resolution in a worker ----------------------------------------------------------------
// Each generation is 100-500 ms of computation: in a browser that can run it (module workers with an
// OffscreenCanvas) it runs in `finishWorker.ts`, one finish at a time, and only turning the images into
// textures, uploading them and the swap happen here, within the 3D view's frame budget.

type UpgradeJob = { spec: FinishSpec; mat: THREE.MeshStandardMaterial };
let worker: Worker | null | undefined;
let inFlight: UpgradeJob | null = null;
/** generated images waiting for their swap (run at once by `flushFinishUpgrades`) */
const installs = new Set<() => void>();

function upgradeWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (!hasDom || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const w = new Worker(new URL('./finishWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<FinishReply>) => received(e.data);
    w.onerror = (e) => workerFailed(e.message);
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** The worker cannot do it: the rest is generated on the main thread (in idle time) as before. */
function workerFailed(why: string): void {
  console.warn('finish texture worker failed: generating on the main thread', why);
  worker?.terminate();
  worker = null;
  inFlight = null;
  upgradeScheduled = false;
  scheduleUpgrade();
}

function received(r: FinishReply): void {
  if ('error' in r) return workerFailed(r.error);
  const job = inFlight;
  inFlight = null;
  upgradeScheduled = false;
  // (still wanted: no photographic set arrived and no flush generated it meanwhile)
  const i = job && job.spec.id === r.id ? upgradeQueue.indexOf(job) : -1;
  if (job && i >= 0) {
    upgradeQueue.splice(i, 1);
    install(job, r.images);
  }
  scheduleUpgrade();
}

function install(job: UpgradeJob, images: SurfaceImages): void {
  let tex: SurfaceTextures | null = null;
  const make = () => {
    if (tex || job.mat.userData.photo) return;
    tex = imagesToTextures(images, job.spec.rotation ?? 0);
    for (const t of [tex.map, tex.normalMap, tex.roughnessMap]) if (t) uploadTexture(t);
  };
  const swap = () => {
    installs.delete(swap);
    make();
    if (!tex) return;
    if (job.mat.userData.photo) {
      for (const t of [tex.map, tex.normalMap, tex.roughnessMap]) t?.dispose();
      return;
    }
    swapTextures(job.mat, tex, images.uniformRough);
    for (const l of listeners) l(job.spec.id);
  };
  installs.add(swap);
  // the textures are made and uploaded first, shown a step later (never uploaded in the middle of a frame)
  applySoon(make);
  applySoon(() => installs.has(swap) && swap());
}

let upgradesPaused = false;

/**
 * Hold the full-resolution upgrades back (e.g. while only the 2D editor is open: each is a main-thread
 * task of 100-500 ms that would make dragging stutter, and the 3D view is not looking at them yet).
 */
export function pauseFinishUpgrades(paused: boolean): void {
  upgradesPaused = paused;
  if (!paused) scheduleUpgrade();
}

function scheduleUpgrade(): void {
  if (upgradeScheduled || upgradesPaused || !upgradeQueue.length) return;
  upgradeScheduled = true;
  const w = upgradeWorker();
  if (w) {
    inFlight = upgradeQueue[0];
    w.postMessage({ id: inFlight.spec.id, n: inFlight.spec.res } satisfies FinishRequest);
    return;
  }
  const run = () => {
    upgradeScheduled = false;
    if (upgradesPaused) return;
    upgradeNext();
    scheduleUpgrade();
  };
  // (a generous timeout: with the 3D view running there is little idle time, and a forced slot is a
  // long task in the middle of the animation – the low resolution textures are shown meanwhile)
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1500 });
  else setTimeout(run, 30);
}

/**
 * Swap a finish to its photographic PBR set once the three maps have loaded (browser only). The same
 * images are shared by every finish using the set; each finish gets its own texture objects so it can
 * repeat them at its own scale.
 */
function loadPhoto(spec: FinishSpec, mat: THREE.MeshStandardMaterial): void {
  const photo = spec.photo;
  if (!photo || !hasDom) return;
  const dir = `textures/${photo.set}`;
  Promise.all([
    loadTexture(`${dir}/color.webp`, { srgb: true }),
    loadTexture(`${dir}/normal.webp`),
    loadTexture(`${dir}/rough.webp`),
  ])
    .then(([c, nrm, r]) => {
      const [tw, th] = photo.tile;
      const own = (t: THREE.Texture) => {
        const u = t.clone();
        u.repeat.set(1 / tw, 1 / th);
        trackTexture(u);
        u.needsUpdate = true;
        return u;
      };
      const old = [mat.map, mat.normalMap, mat.roughnessMap];
      mat.userData.photo = photo.set;
      mat.map = own(c);
      mat.normalMap = own(nrm);
      mat.roughnessMap = own(r);
      mat.roughness = photo.roughness ?? 1;
      mat.color.set(photo.color ?? '#ffffff');
      if (photo.balance) mat.color.setRGB(...photo.balance);
      const ns = photo.normalScale ?? 1;
      mat.normalScale.set(ns, ns);
      const macro = mat.userData.finishMacro as { finishMacroScale: { value: THREE.Vector4 } } | undefined;
      macro?.finishMacroScale.value.set(tw / 9.7, th / 9.7, tw / 23.3, th / 23.3);
      mat.needsUpdate = true;
      for (const t of old) t?.dispose();
      const i = upgradeQueue.findIndex((j) => j.mat === mat);
      if (i >= 0) upgradeQueue.splice(i, 1);
      for (const l of listeners) l(spec.id);
    })
    .catch(() => {
      if (progressive && spec.res > PREVIEW_RES && !mat.userData.photo) queueUpgrade(spec, mat);
    });
}

// the connection turned out faster than first thought (light tier → standard): swap the photographic
// sets to their sharp pictures in place, one after the other as they arrive
onAssetTier((t) => {
  if (t === 'lite') return;
  for (const [id, mat] of materialCache) {
    const spec = specById.get(id);
    if (spec?.photo && mat.userData.photo) loadPhoto(spec, mat);
  }
});

function queueUpgrade(spec: FinishSpec, mat: THREE.MeshStandardMaterial): void {
  upgradeQueue.push({ spec, mat });
  scheduleUpgrade();
}

// Broad mottling and a darker base course without additional texture fetches.
function facadeTone(mat: THREE.MeshStandardMaterial, plaster: boolean) {
  // (the photographed plaster is blotchier and greyer than a painted wall: less of its contrast, a little lighter)
  const calm = { value: new THREE.Vector2(plaster ? 0.6 : 0, plaster ? 1.14 : 1) };
  mat.customProgramCacheKey = () => 'facade-tone-2';
  mat.onBeforeCompile = (shader) => {
    applyShaderPatches(shader);
    shader.uniforms.facadeCalm = calm;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float facadeTone;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 facadePoint = (modelMatrix * vec4(position, 1.)).xyz;
        float shade = sin(dot(facadePoint, vec3(.71,.47,.32))) * .045 + sin(dot(facadePoint,vec3(.27,.18,-.54))) * .034;
        facadeTone = 1. + shade - .095 * (1. - smoothstep(.0, .65, facadePoint.y));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float facadeTone;\nuniform vec2 facadeCalm;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef USE_MAP
          diffuseColor.rgb *= mix( vec3( 1.0 ), textureLod( map, vMapUv, 12.0 ).rgb / max( sampledDiffuseColor.rgb, vec3( 0.05 ) ), facadeCalm.x ) * facadeCalm.y;
        #endif
        diffuseColor.rgb *= facadeTone;`,
      );
  };
}

function buildMaterial(spec: FinishSpec): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0 });
  const ns = spec.normalScale ?? 1;
  mat.normalScale.set(ns, ns);
  if (spec.envMapIntensity !== undefined) mat.envMapIntensity = spec.envMapIntensity;
  mat.name = spec.id;
  if (spec.facade) facadeTone(mat, spec.photo?.set === 'plaster');
  if (spec.macro) addMacroVariation(mat, spec.tile[0], spec.tile[1], spec.macro);
  if (progressive && spec.res > PREVIEW_RES) {
    applyTextures(spec, mat, PREVIEW_RES);
    // a photographic set replaces the generated textures anyway: generate the full resolution only if
    // the photos cannot be loaded (each generation is a main-thread task of 100-500 ms)
    if (!spec.photo || !hasDom) queueUpgrade(spec, mat);
  } else {
    applyTextures(spec, mat, spec.res);
  }
  loadPhoto(spec, mat);
  return mat;
}

function material(id: string): THREE.MeshStandardMaterial {
  const spec = specById.get(id);
  const hex = spec ? null : paintColor(id);
  // all spellings of one paint color share one material
  const key = spec ? id : hex ? PAINT_PREFIX + hex : '?';
  let mat = materialCache.get(key);
  if (!mat) {
    if (spec) mat = buildMaterial(spec);
    else if (hex) mat = paintMaterial(hex);
    else {
      fallbackDef(id);
      mat = paintMaterial('#cfcfcf');
    }
    materialCache.set(key, mat);
  }
  return mat;
}

function flatSwatch(hex: string): string {
  const c = createCanvas(SWATCH_SIZE, SWATCH_SIZE);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, SWATCH_SIZE, SWATCH_SIZE);
  // faint top-left light so the chip does not look like a hole in the UI
  const g = ctx.createLinearGradient(0, 0, SWATCH_SIZE, SWATCH_SIZE);
  g.addColorStop(0, 'rgba(255,255,255,0.10)');
  g.addColorStop(1, 'rgba(0,0,0,0.06)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SWATCH_SIZE, SWATCH_SIZE);
  return c.toDataURL('image/png');
}

function swatch(id: string): string {
  const spec = specById.get(id);
  const hex = spec ? null : paintColor(id);
  const key = spec ? id : hex ? PAINT_PREFIX + hex : '?';
  let url = swatchCache.get(key);
  if (url) return url;
  if (spec) {
    // generate a low-resolution copy: just enough pixels for the visible crop
    const [tw, th] = spec.tile;
    const show = Math.min(spec.swatchMeters ?? 1.2, tw, th);
    let n = 64;
    while ((n * show) / Math.max(tw, th) < SWATCH_SIZE * 1.2 && n < spec.res) n *= 2;
    const surface = spec.gen(n, tw, th);
    url = surfaceSwatch(surface, show, SWATCH_SIZE, spec.swatchShade ?? 1, spec.rotation ?? 0).toDataURL(
      'image/png',
    );
  } else {
    url = flatSwatch(hex ?? '#cfcfcf');
  }
  swatchCache.set(key, url);
  return url;
}

/** the finish library (see `types.ts`). Materials and swatches are generated lazily and cached. */
export const finishes: FinishLibrary = { list, get, material, swatch };
