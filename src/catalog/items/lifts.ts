import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LIFT_PREVIEW_H, LIFT_SIZES, liftLayout, type LiftLayout, type LiftType } from '../../model/lift';
import { SLAB } from '../../model/types';
import type { BuildContext, FurnitureDef, LiftRuntime } from '../types';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, bake, mesh, sym, tint } from '../kit';
import { slot } from './_parts';

/**
 * Lifts (elevators): a classic home lift with a closed cabin and sliding doors, a panoramic glass
 * lift and a small open platform lift. Like stairs they are ordinary catalog items placed on one
 * level; the 3D view builds them through every floor they serve (`ctx.stops`), the engine cuts the
 * slabs (model/liftPlan.ts) and drives them in walk mode through `userData.lift` (render3d/Lifts.ts).
 *
 * The object (local frame, door on +Z):
 *  - per served floor k (at height stops[k]): the shaft of that storey split at the editor's low-wall
 *    height (`seg-lo-k`, `seg-hi-k`), the slab band above it (`band-k`) and the landing: doors,
 *    indicator and call button (`land-k`);
 *  - the cabin (`cabin`), moved up and down by `LiftRuntime.setCabin`.
 * Everything is emissive: no light sources (CLAUDE.md light rules).
 */

/** height the editor cuts walls at when "low walls" is on (buildArchitecture's LOW_HEIGHT) */
const LOW = 1.05;
/** front faces stay this far inside the footprint, so frames and buttons can stand proud of them */
const PROUD = 0.012;

// ---- seven-segment digits (indicators, button labels) ----------------------------------------

const SEGMENTS: Record<number, string> = {
  0: 'abcdef',
  1: 'bc',
  2: 'abged',
  3: 'abgcd',
  4: 'fgbc',
  5: 'afgcd',
  6: 'afgedc',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
};

const geoCache = new Map<string, THREE.BufferGeometry>();

/** A digit made of segment bars in the XY plane facing +Z, centred on the origin, `h` tall. */
function digitGeo(n: number, h: number): THREE.BufferGeometry {
  const key = `d|${n}|${h}`;
  let g = geoCache.get(key);
  if (g) return g;
  const w = h * 0.56;
  const t = h * 0.14;
  const bars: THREE.BufferGeometry[] = [];
  const bar = (sx: number, sy: number, x: number, y: number) => {
    const b = new THREE.BoxGeometry(sx, sy, 0.002);
    b.translate(x, y, 0);
    bars.push(b);
  };
  for (const s of SEGMENTS[((n % 10) + 10) % 10]) {
    if (s === 'a') bar(w - t, t, 0, h / 2 - t / 2);
    if (s === 'g') bar(w - t, t, 0, 0);
    if (s === 'd') bar(w - t, t, 0, -h / 2 + t / 2);
    if (s === 'f') bar(t, h / 2 - t * 0.5, -w / 2 + t / 2, h / 4);
    if (s === 'b') bar(t, h / 2 - t * 0.5, w / 2 - t / 2, h / 4);
    if (s === 'e') bar(t, h / 2 - t * 0.5, -w / 2 + t / 2, -h / 4);
    if (s === 'c') bar(t, h / 2 - t * 0.5, w / 2 - t / 2, -h / 4);
  }
  g = mergeGeometries(bars, false) ?? new THREE.BoxGeometry(t, t, 0.002);
  geoCache.set(key, g);
  return g;
}

/** Up (dir 1) or down (-1) arrow in the XY plane facing +Z. */
function arrowGeo(dir: 1 | -1, s: number): THREE.BufferGeometry {
  const key = `a|${dir}|${s}`;
  let g = geoCache.get(key);
  if (g) return g;
  const shape = new THREE.Shape();
  shape.moveTo(-s / 2, (-dir * s) / 2);
  shape.lineTo(s / 2, (-dir * s) / 2);
  shape.lineTo(0, (dir * s) / 2);
  shape.closePath();
  g = new THREE.ShapeGeometry(shape);
  if (dir < 0) {
    // keep the winding facing +Z
    const idx = g.getIndex();
    if (idx) for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, a);
    }
  }
  geoCache.set(key, g);
  return g;
}

interface Display {
  digit: THREE.Mesh;
  up: THREE.Mesh;
  down: THREE.Mesh;
  h: number;
}

