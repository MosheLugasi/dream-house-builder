/**
 * Assembles a realistic character for a look from the MakeHuman-based data (`data.ts`): the body (with the
 * parts under the clothes left out), eyes, eyelashes, clothes cut out of the body's surface and the "skirt"
 * helper shell (hems on exact iso-lines, smoothed fabric that hangs from the chest instead of clinging to the
 * waist, rolled edges), shoes with soles, and the procedural hair and accessories fitted to the realistic head.
 * Three levels of detail share one set of vertices.
 *
 * `buildHumanArrays` is pure (plain typed arrays out: it runs in a worker, see `worker.ts`); `HumanBuild`s are
 * cached per body / build / face / styles and reference counted on the main thread.
 */
import * as THREE from 'three';
import type { BodyType, BottomStyle, CharacterLook, ShoeStyle, TopStyle } from '../../characterTypes';
import { B, Builder, SLOTS, type W, clamp01, lerp, smooth } from '../builder';
import { buildBackpack, buildHoodieExtras } from '../body';
import { type HairInfo, buildHair } from '../hair';
import { SLEEVE, skirtHemY } from '../modesty';
import { FACE_COUNT, shoeStyleOf } from '../options';
import { HEAD_ZC, buildCap, buildGlasses, buildHat, buildHeadscarf, buildKippah, capLineY, hatLineY, type HeadCtx } from '../head';
import { type Spec, specOf } from '../spec';
import type { BuildName, HumanData, MeasuredSpec, PartName } from './data';
import type { HairProxy, HairProxyName } from './hairData';
import { type PartGeometry, type V3, WMesh, type WVert, addRims, boundaryEdges, cutMesh, mixWeights, toGeometry } from './mesh';

/** A built body as plain data (what the worker sends back). */
export interface HumanArrays {
  key: string;
  spec: Spec;
  measured: MeasuredSpec;
  rest: Float32Array;
  parents: Int8Array;
  eyeHeight: number;
  lidTravel: number;
  hair: HairInfo;
  /** material key of every material index (`human/materials.ts`) */
  mats: string[];
  attrs: { position: Float32Array; normal: Float32Array; uv: Float32Array; skinIndex: Uint8Array; skinWeight: Uint8Array; color?: Float32Array };
  /** per level of detail: the index and its groups as [start, count, material index] triples */
  levels: { index: Uint16Array | Uint32Array; groups: number[] }[];
  /** triangles per level of detail */
  triangles: number[];
}

export interface HumanBuild extends Omit<HumanArrays, 'attrs' | 'levels'> {
  realistic: true;
  /** one geometry per level of detail (finest first), all sharing one set of attributes */
  lods: THREE.BufferGeometry[];
  refs: number;
}

/** The typed arrays of a build (to transfer them from a worker without copying). */
export function transferables(a: HumanArrays): ArrayBuffer[] {
  const list = [...Object.values(a.attrs), ...a.levels.map((l) => l.index), a.rest, a.parents];
  return [...new Set(list.filter((x): x is NonNullable<typeof x> => !!x).map((x) => x.buffer as ArrayBuffer))];
}

/** Geometries over a build's arrays (one per level, sharing the attributes). */
export function fromArrays(a: HumanArrays): HumanBuild {
  const H = a.measured.H;
  const attrs: Record<string, THREE.BufferAttribute> = {
    position: new THREE.BufferAttribute(a.attrs.position, 3),
    normal: new THREE.BufferAttribute(a.attrs.normal, 3),
    uv: new THREE.BufferAttribute(a.attrs.uv, 2),
    skinIndex: new THREE.BufferAttribute(a.attrs.skinIndex, 4),
    skinWeight: new THREE.BufferAttribute(a.attrs.skinWeight, 4, true),
  };
  if (a.attrs.color) attrs.color = new THREE.BufferAttribute(a.attrs.color, 3);
  const lods = a.levels.map((l) => {
    const geo = new THREE.BufferGeometry();
    for (const [k, at] of Object.entries(attrs)) geo.setAttribute(k, at);
    geo.setIndex(new THREE.BufferAttribute(l.index, 1));
    for (let i = 0; i < l.groups.length; i += 3) geo.addGroup(l.groups[i], l.groups[i + 1], l.groups[i + 2]);
    // generous static bounds (the pose changes every frame; lying down is as long as the body is tall)
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, H * 0.5, 0), H * 1.15);
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(-H, -0.2, -H), new THREE.Vector3(H, H * 1.3, H));
    return geo;
  });
  const { attrs: _a, levels: _l, ...meta } = a;
  return { ...meta, realistic: true, lods, refs: 0 };
}

const BUILDS: BuildName[] = ['regular', 'slim', 'heavy', 'athletic'];
export const buildOf = (l: CharacterLook): BuildName => (l.build && BUILDS.includes(l.build) ? l.build : 'regular');
export const faceOf = (l: CharacterLook): number => (typeof l.face === 'number' && Number.isFinite(l.face) ? Math.max(0, Math.min(FACE_COUNT - 1, Math.round(l.face))) : 0);

export const humanKey = (l: CharacterLook) =>
  [l.body, buildOf(l), faceOf(l), l.hairStyle, l.topStyle, l.topStyle === 'dress' ? '-' : l.bottomStyle, l.accessory, shoeStyleOf(l)].join('|');

const cache = new Map<string, HumanBuild>();

/** The look's body is built already (acquiring it is cheap). */
export const humanCached = (look: CharacterLook): boolean => cache.has(humanKey(look));

/** Build (synchronously, if not cached) and hold a body. */
export function acquireHuman(data: HumanData, look: CharacterLook): HumanBuild {
  const key = humanKey(look);
  let hit = cache.get(key);
  if (!hit) {
    hit = fromArrays(buildHumanArrays(data, look));
    cache.set(key, hit);
  }
  return hold(hit);
}

/** Hold a body that is built already (null when it is not). */
export function acquireCachedHuman(look: CharacterLook): HumanBuild | null {
  const hit = cache.get(humanKey(look));
  return hit ? hold(hit) : null;
}

/** Add a body built elsewhere (the worker) to the cache. */
export function addHuman(a: HumanArrays): void {
  if (!cache.has(a.key)) {
    const h = fromArrays(a);
    cache.set(a.key, h);
    // not held by anyone yet: it may be evicted like a released one
    idle.push(h);
    trimIdle();
  }
}

function hold(hit: HumanBuild): HumanBuild {
  const i = idle.indexOf(hit);
  if (i >= 0) idle.splice(i, 1);
  hit.refs++;
  return hit;
}

/** unused builds kept for a while (characters come and go: neighbours, passers-by), oldest first */
const idle: HumanBuild[] = [];
const IDLE_KEEP = 10;

export function releaseHuman(h: HumanBuild): void {
  if (--h.refs > 0) return;
  idle.push(h);
  trimIdle();
}

function trimIdle(): void {
  while (idle.length > IDLE_KEEP) {
    const old = idle.shift()!;
    if (old.refs > 0) continue;
    for (const g of old.lods) g.dispose();
    cache.delete(old.key);
  }
}

// ---- per-variant vertex data -------------------------------------------------------------------------------------

interface Variant {
  pos: Float32Array;
  nrm: Float32Array;
  /** the body's vertices (shared, never mutated: garments replace `p` / `n` / `uv` instead of writing into them) */
  skin?: WVert[];
  head?: HeadTable;
}
const variants = new Map<string, Variant>();

function variantOf(data: HumanData, body: BodyType, build: BuildName, face: number): Variant {
  const key = `${body}|${build}|${face}`;
  let v = variants.get(key);
  if (v) {
    // most recently used last
    variants.delete(key);
    variants.set(key, v);
    return v;
  }
  const pos = data.pool(body, build, face);
  const nrm = new Float32Array(pos.length);
  // smooth normals per pool vertex (every part's own surface; parts do not share pool vertices)
  for (const part of Object.values(data.parts)) {
    const t = part.lods[0];
    for (let i = 0; i < t.length; i += 3) {
      const a = part.pool[t[i]] * 3;
      const b = part.pool[t[i + 1]] * 3;
      const c = part.pool[t[i + 2]] * 3;
      const e1x = pos[b] - pos[a];
      const e1y = pos[b + 1] - pos[a + 1];
      const e1z = pos[b + 2] - pos[a + 2];
      const e2x = pos[c] - pos[a];
      const e2y = pos[c + 1] - pos[a + 1];
      const e2z = pos[c + 2] - pos[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      nrm[a] += nx;
      nrm[a + 1] += ny;
      nrm[a + 2] += nz;
      nrm[b] += nx;
      nrm[b + 1] += ny;
      nrm[b + 2] += nz;
      nrm[c] += nx;
      nrm[c + 1] += ny;
      nrm[c + 2] += nz;
    }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
    nrm[i] /= l;
    nrm[i + 1] /= l;
    nrm[i + 2] /= l;
  }
  v = { pos, nrm };
  variants.set(key, v);
  while (variants.size > 12) variants.delete(variants.keys().next().value!);
  return v;
}

// ---- helpers ---------------------------------------------------------------------------------------------------------

const ARM = new Set<number>([B.armL, B.armR, B.elbowL, B.elbowR, B.foreL, B.foreR, B.handL, B.handR, B.fingL, B.fingR]);
const LEG = new Set<number>([B.thighL, B.thighR, B.kneeL, B.kneeR, B.shinL, B.shinR, B.footL, B.footR, B.toeL, B.toeR]);
const HEAD = new Set<number>([B.head, B.lid, B.hairA, B.hairB]);
const FOOT = new Set<number>([B.footL, B.footR, B.toeL, B.toeR]);

function partVerts(data: HumanData, v: Variant, name: PartName): WVert[] {
  const part = data.parts[name];
  const out: WVert[] = [];
  for (let i = 0; i < part.verts; i++) {
    const p = part.pool[i];
    out.push({
      p: [v.pos[p * 3], v.pos[p * 3 + 1], v.pos[p * 3 + 2]],
      n: [v.nrm[p * 3], v.nrm[p * 3 + 1], v.nrm[p * 3 + 2]],
      uv: [part.uv[i * 2] / 65535, part.uv[i * 2 + 1] / 65535],
      si: [data.skinIndex[p * 4], data.skinIndex[p * 4 + 1], data.skinIndex[p * 4 + 2], data.skinIndex[p * 4 + 3]],
      sw: [data.skinWeight[p * 4] / 255, data.skinWeight[p * 4 + 1] / 255, data.skinWeight[p * 4 + 2] / 255, data.skinWeight[p * 4 + 3] / 255],
      key: p,
    });
  }
  return out;
}

const shareOf = (v: WVert, set: Set<number>) => {
  let s = 0;
  for (let k = 0; k < 4; k++) if (set.has(v.si[k])) s += v.sw[k];
  return s;
};
/** arm / leg weight of every pool vertex (fields are evaluated over all body vertices several times) */
let shareCache: { arm: Float32Array; leg: Float32Array; head: Float32Array } | null = null;
let shareData: HumanData | null = null;
const share = (v: WVert, set: Set<number>) => {
  if (v.key < 0 || !shareCache) return shareOf(v, set);
  return set === ARM ? shareCache.arm[v.key] : set === LEG ? shareCache.leg[v.key] : set === HEAD ? shareCache.head[v.key] : shareOf(v, set);
};
function prepareShares(data: HumanData): void {
  if (shareData === data) return;
  shareData = data;
  const n = data.poolSize;
  const arm = new Float32Array(n);
  const leg = new Float32Array(n);
  const head = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    for (let k = 0; k < 4; k++) {
      const b = data.skinIndex[p * 4 + k];
      const w = data.skinWeight[p * 4 + k] / 255;
      if (ARM.has(b)) arm[p] += w;
      else if (LEG.has(b)) leg[p] += w;
      else if (HEAD.has(b)) head[p] += w;
    }
  }
  shareCache = { arm, leg, head };
}

