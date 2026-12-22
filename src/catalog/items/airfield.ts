import * as THREE from 'three';
import type { FurnitureDef, ItemSize, ResizeSpec } from '../types';
import { cityTemplate, type CityMesh } from './city/cityGeo';
import { CB } from './city/cityFacade';
import { CM } from './city/cityMaterials';

/**
 * Airfield and helipad items (site props): runway markings and lights, a taxiway's centre line and
 * lights, an apron with parking stands, a control tower, a hangar, a windsock, a helideck (raised on
 * legs for roofs) and the street sign of a roof helipad. Built like the city's buildings (a few merged
 * meshes per item, one per material, cached per size: catalog/items/city/cityGeo.ts). The surfaces
 * themselves are site areas (asphalt, concrete: see model/airfields.ts) – the markings lie on them.
 * Lights are emissive (brighter after dark), never `THREE.Light`s.
 */

const GROUP = 'שדה תעופה';

/** parking stands of an apron item (local x, z; the aircraft faces local −X, towards the taxiway) */
export function apronStands(w: number, d: number): Array<{ x: number; z: number; heli: boolean }> {
  const out: Array<{ x: number; z: number; heli: boolean }> = [];
  const n = Math.max(1, Math.floor((d - 8) / 30));
  const z0 = -((n - 1) * 30) / 2;
  for (let i = 0; i < n; i++) out.push({ x: Math.min(w / 2 - 14, 6), z: z0 + i * 30, heli: i === n - 1 && n > 2 });
  return out;
}


type Bucket = ReturnType<CityMesh['bucket']>;

// paint lies just above the site areas (0.018 m): pulled forward in depth so that it never flickers from the air
const paintCache = new Map<string, THREE.MeshStandardMaterial>();
function paint(color: string): THREE.MeshStandardMaterial {
  let m = paintCache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    paintCache.set(color, m);
  }
  return m;
}

const PAINT_Y = 0.03;

/** a flat painted rectangle (local x0..x1, z0..z1) */
function rect(m: CityMesh, b: Bucket, x0: number, z0: number, x1: number, z1: number, y = PAINT_Y): void {
  m.quad(b, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], [
    [x0, -z1],
    [x1, -z1],
    [x1, -z0],
    [x0, -z0],
  ]);
}