/** An indicator (dark glass with a lit digit and arrows), built facing +Z around (0, 0, 0). */
function display(parent: THREE.Object3D, w: number, h: number, led: THREE.Material, screen: THREE.Material, frame: THREE.Material): Display {
  const g = new THREE.Group();
  const back = mesh(new THREE.BoxGeometry(w + 0.02, h + 0.02, 0.01), frame);
  back.position.z = -0.006;
  g.add(back);
  const glass = mesh(new THREE.BoxGeometry(w, h, 0.004), screen);
  glass.position.z = 0.001;
  g.add(glass);
  const dh = h * 0.72;
  const digit = new THREE.Mesh(digitGeo(0, dh), led);
  digit.position.set(-w * 0.16, 0, 0.0045);
  const up = new THREE.Mesh(arrowGeo(1, dh * 0.55), led);
  up.position.set(w * 0.26, dh * 0.2, 0.0045);
  const down = new THREE.Mesh(arrowGeo(-1, dh * 0.55), led);
  down.position.set(w * 0.26, -dh * 0.2, 0.0045);
  up.visible = down.visible = false;
  g.add(digit, up, down);
  parent.add(g);
  return { digit, up, down, h: dh };
}

// ---- materials -------------------------------------------------------------------------------

interface Mats {
  shaft: THREE.Material;
  steel: THREE.Material;
  frame: THREE.Material;
  leaf: THREE.Material;
  cabinWall: THREE.Material;
  cabinFloor: THREE.Material;
  ceiling: THREE.Material;
  glowPanel: THREE.Material;
  screen: THREE.Material;
  led: THREE.Material;
  ink: THREE.Material;
  glass: THREE.Material;
  mirror: THREE.Material;
  dark: THREE.Material;
}

function materials(type: LiftType, c: Record<string, string>): Mats {
  const steel = M.brushed('#c8cbcd');
  const frame = type === 'home' ? steel : M.metal(c.frame, 0.32, 0.9);
  return {
    shaft: type === 'home' ? M.paint(c.shaft, 0.6) : frame,
    steel,
    frame,
    leaf: type === 'home' ? M.brushed(c.doors) : M.glass('#dcecf2', 0.2),
    cabinWall: type === 'home' ? M.wood(c.cabin) : M.glass('#dcecf2', 0.16),
    cabinFloor: M.stone(type === 'platform' ? '#5d6166' : c.floor, 0.5),
    ceiling: M.paint('#f2f1ec', 0.5),
    glowPanel: M.glow('#fff3df', 1.25, '#fffaf2'),
    screen: M.screen('#08090b'),
    led: M.glow('#ffb347', 2.2, '#ffb347'),
    ink: M.matte('#2c2f34'),
    glass: M.glass('#d6eaf0', 0.18),
    mirror: M.mirror(),
    dark: M.metal('#2d3034', 0.55, 0.6),
  };
}

// ---- the parts -------------------------------------------------------------------------------

/** Telescopic centre-opening doors: two panels per side, the outer one travels half as far. */
interface Leaves {
  /** [left slow, left fast, right slow, right fast] with their closed x */
  panels: Array<{ o: THREE.Object3D; x: number; travel: number }>;
  open: number;
}

function leaves(parent: THREE.Object3D, L: LiftLayout, z: number, h: number, m: Mats, glassy: boolean): Leaves {
  const dw = L.door.x1 - L.door.x0;
  const q = dw / 4;
  const panels: Leaves['panels'] = [];
  for (const side of [-1, 1]) {
    for (const fast of [false, true]) {
      const g = new THREE.Group();
      const pw = q + 0.016;
      const pz = z - (fast ? 0.026 : 0);
      if (glassy) {
        const k = new Kit();
        // frameless glass with slim rails top and bottom and a thin edge profile
        k.box(pw - 0.01, h - 0.07, 0.01, m.leaf, 0, 0.04, 0);
        k.box(0.012, h, 0.02, m.frame, side * (pw / 2 - 0.006) * (fast ? -1 : 1), 0, 0);
        k.box(pw, 0.04, 0.02, m.frame, 0, 0, 0);
        k.box(pw, 0.03, 0.02, m.frame, 0, h - 0.03, 0);
        g.add(bake(k.g, 'leaf'));
      } else {
        const k = new Kit();
        k.box(pw, h, 0.022, m.leaf, 0, 0, 0);
        g.add(bake(k.g, 'leaf'));
      }
      // closed: the slow panel at the jamb, the fast one next to the middle
      const x = side * (fast ? q / 2 : q * 1.5);
      g.position.set(x, 0, pz);
      parent.add(g);
      panels.push({ o: g, x, travel: side * (fast ? 2 * q : q) });
    }
  }
  return { panels, open: 0 };
}

function setLeaves(l: Leaves, open: number): void {
  const o = Math.max(0, Math.min(1, open));
  if (Math.abs(o - l.open) < 1e-4) return;
  l.open = o;
  // eased: doors start and stop softly
  const e = o * o * (3 - 2 * o);
  for (const p of l.panels) p.o.position.x = p.x + p.travel * e;
}

/** A hinged gate (platform lift landings), hinge at the door's -x side, opening outwards. */
interface Gate {
  pivot: THREE.Object3D;
  open: number;
}

