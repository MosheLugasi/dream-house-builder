import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import { CITY_FORMS, formFloors } from '../../../model/city/forms';
import { boxSides, type Side } from './cityGeo';
import { bays, body, CB, mixHex, type Opening } from './cityFacade';
import { CM, FAR, FRAME, TINT, winStyle } from './cityMaterials';

/**
 * Downtown and shopping: glass office towers, office blocks, a supermarket, a small mall, a gas station,
 * a street kiosk and a billboard.
 */

type Colors = Record<string, string>;

/** the closest glass tint of the window shader to a CSS colour */
export function tintOf(hex: string): number {
  const v = parseInt(hex.replace('#', ''), 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  if (r > b + 10 && r >= g - 4) return TINT.bronze;
  if (g > b + 2 && g > r) return TINT.green;
  if (b > r + 40) return TINT.blue;
  return TINT.grey;
}

/** the closest window-frame colour of the window shader */
export function frameOf(hex: string): number {
  const v = parseInt(hex.replace('#', ''), 16);
  const l = ((v >> 16) & 255) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11;
  return l < 90 ? FRAME.dark : l > 200 ? FRAME.white : FRAME.alu;
}

/** An office tower with curtain walls (`city-office-tower`). */
export function buildOfficeTower(id: string, s: ItemSize, c: Colors): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const roofY = G + (n - 1) * F;
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.glass}|${c.frame}`);
  // fins and corner posts stand out of the curtain wall
  const { w, d, dz } = body(s, { x: 0.3, f: 0.3, b: 0.3 });
  const m = cb.m;
  const tint = tintOf(c.glass);
  const frameId = frameOf(c.frame);
  const variant = cb.pick(['fins', 'bands', 'grid', 'fins'] as const);
  const metal = cb.mat(CM.metal(c.frame, 0.4, 0.65), true);
  const trim = cb.mat(CM.metal(c.frame, 0.4, 0.65), false);
  const panelW = 1.5;
  // a crown: the top floors step back
  const step = n >= 14 && cb.chance(0.45) ? Math.min(4, Math.floor(n / 5)) : 0;
  const inset = step ? Math.min(2.4, Math.min(w, d) * 0.1) : 0;
  const yStep = roofY - step * F;
  const curtain = (sides: Side[], y0: number, y1: number, floors: number) => {
    for (const side of sides) {
      const panels = Math.max(1, Math.round(side.length / panelW));
      m.sideRect(cb.win(), side, 0, side.length, y0, y1, 0, [0, 0, panels, floors], { cityWin: [cb.seed(), side.length / panels, F, winStyle('office', { frame: frameId, tint, spandrel: variant !== 'bands' })] });
      if (variant === 'fins' || variant === 'grid') {
        const every = side.length / panels;
        for (let i = 2; i < panels - 1; i += 2) cb.sideBox(trim, side, i * every - 0.05, i * every + 0.05, y0, y1, 0, 0.28);
      }
      if (variant === 'bands' || variant === 'grid') {
        for (let f = 0; f <= floors; f++) {
          const y = y0 + f * F;
          const h = variant === 'bands' ? 0.55 : 0.12;
          cb.sideBox(trim, side, 0, side.length, Math.max(y0, y - h), Math.min(y1, y + 0.02 + (variant === 'bands' ? 0.4 : 0)), 0, variant === 'bands' ? 0.1 : 0.16);
        }
      }
      // corner posts
      cb.sideBox(metal, side, -0.02, 0.32, y0, y1, -0.32, 0.02);
    }
  };
  // ---- lobby: glass box set back behind columns ----
  const rec = 2.4;
  const lob = boxSides(w - 2 * rec, d - 2 * rec);
  for (const [k, side] of lob.entries()) {
    const panels = Math.max(1, Math.round(side.length / 1.8));
    if (k === 0) {
      const mid = side.length / 2;
      m.sideRect(cb.win(), side, 0, mid - 1.8, 0, G - 0.6, 0, [0, 0, Math.max(1, Math.round((mid - 1.8) / 1.8)), 1], { cityWin: [cb.seed(), (mid - 1.8) / Math.max(1, Math.round((mid - 1.8) / 1.8)), G - 0.6, winStyle('lobby', { frame: FRAME.dark })] });
      m.sideRect(cb.win(), side, mid - 1.8, mid + 1.8, 0, 3.0, 0, [0, 0, 2, 1], { cityWin: [cb.seed(), 1.8, 3.0, winStyle('lobby', { frame: FRAME.dark, door: true })] });
      m.sideRect(cb.win(), side, mid - 1.8, mid + 1.8, 3.0, G - 0.6, 0, [0, 0, 2, 1], { cityWin: [cb.seed(), 1.8, G - 3.6, winStyle('lobby', { frame: FRAME.dark })] });
      m.sideRect(cb.win(), side, mid + 1.8, side.length, 0, G - 0.6, 0, [0, 0, Math.max(1, Math.round((side.length - mid - 1.8) / 1.8)), 1], { cityWin: [cb.seed(), (side.length - mid - 1.8) / Math.max(1, Math.round((side.length - mid - 1.8) / 1.8)), G - 0.6, winStyle('lobby', { frame: FRAME.dark })] });
    } else {
      m.sideRect(cb.win(), side, 0, side.length, 0, G - 0.6, 0, [0, 0, panels, 1], { cityWin: [cb.seed(), side.length / panels, G - 0.6, winStyle('lobby', { frame: FRAME.dark })] });
    }
    m.sideRect(metal, side, 0, side.length, G - 0.6, G - 0.4);
  }
  // soffit and columns
  const soffit = cb.wall('smooth', '#d8d6d0', false);
  const ys = G - 0.4;
  const down: [number, number, number] = [0, -1, 0];
  const sq = (ax: number, az: number, bx: number, bz: number) => m.quad(soffit, [ax, ys, az], [bx, ys, az], [bx, ys, bz], [ax, ys, bz], down, [[ax, az], [bx, az], [bx, bz], [ax, bz]]);
  sq(-w / 2, d / 2 - rec, w / 2, d / 2);
  sq(-w / 2, -d / 2, w / 2, -d / 2 + rec);
  sq(-w / 2, -d / 2 + rec, -w / 2 + rec, d / 2 - rec);
  sq(w / 2 - rec, -d / 2 + rec, w / 2, d / 2 - rec);
  const sides = boxSides(w, d);
  for (const side of sides) m.sideRect(metal, side, 0, side.length, ys, G);
  const cs = 0.6;
  const colAt = (x: number, z: number) => {
    m.cylY(cb.wall('smooth', '#cfccc4'), x, 0, z, cs / 2, ys, 12, false);
    m.boxes.push({ x, z, w: cs, d: cs, h: ys });
  };
  const nx = Math.max(1, Math.round(w / 7.5));
  const nz = Math.max(1, Math.round(d / 7.5));
  for (let i = 0; i <= nx; i++) {
    const x = -w / 2 + 0.5 + ((w - 1) * i) / nx;
    colAt(x, d / 2 - 0.5);
    colAt(x, -d / 2 + 0.5);
  }
  for (let j = 1; j < nz; j++) {
    const z = -d / 2 + 0.5 + ((d - 1) * j) / nz;
    colAt(-w / 2 + 0.5, z);
    colAt(w / 2 - 0.5, z);
  }
  m.boxes.push({ x: 0, z: 0, w: w - 2 * rec, d: d - 2 * rec, h: s.h });
  // ---- the shaft ----
  curtain(sides, G, yStep, n - 1 - step);
  let topW = w;
  let topD = d;
  if (step) {
    topW = w - 2 * inset;
    topD = d - 2 * inset;
    curtain(boxSides(topW, topD), yStep, roofY, step);
    // terrace on the step
    cb.roofDeck(-w / 2, w / 2, -d / 2, d / 2, yStep + 0.02, '#a7a49d');
    cb.parapet(cb.mat(CM.railGlass(), false), w, d, yStep, 1.1, 0.04);
  }
  // ---- roof ----
  cb.roofDeck(-topW / 2, topW / 2, -topD / 2, topD / 2, roofY + 0.05);
  cb.parapet(metal, topW, topD, roofY, 1.3, 0.12);
  const plant = cb.wall('metal', mixHex(c.frame, '#b9bcbf', 0.5));
  const pw = Math.max(4, topW * 0.5);
  const pd = Math.max(4, topD * 0.45);
  m.box(plant, -pw / 2, roofY, -pd / 2 - 0.5, pw / 2, roofY + 3.4, pd / 2 - 0.5, 'bottom');
  m.box(cb.mat(CM.roof('#77756f'), false), -pw / 2 - 0.1, roofY + 3.4, -pd / 2 - 0.6, pw / 2 + 0.1, roofY + 3.5, pd / 2 - 0.4, 'bottom');
  cb.roofUnits(-topW / 2 + 1, topW / 2 - 1, topD / 2 - 2, roofY + 0.05, Math.max(1, Math.floor(topW / 4)), true);
  cb.antenna(pw / 2 - 0.8, roofY + 3.5, -0.5, Math.max(0.5, s.h - roofY - 3.6));
  // red aviation light and a lit crown
  m.box(cb.mat(CM.glow('#ff2a1a', 0.4, 3.5), false), pw / 2 - 0.86, s.h - 0.14, -0.56, pw / 2 - 0.74, s.h - 0.02, -0.44);
  if (cb.chance(0.5)) {
    const glow = cb.mat(CM.glow('#cfe6ff', 0.0, 2.2, '#e8eef2'), false);
    for (const side of boxSides(topW, topD)) cb.sideBox(glow, side, 0, side.length, roofY + 1.15, roofY + 1.3, 0.0, 0.03);
  }
  // ---- far ----
  for (const side of sides) {
    const panels = Math.max(1, Math.round(side.length / panelW));
    cb.farSide(side, 0, side.length, G, yStep, panels, n - 1 - step, [1, 1, 0], FAR.glass, c.glass);
    cb.farSide(side, 0, side.length, 0, G, 1, 1, [0, 0, 0], FAR.dark, '#6b6862');
  }
  if (step) {
    for (const side of boxSides(topW, topD)) cb.farSide(side, 0, side.length, yStep, roofY, Math.max(1, Math.round(side.length / panelW)), step, [1, 1, 0], FAR.glass, c.glass);
    cb.farBox(-w / 2, w / 2, -d / 2, d / 2, yStep - 0.05, yStep, '#a7a49d', 0, 'bottom');
  }
  cb.farBox(-topW / 2, topW / 2, -topD / 2, topD / 2, roofY, roofY + 1.3, c.frame, 0, 'bottom');
  cb.farBox(-pw / 2, pw / 2, -pd / 2 - 0.5, pd / 2 - 0.5, roofY, roofY + 3.5, '#9fa3a6');
  return cb.toObject(id, 320, dz);
}

/** An office block: stone / concrete with ribbon or punched windows (`city-office-block`). */
export function buildOfficeBlock(id: string, s: ItemSize, c: Colors): THREE.Group {
  const form = CITY_FORMS[id];
  const n = formFloors(id, s.h);
  const G = form.ground;
  const F = form.floor;
  const roofY = G + (n - 1) * F;
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.glass}`);
  const { w, d, dz } = body(s, { x: 0.22, f: 1.65, b: 0.22 });
  const m = cb.m;
  const set = cb.pick(['stone', 'panel', 'concrete', 'stone'] as const);
  const wall = cb.wall(set, c.wall);
  const jamb = cb.wall(set, c.wall, false);
  const tint = tintOf(c.glass);
  const frame = cb.pick([FRAME.dark, FRAME.alu]);
  const office = winStyle('office', { frame, tint });
  const ribbon = cb.chance(0.6);
  const sides = boxSides(w, d);
  // sills: a metal ledge under ribbons, stone / concrete under punched windows
  const sillB = ribbon ? cb.mat(CM.metal(frame === FRAME.dark ? '#4a4d50' : '#a9adb1', 0.4, 0.6), true) : cb.wall(set === 'stone' ? 'stone' : 'smooth', mixHex(c.wall, '#ffffff', 0.25));
  for (let f = 1; f < n; f++) {
    const y0 = G + (f - 1) * F;
    for (const side of sides) {
      const ops: Opening[] = [];
      if (ribbon) {
        const panels = Math.max(1, Math.round((side.length - 1.2) / 1.5));
        ops.push({ x0: 0.6, x1: side.length - 0.6, y0: y0 + 0.85, y1: y0 + 2.95, style: office, reveal: 0.2, panels, sill: true });
      } else {
        const bb = bays(side.length, 3);
        for (let i = 0; i < bb.n; i++) {
          const cx = (i + 0.5) * bb.w;
          const ww = Math.min(1.9, bb.w - 0.7);
          ops.push({ x0: cx - ww / 2, x1: cx + ww / 2, y0: y0 + 0.8, y1: y0 + 2.95, style: office, reveal: 0.22, sill: true, lintel: set === 'stone' && y0 + 3.15 < G + f * F });
        }
      }
      cb.band(side, 0, side.length, y0, y0 + F, wall, ops, jamb, sillB);
    }
  }
  // a cornice over the ground floor
  const cornice = cb.wall(set === 'stone' ? 'stone' : 'smooth', mixHex(c.wall, '#ffffff', 0.2));
  for (const side of sides) cb.sideBox(cornice, side, -0.12, side.length + 0.12, G - 0.22, G + 0.08, 0, 0.12);
  // pilasters on ribbon facades
  if (ribbon) {
    const pil = cb.wall(set, mixHex(c.wall, '#ffffff', 0.15));
    for (const side of sides) {
      const k = Math.max(1, Math.round(side.length / 7.5));
      for (let i = 1; i < k; i++) {
        const x = (side.length * i) / k;
        cb.sideBox(pil, side, x - 0.3, x + 0.3, G, roofY + 1.1, 0, 0.18);
      }
    }
  }
  // ground floor: a glass lobby in the middle of the front, shops or offices around
  const lob = 6;
  const fops: Opening[] = [{ x0: w / 2 - lob / 2, x1: w / 2 + lob / 2, y0: 0, y1: G - 0.8, style: winStyle('lobby', { frame: FRAME.dark, door: true }), reveal: 0.3, panels: 4 }];
  const shops = cb.chance(0.5);
  for (const [a, b] of [[0.6, w / 2 - lob / 2 - 0.6], [w / 2 + lob / 2 + 0.6, w - 0.6]]) {
    if (b - a < 1.5) continue;
    fops.push({ x0: a, x1: b, y0: shops ? 0.3 : 0.9, y1: G - 0.9, style: shops ? winStyle('shop', { frame: FRAME.dark }) : office, reveal: 0.25, panels: Math.max(1, Math.round((b - a) / 1.8)) });
  }
  const base = cb.wall(set === 'stone' ? 'stone' : 'smooth', mixHex(c.wall, '#6d6a66', 0.35));
  cb.band(sides[0], 0, w, 0, G, base, fops, base);
  for (const k of [1, 2, 3]) {
    const side = sides[k];
    const panels = Math.max(1, Math.round((side.length - 1.2) / 1.8));
    cb.band(side, 0, side.length, 0, G, base, [{ x0: 0.6, x1: side.length - 0.6, y0: 0.9, y1: G - 0.9, style: office, reveal: 0.25, panels }], base);
  }
  // canopy over the entrance
  m.box(cb.mat(CM.metal('#3a3d40'), true), w / 2 - lob / 2 - 0.6 - w / 2, G - 0.75, d / 2, w / 2 + lob / 2 + 0.6 - w / 2, G - 0.55, d / 2 + 1.6);
  // roof
  const pt = 0.25;
  cb.roofDeck(-w / 2 + pt, w / 2 - pt, -d / 2 + pt, d / 2 - pt, roofY + 0.05);
  cb.parapet(wall, w, d, roofY, 1.1, pt, 0, 0, cb.mat(CM.metal('#8d9196', 0.5, 0.5), false));
  const pw = Math.min(w * 0.4, 12);
  const pd = Math.min(d * 0.4, 8);
  m.box(cb.wall('metal', '#b9bcbf'), -pw / 2, roofY, -pd / 2, pw / 2, roofY + 2.8, pd / 2, 'bottom');
  cb.roofUnits(-w / 2 + 1, w / 2 - 1, d / 2 - 1.8, roofY + 0.05, Math.max(1, Math.floor(w / 3)), false);
  cb.antenna(-w / 2 + 1.2, roofY, -d / 2 + 1.2, Math.min(3, s.h - roofY - 0.1));
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  // far
  for (const side of sides) {
    const cols = ribbon ? Math.max(1, Math.round(side.length / 1.5)) : bays(side.length, 3).n;
    cb.farSide(side, 0, side.length, G, roofY, cols, n - 1, ribbon ? [0.97, 0.6, 0.24] : [0.6, 0.6, 0.23], FAR.offices, c.wall);
    cb.farSide(side, 0, side.length, 0, G, cols, 1, [0.9, 0.6, 0.15], FAR.offices, mixHex(c.wall, '#6d6a66', 0.35));
  }
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, roofY, roofY + 1.1, c.wall, 0, 'bottom');
  cb.farBox(-pw / 2, pw / 2, -pd / 2, pd / 2, roofY, roofY + 2.8, '#b9bcbf');
  return cb.toObject(id, 230, dz);
}