/** Everything the garment rules need about the body. */
interface Ctx {
  s: MeasuredSpec;
  k: number;
  rest: Float32Array;
  neckZ: number;
  wristY: number;
  waistY: number;
  /** the height of the shoes' top over the ankle (sneakers: lower under trousers, so the hem covers it; flats: under
   * the ankle bone; sandals: no cut) */
  shoeH: number;
  shoe: ShoeStyle;
  /** the top of the socks (knee socks / tights under a long skirt or a dress) */
  sockTop: number;
}

// ---- garments: scalar fields over the tights (> 0 = covered) ---------------------------------------------------

type Field = (v: WVert) => number;

/** where a top's hem hangs (below the cut at `topCutY`, the tube of `extrudeHem`) */
const topHemY = (style: TopStyle, c: Ctx) => (style === 'hoodie' ? c.s.hipY - 0.07 * c.k : style === 'dress' ? c.waistY - 0.04 * c.k : c.s.hipY - 0.055 * c.k);
/** where the body-shaped part of a top ends (a ring around the pelvis, above the legs) */
const topCutY = (style: TopStyle, c: Ctx) => (style === 'dress' ? topHemY(style, c) : c.s.hipY + 0.02 * c.k);

/**
 * The neckline: closed at the base of the neck, front and back, for every top (modest: no neckline). Positive where
 * covered, in meters.
 */
function neckField(style: TopStyle, c: Ctx): (v: WVert) => number {
  const { s, k } = c;
  // A ring around the base of the neck, a little higher in front than at the back; at the sides the shoulders slope up
  // to the neck far out, so everything wider than the neck stays covered (below a cap under the jaw). (A cylinder around
  // the neck joint made the collar climb the sides of the neck and dip into a notch at the throat: the neck leans
  // forward and is wider than deep.)
  const rise = c.rest[B.neck * 3 + 1] - s.shoulderY + (style === 'hoodie' ? 0.006 * k : 0);
  const halfWidth = 1.45 * s.r.neck + (style === 'hoodie' ? 0.004 * k : 0);
  const cap = s.shoulderY + rise + 0.025 * k;
  return (v) => {
    const [x, y, z] = v.p;
    const cos = (z - c.neckZ) / (Math.hypot(x, z - c.neckZ) || 1);
    const a = s.shoulderY + rise * (0.83 + 0.1 * cos) - y;
    const b = Math.abs(x) - halfWidth;
    // (a rounded max: the collar curves up the side of the neck instead of turning a corner)
    return Math.min((a + b + Math.hypot(a - b, 0.02 * k)) / 2, cap - y);
  };
}

function topField(style: TopStyle, c: Ctx): Field {
  const { s, k } = c;
  const hemY = topCutY(style, c);
  // (the blouse: sleeves to below the elbow; the dress: three-quarter sleeves)
  const elbowY = c.rest[B.elbowL * 3 + 1];
  const sleeveY = sleeveEndY(style, s, elbowY, c.wristY, k);
  const neck = neckField(style, c);
  return (v) => {
    // (continuous everywhere near the hem: a jump to -1 there would move the cut off its line)
    const y = v.p[1];
    const n = neck(v);
    // (the ring is below the jaw: the throat, partly weighted to the head, is cut by it like the rest of the neck)
    if (share(v, ARM) > 0.5) return Math.min(y - sleeveY, n);
    return Math.min(y - hemY, n);
  };
}

/** Where a top's sleeve ends (rest pose, height). */
export function sleeveEndY(style: TopStyle, s: Pick<MeasuredSpec, 'shoulderY' | 'upperArm'>, elbowY: number, wristY: number, k: number): number {
  if (style === 'tshirt') return s.shoulderY - 0.52 * s.upperArm;
  if (style === 'blouse') return lerp(elbowY, wristY, SLEEVE.blouse);
  if (style === 'dress') return lerp(elbowY, wristY, SLEEVE.dress);
  return wristY + 0.025 * k;
}

/** `overY`: the top's hem: the lower garment ends a little above it (no two layers fighting). */
function bottomField(style: BottomStyle | 'briefs', c: Ctx, overY: number | null = null): Field {
  const { s, k } = c;
  const under = (v: WVert, f: number) => (overY !== null ? Math.min(f, overY + 0.03 * k - v.p[1]) : f);
  const cuffY = style === 'pants' ? s.ankleY + 0.02 * k : style === 'shorts' ? s.kneeY + (s.child ? 0.055 : 0.07) * k : s.hipY - 0.075 * k;
  return (v) => {
    if (share(v, ARM) > 0.5) return -1;
    const y = v.p[1];
    const front = smooth(-0.02 * k, 0.05 * k, v.p[2]);
    const w = c.waistY - 0.012 * k * front - y;
    if (share(v, LEG) > 0.5 || y < s.hipY - 0.03 * k) return under(v, Math.min(w, y - cuffY));
    return under(v, w);
  };
}

/**
 * Skin weights of a long skirt: the hips at the waistband, then the thighs (blended across a wide band at the front
 * and the back, so a stride stretches the panel between the legs smoothly instead of folding it), below the knee
 * half the shins: it hangs down over the knees when seated and trails the legs only half way when walking.
 */
function skirtWeights(w: WVert, s: MeasuredSpec, waistY: number, k: number): void {
  const y = w.p[1];
  const legW = smooth(waistY - 0.02 * k, s.hipY - 0.12 * k, y);
  const shinW = 0.5 * smooth(s.kneeY + 0.04 * k, s.kneeY - 0.12 * k, y);
  const sl = smooth(-0.07 * k, 0.07 * k, w.p[0]);
  const thigh = legW * (1 - shinW);
  const shin = legW * shinW;
  const list: [number, number][] = [
    [B.hips, 1 - legW],
    [B.thighL, thigh * sl],
    [B.thighR, thigh * (1 - sl)],
    [B.shinL, shin * sl],
    [B.shinR, shin * (1 - sl)],
  ];
  const top = list.filter((e) => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((a, e) => a + e[1], 0) || 1;
  w.si = [0, 0, 0, 0];
  w.sw = [0, 0, 0, 0];
  top.forEach(([bone, x], i) => {
    w.si[i] = bone;
    w.sw[i] = x / sum;
  });
}

/** where the skin is cut for the shoes: level, above the instep (the leg is a simple oval there) */
const shoeTop = (c: Ctx, _v: WVert) => (c.shoe === 'sandals' ? -1 : c.s.ankleY + c.shoeH * c.k);

function shoeField(c: Ctx): Field {
  // (sandals: the feet stay, the sandal is built over them)
  return (v) => (c.shoe !== 'sandals' && share(v, LEG) > 0.5 ? shoeTop(c, v) - v.p[1] : -1);
}

function sockField(c: Ctx): Field {
  return (v) => (share(v, LEG) > 0.5 ? Math.min(v.p[1] - shoeTop(c, v) + 0.006 * c.k, c.sockTop - v.p[1]) : -1);
}

/** Push the fabric outwards along its normals. */
function inflate(m: WMesh, off: (v: WVert) => number): void {
  for (const v of m.v) {
    const o = off(v);
    v.p = [v.p[0] + v.n[0] * o, v.p[1] + v.n[1] * o, v.p[2] + v.n[2] * o];
  }
}

/**
 * Loose fabric hangs: around a vertical axis, a vertex below `fromY` is pushed out towards the largest radius
 * found above it (within `[toY, fromY]`) in its direction – a shirt falls from the chest, trousers from the knee.
 */
function drape(m: WMesh, select: (v: WVert) => boolean | number, axis: (v: WVert) => [number, number], fromY: number, toY: number, strength: number, key: (v: WVert) => number = () => 0): void {
  const BINS = 36;
  const CELL = 0.01;
  const nCell = Math.max(1, Math.ceil((fromY - toY) / CELL) + 1);
  const groups = new Map<number, Float32Array>();
  const info: { v: WVert; g: number; b: number; c: number; r: number; th: number; ax: [number, number]; w: number }[] = [];
  for (const v of m.v) {
    // (a weight: vertices partly selected follow partly, and only the fully selected ones shape the outline)
    const w = Number(select(v));
    if (w <= 0 || v.p[1] > fromY + 0.05 || v.p[1] < toY - 0.05) continue;
    const ax = axis(v);
    const dx = v.p[0] - ax[0];
    const dz = v.p[2] - ax[1];
    const th = Math.atan2(dx, dz);
    const r = Math.hypot(dx, dz);
    const b = Math.floor(((th + Math.PI) / (Math.PI * 2)) * BINS) % BINS;
    const c = Math.max(0, Math.min(nCell - 1, Math.floor((fromY - v.p[1]) / CELL)));
    const g = key(v);
    let grid = groups.get(g);
    if (!grid) groups.set(g, (grid = new Float32Array(BINS * nCell)));
    if (v.p[1] <= fromY + 0.002 && w >= 0.99) grid[b * nCell + c] = Math.max(grid[b * nCell + c], r);
    info.push({ v, g, b, c, r, th, ax, w });
  }
  // running maximum downwards, then a soft blur across neighbouring directions (no ridges between them)
  for (const grid of groups.values()) {
    for (let b = 0; b < BINS; b++) for (let c = 1; c < nCell; c++) grid[b * nCell + c] = Math.max(grid[b * nCell + c], grid[b * nCell + c - 1]);
    const tmp = new Float32Array(grid.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let b = 0; b < BINS; b++) {
        const b0 = (b + BINS - 1) % BINS;
        const b1 = (b + 1) % BINS;
        for (let c = 0; c < nCell; c++) {
          const m = grid[b * nCell + c];
          tmp[b * nCell + c] = Math.max(m * 0.97, 0.25 * grid[b0 * nCell + c] + 0.5 * m + 0.25 * grid[b1 * nCell + c]);
        }
      }
      grid.set(tmp);
    }
  }
  for (const e of info) {
    if (e.v.p[1] > fromY) continue;
    const grid = groups.get(e.g)!;
    // between the two nearest direction bins
    const fb = ((e.th + Math.PI) / (Math.PI * 2)) * BINS - 0.5;
    const b0 = ((Math.floor(fb) % BINS) + BINS) % BINS;
    const b1 = (b0 + 1) % BINS;
    const t = fb - Math.floor(fb);
    const target = grid[b0 * nCell + e.c] * (1 - t) + grid[b1 * nCell + e.c] * t;
    const fade = smooth(fromY, fromY - 0.04, e.v.p[1]);
    const r = e.r + Math.max(0, target - e.r) * strength * fade * e.w;
    e.v.p = [e.ax[0] + Math.sin(e.th) * r, e.v.p[1], e.ax[1] + Math.cos(e.th) * r];
  }
}

/**
 * Fabric bridges hollows in front (between the breasts, under the collarbones): per 1 cm slice, the front of the
 * garment is lifted towards the upper convex envelope of its own outline (seen from above).
 */
function bridgeFront(m: WMesh, select: (v: WVert) => boolean, y0: number, y1: number, strength: number): void {
  const CELL = 0.01;
  const n = Math.max(1, Math.ceil((y1 - y0) / CELL));
  const slices: WVert[][] = Array.from({ length: n }, () => []);
  for (const v of m.v) {
    if (v.p[2] <= 0 || !select(v) || v.p[1] < y0 || v.p[1] >= y1) continue;
    slices[Math.min(n - 1, Math.floor((v.p[1] - y0) / CELL))].push(v);
  }
  for (let i = 0; i < n; i++) {
    // neighbouring slices take part too (no steps between slices)
    const pts = [...(slices[i - 1] ?? []), ...slices[i], ...(slices[i + 1] ?? [])].map((v) => [v.p[0], v.p[2]] as [number, number]);
    if (pts.length < 3) continue;
    pts.sort((p, q) => p[0] - q[0]);
    // upper hull (monotone chain)
    const hull: [number, number][] = [];
    for (const p of pts) {
      while (hull.length >= 2) {
        const [ax, az] = hull[hull.length - 2];
        const [bx, bz] = hull[hull.length - 1];
        if ((bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax) >= 0) hull.pop();
        else break;
      }
      hull.push(p);
    }
    const yc = y0 + (i + 0.5) * CELL;
    const fade = smooth(y0, y0 + 0.04, yc) * smooth(y1, y1 - 0.04, yc) * strength;
    for (const v of slices[i]) {
      const x = v.p[0];
      let j = 1;
      while (j < hull.length - 1 && hull[j][0] < x) j++;
      const [ax, az] = hull[j - 1];
      const [bx, bz] = hull[j];
      const zh = az + ((bz - az) * (x - ax)) / (bx - ax || 1);
      if (zh > v.p[2]) v.p = [v.p[0], v.p[1], v.p[2] + (zh - v.p[2]) * fade];
    }
  }
}

