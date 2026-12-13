/**
 * Shared vehicle building blocks: materials, wheels, seats, lamps, licence plates and the
 * static-part template cache. Everything here is cached at module level because `build` runs
 * once per placed vehicle.
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit, M, bake, mesh } from '../kit';
import type { WheelPart } from '../types';

/* ------------------------------------------------------------------ caches */

const matCache = new Map<string, THREE.Material>();
function cachedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = matCache.get(key) as T | undefined;
  if (!m) {
    m = make();
    m.name = `vehicle|${key}`;
    matCache.set(key, m);
  }
  return m;
}

const geoCache = new Map<string, unknown>();
/** Memoize a geometry (or a bundle of geometries) under a module-wide key. */
export function memo<T>(key: string, make: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (g === undefined) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

const MAX_STATIC = 96;
const staticCache = new Map<string, THREE.Group>();
/** ms each template took to make (eviction keeps the slow ones) */
const staticCost = new Map<string, number>();
/** a template made faster than this is let go first when the cache is full */
const CHEAP_STATIC_MS = 50;
/**
 * Bake the non-moving parts of a vehicle once per (key) and hand out cheap clones that share
 * geometry and materials.
 */
export function staticPart(key: string, make: () => THREE.Object3D): THREE.Group {
  let tpl = staticCache.get(key);
  if (!tpl) {
    const t0 = performance.now();
    tpl = bake(make(), key);
    tpl.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.Material).userData?.flakes) paintUV(m.geometry);
    });
    if (staticCache.size >= MAX_STATIC) evictStatic();
    staticCache.set(key, tpl);
    staticCost.set(key, performance.now() - t0);
  }
  return tpl.clone(true);
}

/**
 * Make room for one template: the oldest one that is quick to make again. (All the vehicles' own
 * colours alone fill the cache – the walk-mode shader warm-up builds each once – and the detailed cars'
 * bodies take 100–500 ms to lay out: letting the oldest go first had them rebuilt, a hitch, mid-drive.)
 */
function evictStatic(): void {
  let victim: string | undefined;
  for (const k of staticCache.keys()) {
    if ((staticCost.get(k) ?? 0) < CHEAP_STATIC_MS) {
      victim = k;
      break;
    }
  }
  victim ??= staticCache.keys().next().value;
  if (victim === undefined) return;
  staticCache.delete(victim);
  staticCost.delete(victim);
}

/* ------------------------------------------------------------------ materials */

const hasDom = typeof document !== 'undefined';

