import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import { boxSides, type Side } from './cityGeo';
import { bays, body, CB, mixHex, type Opening } from './cityFacade';
import { CM, FAR, FRAME, winStyle } from './cityMaterials';
import { doorOf } from './civic';

/** Work and cars: a metal-clad warehouse, a car workshop, a multi-storey car park. */

type Colors = Record<string, string>;

/** A warehouse (`city-warehouse`): ribbed metal sheet, a low pitched roof, loading doors, an office corner. */
export function buildWarehouse(id: string, s: ItemSize, c: Colors): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.door}`);
  // canopies over the loading doors
  const { w, d, dz } = body(s, { x: 0.06, f: 1.25, b: 0.06 });
  const m = cb.m;
  const rise = Math.min(1.6, d * 0.06);
  const H = s.h - rise;
  const wall = cb.wall('metal', c.wall);
  const plinth = cb.wall('concrete', '#b3b0a8');
  const sides = boxSides(w, d);
  const door = winStyle('door', { tint: doorOf(c.door) });
  // front: loading doors with little canopies, an office corner with windows
  const ow = Math.min(9, w * 0.25);
  const nd = Math.max(1, Math.min(5, Math.floor((w - ow - 2) / 7)));
  const step = (w - ow - 1) / nd;
  const ops: Opening[] = [];
  for (let i = 0; i < nd; i++) {
    const cx = ow + 0.5 + step * (i + 0.5);
    ops.push({ x0: cx - 2, x1: cx + 2, y0: 0.05, y1: Math.min(5, H - 1.2), style: door, reveal: 0.12 });
  }
  const office = winStyle('office', { frame: FRAME.alu });
  ops.push({ x0: 0.8, x1: ow - 0.6, y0: 1.0, y1: 2.4, style: office, reveal: 0.1, panels: Math.max(1, Math.round((ow - 1.4) / 1.5)) });
  if (H > 6) ops.push({ x0: 0.8, x1: ow - 0.6, y0: 4.0, y1: 5.4, style: office, reveal: 0.1, panels: Math.max(1, Math.round((ow - 1.4) / 1.5)) });
  cb.band(sides[0], 0, w, 0, H, wall, ops, wall);
  for (const o of ops) {
    if (o.style !== door) continue;
    cb.sideBox(cb.mat(CM.metal('#6f7377'), true), sides[0], o.x0 - 0.4, o.x1 + 0.4, o.y1 + 0.3, o.y1 + 0.45, 0, 1.2);
  }
  cb.sign(sides[0], 1.0, Math.min(ow - 0.8, 5), Math.min(H - 0.5, 6.4) - 0.8, Math.min(H - 0.5, 6.4), 'מחסן', 0.1, '#264653');
  // sides and back: a band of skylight windows high up, a door
  for (const k of [1, 2, 3]) {
    const side = sides[k];
    const L = side.length;
    const o2: Opening[] = [{ x0: 2, x1: L - 2, y0: H - 1.6, y1: H - 0.8, style: winStyle('frosted', { frame: FRAME.alu }), reveal: 0.06, panels: Math.max(1, Math.round((L - 4) / 2)) }];
    if (k === 2) o2.push({ x0: L / 2 - 2, x1: L / 2 + 2, y0: 0.05, y1: Math.min(5, H - 2.0), style: door, reveal: 0.12 });
    else o2.push({ x0: L / 2 - 0.5, x1: L / 2 + 0.5, y0: 0.05, y1: 2.2, style: winStyle('door', { tint: 0 }), reveal: 0.06 });
    cb.band(side, 0, L, 0, H, wall, o2, wall);
  }
  for (const side of sides) cb.sideBox(plinth, side, -0.03, side.length + 0.03, 0, 0.6, 0, 0.03);
  // the roof: two shallow slopes of metal sheet, ridge along x, skylight strips
  const roof = cb.wall('metal', mixHex(c.wall, '#9ea3a8', 0.5));
  m.gable(roof, -w / 2, w / 2, -d / 2, d / 2, H, rise, wall);
  const sky = cb.mat(CM.solar(), false);
  for (let x = -w / 2 + 4; x < w / 2 - 4; x += 8) {
    for (const zs of [1, -1]) {
      const z0 = zs * d * 0.12;
      const z1 = zs * d * 0.3;
      const y0 = H + rise * (1 - Math.abs(z0) / (d / 2)) + 0.03;
      const y1 = H + rise * (1 - Math.abs(z1) / (d / 2)) + 0.03;
      const nrm: [number, number, number] = [0, d / 2, zs * rise];
      const l = Math.hypot(nrm[1], nrm[2]);
      m.quad(sky, [x, y0, z0], [x + 2, y0, z0], [x + 2, y1, z1], [x, y1, z1], [0, nrm[1] / l, nrm[2] / l], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  // far
  cb.farSide(sides[0], 0, w, 0, H, nd, 1, [0.55, 0.85, 0], FAR.dark, c.wall);
  for (const k of [1, 2, 3]) cb.farSide(sides[k], 0, sides[k].length, 0, H, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  m.gable(cb.far(mixHex(c.wall, '#9ea3a8', 0.5)), -w / 2, w / 2, -d / 2, d / 2, H, rise);
  return cb.toObject(id, 190, dz);
}

/** A car workshop / garage (`city-workshop`): roller doors on the street, a sign, a flat roof. */
export function buildWorkshop(id: string, s: ItemSize, c: Colors): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}|${c.wall}|${c.door}`);
  const { w, d, dz } = body(s, { x: 0.04, f: 0.15, b: 0.04 });
  const m = cb.m;
  const H = s.h - 0.9;
  const set = cb.chance(0.5) ? 'metal' : 'concrete';
  const wall = cb.wall(set, c.wall);
  const sides = boxSides(w, d);
  const door = winStyle('door', { tint: doorOf(c.door) });
  const nd = Math.max(1, Math.min(3, Math.floor((w - 3) / 5)));
  const ops: Opening[] = [];
  for (let i = 0; i < nd; i++) {
    const x0 = 1 + i * 5;
    ops.push({ x0, x1: x0 + 4, y0: 0.03, y1: Math.min(4, H - 0.9), style: door, reveal: 0.15 });
  }
  const rest = 1 + nd * 5;
  if (w - rest > 2.2) {
    ops.push({ x0: rest + 0.3, x1: rest + 1.3, y0: 0.03, y1: 2.2, style: winStyle('shop', { frame: FRAME.dark, door: true }), reveal: 0.1 });
    if (w - rest > 3.6) ops.push({ x0: rest + 1.6, x1: w - 0.7, y0: 0.9, y1: 2.3, style: winStyle('shop', { frame: FRAME.dark }), reveal: 0.1 });
  }
  cb.band(sides[0], 0, w, 0, H, wall, ops, wall);
  for (const k of [1, 2, 3]) {
    const side = sides[k];
    const bb = bays(side.length, 4);
    const o2: Opening[] = [];
    for (let i = 0; i < bb.n; i += 2) o2.push({ x0: (i + 0.5) * bb.w - 0.6, x1: (i + 0.5) * bb.w + 0.6, y0: H - 1.6, y1: H - 0.7, style: winStyle('frosted', { frame: FRAME.alu }), reveal: 0.08 });
    cb.band(side, 0, side.length, 0, H, wall, o2, wall);
  }
  cb.sign(sides[0], Math.max(0.5, w / 2 - 3), Math.min(w - 0.5, w / 2 + 3), H - 0.05, H + 0.6, 'מוסך', 0.12, '#1d3557');
  cb.parapet(wall, w, d, H, 0.7, 0.2);
  cb.roofDeck(-w / 2 + 0.2, w / 2 - 0.2, -d / 2 + 0.2, d / 2 - 0.2, H + 0.05);
  cb.roofUnits(-w / 2 + 1, w / 2 - 1, -d / 4, H + 0.05, Math.max(1, Math.floor(w / 6)));
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  cb.farSide(sides[0], 0, w, 0, H, nd, 1, [0.8, 0.85, 0], FAR.dark, c.wall);
  for (const k of [1, 2, 3]) cb.farSide(sides[k], 0, sides[k].length, 0, H, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, H, H + 0.7, c.wall, 0, 'bottom');
  return cb.toObject(id, 120, dz);
}