/** a flat ring (or disc with r0 = 0) of `seg` pieces */
function ring(m: CityMesh, b: Bucket, cx: number, cz: number, r0: number, r1: number, seg = 32, y = PAINT_Y): void {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const p = (r: number, a: number): [number, number, number] => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    m.quad(b, p(r0, a0), p(r1, a0), p(r1, a1), p(r0, a1), [0, 1, 0], [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
  }
}

// seven-segment digits for the runway numbers: a b c d e f g
const SEGMENTS: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg' };

/** a digit centred at (cx, cz): `up` = its top's direction along z (±1), `right` = along x (±1) */
function digit(m: CityMesh, b: Bucket, ch: string, cx: number, cz: number, up: number, right: number, W = 3.6, H = 9, t = 0.9): void {
  const seg: Record<string, [number, number, number, number]> = {
    a: [-W / 2, H / 2 - t, W / 2, H / 2],
    b: [W / 2 - t, 0, W / 2, H / 2],
    c: [W / 2 - t, -H / 2, W / 2, 0],
    d: [-W / 2, -H / 2, W / 2, -H / 2 + t],
    e: [-W / 2, -H / 2, -W / 2 + t, 0],
    f: [-W / 2, 0, -W / 2 + t, H / 2],
    g: [-W / 2, -t / 2, W / 2, t / 2],
  };
  for (const k of SEGMENTS[ch] ?? '') {
    const [x0, y0, x1, y1] = seg[k];
    const ax = cx + x0 * right;
    const bx = cx + x1 * right;
    const az = cz + y0 * up;
    const bz = cz + y1 * up;
    rect(m, b, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
  }
}

/** a small light fitting on the ground (emissive: brighter after dark) */
function lamp(m: CityMesh, glow: Bucket, x: number, z: number, h = 0.32, r = 0.12): void {
  m.box(glow, x - r, 0, z - r, x + r, h, z + r, 'bottom');
}

const glowMat = (color: string, night = 4) => CM.glow(color, 0.25, night, color);

// ---- runway ----------------------------------------------------------------------------------------

/** the edge lights stand this far out of the runway's paved width (inside the item) */
export const RUNWAY_MARGIN = 4;

function buildRunway(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}`);
  const m = cb.m;
  const white = cb.mat(paint('#f1f1ec'), false, 'both');
  const W = s.w / 2 - RUNWAY_MARGIN;
  const D = s.d / 2;
  // side stripes
  rect(m, white, -W + 1, -D + 2, -W + 1.9, D - 2);
  rect(m, white, W - 1.9, -D + 2, W - 1, D - 2);
  for (const end of [1, -1]) {
    // threshold bar and "piano keys" (the end at local +end·Z)
    const zEdge = end * (D - 2);
    rect(m, white, -W + 1, Math.min(zEdge, zEdge - end * 1.5), W - 1, Math.max(zEdge, zEdge - end * 1.5));
    const keys = Math.max(4, Math.floor((2 * W - 6) / 3.6 / 2) * 2);
    const kw = 1.8;
    for (let i = 0; i < keys; i++) {
      const side = i < keys / 2 ? -1 : 1;
      const k = i < keys / 2 ? i : i - keys / 2;
      const x = side * (2.2 + k * (kw + 1.6) + kw / 2);
      const z0 = end * (D - 6);
      const z1 = end * (D - 36);
      rect(m, white, x - kw / 2, Math.min(z0, z1), x + kw / 2, Math.max(z0, z1));
    }
    // the runway number, read by a pilot landing towards −end·Z: north end = 18, south end = 36 (rotation 0)
    const num = end > 0 ? '36' : '18';
    const up = -end;
    const right = end;
    const zc = end * (D - 50);
    digit(m, white, num[0], -2.8 * right, zc, up, right);
    digit(m, white, num[1], 2.8 * right, zc, up, right);
    // aiming point markings
    for (const side of [-1, 1]) {
      const z0 = end * (D - 120);
      const z1 = end * (D - 165);
      rect(m, white, side * 4.5 - (side > 0 ? 0 : 3.6), Math.min(z0, z1), side * 4.5 + (side > 0 ? 3.6 : 0), Math.max(z0, z1));
    }
  }
  // centre line dashes
  for (let z = -D + 62; z + 30 < D - 62; z += 50) rect(m, white, -0.45, z, 0.45, z + 30);
  // lights: edges (white), the ends (green)
  const edge = cb.mat(glowMat('#fff2cf'), false, 'both');
  const green = cb.mat(glowMat('#3dff7a'), false, 'both');
  const n = Math.max(2, Math.round(s.d / 60));
  const lh = Math.min(0.32, s.h);
  for (let i = 0; i <= n; i++) {
    const z = -D + 1 + ((s.d - 2) * i) / n;
    lamp(m, edge, -W - 1.2, z, lh);
    lamp(m, edge, W + 1.2, z, lh);
  }
  for (const end of [1, -1]) for (let x = -W + 1; x <= W - 1 + 1e-6; x += 3) lamp(m, green, x, end * (D - 0.4), Math.min(0.28, s.h));
  const g = cb.toObject(id, 2000);
  g.userData.anchors = { boxes: [] };
  return g;
}

// ---- taxiway ---------------------------------------------------------------------------------------

function buildTaxiway(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}`);
  const m = cb.m;
  const yellow = cb.mat(paint('#f2c230'), false, 'both');
  const W = s.w / 2;
  const D = s.d / 2;
  rect(m, yellow, -0.15, -D, 0.15, D);
  rect(m, yellow, -W + 0.9, -D, -W + 1.1, D);
  rect(m, yellow, W - 1.1, -D, W - 0.9, D);
  const blue = cb.mat(glowMat('#3d7bff', 3.5), false, 'both');
  const n = Math.max(2, Math.round(s.d / 30));
  for (let i = 0; i <= n; i++) {
    const z = -D + 0.2 + ((s.d - 0.4) * i) / n;
    lamp(m, blue, -W + 0.3, z, Math.min(0.3, s.h), 0.1);
    lamp(m, blue, W - 0.3, z, Math.min(0.3, s.h), 0.1);
  }
  const g = cb.toObject(id, 1500);
  g.userData.anchors = { boxes: [] };
  return g;
}