/** Skin weights blended from the nearest few points of `pool` (inverse distance). */
function nearestWeights(pool: WVert[], p: [number, number, number]): Pick<WVert, 'si' | 'sw'> {
  const best: [number, WVert | null][] = [
    [Infinity, null],
    [Infinity, null],
    [Infinity, null],
  ];
  for (const v of pool) {
    const d = (v.p[0] - p[0]) ** 2 + (v.p[1] - p[1]) ** 2 + (v.p[2] - p[2]) ** 2;
    if (d >= best[2][0]) continue;
    best[2] = [d, v];
    best.sort((x, y) => x[0] - y[0]);
  }
  const acc = new Map<number, number>();
  for (const [d, v] of best) {
    if (!v) continue;
    const w = 1 / (Math.sqrt(d) + 0.004);
    for (let i = 0; i < 4; i++) if (v.sw[i] > 0) acc.set(v.si[i], (acc.get(v.si[i]) ?? 0) + v.sw[i] * w);
  }
  const list = [...acc].sort((x, y) => y[1] - x[1]).slice(0, 4);
  const sum = list.reduce((s, e) => s + e[1], 0) || 1;
  const si: [number, number, number, number] = [0, 0, 0, 0];
  const sw: [number, number, number, number] = [0, 0, 0, 0];
  list.forEach(([bone, w], i) => {
    si[i] = bone;
    sw[i] = w / sum;
  });
  return { si, sw };
}

/** Sneaker cross-section samples (around the shoe, from the bottom centre): [x across, y up, is sole]. */
const SHOE_COLS = 24;

/**
 * Sneakers modelled around the measured feet (not cut from the skin, so no toes show through): rows along the
 * foot, each a closed section – a rubber sole with a welt below and a domed upper whose width and height follow
 * the foot (smoothed, toe box rounded) – and a padded collar that hugs the leg above the ankle. Skin weights come
 * from the nearest foot points. Groups: 0 upper, 1 sole and toe cap.
 */
function shoeMesh(src: WVert[], s: MeasuredSpec, k: number, rim: [number, number, number][], extra: number, style: ShoeStyle): WMesh {
  if (style === 'sandals') return sandalMesh(src, s, k, extra);
  const flats = style === 'flats';
  const m = new WMesh(3);
  let key = 0;
  const add = (p: [number, number, number], pool: WVert[]) => m.add({ p, n: [0, 1, 0], uv: [p[0] * 4, p[2] * 4], ...nearestWeights(pool, p), key: key++ });
  const ys = s.sole;
  for (const side of [1, -1]) {
    const pool = src.filter((v) => Math.sign(v.p[0]) === side && v.p[1] < s.ankleY + 0.07 * k && share(v, LEG) > 0.5);
    const foot = pool.filter((v) => v.p[1] < s.ankleY - 0.01 * k);
    if (foot.length < 8) continue;
    // the line where the skin is cut (per direction around the leg's centre): the collar's lip covers it
    const cutLine = rim.filter((p) => Math.sign(p[0]) === side);
    let legRing: { lx: number; lz: number; rad: Float32Array; hy: Float32Array; NA: number } | null = null;
    if (cutLine.length > 4) {
      let lx = 0;
      let lz = 0;
      for (const p of cutLine) {
        lx += p[0];
        lz += p[2];
      }
      lx /= cutLine.length;
      lz /= cutLine.length;
      const NA = 24;
      const rad = new Float32Array(NA).fill(0);
      const hy = new Float32Array(NA).fill(NaN);
      for (const p of cutLine) {
        const a = Math.atan2(p[2] - lz, p[0] - lx);
        const i = ((Math.round((a / (2 * Math.PI)) * NA) % NA) + NA) % NA;
        const r = Math.hypot(p[0] - lx, p[2] - lz);
        if (r > rad[i]) {
          rad[i] = r;
          hy[i] = p[1];
        }
      }
      for (let i = 0; i < NA; i++) {
        if (rad[i] > 0) continue;
        let j = 1;
        while (j < NA && rad[(i + j) % NA] === 0 && rad[(i + NA - j) % NA] === 0) j++;
        const o = rad[(i + j) % NA] > 0 ? (i + j) % NA : (i + NA - j) % NA;
        rad[i] = rad[o];
        hy[i] = hy[o];
      }
      for (let pass = 0; pass < 2; pass++) {
        const t = Float32Array.from(rad);
        const u = Float32Array.from(hy);
        for (let i = 0; i < NA; i++) {
          rad[i] = Math.max(t[i], 0.5 * t[(i + 1) % NA] + 0.5 * t[(i + NA - 1) % NA]);
          hy[i] = 0.5 * u[i] + 0.25 * (u[(i + 1) % NA] + u[(i + NA - 1) % NA]);
        }
      }
      legRing = { lx, lz, rad, hy, NA };
    }
    // ---- measured outline: per 1 cm slice the foot's sideways extent and the height of its top
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const v of foot) {
      zMin = Math.min(zMin, v.p[2]);
      zMax = Math.max(zMax, v.p[2]);
    }
    const NB = Math.max(8, Math.round((zMax - zMin) / 0.01));
    const lo = new Float32Array(NB).fill(NaN);
    const hi = new Float32Array(NB).fill(NaN);
    const up = new Float32Array(NB).fill(NaN);
    for (const v of foot) {
      const b = Math.min(NB - 1, Math.floor(((v.p[2] - zMin) / (zMax - zMin)) * NB));
      lo[b] = Number.isNaN(lo[b]) ? v.p[0] : Math.min(lo[b], v.p[0]);
      hi[b] = Number.isNaN(hi[b]) ? v.p[0] : Math.max(hi[b], v.p[0]);
      up[b] = Number.isNaN(up[b]) ? v.p[1] : Math.max(up[b], v.p[1]);
    }
    for (const a of [lo, hi, up]) {
      for (let i = 1; i < NB; i++) if (Number.isNaN(a[i])) a[i] = a[i - 1];
      for (let i = NB - 2; i >= 0; i--) if (Number.isNaN(a[i])) a[i] = a[i + 1];
      for (let pass = 0; pass < 2; pass++) {
        const t = Float32Array.from(a);
        for (let i = 0; i < NB; i++) a[i] = 0.25 * t[Math.max(0, i - 1)] + 0.5 * t[i] + 0.25 * t[Math.min(NB - 1, i + 1)];
      }
    }
    const at = (a: Float32Array, z: number) => {
      const f = Math.max(0, Math.min(NB - 1.001, ((z - zMin) / (zMax - zMin)) * NB - 0.5));
      const i = Math.floor(f);
      return a[i] + (a[i + 1] - a[i]) * (f - i);
    };
    // the toe box keeps the width of the ball of the foot (toes do not narrow it), the heel is rounded
    const len = zMax - zMin;
    const z0 = zMin - 0.008 * k;
    const z1 = zMax + 0.016 * k;
    const ballZ = zMin + 0.7 * len;
    const halfW = (z: number) => (at(hi, Math.min(z, ballZ)) - at(lo, Math.min(z, ballZ))) / 2 + (flats ? 0.003 : 0.004) * k + extra * 0.5;
    const centreX = (z: number) => (at(hi, Math.min(z, ballZ)) + at(lo, Math.min(z, ballZ))) / 2 - side * 0.004 * k * smooth(ballZ, z1, z);
    const capY = legRing ? Math.min(...legRing.hy) - 0.01 * k : s.ankleY;
    const ankleZ = legRing ? legRing.lz : zMin + 0.25 * len;
    const upperY = (z: number) => {
      const foot = at(up, Math.max(zMin + 0.12 * len, Math.min(z, zMax - 0.03 * k))) + (flats ? 0.003 : 0.005) * k + extra * 0.5;
      return Math.min(capY, foot + (capY - foot) * smooth(ankleZ + 0.07 * k, ankleZ + 0.01 * k, z));
    };
    const ROWS = 26;
    const rows: number[][] = [];
    const groups: number[][] = [];
    for (let r = 0; r <= ROWS; r++) {
      const u = r / ROWS;
      // more rows at the rounded ends
      const t = 0.5 - 0.5 * Math.cos(Math.PI * u);
      const z = z0 + (z1 - z0) * t;
      const toe = Math.max(0, (z - (z1 - 0.07 * k)) / (0.07 * k));
      const heel = Math.max(0, (z0 + 0.04 * k - z) / (0.04 * k));
      const toeT = Math.sqrt(Math.max(0, 1 - toe ** 2.2));
      const heelT = Math.sqrt(Math.max(0, 1 - heel ** 2));
      const taper = toeT * heelT;
      const w = Math.max(0.0008, halfW(z) * (0.35 + 0.65 * taper) * Math.min(1, taper * 6));
      const cx = centreX(z);
      const spring = 0.012 * k * Math.max(0, (z - (z1 - 0.3 * (z1 - z0))) / (0.3 * (z1 - z0))) ** 2;
      // the upper's height above the sole: the foot's top (lower towards the toe tip, rounded at the ends)
      const h = Math.max(0.004, (upperY(z) - ys) * (0.4 + 0.6 * toeT) * (0.25 + 0.75 * Math.sqrt(toeT)) * (0.75 + 0.25 * heelT));
      const sw = w * (flats ? 1.01 : 1.025) + 0.0015 * k * Math.min(1, taper * 5);
      const yb = spring;
      // the sole's visible wall: a thin edge on flats (the upper comes down over the rest)
      const wallY = flats ? ys * 0.3 + yb * 0.5 : ys + yb * 0.5 + 0.003 * k;
      const baseY = flats ? wallY : ys + yb * 0.5;
      const row: number[] = [];
      const grp: number[] = [];
      const P = (x: number, y: number) => add([cx + x, y, z], pool);
      // sole: bottom centre → +x bottom edge → wall → welt
      const sole: [number, number][] = [
        [0, yb],
        [sw * 0.9, yb],
        [sw, yb + Math.min(0.006 * k, wallY * 0.5)],
        [sw, wallY],
      ];
      for (const [x, y] of sole) {
        row.push(P(x, y));
        grp.push(1);
      }
      // upper: half super-ellipse dome from +x over the top to −x
      const UP = SHOE_COLS - 2 * sole.length + 1;
      for (let j = 0; j <= UP; j++) {
        const a = (j / UP) * Math.PI;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const e = 0.8;
        row.push(P(w * Math.sign(c) * Math.abs(c) ** e, baseY + (h + ys + yb * 0.5 - baseY) * sn ** e));
        // a rubber toe cap around the front of the toe box
        grp.push(!flats && toe > 0.35 && sn < 0.75 ? 1 : 0);
      }
      for (const [x, y] of [...sole].reverse().slice(0, -1)) {
        row.push(P(-x, y));
        grp.push(1);
      }
      // the closed ends (heel, toe tip): both sides share one normal there (no crease down the middle)
      if (r === 0 || r === ROWS) for (let c = 1; c < row.length; c++) m.v[row[c]].key = m.v[row[Math.min(c, row.length - c)]].key;
      rows.push(row);
      groups.push(grp);
    }
    // lofted rows (level 0), every other row / column at level 1, every 4th at level 2; outward winding
    const ctr = (r: number): [number, number, number] => {
      const row = rows[r];
      const p = m.v[row[Math.floor(row.length / 2)]].p;
      return [m.v[row[0]].p[0], (m.v[row[0]].p[1] + p[1]) / 2, p[2]];
    };
    const quad = (level: number, r0: number, r1: number, c0: number, c1: number) => {
      const a = rows[r0][c0];
      const b = rows[r1][c0];
      const c = rows[r1][c1];
      const d = rows[r0][c1];
      const g = groups[r0][c0];
      for (const [x, y, zz] of [
        [a, b, c],
        [a, c, d],
      ]) {
        const pa = m.v[x].p;
        const pb = m.v[y].p;
        const pc = m.v[zz].p;
        const n = [
          (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1]),
          (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]),
          (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]),
        ];
        const o = ctr(r0);
        const out = (pa[0] - o[0]) * n[0] + (pa[1] - o[1]) * n[1];
        if (out >= 0) m.tri(level, x, y, zz, g);
        else m.tri(level, x, zz, y, g);
      }
    };
    const cols = rows[0].length;
    for (const [level, step] of [
      [0, 1],
      [1, 2],
      [2, 4],
    ]) {
      for (let r = 0; r < ROWS; r += step) {
        const r1 = Math.min(ROWS, r + step);
        for (let c = 0; c < cols; c += step) quad(level, r, r1, c, (c + step) % cols);
      }
    }
    // ---- collar: a padded ring hugging the leg from below the shoe's top to just over the cut of the skin
    if (legRing) {
      const { lx, lz, rad, hy, NA } = legRing;
      // [radius offset, height over the cut] from deep inside the shoe up the outside, over the lip, inside
      // (a slim padded collar on sneakers, a plain thin edge on flats)
      const prof: [number, number][] = flats
        ? [
            [0.004, -0.025],
            [0.0035, -0.006],
            [0.0015, 0.0015],
            [0, -0.006],
          ]
        : [
            [0.0075, -0.03],
            [0.007, -0.01],
            [0.0042, 0.0015],
            [0.0016, 0.0032],
            [0.0003, 0.002],
            [0, -0.008],
          ];
      const ring: number[][] = prof.map(([dr, dy]) => {
        const row: number[] = [];
        for (let i = 0; i < NA; i++) {
          const a = (i / NA) * 2 * Math.PI;
          const x = lx + Math.cos(a) * (rad[i] + dr * k + extra);
          const z = lz + Math.sin(a) * (rad[i] + dr * k + extra);
          row.push(add([x, Math.max(ys + 0.01 * k, hy[i] + dy * k), z], pool));
        }
        return row;
      });
      for (let level = 0; level < 3; level++) {
        for (let j = 0; j < prof.length - 1; j++) {
          for (let i = 0; i < NA; i++) {
            const i1 = (i + 1) % NA;
            m.tri(level, ring[j][i], ring[j + 1][i1], ring[j][i1], 0);
            m.tri(level, ring[j][i], ring[j + 1][i], ring[j + 1][i1], 0);
          }
        }
      }
    }
  }
  m.computeNormals(0);
  return m;
}