function gate(parent: THREE.Object3D, L: LiftLayout, m: Mats): Gate {
  const dw = L.door.x1 - L.door.x0;
  const pivot = new THREE.Group();
  pivot.position.set(L.door.x0 + 0.02, 0, L.d / 2 - 0.04);
  const k = new Kit();
  const h = 1.1;
  k.box(dw - 0.04, h - 0.12, 0.01, m.glass, dw / 2 - 0.02, 0.06, 0);
  k.box(0.03, h, 0.03, m.frame, 0.015, 0, 0);
  k.box(0.03, h, 0.03, m.frame, dw - 0.055, 0, 0);
  k.box(dw - 0.04, 0.03, 0.03, m.frame, dw / 2 - 0.02, h - 0.03, 0);
  k.box(dw - 0.04, 0.03, 0.03, m.frame, dw / 2 - 0.02, 0.03, 0);
  k.rod([dw - 0.1, 0.95, 0.03], [dw - 0.1, 1.05, 0.03], 0.008, m.steel);
  pivot.add(bake(k.g, 'gate'));
  parent.add(pivot);
  return { pivot, open: 0 };
}

function setGate(g: Gate, open: number): void {
  const o = Math.max(0, Math.min(1, open));
  if (Math.abs(o - g.open) < 1e-4) return;
  g.open = o;
  g.pivot.rotation.y = -1.35 * o * o * (3 - 2 * o);
}

interface Button {
  cap: THREE.Mesh;
}

/** A round push button facing +Z at (x, y) of `k`'s frame, with a lit cap shown when requested. */
function button(k: Kit, holder: THREE.Object3D, x: number, y: number, z: number, r: number, m: Mats): Button {
  k.cyl(r * 1.25, 0.006, m.steel, x, y, z, r * 1.25, 16).rotation.x = Math.PI / 2;
  k.cyl(r, 0.008, m.steel, x, y, z + 0.004, r, 16).rotation.x = Math.PI / 2;
  const cap = new THREE.Mesh(new THREE.CircleGeometry(r * 0.72, 16), m.led);
  cap.position.set(x, y, z + 0.0095);
  cap.visible = false;
  holder.add(cap);
  return { cap };
}

// ---- shaft -----------------------------------------------------------------------------------

/** One storey of shaft between heights y0 and y1 (local to the segment), split nowhere. */
function shaftWalls(k: Kit, L: LiftLayout, m: Mats, y0: number, y1: number, withDoor: boolean, doorH: number): void {
  const { w, d, wall } = L;
  const h = y1 - y0;
  if (h <= 0.001) return;
  const zf0 = d / 2 - wall;
  const zf1 = d / 2 - PROUD;
  const fd = zf1 - zf0;
  const fz = (zf0 + zf1) / 2;
  if (L.type === 'home') {
    k.box(w, h, wall, m.shaft, 0, y0, -d / 2 + wall / 2);
    // (the side walls run from the back wall to the front face)
    for (const sx of [-1, 1]) k.box(wall, h, d - wall - PROUD, m.shaft, sx * (w / 2 - wall / 2), y0, (wall - PROUD) / 2);
    // front: jambs beside the door, the header above it
    const jl = L.door.x0 - (-w / 2 + wall);
    if (withDoor) {
      if (jl > 0.001) {
        k.box(jl, h, fd, m.shaft, -w / 2 + wall + jl / 2, y0, fz);
        k.box(jl, h, fd, m.shaft, w / 2 - wall - jl / 2, y0, fz);
      }
      const hy0 = Math.max(y0, doorH);
      if (y1 > hy0 + 0.001) k.box(L.door.x1 - L.door.x0, y1 - hy0, fd, m.shaft, 0, hy0, fz);
    } else k.box(w - 2 * wall, h, fd, m.shaft, 0, y0, fz);
    return;
  }
  // glass and platform: a frame of posts with glass panes between them
  const post = L.type === 'glass' ? 0.06 : 0.05;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.box(post, h, post, m.frame, sx * (w / 2 - post / 2), y0, sz * (d / 2 - post / 2) - (sz > 0 ? PROUD : 0));
  }
  const pane = 0.012;
  const top = L.type === 'platform' ? Math.min(y1, 1.1) : y1;
  const ph = top - y0;
  if (ph <= 0.001) return;
  // back and sides
  k.box(w - 2 * post, ph, pane, m.glass, 0, y0, -d / 2 + post / 2);
  for (const sx of [-1, 1]) k.box(pane, ph, d - 2 * post - PROUD, m.glass, sx * (w / 2 - post / 2), y0, -PROUD / 2);
  // front panes beside the door (and above it)
  const zf = d / 2 - post / 2 - PROUD;
  const side = L.door.x0 - (-w / 2 + post) - 0.03;
  if (withDoor) {
    if (side > 0.01) {
      k.box(side, ph, pane, m.glass, -w / 2 + post + side / 2, y0, zf);
      k.box(side, ph, pane, m.glass, w / 2 - post - side / 2, y0, zf);
    }
    const hy0 = Math.max(y0, doorH + 0.05);
    if (L.type === 'glass' && top > hy0 + 0.001) k.box(L.door.x1 - L.door.x0 + 0.06, top - hy0, pane, m.glass, 0, hy0, zf);
  } else k.box(w - 2 * post, ph, pane, m.glass, 0, y0, zf);
  // platform enclosures: a hand rail on top of the guard panes
  if (L.type === 'platform' && y1 >= 1.1 && y0 < 1.1) {
    k.box(w - 2 * post, 0.04, 0.04, m.frame, 0, 1.08, -d / 2 + post / 2);
    for (const sx of [-1, 1]) k.box(0.04, 0.04, d - 2 * post - PROUD, m.frame, sx * (w / 2 - post / 2), 1.08, -PROUD / 2);
    if (side > 0.01) for (const sx of [-1, 1]) k.box(side, 0.04, 0.04, m.frame, sx * (w / 2 - post - side / 2), 1.08, zf);
  }
}

