import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import { CITY_FORMS, formFloors } from '../../../model/city/forms';
import { boxSides, type Side } from './cityGeo';
import { bays, body, CB, mixHex, type Opening } from './cityFacade';
import { CM, FAR, FRAME, winStyle, type FacadeSet, type SignName } from './cityMaterials';

/**
 * Public buildings: an elementary school, a clinic, a small hospital, a police station and a fire station.
 * The first four share one parametric "institution" (floors, window rhythm, an entrance canopy with the
 * building's Hebrew name, roof equipment); the fire station has its own apparatus bay.
 */

type Colors = Record<string, string>;

interface InstOpts {
  set: FacadeSet;
  windows: 'ribbon' | 'punched';
  sign: SignName;
  signBg: string;
  /** vertical sun-shade fins in the accent colour */
  fins?: boolean;
  /** an accent band at every floor */
  bands?: boolean;
  /** accent frames round the windows */
  frames?: boolean;
  roof: 'pv' | 'units' | 'helipad' | 'mast';
  canopy: number;
  lod: number;
}

function institution(id: string, s: ItemSize, c: Colors, o: InstOpts): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const roofY = G + (n - 1) * F;
  // sun shades, window frames and bands stand out of the walls
  const mx = o.fins ? 0.72 : 0.16;
  const { w, d, dz } = body(s, { x: mx, f: 0, b: mx });
  // the entrance canopy stands in front of the building, inside the footprint
  const D = d - o.canopy;
  const cz = -o.canopy / 2;
  const cb = new CB(`${id}|${w}|${d}|${s.h}|${c.wall}|${c.accent ?? ''}`);
  const m = cb.m;
  const accentC = c.accent ?? '#3a5f8f';
  const wall = cb.wall(o.set, c.wall);
  const jamb = cb.wall(o.set, c.wall, false);
  const accent = cb.wall('smooth', accentC);
  const frame = cb.pick([FRAME.alu, FRAME.dark, FRAME.white]);
  const win = winStyle('office', { frame });
  const sides = boxSides(w, D, 0, cz);
  const entW = Math.min(6, w * 0.3);
  for (let f = 0; f < n; f++) {
    const y0 = f === 0 ? 0 : G + (f - 1) * F;
    const fh = f === 0 ? G : F;
    for (const [k, side] of sides.entries()) {
      const ops: Opening[] = [];
      const L = side.length;
      const ent = f === 0 && k === 0;
      const segs: Array<[number, number]> = ent ? [[0.6, L / 2 - entW / 2 - 0.6], [L / 2 + entW / 2 + 0.6, L - 0.6]] : [[0.6, L - 0.6]];
      if (ent) ops.push({ x0: L / 2 - entW / 2, x1: L / 2 + entW / 2, y0: 0, y1: Math.min(3.2, fh - 0.5), style: winStyle('lobby', { frame: FRAME.dark, door: true, sliding: true }), reveal: 0.2, panels: 3 });
      const sill = f === 0 ? 1.0 : 0.9;
      const top = Math.min(fh - 0.55, sill + 2.0);
      for (const [a, b] of segs) {
        if (b - a < 1.2) continue;
        if (o.windows === 'ribbon') {
          ops.push({ x0: a, x1: b, y0: y0 + sill, y1: y0 + top, style: win, reveal: 0.2, panels: Math.max(1, Math.round((b - a) / 1.5)) });
        } else {
          const bb = bays(b - a, 3);
          for (let i = 0; i < bb.n; i++) {
            const cx = a + (i + 0.5) * bb.w;
            const ww = Math.min(1.7, bb.w - 0.9);
            ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: y0 + sill, y1: y0 + top, style: win, reveal: 0.2 });
            if (o.frames) cb.sideBox(accent, side, cx - ww / 2 - 0.12, cx + ww / 2 + 0.12, y0 + top, y0 + top + 0.12, 0, 0.12);
          }
        }
      }
      cb.band(side, 0, L, y0, y0 + fh, wall, ops, jamb);
      if (o.windows === 'ribbon' && o.fins) {
        for (const [a, b] of segs) {
          if (b - a < 1.2) continue;
          // a sun shade over the ribbon and fins across it
          cb.sideBox(accent, side, a - 0.2, b + 0.2, y0 + top + 0.15, y0 + top + 0.3, 0, 0.7);
          const nf = Math.max(1, Math.round((b - a) / 3));
          for (let i = 1; i < nf; i++) cb.sideBox(accent, side, a + ((b - a) * i) / nf - 0.06, a + ((b - a) * i) / nf + 0.06, y0 + sill - 0.1, y0 + top + 0.15, 0, 0.55);
        }
      }
      if (o.bands && f > 0) cb.sideBox(accent, side, -0.04, L + 0.04, y0 - 0.25, y0 + 0.15, 0, 0.06);
    }
  }
  // entrance canopy with the name on it
  const cy = Math.min(3.5, G - 0.3);
  const cw = entW + 2.4;
  const front = cz + D / 2;
  m.box(cb.wall('smooth', mixHex(c.wall, '#ffffff', 0.4)), -cw / 2, cy, front - 0.1, cw / 2, cy + 0.3, d / 2 - 0.06);
  for (const x of [-cw / 2 + 0.3, cw / 2 - 0.3]) {
    m.box(cb.mat(CM.metal('#8d9196'), true), x - 0.1, 0, d / 2 - 0.45, x + 0.1, cy, d / 2 - 0.25);
    m.boxes.push({ x, z: d / 2 - 0.35, w: 0.2, d: 0.2, h: cy });
  }
  const signSide: Side = { origin: [-cw / 2, 0, d / 2 - 0.06], along: [1, 0, 0], n: [0, 0, 1], length: cw, u0: 0 };
  const sw = Math.min(cw - 0.4, 5.6);
  cb.sign(signSide, cw / 2 - sw / 2, cw / 2 + sw / 2, cy + 0.32, cy + 0.32 + sw / 7, o.sign, 0.04, o.signBg);
  // roof
  const pt = 0.22;
  const zb = cz - D / 2;
  const zf = cz + D / 2;
  cb.roofDeck(-w / 2 + pt, w / 2 - pt, zb + pt, zf - pt, roofY + 0.05);
  cb.parapet(wall, w, D, roofY, 0.9, pt, 0, cz, cb.mat(CM.metal('#8d9196', 0.5, 0.5), false));
  const room = form.extra >= 2.6;
  if (room) m.box(wall, -w / 2 + 2, roofY, zb + 1.5, -w / 2 + 5.5, roofY + 2.4, zb + 5, 'bottom');
  if (o.roof === 'pv') {
    const pv = cb.mat(CM.solar(), true);
    const frameM = cb.mat(CM.metal('#9aa0a6'), false);
    for (let z = zf - 1.2; z - 1.6 > zb + 1; z -= 2.6) {
      for (let x = -w / 2 + (room ? 6.5 : 1.5); x + 3.8 < w / 2 - 1; x += 4.4) {
        m.tiltedPanel(pv, x + 1.9, roofY + 0.3, z, 3.8, 1.7, 0.35, 0.04);
        m.box(frameM, x + 0.2, roofY, z - 1.6, x + 0.3, roofY + 0.85, z - 1.5);
        m.box(frameM, x + 3.5, roofY, z - 1.6, x + 3.6, roofY + 0.85, z - 1.5);
      }
    }
  } else if (o.roof === 'helipad') {
    const r = Math.min(7, Math.min(w, D) / 2 - 2.5);
    const hx = w / 2 - r - 1.5;
    m.cylY(cb.wall('concrete', '#7d7b76'), hx, roofY, cz, r, 0.6, 16);
    const paint = cb.mat(CM.matte('#f4f3ee', 0.6), false);
    const yy = roofY + 0.6;
    const hh = r * 0.5;
    m.box(paint, hx - hh * 0.6 - 0.35, yy, cz - hh, hx - hh * 0.6 + 0.35, yy + 0.02, cz + hh, 'bottom');
    m.box(paint, hx + hh * 0.6 - 0.35, yy, cz - hh, hx + hh * 0.6 + 0.35, yy + 0.02, cz + hh, 'bottom');
    m.box(paint, hx - hh * 0.6, yy, cz - 0.35, hx + hh * 0.6, yy + 0.02, cz + 0.35, 'bottom');
    m.cylY(cb.mat(CM.matte('#e8c547', 0.6), false), hx, yy, cz, r - 0.4, 0.01, 24, true, r - 0.4);
    cb.roofUnits(-w / 2 + 6.5, hx - r - 1.5, zb + 2.5, roofY + 0.05, Math.max(1, Math.floor((hx - r - 1.5 + w / 2 - 6.5) / 4)), true);
  } else {
    cb.roofUnits(-w / 2 + (room ? 6.5 : 1.5), w / 2 - 1.5, cz + D / 4, roofY + 0.05, Math.max(1, Math.floor(w / 5)), w > 30);
  }
  if (o.roof === 'mast') cb.antenna(w / 2 - 2, roofY, zb + 2, Math.max(0.5, s.h - roofY - 0.1));
  m.boxes.push({ x: 0, z: cz, w, d: D, h: s.h });
  // far
  for (const side of sides) {
    const cols = o.windows === 'ribbon' ? Math.max(1, Math.round(side.length / 1.5)) : bays(side.length, 3).n;
    const frac: [number, number, number] = o.windows === 'ribbon' ? [0.97, 0.58, 0.27] : [0.55, 0.58, 0.27];
    cb.farSide(side, 0, side.length, G, roofY, cols, Math.max(1, n - 1), frac, FAR.offices, c.wall);
    cb.farSide(side, 0, side.length, 0, G, cols, 1, frac, FAR.offices, c.wall);
  }
  cb.farBox(-w / 2, w / 2, zb, zf, roofY, roofY + 0.9, c.wall, 0, 'bottom');
  return cb.toObject(id, o.lod, dz);
}