/** A supermarket (`city-supermarket`): one tall storey, a glass front under a canopy, loading docks behind. */
export function buildSupermarket(id: string, s: ItemSize, c: Colors): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.brand}`);
  // the canopy over the entrance stands 2 m out of the front
  const { w, d, dz } = body(s, { x: 0.25, f: 2.05, b: 0 });
  const m = cb.m;
  const H = s.h - 1.75;
  const dock = 2.4;
  const D = d - dock;
  const cz = dock / 2;
  const wall = cb.wall('smooth', c.wall);
  const brand = cb.wall('smooth', c.brand);
  const sides = boxSides(w, D, 0, cz);
  // the front: entrance glazing in the middle, display windows
  const gw = Math.min(w - 4, Math.max(10, w * 0.45));
  const g0 = (w - gw) / 2;
  const ops: Opening[] = [
    { x0: g0, x1: g0 + gw / 2 - 1.8, y0: 0.4, y1: 3.6, style: winStyle('shop', { frame: FRAME.alu }), reveal: 0.2, panels: Math.max(1, Math.round((gw / 2 - 1.8) / 2)) },
    { x0: g0 + gw / 2 - 1.8, x1: g0 + gw / 2 + 1.8, y0: 0.02, y1: 3.0, style: winStyle('shop', { frame: FRAME.alu, door: true, sliding: true }), reveal: 0.2, panels: 2 },
    { x0: g0 + gw / 2 + 1.8, x1: g0 + gw, y0: 0.4, y1: 3.6, style: winStyle('shop', { frame: FRAME.alu }), reveal: 0.2, panels: Math.max(1, Math.round((gw / 2 - 1.8) / 2)) },
  ];
  cb.band(sides[0], 0, w, 0, H, wall, ops, wall);
  // fascia in the brand colour with the name, a canopy over the entrance
  cb.sideBox(brand, sides[0], -0.05, w + 0.05, H - 1.9, H + 1.0, 0, 0.2);
  cb.sign(sides[0], w / 2 - 4, w / 2 + 4, H - 1.6, H + 0.4, 'סופר השכונה', 0.32, c.brand);
  m.box(brand, -gw / 2 - 1, 3.9, D / 2 + cz, gw / 2 + 1, 4.25, D / 2 + cz + Math.min(2.2, dock + 0.2) - 0.2);
  for (const x of [-gw / 2 - 0.6, gw / 2 + 0.6]) m.box(cb.mat(CM.metal('#8d9196'), true), x - 0.1, 0, D / 2 + cz + 1.6, x + 0.1, 3.9, D / 2 + cz + 1.8);
  // cart shelter-like strip of lights under the canopy
  m.box(cb.mat(CM.glow('#fff4dc', 0.3, 2.5), false), -gw / 2, 3.86, D / 2 + cz + 0.3, gw / 2, 3.9, D / 2 + cz + 0.5);
  // sides: plain, a band of high windows
  for (const k of [1, 3]) {
    const side = sides[k];
    const panels = Math.max(1, Math.round((side.length - 4) / 2));
    cb.band(side, 0, side.length, 0, H, wall, [{ x0: 2, x1: side.length - 2, y0: H - 2.2, y1: H - 1.2, style: winStyle('frosted', { frame: FRAME.alu }), reveal: 0.1, panels }], wall);
    cb.sideBox(brand, side, -0.05, side.length + 0.05, H - 0.4, H + 1.0, 0, 0.06);
  }
  // back: loading docks
  const docks = Math.max(1, Math.min(3, Math.floor(w / 12)));
  const back: Opening[] = [];
  for (let i = 0; i < docks; i++) {
    const x = w * 0.25 + (i * w * 0.5) / Math.max(1, docks - 1 || 1) - (docks === 1 ? -w * 0.25 : 0);
    back.push({ x0: x - 1.5, x1: x + 1.5, y0: 1.2, y1: 4.4, style: winStyle('door', { tint: 0 }), reveal: 0.1 });
  }
  cb.band(sides[2], 0, w, 0, H, wall, back, wall);
  const conc = cb.wall('concrete', '#b5b2ab');
  for (const o of back) {
    const x = w / 2 - (o.x0 + o.x1) / 2;
    m.box(conc, x - 1.9, 0, -d / 2 + 0.15, x + 1.9, 1.2, -D / 2 + cz, 'bottom');
    m.box(cb.mat(CM.matte('#222222'), false), x - 1.2, 0.3, -d / 2, x - 0.9, 1.0, -d / 2 + 0.15);
    m.box(cb.mat(CM.matte('#222222'), false), x + 0.9, 0.3, -d / 2, x + 1.2, 1.0, -d / 2 + 0.15);
  }
  cb.sideBox(brand, sides[2], -0.05, w + 0.05, H - 0.4, H + 1.0, 0, 0.06);
  // roof
  cb.roofDeck(-w / 2 + 0.2, w / 2 - 0.2, -D / 2 + cz + 0.2, D / 2 + cz - 0.2, H + 0.05, '#9a978f');
  cb.parapet(wall, w, D, H, 1.0, 0.2, 0, cz);
  cb.roofUnits(-w / 2 + 2, w / 2 - 2, cz - D * 0.15, H + 0.05, Math.max(1, Math.floor(w / 9)), true);
  const sky = cb.mat(CM.solar(), false);
  for (let x = -w / 2 + 4; x < w / 2 - 4; x += 6) m.box(sky, x, H, cz + D * 0.15, x + 2.4, H + 0.5, cz + D * 0.15 + 3.5, 'bottom');
  m.boxes.push({ x: 0, z: cz, w, d: D, h: s.h });
  // far
  cb.farSide(sides[0], g0, g0 + gw, 0, 3.6, Math.max(1, Math.round(gw / 2)), 1, [0.95, 0.9, 0.08], FAR.shops, c.wall);
  cb.farSide(sides[0], 0, g0, 0, H, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farSide(sides[0], g0 + gw, w, 0, H, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farSide(sides[0], g0, g0 + gw, 3.6, H - 1.9, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farSide(sides[0], 0, w, H - 1.9, H + 1.0, 1, 1, [0, 0, 0], FAR.homes, c.brand);
  for (const k of [1, 2, 3]) cb.farSide(sides[k], 0, sides[k].length, 0, H + 1.0, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farBox(-w / 2, w / 2, -D / 2 + cz, D / 2 + cz, H + 0.95, H + 1.0, '#9a978f', 0, 'bottom');
  return cb.toObject(id, 200, dz);
}

/** A small mall (`city-mall`): shops round a glass atrium, the name over it. */
export function buildMall(id: string, s: ItemSize, c: Colors): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.accent}`);
  const { w, d, dz } = body(s, { x: 0.12, f: 0.3, b: 0.12 });
  const m = cb.m;
  const front = 3;
  const D = d - front;
  const cz = -front / 2;
  const H = s.h - 2.2;
  const wall = cb.wall('smooth', c.wall);
  const accent = cb.wall('panel', c.accent);
  const sides = boxSides(w, D, 0, cz);
  const aw = Math.min(16, w * 0.3);
  const a0 = w / 2 - aw / 2;
  // ground floor shops along the front (outside the atrium), a ribbon of shops upstairs
  const ops: Opening[] = [];
  const shopW = 6;
  const left = Math.floor((a0 - 1) / shopW);
  for (let i = 0; i < left; i++) {
    const x0 = 0.8 + i * shopW;
    ops.push({ x0, x1: x0 + shopW - 0.8, y0: 0.3, y1: 4.0, style: winStyle('shop', { frame: FRAME.dark, door: i % 2 === 0 }), reveal: 0.2, panels: 3 });
    ops.push({ x0: w - x0 - (shopW - 0.8), x1: w - x0, y0: 0.3, y1: 4.0, style: winStyle('shop', { frame: FRAME.dark, door: i % 2 === 1 }), reveal: 0.2, panels: 3 });
  }
  cb.band(sides[0], 0, w, 0, 5.2, wall, ops, wall);
  for (let i = 0; i < left; i++) {
    const x0 = 0.8 + i * shopW;
    cb.sign(sides[0], x0 + 0.4, x0 + shopW - 1.2, 4.25, 4.9, (i * 5 + 3) % 20, 0.12);
    cb.sign(sides[0], w - x0 - shopW + 1.2, w - x0 - 0.4, 4.25, 4.9, (i * 7 + 8) % 20, 0.12);
  }
  const up: Opening[] = [];
  for (const [x0, x1] of [[1, a0 - 1], [a0 + aw + 1, w - 1]]) if (x1 - x0 > 3) up.push({ x0, x1, y0: 6.0, y1: 8.6, style: winStyle('shop', { frame: FRAME.dark }), reveal: 0.25, panels: Math.max(1, Math.round((x1 - x0) / 3)) });
  cb.band(sides[0], 0, w, 5.2, H, wall, up, wall);
  // accent fins over the upper floor
  for (let x = 2; x < a0 - 1; x += 4) cb.sideBox(accent, sides[0], x - 0.3, x + 0.3, 5.2, H + 0.8, 0, 0.6);
  for (let x = w - 2; x > a0 + aw + 1; x -= 4) cb.sideBox(accent, sides[0], x - 0.3, x + 0.3, 5.2, H + 0.8, 0, 0.6);
  // the atrium: a glass box standing out of the front, taller than the rest
  const at = boxSides(aw, front + 2, 0, d / 2 - (front + 2) / 2);
  const AH = s.h - 0.3;
  for (const [k, side] of at.entries()) {
    if (k === 2) continue;
    const panels = Math.max(1, Math.round(side.length / 1.6));
    if (k === 0) {
      m.sideRect(cb.win(), side, 0, side.length, 3.2, AH - 1.4, 0, [0, 0, panels, 2], { cityWin: [cb.seed(), side.length / panels, (AH - 4.6) / 2, winStyle('lobby', { frame: FRAME.alu, tint: TINT.blue })] });
      m.sideRect(cb.win(), side, 0, side.length / 2 - 2, 0, 3.2, 0, [0, 0, Math.max(1, Math.round((side.length / 2 - 2) / 1.6)), 1], { cityWin: [cb.seed(), 1.6, 3.2, winStyle('lobby', { frame: FRAME.alu })] });
      m.sideRect(cb.win(), side, side.length / 2 - 2, side.length / 2 + 2, 0, 3.2, 0, [0, 0, 2, 1], { cityWin: [cb.seed(), 2, 3.2, winStyle('lobby', { frame: FRAME.alu, door: true, sliding: true })] });
      m.sideRect(cb.win(), side, side.length / 2 + 2, side.length, 0, 3.2, 0, [0, 0, Math.max(1, Math.round((side.length / 2 - 2) / 1.6)), 1], { cityWin: [cb.seed(), 1.6, 3.2, winStyle('lobby', { frame: FRAME.alu })] });
      m.sideRect(accent, side, 0, side.length, AH - 1.4, AH);
      cb.sign(side, side.length / 2 - 5, side.length / 2 + 5, AH - 1.35, AH - 0.05, 'קניון העיר', 0.25, '#2a2a2e');
    } else {
      m.sideRect(cb.win(), side, 0, side.length, 0, AH - 1.4, 0, [0, 0, panels, 3], { cityWin: [cb.seed(), side.length / panels, (AH - 1.4) / 3, winStyle('lobby', { frame: FRAME.alu, tint: TINT.blue })] });
      m.sideRect(accent, side, 0, side.length, AH - 1.4, AH);
    }
  }
  const metal = cb.mat(CM.metal('#9aa0a6', 0.4, 0.6), false);
  for (const side of at) for (let k = 1; k < Math.round(side.length / 1.6); k += 2) cb.sideBox(metal, side, k * 1.6 - 0.04, k * 1.6 + 0.04, 0, AH - 1.4, 0, 0.12);
  m.box(cb.mat(CM.solar(), true), -aw / 2 + 0.015, AH - 0.05, d / 2 - front - 2, aw / 2 - 0.015, AH + 0.01, d / 2 - 0.015, 'bottom');
  // sides and back: panels, service doors
  for (const k of [1, 3]) {
    const side = sides[k];
    cb.band(side, 0, side.length, 0, H, wall, [{ x0: side.length / 2 - 2, x1: side.length / 2 + 2, y0: 0.05, y1: 3.2, style: winStyle('lobby', { frame: FRAME.dark, door: true }), reveal: 0.2, panels: 2 }]);
    cb.sideBox(accent, side, -0.05, side.length + 0.05, H - 1.2, H + 0.8, 0, 0.1);
  }
  const back: Opening[] = [];
  for (let x = 6; x + 4 < w - 2; x += 14) back.push({ x0: x, x1: x + 3.6, y0: 0.05, y1: 4.0, style: winStyle('door', { tint: 0 }), reveal: 0.1 });
  cb.band(sides[2], 0, w, 0, H, wall, back);
  cb.sideBox(accent, sides[2], -0.05, w + 0.05, H - 1.2, H + 0.8, 0, 0.1);
  cb.sideBox(accent, sides[0], -0.05, w + 0.05, H - 0.4, H + 0.8, 0, 0.1);
  // roof: skylight, plant
  cb.roofDeck(-w / 2 + 0.25, w / 2 - 0.25, -D / 2 + cz + 0.25, D / 2 + cz - 0.25, H + 0.05, '#97948d');
  cb.parapet(wall, w, D, H, 0.8, 0.25, 0, cz);
  const sky = cb.mat(CM.solar(), false);
  m.box(sky, -w * 0.3, H, cz - 2, w * 0.3, H + 0.9, cz + 2, 'bottom');
  cb.roofUnits(-w / 2 + 2, w / 2 - 2, -D / 2 + cz + 3, H + 0.05, Math.max(1, Math.floor(w / 8)), true);
  m.boxes.push({ x: 0, z: cz, w, d: D, h: H + 0.8 });
  m.boxes.push({ x: 0, z: d / 2 - (front + 2) / 2, w: aw, d: front + 2, h: AH });
  // far
  cb.farSide(sides[0], 0, w, 0, 5.2, Math.max(1, Math.round(w / shopW)), 1, [0.85, 0.7, 0.06], FAR.shops, c.wall);
  cb.farSide(sides[0], 0, w, 5.2, H + 0.8, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  for (const k of [1, 2, 3]) cb.farSide(sides[k], 0, sides[k].length, 0, H + 0.8, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  for (const [k, side] of at.entries()) if (k !== 2) cb.farSide(side, 0, side.length, 0, AH, Math.max(1, Math.round(side.length / 1.6)), 3, [1, 1, 0], FAR.glass, '#9aa0a6');
  cb.farBox(-w / 2, w / 2, -D / 2 + cz, D / 2 + cz, H + 0.75, H + 0.8, '#97948d', 0, 'bottom');
  cb.farBox(-aw / 2, aw / 2, d / 2 - front - 2, d / 2, AH - 0.05, AH, '#2a3550', 0, 'bottom');
  return cb.toObject(id, 240, dz);
}

/** A gas station (`city-gas-station`): a canopy over pump islands, a shop behind, a price pylon. */
export function buildGasStation(id: string, s: ItemSize, c: Colors): THREE.Group {
  const { w, d } = s;
  const cb = new CB(`${id}|${w}|${d}|${s.h}|${c.canopy}|${c.wall}`);
  const m = cb.m;
  const wall = cb.wall('smooth', c.wall);
  const canopy = cb.wall('smooth', c.canopy);
  const white = cb.wall('smooth', '#f4f3ef');
  const top = s.h - 0.3;
  // the shop at the back left
  const sw = Math.min(14, w * 0.5);
  const sd = Math.min(7, d * 0.35);
  const sx = -w / 2 + 0.6 + sw / 2;
  const sz = -d / 2 + 0.4 + sd / 2;
  const sh = 4.2;
  const shop = boxSides(sw, sd, sx, sz);
  cb.band(shop[0], 0, sw, 0, sh, wall, [
    { x0: 0.5, x1: sw * 0.6, y0: 0.35, y1: 3.0, style: winStyle('shop', { frame: FRAME.dark }), reveal: 0.12, panels: Math.max(1, Math.round((sw * 0.6 - 0.5) / 1.6)) },
    { x0: sw * 0.6 + 0.3, x1: sw * 0.6 + 2.1, y0: 0.02, y1: 2.6, style: winStyle('shop', { frame: FRAME.dark, door: true, sliding: true }), reveal: 0.12, panels: 2 },
  ], wall);
  for (const k of [1, 2, 3]) cb.band(shop[k], 0, shop[k].length, 0, sh, wall);
  cb.sideBox(canopy, shop[0], -0.05, sw + 0.05, sh - 0.9, sh + 0.4, 0, 0.12);
  cb.sign(shop[0], sw / 2 - 2.6, sw / 2 + 2.6, sh - 0.75, sh + 0.25, 'פיצוציה', 0.2, c.canopy);
  cb.roofDeck(sx - sw / 2 + 0.1, sx + sw / 2 - 0.1, sz - sd / 2 + 0.1, sz + sd / 2 - 0.1, sh + 0.02);
  cb.parapet(wall, sw, sd, sh, 0.4, 0.15, sx, sz);
  cb.roofUnits(sx - sw / 2 + 1, sx + sw / 2 - 1, sz, sh, 2);
  m.boxes.push({ x: sx, z: sz, w: sw, d: sd, h: sh + 0.4 });
  // the canopy over the pumps
  const cx0 = -w / 2 + 1.2;
  const cx1 = w / 2 - 3.2;
  const cz0 = sz + sd / 2 + 1.6;
  const cz1 = d / 2 - 0.6;
  const ccx = (cx0 + cx1) / 2;
  const ccz = (cz0 + cz1) / 2;
  m.box(canopy, cx0, top - 1.0, cz0, cx1, top, cz1, 'bottom');
  for (const side of boxSides(cx1 - cx0, cz1 - cz0, ccx, ccz)) cb.sideBox(white, side, 0, side.length, top - 0.62, top - 0.42, 0, 0.02);
  // (lit by its lamps at night)
  const under = cb.mat(CM.glow('#fff4e2', 0, 0.45, '#e9e8e4'), false);
  m.quad(under, [cx0, top - 1.0, cz0], [cx1, top - 1.0, cz0], [cx1, top - 1.0, cz1], [cx0, top - 1.0, cz1], [0, -1, 0], [[cx0, cz0], [cx1, cz0], [cx1, cz1], [cx0, cz1]]);
  const lamp = cb.mat(CM.glow('#fffaf0', 0.6, 3.2), false);
  const islands = Math.max(2, Math.min(4, Math.floor((cx1 - cx0) / 6)));
  for (let i = 0; i < islands; i++) {
    const x = cx0 + ((cx1 - cx0) * (i + 0.5)) / islands;
    // lights in the canopy above each lane
    m.box(lamp, x - 0.4, top - 1.03, ccz - 2.2, x + 0.4, top - 1.0, ccz - 1.6);
    m.box(lamp, x - 0.4, top - 1.03, ccz + 1.6, x + 0.4, top - 1.0, ccz + 2.2);
    // the island, a column and two pumps
    const il = Math.min(6, cz1 - cz0 - 2);
    m.box(cb.wall('concrete', '#c9c6be'), x - 0.6, 0, ccz - il / 2, x + 0.6, 0.18, ccz + il / 2, 'bottom');
    m.boxes.push({ x, z: ccz, w: 1.2, d: il, h: 1.9 });
    m.box(cb.wall('smooth', '#dcdcd8'), x - 0.18, 0.18, ccz - 0.18, x + 0.18, top - 1.0, ccz + 0.18, 'bottom top');
    for (const dz of [-1.6, 1.6]) {
      const pz = ccz + dz;
      m.box(white, x - 0.4, 0.18, pz - 0.28, x + 0.4, 1.9, pz + 0.28, 'bottom');
      m.box(canopy, x - 0.42, 1.65, pz - 0.3, x + 0.42, 1.95, pz + 0.3, 'bottom');
      m.box(cb.mat(CM.glow('#8fd3ff', 0.3, 1.6, '#123'), false), x - 0.25, 1.1, pz - 0.3, x + 0.25, 1.45, pz - 0.28);
      m.box(cb.mat(CM.glow('#8fd3ff', 0.3, 1.6, '#123'), false), x - 0.25, 1.1, pz + 0.28, x + 0.25, 1.45, pz + 0.3);
      // the hoses
      m.box(cb.mat(CM.matte('#1b1b1b'), false), x + 0.4, 0.6, pz - 0.03, x + 0.46, 1.5, pz + 0.03);
    }
  }
  // the price pylon at the front right corner
  const px = w / 2 - 1.3;
  const pz = d / 2 - 1.0;
  const ph = top;
  m.box(canopy, px - 0.75, 0, pz - 0.2, px + 0.75, ph, pz + 0.2, 'bottom');
  const pyl: Side = { origin: [px - 0.75, 0, pz + 0.2], along: [1, 0, 0], n: [0, 0, 1], length: 1.5, u0: 0 };
  cb.sign(pyl, 0.08, 1.42, ph - 1.0, ph - 0.2, 'תחנת דלק', 0.03, c.canopy);
  const prices = cb.mat(CM.glow('#ffd27a', 0.5, 2.4, '#151515'), false);
  for (let k = 0; k < 3; k++) cb.sideBox(prices, pyl, 0.2, 1.3, 1.4 + k * 0.85, 2.0 + k * 0.85, 0, 0.03);
  m.boxes.push({ x: px, z: pz, w: 1.5, d: 0.4, h: ph });
  // columns of the canopy
  for (const x of [cx0 + 0.6, cx1 - 0.6]) for (const z of [ccz]) {
    m.box(white, x - 0.25, 0, z - 0.25, x + 0.25, top - 1.0, z + 0.25, 'bottom top');
    m.boxes.push({ x, z, w: 0.5, d: 0.5, h: top - 1 });
  }
  // far
  for (const side of shop) cb.farSide(side, 0, side.length, 0, sh + 0.4, side === shop[0] ? 3 : 1, 1, side === shop[0] ? [0.8, 0.6, 0.1] : [0, 0, 0], FAR.shops, c.wall);
  cb.farBox(cx0, cx1, cz0, cz1, top - 1.0, top, c.canopy, 0, '');
  cb.farBox(px - 0.75, px + 0.75, pz - 0.2, pz + 0.2, 0, ph, c.canopy);
  return cb.toObject(id, 130);
}

/** A street kiosk (`city-kiosk`). */
export function buildKiosk(id: string, s: ItemSize, c: Colors): THREE.Group {
  const { w, d } = s;
  const cb = new CB(`${id}|${w}|${d}|${s.h}|${c.wall}|${c.awning}`);
  const m = cb.m;
  const wall = cb.wall('smooth', c.wall);
  const H = s.h - 0.25;
  const bw = w - 0.5;
  const bd = d - 0.9;
  const bz = -d / 2 + bd / 2;
  const sides = boxSides(bw, bd, 0, bz);
  cb.band(sides[0], 0, bw, 0, H - 0.6, wall, [{ x0: 0.3, x1: bw - 0.3, y0: 0.95, y1: 2.15, style: winStyle('shop', { frame: FRAME.alu }), reveal: 0.06, panels: 2 }], wall);
  for (const k of [1, 2, 3]) cb.band(sides[k], 0, sides[k].length, 0, H - 0.6, wall, k === 1 ? [{ x0: 0.3, x1: 1.0, y0: 0.05, y1: 2.0, style: winStyle('door', { tint: 0 }), reveal: 0.03 }] : []);
  // counter shelf, roof slab, sign band
  m.box(cb.wall('smooth', '#d9d4c8'), -bw / 2 + 0.2, 0.9, bd / 2 + bz, bw / 2 - 0.2, 0.96, bd / 2 + bz + 0.35);
  m.box(cb.wall('smooth', '#f1efe9'), -w / 2, H - 0.6, -d / 2, w / 2, H, d / 2 - 0.25);
  cb.sign(sides[0], 0.1, bw - 0.1, H - 0.58, H - 0.05, 'פיצוציה', 0.4, c.awning);
  cb.awning(sides[0], 0.05, bw - 0.05, 2.45, 0.75, 0.35, c.awning, true);
  // a drinks fridge beside it
  const fx = bw / 2 + 0.05;
  m.box(cb.wall('smooth', '#c62828'), fx, 0, bz - 0.3, fx + 0.2, 1.9, bz + 0.3, 'bottom');
  m.boxes.push({ x: 0, z: bz, w: bw, d: bd, h: s.h });
  cb.farBox(-bw / 2, bw / 2, bz - bd / 2, bz + bd / 2, 0, H, c.wall);
  return cb.toObject(id, 60);
}

/** A billboard on two legs (`city-billboard`): ads on both faces, lit at night. */
export function buildBillboard(id: string, s: ItemSize): THREE.Group {
  const { w, d } = s;
  const cb = new CB(`${id}|${w}|${d}|${s.h}`);
  const m = cb.m;
  const metal = cb.mat(CM.metal('#5d6266', 0.5, 0.6), true);
  const H = s.h;
  const bh = Math.min(3.2, H * 0.45);
  const y0 = H - bh - 0.15;
  for (const x of [-w * 0.3, w * 0.3]) {
    m.box(metal, x - 0.15, 0, -0.15, x + 0.15, y0 + 0.2, 0.15, 'bottom');
    m.boxes.push({ x, z: 0, w: 0.3, d: 0.3, h: y0 });
  }
  const t = Math.min(0.3, d * 0.4);
  m.box(metal, -w / 2, y0, -t / 2, w / 2, y0 + bh, t / 2);
  const face: Side = { origin: [-w / 2, 0, t / 2], along: [1, 0, 0], n: [0, 0, 1], length: w, u0: 0 };
  const back: Side = { origin: [w / 2, 0, -t / 2], along: [-1, 0, 0], n: [0, 0, -1], length: w, u0: 0 };
  cb.ad(face, 0.12, w - 0.12, y0 + 0.12, y0 + bh - 0.12, 0.006);
  cb.ad(back, 0.12, w - 0.12, y0 + 0.12, y0 + bh - 0.12, 0.006);
  // lamps on arms over the front face
  const lamp = cb.mat(CM.glow('#fff6e0', 0.2, 3), false);
  for (const x of [-w * 0.3, 0, w * 0.3]) {
    m.box(metal, x - 0.03, y0 + bh, 0, x + 0.03, y0 + bh + 0.06, Math.min(d / 2, 0.38));
    m.box(lamp, x - 0.25, y0 + bh - 0.02, Math.min(d / 2, 0.4) - 0.1, x + 0.25, y0 + bh + 0.06, Math.min(d / 2, 0.4));
  }
  cb.farBox(-w / 2, w / 2, -t / 2, t / 2, y0, y0 + bh, '#c9b26a');
  return cb.toObject(id, 90);
}