// ---- apron -----------------------------------------------------------------------------------------

function buildApron(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}`);
  const m = cb.m;
  const yellow = cb.mat(paint('#f2c230'), false, 'both');
  const white = cb.mat(paint('#f1f1ec'), false, 'both');
  const W = s.w / 2;
  const D = s.d / 2;
  // the taxi lane along the −X edge and a lead-in line, a stop bar and wing-tip marks for every stand
  rect(m, yellow, -W + 7.85, -D + 2, -W + 8.15, D - 2);
  for (const st of apronStands(s.w, s.d)) {
    if (st.heli) {
      ring(m, yellow, st.x, st.z, 8.2, 8.7, 40);
      rect(m, white, st.x - 2.6, st.z - 3.6, st.x - 1.6, st.z + 3.6);
      rect(m, white, st.x + 1.6, st.z - 3.6, st.x + 2.6, st.z + 3.6);
      rect(m, white, st.x - 1.6, st.z - 0.5, st.x + 1.6, st.z + 0.5);
      continue;
    }
    rect(m, yellow, -W + 8, st.z - 0.15, st.x + 4, st.z + 0.15);
    rect(m, yellow, st.x + 4, st.z - 2, st.x + 4.4, st.z + 2);
    rect(m, white, st.x - 3, st.z - 13.5, st.x + 9, st.z - 13.3);
    rect(m, white, st.x - 3, st.z + 13.3, st.x + 9, st.z + 13.5);
  }
  // edge lights
  const blue = cb.mat(glowMat('#3d7bff', 3.5), false, 'both');
  const lh = Math.min(0.3, s.h);
  for (let z = -D + 0.3; z <= D - 0.3 + 1e-6; z += 25) lamp(m, blue, W - 0.3, z, lh, 0.1);
  for (let x = -W + 12; x <= W - 0.3 + 1e-6; x += 25) {
    lamp(m, blue, x, -D + 0.3, lh, 0.1);
    lamp(m, blue, x, D - 0.3, lh, 0.1);
  }
  const g = cb.toObject(id, 1500);
  g.userData.anchors = { boxes: [] };
  return g;
}

// ---- control tower ---------------------------------------------------------------------------------

function buildTower(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  const wall = cb.wall('plaster', '#e9e4d8');
  const concrete = cb.wall('concrete', '#c9c4b8');
  const dark = cb.mat(CM.metal('#2c3136', 0.5, 0.4));
  const glass = cb.mat(CM.railGlass(), false);
  const W = s.w / 2;
  const H = s.h;
  const cabY = H - 6.5;
  // the base building with a band of windows and a door at the front (+Z)
  // (windows and door stand proud of the wall: two surfaces in one plane flicker)
  const F = W - 0.05;
  m.box(wall, -F, 0, -F, F, 4, F, 'bottom');
  for (const side of [-1, 1]) m.box(glass, -W + 0.8, 1.3, side * F - 0.02 * (1 - side), W - 0.8, 2.6, side * F + 0.02 * (1 + side), '');
  m.box(dark, -0.9, 0, F - 0.04, 0.9, 2.3, W);
  // the shaft
  m.box(concrete, -2, 4, -2, 2, cabY, 2, 'bottom');
  for (let y = 6; y < cabY - 1; y += 3) m.box(glass, -0.5, y, 1.98, 0.5, y + 1.2, 2.04);
  // the cab: a balcony slab, slanted glass all round, a roof with an overhang
  const cw = Math.min(W - 1.1, 3.8);
  m.box(concrete, -cw - 0.6, cabY, -cw - 0.6, cw + 0.6, cabY + 0.4, cw + 0.6);
  m.box(dark, -cw, cabY + 0.4, -cw, cw, cabY + 1.2, cw);
  const y0 = cabY + 1.2;
  const y1 = cabY + 4;
  const o = 0.35;
  const sides: Array<[number, number, number, number]> = [
    [-cw, cw, cw, cw],
    [cw, cw, cw, -cw],
    [cw, -cw, -cw, -cw],
    [-cw, -cw, -cw, cw],
  ];
  for (const [ax, az, bx, bz] of sides) {
    const nx = (az === bz ? 0 : Math.sign(ax)) || 0;
    const nz = (ax === bx ? 0 : Math.sign(az)) || 0;
    const n: [number, number, number] = [nx, 0.25, nz];
    m.quad(glass, [ax, y0, az], [bx, y0, bz], [bx + nx * o + (bx - ax) * 0.04, y1, bz + nz * o + (bz - az) * 0.04], [ax + nx * o - (bx - ax) * 0.04, y1, az + nz * o - (bz - az) * 0.04], n, [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
  }
  for (const [x, z] of [
    [-cw, -cw],
    [cw, -cw],
    [cw, cw],
    [-cw, cw],
  ])
    m.box(dark, x - 0.08 + Math.sign(x) * 0.15, y0, z - 0.08 + Math.sign(z) * 0.15, x + 0.08 + Math.sign(x) * 0.15, y1, z + 0.08 + Math.sign(z) * 0.15);
  m.box(wall, -cw - 1, y1, -cw - 1, cw + 1, y1 + 0.5, cw + 1);
  // antenna and beacon on the roof
  m.cylY(dark, 1.2, y1 + 0.5, -1.2, 0.06, H - y1 - 0.5, 6);
  m.box(cb.mat(glowMat('#ff2a1a', 4), false), 1.08, H - 0.15, -1.32, 1.32, H, -1.08);
  m.box(cb.mat(glowMat('#9dffb0', 3.5), false), -0.4, y1 + 0.5, -0.4, 0.4, y1 + 1.1, 0.4);
  m.boxes.push({ x: 0, z: 0, w: s.w, d: s.d, h: s.h });
  return cb.toObject(id, 600);
}

// ---- hangar ----------------------------------------------------------------------------------------

function buildHangar(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  const sheet = cb.mat(CM.metal('#b9bec2', 0.55, 0.55));
  const roof = cb.mat(CM.metal('#8f969b', 0.5, 0.6));
  const frame = cb.mat(CM.metal('#4e5a63', 0.5, 0.5));
  const floor = cb.mat(CM.matte('#a9a7a1', 0.9), false);
  const W = s.w / 2;
  const D = s.d / 2;
  const wallH = s.h * 0.55;
  const t = 0.25;
  // side and back walls
  // (a little inside the frame of the door: two surfaces in one plane flicker)
  const out = 0.04;
  m.box(sheet, -W + out, 0, -D, -W + t, wallH, D - out, 'bottom');
  m.box(sheet, W - t, 0, -D, W - out, wallH, D - out, 'bottom');
  m.box(sheet, -W, 0, -D, W, wallH, -D + t, 'bottom');
  // the arched roof (a barrel vault along Z) and its gable ends
  const seg = 12;
  const rise = s.h - wallH;
  const arc = (i: number): [number, number] => {
    const a = Math.PI - (i / seg) * Math.PI;
    return [Math.cos(a) * W, wallH + Math.sin(a) * rise];
  };
  for (let i = 0; i < seg; i++) {
    const [x0, y0] = arc(i);
    const [x1, y1] = arc(i + 1);
    const nx = -(y1 - y0);
    const ny = x1 - x0;
    const l = Math.hypot(nx, ny);
    m.quad(roof, [x0, y0, -D], [x1, y1, -D], [x1, y1, D], [x0, y0, D], [nx / l, ny / l, 0], [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
    // the back gable: a fan from the middle of the wall top; the front one above the door
    for (const z of [-D, D - out]) {
      const n: [number, number, number] = [0, 0, z > 0 ? 1 : -1];
      m.quad(sheet, [0, wallH, z], [x0, y0, z], [x1, y1, z], [0, wallH, z], n, [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]);
    }
  }
  // the door opening's frame, the door leaves pushed aside, a floor
  m.box(frame, -W, wallH - 0.6, D - 0.3, W, wallH + out, D);
  m.box(frame, -W, 0, D - 0.4, -W + 0.6, wallH, D);
  m.box(frame, W - 0.6, 0, D - 0.4, W, wallH, D);
  m.box(sheet, -W + 0.3, 0, D - 1.2, -W + 0.6, wallH - 0.7, D - 0.5);
  m.box(sheet, W - 0.6, 0, D - 1.2, W - 0.3, wallH - 0.7, D - 0.5);
  m.box(floor, -W + t, 0, -D + t, W - t, 0.04, D, 'bottom');
  // lamps under the roof and a sign light over the door
  const lampM = cb.mat(glowMat('#fff6e0', 3), false);
  for (let z = -D + 4; z < D - 2; z += 7) m.box(lampM, -0.6, s.h - rise * 0.25, z - 0.3, 0.6, s.h - rise * 0.25 + 0.15, z + 0.3);
  m.box(cb.mat(glowMat('#ff2a1a', 4), false), -0.15, s.h - 0.55, D - 0.25, 0.15, s.h - 0.25, D);
  // solid walls (the door side is open: aircraft roll in and out)
  m.boxes.push({ x: -W + t / 2, z: 0, w: t, d: s.d, h: s.h });
  m.boxes.push({ x: W - t / 2, z: 0, w: t, d: s.d, h: s.h });
  m.boxes.push({ x: 0, z: -D + t / 2, w: s.w, d: t, h: s.h });
  return cb.toObject(id, 700);
}

// ---- windsock --------------------------------------------------------------------------------------

function buildWindsock(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  const pole = cb.mat(CM.metal('#d9d6cf', 0.5, 0.4));
  const orange = cb.mat(CM.matte('#ff6a1a', 0.8));
  const white = cb.mat(CM.matte('#f4f2ec', 0.8));
  const k = s.h / 6.5;
  const pz = -s.d / 2 + Math.max(0.15, 0.12 * k);
  const R0 = Math.min(0.45 * k, s.w / 2 - 0.02);
  const top = s.h - 0.25 * k - R0;
  m.cylY(pole, 0, 0, pz, Math.min(0.07, s.w / 2), s.h - 0.18 * k, 8);
  m.box(cb.mat(glowMat('#ff2a1a', 4), false), -0.1 * k, s.h - 0.18 * k, pz - 0.1 * k, 0.1 * k, s.h, pz + 0.1 * k);
  // the sock: five bands from the hoop out along +Z, drooping a little
  const len = s.d - 0.4;
  const R = R0;
  const n = 5;
  const seg = 10;
  for (let i = 0; i < n; i++) {
    const z0 = 0.1 + (i / n) * len;
    const z1 = 0.1 + ((i + 1) / n) * len;
    const r0 = R * (1 - (i / n) * 0.5);
    const r1 = R * (1 - ((i + 1) / n) * 0.5);
    const y0 = top - (z0 / len) ** 2 * 0.5 * k;
    const y1 = top - (z1 / len) ** 2 * 0.5 * k;
    const b = i % 2 === 0 ? orange : white;
    for (let j = 0; j < seg; j++) {
      const a0 = (j / seg) * Math.PI * 2;
      const a1 = ((j + 1) / seg) * Math.PI * 2;
      const p = (r: number, a: number, y: number, z: number): [number, number, number] => [Math.cos(a) * r, y + Math.sin(a) * r, pz + z];
      const am = (a0 + a1) / 2;
      m.quad(b, p(r0, a0, y0, z0), p(r0, a1, y0, z0), p(r1, a1, y1, z1), p(r1, a0, y1, z1), [Math.cos(am), Math.sin(am), 0], [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]);
    }
  }
  m.boxes.push({ x: 0, z: pz, w: 0.2, d: 0.2, h: s.h });
  return cb.toObject(id, 300);
}

// ---- helideck --------------------------------------------------------------------------------------

/** deck thickness of a helideck item */
export const HELIDECK_SLAB = 0.3;
/** the deck's top lies this far under the item's height (the railing of the safety net stands above it) */
export const HELIDECK_RAIL = 0.3;
/** the safety net sticks out this far round the deck (inside the item) */
export const HELIDECK_NET = 1.45;
const NET = HELIDECK_NET;

function buildHelideck(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  const W = s.w / 2 - NET;
  const D = s.d / 2 - NET;
  const top = s.h - HELIDECK_RAIL;
  const y0 = Math.max(0, top - HELIDECK_SLAB);
  const deck = cb.mat(CM.matte('#3f4a47', 0.85));
  const steel = cb.mat(CM.metal('#59636b', 0.5, 0.55));
  // (a low deck is solid down to the roof, a high one stands on legs)
  const legs = y0 > 0.45;
  m.box(deck, -W, legs ? y0 : 0, -D, W, top, D, legs ? '' : 'bottom');
  if (legs) {
    const at = [-1, 0, 1];
    for (const i of at)
      for (const j of at) {
        if (i === 0 && j === 0) continue;
        const x = i * (W - 0.6);
        const z = j * (D - 0.6);
        m.box(steel, x - 0.18, 0, z - 0.18, x + 0.18, y0, z + 0.18, 'bottom');
      }
    m.box(steel, -W, y0 - 0.35, -0.15, W, y0, 0.15);
    m.box(steel, -0.15, y0 - 0.35, -D, 0.15, y0, D);
  }
  // markings: the yellow touch-down circle, a white H, the white edge line
  const yP = top + 0.006;
  const yellow = cb.mat(paint('#f2c230'), false);
  const white = cb.mat(paint('#f4f3ee'), false);
  const R = Math.min(W, D) * 0.62;
  ring(m, yellow, 0, 0, R - 0.5, R, 40, yP);
  const hh = R * 0.55;
  rect(m, white, -hh * 0.62, -hh, -hh * 0.62 + 0.7, hh, yP);
  rect(m, white, hh * 0.62 - 0.7, -hh, hh * 0.62, hh, yP);
  rect(m, white, -hh * 0.62 + 0.7, -0.35, hh * 0.62 - 0.7, 0.35, yP);
  rect(m, white, -W + 0.2, -D + 0.2, W - 0.2, -D + 0.5, yP);
  rect(m, white, -W + 0.2, D - 0.5, W - 0.2, D - 0.2, yP);
  rect(m, white, -W + 0.2, -D + 0.5, -W + 0.5, D - 0.5, yP);
  rect(m, white, W - 0.5, -D + 0.5, W - 0.2, D - 0.5, yP);
  // green perimeter lights and a low railing (the safety net of a real one)
  const green = cb.mat(glowMat('#3dff7a', 4), false);
  const per = Math.max(3, Math.round(s.w / 3));
  for (let i = 0; i <= per; i++) {
    const t = -W + 0.3 + ((2 * W - 0.6) * i) / per;
    for (const [x, z] of [
      [t, -D + 0.3],
      [t, D - 0.3],
      [-W + 0.3, (t * D) / W],
      [W - 0.3, (t * D) / W],
    ])
      m.box(green, x - 0.1, top, z - 0.1, x + 0.1, top + 0.12, z + 0.1);
  }
  const rail = cb.mat(CM.metal('#c9cdd0', 0.45, 0.55), false);
  const net = cb.mat(CM.matte('#2a2f33', 0.9), false);
  for (const [x0, z0, x1, z1] of [
    [-W, -D, W, -D],
    [W, -D, W, D],
    [W, D, -W, D],
    [-W, D, -W, -D],
  ]) {
    // net sloping outwards just below the deck edge, a thin rail at its outer edge
    const nx = z0 === z1 ? 0 : Math.sign(x0);
    const nz = x0 === x1 ? 0 : Math.sign(z0);
    const o = NET - 0.05;
    m.quad(net, [x0, top - 0.05, z0], [x1, top - 0.05, z1], [x1 + nx * o, top + 0.25, z1 + nz * o], [x0 + nx * o, top + 0.25, z0 + nz * o], [-nx * 0.2, 1, -nz * 0.2], [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
    const ax = Math.min(x0, x1) + nx * o;
    const bx = Math.max(x0, x1) + nx * o;
    const az = Math.min(z0, z1) + nz * o;
    const bz = Math.max(z0, z1) + nz * o;
    m.box(rail, ax - 0.04, top + 0.2, az - 0.04, bx + 0.04, top + 0.3, bz + 0.04);
  }
  const g = cb.toObject(id, 900);
  // the deck is a walk surface (render3d/flight/helipads.ts), not a solid box
  g.userData.anchors = { boxes: [] };
  return g;
}

// ---- roof helipad sign -------------------------------------------------------------------------------

function buildPadSign(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.h}`);
  const m = cb.m;
  const pole = cb.mat(CM.metal('#8d959b', 0.5, 0.5));
  const board = cb.mat(CM.matte('#1f5fbf', 0.6));
  const white = cb.mat(glowMat('#ffffff', 1.6));
  const W = s.w / 2;
  const top = s.h;
  m.cylY(pole, -W + 0.1, 0, 0, 0.05, top, 6);
  m.cylY(pole, W - 0.1, 0, 0, 0.05, top, 6);
  const b0 = top - 1.3;
  m.box(board, -W, b0, -0.05, W, top, 0.05);
  // a white H and an arrow pointing up, on both faces
  for (const z of [0.055, -0.065]) {
    const k = s.w / 1.2;
    const f = (x0: number, y0: number, x1: number, y1: number) => m.box(white, x0 * k, y0, z, x1 * k, y1, z + 0.01);
    f(-0.45, b0 + 0.25, -0.33, b0 + 1.05);
    f(-0.07, b0 + 0.25, 0.05, b0 + 1.05);
    f(-0.33, b0 + 0.59, -0.07, b0 + 0.71);
    f(0.3, b0 + 0.25, 0.4, b0 + 0.85);
    for (let i = 0; i < 4; i++) f(0.35 - (4 - i) * 0.06, b0 + 0.85 + i * 0.05, 0.35 + (4 - i) * 0.06, b0 + 0.9 + i * 0.05);
  }
  m.boxes.push({ x: 0, z: 0, w: s.w, d: 0.2, h: s.h });
  return cb.toObject(id, 200);
}

