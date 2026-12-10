import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import { CITY_FORMS, formFloors } from '../../../model/city/forms';
import { boxSides, type Side } from './cityGeo';
import { bays, body, CB, mixHex, type Opening } from './cityFacade';
import { CM, FAR, FRAME, SHOP_SIGNS, winStyle } from './cityMaterials';

/**
 * Homes of the city: Israeli apartment blocks (plaster or Jerusalem stone, balconies, roller shutters,
 * air conditioners, a roof full of solar water heaters, often raised on pilotis), the older walk-up
 * "shikun", mixed-use buildings with shops on the ground floor, and detached houses with tiled roofs.
 */

type Colors = Record<string, string>;
type Rail = 'glass' | 'metal' | 'solid';

const HOME = winStyle('home', { frame: FRAME.white, shutter: true });
const HOME_ALU = winStyle('home', { frame: FRAME.alu, shutter: true });
const HOME_DARK = winStyle('home', { frame: FRAME.dark, shutter: true });
const SLIDER = (frame: number) => winStyle('home', { frame, shutter: true, door: true, sliding: true });
const STAIR = winStyle('stair', { frame: FRAME.alu });
const LOBBY = winStyle('lobby', { frame: FRAME.dark, door: true });
const FROSTED = winStyle('frosted', { frame: FRAME.white });

export type AptKind = 'plaster' | 'stone' | 'walkup';