/**
 * Sandals over the bare (or stockinged) feet: a sole under each foot following its outline, two straps across the
 * forefoot and the instep and one around the ankle. Groups: 0 straps, 1 sole.
 */
function sandalMesh(src: WVert[], s: MeasuredSpec, k: number, extra: number): WMesh {
  const m = new WMesh(3);
  let key = 0;
  const ys = s.sole;
  /** closed rows (each a loop) lofted along, the triangles turned away from each row's own centre */
  const loft = (rows: number[][], group: number, closeEnds: boolean) => {
    const centre = (row: number[]) => {
      const c = [0, 0, 0];
      for (const i of row) for (let a = 0; a < 3; a++) c[a] += m.v[i].p[a] / row.length;
      return c;
    };
    const tri = (a: number, b: number, c: number, o: number[]) => {
      const pa = m.v[a].p;
      const pb = m.v[b].p;
      const pc = m.v[c].p;
      const n = [
        (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1]),
        (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]),
        (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]),
      ];
      const out = (pa[0] - o[0]) * n[0] + (pa[1] - o[1]) * n[1] + (pa[2] - o[2]) * n[2];
      for (let level = 0; level < 3; level++) {
        if (out >= 0) m.tri(level, a, b, c, group);
        else m.tri(level, a, c, b, group);
      }
    };
    for (let r = 0; r < rows.length - 1; r++) {
      const o = centre([...rows[r], ...rows[r + 1]]);
      const n = rows[r].length;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n;
        tri(rows[r][j], rows[r + 1][j], rows[r + 1][j1], o);
        tri(rows[r][j], rows[r + 1][j1], rows[r][j1], o);
      }
    }
    if (closeEnds)
      for (const [row, next] of [
        [rows[0], rows[1]],
        [rows[rows.length - 1], rows[rows.length - 2]],
      ]) {
        const c = centre(row);
        const away = centre(next);
        const o = [2 * c[0] - away[0], 2 * c[1] - away[1], 2 * c[2] - away[2]];
        // a fan from the first vertex, facing away from the neighbouring row
        for (let j = 1; j < row.length - 1; j++) {
          const pa = m.v[row[0]].p;
          const pb = m.v[row[j]].p;
          const pc = m.v[row[j + 1]].p;
          const nn = [
            (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1]),
            (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]),
            (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]),
          ];
          const d = (o[0] - c[0]) * nn[0] + (o[1] - c[1]) * nn[1] + (o[2] - c[2]) * nn[2];
          for (let level = 0; level < 3; level++) {
            if (d >= 0) m.tri(level, row[0], row[j], row[j + 1], group);
            else m.tri(level, row[0], row[j + 1], row[j], group);
          }
        }
      }
  };
  for (const side of [1, -1]) {
    const pool = src.filter((v) => Math.sign(v.p[0]) === side && v.p[1] < s.ankleY + 0.07 * k && share(v, LEG) > 0.5);
    const foot = pool.filter((v) => v.p[1] < s.ankleY - 0.01 * k);
    if (foot.length < 8) continue;
    const add = (p: [number, number, number]) => m.add({ p, n: [0, 1, 0], uv: [p[0] * 4, p[2] * 4], ...nearestWeights(pool, p), key: key++ });
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const v of foot) {
      zMin = Math.min(zMin, v.p[2]);
      zMax = Math.max(zMax, v.p[2]);
    }
    const NB = Math.max(8, Math.round((zMax - zMin) / 0.01));
    const lo = new Float32Array(NB).fill(NaN);
    const hi = new Float32Array(NB).fill(NaN);
    const up = new Float32Array(NB).fill(NaN);
    for (const v of foot) {
      const b = Math.min(NB - 1, Math.floor(((v.p[2] - zMin) / (zMax - zMin)) * NB));
      lo[b] = Number.isNaN(lo[b]) ? v.p[0] : Math.min(lo[b], v.p[0]);
      hi[b] = Number.isNaN(hi[b]) ? v.p[0] : Math.max(hi[b], v.p[0]);
      up[b] = Number.isNaN(up[b]) ? v.p[1] : Math.max(up[b], v.p[1]);
    }
    for (const a of [lo, hi, up]) {
      for (let i = 1; i < NB; i++) if (Number.isNaN(a[i])) a[i] = a[i - 1];
      for (let i = NB - 2; i >= 0; i--) if (Number.isNaN(a[i])) a[i] = a[i + 1];
    }
    const at = (a: Float32Array, z: number) => {
      const f = Math.max(0, Math.min(NB - 1.001, ((z - zMin) / (zMax - zMin)) * NB - 0.5));
      const i = Math.floor(f);
      return a[i] + (a[i + 1] - a[i]) * (f - i);
    };
    const len = zMax - zMin;
    const o = 0.0018 * k + extra;
    // ---- sole: a slab under the foot, its outline a little wider than the foot, rounded at both ends
    {
      const z0 = zMin - 0.005 * k;
      const z1 = zMax + 0.006 * k;
      const ROWS = 14;
      const rows: number[][] = [];
      for (let r = 0; r <= ROWS; r++) {
        const t = 0.5 - 0.5 * Math.cos((Math.PI * r) / ROWS);
        const z = z0 + (z1 - z0) * t;
        const end = Math.sqrt(Math.max(0.04, 1 - Math.pow(Math.abs(2 * t - 1), 6)));
        const cx = (at(hi, z) + at(lo, z)) / 2;
        const w = ((at(hi, z) - at(lo, z)) / 2 + 0.004 * k) * end;
        const top = ys - 0.001 * k;
        rows.push([add([cx - w, 0.0005, z]), add([cx + w, 0.0005, z]), add([cx + w, top, z]), add([cx - w, top, z])]);
      }
      loft(rows, 1, true);
    }
    // ---- straps across the foot: an arch over it, from one edge of the sole to the other
    for (const f of [0.68, 0.45]) {
      const zc = zMin + f * len;
      const rows: number[][] = [];
      const A = 10;
      const arc = (dz: number, dr: number) => {
        const z = zc + dz;
        const cx = (at(hi, z) + at(lo, z)) / 2;
        const w = (at(hi, z) - at(lo, z)) / 2 + o + dr;
        const h = at(up, z) - ys + o + dr;
        const out: [number, number, number][] = [];
        for (let j = 0; j <= A; j++) {
          const a = (j / A) * Math.PI;
          out.push([cx + w * Math.cos(a), ys + h * Math.pow(Math.sin(a), 0.8), z]);
        }
        return out;
      };
      const t = 0.0024 * k;
      const hw = 0.006 * k;
      const a0 = arc(-hw, 0);
      const a1 = arc(-hw, t);
      const a2 = arc(hw, t);
      const a3 = arc(hw, 0);
      for (let j = 0; j <= A; j++) rows.push([add(a0[j]), add(a1[j]), add(a2[j]), add(a3[j])]);
      loft(rows, 0, true);
    }
    // ---- ankle strap: a band around the leg just over the ankle
    {
      const yA = s.ankleY + 0.004 * k;
      const near = pool.filter((v) => Math.abs(v.p[1] - yA) < 0.008 * k);
      if (near.length > 6) {
        let lx = 0;
        let lz = 0;
        for (const v of near) {
          lx += v.p[0] / near.length;
          lz += v.p[2] / near.length;
        }
        const NA = 16;
        const rad = new Float32Array(NA);
        for (const v of near) {
          const i = ((Math.round((Math.atan2(v.p[2] - lz, v.p[0] - lx) / (2 * Math.PI)) * NA) % NA) + NA) % NA;
          rad[i] = Math.max(rad[i], Math.hypot(v.p[0] - lx, v.p[2] - lz));
        }
        for (let i = 0; i < NA; i++) if (rad[i] === 0) rad[i] = Math.max(rad[(i + 1) % NA], rad[(i + NA - 1) % NA]);
        const ring = (dy: number, dr: number) => {
          const row: number[] = [];
          for (let i = 0; i < NA; i++) {
            const a = (i / NA) * 2 * Math.PI;
            const r = rad[i] + o + dr;
            row.push(add([lx + Math.cos(a) * r, yA + dy, lz + Math.sin(a) * r]));
          }
          return row;
        };
        const hw = 0.006 * k;
        const t = 0.0024 * k;
        const rings = [ring(hw, 0), ring(hw, t), ring(-hw, t), ring(-hw, 0)];
        // cross-sections (inner top, outer top, outer bottom, inner bottom) around the leg, back to the first
        const rows = Array.from({ length: NA + 1 }, (_, i) => rings.map((r) => r[i % NA]));
        loft(rows, 0, false);
      }
    }
  }
  m.computeNormals(0);
  return m;
}

/**
 * The lower part of a top: instead of following the body between the legs, the fabric continues straight down
 * from its cut at `y0` (a ring around the pelvis) as a tube to `hemY`, a little flared, its lower rows partly
 * following the thighs (so it moves with the legs).
 */
/** The open edges of a freshly cut garment that lie on its cut at `y0` (per level), before it is shaped. */
function hemEdges(m: WMesh, y0: number): [number, number][][] {
  return m.lods.map((t) =>
    boundaryEdges(t).filter(([a, b]) => {
      const va = m.v[a];
      const vb = m.v[b];
      return Math.abs(va.p[1] - y0) < 0.001 && Math.abs(vb.p[1] - y0) < 0.001 && share(va, ARM) < 0.3 && share(vb, ARM) < 0.3;
    }),
  );
}

