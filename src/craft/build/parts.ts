/** Wheels, engines, propellers, wings and all the other things that are bolted on, as geometry. */
import * as THREE from 'three';
import { Kit, M, bake, mesh, type V3 } from '../../catalog/kit';
import { VM, cylX, latheX, memo, merge, roadWheel, type WheelSpec } from '../../catalog/items/_vehicleParts';
import type { EngineDesign, WheelDesign, WingDesign } from '../design';
import { FOILS, type TyreId } from '../tables';
import { wingAt } from '../shape';
import { sheet } from './hull';

// ---- wheels: a few real shapes, scaled to the size that was chosen ----------------------------------------

const SHAPES: Partial<Record<TyreId, WheelSpec>> = {
  street: { r: 0.32, w: 0.22, rimR: 0.215, style: 'alloy5' },
  slick: { r: 0.33, w: 0.32, rimR: 0.22, style: 'alloy10' },
  offroad: { r: 0.4, w: 0.27, rimR: 0.21, style: 'steel' },
  fat: { r: 0.4, w: 0.42, rimR: 0.17, style: 'steel' },
  aero: { r: 0.25, w: 0.14, rimR: 0.12, style: 'steel' },
};

/** blocks round an off-road tyre (r = 0.4, w = 0.27) */
const lugs = () =>
  memo('craft|lugs', () => {
    const out: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++)
      for (const s of [1, -1]) {
        const g = new THREE.BoxGeometry(0.1, 0.034, 0.062);
        g.rotateY(s * 0.35);
        g.translate(s * 0.072, 0.402, 0);
        g.rotateX(((i + (s > 0 ? 0 : 0.5)) / 22) * Math.PI * 2);
        out.push(g);
      }
    return merge(out);
  });

const spoked = () =>
  memo('craft|spoked', () => {
    // r = 1 (axle along x), width 1 = the tyre's own
    const tire = new THREE.TorusGeometry(0.93, 0.07, 8, 36);
    tire.rotateY(Math.PI / 2);
    const rim = [new THREE.TorusGeometry(0.85, 0.028, 6, 36).rotateY(Math.PI / 2)];
    for (let i = 0; i < 20; i++) {
      const g = new THREE.CylinderGeometry(0.006, 0.006, 0.85, 4);
      g.translate(0, 0.425, 0);
      g.rotateZ(i % 2 ? 0.06 : -0.06);
      g.rotateX((i / 20) * Math.PI * 2);
      rim.push(g as unknown as (typeof rim)[number]);
    }
    rim.push(cylX(0.05, 0.22, 10) as unknown as (typeof rim)[number]);
    return { tire: tire as THREE.BufferGeometry, rim: merge(rim) };
  });

const cart = () =>
  memo('craft|cart', () => {
    const wood: THREE.BufferGeometry[] = [
      latheX([[0.82, -0.5], [0.96, -0.5], [0.96, 0.5], [0.82, 0.5], [0.82, -0.5]], 32),
      cylX(0.16, 1.3, 14),
    ];
    for (let i = 0; i < 10; i++) {
      const g = new THREE.BoxGeometry(0.4, 0.72, 0.09);
      g.translate(0, 0.5, 0);
      g.rotateX((i / 10) * Math.PI * 2);
      wood.push(g);
    }
    return { wood: merge(wood), iron: latheX([[0.96, -0.52], [1, -0.52], [1, 0.52], [0.96, 0.52]], 32) };
  });

/** A wheel that turns about its own x axis, in its middle. */
export function wheelOf(w: WheelDesign, side: 1 | -1, rims: string): THREE.Group {
  const spin = new THREE.Group();
  const rimMat = M.metal(rims, 0.26, 0.85);
  if (w.tyre === 'bike') {
    const g = spoked();
    const inner = new THREE.Group();
    inner.add(mesh(g.tire, VM.rubber()), mesh(g.rim, rimMat));
    inner.scale.set(Math.max(0.35, w.w * 6), w.r, w.r);
    spin.add(inner);
    return spin;
  }
  if (w.tyre === 'wood') {
    const g = cart();
    const inner = new THREE.Group();
    inner.add(mesh(g.wood, M.wood('#a9793f')), mesh(g.iron, M.metal('#4a4d52', 0.5)));
    inner.scale.set(w.w, w.r, w.r);
    spin.add(inner);
    return spin;
  }
  const s = SHAPES[w.tyre] ?? SHAPES.street!;
  const inner = roadWheel(s, side, rimMat);
  if (w.tyre === 'offroad' || w.tyre === 'fat') {
    const l = mesh(lugs(), VM.tire());
    if (w.tyre === 'fat') l.scale.x = 1.5;
    inner.add(l);
  }
  inner.scale.set(w.w / s.w, w.r / s.r, w.r / s.r);
  spin.add(inner);
  return spin;
}

