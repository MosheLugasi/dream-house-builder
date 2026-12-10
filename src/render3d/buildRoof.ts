import * as THREE from 'three';
import { finishes } from '../materials/finishes';
import { roofPlan, type RoofRect } from '../model/roofPlan';
import { levelElevation, type Building } from '../model/types';
import { MeshBuilder, type V3 } from './MeshBuilder';
import { getGraph } from '../model/graph';
import { ALU, detailMaterial, frameBox, frameCylinderU, GUTTER, hash01, PANEL, TANK, type Frame } from './facadeDetails';

const SOFFIT = '__soffit';
const RIDGE = '__ridge';
const THICK = 0.14;
const soffitMaterial = new THREE.MeshStandardMaterial({ color: '#f1eee8', roughness: 0.7 });

/**
 * Tiled finishes: length of one course along the slope (the texture's rows, see materials/gen/roof.ts),
 * the step at its lower edge and the colour of the ridge / hip tiles. Their courses are built as
 * separate strips, each lifted at its lower edge, so the roof has real relief: a lit lip and a shadow
 * line on every course and a saw-tooth silhouette at the eaves and verges.
 */
const TILED: Record<string, { course: number; step: number; ridge: string }> = {
  'roof-terracotta': { course: 2.1 / 6, step: 0.03, ridge: '#a9533a' },
  'roof-slate': { course: 2.0 / 10, step: 0.014, ridge: '#464b51' },
};
const ridgeMaterials = new Map<string, THREE.Material>();
function ridgeMaterial(color: string): THREE.Material {
  let m = ridgeMaterials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.78 });
    ridgeMaterials.set(color, m);
  }
  return m;
}

type UV2 = { u: number; v: number };
/** Clip a convex polygon (u, v) to v >= lo (sign 1) or v <= lo (sign -1). */
function clipV(poly: UV2[], lo: number, sign: number): UV2[] {
  const out: UV2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dp = (p.v - lo) * sign;
    const dq = (q.v - lo) * sign;
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const t = dp / (dp - dq);
      out.push({ u: p.u + (q.u - p.u) * t, v: lo });
    }
  }
  return out;
}

type P3 = { x: number; y: number; h: number }; // roof-frame x,y + height

/**
 * Pitched roof (gable / hip / shed) of a building, in building-local coordinates.
 * Returns null for flat roofs (those are part of the top level) and for footprints that are
 * not rectilinear.
 */