function extrudeHem(m: WMesh, hem: [number, number][][], y0: number, hemY: number, axisZ: number, flare: number, k: number): void {
  const ROWS = 3;
  for (let level = 0; level < m.lods.length; level++) {
    const edges = hem[level];
    const cols = new Map<number, number[]>();
    const column = (i: number) => {
      let col = cols.get(i);
      if (col) return col;
      const v = m.v[i];
      const dx = v.p[0];
      const dz = v.p[2] - axisZ;
      const r0 = Math.hypot(dx, dz) || 1e-4;
      const thigh = Math.abs(dx) < 0.02 * k ? null : dx > 0 ? B.thighL : B.thighR;
      col = [i];
      for (let r = 1; r <= ROWS; r++) {
        const t = r / ROWS;
        const rr = r0 * (1 + flare * t);
        const legW: WVert = { ...v, si: thigh === null ? [B.thighL, B.thighR, 0, 0] : [thigh, 0, 0, 0], sw: thigh === null ? [0.5, 0.5, 0, 0] : [1, 0, 0, 0] };
        col.push(
          m.add({
            ...v,
            p: [(dx / r0) * rr, lerp(v.p[1], hemY, t), axisZ + (dz / r0) * rr],
            ...mixWeights(v, legW, 0.3 * t),
            key: -3_000_000 - (level * 100000 + i) * 4 - r,
          }),
        );
      }
      cols.set(i, col);
      return col;
    };
    for (const [a, b] of edges) {
      const ca = column(a);
      const cb = column(b);
      for (let r = 0; r < ROWS; r++) {
        m.tri(level, cb[r], ca[r], ca[r + 1]);
        m.tri(level, cb[r], ca[r + 1], cb[r + 1]);
      }
    }
  }
}

/** Polar radius table of a garment's torso (for the backpack, the hood, long hair over the back). */
function surfaceR(m: WMesh, y0: number, y1: number, zc: number, fallback: (th: number, y: number) => number): (th: number, y: number) => number {
  const NAa = 36;
  const CELL = 0.012;
  const ny = Math.max(1, Math.ceil((y1 - y0) / CELL));
  let tab = new Float32Array(NAa * ny);
  for (const v of m.v) {
    if (share(v, ARM) > 0.3 || v.p[1] < y0 || v.p[1] >= y1) continue;
    const dz = v.p[2] - zc;
    const th = Math.atan2(v.p[0], dz);
    const a = Math.floor(((th + Math.PI) / (Math.PI * 2)) * NAa) % NAa;
    const c = Math.min(ny - 1, Math.floor((v.p[1] - y0) / CELL));
    tab[a * ny + c] = Math.max(tab[a * ny + c], Math.hypot(v.p[0], dz));
  }
  // fill empty cells from their neighbours, then blur (things placed on the fabric follow a smooth surface,
  // kept a little outside the bumps it smooths away)
  for (let pass = 0; pass < 4; pass++) {
    const t = Float32Array.from(tab);
    for (let a = 0; a < NAa; a++) {
      for (let c = 0; c < ny; c++) {
        if (t[a * ny + c]) continue;
        let sum = 0;
        let n = 0;
        for (const [da, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const cc = c + dc;
          if (cc < 0 || cc >= ny) continue;
          const x = t[((a + da + NAa) % NAa) * ny + cc];
          if (x) {
            sum += x;
            n++;
          }
        }
        if (n) tab[a * ny + c] = sum / n;
      }
    }
  }
  const raw = Float32Array.from(tab);
  for (let pass = 0; pass < 2; pass++) {
    const t = Float32Array.from(tab);
    for (let a = 0; a < NAa; a++) {
      for (let c = 0; c < ny; c++) {
        const at = (da: number, dc: number) => t[((a + da + NAa) % NAa) * ny + Math.max(0, Math.min(ny - 1, c + dc))];
        tab[a * ny + c] = (4 * at(0, 0) + 2 * (at(1, 0) + at(-1, 0) + at(0, 1) + at(0, -1)) + at(1, 1) + at(1, -1) + at(-1, 1) + at(-1, -1)) / 16;
      }
    }
  }
  let over = 0;
  for (let i = 0; i < tab.length; i++) if (raw[i] && tab[i]) over = Math.max(over, Math.min(0.006, raw[i] - tab[i]));
  const smoothTab = tab;
  tab = smoothTab;
  return (th, y) => {
    if (y < y0 || y >= y1) return fallback(th, y);
    const fa = ((((th + Math.PI) / (Math.PI * 2)) * NAa - 0.5) % NAa + NAa) % NAa;
    const a0 = Math.floor(fa);
    const a1 = (a0 + 1) % NAa;
    const t = fa - a0;
    const fc = Math.max(0, Math.min(ny - 1.001, (y - y0) / CELL - 0.5));
    const c0 = Math.floor(fc);
    const u = fc - c0;
    const g = (a: number) => tab[a * ny + c0] * (1 - u) + tab[a * ny + c0 + 1] * u;
    const r = g(a0) * (1 - t) + g(a1) * t;
    return r > 0 ? r + 0.002 + over * 0.5 : fallback(th, y);
  };
}

interface Hide {
  field: Field;
  margin: number;
}

/** levels of the body surface the clothes are cut from: a smooth mid-resolution one, then the body's own levels */
const clothLods = (data: HumanData) => [data.parts.body.lods[3] ?? data.parts.body.lods[1], data.parts.body.lods[1], data.parts.body.lods[2]];

/**
 * Smooth a garment's surface without shrinking it (Taubin λ|μ): the fabric bridges the body's small details
 * (navel, ribs, toes). The cut edges stay where they are.
 */
/**
 * Under the arms: the body of the top gives way to the sleeves (the arms hang against the sides, and the torso's
 * fabric would show through the sleeves' inner side). Torso points inside a sleeve's radius around the upper arm or
 * the forearm are moved out of it, towards the body, by at most 2 cm.
 */
function clearArms(m: WMesh, c: Ctx): void {
  const { rest, k } = c;
  const J = (b: number): V3 => [rest[b * 3], rest[b * 3 + 1], rest[b * 3 + 2]];
  for (const [arm, elbow, hand] of [
    [B.armL, B.elbowL, B.handL],
    [B.armR, B.elbowR, B.handR],
  ]) {
    const side = Math.sign(rest[arm * 3]) || 1;
    for (const [a, b, t0] of [
      [J(arm), J(elbow), 0.35],
      [J(elbow), J(hand), 0],
    ] as [V3, V3, number][]) {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const at = (p: V3) => {
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len2));
        const q: V3 = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
        return { t, q, r: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) };
      };
      // the sleeve's radius along the segment (per tenth): its farthest points from the axis
      const R = new Float32Array(10);
      for (const v of m.v) {
        if (Math.sign(v.p[0]) !== side || share(v, ARM) < 0.6) continue;
        const { t, r } = at(v.p);
        if (t <= 0 || t >= 1) continue;
        const i = Math.min(9, Math.floor(t * 10));
        R[i] = Math.max(R[i], r);
      }
      for (const v of m.v) {
        if (Math.sign(v.p[0]) !== side || share(v, ARM) > 0.3) continue;
        const { t, q, r } = at(v.p);
        if (t <= t0 || t >= 1) continue;
        const need = R[Math.min(9, Math.floor(t * 10))] + 0.002 * k;
        if (!(need > r) || r < 1e-5) continue;
        const push = Math.min(need - r, 0.02 * k);
        // out of the sleeve, sideways (towards the body's middle) and away from the axis
        const dir: V3 = [(v.p[0] - q[0]) / r, (v.p[1] - q[1]) / r, (v.p[2] - q[2]) / r];
        v.p = [v.p[0] + dir[0] * push, v.p[1] + dir[1] * push, v.p[2] + dir[2] * push];
      }
    }
  }
}

/** Round off the tip of each side of the bust: the most forward point, lowered by `depth` in a soft bump of `radius`. */
function softenBust(m: WMesh, select: (v: WVert) => boolean, depth: number, radius: number): void {
  for (const side of [1, -1]) {
    let tip: WVert | null = null;
    for (const v of m.v) if (Math.sign(v.p[0]) === side && select(v) && (!tip || v.p[2] > tip.p[2])) tip = v;
    if (!tip) continue;
    const [tx, ty, tz] = tip.p;
    for (const v of m.v) {
      if (Math.sign(v.p[0]) !== side || !select(v)) continue;
      const d2 = (v.p[0] - tx) ** 2 + (v.p[1] - ty) ** 2;
      // (more on the front of the bump than on its flanks: the profile rounds instead of shifting)
      const front = Math.max(0, 1 - (tz - v.p[2]) / (2 * radius));
      v.p = [v.p[0], v.p[1], v.p[2] - depth * Math.exp(-d2 / (2 * radius * radius)) * front];
    }
  }
}

function relax(m: WMesh, iterations: number, select: (v: WVert) => boolean = () => true, shrink = false): void {
  const n = m.v.length;
  // copies of one body point (split along uv seams) move as one: neighbours are collected per point
  const rep = new Int32Array(n);
  const first = new Map<number | string, number>();
  const at = (i: number) => m.v[i].p.map((x) => Math.round(x * 1e5)).join(',');
  m.v.forEach((v, i) => {
    // (points on the cut line: copies are found by position)
    const id = v.key < 0 ? at(i) : v.key;
    const f = first.get(id);
    if (f === undefined) first.set(id, i);
    rep[i] = f ?? i;
  });
  const adj: number[][] = Array.from({ length: n }, () => []);
  const t = m.lods[0];
  for (let i = 0; i < t.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = rep[t[i + e]];
      const b = rep[t[i + ((e + 1) % 3)]];
      if (!adj[a].includes(b)) adj[a].push(b);
      if (!adj[b].includes(a)) adj[b].push(a);
    }
  }
  // the cut line (the edge of the cloth) is smoothed along itself, never pulled into the cloth (uv seams are not edges)
  const all = boundaryEdges(t);
  const seen = new Set(all.map(([a, b]) => `${at(a)}|${at(b)}`));
  const line: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of all) {
    if (seen.has(`${at(b)}|${at(a)}`)) continue;
    const ra = rep[a];
    const rb = rep[b];
    if (!line[ra].includes(rb)) line[ra].push(rb);
    if (!line[rb].includes(ra)) line[rb].push(ra);
  }
  for (let i = 0; i < n; i++) if (m.v[i].key < 0 && rep[i] === i && line[i].length === 2) adj[i] = line[i];
  const fixed = m.v.map((v, i) => !select(v) || (v.key < 0 && line[rep[i]].length !== 2));
  let cur = new Float32Array(n * 3);
  let nxt = new Float32Array(n * 3);
  m.v.forEach((v, i) => cur.set(v.p, i * 3));
  const step = (f: number) => {
    for (let i = 0; i < n; i++) {
      const nb = adj[i];
      const i3 = i * 3;
      if (fixed[i] || !nb.length) {
        nxt[i3] = cur[i3];
        nxt[i3 + 1] = cur[i3 + 1];
        nxt[i3 + 2] = cur[i3 + 2];
        continue;
      }
      let x = 0;
      let y = 0;
      let z = 0;
      for (let j = 0; j < nb.length; j++) {
        const q = nb[j] * 3;
        x += cur[q];
        y += cur[q + 1];
        z += cur[q + 2];
      }
      const k = 1 / nb.length;
      nxt[i3] = cur[i3] + f * (x * k - cur[i3]);
      nxt[i3 + 1] = cur[i3 + 1] + f * (y * k - cur[i3 + 1]);
      nxt[i3 + 2] = cur[i3 + 2] + f * (z * k - cur[i3 + 2]);
    }
    const t = cur;
    cur = nxt;
    nxt = t;
  };
  for (let it = 0; it < iterations; it++) {
    step(0.5);
    // (plain smoothing flattens bumps away; Taubin's second step keeps the volume)
    if (!shrink) step(-0.53);
  }
  for (let i = 0; i < n; i++) {
    const r = rep[i];
    if (!fixed[i] && !fixed[r]) m.v[i].p = [cur[r * 3], cur[r * 3 + 1], cur[r * 3 + 2]];
  }
}