/** Beams around the shaft at floor level (glass / platform), hiding the slab edge. */
function floorRing(k: Kit, L: LiftLayout, m: Mats, y: number, h: number): void {
  if (L.type === 'home') return;
  const post = L.type === 'glass' ? 0.06 : 0.05;
  k.box(L.w, h, post, m.frame, 0, y, -L.d / 2 + post / 2);
  for (const sx of [-1, 1]) k.box(post, h, L.d - PROUD, m.frame, sx * (L.w / 2 - post / 2), y, -PROUD / 2);
  const zf = L.d / 2 - post / 2 - PROUD;
  const side = L.door.x0 - -L.w / 2;
  for (const sx of [-1, 1]) k.box(side, h, post, m.frame, sx * (L.w / 2 - side / 2), y, zf);
}

/** Landing door frame, threshold, indicator housing and the call button plate (front face). */
function landingTrim(k: Kit, hi: Kit, holder: THREE.Object3D, L: LiftLayout, m: Mats, doorH: number): { call: Button; disp: Display } {
  const zf = L.d / 2 - PROUD;
  // (uprights are split where the editor cuts the walls low, like the shaft)
  const upright = (w: number, h: number, d: number, mat: THREE.Material, x: number, z: number) => {
    k.box(w, Math.min(LOW, h), d, mat, x, 0, z);
    if (h > LOW) hi.box(w, h - LOW, d, mat, x, LOW, z);
  };
  const { x0, x1 } = L.door;
  const fw = 0.05;
  const trim = L.type === 'home' ? m.steel : m.frame;
  if (L.type !== 'platform') {
    // (in front of the wall, or around the glass from the pane to the front)
    const td = L.type === 'home' ? PROUD : 0.05;
    const tz = L.d / 2 - td / 2;
    upright(fw, doorH + fw, td, trim, x0 - fw / 2, tz);
    upright(fw, doorH + fw, td, trim, x1 + fw / 2, tz);
    hi.box(x1 - x0 + 2 * fw, fw, td, trim, 0, doorH, tz);
    // reveals inside the opening
    const depth = L.type === 'home' ? L.wall : 0.05;
    upright(0.01, doorH, depth, trim, x0 + 0.005, L.d / 2 - depth / 2 - PROUD);
    upright(0.01, doorH, depth, trim, x1 - 0.005, L.d / 2 - depth / 2 - PROUD);
  }
  // threshold
  k.box(x1 - x0, 0.008, L.wall + 0.03, m.steel, 0, 0, L.d / 2 - (L.wall + 0.03) / 2 - PROUD / 2);
  // indicator above the door
  const dispY = L.type === 'platform' ? 1.32 : doorH + fw + 0.1;
  const dispG = new THREE.Group();
  dispG.position.set(0, dispY, zf + 0.008);
  const disp = display(dispG, 0.15, 0.075, m.led, m.screen, trim);
  holder.add(dispG);
  if (L.type === 'platform') {
    // (no wall to hang it on: a slim bar between the corner posts)
    k.box(L.w - 0.1, 0.03, 0.03, m.frame, 0, dispY - 0.07, zf - 0.008);
  }
  // call button: on the jamb (closed lifts) or on the right post (platform)
  const bx = L.type === 'platform' ? L.w / 2 - 0.025 : Math.min(x1 + fw + 0.075, L.w / 2 - 0.045);
  const by = 1.0;
  k.box(0.06, 0.13, 0.006, m.steel, bx, by - 0.065, zf + 0.002);
  const call = button(k, holder, bx, by, zf + 0.005, 0.016, m);
  return { call, disp };
}