export function buildRoof(building: Building): THREE.Group | null {
  const { roof } = building;
  if (roof.type === 'flat') return buildRoofTop(building);
  if (roof.type === 'none') return null;
  const top = building.levels[building.levels.length - 1];
  const plan = roofPlan(top);
  if (!plan) return null;

  const eave = levelElevation(building, building.levels.length - 1) + top.height;
  const pitch = THREE.MathUtils.degToRad(Math.max(5, Math.min(60, roof.pitch ?? 30)));
  const tan = Math.tan(roof.type === 'shed' ? pitch * 0.5 : pitch);
  const over = Math.max(0, roof.overhang ?? 0.45);
  const mb = new MeshBuilder();
  const cos = Math.cos(plan.angle);
  const sin = Math.sin(plan.angle);
  const world = (p: P3, dy = 0): V3 => [p.x * cos - p.y * sin, p.h + dy, p.x * sin + p.y * cos];
  const tiles = TILED[roof.finish];

  /** A sloped slab: top in the roof finish, soffit underneath and closed edges. */
  const plane = (pts: P3[], eaveDir: { x: number; y: number }) => {
    // u runs along the eave, v up the slope (so the texture's "down" points downhill)
    const o = pts[0];
    const slopeLen = Math.sqrt(1 + tan * tan) / tan;
    const uv = (p: P3): [number, number] => [(p.x - o.x) * eaveDir.x + (p.y - o.y) * eaveDir.y, (p.h - o.h) * slopeLen];
    const a = world(pts[0]);
    const b = world(pts[1]);
    const c = world(pts[2]);
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
    if (n.y < 0) n.negate();
    const normal: V3 = [n.x, n.y, n.z];
    const down: V3 = [-n.x, -n.y, -n.z];
    const tiled = TILED[roof.finish];
    for (let i = 1; i + 1 < pts.length; i++) {
      if (!tiled) mb.tri(roof.finish, world(pts[0]), world(pts[i]), world(pts[i + 1]), normal, [uv(pts[0]), uv(pts[i]), uv(pts[i + 1])]);
      mb.tri(SOFFIT, world(pts[0], -THICK), world(pts[i], -THICK), world(pts[i + 1], -THICK), down, [uv(pts[0]), uv(pts[i]), uv(pts[i + 1])]);
    }
    if (tiled) courses(pts, eaveDir, n, tiled);
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    // a gutter under the eave (the lowest edge), and a downpipe from it down the wall
    const minH = Math.min(...pts.map((p) => p.h));
    const maxH = Math.max(...pts.map((p) => p.h));
    for (let i = 0; maxH - minH > 0.01 && i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      if (Math.abs(p.h - minH) > 1e-3 || Math.abs(q.h - minH) > 1e-3) continue;
      const a = world(p);
      const b = world(q);
      const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (L < 0.5) continue;
      const d = { x: (b[0] - a[0]) / L, y: (b[2] - a[2]) / L };
      const mx = (p.x + q.x) / 2 - cx;
      const my = (p.y + q.y) / 2 - cy;
      const ox = mx * cos - my * sin;
      const oy = mx * sin + my * cos;
      // (outward: perpendicular to the edge, away from the plane's centre)
      const side = d.y * ox - d.x * oy > 0 ? 1 : -1;
      const f: Frame = { p: { x: a[0], y: a[2] }, d, n: { x: d.y * side, y: -d.x * side } };
      const y = p.h - THICK;
      frameBox(mb, GUTTER, f, 0, L, y - 0.1, y + 0.06, -0.02, 0.1, true);
      const wallO = -over + 0.07;
      const u = over + 0.16;
      if (over > 0.1 && L > 2 * over + 0.4) {
        frameBox(mb, GUTTER, f, u - 0.04, u + 0.04, y - 0.22, y - 0.12, wallO - 0.04, 0.04, true);
        frameBox(mb, GUTTER, f, u - 0.04, u + 0.04, 0.05, y - 0.12, wallO - 0.04, wallO + 0.04, true);
      }
    }
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const mx = (p.x + q.x) / 2 - cx;
      const my = (p.y + q.y) / 2 - cy;
      const out: V3 = [mx * cos - my * sin, 0, mx * sin + my * cos];
      const L = Math.hypot(q.x - p.x, q.y - p.y, q.h - p.h);
      mb.quad(SOFFIT, world(p, -THICK), world(q, -THICK), world(q), world(p), out, [
        [0, 0],
        [L, 0],
        [L, THICK],
        [0, THICK],
      ]);
    }
  };

  /**
   * The tiled top of a sloped slab as courses: strips between v = k·course and (k+1)·course (v = distance
   * up the slope from the eave), each lifted by `step` at its lower edge, with the lip (riser) below it
   * and the saw-tooth closed at the verges.
   */
  const courses = (pts: P3[], eaveDir: { x: number; y: number }, n: THREE.Vector3, t: { course: number; step: number }) => {
    const o = pts[0];
    const slopeLen = Math.sqrt(1 + tan * tan) / tan;
    // uphill direction in plan: from the eave towards the highest point, perpendicular to the eave
    const hi = pts.reduce((m, p) => (p.h > m.h ? p : m), pts[0]);
    const along = (hi.x - o.x) * eaveDir.x + (hi.y - o.y) * eaveDir.y;
    const wx = hi.x - o.x - eaveDir.x * along;
    const wy = hi.y - o.y - eaveDir.y * along;
    const wl = Math.hypot(wx, wy) || 1;
    const up = { x: wx / wl, y: wy / wl };
    const toUV = (p: P3): UV2 => ({ u: (p.x - o.x) * eaveDir.x + (p.y - o.y) * eaveDir.y, v: (p.h - o.h) * slopeLen });
    const run = 1 / (slopeLen * tan);
    const at = (q: UV2, lift: number): V3 => {
      const w = world({ x: o.x + eaveDir.x * q.u + up.x * q.v * run, y: o.y + eaveDir.y * q.u + up.y * q.v * run, h: o.h + q.v / slopeLen });
      return [w[0] + n.x * lift, w[1] + n.y * lift, w[2] + n.z * lift];
    };
    const e3 = world({ x: o.x + eaveDir.x, y: o.y + eaveDir.y, h: o.h });
    const o3 = world(o);
    const ed = new THREE.Vector3(e3[0] - o3[0], e3[1] - o3[1], e3[2] - o3[2]).normalize();
    const up3 = new THREE.Vector3().crossVectors(n, ed);
    if (up3.y < 0) up3.negate();
    const poly = pts.map(toUV);
    const top = Math.max(...poly.map((q) => q.v));
    const count = Math.ceil(top / t.course - 1e-3);
    // each strip faces a little uphill: it rises less steeply than the roof
    const tilt = new THREE.Vector3().copy(n).multiplyScalar(t.course).addScaledVector(up3, t.step).normalize();
    const face: V3 = [tilt.x, tilt.y, tilt.z];
    const lipN = new THREE.Vector3().copy(up3).negate().addScaledVector(n, 0.35).normalize();
    const lip: V3 = [lipN.x, lipN.y, lipN.z];
    const cu = poly.reduce((s, q) => s + q.u, 0) / poly.length;
    for (let k = 0; k < count; k++) {
      const v0 = k * t.course;
      const v1 = Math.min(top, (k + 1) * t.course);
      const strip = clipV(clipV(poly, v0, 1), v1, -1);
      if (strip.length < 3) continue;
      const lift = (q: UV2) => (t.step * (v1 - q.v)) / (v1 - v0 || 1);
      const tuv = (q: UV2): [number, number] => [q.u, q.v];
      for (let i = 1; i + 1 < strip.length; i++) {
        const a = strip[0];
        const b = strip[i];
        const c = strip[i + 1];
        mb.tri(roof.finish, at(a, lift(a)), at(b, lift(b)), at(c, lift(c)), face, [tuv(a), tuv(b), tuv(c)]);
      }
      for (let i = 0; i < strip.length; i++) {
        const a = strip[i];
        const b = strip[(i + 1) % strip.length];
        if (Math.abs(a.v - v0) < 1e-6 && Math.abs(b.v - v0) < 1e-6) {
          // the lip under the strip's lower edge
          mb.quad(roof.finish, at(a, 0), at(b, 0), at(b, t.step), at(a, t.step), lip, [[a.u, v0 + 0.004], [b.u, v0 + 0.004], [b.u, v0 + 0.012], [a.u, v0 + 0.012]]);
        } else if (!(Math.abs(a.v - v1) < 1e-6 && Math.abs(b.v - v1) < 1e-6)) {
          // a verge: close the wedge between the lifted strip and the slab
          const out = (a.u + b.u) / 2 > cu ? 1 : -1;
          const side: V3 = [ed.x * out, ed.y * out, ed.z * out];
          if (lift(a) + lift(b) > 1e-4) mb.quad(roof.finish, at(a, 0), at(b, 0), at(b, lift(b)), at(a, lift(a)), side, [[a.v, 0], [b.v, 0], [b.v, 0.02], [a.v, 0.02]]);
        }
      }
    }
  };

  /** Half-round ridge / hip tiles over a line of the roof. */
  const cap = (p: P3, q: P3, color: string, r: number) => {
    const a = new THREE.Vector3(...world(p));
    const b = new THREE.Vector3(...world(q));
    const d = new THREE.Vector3().subVectors(b, a);
    const L = d.length();
    if (L < 0.05) return;
    d.normalize();
    const upv = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize();
    const side = new THREE.Vector3().crossVectors(d, upv);
    const key = `${RIDGE}:${color}`;
    const SEG = 7;
    const lift = r * 0.25;
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI;
      const a1 = ((i + 1) / SEG) * Math.PI;
      const pt = (base: THREE.Vector3, ang: number): V3 => {
        const v = base.clone().addScaledVector(side, Math.cos(ang) * r).addScaledVector(upv, Math.sin(ang) * r * 0.8 + lift);
        return [v.x, v.y, v.z];
      };
      const am = (a0 + a1) / 2;
      const nn = side.clone().multiplyScalar(Math.cos(am)).addScaledVector(upv, Math.sin(am));
      mb.quad(key, pt(a, a0), pt(b, a0), pt(b, a1), pt(a, a1), [nn.x, nn.y, nn.z], [[0, a0 * r], [L, a0 * r], [L, a1 * r], [0, a1 * r]]);
    }
  };

  /** A vertical wall piece (gable end etc.) in the exterior finish, visible from both sides. */
  const wall = (pts: P3[]) => {
    const a = world(pts[0]);
    const b = world(pts[1]);
    const c = world(pts[2]);
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
    const horiz = Math.abs(pts[1].x - pts[0].x) > Math.abs(pts[1].y - pts[0].y);
    const uv = (p: P3): [number, number] => [horiz ? p.x : p.y, p.h];
    for (const sgn of [1, -1]) {
      const normal: V3 = [n.x * sgn, n.y * sgn, n.z * sgn];
      for (let i = 1; i + 1 < pts.length; i++) {
        mb.tri(building.exterior, world(pts[0]), world(pts[i]), world(pts[i + 1]), normal, [uv(pts[0]), uv(pts[i]), uv(pts[i + 1])]);
      }
    }
  };

  const one = (r: RoofRect) => {
    const W = r.x1 - r.x0;
    const D = r.y1 - r.y0;
    // work in (l, s): l along the long side, s along the short side
    const swap = D > W;
    const l0 = swap ? r.y0 : r.x0;
    const l1 = swap ? r.y1 : r.x1;
    const s0 = swap ? r.x0 : r.y0;
    const s1 = swap ? r.x1 : r.y1;
    const P = (l: number, s: number, h: number): P3 => (swap ? { x: s, y: l, h } : { x: l, y: s, h });
    const lDir = swap ? { x: 0, y: 1 } : { x: 1, y: 0 };
    const sDir = swap ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const neg = (v: { x: number; y: number }) => ({ x: -v.x, y: -v.y });
    const span = s1 - s0;
    const sc = (s0 + s1) / 2;
    const lowH = eave - over * tan;

    if (roof.type === 'shed') {
      const highH = eave + (span + over) * tan;
      plane([P(l0 - over, s0 - over, lowH), P(l1 + over, s0 - over, lowH), P(l1 + over, s1 + over, highH), P(l0 - over, s1 + over, highH)], lDir);
      const wallTop = eave + span * tan;
      wall([P(l0, s1, eave), P(l1, s1, eave), P(l1, s1, wallTop), P(l0, s1, wallTop)]);
      wall([P(l0, s0, eave), P(l0, s1, eave), P(l0, s1, wallTop)]);
      wall([P(l1, s0, eave), P(l1, s1, eave), P(l1, s1, wallTop)]);
      return;
    }
    const ridgeH = eave + (span / 2) * tan;
    if (roof.type === 'gable') {
      const a = l0 - over;
      const b = l1 + over;
      plane([P(a, s0 - over, lowH), P(b, s0 - over, lowH), P(b, sc, ridgeH), P(a, sc, ridgeH)], lDir);
      plane([P(b, s1 + over, lowH), P(a, s1 + over, lowH), P(a, sc, ridgeH), P(b, sc, ridgeH)], neg(lDir));
      if (tiles) cap(P(a, sc, ridgeH), P(b, sc, ridgeH), tiles.ridge, 0.12);
      wall([P(l0, s0, eave), P(l0, s1, eave), P(l0, sc, ridgeH)]);
      wall([P(l1, s0, eave), P(l1, s1, eave), P(l1, sc, ridgeH)]);
      return;
    }
    // hip
    const ra = l0 + span / 2;
    const rb = Math.max(ra, l1 - span / 2);
    const A = P(l0 - over, s0 - over, lowH);
    const B = P(l1 + over, s0 - over, lowH);
    const C = P(l1 + over, s1 + over, lowH);
    const E = P(l0 - over, s1 + over, lowH);
    const R0 = P(ra, sc, ridgeH);
    const R1 = P(rb, sc, ridgeH);
    plane(rb - ra > 1e-3 ? [A, B, R1, R0] : [A, B, R0], lDir);
    plane(rb - ra > 1e-3 ? [C, E, R0, R1] : [C, E, R0], neg(lDir));
    plane([E, A, R0], neg(sDir));
    plane([B, C, R1], sDir);
    if (tiles) {
      if (rb - ra > 1e-3) cap(R0, R1, tiles.ridge, 0.12);
      for (const [p, q] of [[A, R0], [E, R0], [B, R1], [C, R1]] as const) cap(p, q, tiles.ridge, 0.1);
    }
  };

  plan.rects.forEach(one);
  return mb.build((key) => (key === SOFFIT ? soffitMaterial : key.startsWith(RIDGE) ? ridgeMaterial(key.slice(RIDGE.length + 1)) : (detailMaterial(key) ?? finishes.material(key))));
}