// ---- engines ---------------------------------------------------------------------------------------------

/** how big the lump is, m */
export function engineSize(e: EngineDesign, slim = false): { w: number; h: number; l: number } {
  if (slim && (e.kind === 'petrol' || e.kind === 'sport' || e.kind === 'diesel' || e.kind === 'moped')) {
    // a motorcycle's: gearbox and all in one narrow block
    const k = Math.cbrt(Math.max(1, e.kw) / 60);
    return { w: 0.2 + 0.09 * k, h: 0.26 + 0.14 * k, l: 0.26 + 0.16 * k };
  }
  const k = Math.cbrt(Math.max(0.2, e.kw) / 90);
  if (e.kind === 'pedals') return { w: 0.3, h: 0.3, l: 0.3 };
  if (e.kind === 'jet') return { w: 0.24 + 0.28 * Math.cbrt(e.kw / 60), h: 0.24 + 0.28 * Math.cbrt(e.kw / 60), l: 0.8 + 0.9 * Math.cbrt(e.kw / 60) };
  if (e.kind === 'electric') return { w: 0.16 + 0.18 * k, h: 0.16 + 0.18 * k, l: 0.16 + 0.24 * k };
  if (e.kind === 'turbine') return { w: 0.28 * k + 0.1, h: 0.28 * k + 0.1, l: 0.65 * k + 0.2 };
  return { w: 0.16 + 0.4 * k, h: 0.16 + 0.42 * k, l: 0.14 + 0.5 * k };
}

export function engineBlock(k: Kit, e: EngineDesign, x: number, slim = false): void {
  const { w, h, l } = engineSize(e, slim);
  const y = e.y;
  const z = e.z;
  const iron = M.metal('#7d8288', 0.45, 0.9);
  const dark = VM.trim();
  if (e.kind === 'pedals') {
    k.add(mesh(cylX(0.09, 0.03, 18), VM.chrome()), x + 0.05, y, z);
    for (const s of [1, -1]) {
      k.beam([x + s * 0.09, y, z], [x + s * 0.09, y - s * 0.1, z + s * 0.13], 0.018, 0.028, iron);
      k.box(0.1, 0.02, 0.07, dark, x + s * 0.16, y - s * 0.1 - 0.01, z + s * 0.13);
    }
    return;
  }
  if (e.kind === 'electric' || e.kind === 'turbine') {
    const g = new THREE.CylinderGeometry(w / 2, w / 2, l, 20).rotateX(Math.PI / 2);
    k.add(mesh(g, e.kind === 'electric' ? M.metal('#5f8fc0', 0.35, 0.7) : iron), x, y, z);
    for (let i = 0; i < 5; i++) k.add(mesh(new THREE.TorusGeometry(w / 2 + 0.004, 0.012, 6, 20), dark), x, y, z - l * 0.36 + i * l * 0.18);
    return;
  }
  if (slim) {
    k.rbox(w * 0.8, h * 0.42, l, 0.05, iron, x, y - h / 2, z, 2);
    for (const s of [1, -1]) k.add(mesh(cylX(h * 0.19, 0.03, 22), M.metal('#a9aeb4', 0.3)), x + s * (w * 0.4 + 0.012), y - h * 0.28, z - l * 0.2);
    for (const s of [1, -1]) k.add(mesh(cylX(h * 0.14, 0.03, 22), dark), x + s * (w * 0.4 + 0.012), y - h * 0.28, z + l * 0.2);
    // the cylinder with its cooling fins, leaning forward
    const c = new Kit();
    c.rbox(w * 0.62, h * 0.52, l * 0.42, 0.02, iron, 0, 0, 0, 1);
    for (let i = 0; i < 6; i++) c.box(w * 0.78, 0.008, l * 0.54, M.metal('#b4b9be', 0.35), 0, h * (0.08 + i * 0.07), 0);
    c.rbox(w * 0.66, h * 0.13, l * 0.46, 0.03, e.kind === 'sport' ? M.paint('#c22a22', 0.35) : iron, 0, h * 0.5, 0, 1);
    c.g.rotation.x = 0.28;
    k.add(c.g, x, y - h * 0.12, z + l * 0.06);
    return;
  }
  k.rbox(w * 0.62, h * 0.6, l, 0.02, iron, x, y - h / 2, z, 1);
  // two banks of cylinders, the intake between them
  for (const s of [1, -1]) {
    const bank = k.rbox(w * 0.3, h * 0.42, l * 0.92, 0.02, e.kind === 'sport' ? M.paint('#c22a22', 0.35) : iron, x + s * w * 0.26, y - h * 0.02, z, 1);
    bank.rotation.z = -s * 0.5;
    for (let i = 0; i < 3; i++) k.rod([x + s * w * 0.34, y + h * 0.02, z + (i - 1) * l * 0.28], [x + s * w * 0.48, y - h * 0.26, z + (i - 1) * l * 0.28 - 0.03], 0.018, VM.chrome(), 0.018, 6);
  }
  k.cyl(w * 0.2, h * 0.16, dark, x, y + h * 0.3, z, w * 0.2, 16);
  k.cyl(w * 0.1, 0.05, dark, x, y - h * 0.1, z + l * 0.5 + 0.01, w * 0.1, 12);
}