// ---- cabin -----------------------------------------------------------------------------------

interface Cabin {
  group: THREE.Group;
  lo: THREE.Object3D;
  hi: THREE.Object3D;
  doors: Leaves | null;
  disp: Display | null;
  buttons: Button[];
}

function buildCabin(L: LiftLayout, m: Mats, floors: number[], real: boolean): Cabin {
  const group = new THREE.Group();
  group.name = 'cabin';
  const lo = new Kit();
  const hi = new Kit();
  const dyn = new THREE.Group();
  const { x0, x1, z0, z1, h } = L.cabin;
  const cw = x1 - x0;
  const cd = z1 - z0;
  const cz = (z0 + z1) / 2;
  const t = L.type === 'platform' ? 0.02 : 0.045;
  const part = (y0: number, y1: number, fn: (k: Kit, a: number, b: number) => void) => {
    // split a vertical piece at the editor's low-wall height
    if (y0 < LOW) fn(lo, y0, Math.min(y1, LOW));
    if (y1 > LOW) fn(hi, Math.max(y0, LOW), y1);
  };
  // floor (and the frame under it, hidden in the pit / slab when standing at the lowest floor)
  lo.box(cw, 0.012, cd, m.cabinFloor, 0, 0, cz);
  if (real) lo.box(cw, 0.12, cd, m.dark, 0, -0.12, cz);
  const { door } = L;
  if (L.type === 'platform') {
    // a base plate with a tread, side guards and a control column at the back
    lo.box(cw, 0.005, cd - 0.04, m.dark, 0, 0.012, cz - 0.02);
    const gh = h;
    for (const sx of [-1, 1]) {
      lo.box(0.012, gh - 0.06, cd - 0.08, m.glass, sx * (cw / 2 - 0.01), 0.04, cz - 0.02);
      lo.box(0.035, 0.035, cd, m.frame, sx * (cw / 2 - 0.018), gh - 0.035, cz);
      lo.box(0.035, gh, 0.035, m.frame, sx * (cw / 2 - 0.018), 0, z1 - 0.018);
      lo.box(0.035, gh, 0.035, m.frame, sx * (cw / 2 - 0.018), 0, z0 + 0.018);
    }
    lo.box(cw - 0.06, gh - 0.06, 0.012, m.glass, 0, 0.04, z0 + 0.01);
    lo.box(cw, 0.035, 0.035, m.frame, 0, gh - 0.035, z0 + 0.018);
    // yellow safety edge at the open front
    lo.box(cw, 0.014, 0.04, M.paint('#e8b923'), 0, 0.012, z1 - 0.02);
  } else {
    // walls: back + sides; the front has jambs and a header around the door
    const wallH = h - 0.1;
    part(0.012, wallH, (k, a, b) => {
      k.box(cw, b - a, t, m.cabinWall, 0, a, z0 + t / 2);
      for (const sx of [-1, 1]) k.box(t, b - a, cd - t, m.cabinWall, sx * (cw / 2 - t / 2), a, cz + t / 2);
      const jw = door.x0 - x0;
      if (jw > 0.005) for (const sx of [-1, 1]) k.box(jw, b - a, 0.03, m.steel, sx * (cw / 2 - jw / 2), a, z1 - 0.015);
    });
    hi.box(door.x1 - door.x0, wallH - door.h, 0.03, m.steel, 0, door.h, z1 - 0.015);
    if (L.type === 'glass') {
      // posts at the corners, rails top and bottom
      for (const sx of [-1, 1]) {
        for (const zz of [z0 + 0.025, z1 - 0.025]) part(0, wallH, (k, a, b) => k.box(0.05, b - a, 0.05, m.frame, sx * (cw / 2 - 0.025), a, zz));
        lo.box(0.05, 0.1, cd, m.frame, sx * (cw / 2 - 0.025), 0.012, cz);
      }
      lo.box(cw, 0.1, 0.05, m.frame, 0, 0.012, z0 + 0.025);
    } else {
      // kick plates and a mirror on the back wall
      lo.box(cw - 2 * t, 0.1, 0.004, m.steel, 0, 0.012, z0 + t + 0.002);
      for (const sx of [-1, 1]) lo.box(0.004, 0.1, cd - t - 0.04, m.steel, sx * (cw / 2 - t - 0.002), 0.012, cz + t / 2 - 0.02);
      hi.box(Math.min(0.9, cw - 2 * t - 0.2), 0.95, 0.006, m.mirror, 0, 1.05, z0 + t + 0.003);
    }
    // handrails: back and left wall
    const ry = 0.92;
    lo.rod([x0 + t + 0.12, ry, z0 + t + 0.05], [x1 - t - 0.12, ry, z0 + t + 0.05], 0.016, m.steel);
    for (const xx of [x0 + t + 0.12, x1 - t - 0.12]) lo.rod([xx, ry, z0 + t], [xx, ry, z0 + t + 0.05], 0.01, m.steel);
    lo.rod([x0 + t + 0.05, ry, z0 + t + 0.15], [x0 + t + 0.05, ry, z1 - 0.2], 0.016, m.steel);
    // ceiling with a lit panel, roof
    hi.box(cw, 0.03, cd, m.ceiling, 0, wallH, cz);
    hi.box(Math.max(0.3, cw - 0.4), 0.012, Math.max(0.3, cd - 0.4), m.glowPanel, 0, wallH - 0.012, cz);
    hi.box(cw, 0.07, cd, m.dark, 0, wallH + 0.03, cz);
  }
  // control panel: on the right wall near the door (closed cabins), on the back-right post (platform)
  const n = floors.length;
  const cols = n > 6 ? 2 : 1;
  const rows = Math.ceil(n / cols);
  const panel = new THREE.Group();
  const pk = new Kit();
  const pw = cols === 2 ? 0.2 : 0.13;
  const ph = Math.max(0.36, rows * 0.075 + 0.2);
  const py = 0.85;
  pk.box(pw, ph, 0.01, m.steel, 0, py, -0.005);
  const buttons: Button[] = [];
  for (let i = 0; i < n; i++) {
    const col = cols === 2 ? i % 2 : 0;
    const row = cols === 2 ? Math.floor(i / 2) : i;
    const bx = cols === 2 ? (col === 0 ? -0.045 : 0.06) : 0.025;
    const by = py + 0.07 + row * 0.075;
    buttons[i] = button(pk, panel, bx, by, 0, 0.017, m);
    const label = new THREE.Mesh(digitGeo(floors[i], 0.028), m.ink);
    label.position.set(bx - 0.045, by, 0.0015);
    pk.add(label, bx - 0.045, by, 0.0015);
  }
  let disp: Display | null = null;
  if (L.type !== 'platform') disp = display(panel, 0.1, 0.055, m.led, m.screen, m.steel);
  if (disp) disp.digit.parent!.position.set(0, py + ph - 0.05, 0.004);
  panel.add(bake(pk.g, 'panel'));
  if (L.type === 'platform') {
    // column at the back right, facing the front
    const cx = x1 - 0.12;
    lo.box(0.16, py + ph + 0.02, 0.06, m.frame, cx, 0.012, z0 + 0.05);
    panel.position.set(cx, 0, z0 + 0.081);
  } else {
    // on the right wall, facing into the cabin (-X), near the door
    panel.position.set(x1 - t - 0.001, 0, z1 - 0.22);
    panel.rotation.y = -Math.PI / 2;
  }
  dyn.add(panel);
  // cabin doors (closed cabins only)
  let doors: Leaves | null = null;
  if (L.type !== 'platform') {
    const dg = new THREE.Group();
    doors = leaves(dg, L, z1 - 0.045, door.h, m, L.type === 'glass');
    dyn.add(dg);
  }
  const loG = bake(lo.g, 'cabin-lo');
  const hiG = bake(hi.g, 'cabin-hi');
  group.add(loG, hiG, dyn);
  return { group, lo: loG, hi: hiG, doors, disp, buttons };
}