export function buildSchool(id: string, s: ItemSize, c: Colors): THREE.Group {
  return institution(id, s, c, { set: 'plaster', windows: 'ribbon', sign: 'בית ספר יסודי', signBg: '#f6efe0', fins: true, roof: 'pv', canopy: 2.6, lod: 200 });
}

export function buildClinic(id: string, s: ItemSize, c: Colors): THREE.Group {
  return institution(id, s, c, { set: 'smooth', windows: 'punched', sign: 'מרפאה', signBg: '#ffffff', frames: true, bands: true, roof: 'units', canopy: 2.2, lod: 170 });
}

export function buildHospital(id: string, s: ItemSize, c: Colors): THREE.Group {
  return institution(id, s, c, { set: 'smooth', windows: 'ribbon', sign: 'בית חולים', signBg: '#ffffff', bands: true, roof: 'helipad', canopy: 4.5, lod: 240 });
}

export function buildPolice(id: string, s: ItemSize, c: Colors): THREE.Group {
  return institution(id, s, { ...c, accent: '#1f4f8f' }, { set: 'stone', windows: 'punched', sign: 'משטרה', signBg: '#13366b', bands: true, roof: 'mast', canopy: 1.8, lod: 170 });
}

/** the roller-door colour of the window shader closest to a CSS colour */
export function doorOf(hex: string): number {
  const v = parseInt(hex.replace('#', ''), 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  if (r > 150 && g > 120 && b < 90) return 3;
  if (r > g + 50 && r > b + 50) return 1;
  if (b > r + 30) return 2;
  return 0;
}

/** A fire station (`city-fire-station`): an apparatus bay with big red doors, offices above, a hose tower. */
export function buildFireStation(id: string, s: ItemSize, c: Colors): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.door}`);
  const { w, d, dz } = body(s, { x: 0.15, f: 0.15, b: 0.15 });
  const m = cb.m;
  const wall = cb.wall('stone', c.wall);
  const jamb = cb.wall('stone', c.wall, false);
  const red = cb.wall('smooth', '#b8261c');
  const G = 5.2;
  const F = 3.4;
  const roofY = G + F;
  const tw = 3.6;
  const mw = w - tw;
  const mx = -w / 2 + mw / 2;
  const sides = boxSides(mw, d, mx, 0);
  // ground floor: three or four big doors
  const doors = Math.max(2, Math.min(4, Math.floor((mw - 2) / 4.8)));
  const dw = 3.9;
  const gap = (mw - doors * dw) / (doors + 1);
  const ops: Opening[] = [];
  for (let i = 0; i < doors; i++) {
    const x0 = gap + i * (dw + gap);
    ops.push({ x0, x1: x0 + dw, y0: 0, y1: 4.3, style: winStyle('door', { tint: doorOf(c.door) }), reveal: 0.25 });
  }
  cb.band(sides[0], 0, mw, 0, G, wall, ops, jamb);
  cb.band(sides[1], 0, d, 0, G, wall, [{ x0: d / 2 - 0.5, x1: d / 2 + 0.5, y0: 0, y1: 2.2, style: winStyle('home', { frame: FRAME.dark, door: true }), reveal: 0.12 }], jamb);
  cb.band(sides[2], 0, mw, 0, G, wall, [{ x0: 2, x1: mw - 2, y0: 2.6, y1: 3.8, style: winStyle('frosted', { frame: FRAME.alu }), reveal: 0.12, panels: Math.max(1, Math.round((mw - 4) / 2)) }], jamb);
  cb.band(sides[3], 0, d, 0, G, wall, [], jamb);
  // offices and dormitory above
  for (const [k, side] of sides.entries()) {
    const bb = bays(side.length, 3);
    const up: Opening[] = [];
    for (let i = 0; i < bb.n; i++) {
      const cx = (i + 0.5) * bb.w;
      const ww = Math.min(1.5, bb.w - 1);
      up.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: G + 0.9, y1: G + 2.3, style: winStyle('office', { frame: FRAME.alu }), reveal: 0.16 });
    }
    cb.band(side, 0, side.length, G, roofY, wall, k === 3 ? [] : up, jamb);
    cb.sideBox(red, side, -0.04, side.length + 0.04, G - 0.45, G - 0.1, 0, 0.08);
  }
  cb.sign(sides[0], mw / 2 - 3.2, mw / 2 + 3.2, G + 2.45, G + 3.25, 'תחנת כיבוי אש', 0.12, '#b8261c');
  // the hose tower at the right
  const tx = w / 2 - tw / 2;
  const tSides = boxSides(tw, tw, tx, -d / 2 + tw / 2 + 1);
  const tH = s.h - 0.3;
  for (const side of tSides) {
    const ops2: Opening[] = [];
    for (let y = 3; y + 1.2 < tH - 1; y += 3) ops2.push({ x0: tw / 2 - 0.35, x1: tw / 2 + 0.35, y0: y, y1: y + 1.0, style: winStyle('stair', { frame: FRAME.alu }), reveal: 0.1 });
    cb.band(side, 0, tw, 0, tH, wall, ops2, jamb);
    cb.sideBox(red, side, -0.04, tw + 0.04, tH - 0.6, tH - 0.3, 0, 0.06);
  }
  m.box(cb.mat(CM.roof('#77756f'), false), tx - tw / 2 - 0.1, tH, -d / 2 + 1 - 0.1, tx + tw / 2 + 0.1, tH + 0.3, -d / 2 + tw + 1 + 0.1);
  m.box(cb.mat(CM.glow('#ff2a1a', 0.5, 3), false), tx - 0.1, tH + 0.3, -d / 2 + tw / 2 + 0.9, tx + 0.1, s.h, -d / 2 + tw / 2 + 1.1);
  // the yard wall beside the tower (in front of it)
  m.box(wall, w / 2 - 0.25, 0, -d / 2 + tw + 1.2, w / 2, 2.2, d / 2 - 0.2);
  // roof
  cb.roofDeck(mx - mw / 2 + 0.2, mx + mw / 2 - 0.2, -d / 2 + 0.2, d / 2 - 0.2, roofY + 0.05);
  cb.parapet(wall, mw, d, roofY, 0.8, 0.2, mx, 0, red);
  cb.roofUnits(mx - mw / 2 + 1.5, mx + mw / 2 - 1.5, -d / 4, roofY + 0.05, Math.max(1, Math.floor(mw / 6)));
  m.boxes.push({ x: mx, z: 0, w: mw, d, h: roofY + 0.85 });
  m.boxes.push({ x: tx, z: -d / 2 + tw / 2 + 1, w: tw, d: tw, h: s.h });
  m.boxes.push({ x: w / 2 - 0.125, z: (-d / 2 + tw + 1.2 + d / 2 - 0.2) / 2, w: 0.25, d: d / 2 - 0.2 - (-d / 2 + tw + 1.2), h: 2.2 });
  // far
  cb.farSide(sides[0], 0, mw, 0, G, doors, 1, [dw / (dw + gap), 0.82, 0], FAR.shops, c.wall);
  for (const side of sides) cb.farSide(side, 0, side.length, G, roofY, bays(side.length, 3).n, 1, [0.45, 0.4, 0.27], FAR.offices, c.wall);
  for (const k of [1, 2, 3]) cb.farSide(sides[k], 0, sides[k].length, 0, G, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farBox(mx - mw / 2, mx + mw / 2, -d / 2, d / 2, roofY, roofY + 0.8, c.wall, 0, 'bottom');
  cb.farBox(tx - tw / 2, tx + tw / 2, -d / 2 + 1, -d / 2 + tw + 1, 0, tH + 0.3, c.wall);
  return cb.toObject(id, 170, dz);
}