/** deterministic hash noise 0..1 */
function hash2(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

/** Tangent-space normal map (RGBA8) from a height field h(u, v) in 0..1 sampled on a w x h grid (tiling). */
function normalMapFrom(w: number, h: number, height: (x: number, y: number) => number, strength: number, name: string): THREE.DataTexture {
  const H = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[y * w + x] = height(x, y);
  const data = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => H[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      data[i] = Math.round((-dx / l) * 127.5 + 127.5);
      data[i + 1] = Math.round((-dy / l) * 127.5 + 127.5);
      data[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

let flakeTex: THREE.DataTexture | null | undefined;
/**
 * Metallic flake of the car paint: a fine random normal per texel (the base coat only – the clear coat
 * above it stays mirror-smooth). Paint geometry gets world-scale box UVs (`paintUV`), one texel ≈ 2 mm (mip-mapped to a soft sparkle).
 */
function flakes(): THREE.DataTexture | null {
  if (flakeTex !== undefined) return flakeTex;
  if (!hasDom) return (flakeTex = null);
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const a = hash2(x, y) * Math.PI * 2;
      // (a flat corner: what the unpainted parts of the merged body material sample, see `FLAT_UV`)
      const r = x < 8 && y < 8 ? 0 : Math.sqrt(hash2(x + 17.3, y - 4.1)) * 0.55;
      const nx = Math.cos(a) * r;
      const ny = Math.sin(a) * r;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const i = (y * N + x) * 4;
      data[i] = Math.round(nx * 127.5 + 127.5);
      data[i + 1] = Math.round(ny * 127.5 + 127.5);
      data[i + 2] = Math.round(nz * 127.5 + 127.5);
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.name = 'vehicle|flakes';
  t.needsUpdate = true;
  return (flakeTex = t);
}

/** metres of paint per repeat of the flake texture */
const FLAKE_TILE = 0.3;
/** flake-texture coordinate of its flat corner (no flakes) */
export const FLAT_UV = 4 / 128;

/* ------------------------------------------------------------------ merged body material */

/**
 * Slots of the merged vehicle body material (`VM.body`): one texel each in a small palette texture
 * (colour; clear coat / roughness / metalness), picked by the geometry's `uv`. A whole car body – paint,
 * chrome, rubber, plastics, cabin – is then one mesh with one material: one draw call.
 */
export const PALETTE = ['Paint', 'Paint2', 'Paint3', 'plastic', 'rubber', 'chrome', 'steel', 'brass', 'brushed', 'interior', 'seat', 'softtop', 'white', 'amber', 'marker', 'glass', 'Reverse', 'Headlight', 'Taillight', 'beaconA', 'beaconB', 'red', 'blue', 'yellow', 'lens', 'carbon', 'gunmetal'] as const;
export type PaletteSlot = (typeof PALETTE)[number];
const PALETTE_W = 64;
/** texels after the named slots: free-form looks of one colour set (`VM.body(..., custom)`) */
export const CUSTOM_SLOTS = PALETTE_W - PALETTE.length;
/** `uv.x` of a palette slot, or of custom slot `i` (`uv.y` is 0.5) */
export const paletteU = (slot: PaletteSlot | number): number => ((typeof slot === 'number' ? PALETTE.length + slot : PALETTE.indexOf(slot)) + 0.5) / PALETTE_W;

/** colour, clear coat, roughness, metalness of a palette texel */
export type SlotLook = [string, number, number, number];

/** the look of a plain material as a palette texel (its colour map, if any, is dropped) */
export function lookOfMaterial(mat: THREE.Material): SlotLook {
  const m = mat as THREE.MeshPhysicalMaterial;
  const r2 = (v: number | undefined) => Math.round((v ?? 0) * 100) / 100;
  return [`#${m.color?.getHexString() ?? '808080'}`, r2(m.clearcoat), r2(m.roughness ?? 0.5), r2(m.metalness)];
}

/** the slot that stands in for a material (by its name) when parts with their own materials are merged */
export function slotOfMaterial(mat: THREE.Material | string): PaletteSlot {
  const name = typeof mat === 'string' ? mat : mat.name;
  if ((PALETTE as readonly string[]).includes(name)) return name as PaletteSlot;
  if (name === 'black') return 'plastic';
  if (/^vehicle\|paint\|/.test(name)) return 'Paint';
  if (/fabric|seatLeather|leather/.test(name)) return 'seat';
  if (/cabin|liner/.test(name)) return 'interior';
  if (/chrome|steel|alloy|metal/.test(name)) return 'chrome';
  if (/rubber|tire|tyre/.test(name)) return 'rubber';
  return 'plastic';
}

interface PaletteColors {
  paint: string;
  paint2: string;
  paint3: string;
  seats: string;
}

/** colour, clear coat, roughness, metalness of a slot */
function slotLook(slot: PaletteSlot, c: PaletteColors): SlotLook {
  const paint = (color: string): SlotLook => {
    const solid = solidPaint(color);
    return [color, 1, solid ? 0.34 : 0.4, solid ? 0.12 : 0.5];
  };
  switch (slot) {
    case 'Paint':
      return paint(c.paint);
    case 'Paint2':
      return paint(c.paint2);
    case 'Paint3':
      return paint(c.paint3);
    case 'rubber':
      return ['#19191b', 0, 0.84, 0];
    case 'chrome':
      return ['#e9ecef', 0, 0.08, 1];
    case 'steel':
      return ['#c3c8cd', 0.6, 0.24, 1];
    case 'brass':
      return ['#d4a64a', 0.4, 0.22, 1];
    case 'brushed':
      return ['#c2c6cb', 0, 0.34, 1];
    case 'interior':
      return ['#2a2c30', 0, 0.82, 0];
    case 'seat':
      return [c.seats, 0, 0.6, 0];
    case 'softtop':
      return ['#141516', 0, 0.92, 0];
    case 'white':
      return ['#e8e8e4', 0, 0.36, 0];
    case 'amber':
      return ['#f08a12', 1, 0.14, 0];
    case 'marker':
    case 'Taillight':
      return ['#8e0d14', 1, 0.1, 0.1];
    case 'glass':
      return ['#10171a', 1, 0.04, 0];
    case 'Reverse':
    case 'lens':
      return ['#e9ecef', 1, 0.08, 0.5];
    case 'Headlight':
      return ['#dfe4e8', 1, 0.06, 0.75];
    case 'beaconA':
    case 'red':
      return ['#b3121a', 0.6, 0.3, 0];
    case 'beaconB':
    case 'blue':
      return ['#1f4fa8', 0.6, 0.3, 0];
    case 'yellow':
      return ['#f2c21a', 0.6, 0.35, 0];
    case 'carbon':
      return ['#1c1d21', 1, 0.3, 0.3];
    case 'gunmetal':
      return ['#3b3e44', 0.3, 0.3, 0.85];
    default:
      return ['#16171a', 0, 0.58, 0];
  }
}

/** light or saturated-yellow paints are solid colours (less metal, finer flakes) */
function solidPaint(color: string): boolean {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(color).getHSL(hsl);
  return hsl.l > 0.72 || (hsl.s > 0.6 && hsl.h > 0.1 && hsl.h < 0.2);
}

let flakeTex1: THREE.Texture | null | undefined;
/** the flake normal map read through the second UV set (`uv1`; the first one picks the palette slot) */
function flakes1(): THREE.Texture | null {
  if (flakeTex1 !== undefined) return flakeTex1;
  const f = flakes();
  if (!f) return (flakeTex1 = null);
  const t = f.clone();
  t.channel = 1;
  t.needsUpdate = true;
  return (flakeTex1 = t);
}

const _pv = new THREE.Vector3();
const _pn = new THREE.Vector3();
const _pm = new THREE.Matrix3();

/**
 * `src` as a piece of a merged vehicle mesh: float positions / normals moved by `matrix`, `uv` picking the
 * palette slot (`keepUV`: the source's own UVs instead, e.g. a number plate's texture), `uv1` the flake
 * coordinates (a world-scale box projection on paint, the flat corner elsewhere). Always indexed.
 */
export function paletteGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, slot: PaletteSlot | number, keepUV = false, flaked?: boolean): THREE.BufferGeometry {
  const p = src.getAttribute('position');
  const n = src.getAttribute('normal');
  const srcUV = keepUV ? src.getAttribute('uv') : undefined;
  const count = p.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const uv1 = new Float32Array(count * 2);
  if (matrix) _pm.getNormalMatrix(matrix);
  const u = paletteU(slot);
  const paint = flaked ?? (slot === 'Paint' || slot === 'Paint2' || slot === 'Paint3');
  for (let i = 0; i < count; i++) {
    _pv.fromBufferAttribute(p, i);
    if (matrix) _pv.applyMatrix4(matrix);
    if (n) {
      _pn.fromBufferAttribute(n, i);
      if (matrix) _pn.applyMatrix3(_pm);
      _pn.normalize();
    } else _pn.set(0, 1, 0);
    pos[i * 3] = _pv.x;
    pos[i * 3 + 1] = _pv.y;
    pos[i * 3 + 2] = _pv.z;
    nor[i * 3] = _pn.x;
    nor[i * 3 + 1] = _pn.y;
    nor[i * 3 + 2] = _pn.z;
    if (srcUV) {
      uv[i * 2] = srcUV.getX(i);
      uv[i * 2 + 1] = srcUV.getY(i);
    } else {
      uv[i * 2] = u;
      uv[i * 2 + 1] = 0.5;
    }
    if (paint) {
      const ax = Math.abs(_pn.x);
      const ay = Math.abs(_pn.y);
      const az = Math.abs(_pn.z);
      const [a, b] = ax >= ay && ax >= az ? [_pv.z, _pv.y] : ay >= az ? [_pv.x, _pv.z] : [_pv.x, _pv.y];
      uv1[i * 2] = a / FLAKE_TILE;
      uv1[i * 2 + 1] = b / FLAKE_TILE;
    } else {
      uv1[i * 2] = FLAT_UV;
      uv1[i * 2 + 1] = FLAT_UV;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  const idx = src.index ? Uint32Array.from(src.index.array as ArrayLike<number>) : Uint32Array.from({ length: count }, (_, i) => i);
  if (src.index && src.drawRange.count !== Infinity) {
    // (only the drawn part of the index)
    const end = Math.min(idx.length, src.drawRange.start + src.drawRange.count);
    g.setIndex(new THREE.BufferAttribute(idx.slice(src.drawRange.start, end), 1));
  } else g.setIndex(new THREE.BufferAttribute(idx, 1));
  // a mirroring transform turns the triangles inside out
  if (matrix && matrix.determinant() < 0) {
    const a = g.index!.array as Uint32Array;
    for (let i = 0; i < a.length; i += 3) [a[i + 1], a[i + 2]] = [a[i + 2], a[i + 1]];
  }
  return g;
}

/** Merge pieces made by `paletteGeometry` (null for none). */
export function mergePalette(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const g = list.length === 1 ? list[0] : mergeGeometries(list);
  if (!g) return null;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function paletteTexture(data: Uint8Array, srgb: boolean, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(data, PALETTE_W, 1, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

/**
 * World-scale box-projected UVs for painted geometry (the flake texture needs them): each vertex takes
 * the two coordinates across its dominant normal axis. Replaces any existing `uv`.
 */
export function paintUV(g: THREE.BufferGeometry, matrix?: THREE.Matrix4): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!p || !n) return;
  // positions / normals as placed by `matrix` (quantized models carry their scale in the node transform)
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    w.fromBufferAttribute(n, i);
    if (matrix && nm) {
      v.applyMatrix4(matrix);
      w.applyMatrix3(nm);
    }
    const ax = Math.abs(w.x);
    const ay = Math.abs(w.y);
    const az = Math.abs(w.z);
    const [a, b] = ax >= ay && ax >= az ? [v.z, v.y] : ay >= az ? [v.x, v.z] : [v.x, v.y];
    uv[i * 2] = a / FLAKE_TILE;
    uv[i * 2 + 1] = b / FLAKE_TILE;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

let treadTex: THREE.DataTexture | null | undefined;
/**
 * Tread + sidewall relief of the procedural tyres (lathe UVs: u around the wheel, v across the profile
 * from the inner to the outer bead; the tread is the band around v = 0.5).
 */
function tread(): THREE.DataTexture | null {
  if (treadTex !== undefined) return treadTex;
  if (!hasDom) return (treadTex = null);
  const W = 512;
  const Hh = 128;
  const blocks = 56;
  treadTex = normalMapFrom(
    W,
    Hh,
    (x, y) => {
      const u = x / W;
      const v = y / Hh;
      const d = Math.abs(v - 0.5);
      if (d < 0.1) {
        // tread: two rows of blocks, offset, with a centre groove and diagonal sipes
        const row = v < 0.5 ? 0 : 0.5;
        const k = (u * blocks + row + (v - 0.5) * 2.2) % 1;
        const groove = d < 0.008 ? 0 : 1;
        const gap = k < 0.16 ? 0 : 1;
        const sipe = Math.abs(((u * blocks * 2 + v * 6) % 1) - 0.5) < 0.03 ? 0.6 : 1;
        return groove * gap * sipe;
      }
      if (d < 0.13) return 0.5;
      // sidewall: fine concentric ribs and a band of raised "lettering" dashes
      const rib = Math.sin(v * Hh * 0.9) * 0.08;
      const lettering = d > 0.3 && d < 0.36 && hash2(Math.floor(u * 180), 3) > 0.35 ? 0.35 : 0;
      return 0.4 + rib + lettering;
    },
    6,
    'vehicle|tread',
  );
  return treadTex;
}

function plateTexture(text: string): THREE.CanvasTexture | null {
  if (!hasDom) return null;
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 64;
  const c = cv.getContext('2d');
  if (!c) return null;
  // generic yellow plate with a blue band ("IL"), embossed digits and a thin black rim
  const grad = c.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#ffd83a');
  grad.addColorStop(1, '#efbd14');
  c.fillStyle = grad;
  c.fillRect(0, 0, 256, 64);
  c.fillStyle = '#1d47a6';
  c.fillRect(0, 0, 30, 64);
  c.fillStyle = '#ffffff';
  c.font = '700 13px Arial, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('IL', 15, 50);
  c.strokeStyle = '#ffffff';
  c.lineWidth = 1.5;
  c.strokeRect(8, 10, 14, 22);
  c.strokeStyle = '#1c1c1c';
  c.lineWidth = 4;
  c.strokeRect(2, 2, 252, 60);
  c.font = '900 44px "Arial Narrow", Arial, sans-serif';
  // a soft highlight under the digits reads as stamped metal
  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.fillText(text, 144, 36);
  c.fillStyle = '#141414';
  c.fillText(text, 143, 35);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const VM = {
  /**
   * The merged body material of the photographic vehicles: clear-coat paint with flakes, chrome, rubber,
   * plastics, lenses and the cabin in one material, picked per vertex from a palette (`PALETTE`,
   * `paletteU`; flakes through `uv1`). One per colour set, shared by every vehicle painted alike.
   */
  body(paint: string, seats = '#3e4148', paint2 = paint, paint3 = paint, custom: readonly SlotLook[] = []): THREE.MeshPhysicalMaterial {
    return cachedMat(`body|${paint}|${paint2}|${paint3}|${seats}|${custom.join(';')}`, () => {
      const c = { paint, paint2, paint3, seats };
      const col = new Uint8Array(PALETTE_W * 4);
      const pbr = new Uint8Array(PALETTE_W * 4);
      [...PALETTE.map((slot) => slotLook(slot, c)), ...custom.slice(0, CUSTOM_SLOTS)].forEach(([hex, coat, rough, metal], i) => {
        const h = new THREE.Color(hex).getHex();
        col.set([(h >> 16) & 255, (h >> 8) & 255, h & 255, 255], i * 4);
        pbr.set([Math.round(coat * 255), Math.round(rough * 255), Math.round(metal * 255), 255], i * 4);
      });
      const look = paletteTexture(pbr, false, 'vehicle|palette-pbr');
      const m = new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        map: paletteTexture(col, true, 'vehicle|palette'),
        roughness: 1,
        metalness: 1,
        roughnessMap: look,
        metalnessMap: look,
        clearcoat: 1,
        clearcoatMap: look,
        clearcoatRoughness: 0.035,
        envMapIntensity: 1.25,
        specularIntensity: 0.9,
      });
      const f = flakes1();
      if (f) {
        m.normalMap = f;
        const s = solidPaint(paint) ? 0.06 : 0.14;
        m.normalScale.set(s, s);
      }
      return m;
    });
  },
  /**
   * Automotive paint: a metallic base coat with fine flakes (a noise normal on the base layer only) under a
   * deep, sharp clear coat that mirrors the sky. Light colours get less metal (solid white / yellow paints).
   */
  paint(color: string): THREE.MeshPhysicalMaterial {
    return cachedMat(`paint|${color}`, () => {
      const c = new THREE.Color(color);
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl);
      const solid = hsl.l > 0.72 || (hsl.s > 0.6 && hsl.h > 0.1 && hsl.h < 0.2);
      const map = flakes();
      const m = new THREE.MeshPhysicalMaterial({
        color,
        roughness: solid ? 0.34 : 0.4,
        metalness: solid ? 0.12 : 0.5,
        clearcoat: 1,
        clearcoatRoughness: 0.035,
        envMapIntensity: 1.25,
        specularIntensity: 0.9,
      });
      if (map) {
        m.normalMap = map;
        m.normalScale.set(solid ? 0.06 : 0.14, solid ? 0.06 : 0.14);
      }
      m.userData.flakes = true;
      return m;
    });
  },
  /** Convertible soft top / tonneau: dense black fabric. */
  softtop(): THREE.MeshPhysicalMaterial {
    return cachedMat('softtop', () => new THREE.MeshPhysicalMaterial({ color: '#141516', roughness: 0.92, metalness: 0, sheen: 0.6, sheenRoughness: 0.7, sheenColor: '#3a3d42' }));
  },
  /** Seat upholstery: leather in the `seats` colour. */
  seatLeather(color: string): THREE.MeshPhysicalMaterial {
    // (sheen only, no clear coat: the same shader program as the tyres and the soft top)
    return cachedMat(`seatLeather|${color}`, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.5, metalness: 0, sheen: 0.35, sheenRoughness: 0.45, sheenColor: '#ffffff' }));
  },
  /** Brushed aluminium (lockers, tread plates, ladders). */
  brushed(): THREE.MeshPhysicalMaterial {
    return cachedMat('brushed', () => new THREE.MeshPhysicalMaterial({ color: '#c2c6cb', roughness: 0.34, metalness: 1, envMapIntensity: 1.2 }));
  },
  /** Polished brass fittings (fire engine). */
  brass(): THREE.MeshPhysicalMaterial {
    return cachedMat('brass', () => new THREE.MeshPhysicalMaterial({ color: '#d4a64a', roughness: 0.22, metalness: 1, clearcoat: 0.4, clearcoatRoughness: 0.1 }));
  },
  /** Glossy powder-coated tube / sheet metal (bike frames, tractor panels). */
  enamel(color: string): THREE.MeshPhysicalMaterial {
    return cachedMat(
      `enamel|${color}`,
      () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.36, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.15 }),
    );
  },
  /** Lightly tinted window glass (see-through from both sides, never casts a shadow). */
  glass(): THREE.MeshPhysicalMaterial {
    return M.glass('#a9c6cd', 0.34);
  },
  /** Procedural tyre: rubber with a tread pattern and sidewall ribs (lathe UVs, see `tread`). */
  tire(): THREE.MeshStandardMaterial {
    return cachedMat('tire', () => {
      const m = new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.86, metalness: 0 });
      const t = tread();
      if (t) {
        m.normalMap = t;
        m.normalScale.set(1, 1);
      }
      return m;
    });
  },
  /** Unpainted black plastic: bumpers, cladding, wheel wells, trims. */
  trim(): THREE.MeshStandardMaterial {
    return cachedMat('trim', () => new THREE.MeshStandardMaterial({ color: '#232427', roughness: 0.62, metalness: 0 }));
  },
  /** Cabin lining (door cards, headliner). */
  liner(color: string = '#6f7278'): THREE.MeshStandardMaterial {
    return cachedMat(`liner|${color}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }));
  },
  cabin(color: string = '#3b3e45'): THREE.MeshStandardMaterial {
    return cachedMat(`cabin|${color}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 }));
  },
  alloy(): THREE.MeshStandardMaterial {
    return M.metal('#c9ccd0', 0.32, 0.9);
  },
  /** Clear head-lamp lens that glows softly. */
  lamp(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'lamp',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#f4f6f8',
          emissive: '#fff3cf',
          emissiveIntensity: 0.55,
          roughness: 0.08,
          metalness: 0,
          clearcoat: 1,
          clearcoatRoughness: 0.03,
        }),
    );
  },
  tail(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'tail',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#b3121a',
          emissive: '#ff1a1a',
          emissiveIntensity: 0.4,
          roughness: 0.12,
          metalness: 0,
          clearcoat: 1,
          clearcoatRoughness: 0.04,
        }),
    );
  },
  /**
   * Head-lamp unit of the photographic models: chrome reflector behind a clear lens. Its glow is driven
   * per frame by `lampsAt` (on after dusk).
   */
  headUnit(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'headUnit',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#dfe4e8',
          emissive: '#fff1d2',
          emissiveIntensity: 0.04,
          roughness: 0.06,
          metalness: 0.75,
          clearcoat: 1,
          clearcoatRoughness: 0.02,
        }),
    );
  },
  /** Red tail-lamp lens of the photographic models (cloned per car: it lights up when the car brakes). */
  tailUnit(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'tailUnit',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#8e0d14',
          emissive: '#ff1612',
          emissiveIntensity: 0.08,
          roughness: 0.1,
          metalness: 0.1,
          clearcoat: 1,
          clearcoatRoughness: 0.03,
        }),
    );
  },
  /** Clear reversing-lamp lens (cloned per vehicle: it lights up white when the vehicle backs up). */
  reverseUnit(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'reverseUnit',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#e9ecef',
          emissive: '#f4f7ff',
          emissiveIntensity: 0.02,
          roughness: 0.08,
          metalness: 0.5,
          clearcoat: 1,
          clearcoatRoughness: 0.03,
        }),
    );
  },
  /** Dark, reflective car glass: the cabin shows through, the sky reflects on it. */
  carGlass(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'carGlass',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#1f3036',
          roughness: 0.015,
          metalness: 0,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          side: THREE.DoubleSide,
          envMapIntensity: 2.4,
          specularIntensity: 1,
          ior: 1.52,
          clearcoat: 1,
          clearcoatRoughness: 0,
        }),
    );
  },
  /** Bright polished trim (grille bars, window surrounds, wheels of the photographic models). */
  chrome(): THREE.MeshPhysicalMaterial {
    return cachedMat('chrome', () => new THREE.MeshPhysicalMaterial({ color: '#e9ecef', roughness: 0.08, metalness: 1, envMapIntensity: 1.4 }));
  },
  /** Machined alloy wheel: bright metal with a lacquer coat. */
  wheelAlloy(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'wheelAlloy',
      () => new THREE.MeshPhysicalMaterial({ color: '#c3c8cd', roughness: 0.24, metalness: 1, clearcoat: 0.6, clearcoatRoughness: 0.08 }),
    );
  },
  /** Textured black plastic of bumpers, mirror feet, grilles. */
  plastic(): THREE.MeshStandardMaterial {
    return cachedMat('plastic', () => new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.58, metalness: 0 }));
  },
  /** Tyre rubber with a slight sheen. */
  rubber(): THREE.MeshPhysicalMaterial {
    return cachedMat('rubber', () => new THREE.MeshPhysicalMaterial({ color: '#19191b', roughness: 0.84, metalness: 0, sheen: 0.3, sheenRoughness: 0.55, sheenColor: '#5a5e63' }));
  },
  amber(): THREE.MeshPhysicalMaterial {
    return cachedMat(
      'amber',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#f08a12',
          emissive: '#ff8a00',
          emissiveIntensity: 0.35,
          roughness: 0.14,
          metalness: 0,
          clearcoat: 1,
          clearcoatRoughness: 0.05,
        }),
    );
  },
  /** Yellow number plate with made-up digits. */
  plate(text: string): THREE.MeshStandardMaterial {
    return cachedMat(`plate|${text}`, () => {
      const map = plateTexture(text);
      return new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : '#f4c81e', map, roughness: 0.5, metalness: 0 });
    });
  },
};