const CAR_PAINT = ['#e8e8e6', '#1d1f22', '#8c9196', '#5d6670', '#a8323a', '#2f4f7a', '#c9c3b6', '#ffffff', '#3d5a45'];

/** A car "block" (seen through the openings of a car park): body + cabin + dark windows. */
function carBlock(cb: CB, x: number, y: number, z: number, along: boolean): void {
  const m = cb.m;
  const body = cb.mat(CM.metal(cb.pick(CAR_PAINT), 0.35, 0.5), false);
  const glass = cb.mat(CM.matte('#1a2026', 0.2), false);
  const [hw, hd] = along ? [2.15, 0.88] : [0.88, 2.15];
  m.box(body, x - hw, y + 0.18, z - hd, x + hw, y + 0.78, z + hd, 'bottom');
  const [cw, cd] = along ? [1.2, 0.8] : [0.8, 1.2];
  m.box(glass, x - cw, y + 0.78, z - cd, x + cw, y + 1.32, z + cd, 'bottom');
}

/** A multi-storey car park (`city-parking-garage`): open decks behind concrete parapets, cars inside and on top. */
export function buildParkingGarage(id: string, s: ItemSize, c: Colors): THREE.Group {
  const { w, d } = s;
  const cb = new CB(`${id}|${w}|${d}|${s.h}|${c.wall}`);
  const m = cb.m;
  const L = 3;
  const levels = Math.max(2, Math.floor((s.h - 1.2) / L) + 1);
  const topY = (levels - 1) * L;
  const conc = cb.wall('concrete', c.wall);
  const inner = cb.wall('concrete', mixHex(c.wall, '#4a4a48', 0.55), false);
  const deck = cb.wall('concrete', mixHex(c.wall, '#7d7b77', 0.5), false);
  const sides = boxSides(w, d);
  const ring = 5.6;
  const core = boxSides(w - 2 * ring, d - 2 * ring);
  // the inner block (ramps, the middle row) and the decks
  for (const side of core) m.sideRect(inner, side, 0, side.length, 0, topY);
  for (let lv = 0; lv < levels; lv++) {
    const y = lv * L;
    // parapet band all round (a gap for the entrance on the ground floor)
    for (const [k, side] of sides.entries()) {
      const len = side.length;
      if (lv === 0 && k === 0) {
        const g0 = len / 2 - 3.5;
        cb.sideBox(conc, side, 0, g0, 0, 1.1, -0.25, 0);
        cb.sideBox(conc, side, g0 + 7, len, 0, 1.1, -0.25, 0);
      } else {
        cb.sideBox(conc, side, 0, len, Math.max(0, y - 0.3), y + 1.1, -0.25, 0);
      }
      // columns between the openings
      if (lv < levels - 1) {
        const nb = Math.max(1, Math.round(len / 8));
        for (let i = 0; i <= nb; i++) {
          const x = Math.min(len - 0.2, Math.max(0.2, (len * i) / nb));
          if (lv === 0 && k === 0 && Math.abs(x - len / 2) < 3.6) continue;
          cb.sideBox(conc, side, x - 0.2, x + 0.2, y + 1.1, y + L - 0.3, -0.45, 0);
        }
      }
    }
    // the deck (ground floor: the asphalt) and the soffit of the deck above
    const x0 = -w / 2 + 0.25;
    const x1 = w / 2 - 0.25;
    const z0 = -d / 2 + 0.25;
    const z1 = d / 2 - 0.25;
    const ix0 = -w / 2 + ring;
    const ix1 = w / 2 - ring;
    const iz0 = -d / 2 + ring;
    const iz1 = d / 2 - ring;
    const ringQuads = (yy: number, n: [number, number, number]) => {
      const q = (ax: number, az: number, bx: number, bz: number) => m.quad(deck, [ax, yy, az], [bx, yy, az], [bx, yy, bz], [ax, yy, bz], n, [[ax, az], [bx, az], [bx, bz], [ax, bz]]);
      q(x0, iz1, x1, z1);
      q(x0, z0, x1, iz0);
      q(x0, iz0, ix0, iz1);
      q(ix1, iz0, x1, iz1);
    };
    ringQuads(y + 0.02, [0, 1, 0]);
    if (lv > 0) ringQuads(y - 0.3, [0, -1, 0]);
    // parked cars along the ring (nose to the inner block)
    {
      const lineY = y + 0.02;
      const along = (len: number, at: (t: number) => [number, number], inward: boolean) => {
        const nbay = Math.floor((len - 2) / 2.6);
        for (let i = 0; i < nbay; i++) {
          if (cb.chance(0.45)) continue;
          const [px, pz] = at(1 + (i + 0.5) * 2.6);
          carBlock(cb, px, lineY, pz, inward);
        }
      };
      if (lv > 0) {
        along(w - 2 * ring, (t) => [ix0 + t - 1, iz1 + ring / 2 - 0.2], false);
        along(w - 2 * ring, (t) => [ix0 + t - 1, iz0 - ring / 2 + 0.2], false);
      }
      along(d - 2 * ring, (t) => [ix0 - ring / 2 + 0.2, iz0 + t - 1], true);
      along(d - 2 * ring, (t) => [ix1 + ring / 2 - 0.2, iz0 + t - 1], true);
    }
  }
  // the top deck: the inner block's roof is a deck too, lamps
  m.box(deck, -w / 2 + ring, topY - 0.02, -d / 2 + ring, w / 2 - ring, topY + 0.02, d / 2 - ring, 'bottom');
  const pole = cb.mat(CM.metal('#7c8085'), true);
  const lamp = cb.mat(CM.glow('#fff2d8', 0.2, 3), false);
  for (const [x, z] of [[-w / 2 + ring, -d / 2 + ring], [w / 2 - ring, d / 2 - ring], [-w / 2 + ring, d / 2 - ring], [w / 2 - ring, -d / 2 + ring]] as const) {
    m.box(pole, x - 0.08, topY, z - 0.08, x + 0.08, topY + Math.min(5, s.h - topY - 0.2), z + 0.08, 'bottom');
    m.box(lamp, x - 0.3, topY + Math.min(5, s.h - topY - 0.2) - 0.15, z - 0.3, x + 0.3, topY + Math.min(5, s.h - topY - 0.2), z + 0.3);
  }
  // the stair / lift tower with the sign
  const tx = w / 2 - 2.4;
  const tz = d / 2 - 2.4;
  const tH = Math.min(s.h, topY + 3.2);
  const tower = cb.wall('smooth', '#e9e6df');
  m.box(tower, tx - 1.8, topY, tz - 1.8, tx + 1.8, tH, tz + 1.8, 'bottom');
  const tSide: Side = { origin: [tx - 1.8, 0, tz + 1.8], along: [1, 0, 0], n: [0, 0, 1], length: 3.6, u0: 0 };
  cb.sign(tSide, 0.2, 3.4, tH - 0.95, tH - 0.25, 'חניון', 0.06, '#1f4fa3');
  // entrance: a barrier arm
  m.box(cb.mat(CM.matte('#d02b20', 0.5), false), -3, 0.95, d / 2 - 0.4, 0.4, 1.05, d / 2 - 0.3);
  m.box(cb.mat(CM.matte('#e8e6e0', 0.5), false), 0.4, 0, d / 2 - 0.55, 0.8, 1.15, d / 2 - 0.15, 'bottom');
  m.boxes.push({ x: 0, z: 0, w, d, h: s.h });
  // far
  for (const side of sides) cb.farSide(side, 0, side.length, 0, topY, Math.max(1, Math.round(side.length / 8)), levels - 1, [0.95, 0.55, 0.37], FAR.offices, c.wall);
  for (const side of sides) cb.farSide(side, 0, side.length, topY - 0.3, topY + 1.1, 1, 1, [0, 0, 0], FAR.homes, c.wall);
  cb.farBox(-w / 2, w / 2, -d / 2, d / 2, topY, topY + 0.02, mixHex(c.wall, '#7d7b77', 0.5), 0, 'bottom');
  cb.farBox(tx - 1.8, tx + 1.8, tz - 1.8, tz + 1.8, topY, tH, '#e9e6df');
  return cb.toObject(id, 200);
}
