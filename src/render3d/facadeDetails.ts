/**
 * Small architectural details that make a box read as a house (all geometry goes through the level's /
 * roof's MeshBuilder, so it is batched with the walls): stone surrounds and roller shutters on windows,
 * outdoor AC units, door canopies, a plinth (base course), a band at each floor slab and a coping on
 * flat-roof parapets, gutters and downpipes on pitched roofs, and the solar water heater (דוד שמש) on
 * flat roofs. Variety comes from a hash of the opening / building id (stable between rebuilds).
 */
import * as THREE from 'three';
import type { Opening, Vec2 } from '../model/types';
import type { MeshBuilder, V3 } from './MeshBuilder';

export const TRIM = '__trim';
export const SHUTTER = '__shutter';
export const ALU = '__alu';
// (light painted parts share one material and dark ones another: fewer draw calls)
export const AC = TRIM;
export const PANEL = '__panel';
export const AC_GRILLE = PANEL;
export const GUTTER = TRIM;
export const TANK = '__alu';
export const CURB = '__curb';
export const CURB_RED = '__curbred';
export const CURB_WHITE = '__curbwhite';
export const MANHOLE = '__manhole';
export const DRAIN = '__drain';
/** weathering: a darker band at the foot of the walls and streaks under the windows (multiplied over the wall) */
export const DIRT = '__dirt';