/** An apartment block (`city-apartments`, `city-apartments-stone`, `city-walkup`). */
export function buildApartments(id: string, s: ItemSize, c: Colors, kind: AptKind): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const roofY = G + (n - 1) * F;
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.accent}|${c.rail}`);
  const balDepth = kind === 'walkup' ? 1.2 : cb.pick([1.5, 1.7, 1.9]);
  // balconies, the entrance canopies and air conditioners stand out of the body
  const { w, d, dz } = body(s, { x: 0.36, f: Math.max(balDepth, 1.25), b: 1.25 });
  const m = cb.m;
  const stone = kind === 'stone';
  const set = stone ? 'stone' : 'plaster';
  const wall = cb.wall(set, c.wall);
  const jamb = cb.wall(set, c.wall, false);
  const base = cb.wall(stone || cb.chance(0.5) ? 'stone' : 'smooth', stone ? mixHex(c.wall, '#b8a888', 0.25) : mixHex(cb.pick(['#d8d2c4', '#a9a397', '#cfc6b4', '#77726a']), c.accent, 0.12));
  const sill = cb.wall('stone', '#ece6d8', false);
  const slab = cb.wall('smooth', stone ? '#e9e2d4' : mixHex(c.wall, '#ffffff', 0.3));
  const frame = cb.pick(kind === 'walkup' ? [FRAME.white, FRAME.white, FRAME.brown, FRAME.alu] : [FRAME.white, FRAME.dark, FRAME.alu, FRAME.white]);
  const homeStyle = frame === FRAME.dark ? HOME_DARK : frame === FRAME.alu ? HOME_ALU : frame === FRAME.brown ? winStyle('home', { frame: FRAME.brown, shutter: true }) : HOME;
  const pilotis = kind !== 'walkup' && n >= 4 && cb.chance(0.65);
  const rec = pilotis ? 1.5 : 0;
  const sides = boxSides(w, d);
  const fb = bays(w, kind === 'walkup' ? 3.2 : 3.4, true);
  const mid = Math.floor(fb.n / 2);
  const q = Math.round(fb.n * 0.2);
  const cores = fb.n >= 11 ? [q, mid, fb.n - 1 - q] : [mid];
  const sb = bays(d, 3.3);
  const rail: Rail = kind === 'walkup' ? cb.pick<Rail>(['solid', 'solid', 'metal']) : stone ? cb.pick<Rail>(['glass', 'solid', 'metal']) : cb.pick<Rail>(['glass', 'glass', 'metal', 'solid']);
  const sukkah = kind !== 'walkup' && cb.chance(0.35);
  const bands = !stone && cb.chance(0.5);
  const bandB = cb.chance(0.3) ? cb.wall('brick', mixHex(c.accent, '#a5583d', 0.6)) : cb.wall('smooth', c.accent);
  // which bays of the front / back have balconies (symmetric)
  const balFront: boolean[] = [];
  const balBack: boolean[] = [];
  for (let i = 0; i < fb.n; i++) {
    const j = fb.n - 1 - i;
    if (j < i) {
      balFront[i] = balFront[j];
      balBack[i] = balBack[j];
      continue;
    }
    const core = cores.includes(i);
    balFront[i] = !core && cb.chance(kind === 'walkup' ? 0.4 : 0.55);
    balBack[i] = !core && cb.chance(0.3);
  }
  const acOn = (p: number) => cb.chance(p);

  /** one floor of the front or back */
  const longSide = (side: Side, y0: number, f: number, bal: boolean[], front: boolean) => {
    const ops: Opening[] = [];
    const balRuns: Array<[number, number]> = [];
    for (let i = 0; i < fb.n; i++) {
      const bx0 = i * fb.w;
      const bx1 = bx0 + fb.w;
      const cx = bx0 + fb.w / 2;
      // (on the back the bays are mirrored: core i is at the same place seen from outside)
      const k = front ? i : fb.n - 1 - i;
      if (cores.includes(k)) {
        ops.push({ x0: cx - 0.38, x1: cx + 0.38, y0: y0 + 1.35, y1: y0 + 2.55, style: STAIR, reveal: 0.1 });
        continue;
      }
      const hasBal = bal[k] && (!sukkah || (f + k) % 2 === 0);
      if (hasBal) {
        ops.push({ x0: bx0 + 0.35, x1: bx1 - 0.35, y0: y0 + 0.05, y1: y0 + 2.3, style: SLIDER(frame), reveal: 0.08, panels: 1 });
        const last = balRuns[balRuns.length - 1];
        if (last && Math.abs(last[1] - bx0) < 1e-6) last[1] = bx1;
        else balRuns.push([bx0, bx1]);
        continue;
      }
      const ww = Math.min(kind === 'walkup' ? 1.3 : 1.6, fb.w - 1.1);
      const off = kind === 'walkup' ? 0 : ((k % 2) - 0.5) * 0.3;
      ops.push({ x0: cx - ww / 2 + off, x1: cx + ww / 2 + off, y0: y0 + 0.9, y1: y0 + 2.3, style: homeStyle, sill: true, lintel: stone });
      if (!front && acOn(0.3)) cb.ac(side, cx + off + ww / 2 + 0.55 < bx1 - 0.1 ? cx + off + ww / 2 + 0.5 : cx, y0 + 0.25);
    }
    cb.band(side, 0, side.length, y0, y0 + F, wall, ops, jamb, sill);
    for (const [x0, x1] of balRuns) {
      const dep = front ? balDepth : 1.2;
      cb.balcony(side, x0 + 0.04, x1 - 0.04, y0, dep, rail, slab, c.rail, rail === 'solid' ? wall : undefined);
      if (acOn(0.45)) cb.ac(side, x1 - 0.6, y0 + 0.08, 0.02);
    }
  };

  /** one floor of a short side */
  const shortSide = (side: Side, y0: number, f: number) => {
    const ops: Opening[] = [];
    for (let i = 0; i < sb.n; i++) {
      const cx = (i + 0.5) * sb.w;
      const r = (i * 7 + f * 3 + Math.round(side.u0)) % 5;
      if (r === 1 && sb.n > 2) {
        ops.push({ x0: cx - 0.3, x1: cx + 0.3, y0: y0 + 1.6, y1: y0 + 2.3, style: FROSTED, reveal: 0.1 });
      } else if (r !== 3 || sb.n <= 2) {
        const ww = Math.min(1.2, sb.w - 1.2);
        ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: y0 + 0.9, y1: y0 + 2.2, style: homeStyle, sill: true, lintel: stone });
        if (acOn(0.25)) cb.ac(side, cx, y0 + 0.2);
      }
    }
    cb.band(side, 0, side.length, y0, y0 + F, wall, ops, jamb, sill);
  };

  // ---- upper floors ----
  for (let f = 1; f < n; f++) {
    const y0 = G + (f - 1) * F;
    longSide(sides[0], y0, f, balFront, true);
    longSide(sides[2], y0, f, balBack, false);
    shortSide(sides[1], y0, f);
    shortSide(sides[3], y0, f);
    if (bands) for (const side of sides) cb.sideBox(bandB, side, -0.05, side.length + 0.05, y0 - 0.12, y0 + 0.1, 0, 0.05);
  }
  // slab edges at the floor lines (when there are no coloured bands)
  if (!bands) {
    const ys: number[] = [];
    for (let f = pilotis ? 2 : 1; f < n; f++) ys.push(G + (f - 1) * F);
    cb.slabEdges(sides, ys, stone ? cb.wall('stone', mixHex(c.wall, '#a8977a', 0.18)) : cb.wall('smooth', mixHex(c.wall, '#ffffff', 0.35)), stone ? 0.24 : 0.2);
  }

  // ---- ground floor ----
  if (pilotis) {
    const inner = boxSides(w - 2 * rec, d - 2 * rec);
    const lobbies: Opening[] = cores.map((k) => {
      const cx = (k + 0.5) * fb.w - rec;
      return { x0: cx - 1.3, x1: cx + 1.3, y0: 0, y1: 2.75, style: LOBBY, reveal: 0.06, panels: 2 };
    });
    cb.band(inner[0], 0, inner[0].length, 0, G - 0.3, base, lobbies);
    cb.band(inner[2], 0, inner[2].length, 0, G - 0.3, base, [{ x0: inner[2].length / 2 - 0.5, x1: inner[2].length / 2 + 0.5, y0: 0, y1: 2.1, style: winStyle('door', { tint: 0 }), reveal: 0.05 }]);
    cb.band(inner[1], 0, inner[1].length, 0, G - 0.3, base);
    cb.band(inner[3], 0, inner[3].length, 0, G - 0.3, base);
    // the underside of the first floor and its edge
    const soffit = cb.wall('smooth', '#e4e1da', false);
    const ys = G - 0.3;
    const x0 = -w / 2;
    const x1 = w / 2;
    const z0 = -d / 2;
    const z1 = d / 2;
    const down: [number, number, number] = [0, -1, 0];
    const quad = (ax: number, az: number, bx: number, bz: number) => m.quad(soffit, [ax, ys, az], [bx, ys, az], [bx, ys, bz], [ax, ys, bz], down, [[ax, az], [bx, az], [bx, bz], [ax, bz]]);
    quad(x0, z1 - rec, x1, z1);
    quad(x0, z0, x1, z0 + rec);
    quad(x0, z0 + rec, x0 + rec, z1 - rec);
    quad(x1 - rec, z0 + rec, x1, z1 - rec);
    for (const side of sides) m.sideRect(slab, side, 0, side.length, ys, G);
    // columns
    const col = cb.wall('smooth', stone ? '#e6dfd0' : mixHex(c.wall, '#ffffff', 0.25));
    const cs = 0.4;
    const colAt = (x: number, z: number) => {
      m.box(col, x - cs / 2, 0, z - cs / 2, x + cs / 2, ys, z + cs / 2, 'top bottom');
      m.boxes.push({ x, z, w: cs, d: cs, h: ys });
    };
    const step = fb.w * (fb.n > 6 ? 2 : 1);
    const nx = Math.max(1, Math.round(w / step));
    for (let i = 0; i <= nx; i++) {
      const x = -w / 2 + cs / 2 + 0.05 + ((w - cs - 0.1) * i) / nx;
      colAt(x, d / 2 - cs / 2 - 0.05);
      colAt(x, -d / 2 + cs / 2 + 0.05);
    }
    if (d > 11) {
      colAt(-w / 2 + cs / 2 + 0.05, 0);
      colAt(w / 2 - cs / 2 - 0.05, 0);
    }
    m.boxes.push({ x: 0, z: 0, w: w - 2 * rec, d: d - 2 * rec, h: s.h });
  } else {
    // ground floor flats behind a stone base, the lobby in the middle
    const front: Opening[] = [];
    for (let i = 0; i < fb.n; i++) {
      const cx = (i + 0.5) * fb.w;
      if (cores.includes(i)) front.push({ x0: cx - 1.1, x1: cx + 1.1, y0: 0.15, y1: 2.75, style: LOBBY, reveal: 0.1, panels: 2 });
      else {
        const ww = Math.min(1.5, fb.w - 1.1);
        front.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: 1.0, y1: 2.35, style: homeStyle, sill: !stone });
      }
    }
    cb.band(sides[0], 0, w, 0, G, wall, front, jamb, sill);
    const back: Opening[] = [];
    for (let i = 0; i < fb.n; i++) {
      const cx = (i + 0.5) * fb.w;
      if (cores.includes(fb.n - 1 - i)) continue;
      const ww = Math.min(1.4, fb.w - 1.1);
      back.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: 1.0, y1: 2.35, style: homeStyle, sill: !stone });
    }
    cb.band(sides[2], 0, w, 0, G, wall, back, jamb, sill);
    shortSideGround(cb, sides[1], sb.n, sb.w, G, wall, jamb, sill, homeStyle, !stone);
    shortSideGround(cb, sides[3], sb.n, sb.w, G, wall, jamb, sill, homeStyle, !stone);
    for (const side of sides) cb.sideBox(base, side, -0.04, side.length + 0.04, 0, 0.9, 0, 0.04);
    // canopies over the entrances
    for (const k of cores) {
      const cx = -w / 2 + (k + 0.5) * fb.w;
      m.box(slab, cx - 1.6, 2.95, d / 2, cx + 1.6, 3.1, d / 2 + 1.2);
    }
    m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  }

  // ---- roof ----
  const pt = 0.22;
  cb.roofDeck(-w / 2 + pt, w / 2 - pt, -d / 2 + pt, d / 2 - pt, roofY + 0.05);
  cb.parapet(wall, w, d, roofY, 1.0, pt, 0, 0, sill);
  const avoid: Array<[number, number, number, number]> = [];
  const roomH = form.extra >= 2.9 ? 2.2 : 0;
  for (const k of cores) {
    const cx = -w / 2 + (k + 0.5) * fb.w;
    const rw = 3.2;
    const rd = Math.min(4.4, d - 3);
    const cz = -0.6;
    if (roomH > 0) {
      cb.roofRoom(wall, cx, cz, rw, rd, roofY, roomH);
      m.box(sill, cx - rw / 2 - 0.05, roofY + roomH, cz - rd / 2 - 0.05, cx + rw / 2 + 0.05, roofY + roomH + 0.06, cz + rd / 2 + 0.05, 'bottom');
      cb.tanks(cx, roofY + roomH + 0.06, cz - 0.6, 2, 0.42, 0.68);
    } else {
      m.box(wall, cx - 0.7, roofY, cz - 0.7, cx + 0.7, roofY + 0.9, cz + 0.7, 'bottom');
    }
    avoid.push([cx - rw / 2 - 0.3, cx + rw / 2 + 0.3, cz - rd / 2 - 0.3, cz + rd / 2 + 1.0]);
  }
  // one heater per flat (about four flats a floor per stairwell)
  const flats = Math.max(2, (n - (pilotis ? 1 : 0)) * (kind === 'walkup' ? 3 : 4) * cores.length);
  cb.solarHeaters(-w / 2 + 0.6, w / 2 - 0.6, -d / 2 + 0.6, d / 2 - 0.6, roofY + 0.05, flats, avoid);
  if (roomH > 0) cb.antenna(-w / 2 + 1.2, roofY, -d / 2 + 1.2, 2.7);

  // ---- far ----
  const homes: [number, number, number] = [0.42, 0.46, 0.3];
  for (const side of sides) {
    const cols = side.length === w ? fb.n : sb.n;
    cb.farSide(side, 0, side.length, G, roofY, cols, n - 1, homes, FAR.homes, c.wall);
    cb.farSide(side, 0, side.length, 0, G, cols, 1, pilotis ? [0, 0, 0] : homes, pilotis ? FAR.dark : FAR.homes, pilotis ? '#6b6862' : c.wall);
  }
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, roofY, roofY + 1.0, c.wall, 0, 'bottom top');
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, roofY + 0.95, roofY + 1.0, '#8d8b86', 0, 'bottom');
  if (roomH > 0) for (const k of cores) cb.farBox(-w / 2 + (k + 0.5) * fb.w - 1.6, -w / 2 + (k + 0.5) * fb.w + 1.6, -2.8, 1.6, roofY, roofY + roomH, c.wall);
  return cb.toObject(id, 170, dz);
}

function shortSideGround(cb: CB, side: Side, nb: number, bw: number, G: number, wall: ReturnType<CB['wall']>, jamb: ReturnType<CB['wall']>, sill: ReturnType<CB['wall']>, style: number, sills: boolean): void {
  const ops: Opening[] = [];
  for (let i = 0; i < nb; i++) {
    if (i % 2 === 1 && nb > 2) continue;
    const cx = (i + 0.5) * bw;
    const ww = Math.min(1.2, bw - 1.2);
    ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: 1.0, y1: 2.3, style, sill: sills });
  }
  cb.band(side, 0, side.length, 0, G, wall, ops, jamb, sill);
}

/** A mixed-use building: shops on the street, flats above (`city-mixed`). */
export function buildMixed(id: string, s: ItemSize, c: Colors): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const roofY = G + (n - 1) * F;
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.awning}`);
  const { w, d, dz } = body(s, { x: 0.36, f: 1.5, b: 0.36 });
  const m = cb.m;
  const set = cb.chance(0.55) ? 'stone' : 'plaster';
  const wall = cb.wall(set, c.wall);
  const jamb = cb.wall(set, c.wall, false);
  const sill = cb.wall('stone', '#ece6d8', false);
  const slab = cb.wall('smooth', mixHex(c.wall, '#ffffff', 0.3));
  const shopWall = cb.wall(cb.pick(['stone', 'smooth', 'concrete'] as const), cb.pick(['#d9d2c4', '#bdb6aa', '#e8e2d6', '#8c8a86', '#cfc4b0']));
  const frame = cb.pick([FRAME.white, FRAME.dark, FRAME.alu]);
  const home = winStyle('home', { frame, shutter: true });
  const sides = boxSides(w, d);

  // ---- shops ----
  const ns = Math.max(1, Math.round(w / 6));
  const sw = w / ns;
  const shopOps: Opening[] = [];
  const signTop = G - 0.35;
  for (let i = 0; i < ns; i++) {
    const x0 = i * sw + 0.35;
    const x1 = (i + 1) * sw - 0.35;
    const doorLeft = cb.chance(0.5);
    const dx0 = doorLeft ? x0 : x1 - 1.3;
    const dx1 = dx0 + 1.3;
    const closed = cb.chance(0.1);
    if (closed) {
      shopOps.push({ x0, x1, y0: 0.05, y1: 3.05, style: winStyle('door', { tint: 0 }), reveal: 0.12 });
    } else {
      shopOps.push({ x0: dx0, x1: dx1, y0: 0.05, y1: 2.75, style: winStyle('shop', { frame: FRAME.dark, door: true }), reveal: 0.16 });
      const wx0 = doorLeft ? dx1 + 0.12 : x0;
      const wx1 = doorLeft ? x1 : dx0 - 0.12;
      if (wx1 - wx0 > 0.8) shopOps.push({ x0: wx0, x1: wx1, y0: 0.35, y1: 3.05, style: winStyle('shop', { frame: FRAME.dark }), reveal: 0.16, panels: Math.max(1, Math.round((wx1 - wx0) / 1.6)) });
    }
    const name = Math.floor(cb.rnd() * SHOP_SIGNS);
    const sx0 = x0 + 0.1;
    const sx1 = Math.min(x1 - 0.1, sx0 + Math.min(5.2, (x1 - x0) * 0.9));
    const shift = (x1 - 0.1 - sx1) / 2;
    cb.sign(sides[0], sx0 + shift, sx1 + shift, signTop - 0.62, signTop, name, 0.12, cb.pick(['#2c2d30', '#f2efe8', '#5a2a22', '#1d3557']));
    if (!closed && cb.chance(0.6)) cb.awning(sides[0], x0 + 0.05, x1 - 0.05, 3.3, 1.4, 0.5, c.awning, cb.chance(0.5));
  }
  cb.band(sides[0], 0, w, 0, G, shopWall, shopOps, shopWall);
  // a corner shop window on the sides, the rest of the ground floor closed
  for (const k of [1, 3]) {
    const side = sides[k];
    const ops: Opening[] = [];
    if (cb.chance(0.5)) {
      const x0 = k === 1 ? 0.4 : side.length - 4.4;
      ops.push({ x0, x1: x0 + 4, y0: 0.35, y1: 3.05, style: winStyle('shop', { frame: FRAME.dark }), reveal: 0.16, panels: 2 });
    }
    cb.band(side, 0, side.length, 0, G, shopWall, ops, shopWall);
  }
  cb.band(sides[2], 0, w, 0, G, shopWall, [{ x0: w / 2 - 0.5, x1: w / 2 + 0.5, y0: 0.05, y1: 2.2, style: winStyle('door', { tint: 0 }), reveal: 0.06 }]);
  for (const side of sides) cb.sideBox(slab, side, -0.05, side.length + 0.05, G - 0.3, G, 0, 0.12);

  // ---- flats ----
  const fb = bays(w, 3.1);
  const sb = bays(d, 3.2);
  const bal: boolean[] = [];
  for (let i = 0; i < fb.n; i++) bal[i] = i <= (fb.n - 1) / 2 ? cb.chance(0.4) : bal[fb.n - 1 - i];
  const railC = cb.pick(['#2b2d30', '#e9e9e4', '#6c7176']);
  for (let f = 1; f < n; f++) {
    const y0 = G + (f - 1) * F;
    for (const [k, side] of sides.entries()) {
      const long = k % 2 === 0;
      const bb = long ? fb : sb;
      const ops: Opening[] = [];
      const runs: Array<[number, number]> = [];
      for (let i = 0; i < bb.n; i++) {
        const bx0 = i * bb.w;
        const cx = bx0 + bb.w / 2;
        if (k === 0 && bal[i]) {
          ops.push({ x0: bx0 + 0.3, x1: bx0 + bb.w - 0.3, y0: y0 + 0.05, y1: y0 + 2.3, style: SLIDER(frame), reveal: 0.08 });
          runs.push([bx0 + 0.1, bx0 + bb.w - 0.1]);
          continue;
        }
        if (!long && i % 2 === 1) continue;
        const ww = Math.min(1.4, bb.w - 1.1);
        ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: y0 + 0.9, y1: y0 + 2.25, style: home, sill: set === 'plaster' });
        if (k !== 0 && cb.chance(0.3)) cb.ac(side, cx, y0 + 0.2);
      }
      cb.band(side, 0, side.length, y0, y0 + F, wall, ops, jamb, sill);
      for (const [x0, x1] of runs) cb.balcony(side, x0, x1, y0, 1.1, 'metal', slab, railC);
    }
  }
  // ---- roof ----
  const pt = 0.2;
  cb.roofDeck(-w / 2 + pt, w / 2 - pt, -d / 2 + pt, d / 2 - pt, roofY + 0.05);
  cb.parapet(n > 1 ? wall : shopWall, w, d, roofY, 0.9, pt, 0, 0, sill);
  if (n > 1) cb.solarHeaters(-w / 2 + 0.6, w / 2 - 0.6, -d / 2 + 0.6, d / 2 - 0.6, roofY + 0.05, (n - 1) * 2, [[-0.9, 0.9, -1.2, 1.2]]);
  else cb.roofUnits(-w / 2 + 1, w / 2 - 1, -d / 4, roofY + 0.05, Math.max(1, Math.round(w / 6)));
  m.box(wall, -0.7, roofY, -0.7, 0.7, roofY + 0.8, 0.7, 'bottom');
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });

  // ---- far ----
  for (const [k, side] of sides.entries()) {
    const cols = k % 2 === 0 ? fb.n : sb.n;
    if (n > 1) cb.farSide(side, 0, side.length, G, roofY, cols, n - 1, [0.42, 0.46, 0.3], FAR.homes, c.wall);
    cb.farSide(side, 0, side.length, 0, G, k === 0 ? ns : 1, 1, k === 0 ? [0.85, 0.7, 0.05] : [0, 0, 0], FAR.shops, '#cfc8bb');
  }
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, roofY, roofY + 0.9, c.wall, 0, 'bottom top');
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, roofY + 0.85, roofY + 0.9, '#8d8b86', 0, 'bottom');
  return cb.toObject(id, 150, dz);
}