/** Cut a garment out of a surface (`lods`: its triangle lists), shape it, give it fabric UVs and rolled edges. */
function garment(src: WVert[], lods: ArrayLike<number>[], field: Field, mat: string, shape: (m: WMesh) => void, rim: number, s: MeasuredSpec, keep?: (m: WMesh) => void): PartGeometry | null {
  const m = cutMesh(src, lods, (i) => field(src[i]));
  if (!m.lods[0].length) return null;
  shape(m);
  m.computeNormals(0);
  fabricUV(m, s);
  keep?.(m);
  if (rim > 0) addRims(m, rim);
  return toGeometry(m, [mat]);
}

/** Fabric coordinates in meters: around the torso / each limb (seams at the back and the inside) and down. */
function fabricUV(m: WMesh, s: MeasuredSpec): void {
  for (const v of m.v) {
    const [x, y, z] = v.p;
    let ax = 0;
    let r = 0.14;
    if (share(v, ARM) > 0.5) {
      ax = Math.sign(x) * (s.shoulderX + 0.02);
      r = 0.05;
    } else if (share(v, LEG) > 0.5) {
      ax = Math.sign(x) * s.hipX;
      r = 0.075;
    }
    v.uv = [Math.atan2(x - ax, z) * r, y];
  }
}

// ---- the build -------------------------------------------------------------------------------------------------------

/** Everything of a body for a look, as plain arrays (pure: no DOM, no GPU). */
export function buildHumanArrays(data: HumanData, look: CharacterLook): HumanArrays {
  const key = humanKey(look);
  const body = look.body;
  const build = buildOf(look);
  const v = variantOf(data, body, build, faceOf(look));
  const ms = data.spec(body, build);
  const rest = Float32Array.from(data.joints(body, build));
  const k = ms.H / 1.78;
  const base = specOf(body);
  const spec: Spec = { ...base, ...ms, body, face: base.face, r: { ...ms.r }, torso: ms.torso.map((t) => t.slice()) };
  const c: Ctx = {
    s: ms,
    k,
    rest,
    neckZ: rest[B.neck * 3 + 2],
    wristY: rest[B.handL * 3 + 1],
    waistY: ms.hipY + (ms.child ? 0.08 : 0.09) * k,
    shoe: shoeStyleOf(look),
    shoeH: shoeStyleOf(look) === 'flats' ? -0.022 : look.bottomStyle === 'pants' && look.topStyle !== 'dress' ? 0.004 : 0.01,
    // knee socks / tights up over the knee under a long skirt or a dress (no bare shins when it swings or rides up)
    sockTop: look.topStyle === 'dress' || look.bottomStyle === 'skirt' ? ms.kneeY + 0.06 * k : ms.ankleY + 0.085 * k,
  };
  const parts: PartGeometry[] = [];
  prepareShares(data);
  const skin = (v.skin ??= partVerts(data, v, 'body'));
  const lods = clothLods(data);
  const top = look.topStyle;
  const dress = top === 'dress';
  const bottom: BottomStyle = look.bottomStyle;
  const hides: Hide[] = [];
  /** the fabric's distance from the skin: smoothed first, then pushed out (o: meters, before scaling) */
  const fit = (m: WMesh, o: (w: WVert) => number, iterations = 3) => {
    relax(m, iterations);
    m.computeNormals(0);
    inflate(m, o);
  };

  // ---- top --------------------------------------------------------------------------------------------------------
  const topF = topField(top, c);
  const zAxis = (ms.torso[6][2] - ms.torso[6][3]) / 2;
  const surf: { shirtR?: (th: number, y: number) => number } = {};
  {
    const neckF = neckField(top, c);
    const loose = top === 'hoodie' ? 0.012 : top === 'dress' ? 0.004 : 0.005;
    // over the waistband of the trousers / skirt the top stands a little further out
    const overBand = top === 'dress' ? 0 : 0.004;
    const p = garment(skin, lods, topF, 'top', (m) => {
      const hem = dress ? null : hemEdges(m, topCutY(top, c));
      // the chest: fabric does not follow the nipples or the gaps between the ribs
      relax(m, 8, (w) => share(w, ARM) < 0.5 && w.p[1] < ms.shoulderY && w.p[1] > ms.spineY);
      // over the bust the fabric hangs smooth and round (no point at the tip)
      if (body === 'woman' || body === 'girl') {
        const bust = (w: WVert) => share(w, ARM) < 0.25 && w.p[2] > 0.02 * k && w.p[1] < ms.shoulderY - 0.07 * k && w.p[1] > ms.chestY - 0.06 * k;
        relax(m, 10, bust, true);
        softenBust(m, bust, (body === 'woman' ? 0.008 : 0.003) * k, 0.03 * k);
      }
      // (a neck band: the fabric stands off a little more along the neckline)
      fit(m, (w) => (loose + 0.004 * smooth(0.02 * k, 0, neckF(w)) + overBand * smooth(c.waistY + 0.03 * k, c.waistY - 0.01 * k, w.p[1]) + (share(w, ARM) > 0.5 ? 0.008 * smooth(ms.shoulderY - 0.06 * k, ms.shoulderY - 0.5 * ms.upperArm, w.p[1]) : 0)) * k);
      bridgeFront(m, (w) => share(w, ARM) < 0.3, ms.chestY - 0.12 * k, ms.shoulderY + 0.02 * k, top === 'hoodie' ? 1 : 0.9);
      drape(m, (w) => smooth(0.5, 0.2, share(w, ARM)), () => [0, zAxis], ms.chestY + 0.06 * k, ms.hipY - 0.1 * k, top === 'hoodie' ? 0.85 : top === 'dress' ? 0.35 : 0.65);
      if (hem) extrudeHem(m, hem, topCutY(top, c), topHemY(top, c), zAxis, top === 'hoodie' ? 0.02 : 0.05, k);
      clearArms(m, c);
    }, (top === 'hoodie' ? 0.01 : 0.005) * k, ms, (m) => {
      surf.shirtR = surfaceR(m, ms.hipY - 0.1 * k, ms.shoulderY + 0.03 * k, 0, (th, y) => torsoInfo(spec, ms, top).shirtR(th, y));
    });
    if (p) parts.push(p);
    hides.push({ field: topF, margin: 0.004 * k });
  }
  // ---- bottom / skirt / dress skirt -------------------------------------------------------------------------------
  const skirtLike = dress || bottom === 'skirt';
  if (!skirtLike) {
    const f = bottomField(bottom, c, topHemY(top, c));
    const p = garment(skin, lods, f, 'bottom', (m) => {
      fit(m, (w) => (0.004 + (bottom === 'shorts' ? 0.01 * smooth(ms.hipY - 0.05 * k, ms.kneeY + 0.07 * k, w.p[1]) : 0)) * k);
      if (bottom === 'pants') {
        drape(m, (w) => share(w, LEG) > 0.5, (w) => [Math.sign(w.p[0]) * ms.hipX, 0], ms.kneeY + 0.03 * k, ms.ankleY, 0.7, (w) => (w.p[0] > 0 ? 1 : 0));
      }
    }, 0.005 * k, ms);
    if (p) parts.push(p);
    hides.push({ field: f, margin: 0.012 * k });
  } else {
    // briefs under the skirt (never bare skin there), then the skirt from the skirt helper
    const f = bottomField('briefs', c);
    const p = garment(skin, lods, f, dress ? 'top' : 'bottom', (m) => fit(m, () => 0.003 * k), 0, ms);
    if (p) parts.push(p);
    hides.push({ field: f, margin: 0.01 * k });
    const skirt = partVerts(data, v, 'skirt');
    // modest: the skirt and the dress reach mid-calf
    const hemY = skirtHemY(ms, dress);
    const topY = dress ? c.waistY + 0.02 * k : c.waistY;
    const sf: Field = (w) => Math.min(w.p[1] - hemY, topY - w.p[1], dress ? 1 : topHemY(top, c) + 0.03 * k - w.p[1]);
    const sp = garment(skirt, data.parts.skirt.lods, sf, dress ? 'top' : 'bottom', (m) => {
      // ease over the hips, then an A-line flare towards the hem (room for the legs to stride inside)
      inflate(m, (w) => (0.004 + 0.008 * smooth(c.waistY, ms.hipY - 0.05 * k, w.p[1])) * k);
      for (const w of m.v) {
        const t = smooth(topY - 0.05 * k, hemY, w.p[1]);
        w.p = [w.p[0] * (1 + 0.14 * t), w.p[1], w.p[2] * (1 + 0.1 * t) + 0.01 * k * t];
        skirtWeights(w, ms, c.waistY, k);
      }
    }, 0.004 * k, ms);
    if (sp) parts.push(sp);
    // the thighs inside are left out: whatever a pose opens up under the skirt shows the skirt's inside, never skin
    const kneeTop = ms.kneeY + 0.05 * k;
    hides.push({ field: (w) => (share(w, ARM) > 0.5 ? -1 : Math.min(w.p[1] - kneeTop, ms.hipY - w.p[1])), margin: 0 });
  }
  // ---- socks + shoes ---------------------------------------------------------------------------------------------------
  {
    // (socks also with flats: no bare ankle between the hem and the shoe; sandals with trousers: bare feet)
    const showSocks = skirtLike || bottom === 'shorts' || c.shoe === 'flats';
    if (showSocks) {
      const f = sockField(c);
      // cut from the finest body (the cloth level is too coarse around the ankle), only pushed out
      const fine = [data.parts.body.lods[0], lods[1], lods[2]];
      const p = garment(skin, fine, f, 'sock', (m) => {
        m.computeNormals(0);
        inflate(m, () => 0.0025 * k);
      }, 0.002 * k, ms);
      if (p) parts.push(p);
      hides.push({ field: f, margin: 0.004 * k });
    }
    const f = shoeField(c);
    const cut = cutMesh(skin, [lods[0]], (i) => f(skin[i]));
    // (open edges also run along uv seams: keep the ones on the cut)
    const cutY = shoeTop(c, skin[0]);
    const rim = boundaryEdges(cut.lods[0])
      .map(([a]) => cut.v[a].p)
      .filter((p) => Math.abs(p[1] - cutY) < 0.002);
    const m = shoeMesh(skin, ms, k, rim, showSocks ? 0.006 * k : 0, c.shoe);
    if (m.lods[0].length) parts.push(toGeometry(m, ['shoes', 'sole']));
    hides.push({ field: f, margin: 0 });
  }

  // ---- body (without what the clothes cover) ---------------------------------------------------------------------------
  {
    const covered = new Uint8Array(skin.length);
    for (let i = 0; i < skin.length; i++) {
      for (const h of hides) {
        if (h.field(skin[i]) > h.margin) {
          covered[i] = 1;
          break;
        }
      }
    }
    parts.push(bodyGeometry(data, v, covered));
  }
  // ---- eyes, eyelashes ---------------------------------------------------------------------------------------------------
  {
    const eyes = partVerts(data, v, 'eyes');
    // without the corneas (their own small UV island): the eyeball itself is glossy
    const m = cutMesh(eyes, data.parts.eyes.lods, (i) => (eyes[i].uv[0] > 0.85 && eyes[i].uv[1] < 0.15 ? -1 : 1));
    parts.push(toGeometry(m, ['eye']));
    const lashes = partVerts(data, v, 'lashes');
    const lm = cutMesh(lashes, data.parts.lashes.lods, () => 1);
    parts.push(toGeometry(lm, ['lashes']));
  }

  // ---- hair, accessories and garment extras (the procedural builders, on the realistic head / torso) ------------------
  const head = headContext(data, v, spec, ms, top, surf.shirtR);
  const acc = look.accessory;
  const cap = acc === 'cap' || acc === 'hat';
  const b = new Builder();
  // (no hair under a headscarf)
  const proxy = acc === 'headscarf' ? null : hairProxyOf(data, look);
  let hairInfo: HairInfo;
  if (proxy) {
    const centre = head.abs([0, 0.6, HEAD_ZC]);
    // the hair is pressed flat under a cap, a hat or a kippah
    const line = acc === 'cap' ? capLineY : acc === 'hat' ? (th: number) => hatLineY(th) - 0.02 : acc === 'kippah' ? () => 0.86 : null;
    parts.push(hairCards(data, v, proxy, ms, centre, line ? { head, line } : null));
    hairInfo = { pivotA: head.abs([0, 0.7, -0.45]), pivotB: head.abs([0, 0.4, -0.6]), parentA: 'head', chain: true, swing: 0 };
    // (the bow on its own: a bald head with a bow)
    if (look.accessory === 'bow') buildHair(b, head, 'bald', cap, true);
  } else hairInfo = buildHair(b, head, acc === 'headscarf' ? 'bald' : look.hairStyle, cap, acc === 'bow');
  if (acc === 'glasses') buildGlasses(b, head);
  if (acc === 'cap') buildCap(b, head);
  if (acc === 'hat') buildHat(b, head);
  if (acc === 'headscarf') buildHeadscarf(b, head);
  if (acc === 'kippah') buildKippah(b, head, proxy ? 0.024 : look.hairStyle === 'bald' ? 0 : 0.05);
  // (a little off the fabric: its surface between the measured samples may bulge more)
  if (top === 'hoodie') buildHoodieExtras(b, spec, (th, y) => head.torso.shirtR(th, y) + 0.004 * k, c.waistY, ms.neckY + 0.012 * k);
  if (look.accessory === 'backpack') buildBackpack(b, spec, head.torso.shirtR);
  if (b.triangleCount() > 0) parts.push(builderPart(b));

  const parents = Int8Array.from(data.parents);
  rest.set(hairInfo.pivotA, B.hairA * 3);
  rest.set(hairInfo.pivotB, B.hairB * 3);
  parents[B.hairA] = hairInfo.parentA === 'head' ? B.head : B.chest;
  parents[B.hairB] = hairInfo.chain ? B.hairA : parents[B.hairA];
  const merged = mergeParts(parts);
  return {
    key,
    spec,
    measured: ms,
    rest,
    parents,
    eyeHeight: ms.eyeY,
    lidTravel: 0.62,
    hair: hairInfo,
    ...merged,
  };
}