/* ------------------------------------------------------------------ geometry helpers */

/** Surface of revolution around the X axis from [radius, axial] pairs (+axial = +X). */
export function latheX(profile: Array<[number, number]>, seg = 24): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    profile.map(([r, a]) => new THREE.Vector2(Math.max(0, r), a)),
    seg,
  );
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** Cylinder whose axis is X, centered on the origin. */
export function cylX(r: number, len: number, seg = 16, rEnd: number = r): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rEnd, r, len, seg);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** Merge geometries after reducing them to position / normal / uv. */
export function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const clean = geos.map((src) => {
    const g = src.index ? src.toNonIndexed() : src.clone();
    for (const key of Object.keys(g.attributes)) if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    return g;
  });
  const out = mergeGeometries(clean, false) ?? new THREE.BufferGeometry();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Ring sector in the YZ plane (centered on the X axis), extruded along X: mudguards, fenders. */
export function arcBandGeo(rIn: number, rOut: number, a0: number, a1: number, width: number, seg = 16): THREE.BufferGeometry {
  // angle measured from +Z towards +Y
  const s = new THREE.Shape();
  for (let i = 0; i <= seg; i++) {
    const a = a0 + ((a1 - a0) * i) / seg;
    const x = Math.cos(a) * rOut;
    const y = Math.sin(a) * rOut;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  for (let i = seg; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / seg;
    s.lineTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -width / 2);
  // shape x -> world z, shape y -> world y, extrusion -> world x (a proper rotation, winding is kept)
  g.rotateY(-Math.PI / 2);
  return toCreasedNormals(g, 0.7);
}

/* ------------------------------------------------------------------ road wheels */

export interface WheelSpec {
  /** outer tire radius */
  r: number;
  /** tire width */
  w: number;
  /** rim radius */
  rimR: number;
  style: 'alloy5' | 'alloy10' | 'steel';
}

/** Tire + rim geometry, axle along X, outer face towards +X, centered on the axle. */
export function wheelGeos(s: WheelSpec): { tire: THREE.BufferGeometry; rim: THREE.BufferGeometry } {
  return memo(`wheel|${s.r}|${s.w}|${s.rimR}|${s.style}`, () => {
    const hw = s.w / 2;
    const { r, rimR } = s;
    const mid = (r + rimR) / 2;
    const prof: Array<[number, number]> = [
      [rimR, -hw * 0.8],
      [rimR + 0.012, -hw * 0.97],
      [mid, -hw],
      [r - 0.03, -hw * 0.96],
      [r - 0.009, -hw * 0.82],
      [r, -hw * 0.64],
    ];
    prof.push([r, hw * 0.64], [r - 0.009, hw * 0.82], [r - 0.03, hw * 0.96], [mid, hw], [rimR + 0.012, hw * 0.97], [rimR, hw * 0.8]);
    const tireParts: THREE.BufferGeometry[] = [latheX(prof, 24)];
    // dark brake / drum behind the spokes and a closing disc on the inner side
    const back = new THREE.CircleGeometry(rimR - 0.01, 18);
    back.rotateY(Math.PI / 2);
    back.translate(hw * 0.12, 0, 0);
    const inner = new THREE.CircleGeometry(rimR + 0.004, 18);
    inner.rotateY(-Math.PI / 2);
    inner.translate(-hw * 0.8, 0, 0);
    tireParts.push(back, inner);

    const rimParts: THREE.BufferGeometry[] = [];
    const face = hw * 0.66;
    if (s.style === 'steel') {
      rimParts.push(
        latheX(
          [
            [rimR + 0.004, hw * 0.84],
            [rimR - 0.012, hw * 0.8],
            [rimR - 0.03, hw * 0.3],
            [rimR * 0.6, hw * 0.22],
            [rimR * 0.46, hw * 0.52],
            [rimR * 0.22, hw * 0.56],
            [0, hw * 0.56],
          ],
          24,
        ),
      );
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const nut = cylX(0.014, 0.024, 6);
        nut.translate(hw * 0.56, Math.cos(a) * rimR * 0.34, Math.sin(a) * rimR * 0.34);
        rimParts.push(nut);
      }
      const cap = cylX(rimR * 0.16, 0.04, 16, rimR * 0.12);
      cap.translate(hw * 0.58, 0, 0);
      rimParts.push(cap);
    } else {
      // barrel with a bright lip
      rimParts.push(
        latheX(
          [
            [rimR + 0.005, hw * 0.83],
            [rimR - 0.006, hw * 0.8],
            [rimR - 0.016, hw * 0.7],
            [rimR - 0.022, hw * 0.14],
          ],
          24,
        ),
      );
      const hubR = Math.min(0.062, rimR * 0.3);
      const n = 5;
      for (let i = 0; i < n; i++) {
        const base = (i / n) * Math.PI * 2;
        const variants = s.style === 'alloy10' ? [-0.2, 0.2] : [0];
        for (const off of variants) {
          const len = rimR - 0.012 - hubR * 0.5;
          const wid = s.style === 'alloy10' ? 0.026 : 0.058;
          const sp = new THREE.BoxGeometry(0.022, len, wid);
          // taper the spoke towards the rim and lean it inwards a little
          const p = sp.getAttribute('position') as THREE.BufferAttribute;
          for (let k = 0; k < p.count; k++) {
            const t = p.getY(k) / len + 0.5;
            p.setZ(k, p.getZ(k) * (1.25 - 0.5 * t));
            p.setX(k, p.getX(k) - t * 0.012);
          }
          sp.translate(face, hubR * 0.5 + len / 2, 0);
          if (off) {
            // splay pairs: both start near the hub centre line and spread towards the rim
            sp.translate(0, -hubR * 0.5, 0);
            sp.rotateX(off);
            sp.translate(0, hubR * 0.5 * Math.cos(off), 0);
          }
          sp.rotateX(base);
          sp.computeVertexNormals();
          rimParts.push(sp);
        }
      }
      const hub = cylX(hubR, 0.03, 14, hubR * 0.8);
      hub.translate(face + 0.004, 0, 0);
      rimParts.push(hub);
      const cap = cylX(hubR * 0.5, 0.016, 10, hubR * 0.4);
      cap.translate(face + 0.024, 0, 0);
      rimParts.push(cap);
    }
    return { tire: merge(tireParts), rim: merge(rimParts) };
  });
}