/** A detached house with a tiled roof (`city-house`). */
export function buildHouse(id: string, s: ItemSize, c: Colors): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const top = G + (n - 1) * F;
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.roof}`);
  const m = cb.m;
  const eave = 0.45;
  const w = s.w - 2 * eave;
  const d = s.d - 2 * eave;
  const set = cb.chance(0.6) ? 'plaster' : 'stone';
  const wall = cb.wall(set, c.wall);
  const jamb = cb.wall(set, c.wall, false);
  const sill = cb.wall('stone', '#ece6d8', false);
  const frame = cb.pick([FRAME.white, FRAME.brown, FRAME.dark]);
  const home = winStyle('home', { frame, shutter: true });
  const sides = boxSides(w, d);
  for (let f = 0; f < n; f++) {
    const y0 = f === 0 ? 0 : G + (f - 1) * F;
    const h = f === 0 ? G : F;
    for (const [k, side] of sides.entries()) {
      const bb = bays(side.length, 3);
      const ops: Opening[] = [];
      for (let i = 0; i < bb.n; i++) {
        const cx = (i + 0.5) * bb.w;
        if (f === 0 && k === 0 && i === Math.floor(bb.n / 2)) {
          ops.push({ x0: cx - 0.55, x1: cx + 0.55, y0: 0.05, y1: 2.25, style: winStyle('home', { frame: FRAME.dark, door: true }), reveal: 0.12 });
          continue;
        }
        if (k % 2 === 1 && i % 2 === 1) continue;
        const wide = f === 0 && k === 2 && i === 0;
        const ww = wide ? Math.min(2.4, bb.w - 0.6) : Math.min(1.3, bb.w - 1);
        ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: y0 + (wide ? 0.05 : 0.9), y1: y0 + 2.2, style: wide ? SLIDER(frame) : home, sill: !wide });
      }
      cb.band(side, 0, side.length, y0, y0 + h, wall, ops, jamb, sill);
    }
  }
  // porch canopy over the door
  m.box(cb.wall('smooth', '#e8e4dc'), -1.1, 2.45, d / 2, 1.1, 2.6, d / 2 + eave - 0.03);
  // the roof: hip or gable, eaves all round
  const rise = Math.max(1.2, Math.min(s.h - top - 0.05, 2.6));
  const tiles = cb.mat(CM.tiles(c.roof), true);
  const x0 = -s.w / 2;
  const x1 = s.w / 2;
  const z0 = -s.d / 2;
  const z1 = s.d / 2;
  m.box(cb.wall('smooth', '#efece6', false), x0, top - 0.12, z0, x1, top, z1, 'top');
  if (cb.chance(0.5)) m.hip(tiles, x0, x1, z0, z1, top, rise);
  else m.gable(tiles, x0, x1, z0, z1, top, rise, cb.wall(set, c.wall));
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  // far
  for (const side of boxSides(w, d)) {
    const bb = bays(side.length, 3);
    cb.farSide(side, 0, side.length, 0, top, bb.n, n, [0.4, 0.45, 0.32], FAR.homes, c.wall);
  }
  m.gable(cb.far(c.roof), x0, x1, z0, z1, top, rise);
  return cb.toObject(id, 110);
}