/** a jet engine, intake forward */
export function jetPod(k: Kit, e: EngineDesign, x: number, shell: THREE.Material): void {
  const { w, l } = engineSize(e);
  const r = w / 2;
  const prof = (pts: Array<[number, number]>) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 28).rotateX(Math.PI / 2);
  k.add(mesh(prof([[r * 0.6, -l * 0.5], [r * 0.8, -l * 0.36], [r, -l * 0.05], [r * 1.02, l * 0.25], [r * 0.94, l * 0.44], [r * 0.86, l * 0.5], [r * 0.78, l * 0.47], [r * 0.76, l * 0.3]]), shell), x, e.y, e.z);
  k.add(mesh(prof([[0, l * 0.36], [r * 0.1, l * 0.34], [r * 0.18, l * 0.26], [r * 0.76, l * 0.25]]), M.metal('#8b9097', 0.35)), x, e.y, e.z);
  for (let i = 0; i < 14; i++) {
    const g = new THREE.BoxGeometry(r * 0.13, r * 0.56, 0.01);
    g.rotateY(0.6);
    g.translate(0, r * 0.46, l * 0.28);
    g.rotateZ((i / 14) * Math.PI * 2);
    k.add(mesh(g, M.metal('#b9bec4', 0.3)), x, e.y, e.z);
  }
  k.add(mesh(prof([[r * 0.6, -l * 0.5], [r * 0.52, -l * 0.44], [r * 0.4, -l * 0.3], [0, -l * 0.3]]), M.metal('#3a3431', 0.6)), x, e.y, e.z);
  k.add(mesh(prof([[r * 0.28, -l * 0.36], [r * 0.2, -l * 0.5], [0, -l * 0.62]].reverse() as Array<[number, number]>), M.metal('#4a4440', 0.5)), x, e.y, e.z);
}

/** propeller or rotor blades round the origin; the axis is z (propellers) or y (rotors) */
export function blades(e: Pick<EngineDesign, 'd' | 'blades' | 'out' | 'push'>, tail = false): THREE.Group {
  const rotor = e.out === 'rotor' && !tail;
  const R = e.d / 2;
  const chord = rotor ? Math.max(0.035, 0.035 * e.d) : Math.max(0.045, 0.085 * e.d);
  const k = new Kit();
  const mat = M.metal('#2b2d32', 0.5, 0.2);
  const tip = M.paint('#f2c21a', 0.5);
  for (let i = 0; i < e.blades; i++) {
    const g = new THREE.Group();
    const twist = (s: number) => (rotor ? 0.16 - 0.1 * s : 0.95 - 0.68 * s);
    const at = (r0: number, r1: number) =>
      sheet(
        6,
        2,
        (u, v) => {
          const r = R * (r0 + (r1 - r0) * u);
          const s = r / R;
          const c = chord * (rotor ? 1 : 0.62 + 0.9 * s - 1.05 * s * s) * (v - 0.5);
          const a = twist(s);
          return [c * Math.cos(a), r, c * Math.sin(a) * (e.push ? -1 : 1)];
        },
        undefined,
        false,
      );
    for (const [a, b, m] of [[0.06, 0.9, mat], [0.9, 1, tip]] as const) {
      const geo = at(a, b);
      const me = mesh(geo, m);
      const back = mesh(flipped(geo), m);
      g.add(me, back);
    }
    g.rotation.z = (i / e.blades) * Math.PI * 2;
    k.g.add(g);
  }
  if (rotor) {
    const wrap = new THREE.Group();
    k.g.rotation.x = -Math.PI / 2;
    wrap.add(k.g);
    const hub = new Kit();
    hub.cyl(Math.max(0.03, 0.012 * e.d + 0.02), 0.09, M.metal('#6f757c', 0.4), 0, -0.045, 0, undefined, 14);
    wrap.add(hub.g);
    return bake(wrap);
  }
  if (!tail) {
    const r = Math.min(0.17, 0.06 + e.d * 0.05);
    const dir = e.push ? -1 : 1;
    const g = new THREE.LatheGeometry([[r, -0.04], [r * 0.97, 0.05], [r * 0.78, 0.15], [r * 0.4, 0.23], [0, 0.26]].map(([a, b]) => new THREE.Vector2(a, b * (0.6 + r * 2.5))), 20).rotateX(Math.PI / 2);
    if (dir < 0) g.rotateY(Math.PI);
    k.add(mesh(g, VM.chrome()), 0, 0, 0);
  } else k.sphere(0.05, M.metal('#6f757c', 0.4), 0, -0.05, 0);
  return bake(k.g);
}