let stripes: THREE.DataTexture | null = null;
/** roller shutter slats: a dark groove every slat (one texture row = one slat) */
function slatTexture(): THREE.DataTexture {
  if (stripes) return stripes;
  const H = 16;
  const data = new Uint8Array(4 * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y < 2 ? 0.55 : y < 4 ? 0.85 : y > 13 ? 1.05 : 1;
    for (let x = 0; x < 4; x++) {
      const i = (y * 4 + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.min(255, Math.round(235 * v));
      data[i + 3] = 255;
    }
  }
  stripes = new THREE.DataTexture(data, 4, H);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping;
  stripes.magFilter = THREE.LinearFilter;
  stripes.minFilter = THREE.LinearMipmapLinearFilter;
  stripes.generateMipmaps = true;
  stripes.colorSpace = THREE.SRGBColorSpace;
  stripes.needsUpdate = true;
  return stripes;
}

let dirtTex: THREE.DataTexture | null = null;
/**
 * Weathering as a multiply texture (white = no change). Bottom half (v 0…0.5): the splash band at the
 * foot of a wall, repeating along u; top half (v 0.5…1): the streak under a window sill, one across u.
 */
function dirtTexture(): THREE.DataTexture {
  if (dirtTex) return dirtTex;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  let seed = 1234567;
  const rnd = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  // 1D value noise per column (streaks) and a 2D one for blotches
  const cols = Array.from({ length: N }, () => rnd());
  const grid = Array.from({ length: 17 * 17 }, () => rnd());
  const noise2 = (x: number, y: number) => {
    const gx = x * 16;
    const gy = y * 16;
    const ix = Math.floor(gx) % 16;
    const iy = Math.min(15, Math.floor(gy));
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    const g = (i: number, j: number) => grid[(j % 17) * 17 + (i % 16)];
    const a = g(ix, iy) + (g(ix + 1, iy) - g(ix, iy)) * fx;
    const b = g(ix, iy + 1) + (g(ix + 1, iy + 1) - g(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  };
  const smooth = (x: number) => x * x * (3 - 2 * x);
  const colSmooth = (x: number) => {
    const i = Math.floor(x) % N;
    const f = smooth(x - Math.floor(x));
    return cols[i] + (cols[(i + 1) % N] - cols[i]) * f;
  };
  const dirt = [0.6, 0.53, 0.45];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N;
      let k: number;
      if (y < N / 2) {
        const v = y / (N / 2 - 1);
        const streak = 0.65 + 0.35 * colSmooth(u * 24);
        k = Math.pow(1 - smooth(Math.min(1, v)), 1.7) * streak * (0.75 + 0.5 * noise2(u, v * 0.5)) * 0.5;
      } else {
        const v = (y - N / 2) / (N / 2 - 1);
        const side = Math.pow(Math.sin(Math.PI * u), 0.7);
        const streak = Math.pow(colSmooth(u * 9 + 3), 1.5);
        k = Math.pow(smooth(Math.min(1, v)), 1.8) * side * (0.35 + 0.65 * streak) * 0.42;
      }
      const i = (y * N + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(255 * (1 - k * (1 - dirt[c])) - k * 40);
      data[i + 3] = 255;
    }
  }
  dirtTex = new THREE.DataTexture(data, N, N);
  dirtTex.colorSpace = THREE.SRGBColorSpace;
  dirtTex.wrapS = THREE.RepeatWrapping;
  dirtTex.wrapT = THREE.ClampToEdgeWrapping;
  dirtTex.magFilter = THREE.LinearFilter;
  dirtTex.minFilter = THREE.LinearMipmapLinearFilter;
  dirtTex.generateMipmaps = true;
  dirtTex.needsUpdate = true;
  return dirtTex;
}

// One 50 cm kerbstone, shared by painted and plain concrete.
// The bottom third is the dirt-stained face, the rest wraps around the lip.
let kerbMap: THREE.DataTexture | undefined;
function kerbTexture() {
  if (kerbMap) return kerbMap;
  const pixels = new Uint8Array(128 * 64 * 4);
  for (let i = 0; i < pixels.length / 4; i++) {
    const x = i % 128, y = Math.floor(i / 128);
    const fleck = (Math.imul(i ^ (i >>> 5), 2654435761) >>> 24) / 255;
    const seam = x === 0 || x === 127 ? 0.48 : 1;
    const grime = 1 - 0.36 * Math.max(0, 1 - y / 17);
    const value = Math.round((218 + fleck * 36) * seam * grime);
    pixels.fill(value, i * 4, i * 4 + 3);
    pixels[i * 4 + 3] = 255;
  }
  kerbMap = new THREE.DataTexture(pixels, 128, 64);
  kerbMap.wrapS = kerbMap.wrapT = THREE.RepeatWrapping;
  kerbMap.generateMipmaps = true;
  kerbMap.minFilter = THREE.LinearMipmapLinearFilter;
  kerbMap.magFilter = THREE.LinearFilter;
  kerbMap.needsUpdate = true;
  return kerbMap;
}

const materials = new Map<string, THREE.Material>();

/** The material of a detail key, or null for other keys (finishes). */
export function detailMaterial(key: string): THREE.Material | null {
  if (!key.startsWith('__')) return null;
  let m = materials.get(key);
  if (m) return m;
  switch (key) {
    case TRIM:
      m = new THREE.MeshStandardMaterial({ color: '#e9e3d6', roughness: 0.82 });
      break;
    case SHUTTER:
      m = new THREE.MeshStandardMaterial({ color: '#dedbd3', roughness: 0.55, metalness: 0.15, map: slatTexture() });
      break;
    case ALU:
      m = new THREE.MeshStandardMaterial({ color: '#c7cacd', roughness: 0.4, metalness: 0.6 });
      break;
    case PANEL:
      m = new THREE.MeshStandardMaterial({ color: '#1d2a3c', roughness: 0.18, metalness: 0.5 });
      break;
    case CURB:
      m = new THREE.MeshStandardMaterial({ color: '#c9c6be', map: kerbTexture(), roughness: 0.85 });
      break;
    case CURB_RED:
      m = new THREE.MeshStandardMaterial({ color: '#b8352c', map: kerbTexture(), roughness: 0.8 });
      break;
    case CURB_WHITE:
      m = new THREE.MeshStandardMaterial({ color: '#ecebe6', map: kerbTexture(), roughness: 0.8 });
      break;
    case MANHOLE:
      m = new THREE.MeshStandardMaterial({ color: '#4a4844', roughness: 0.55, metalness: 0.55 });
      break;
    case DIRT:
      // multiplied over what is behind it: darker by day and by night alike, no lighting of its own
      m = new THREE.MeshBasicMaterial({
        map: dirtTexture(),
        blending: THREE.MultiplyBlending,
        premultipliedAlpha: true,
        transparent: true,
        depthWrite: false,
        fog: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      break;
    case DRAIN: {
      const t = slatTexture().clone();
      t.needsUpdate = true;
      m = new THREE.MeshStandardMaterial({ color: '#4b4a47', roughness: 0.6, metalness: 0.5, map: t });
      break;
    }
    default:
      return null;
  }
  materials.set(key, m);
  return m;
}

/** A frame in plan: origin, unit direction `d` (along u), unit offset direction `n` (along o); y is up. */
export interface Frame {
  p: Vec2;
  d: Vec2;
  n: Vec2;
}

const at = (f: Frame, u: number, y: number, o: number): V3 => [f.p.x + f.d.x * u + f.n.x * o, y, f.p.y + f.d.y * u + f.n.y * o];

/**
 * An axis-aligned box in a frame: u0..u1 along d, y0..y1 up, o0..o1 along n. UVs in meters. The bottom is
 * left out unless asked (most details sit on something).
 */
export function frameBox(mb: MeshBuilder, key: string, f: Frame, u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, bottom = false): void {
  const d: V3 = [f.d.x, 0, f.d.y];
  const n: V3 = [f.n.x, 0, f.n.y];
  const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  const du = u1 - u0;
  const dy = y1 - y0;
  const dob = o1 - o0;
  // front (+n) and back (-n)
  mb.quad(key, at(f, u0, y0, o1), at(f, u1, y0, o1), at(f, u1, y1, o1), at(f, u0, y1, o1), n, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
  mb.quad(key, at(f, u0, y0, o0), at(f, u1, y0, o0), at(f, u1, y1, o0), at(f, u0, y1, o0), neg(n), [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
  // ends
  mb.quad(key, at(f, u0, y0, o0), at(f, u0, y0, o1), at(f, u0, y1, o1), at(f, u0, y1, o0), neg(d), [[0, 0], [dob, 0], [dob, dy], [0, dy]]);
  mb.quad(key, at(f, u1, y0, o0), at(f, u1, y0, o1), at(f, u1, y1, o1), at(f, u1, y1, o0), d, [[0, 0], [dob, 0], [dob, dy], [0, dy]]);
  // top, bottom
  mb.quad(key, at(f, u0, y1, o0), at(f, u1, y1, o0), at(f, u1, y1, o1), at(f, u0, y1, o1), [0, 1, 0], [[0, 0], [du, 0], [du, dob], [0, dob]]);
  if (bottom) mb.quad(key, at(f, u0, y0, o0), at(f, u1, y0, o0), at(f, u1, y0, o1), at(f, u0, y0, o1), [0, -1, 0], [[0, 0], [du, 0], [du, dob], [0, dob]]);
}

/** A cylinder along the frame's u axis (centre at offset o, height y), `seg` sides. */
export function frameCylinderU(mb: MeshBuilder, key: string, f: Frame, u0: number, u1: number, y: number, o: number, r: number, seg = 12): void {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const p = (u: number, a: number) => at(f, u, y + Math.sin(a) * r, o + Math.cos(a) * r);
    const am = (a0 + a1) / 2;
    const nn: V3 = [f.n.x * Math.cos(am), Math.sin(am), f.n.y * Math.cos(am)];
    mb.quad(key, p(u0, a0), p(u1, a0), p(u1, a1), p(u0, a1), nn, [[u0, a0 * r], [u1, a0 * r], [u1, a1 * r], [u0, a1 * r]]);
    // end caps
    mb.tri(key, at(f, u0, y, o), p(u0, a0), p(u0, a1), [-f.d.x, 0, -f.d.y], [[0, 0], [Math.cos(a0) * r, Math.sin(a0) * r], [Math.cos(a1) * r, Math.sin(a1) * r]]);
    mb.tri(key, at(f, u1, y, o), p(u1, a0), p(u1, a1), [f.d.x, 0, f.d.y], [[0, 0], [Math.cos(a0) * r, Math.sin(a0) * r], [Math.cos(a1) * r, Math.sin(a1) * r]]);
  }
}

/** Stable 0…1 hash of a string (+ salt). */
export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** window styles that get a stone surround and a roller shutter (the modern ones keep their slim look) */
const CLASSIC = /window-(standard|wide|small|tall)/;

/**
 * Exterior details of one opening in an exterior wall. `f`: the wall's frame with `n` pointing outside
 * and o = 0 on the wall's centre line; `half`: half the wall thickness; u0…u1: the opening along the wall.
 */
export function openingDetails(mb: MeshBuilder, f: Frame, o: Opening, u0: number, u1: number, half: number, wallH: number): void {
  const top = Math.min(o.sill + o.height, wallH);
  const face = half;
  if (o.type === 'window') {
    if (!CLASSIC.test(o.style)) return;
    // stone surround: lintel and jambs standing 3 cm out of the wall
    const s = 0.09;
    if (top + 0.15 < wallH) frameBox(mb, TRIM, f, u0 - s, u1 + s, top, top + 0.15, face - 0.01, face + 0.03, true);
    frameBox(mb, TRIM, f, u0 - s, u0, o.sill, top, face - 0.01, face + 0.03);
    frameBox(mb, TRIM, f, u1, u1 + s, o.sill, top, face - 0.01, face + 0.03);
    // roller shutter (תריס) in the reveal, a few centimetres behind the face, lowered by a different
    // amount on every window; its two side guides
    const r = hash01(o.id, 7);
    const lowered = r < 0.25 ? 0.12 : r < 0.5 ? 0.3 : r < 0.75 ? 0.48 : r < 0.92 ? 0.7 : 0.97;
    const h = (top - o.sill) * lowered;
    const so = face - 0.055;
    frameBox(mb, SHUTTER, f, u0 + 0.025, u1 - 0.025, top - h, top, so - 0.015, so, true);
    frameBox(mb, ALU, f, u0, u0 + 0.03, o.sill, top, so - 0.03, so + 0.01);
    frameBox(mb, ALU, f, u1 - 0.03, u1, o.sill, top, so - 0.03, so + 0.01);
    // an outdoor AC unit under some of the windows
    const w = u1 - u0;
    if (o.sill >= 0.95 && w >= 0.9 && hash01(o.id, 11) < 0.33) {
      const c = (u0 + u1) / 2 + (hash01(o.id, 13) < 0.5 ? -0.15 : 0.15);
      const y0 = o.sill - 0.82;
      const y1 = y0 + 0.56;
      frameBox(mb, AC, f, c - 0.41, c + 0.41, y0, y1, face, face + 0.3, true);
      // fan grille on the front, and the two wall brackets
      frameBox(mb, AC_GRILLE, f, c - 0.3, c + 0.12, y0 + 0.08, y1 - 0.08, face + 0.3, face + 0.305);
      for (const bu of [c - 0.3, c + 0.3]) frameBox(mb, ALU, f, bu - 0.015, bu + 0.015, y0 - 0.04, y0, face, face + 0.33, true);
    }
    return;
  }
  if (o.type === 'door' && o.sill < 0.05 && top + 0.5 < wallH + 0.4) {
    // a concrete canopy over the door
    frameBox(mb, TRIM, f, u0 - 0.35, u1 + 0.35, top + 0.12, top + 0.22, face, face + 0.95, true);
    // and a stone frame around it
    frameBox(mb, TRIM, f, u0 - 0.1, u0, 0, top, face - 0.01, face + 0.03);
    frameBox(mb, TRIM, f, u1, u1 + 0.1, 0, top, face - 0.01, face + 0.03);
  }
}

/** Plinth (base course) along an exterior wall face, from below the ground to `h`, `out` in front of it. */
export function plinth(mb: MeshBuilder, key: string, f: Frame, u0: number, u1: number, half: number, foot: number, h = 0.42, out = 0.025): void {
  if (u1 - u0 < 0.05) return;
  frameBox(mb, key, f, u0, u1, foot, h, half - 0.01, half + out);
}

/** height of the ceiling cornice */
export const CORNICE_H = 0.1;

/**
 * A plaster cornice along a wall face where it meets the ceiling at `ceil`: a fascia and a chamfered
 * cove. The face is at offset `half`; `inA` / `inB` say whether the ends meet an inner corner
 * (1: the cove's ceiling edge is shortened by its depth), an outer one (-1: lengthened) or nothing (0).
 */
export function cornice(mb: MeshBuilder, key: string, f: Frame, u0: number, u1: number, inA: number, inB: number, half: number, ceil: number): void {
  if (u1 - u0 < 0.05) return;
  const lip = 0.012;
  const depth = 0.075;
  const y0 = ceil - CORNICE_H;
  const y1 = ceil - 0.07;
  const n: V3 = [f.n.x, 0, f.n.y];
  const a = (o: number) => u0 + inA * (o - half);
  const b = (o: number) => u1 - inB * (o - half);
  const L = u1 - u0;
  // the fascia, and its 12 mm underside: seen edge-on, thinner than a pixel, that is a dotted line unless it
  // is shaded like the face (a rounded-over edge)
  mb.quad(key, at(f, a(half), y0 - 0.004, half), at(f, b(half), y0 - 0.004, half), at(f, b(half + lip), y0, half + lip), at(f, a(half + lip), y0, half + lip), [f.n.x * 0.98, -0.18, f.n.y * 0.98], [[0, 0], [L, 0], [L, lip], [0, lip]]);
  mb.quad(key, at(f, a(half + lip), y0, half + lip), at(f, b(half + lip), y0, half + lip), at(f, b(half + lip), y1, half + lip), at(f, a(half + lip), y1, half + lip), n, [[0, 0], [L, 0], [L, y1 - y0], [0, y1 - y0]]);
  // the cove, facing down into the room
  const cove = new THREE.Vector3(f.n.x * 0.07, -(depth - lip), f.n.y * 0.07).normalize();
  mb.quad(key, at(f, a(half + lip), y1, half + lip), at(f, b(half + lip), y1, half + lip), at(f, b(half + depth), ceil, half + depth), at(f, a(half + depth), ceil, half + depth), [cove.x, cove.y, cove.z], [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
}

/** Flat architraves around a door on a wall face: two jambs and a head, 7 cm wide. */
export function architrave(mb: MeshBuilder, key: string, f: Frame, u0: number, u1: number, top: number, half: number, wallH: number): void {
  const w = 0.07;
  const o = half + 0.016;
  const head = Math.min(wallH - 0.01, top + w);
  const n: V3 = [f.n.x, 0, f.n.y];
  // a board with rounded-over edges: its 16 mm sides are shaded nearly like its face. Seen across a room
  // they are thinner than a pixel, and square ones drew a dashed dark line beside every door
  const board = (a: number, b: number, y0: number, y1: number, sides: { a?: boolean; b?: boolean; top?: boolean; bottom?: boolean }): void => {
    const edge = (du: number, dy: number): V3 => [f.n.x * 0.98 + f.d.x * du, dy, f.n.y * 0.98 + f.d.y * du];
    const back = half - 0.001;
    mb.quad(key, at(f, a, y0, o), at(f, b, y0, o), at(f, b, y1, o), at(f, a, y1, o), n, [[a, y0], [b, y0], [b, y1], [a, y1]]);
    if (sides.a) mb.quad(key, at(f, a, y0, back), at(f, a, y0, o), at(f, a, y1, o), at(f, a, y1, back), edge(-0.18, 0), [[0, y0], [0.02, y0], [0.02, y1], [0, y1]]);
    if (sides.b) mb.quad(key, at(f, b, y0, back), at(f, b, y0, o), at(f, b, y1, o), at(f, b, y1, back), edge(0.18, 0), [[0, y0], [0.02, y0], [0.02, y1], [0, y1]]);
    if (sides.top) mb.quad(key, at(f, a, y1, back), at(f, b, y1, back), at(f, b, y1, o), at(f, a, y1, o), edge(0, 0.18), [[a, 0], [b, 0], [b, 0.02], [a, 0.02]]);
    if (sides.bottom) mb.quad(key, at(f, a, y0, back), at(f, b, y0, back), at(f, b, y0, o), at(f, a, y0, o), edge(0, -0.18), [[a, 0], [b, 0], [b, 0.02], [a, 0.02]]);
  };
  const lintel = head > top + 0.01;
  board(u0 - w, u0, 0, head, { a: true, b: true, top: true });
  board(u1, u1 + w, 0, head, { a: true, b: true, top: true });
  if (lintel) board(u0, u1, top, head, { top: true, bottom: true });
}

/**
 * Weathering on an outside wall face: the splash band at its foot (over the plinth, then the wall) along
 * u0…u1. The face is at offset `half`; `plinthOut` is how far the plinth stands out of it.
 */
export function footDirt(mb: MeshBuilder, f: Frame, u0: number, u1: number, half: number, plinthH: number, plinthOut: number, top = 1.05): void {
  if (u1 - u0 < 0.05) return;
  const n: V3 = [f.n.x, 0, f.n.y];
  const band = (o: number, y0: number, y1: number) => {
    // (the texture's band spans 1.05 m: a lower top just cuts it off)
    const v0 = (y0 / 1.05) * 0.48 + 0.01;
    const v1 = (y1 / 1.05) * 0.48 + 0.01;
    mb.quad(DIRT, at(f, u0, y0, o), at(f, u1, y0, o), at(f, u1, y1, o), at(f, u0, y1, o), n, [[u0 / 2.5, v0], [u1 / 2.5, v0], [u1 / 2.5, v1], [u0 / 2.5, v1]]);
  };
  if (plinthH > 0) band(half + plinthOut + 0.002, 0, plinthH);
  if (top > plinthH + 0.02) band(half + 0.002, plinthH, top);
}

/** Weathering: a streak washed down the wall under a window sill (u0…u1 is the opening). */
export function sillStreak(mb: MeshBuilder, f: Frame, u0: number, u1: number, half: number, sill: number, floor: number): void {
  const len = Math.min(1.1, sill - floor - 0.05);
  if (len < 0.25 || u1 - u0 < 0.3) return;
  const n: V3 = [f.n.x, 0, f.n.y];
  const o = half + 0.002;
  const a = u0 - 0.04;
  const b = u1 + 0.04;
  const y1 = sill - 0.02;
  const y0 = y1 - len;
  mb.quad(DIRT, at(f, a, y0, o), at(f, b, y0, o), at(f, b, y1, o), at(f, a, y1, o), n, [[0, 0.51], [1, 0.51], [1, 0.99], [0, 0.99]]);
}