// ---- the whole lift --------------------------------------------------------------------------

interface Landing {
  group: THREE.Group;
  doors: Leaves | null;
  gate: Gate | null;
  disp: Display;
  call: Button;
}

function buildLift(type: LiftType, ctx: BuildContext): THREE.Object3D {
  const c = ctx.colors;
  const size = ctx.size ?? { w: LIFT_SIZES[type].w, d: LIFT_SIZES[type].d, h: LIFT_PREVIEW_H };
  const L = liftLayout(type, size.w, size.d);
  const m = materials(type, c);
  const stops = ctx.stops?.length ? ctx.stops : [0];
  const floors = ctx.floors?.length === stops.length ? ctx.floors : stops.map((_, i) => i);
  const last = stops.length - 1;
  const real = stops.length > 1;
  const storey = (k: number) => (k < last ? stops[k + 1] - stops[k] - SLAB : (ctx.topHeight ?? (real ? 2.7 : LIFT_PREVIEW_H)));
  const root = new THREE.Group();
  const segLo: THREE.Object3D[] = [];
  const segHi: THREE.Object3D[] = [];
  const bands: Array<THREE.Object3D | null> = [];
  const landings: Landing[] = [];
  const doorH = L.door.h;
  for (let k = 0; k <= last; k++) {
    const H = storey(k);
    const lo = new Kit();
    const hi = new Kit();
    shaftWalls(lo, L, m, 0, Math.min(LOW, H), true, doorH);
    shaftWalls(hi, L, m, Math.min(LOW, H), H, true, doorH);
    // a beam where the shaft meets the floor (open kinds) and the top of the shaft at the top floor
    if (k > 0) floorRing(lo, L, m, 0, 0.05);
    if (k === last && type !== 'platform') {
      if (type === 'glass') floorRing(hi, L, m, H - 0.08, 0.08);
      // the machine room lid
      hi.box(L.w - 0.02, 0.04, L.d - 0.02 - PROUD, type === 'home' ? m.shaft : m.dark, 0, H - 0.04, -PROUD / 2);
    }
    if (type === 'platform') {
      // the guide mast at the back: the platform runs along it
      lo.box(0.1, Math.min(LOW, H), 0.06, m.dark, 0, 0, -L.d / 2 + 0.08);
      hi.box(0.1, H - Math.min(LOW, H), 0.06, m.dark, 0, Math.min(LOW, H), -L.d / 2 + 0.08);
    }
    const land = new THREE.Group();
    land.name = `land-${k}`;
    const trim = landingTrim(lo, hi, land, L, m, doorH);
    let doors: Leaves | null = null;
    let gt: Gate | null = null;
    if (type === 'platform') gt = gate(land, L, m);
    else doors = leaves(land, L, L.d / 2 - L.wall - 0.016, doorH, m, type === 'glass');
    const gLo = bake(lo.g, `seg-lo-${k}`);
    const gHi = bake(hi.g, `seg-hi-${k}`);
    gLo.position.y = gHi.position.y = land.position.y = stops[k];
    root.add(gLo, gHi, land);
    segLo.push(gLo);
    segHi.push(gHi);
    landings.push({ group: land, doors, gate: gt, disp: trim.disp, call: trim.call });
    // the shaft through the slab above (to the next floor)
    if (k < last) {
      const b = new Kit();
      const y0 = stops[k] + H;
      shaftWalls(b, L, m, 0, stops[k + 1] - y0, false, 0);
      if (type === 'platform') b.box(0.1, stops[k + 1] - y0, 0.06, m.dark, 0, 0, -L.d / 2 + 0.08);
      const g = bake(b.g, `band-${k}`);
      g.position.y = y0;
      root.add(g);
      bands.push(g);
    } else bands.push(null);
  }
  const cabin = buildCabin(L, m, floors, real);
  root.add(cabin.group);

  let lit = { buttons: [] as readonly number[], calls: [] as readonly number[] };
  let shown = -1;
  let shownDir = 0;
  const showDigit = (dsp: Display, floor: number, dir: number) => {
    dsp.digit.geometry = digitGeo(floor, dsp.h);
    dsp.up.visible = dir > 0;
    dsp.down.visible = dir < 0;
  };
  const rt: LiftRuntime = {
    stops,
    floors,
    setCabin(y) {
      cabin.group.position.y = y;
    },
    setDoors(open, cab) {
      landings.forEach((l, k) => {
        if (l.doors) setLeaves(l.doors, open[k] ?? 0);
        if (l.gate) setGate(l.gate, open[k] ?? 0);
      });
      if (cabin.doors) setLeaves(cabin.doors, cab);
    },
    setDisplay(stop, dir) {
      if (stop === shown && dir === shownDir) return;
      shown = stop;
      shownDir = dir;
      const f = floors[Math.max(0, Math.min(last, stop))];
      for (const l of landings) showDigit(l.disp, f, dir);
      if (cabin.disp) showDigit(cabin.disp, f, dir);
    },
    setLit(buttons, calls) {
      if (buttons === lit.buttons && calls === lit.calls) return;
      lit = { buttons, calls };
      cabin.buttons.forEach((b, k) => (b.cap.visible = buttons.includes(k)));
      landings.forEach((l, k) => (l.call.cap.visible = calls.includes(k)));
    },
    view(top, low) {
      for (let k = 0; k <= last; k++) {
        const vis = k <= top;
        segLo[k].visible = vis;
        segHi[k].visible = vis && !(low && k === top);
        landings[k].group.visible = vis && !(low && k === top);
        const b = bands[k];
        if (b) b.visible = k < top;
      }
      // the cabin rests at the lowest floor outside walk mode
      const at = stops.findIndex((s) => Math.abs(s - cabin.group.position.y) < 0.05);
      cabin.group.visible = at < 0 || at <= top;
      cabin.hi.visible = !(low && at === top);
      if (cabin.doors) cabin.doors.panels.forEach((p) => (p.o.visible = !(low && at === top)));
    },
  };
  rt.setDisplay(0, 0);
  root.userData.lift = rt;
  return root;
}