/** A spin node (axle-centered group) holding a tire and a rim. `side` = +1 for wheels on the +X side. */
export function roadWheel(s: WheelSpec, side: 1 | -1, rimMat: THREE.Material): THREE.Group {
  const { tire, rim } = wheelGeos(s);
  const spin = new THREE.Group();
  const t = mesh(tire, VM.tire());
  const r = mesh(rim, rimMat);
  if (side < 0) {
    t.rotation.y = Math.PI;
    r.rotation.y = Math.PI;
  }
  spin.add(t, r);
  return spin;
}

/**
 * Attach a spin node to the vehicle root at the axle position; steerable wheels get a yaw pivot
 * on the king-pin axis. Returns the WheelPart entry.
 */
export function mountWheel(root: THREE.Object3D, spin: THREE.Object3D, radius: number, x: number, z: number, steer: boolean): WheelPart {
  if (steer) {
    const pivot = new THREE.Group();
    pivot.name = 'steer';
    pivot.position.set(x, radius, z);
    pivot.add(spin);
    root.add(pivot);
    return { spin, radius, steer: pivot };
  }
  spin.position.set(x, radius, z);
  root.add(spin);
  return { spin, radius };
}

/* ------------------------------------------------------------------ cabin parts */

/**
 * Car seat. (x, z) is where the sitter's hips go, `seatY` the height of the sitting surface.
 * Nothing reaches in front of the backrest plane or above the cushion, so a seated figure fits.
 */