// ---- hair cards ---------------------------------------------------------------------------------------------------------

/** The hair cards for a look (null: the procedural hair: bald, or no hair data). */
function hairProxyOf(data: HumanData, look: CharacterLook): HairProxy | null {
  const hair = data.hair;
  if (!hair) return null;
  const fem = look.body === 'girl' || look.body === 'woman';
  const name: HairProxyName | null =
    look.hairStyle === 'short' ? (fem ? 'short-f' : 'short-m')
    : look.hairStyle === 'bob' ? 'bob'
    : look.hairStyle === 'buzz' ? 'buzz'
    : look.hairStyle === 'long' ? 'long'
    : look.hairStyle === 'ponytail' ? 'ponytail'
    : look.hairStyle === 'bun' ? 'bun'
    : look.hairStyle === 'curly' ? 'afro'
    : look.hairStyle === 'braids' ? 'braid'
    : null;
  return name ? (hair.styles.get(name) ?? null) : null;
}

/**
 * Fit hair cards to a variant: every proxy vertex is a weighted sum of three pool vertices plus an offset scaled
 * by the head's size along each axis. Skin weights come from the reference vertices; hair below the jaw follows
 * the neck and then the chest (it lies on the shoulders and the back). Normals lean outwards from the head (soft,
 * no flat cards).
 */
function hairCards(data: HumanData, v: Variant, h: HairProxy, ms: MeasuredSpec, centre: V3, press: { head: HeadCtx; line: (th: number) => number } | null): PartGeometry {
  const P = v.pos;
  const k = ms.H / 1.78;
  const sc = h.scale.map(([a, b, f], c) => Math.abs(P[a * 3 + c] - P[b * 3 + c]) / f);
  const n = h.proxyVerts;
  const pos = new Float32Array(n * 3);
  const si: [number, number, number, number][] = [];
  const sw: [number, number, number, number][] = [];
  const bw = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    bw.clear();
    for (let c = 0; c < 3; c++) {
      let x = h.d[i * 3 + c] * sc[c];
      for (let r = 0; r < 3; r++) x += h.w[i * 3 + r] * P[h.ref[i * 3 + r] * 3 + c];
      pos[i * 3 + c] = x;
    }
    for (let r = 0; r < 3; r++) {
      const w = Math.max(0, h.w[i * 3 + r]);
      const p = h.ref[i * 3 + r];
      for (let q = 0; q < 4; q++) {
        const sk = data.skinWeight[p * 4 + q];
        if (sk) bw.set(data.skinIndex[p * 4 + q], (bw.get(data.skinIndex[p * 4 + q]) ?? 0) + (w * sk) / 255);
      }
    }
    // below the jaw: the head's share hands over to the neck, then to the chest
    const y = pos[i * 3 + 1];
    const head = smooth(ms.shoulderY + 0.01 * k, ms.chinY + 0.01 * k, y);
    const chest = smooth(ms.chinY - 0.04 * k, ms.shoulderY - 0.06 * k, y);
    let total = 0;
    for (const w of bw.values()) total += w;
    const hs = total > 0 ? (bw.get(B.head) ?? 0) / total : 1;
    const out = new Map<number, number>();
    for (const [bone, w] of bw) if (bone !== B.head) out.set(bone, (w / (total || 1)) * head);
    out.set(B.head, hs * head);
    out.set(B.neck, (out.get(B.neck) ?? 0) + (1 - head) * (1 - chest));
    out.set(B.chest, (out.get(B.chest) ?? 0) + (1 - head) * chest);
    const list = [...out].filter(([, w]) => w > 1e-3).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = list.reduce((s0, [, w]) => s0 + w, 0) || 1;
    const a: [number, number, number, number] = [B.head, 0, 0, 0];
    const b: [number, number, number, number] = [0, 0, 0, 0];
    list.forEach(([bone, w], q) => {
      a[q] = bone;
      b[q] = w / sum;
    });
    if (!list.length) b[0] = 1;
    si.push(a);
    sw.push(b);
  }
  // under a cap (a hat, a kippah): the hair above its edge is pressed flat inside its dome (`buildCap`)
  if (press) {
    const capHead = press.head;
    const o = capHead.abs([0, 0, 0]);
    const u = capHead.u;
    const C = [0, 0.5, HEAD_ZC];
    for (let i = 0; i < n; i++) {
      const hx = pos[i * 3] / u;
      const hy = (pos[i * 3 + 1] - o[1]) / u;
      const hz = (pos[i * 3 + 2] - o[2]) / u;
      const th = Math.atan2(hx, hz - HEAD_ZC);
      const line = press.line(th);
      const f = smooth(line - 0.1, line + 0.02, hy);
      if (f <= 0) continue;
      // the skull's surface on the ray from the cap's centre through the vertex (a fraction of the way)
      let lo = 0;
      let hi = 1.5;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) / 2;
        const qy = C[1] + (hy - C[1]) * mid;
        const qr = Math.hypot(C[0] + (hx - C[0]) * mid, C[2] + (hz - C[2]) * mid - HEAD_ZC);
        const sp = capHead.scalp(th, qy);
        if (qy > 1.0 || qr > Math.hypot(sp[0], sp[2] - HEAD_ZC)) hi = mid;
        else lo = mid;
      }
      const dv = Math.hypot(hx - C[0], hy - C[1], hz - C[2]) || 1;
      // just outside the skull (the cap stands 0.034 out)
      const lim = lo + 0.016 / dv;
      if (lim >= 1) continue;
      const t = 1 + (lim - 1) * f;
      pos[i * 3] = (C[0] + (hx - C[0]) * t) * u;
      pos[i * 3 + 1] = o[1] + (C[1] + (hy - C[1]) * t) * u;
      pos[i * 3 + 2] = o[2] + (C[2] + (hz - C[2]) * t) * u;
    }
  }
  // normals: the cards' own (turned outwards) blended with the direction away from the head (an axis below it)
  const radial = (i: number): V3 => {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const dx = x - centre[0];
    const dy = y > centre[1] ? y - centre[1] : 0;
    const dz = z - centre[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    return [dx / l, dy / l, dz / l];
  };
  const acc = new Float32Array(n * 3);
  const t0 = h.lods[0];
  for (let i = 0; i < t0.length; i += 3) {
    const ia = h.src[t0[i]];
    const ib = h.src[t0[i + 1]];
    const ic = h.src[t0[i + 2]];
    const e1 = [pos[ib * 3] - pos[ia * 3], pos[ib * 3 + 1] - pos[ia * 3 + 1], pos[ib * 3 + 2] - pos[ia * 3 + 2]];
    const e2 = [pos[ic * 3] - pos[ia * 3], pos[ic * 3 + 1] - pos[ia * 3 + 1], pos[ic * 3 + 2] - pos[ia * 3 + 2]];
    let fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const r = radial(ia);
    if (fn[0] * r[0] + fn[1] * r[1] + fn[2] * r[2] < 0) fn = [-fn[0], -fn[1], -fn[2]];
    for (const q of [ia, ib, ic]) {
      acc[q * 3] += fn[0];
      acc[q * 3 + 1] += fn[1];
      acc[q * 3 + 2] += fn[2];
    }
  }
  const m = new WMesh(3);
  for (let j = 0; j < h.verts; j++) {
    const i = h.src[j];
    const r = radial(i);
    const l = Math.hypot(acc[i * 3], acc[i * 3 + 1], acc[i * 3 + 2]) || 1;
    const nx = 0.4 * (acc[i * 3] / l) + 0.6 * r[0];
    const ny = 0.4 * (acc[i * 3 + 1] / l) + 0.6 * r[1];
    const nz = 0.4 * (acc[i * 3 + 2] / l) + 0.6 * r[2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    m.add({
      p: [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]],
      n: [nx / nl, ny / nl, nz / nl],
      uv: [h.uv[j * 2] / 65535, h.uv[j * 2 + 1] / 65535],
      si: si[i],
      sw: sw[i],
      key: -1 - j,
    });
  }
  h.lods.forEach((t, level) => {
    for (let i = 0; i < t.length; i += 3) m.tri(level, t[i], t[i + 1], t[i + 2]);
  });
  return toGeometry(m, [`hair:${h.name}`]);
}

/** The body with the hidden triangles left out of every level (vertices are shared). */
function bodyGeometry(data: HumanData, v: Variant, covered: Uint8Array): PartGeometry {
  const part = data.parts.body;
  const n = part.verts;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const si = new Uint8Array(n * 4);
  const sw = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = part.pool[i];
    pos[i * 3] = v.pos[p * 3];
    pos[i * 3 + 1] = v.pos[p * 3 + 1];
    pos[i * 3 + 2] = v.pos[p * 3 + 2];
    nrm[i * 3] = v.nrm[p * 3];
    nrm[i * 3 + 1] = v.nrm[p * 3 + 1];
    nrm[i * 3 + 2] = v.nrm[p * 3 + 2];
    for (let k = 0; k < 4; k++) {
      si[i * 4 + k] = data.skinIndex[p * 4 + k];
      sw[i * 4 + k] = data.skinWeight[p * 4 + k];
    }
  }
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nrm, 3),
    uv: new THREE.BufferAttribute(part.uv, 2, true),
    skinIndex: new THREE.BufferAttribute(si, 4),
    skinWeight: new THREE.BufferAttribute(sw, 4, true),
  };
  const lods: THREE.BufferGeometry[] = [];
  const triangles: number[] = [];
  for (const t of part.lods.slice(0, 3)) {
    const keep: number[] = [];
    for (let i = 0; i < t.length; i += 3) {
      if (covered[t[i]] && covered[t[i + 1]] && covered[t[i + 2]]) continue;
      keep.push(t[i], t[i + 1], t[i + 2]);
    }
    const g = new THREE.BufferGeometry();
    for (const [key, a] of Object.entries(attrs)) g.setAttribute(key, a);
    g.setIndex(new THREE.Uint16BufferAttribute(keep, 1));
    g.addGroup(0, keep.length, 0);
    lods.push(g);
    triangles.push(keep.length / 3);
  }
  return { lods, mats: ['skin'], triangles };
}