function flipped(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = g.clone();
  const i = o.getIndex()!;
  for (let t = 0; t < i.count; t += 3) {
    const a = i.getX(t);
    i.setX(t, i.getX(t + 1));
    i.setX(t + 1, a);
  }
  const n = o.getAttribute('normal');
  for (let v = 0; v < n.count; v++) n.setXYZ(v, -n.getX(v), -n.getY(v), -n.getZ(v));
  return o;
}

/** a boat's engine at the stern: leg and propeller under the hull */
export function outboard(k: Kit, e: EngineDesign, x: number, spinAt: (p: V3) => void): void {
  const s = Math.cbrt(e.kw / 40);
  const y = e.y;
  const dark = M.paint('#24272d', 0.4);
  k.rbox(0.26 * s + 0.08, 0.4 * s + 0.1, 0.42 * s + 0.08, 0.06, dark, x, y + 0.08, e.z - 0.12 * s, 2);
  k.box(0.02, 0.05, 0.3 * s, M.paint('#d8dbe0', 0.4), x + 0.13 * s + 0.045, y + 0.24 * s, e.z - 0.12 * s);
  k.box(0.02, 0.05, 0.3 * s, M.paint('#d8dbe0', 0.4), x - 0.13 * s - 0.045, y + 0.24 * s, e.z - 0.12 * s);
  const low = -0.12;
  k.rbox(0.07, y + 0.12 - low, 0.17 * s + 0.04, 0.03, dark, x, low, e.z - 0.1 * s, 1);
  k.add(mesh(new THREE.CapsuleGeometry(0.05, 0.26, 4, 12).rotateX(Math.PI / 2), dark), x, low + 0.02, e.z - 0.12 * s);
  spinAt([x, low + 0.02, e.z - 0.12 * s - 0.2]);
}

// ---- wings -----------------------------------------------------------------------------------------------

/** a wing section: x along the chord (0 = leading edge … 1), y up; closed loop from the trailing edge over the top */
function section(foil: keyof typeof FOILS, from: number, to: number, n: number): Array<[number, number]> {
  const f = FOILS[foil];
  const th = (x: number) => 5 * f.thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const line = (x: number) => 4 * f.camber * x * (1 - x) + (foil === 'reflex' && x > 0.72 ? 0.35 * (x - 0.72) ** 1.4 : 0);
  const flat = foil === 'board';
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const x = to + (from - to) * ((1 - Math.cos((i / n) * Math.PI)) / 2);
    pts.push([x, line(x) + (flat ? 0.015 : Math.max(0.0025, th(x)))]);
  }
  for (let i = 0; i <= n; i++) {
    const x = from + (to - from) * ((1 - Math.cos((i / n) * Math.PI)) / 2);
    pts.push([x, line(x) - (flat ? 0.015 : Math.max(0.0025, th(x)))]);
  }
  return pts;
}

export interface WingPiece {
  geo: THREE.BufferGeometry;
  /** control surfaces: their hinge */
  hinge?: { at: V3; axis: THREE.Vector3; s: number };
}

/** share of the chord in front of the hinge, and where along the half the moving part is */
const HINGE = 0.74;
export function flapSpan(w: WingDesign): [number, number] | null {
  if (!w.ctrl || w.role === 'spoiler') return null;
  return w.role === 'wing' ? [0.5, 0.95] : [0.06, 0.96];
}