export function carSeat(k: Kit, x: number, z: number, seatY: number, mat: THREE.Material, w = 0.46, baseTo = seatY - 0.3, headrest = true): void {
  k.rbox(w, 0.12, 0.5, 0.04, mat, x, seatY - 0.12, z + 0.08, 1);
  const back = k.rbox(w, 0.6, 0.1, 0.04, mat, x, seatY - 0.04, z - 0.21, 1);
  back.rotation.x = -0.13;
  if (headrest) {
    k.rbox(0.25, 0.17, 0.085, 0.035, mat, x, seatY + 0.6, z - 0.3, 1);
    k.box(0.03, 0.08, 0.02, VM.cabin('#2a2c31'), x, seatY + 0.53, z - 0.285);
  }
  if (baseTo < seatY - 0.13) k.box(w * 0.8, seatY - 0.12 - baseTo, 0.36, VM.cabin('#2a2c31'), x, baseTo, z + 0.06);
}

/**
 * Steering wheel on a column. (x, z) = the driver's hip position, seatY = seat surface; the wheel
 * sits clear of the driver's knees and hands. `tilt` = lean of the wheel plane from vertical.
 */
export function steeringWheel(k: Kit, x: number, z: number, seatY: number, tilt = 0.42, radius = 0.165, columnLen = 0.3, dz = 0.5, dy = 0.45): void {
  const g = new THREE.Group();
  const dark = VM.cabin('#2a2c31');
  const ring = mesh(new THREE.TorusGeometry(radius, 0.014, 6, 20), dark);
  g.add(ring);
  for (const a of [Math.PI / 2 + 0.0, Math.PI * 1.17, Math.PI * 1.83]) {
    const sp = mesh(new THREE.BoxGeometry(0.03, radius, 0.012), dark);
    sp.position.set((Math.cos(a) * radius) / 2, (Math.sin(a) * radius) / 2, 0);
    sp.rotation.z = a - Math.PI / 2;
    g.add(sp);
  }
  const hub = mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.04, 16).rotateX(Math.PI / 2), dark);
  hub.position.z = 0.005;
  g.add(hub);
  const col = mesh(new THREE.CylinderGeometry(0.024, 0.028, columnLen, 10).rotateX(Math.PI / 2), dark);
  col.position.z = columnLen / 2 + 0.02;
  g.add(col);
  // wheel plane faces the driver (-Z) and leans back at the top
  g.rotation.x = tilt;
  k.add(g, x, seatY + dy, z + dz);
}

/** Dome-shaped lamp lens lying on a surface whose outward normal is `dir` ('front' = +Z, 'rear' = -Z). */
export function lens(k: Kit, mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, bulge: number, dir: 'front' | 'rear', yaw = 0): THREE.Mesh {
  const g = memo('lensDome', () => new THREE.SphereGeometry(0.5, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2));
  const m = mesh(g, mat);
  m.scale.set(w, h, bulge * 2);
  m.position.set(x, y, z);
  m.rotation.y = (dir === 'front' ? 0 : Math.PI) + yaw;
  k.g.add(m);
  return m;
}

/** Number plate: thin panel facing +Z ('front') or -Z ('rear'). */
export function plate(k: Kit, text: string, y: number, z: number, dir: 'front' | 'rear', w = 0.46, h = 0.105): void {
  const g = new THREE.PlaneGeometry(w, h);
  const m = mesh(g, VM.plate(text));
  m.position.set(0, y, z + (dir === 'front' ? 0.006 : -0.006));
  if (dir === 'rear') m.rotation.y = Math.PI;
  k.g.add(m);
  const b = k.box(w + 0.02, h + 0.02, 0.01, VM.trim(), 0, y - h / 2 - 0.01, z);
  b.castShadow = false;
}