/** A procedural (Builder) mesh as a part: its material groups are the builder's slots, coloured per vertex. */
function builderPart(b: Builder): PartGeometry {
  const g = b.build();
  const mats = SLOTS.map((s) => `proc-${s}`);
  // the same geometry at every level (accessories are small)
  return { lods: [g, g, g], mats, triangles: [b.triangleCount(), b.triangleCount(), b.triangleCount()] };
}

/**
 * All parts in one set of attributes; one index per level of detail with one group per material. A part without a
 * geometry at a level (eyelashes far away) is left out there.
 */
function mergeParts(parts: PartGeometry[]): Pick<HumanArrays, 'attrs' | 'mats' | 'levels' | 'triangles'> {
  const LEVELS = 3;
  const mats: string[] = [];
  const matIndex = (key: string) => {
    let i = mats.indexOf(key);
    if (i < 0) i = mats.push(key) - 1;
    return i;
  };
  let n = 0;
  const bases: number[] = [];
  const firstGeo = (p: PartGeometry) => p.lods.find((g) => g) ?? null;
  for (const p of parts) {
    bases.push(n);
    const g = firstGeo(p);
    if (g) n += g.getAttribute('position').count;
  }
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const si = new Uint8Array(n * 4);
  const sw = new Uint8Array(n * 4);
  let col: Float32Array | null = null;
  parts.forEach((p, pi) => {
    const g = firstGeo(p);
    if (!g) return;
    const base = bases[pi];
    const count = g.getAttribute('position').count;
    /** copy an attribute as floats (normalized integers → 0..1) or as bytes (`bytes`: 0..1 floats → 0..255) */
    const read = (name: string, size: number, out: Float32Array | Uint8Array, bytes = false) => {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      const arr = a.array;
      const div = a.normalized && !bytes ? (arr instanceof Uint16Array ? 65535 : arr instanceof Uint8Array ? 255 : 1) : 1;
      const mul = bytes && arr instanceof Float32Array ? 255 : 1;
      for (let i = 0; i < count * size; i++) out[base * size + i] = mul !== 1 ? Math.round((arr[i] as number) * mul) : (arr[i] as number) / div;
    };
    read('position', 3, pos);
    read('normal', 3, nrm);
    read('uv', 2, uv);
    read('skinIndex', 4, si, true);
    read('skinWeight', 4, sw, true);
    const c = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (c) {
      if (!col) col = new Float32Array(n * 3).fill(1);
      col.set((c.array as Float32Array).subarray(0, count * 3), base * 3);
    }
  });
  // float weights rounded to bytes must still sum to 255
  for (let i = 0; i < n; i++) {
    const s = sw[i * 4] + sw[i * 4 + 1] + sw[i * 4 + 2] + sw[i * 4 + 3];
    if (s !== 255 && s > 0) sw[i * 4] = Math.max(0, Math.min(255, sw[i * 4] + 255 - s));
  }
  const attrs: HumanArrays['attrs'] = { position: pos, normal: nrm, uv, skinIndex: si, skinWeight: sw };
  if (col) attrs.color = col;
  const levels: HumanArrays['levels'] = [];
  const triangles: number[] = [];
  for (let level = 0; level < LEVELS; level++) {
    const byMat: number[][] = mats.map(() => []);
    parts.forEach((p, pi) => {
      const g = level < p.lods.length ? p.lods[level] : null;
      if (!g) return;
      const idx = g.getIndex()!.array;
      const base = bases[pi];
      for (const grp of g.groups) {
        const list = (byMat[matIndex(p.mats[grp.materialIndex ?? 0])] ??= []);
        for (let i = grp.start; i < grp.start + grp.count; i++) list.push(idx[i] + base);
      }
    });
    const total = byMat.reduce((s2, l) => s2 + (l?.length ?? 0), 0);
    const index = n > 65535 ? new Uint32Array(total) : new Uint16Array(total);
    const groups: number[] = [];
    let o = 0;
    byMat.forEach((list, mi) => {
      if (!list?.length) return;
      groups.push(o, list.length, mi);
      index.set(list, o);
      o += list.length;
    });
    levels.push({ index, groups });
    triangles.push(total / 3);
  }
  return { attrs, mats, levels, triangles };
}

// ---- head and torso frames for the procedural hair and accessories ------------------------------------------------

/**
 * A `HeadCtx` over the realistic head, in the procedural head's conventions (head units: chin = 0, crown = 1;
 * the skull's vertical axis at z = HEAD_ZC), so the procedural hair, cap, glasses and bow fit it.
 */
interface HeadTable {
  tab: Float32Array;
  zc: number;
  eye: THREE.Vector3;
}
const NA = 48;
const NY = 40;
const Y0 = -0.25;
const Y1 = 1.05;

/** polar radius table of the bare head (per variant) */
function headTable(data: HumanData, v: Variant, ms: MeasuredSpec): HeadTable {
  if (v.head) return v.head;
  const u = ms.headH;
  const chinY = ms.chinY;
  const part = data.parts.body;
  const ear = (uu: number, vv: number) => uu > 0.815 && uu < 0.885 && ((vv > 0.6 && vv < 0.66) || (vv > 0.305 && vv < 0.365));
  const headVerts: number[] = [];
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < part.verts; i++) {
    const p = part.pool[i];
    let wHead = 0;
    for (let j = 0; j < 4; j++) if (data.skinIndex[p * 4 + j] === B.head || data.skinIndex[p * 4 + j] === B.lid) wHead += data.skinWeight[p * 4 + j] / 255;
    if (wHead < 0.5) continue;
    if (ear(part.uv[i * 2] / 65535, part.uv[i * 2 + 1] / 65535)) continue;
    headVerts.push(p);
    const y = (v.pos[p * 3 + 1] - chinY) / u;
    if (y > 0.55 && y < 0.85) {
      zMin = Math.min(zMin, v.pos[p * 3 + 2]);
      zMax = Math.max(zMax, v.pos[p * 3 + 2]);
    }
  }
  // the skull's axis: the middle of the cranium front to back
  const zc = (zMin + zMax) / 2;
  const tab = new Float32Array(NA * NY);
  for (const p of headVerts) {
    const x = v.pos[p * 3];
    const z = v.pos[p * 3 + 2] - zc;
    const yy = (v.pos[p * 3 + 1] - chinY) / u;
    if (yy < Y0 || yy > Y1) continue;
    const th = Math.atan2(x, z);
    const a = Math.floor(((th + Math.PI) / (Math.PI * 2)) * NA) % NA;
    const c = Math.max(0, Math.min(NY - 1, Math.floor(((yy - Y0) / (Y1 - Y0)) * NY)));
    tab[a * NY + c] = Math.max(tab[a * NY + c], Math.hypot(x, z) / u);
  }
  // fill empty cells from their neighbours
  for (let pass = 0; pass < 8; pass++) {
    let empty = 0;
    for (let a = 0; a < NA; a++) {
      for (let c = 0; c < NY; c++) {
        if (tab[a * NY + c] > 0) continue;
        let sum = 0;
        let n = 0;
        for (const [da, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const cc = c + dc;
          if (cc < 0 || cc >= NY) continue;
          const r = tab[((a + da + NA) % NA) * NY + cc];
          if (r > 0) {
            sum += r;
            n++;
          }
        }
        if (n) tab[a * NY + c] = sum / n;
        else empty++;
      }
    }
    if (!empty) break;
  }
  v.head = { tab, zc, eye: eyeCentre(data, v) };
  return v.head;
}

function headContext(data: HumanData, v: Variant, spec: Spec, ms: MeasuredSpec, top: TopStyle, shirtR?: (th: number, y: number) => number): HeadCtx {
  const u = ms.headH;
  const chinY = ms.chinY;
  const { tab, zc, eye: ec } = headTable(data, v, ms);
  const z0 = zc - HEAD_ZC * u;
  // the crown: the radius tends to 0 at the top
  const crown = (ms.H - chinY) / u;
  const radius = (th: number, y: number) => {
    const fa = ((((th + Math.PI) / (Math.PI * 2)) * NA) % NA + NA) % NA;
    const fc = Math.max(0, Math.min(NY - 1.001, ((y - Y0) / (Y1 - Y0)) * NY - 0.5));
    const a0 = Math.floor(fa) % NA;
    const a1 = (a0 + 1) % NA;
    const c0 = Math.floor(fc);
    const c1 = Math.min(NY - 1, c0 + 1);
    const ta = fa - Math.floor(fa);
    const tc = fc - c0;
    const r = (aa: number, cc: number) => tab[aa * NY + cc];
    let out = lerp(lerp(r(a0, c0), r(a1, c0), ta), lerp(r(a0, c1), r(a1, c1), ta), tc);
    // (the table measured the skull up to its top: only above it the radius closes)
    if (y > crown) out *= Math.sqrt(Math.max(0, 1 - Math.pow((y - crown) / (0.05 * crown), 2)));
    return out;
  };
  const abs = (p: readonly [number, number, number]): [number, number, number] => [p[0] * u, chinY + p[1] * u, z0 + p[2] * u];
  const scalp = (th: number, y: number): [number, number, number] => {
    const r = radius(th, y);
    return [Math.sin(th) * r, y, HEAD_ZC + Math.cos(th) * r];
  };
  const face = (x: number, y: number): [number, number, number] => {
    const th = Math.atan2(x, 0.4);
    const p = scalp(th, y);
    return [x, y, p[2]];
  };
  const k = ms.H / 1.78;
  const eye = { x: ec.x / u, y: (ec.y - chinY) / u, z: (ec.z - z0) / u, r: (0.0122 * k) / u, hw: (0.016 * k) / u, travel: 0.62 };
  // the procedural accessories read the cranium width from the face spec
  spec.face = { ...spec.face, skullW: radius(Math.PI / 2, 0.7) };
  const torso = torsoInfo(spec, ms, top);
  if (shirtR) torso.shirtR = shirtR;
  return { s: spec, u, abs, scalp, face, eye, torso };
}

function eyeCentre(data: HumanData, v: Variant): THREE.Vector3 {
  const part = data.parts.eyes;
  const c = new THREE.Vector3();
  let n = 0;
  for (let i = 0; i < part.verts; i++) {
    const p = part.pool[i];
    if (v.pos[p * 3] <= 0) continue;
    c.x += v.pos[p * 3];
    c.y += v.pos[p * 3 + 1];
    c.z += v.pos[p * 3 + 2];
    n++;
  }
  return c.multiplyScalar(1 / Math.max(1, n));
}

/** Torso surface (outside the top) for the backpack, the hood and long hair. */
function torsoInfo(spec: Spec, ms: MeasuredSpec, top: TopStyle): HeadCtx['torso'] {
  const k = ms.H / 1.78;
  const rows = ms.torso;
  const extra = (top === 'hoodie' ? 0.016 : 0.008) * k;
  const shirtR = (th: number, y: number) => {
    let i = 0;
    while (i < rows.length - 2 && y > rows[i + 1][0]) i++;
    const a = rows[i];
    const b = rows[i + 1];
    const t = clamp01((y - a[0]) / (b[0] - a[0] || 1));
    const rx = lerp(a[1], b[1], t) + extra;
    const rf = lerp(a[2], b[2], t) + extra;
    const rb = lerp(a[3], b[3], t) + extra;
    const s = Math.abs(Math.sin(th));
    const cz = Math.cos(th);
    const d = cz >= 0 ? rf : rb;
    return 1 / Math.pow(Math.pow(s / rx, 2.3) + Math.pow(Math.abs(cz) / d, 2.3), 1 / 2.3);
  };
  const torsoW = (_x: number, y: number): W => {
    const a = smooth(spec.spineY - 0.07 * k, spec.spineY + 0.05 * k, y);
    const c = smooth(spec.chestY - 0.08 * k, spec.chestY + 0.05 * k, y);
    return [B.hips, 1 - a, B.spine, a * (1 - c), B.chest, a * c];
  };
  return { shirtR, torsoW, collarY: ms.neckY, neckOpen: 0.1 };
}