// ---- plan symbol -----------------------------------------------------------------------------

function drawLift(type: LiftType, ctx: CanvasRenderingContext2D, c: Record<string, string>, w: number, d: number): void {
  const L = liftLayout(type, w, d);
  sym(ctx, () => {
    const hw = w / 2;
    const hd = d / 2;
    const wallFill = type === 'home' ? '#8f9297' : type === 'glass' ? '#9fcbdb' : '#b8bcc2';
    // the shaft: walls as poché, the door gap in the front
    D.box(ctx, -hw, -hd, hw, hd, 0, type === 'platform' ? '#f6f6f4' : '#fbfbfa', null);
    const t = Math.max(L.wall, 0.05);
    ctx.fillStyle = wallFill;
    ctx.fillRect(-hw, -hd, w, t);
    ctx.fillRect(-hw, -hd, t, d);
    ctx.fillRect(hw - t, -hd, t, d);
    ctx.fillRect(-hw, hd - t, L.door.x0 + hw, t);
    ctx.fillRect(L.door.x1, hd - t, hw - L.door.x1, t);
    ctx.lineWidth = LINE_THIN;
    ctx.strokeStyle = INK;
    ctx.strokeRect(-hw, -hd, w, d);
    if (type === 'platform') ctx.setLineDash([0.06, 0.05]);
    ctx.strokeRect(-hw + t, -hd + t, w - 2 * t, d - 2 * t);
    ctx.setLineDash([]);
    // the cabin with the classic cross
    const { x0, x1, z0, z1 } = L.cabin;
    D.box(ctx, x0, z0, x1, z1, 0, type === 'home' ? tint(c.cabin, 0.55) : type === 'glass' ? '#e9f5f9' : '#eceef0', INK_SOFT, LINE_THIN);
    D.line(ctx, x0, z0, x1, z1, INK_SOFT, LINE_THIN);
    D.line(ctx, x1, z0, x0, z1, INK_SOFT, LINE_THIN);
    // the doors (two leaves meeting in the middle), or the gate
    if (type === 'platform') {
      ctx.setLineDash([0.05, 0.035]);
      D.line(ctx, L.door.x0, hd - t / 2, L.door.x1, hd - t / 2, INK, 0.02);
      ctx.setLineDash([]);
    } else {
      D.line(ctx, L.door.x0, hd - t - 0.03, L.door.x1, hd - t - 0.03, INK, 0.025);
      D.line(ctx, L.door.x0, L.cabin.z1 - 0.01, L.door.x1, L.cabin.z1 - 0.01, INK_SOFT, 0.018);
    }
    // up / down arrows in the middle of the cabin
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const a = Math.min(x1 - x0, z1 - z0) * 0.16;
    ctx.globalAlpha = 0.85;
    D.poly(ctx, [[cx - a, cz - a * 0.35], [cx, cz - a * 1.35], [cx + a, cz - a * 0.35]], true, '#ffffff', INK, LINE_THIN);
    D.poly(ctx, [[cx - a, cz + a * 0.35], [cx, cz + a * 1.35], [cx + a, cz + a * 0.35]], true, '#ffffff', INK, LINE_THIN);
  });
}