/** one half of a wing (fins: the whole) on side `side`; the moving part comes apart */
export function wingPieces(w: WingDesign, side: 1 | -1): WingPiece[] {
  const di = (w.dihedral * Math.PI) / 180;
  const inc = (w.inc * Math.PI) / 180;
  // directions: out along the span, up through the thickness, forward along the chord (as `model.ts`)
  const up: V3 = w.up ? [Math.cos(di) * Math.cos(inc), -side * Math.sin(di) * Math.cos(inc), -Math.sin(inc)] : [-side * Math.sin(di) * Math.cos(inc), Math.cos(di) * Math.cos(inc), -Math.sin(inc)];
  const fw: V3 = w.up ? [Math.cos(di) * Math.sin(inc), -side * Math.sin(di) * Math.sin(inc), Math.cos(inc)] : [-side * Math.sin(di) * Math.sin(inc), Math.cos(di) * Math.sin(inc), Math.cos(inc)];
  const at = (s: number, c: number, y: number): V3 => {
    const p = wingAt(w, s, side);
    // turned about the quarter chord
    const q = p.z + p.chord / 4;
    const f = (0.25 - c) * p.chord;
    const t = y * p.chord;
    return [p.x + fw[0] * f + up[0] * t, p.y + fw[1] * f + up[1] * t, q + fw[2] * f + up[2] * t];
  };
  const uvOf = (s: number, c: number): [number, number] => [w.up ? s : side > 0 ? 0.5 + s / 2 : 0.5 - s / 2, c];
  const loft = (s0: number, s1: number, c0: number, c1: number, endCaps: [boolean, boolean]): THREE.BufferGeometry => {
    const n = c1 - c0 > 0.5 ? 9 : 4;
    const loop = section(w.foil, c0, c1, n);
    const rows = Math.max(1, Math.ceil((s1 - s0) * 4));
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    // (each side of the section has its own points at the edges: crisp trailing edge)
    const m = loop.length;
    for (let i = 0; i <= rows; i++) {
      const s = s0 + ((s1 - s0) * i) / rows;
      for (const [c, y] of loop) {
        pos.push(...at(s, c, y));
        uv.push(...uvOf(s, c));
      }
    }
    // upright wings and left halves turn the order round
    const turn = w.up ? true : side > 0;
    const quad = (a: number, b: number, c: number, d: number) => (turn ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d));
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < m; j++) {
        const j1 = (j + 1) % m;
        quad(i * m + j, i * m + j1, (i + 1) * m + j, (i + 1) * m + j1);
      }
    for (const [e, cap] of endCaps.entries()) {
      if (!cap) continue;
      const base = pos.length / 3;
      const row = e ? rows : 0;
      for (let j = 0; j < m; j++) {
        pos.push(pos[(row * m + j) * 3], pos[(row * m + j) * 3 + 1], pos[(row * m + j) * 3 + 2]);
        uv.push(uv[(row * m + j) * 2], uv[(row * m + j) * 2 + 1]);
      }
      const half = m / 2;
      for (let j = 0; j < half - 1; j++) {
        const [a, b, c, d] = [base + j, base + j + 1, base + m - 1 - j, base + m - 2 - j];
        if ((e === 1) === turn) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const f = flapSpan(w);
  const root = w.up || w.x > 0.02;
  if (!f) return [{ geo: loft(0, 1, 0, 1, [root, true]) }];
  const [a, b] = f;
  const out: WingPiece[] = [
    { geo: loft(0, a, 0, 1, [root, true]) },
    { geo: loft(a, b, 0, HINGE - 0.012, [false, false]) },
    { geo: loft(b, 1, 0, 1, [true, true]) },
  ];
  const h0 = at(a, HINGE, 0);
  const h1 = at(b, HINGE, 0);
  const mid: V3 = [(h0[0] + h1[0]) / 2, (h0[1] + h1[1]) / 2, (h0[2] + h1[2]) / 2];
  const flap = loft(a + 0.008, b - 0.008, HINGE, 1, [true, true]);
  flap.translate(-mid[0], -mid[1], -mid[2]);
  // turning about this axis by a positive angle moves the trailing edge towards −`up` (more lift)
  const span = new THREE.Vector3(h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]).normalize();
  const back = new THREE.Vector3(-fw[0], -fw[1], -fw[2]);
  const moved = new THREE.Vector3().crossVectors(span, back);
  if (moved.dot(new THREE.Vector3(...up)) > 0) span.negate();
  out.push({ geo: flap, hinge: { at: mid, axis: span, s: (a + b) / 2 } });
  return out;
}