/**
 * What stands on a flat roof: the solar water heater (דוד שמש – tank and two collectors on a frame) on
 * the largest room, facing a direction picked per building.
 */
export function buildRoofTop(building: Building): THREE.Group | null {
  const n = building.levels.length;
  const top = building.levels[n - 1];
  const rooms = getGraph(top.walls).rooms;
  if (!rooms.length) return null;
  let best = rooms[0];
  let bestA = 0;
  for (const r of rooms) {
    let a = 0;
    const pg = r.polygon;
    for (let i = 0; i < pg.length; i++) a += pg[i].x * pg[(i + 1) % pg.length].y - pg[(i + 1) % pg.length].x * pg[i].y;
    if (Math.abs(a) > bestA) {
      bestA = Math.abs(a);
      best = r;
    }
  }
  // (a heater needs about 2.4 × 2 m)
  if (bestA / 2 < 7) return null;
  const c = best.polygon.reduce((s, p) => ({ x: s.x + p.x / best.polygon.length, y: s.y + p.y / best.polygon.length }), { x: 0, y: 0 });
  const y0 = levelElevation(building, n - 1) + top.height + 0.22;
  const k = Math.floor(hash01(building.id, 3) * 4);
  const dirs = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 },
  ];
  const d = dirs[k];
  const f: Frame = { p: c, d, n: { x: -d.y, y: d.x } };
  const mb = new MeshBuilder();
  // frame: two side trestles and a cross bar
  for (const u of [-0.95, 0.95]) {
    frameBox(mb, ALU, f, u - 0.025, u + 0.025, y0, y0 + 0.05, -0.95, 0.75, true);
    frameBox(mb, ALU, f, u - 0.025, u + 0.025, y0, y0 + 1.0, 0.45, 0.5, true);
    frameBox(mb, ALU, f, u - 0.025, u + 0.025, y0, y0 + 1.0, 0.62, 0.67, true);
  }
  // the tank, lying on the frame behind the collectors
  frameCylinderU(mb, TANK, f, -0.85, 0.85, y0 + 1.27, 0.56, 0.27, 14);
  // two collectors sloping towards -n, glass on top
  const slopeLo = { y: y0 + 0.3, o: -0.95 };
  const slopeHi = { y: y0 + 1.05, o: 0.3 };
  const P = (u: number, t: number, dy = 0): V3 => {
    const yy = slopeLo.y + (slopeHi.y - slopeLo.y) * t + dy;
    const o = slopeLo.o + (slopeHi.o - slopeLo.o) * t;
    return [f.p.x + f.d.x * u + f.n.x * o, yy, f.p.y + f.d.y * u + f.n.y * o];
  };
  const ny = slopeHi.o - slopeLo.o;
  const nh = -(slopeHi.y - slopeLo.y);
  const len = Math.hypot(ny, nh);
  const up: V3 = [(f.n.x * nh) / len * -1, ny / len, (f.n.y * nh) / len * -1];
  for (const [u0, u1] of [
    [-1.0, -0.02],
    [0.02, 1.0],
  ]) {
    mb.quad(PANEL, P(u0, 0), P(u1, 0), P(u1, 1), P(u0, 1), up, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    mb.quad(ALU, P(u0, 0, -0.06), P(u1, 0, -0.06), P(u1, 1, -0.06), P(u0, 1, -0.06), [-up[0], -up[1], -up[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    mb.quad(ALU, P(u0, 0, -0.06), P(u1, 0, -0.06), P(u1, 0), P(u0, 0), [-f.n.x, 0, -f.n.y], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  return mb.build((key) => detailMaterial(key) ?? finishes.material(key));
}