// ---- catalog entries -------------------------------------------------------------------------

function liftDefOf(type: LiftType, id: string, name: string, colors: FurnitureDef['colors'], tags: string[]): FurnitureDef {
  const s = LIFT_SIZES[type];
  return {
    id,
    name,
    category: 'structure',
    group: 'מעליות',
    tags: ['מעלית', 'קומות', ...tags],
    size: { w: s.w, d: s.d, h: LIFT_PREVIEW_H },
    lift: { type },
    noBake: true,
    parametric: true,
    resize: { w: s.rw, d: s.rd },
    physics: { body: 'none' },
    colors,
    build: (ctx) => buildLift(type, ctx),
    draw2d: (ctx, c, size) => drawLift(type, ctx, c, size?.w ?? s.w, size?.d ?? s.d),
  };
}

const liftHome = liftDefOf(
  'home',
  'lift-home',
  'מעלית ביתית',
  [slot('cabin', 'חיפוי התא', '#b08457'), slot('shaft', 'קירות הפיר', '#f1efe9'), slot('doors', 'דלתות', '#c9ccce'), slot('floor', 'רצפת התא', '#4a4c50')],
  ['דלתות הזזה', 'נירוסטה', 'עץ'],
);

const liftGlass = liftDefOf(
  'glass',
  'lift-glass',
  'מעלית זכוכית פנורמית',
  [slot('frame', 'מסגרת', '#2f3236'), slot('floor', 'רצפת התא', '#d9d6cf')],
  ['פנורמית', 'זכוכית', 'שקופה'],
);

const liftPlatform = liftDefOf('platform', 'lift-platform', 'מעלון פתוח', [slot('frame', 'מסגרת', '#e9eaec')], ['מעלון', 'במה', 'נגישות', 'פלטפורמה']);

export const LIFTS: FurnitureDef[] = [liftHome, liftGlass, liftPlatform];