// ---- catalog ---------------------------------------------------------------------------------------

interface Item {
  id: string;
  name: string;
  size: ItemSize;
  resize?: ResizeSpec;
  tags: string[];
  make: (id: string, s: ItemSize) => THREE.Group;
  plan: (ctx: CanvasRenderingContext2D, s: ItemSize) => void;
  flat?: boolean;
}

function item(o: Item): FurnitureDef {
  return {
    id: o.id,
    name: o.name,
    category: 'street',
    group: GROUP,
    tags: o.tags,
    size: o.size,
    resize: o.resize,
    parametric: true,
    noBake: true,
    ...(o.flat ? { walkable: true } : {}),
    physics: o.flat ? { body: 'none' } : { body: 'static', material: 'metal' },
    build(ctx) {
      const s = ctx.size ?? o.size;
      return cityTemplate(`${o.id}|${s.w}|${s.d}|${s.h}`, () => o.make(o.id, s));
    },
    draw2d(ctx, _colors, size) {
      o.plan(ctx, size ?? o.size);
    },
  };
}

const fill = (ctx: CanvasRenderingContext2D, color: string, x0: number, z0: number, w: number, d: number) => {
  ctx.fillStyle = color;
  ctx.fillRect(x0, z0, w, d);
};

export const AIRFIELD: FurnitureDef[] = [
  item({
    id: 'airfield-runway',
    name: 'מסלול המראה (סימונים ואורות)',
    size: { w: 30, d: 560, h: 0.05 },
    resize: { w: [18, 45], d: [200, 900] },
    tags: ['מסלול', 'המראה', 'נחיתה', 'מטוס', 'שדה תעופה'],
    make: buildRunway,
    flat: true,
    plan: (ctx, s) => {
      fill(ctx, '#3e3f42', -s.w / 2, -s.d / 2, s.w, s.d);
      ctx.fillStyle = '#f1f1ec';
      for (let z = -s.d / 2 + 62; z + 30 < s.d / 2 - 62; z += 50) ctx.fillRect(-0.45, z, 0.9, 30);
      for (const end of [1, -1]) for (let x = -s.w / 2 + 3; x < s.w / 2 - 2; x += 3.4) ctx.fillRect(x, end > 0 ? s.d / 2 - 36 : -s.d / 2 + 6, 1.8, 30);
    },
  }),
  item({
    id: 'airfield-taxiway',
    name: 'מסלול הסעה (קו צהוב ואורות)',
    size: { w: 16, d: 200, h: 0.05 },
    resize: { w: [10, 30], d: [20, 900] },
    tags: ['מסלול הסעה', 'שדה תעופה', 'מטוס'],
    make: buildTaxiway,
    flat: true,
    plan: (ctx, s) => {
      fill(ctx, '#4a4b4e', -s.w / 2, -s.d / 2, s.w, s.d);
      fill(ctx, '#f2c230', -0.3, -s.d / 2, 0.6, s.d);
    },
  }),
  item({
    id: 'airfield-apron',
    name: 'רחבת חניית מטוסים (סימונים)',
    size: { w: 60, d: 150, h: 0.05 },
    resize: { w: [36, 120], d: [40, 300] },
    tags: ['רחבה', 'חניה', 'מטוסים', 'שדה תעופה', 'מנחת'],
    make: buildApron,
    flat: true,
    plan: (ctx, s) => {
      fill(ctx, '#c9c6bf', -s.w / 2, -s.d / 2, s.w, s.d);
      ctx.fillStyle = '#e0a800';
      for (const st of apronStands(s.w, s.d)) if (!st.heli) ctx.fillRect(-s.w / 2 + 8, st.z - 0.4, st.x + 4 + s.w / 2 - 8, 0.8);
    },
  }),
  item({
    id: 'airfield-tower',
    name: 'מגדל פיקוח',
    size: { w: 9, d: 9, h: 22 },
    resize: { w: [7, 14], d: [7, 14], h: [14, 34] },
    tags: ['מגדל פיקוח', 'שדה תעופה', 'בקר טיסה'],
    make: buildTower,
    plan: (ctx, s) => {
      fill(ctx, '#d8d2c4', -s.w / 2, -s.d / 2, s.w, s.d);
      fill(ctx, '#5f8fa8', -3.8, -3.8, 7.6, 7.6);
    },
  }),
  item({
    id: 'airfield-hangar',
    name: 'האנגר למטוסים',
    size: { w: 32, d: 26, h: 11 },
    resize: { w: [20, 50], d: [16, 40], h: [7, 16] },
    tags: ['האנגר', 'מוסך מטוסים', 'שדה תעופה'],
    make: buildHangar,
    plan: (ctx, s) => {
      fill(ctx, '#9aa1a6', -s.w / 2, -s.d / 2, s.w, s.d);
      ctx.strokeStyle = '#6d757b';
      ctx.lineWidth = 0.3;
      for (let x = -s.w / 2 + 3; x < s.w / 2; x += 3) {
        ctx.beginPath();
        ctx.moveTo(x, -s.d / 2);
        ctx.lineTo(x, s.d / 2);
        ctx.stroke();
      }
    },
  }),
  item({
    id: 'airfield-windsock',
    name: 'שרוול רוח',
    size: { w: 1, d: 4.2, h: 6.5 },
    tags: ['שרוול רוח', 'רוח', 'שדה תעופה'],
    make: buildWindsock,
    plan: (ctx, s) => {
      fill(ctx, '#ff6a1a', -0.4, 0, 0.8, s.d / 2);
      fill(ctx, '#777777', -0.15, -0.15, 0.3, 0.3);
    },
  }),
  item({
    id: 'helideck',
    name: 'מנחת מסוקים',
    size: { w: 18, d: 18, h: 0.9 },
    resize: { w: [12, 26], d: [12, 26], h: [0.7, 8] },
    tags: ['מנחת', 'מסוק', 'הליקופטר', 'גג', 'H'],
    make: buildHelideck,
    flat: true,
    plan: (ctx, s) => {
      fill(ctx, '#3f4a47', -s.w / 2, -s.d / 2, s.w, s.d);
      ctx.strokeStyle = '#f2c230';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(s.w, s.d) * 0.31, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#f4f3ee';
      const h = Math.min(s.w, s.d) * 0.17;
      ctx.fillRect(-h * 0.62, -h, 0.7, 2 * h);
      ctx.fillRect(h * 0.62 - 0.7, -h, 0.7, 2 * h);
      ctx.fillRect(-h * 0.62, -0.35, h * 1.24, 0.7);
    },
  }),
  item({
    id: 'helipad-sign',
    name: 'שלט: מנחת על הגג',
    size: { w: 1.2, d: 0.3, h: 2.6 },
    tags: ['שלט', 'מנחת', 'מסוק', 'מעלית', 'גג'],
    make: buildPadSign,
    plan: (ctx, s) => fill(ctx, '#1f5fbf', -s.w / 2, -0.1, s.w, 0.2),
  }),
];
