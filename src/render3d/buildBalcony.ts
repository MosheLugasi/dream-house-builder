import * as THREE from 'three';
import { M, rng } from '../catalog/kit';
import { finishes } from '../materials/finishes';
import {
  balconyLook,
  levelBalconyShapes,
  offsetOutline,
  PLANTER_HEIGHT,
  planterSpots,
  railingChains,
  type BalconyLook,
  type BalconyShape,
} from '../model/balcony';
import { add, dist, mul, perp, sub } from '../model/geom';
import { roofPlan } from '../model/roofPlan';
import { levelElevation, type Building, type Level, type Vec2 } from '../model/types';
import { itemBatches } from './StaticBatches';
import { hasDom } from '../assets/loader';

/**
 * 3D balconies (see model/balcony.ts for the plan geometry).
 *
 * Every balcony is built from its outline (`BalconyShape.poly`, open sides flagged) in level-local
 * coordinates (floor at y = 0, plan (x, y) → (x, z)): a slab (concrete with a drip groove, moulded
 * stone on corbels, a timber deck on brackets or posts, a roof terrace, or a Juliet ledge), a railing
 * along the open sides (glass, metal bars, horizontal rods, wrought iron, timber or a built parapet),
 * optional planters, and an optional cover (a canopy on posts or a pergola). All the pieces of one
 * balcony are merged into one mesh per material; the opaque ones are drawn through the shared batches.
 */

type V3 = [number, number, number];
type UV = [number, number];

interface Bucket {
  pos: number[];
  nrm: number[];
  uv: number[];
  idx: number[];
}

const UP: V3 = [0, 1, 0];
const v3 = (p: Vec2, y: number): V3 => [p.x, y, p.y];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const unit = (a: Vec2, b: Vec2): Vec2 => {
  const l = dist(a, b) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};

/** unit icosphere (detail 1) for foliage blobs */
const ICO = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position.array as Float32Array;
  const out: V3[] = [];
  for (let i = 0; i < pos.length; i += 3) out.push([pos[i], pos[i + 1], pos[i + 2]]);
  g.dispose();
  return out;
})();

/** Triangles per material key (like MeshBuilder, with smooth normals where asked). */
class Parts {
  private buckets = new Map<string, Bucket>();

  private bucket(key: string): Bucket {
    let b = this.buckets.get(key);
    if (!b) {
      b = { pos: [], nrm: [], uv: [], idx: [] };
      this.buckets.set(key, b);
    }
    return b;
  }

  /** Triangle with one normal; the winding is fixed to face it. */
  tri(key: string, a: V3, b: V3, c: V3, n: V3, uv: [UV, UV, UV]): void {
    this.triS(key, a, b, c, n, n, n, uv);
  }

  /** Triangle with a normal per corner (smooth shading). */
  triS(key: string, a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, uv: [UV, UV, UV]): void {
    const bk = this.bucket(key);
    const base = bk.pos.length / 3;
    const f = cross3(sub3(b, a), sub3(c, a));
    const avg = add3(add3(na, nb), nc);
    bk.pos.push(...a, ...b, ...c);
    bk.nrm.push(...na, ...nb, ...nc);
    bk.uv.push(...uv[0], ...uv[1], ...uv[2]);
    if (dot3(f, avg) >= 0) bk.idx.push(base, base + 1, base + 2);
    else bk.idx.push(base, base + 2, base + 1);
  }

  quad(key: string, a: V3, b: V3, c: V3, d: V3, n: V3, uv: [UV, UV, UV, UV]): void {
    this.tri(key, a, b, c, n, [uv[0], uv[1], uv[2]]);
    this.tri(key, a, c, d, n, [uv[0], uv[2], uv[3]]);
  }

  /** Oriented box: centre, orthonormal axes and half sizes. UVs in meters. */
  obox(key: string, c: V3, X: V3, Y: V3, Z: V3, hx: number, hy: number, hz: number, skip?: { top?: boolean; bottom?: boolean }): void {
    const P = (sx: number, sy: number, sz: number): V3 => add3(add3(add3(c, mul3(X, sx * hx)), mul3(Y, sy * hy)), mul3(Z, sz * hz));
    const ox = dot3(c, X);
    const oy = dot3(c, Y);
    const oz = dot3(c, Z);
    // +X / -X
    for (const s of [1, -1]) {
      this.quad(key, P(s, -1, -1), P(s, -1, 1), P(s, 1, 1), P(s, 1, -1), mul3(X, s), [
        [oz - hz, oy - hy],
        [oz + hz, oy - hy],
        [oz + hz, oy + hy],
        [oz - hz, oy + hy],
      ]);
    }
    // +Y / -Y
    for (const s of [1, -1]) {
      if (s > 0 && skip?.top) continue;
      if (s < 0 && skip?.bottom) continue;
      this.quad(key, P(-1, s, -1), P(1, s, -1), P(1, s, 1), P(-1, s, 1), mul3(Y, s), [
        [ox - hx, oz - hz],
        [ox + hx, oz - hz],
        [ox + hx, oz + hz],
        [ox - hx, oz + hz],
      ]);
    }
    // +Z / -Z
    for (const s of [1, -1]) {
      this.quad(key, P(-1, -1, s), P(1, -1, s), P(1, 1, s), P(-1, 1, s), mul3(Z, s), [
        [ox - hx, oy - hy],
        [ox + hx, oy - hy],
        [ox + hx, oy + hy],
        [ox - hx, oy + hy],
      ]);
    }
  }

  /** A straight member from a to b (3D) with a w × h cross-section (w horizontal). */
  beam(key: string, a: V3, b: V3, w: number, h: number, skip?: { top?: boolean; bottom?: boolean }): void {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (L < 1e-4) return;
    const X = norm3(sub3(b, a));
    const Z = Math.abs(X[1]) > 0.99 ? ([1, 0, 0] as V3) : norm3(cross3(X, UP));
    const Y = cross3(Z, X);
    this.obox(key, mul3(add3(a, b), 0.5), X, Y, Z, L / 2, h / 2, w / 2, skip);
  }

  /** Vertical post with a square section (`dir` = plan direction of one of its faces). */
  post(key: string, p: Vec2, y0: number, y1: number, size: number, dir: Vec2 = { x: 1, y: 0 }, depth = size): void {
    this.obox(key, [p.x, (y0 + y1) / 2, p.y], [dir.x, 0, dir.y], UP, [-dir.y, 0, dir.x], size / 2, (y1 - y0) / 2, depth / 2);
  }

  /** Horizontal rail along a plan segment, between heights y0 and y1, `w` wide, extended by `ext` at both ends. */
  rail(key: string, p: Vec2, q: Vec2, y0: number, y1: number, w: number, ext = 0): void {
    const d = unit(p, q);
    const a = sub(p, mul(d, ext));
    const b = add(q, mul(d, ext));
    const y = (y0 + y1) / 2;
    this.beam(key, [a.x, y, a.y], [b.x, y, b.y], w, y1 - y0);
  }

  /** Flat face over a plan polygon at height y. */
  face(key: string, poly: Vec2[], y: number, up: boolean): void {
    if (poly.length < 3) return;
    const contour = poly.map((p) => new THREE.Vector2(p.x, p.y));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const n: V3 = up ? [0, 1, 0] : [0, -1, 0];
    for (const [i, j, k] of tris) {
      const a = contour[i];
      const b = contour[j];
      const c = contour[k];
      this.tri(key, [a.x, y, a.y], [b.x, y, b.y], [c.x, y, c.y], n, [
        [a.x, a.y],
        [b.x, b.y],
        [c.x, c.y],
      ]);
    }
  }

  /** Vertical sides of a polygon between y0 and y1 for the edges where `which(i)` is true. */
  sides(key: string, poly: Vec2[], y0: number, y1: number, which: (i: number) => boolean): void {
    const n = poly.length;
    let run = 0;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const L = dist(a, b);
      if (which(i) && L > 1e-4) {
        const d = unit(a, b);
        // positive-area polygon: the outside is to the right of each edge
        const o: V3 = [d.y, 0, -d.x];
        this.quad(key, v3(a, y0), v3(b, y0), v3(b, y1), v3(a, y1), o, [
          [run, y0],
          [run + L, y0],
          [run + L, y1],
          [run, y1],
        ]);
      }
      run += L;
    }
  }

  /** Vertical cylinder. */
  cylinder(key: string, p: Vec2, r0: number, r1: number, y0: number, y1: number, seg = 10, caps = true): void {
    const ring = (r: number, y: number): V3[] => Array.from({ length: seg }, (_, i) => {
      const a = (i / seg) * Math.PI * 2;
      return [p.x + Math.cos(a) * r, y, p.y + Math.sin(a) * r] as V3;
    });
    const lo = ring(r0, y0);
    const hi = ring(r1, y1);
    const slope = (r0 - r1) / Math.max(1e-4, y1 - y0);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const n = (k: number): V3 => {
        const a = (k / seg) * Math.PI * 2;
        return norm3([Math.cos(a), slope, Math.sin(a)]);
      };
      const u0 = (i / seg) * Math.PI * 2 * r0;
      const u1 = ((i + 1) / seg) * Math.PI * 2 * r0;
      this.triS(key, lo[i], lo[j], hi[j], n(i), n(j), n(j), [
        [u0, y0],
        [u1, y0],
        [u1, y1],
      ]);
      this.triS(key, lo[i], hi[j], hi[i], n(i), n(j), n(i), [
        [u0, y0],
        [u1, y1],
        [u0, y1],
      ]);
      if (caps) {
        this.tri(key, [p.x, y1, p.y], hi[i], hi[j], [0, 1, 0], [
          [0, 0],
          [r1, 0],
          [0, r1],
        ]);
      }
    }
  }

  /** A tube along a 3D polyline (smooth, `sides`-gon section). */
  tube(key: string, pts: V3[], r: number, sides = 6, closed = false): void {
    const n = pts.length;
    if (n < 2) return;
    const tangent = (i: number): V3 => {
      const prev = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
      const next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
      return norm3(sub3(next, prev));
    };
    let t = tangent(0);
    let nrm = Math.abs(t[1]) < 0.9 ? norm3(cross3(t, UP)) : norm3(cross3(t, [1, 0, 0]));
    const rings: { p: V3[]; n: V3[] }[] = [];
    for (let i = 0; i < n; i++) {
      const ti = tangent(i);
      // parallel transport of the frame
      nrm = norm3(sub3(nrm, mul3(ti, dot3(nrm, ti))));
      t = ti;
      const bi = cross3(t, nrm);
      const ring: V3[] = [];
      const ns: V3[] = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const dir = add3(mul3(nrm, Math.cos(a)), mul3(bi, Math.sin(a)));
        ns.push(dir);
        ring.push(add3(pts[i], mul3(dir, r)));
      }
      rings.push({ p: ring, n: ns });
    }
    const last = closed ? n : n - 1;
    let run = 0;
    for (let i = 0; i < last; i++) {
      const A = rings[i];
      const B = rings[(i + 1) % n];
      const L = Math.hypot(...sub3(pts[(i + 1) % n], pts[i]));
      for (let k = 0; k < sides; k++) {
        const m = (k + 1) % sides;
        const ua = (k / sides) * r * 6.28;
        const ub = ((k + 1) / sides) * r * 6.28;
        this.triS(key, A.p[k], A.p[m], B.p[m], A.n[k], A.n[m], B.n[m], [
          [run, ua],
          [run, ub],
          [run + L, ub],
        ]);
        this.triS(key, A.p[k], B.p[m], B.p[k], A.n[k], B.n[m], B.n[k], [
          [run, ua],
          [run + L, ub],
          [run + L, ua],
        ]);
      }
      run += L;
    }
  }

  /** A lumpy ball (foliage). */
  blob(key: string, c: V3, r: V3, rand: () => number): void {
    const pts = ICO.map((p) => {
      const k = 0.85 + rand() * 0.3;
      return [c[0] + p[0] * r[0] * k, c[1] + p[1] * r[1] * k, c[2] + p[2] * r[2] * k] as V3;
    });
    for (let i = 0; i < pts.length; i += 3) {
      const a = pts[i];
      const b = pts[i + 1];
      const d = pts[i + 2];
      this.triS(key, a, b, d, ICO[i], ICO[i + 1], ICO[i + 2], [
        [ICO[i][0], ICO[i][1]],
        [ICO[i + 1][0], ICO[i + 1][1]],
        [ICO[i + 2][0], ICO[i + 2][1]],
      ]);
    }
  }

  /**
   * A profile (in the plane spanned by plan direction `out` and up, coordinates [v, y]) extruded
   * `width` along plan direction `along`, centred on `origin`.
   */
  extrude(key: string, origin: Vec2, along: Vec2, out: Vec2, profile: [number, number][], width: number): void {
    const P = (v: number, y: number, s: number): V3 => [origin.x + out.x * v + along.x * s, y, origin.y + out.y * v + along.y * s];
    const contour = profile.map(([v, y]) => new THREE.Vector2(v, y));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const s of [-width / 2, width / 2]) {
      const n: V3 = [along.x * Math.sign(s), 0, along.y * Math.sign(s)];
      for (const [i, j, k] of tris) {
        this.tri(key, P(profile[i][0], profile[i][1], s), P(profile[j][0], profile[j][1], s), P(profile[k][0], profile[k][1], s), n, [
          [profile[i][0], profile[i][1]],
          [profile[j][0], profile[j][1]],
          [profile[k][0], profile[k][1]],
        ]);
      }
    }
    const area = profile.reduce((acc, p, i) => acc + p[0] * profile[(i + 1) % profile.length][1] - profile[(i + 1) % profile.length][0] * p[1], 0);
    const sgn = area >= 0 ? 1 : -1;
    for (let i = 0; i < profile.length; i++) {
      const [va, ya] = profile[i];
      const [vb, yb] = profile[(i + 1) % profile.length];
      const ev = vb - va;
      const ey = yb - ya;
      const l = Math.hypot(ev, ey) || 1;
      // outward normal in the profile plane
      const nv = (ey / l) * sgn;
      const ny = (-ev / l) * sgn;
      const n: V3 = [out.x * nv, ny, out.y * nv];
      this.quad(key, P(va, ya, -width / 2), P(vb, yb, -width / 2), P(vb, yb, width / 2), P(va, ya, width / 2), n, [
        [0, 0],
        [l, 0],
        [l, width],
        [0, width],
      ]);
    }
  }

  build(materialFor: (key: string) => THREE.Material): THREE.Group {
    const group = new THREE.Group();
    for (const [key, b] of this.buckets) {
      if (!b.idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setIndex(b.idx);
      const mat = materialFor(key);
      const mesh = new THREE.Mesh(geo, mat);
      const clear = (mat as THREE.Material).transparent;
      mesh.castShadow = !clear;
      mesh.receiveShadow = !clear;
      mesh.name = `balcony:${key}`;
      // thin see-through parts never push the walk camera in front of the character
      if (clear || key.startsWith('metal:') || key === 'steel' || key.startsWith('iron:')) mesh.raycast = () => {};
      group.add(mesh);
    }
    return group;
  }
}

// ---- materials -------------------------------------------------------------------------------

const glassMat = new THREE.MeshPhysicalMaterial({
  color: '#d4eaee',
  roughness: 0.04,
  metalness: 0,
  transparent: true,
  opacity: 0.24,
  envMapIntensity: 1.5,
  specularIntensity: 1,
  depthWrite: false,
  side: THREE.DoubleSide,
});
glassMat.name = 'balcony-glass';
const glassEdgeMat = new THREE.MeshStandardMaterial({ color: '#7fb5a5', roughness: 0.1, transparent: true, opacity: 0.75, depthWrite: false });
glassEdgeMat.name = 'balcony-glass-edge';

/** A floor / wall finish (its plain colour where there is no DOM to paint textures: Node tests). */
const finish = (id: string): THREE.Material => (hasDom ? finishes.material(id) : M.matte(finishes.get(id).color2d));

function materialFor(key: string, exterior: string): THREE.Material {
  const [kind, arg] = key.split(/:(.*)/s);
  switch (kind) {
    case 'f':
      return finish(arg);
    case 'ext':
      return finish(exterior);
    case 'glass':
      return glassMat;
    case 'glassEdge':
      return glassEdgeMat;
    case 'slab':
      return M.stone('#e9e6df', 0.85);
    case 'under':
      return M.matte('#f1efea');
    case 'groove':
      return M.matte('#77736c');
    case 'stone':
      return M.stone('#ddd2bf', 0.7);
    case 'coping':
      return M.stone('#ece7dc', 0.6);
    case 'steel':
      return M.metal('#d4d7da', 0.24, 1);
    case 'metal':
      return M.metal(arg, 0.42, 0.45);
    case 'iron':
      return M.metal(arg, 0.55, 0.5);
    case 'wood':
      return M.wood(arg, 0.62);
    case 'paint':
      return M.paint(arg, 0.6);
    case 'clay':
      return M.clay(arg);
    case 'soil':
      return M.soil();
    case 'leaf':
      return M.foliage(arg);
    case 'flower':
      return M.matte(arg);
    case 'membrane':
      return M.stone('#8f8e8a', 0.9);
    default:
      return M.matte('#cccccc');
  }
}

// ---- building one balcony ------------------------------------------------------------------------

export interface BalconyContext {
  /** absolute height of the level's floor above the ground (posts reach down to it) */
  elevation: number;
  /** level height (floor to ceiling) */
  levelHeight: number;
  /** a cover's top above the floor, and how far from the wall it starts (to clear a roof's eave) */
  canopy: { height: number; from: number };
  /** walls-low view: no cover */
  low: boolean;
}

const SLAB_T: Record<string, number> = { concrete: 0.18, stone: 0.16, wood: 0.22, terrace: 0.3, ledge: 0.1 };

interface PostSpot {
  p: Vec2;
  /** direction of the railing there */
  d: Vec2;
  /** a vertex of the chain (an end on the wall, or a corner) */
  vertex: boolean;
}

/** Posts along a railing chain: every vertex, plus evenly spaced ones so no span is longer than `max`. */
function postsOf(chain: Vec2[], max: number): PostSpot[] {
  const out: PostSpot[] = [{ p: chain[0], d: unit(chain[0], chain[1]), vertex: true }];
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    const d = unit(a, b);
    const n = Math.max(1, Math.ceil(dist(a, b) / max));
    for (let k = 1; k <= n; k++) out.push({ p: add(a, mul(sub(b, a), k / n)), d, vertex: k === n });
  }
  // end posts stand just off the wall
  const first = out[0];
  const last = out[out.length - 1];
  first.p = add(first.p, mul(first.d, 0.03));
  last.p = sub(last.p, mul(last.d, 0.03));
  return out;
}

/** Evenly spaced points strictly between a and b. */
function between(a: Vec2, b: Vec2, step: number, margin: number): Vec2[] {
  const L = dist(a, b) - 2 * margin;
  if (L <= step * 0.5) return [];
  const n = Math.max(1, Math.round(L / step));
  const d = unit(a, b);
  return Array.from({ length: n - 1 }, (_, i) => add(a, mul(d, margin + (L * (i + 1)) / n)));
}

/** Railing along one chain. `chain` runs at the railing's centre line. */
function buildRailing(P: Parts, chain: Vec2[], look: BalconyLook, base: number, rand: () => number): void {
  const H = look.railingHeight;
  const color = look.color;
  const segs = chain.slice(0, -1).map((a, i) => ({ a, b: chain[i + 1], d: unit(a, chain[i + 1]) }));
  switch (look.railing) {
    case 'glass': {
      const metal = `metal:${color}`;
      for (const s of segs) {
        // base shoe channel, glass panes, slim cap
        P.rail(metal, s.a, s.b, base, 0.11, 0.075, 0.035);
        const L = dist(s.a, s.b);
        const n = Math.max(1, Math.ceil(L / 1.25));
        const pw = L / n;
        for (let k = 0; k < n; k++) {
          const p = add(s.a, mul(s.d, pw * k + 0.008));
          const q = add(s.a, mul(s.d, pw * (k + 1) - 0.008));
          glassPane(P, p, q, 0.05, H - 0.02, 0.017);
        }
        P.rail(metal, s.a, s.b, H - 0.025, H + 0.01, 0.032, 0.012);
      }
      return;
    }
    case 'bars': {
      const key = `metal:${color}`;
      for (const { p, d } of postsOf(chain, 1.6)) {
        P.post(key, p, base, H - 0.04, 0.05, d);
        P.post(key, p, base, base + 0.012, 0.1, d);
      }
      for (const s of segs) {
        P.rail(key, s.a, s.b, H - 0.045, H, 0.065, 0.03);
        P.rail(key, s.a, s.b, 0.07, 0.1, 0.04, 0);
        for (const p of between(s.a, s.b, 0.11, 0.05)) P.post(key, p, 0.1, H - 0.045, 0.014, s.d, 0.035);
      }
      return;
    }
    case 'rods': {
      const key = `metal:${color}`;
      for (const { p } of postsOf(chain, 1.4)) P.cylinder(key, p, 0.024, 0.024, base, H - 0.02, 10, false);
      const line = (y: number): V3[] => chain.map((p) => v3(p, y));
      P.tube(key, line(H), 0.026, 10);
      for (let k = 0; k < 5; k++) P.tube('steel', line(0.13 + ((H - 0.25) * k) / 4), 0.0065, 6);
      return;
    }
    case 'ornate': {
      const key = `iron:${color}`;
      for (const { p, d, vertex } of postsOf(chain, 1.8)) {
        P.post(key, p, base, H + 0.02, 0.035, d);
        if (vertex) {
          P.blob(key, [p.x, H + 0.07, p.y], [0.032, 0.032, 0.032], rand);
          P.cylinder(key, p, 0.012, 0.022, H + 0.02, H + 0.045, 8, false);
        }
      }
      const band = H - 0.17;
      for (const s of segs) {
        P.rail(key, s.a, s.b, H - 0.035, H, 0.045, 0.02);
        P.tube(key, [v3(s.a, H + 0.012), v3(s.b, H + 0.012)], 0.02, 8);
        P.rail(key, s.a, s.b, 0.05, 0.075, 0.035, 0);
        P.rail(key, s.a, s.b, band - 0.02, band, 0.025, 0);
        const bal = [s.a, ...between(s.a, s.b, 0.13, 0.03), s.b];
        const across = perp(s.d);
        for (let i = 1; i + 1 < bal.length; i++) {
          const p = bal[i];
          P.post(key, p, 0.075, band - 0.02, 0.016, s.d);
          if (i % 3 === 2) {
            // a "basket" twist: four bars bulging out in the middle
            const y0 = 0.32;
            const y1 = 0.62;
            for (let k = 0; k < 4; k++) {
              const ang = (k / 4) * Math.PI * 2 + Math.PI / 4;
              const pts: V3[] = [];
              for (let j = 0; j <= 8; j++) {
                const t = j / 8;
                const r = Math.sin(t * Math.PI) * 0.036;
                const ox = Math.cos(ang + t * 1.2) * r;
                const oz = Math.sin(ang + t * 1.2) * r;
                pts.push([p.x + s.d.x * ox + across.x * oz, y0 + (y1 - y0) * t, p.y + s.d.y * ox + across.y * oz]);
              }
              P.tube(key, pts, 0.005, 4);
            }
            P.cylinder(key, p, 0.016, 0.016, y0 - 0.02, y0 + 0.005, 6, false);
            P.cylinder(key, p, 0.016, 0.016, y1 - 0.005, y1 + 0.02, 6, false);
          }
        }
        // rings under the top rail and C-scrolls at the bottom, between the balusters
        for (let i = 0; i + 1 < bal.length; i++) {
          const m = mul(add(bal[i], bal[i + 1]), 0.5);
          const gap = dist(bal[i], bal[i + 1]);
          const r = Math.min(0.05, gap * 0.42);
          const yc = (band + H - 0.035) / 2;
          const ring: V3[] = [];
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * Math.PI * 2;
            ring.push([m.x + s.d.x * Math.cos(a) * r, yc + Math.sin(a) * Math.min(r, (H - 0.035 - band) / 2 - 0.004), m.y + s.d.y * Math.cos(a) * r]);
          }
          P.tube(key, ring, 0.0045, 4, true);
          if (i % 2 === 0) {
            const spiral: V3[] = [];
            const sr = Math.min(0.055, gap * 0.45);
            for (let k = 0; k <= 18; k++) {
              const t = k / 18;
              const a = Math.PI * 0.5 + t * Math.PI * 2.6;
              const rr = sr * (1 - t * 0.72);
              spiral.push([m.x + s.d.x * Math.cos(a) * rr, 0.075 + sr + Math.sin(a) * rr, m.y + s.d.y * Math.cos(a) * rr]);
            }
            P.tube(key, spiral, 0.0045, 4);
          }
        }
      }
      return;
    }
    case 'wood': {
      const key = `wood:${color}`;
      for (const { p: q, d } of postsOf(chain, 1.5)) {
        P.post(key, q, base, H + 0.04, 0.09, d);
        // little pyramid cap
        const r = 0.055;
        const tip: V3 = [q.x, H + 0.085, q.y];
        const corners: V3[] = [
          [q.x - r, H + 0.04, q.y - r],
          [q.x + r, H + 0.04, q.y - r],
          [q.x + r, H + 0.04, q.y + r],
          [q.x - r, H + 0.04, q.y + r],
        ];
        for (let k = 0; k < 4; k++) {
          const a = corners[k];
          const b = corners[(k + 1) % 4];
          const n = norm3(cross3(sub3(b, a), sub3(tip, a)));
          P.tri(key, a, b, tip, n[1] < 0 ? mul3(n, -1) : n, [
            [0, 0],
            [0.1, 0],
            [0.05, 0.05],
          ]);
        }
      }
      for (const s of segs) {
        P.rail(key, s.a, s.b, H - 0.04, H, 0.13, 0.03);
        P.rail(key, s.a, s.b, H - 0.13, H - 0.08, 0.06, 0);
        P.rail(key, s.a, s.b, 0.08, 0.13, 0.07, 0);
        for (const p of between(s.a, s.b, 0.12, 0.06)) P.post(key, p, 0.13, H - 0.08, 0.04, s.d);
      }
      return;
    }
    case 'parapet': {
      // a built low wall in the façade finish, capped with a stone coping
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const ea = i === 0 ? 0 : 0.08;
        const eb = i === segs.length - 1 ? 0 : 0.08;
        const a = sub(s.a, mul(s.d, ea));
        const b = add(s.b, mul(s.d, eb));
        P.beam('ext', [a.x, (base + H - 0.05) / 2, a.y], [b.x, (base + H - 0.05) / 2, b.y], 0.16, H - 0.05 - base, { top: true, bottom: true });
        const ca = sub(s.a, mul(s.d, i === 0 ? 0 : 0.11));
        const cb = add(s.b, mul(s.d, i === segs.length - 1 ? 0 : 0.11));
        P.beam('coping', [ca.x, H - 0.025, ca.y], [cb.x, H - 0.025, cb.y], 0.22, 0.05);
      }
      return;
    }
  }
}

/** One glass pane between plan points p and q, with greenish edges. */
function glassPane(P: Parts, p: Vec2, q: Vec2, y0: number, y1: number, t: number): void {
  const d = unit(p, q);
  const n = perp(d);
  const h = t / 2;
  const A = (s: Vec2, side: number, y: number): V3 => [s.x + n.x * h * side, y, s.y + n.y * h * side];
  const L = dist(p, q);
  for (const side of [1, -1]) {
    P.quad('glass', A(p, side, y0), A(q, side, y0), A(q, side, y1), A(p, side, y1), [n.x * side, 0, n.y * side], [
      [0, y0],
      [L, y0],
      [L, y1],
      [0, y1],
    ]);
  }
  const e: [UV, UV, UV, UV] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  P.quad('glassEdge', A(p, 1, y1), A(q, 1, y1), A(q, -1, y1), A(p, -1, y1), [0, 1, 0], e);
  P.quad('glassEdge', A(p, 1, y0), A(p, -1, y0), A(p, -1, y1), A(p, 1, y1), [-d.x, 0, -d.y], e);
  P.quad('glassEdge', A(q, 1, y0), A(q, -1, y0), A(q, -1, y1), A(q, 1, y1), [d.x, 0, d.y], e);
}

/** Slab, floor and what holds it up. */
function buildSlab(P: Parts, shape: BalconyShape, look: BalconyLook, ctx: BalconyContext, rand: () => number): void {
  const { poly, free, frame } = shape;
  const T = SLAB_T[look.slab] ?? 0.18;
  const floorKey = `f:${look.floor}`;
  const isFree = (i: number) => free[i];
  // (a built parapet covers the edge itself)
  const edge = look.railing === 'parapet' ? () => false : isFree;
  switch (look.slab) {
    case 'concrete': {
      P.face(floorKey, poly, 0.004, true);
      P.sides('slab', poly, -T, 0.004, edge);
      P.face('under', poly, -T, false);
      // drip groove a few centimetres in from the edge, under the slab
      for (const chain of railingChains(shape, 0.035)) {
        for (let i = 0; i + 1 < chain.length; i++) {
          const a = chain[i];
          const b = chain[i + 1];
          const d = unit(a, b);
          const n = perp(d);
          const w = 0.008;
          const y = -T - 0.002;
          P.quad('groove', [a.x - n.x * w, y, a.y - n.y * w], [b.x - n.x * w, y, b.y - n.y * w], [b.x + n.x * w, y, b.y + n.y * w], [a.x + n.x * w, y, a.y + n.y * w], [0, -1, 0], [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ]);
        }
      }
      return;
    }
    case 'terrace': {
      P.face(floorKey, poly, 0.004, true);
      P.sides('ext', poly, -0.2, 0.004, edge);
      // a cornice band where the terrace meets the façade below
      const band = offsetOutline(shape, 0.035);
      P.sides('coping', band, -T, -0.2, isFree);
      P.face('coping', band, -0.2, true);
      P.face('under', band, -T + 0.02, false);
      return;
    }
    case 'stone': {
      const top = offsetOutline(shape, 0.04);
      const low = offsetOutline(shape, 0.018);
      P.face('stone', top, 0.0, true);
      P.face(floorKey, offsetOutline(shape, -0.06), 0.004, true);
      P.sides('stone', top, -0.045, 0, isFree);
      P.face('stone', top, -0.045, false);
      P.sides('stone', poly, -0.12, -0.045, isFree);
      P.sides('stone', low, -T, -0.12, isFree);
      P.face('stone', low, -0.12, false);
      P.face('stone', low, -T, false);
      if (look.supports === 'corbels') {
        const reach = Math.min(0.75, shape.depth - 0.12);
        const n = Math.max(2, Math.round((shape.u1 - shape.u0) / 1.0) + 1);
        for (let k = 0; k < n; k++) {
          const u = shape.u0 + 0.18 + ((shape.u1 - shape.u0 - 0.36) * k) / (n - 1);
          const at = add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half));
          corbel(P, at, frame.dir, frame.out, reach, T, 0.16);
        }
      }
      return;
    }
    case 'ledge': {
      P.face(floorKey, poly, 0, true);
      P.sides('stone', poly, -T, 0, isFree);
      P.face('stone', poly, -T, false);
      const reach = Math.max(0.12, shape.depth - 0.06);
      for (const u of [shape.u0 + 0.15, shape.u1 - 0.15]) {
        const at = add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half));
        corbel(P, at, frame.dir, frame.out, reach, T, 0.1, 0.22);
      }
      return;
    }
    case 'wood': {
      const deck = `wood:${look.color}`;
      P.face(floorKey, poly, 0.004, true);
      P.sides(deck, poly, -0.035, 0.004, edge);
      P.face(deck, poly, -0.035, false);
      // rim joists along the open sides
      for (const chain of railingChains(shape, 0.02)) {
        for (let i = 0; i + 1 < chain.length; i++) P.rail(deck, chain[i], chain[i + 1], -T, -0.035, 0.04, i === 0 ? 0 : 0.02);
      }
      // joists under the deck, out from the wall
      const pieces = [{ a: frame.wall.a, dir: frame.dir, out: frame.out, half: frame.half, u0: shape.u0, u1: shape.u1 }];
      for (const pc of pieces) {
        for (let u = pc.u0 + 0.2; u < pc.u1 - 0.1; u += 0.4) {
          const a = add(add(pc.a, mul(pc.dir, u)), mul(pc.out, pc.half));
          const b = add(a, mul(pc.out, shape.depth - 0.04));
          P.rail(deck, a, b, -T + 0.01, -0.035, 0.05, 0);
        }
      }
      // supports: knee braces from the wall, or posts down to the ground on the ground floor
      const posts = look.supports === 'posts' || ctx.elevation < 0.8;
      if (posts) {
        for (const chain of railingChains(shape, 0.08)) {
          const inner = chain.slice(1, -1);
          const extra: Vec2[] = [];
          for (let i = 0; i + 1 < chain.length; i++) extra.push(...between(chain[i], chain[i + 1], 1.9, 0.2).filter(() => i > 0 && i < chain.length - 2));
          for (const p of [...inner, ...extra]) P.post(deck, p, -ctx.elevation - 0.05, -0.035, 0.11);
        }
      } else {
        const n = Math.max(2, Math.ceil((shape.u1 - shape.u0) / 1.6) + 1);
        const reach = shape.depth - 0.12;
        const drop = Math.min(1.0, reach * 0.9);
        for (let k = 0; k < n; k++) {
          const u = shape.u0 + 0.12 + ((shape.u1 - shape.u0 - 0.24) * k) / (n - 1);
          const w = add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half));
          const tip = add(w, mul(frame.out, reach));
          P.post(deck, add(w, mul(frame.out, 0.03)), -T - drop - 0.12, -T + 0.01, 0.1, frame.dir, 0.06);
          P.beam(deck, [w.x + frame.out.x * 0.05, -T - drop, w.y + frame.out.y * 0.05], [tip.x, -T + 0.02, tip.y], 0.08, 0.08);
          P.rail(deck, add(w, mul(frame.out, 0.04)), tip, -T - 0.04, -T + 0.01, 0.08, 0);
        }
      }
      void rand;
      return;
    }
  }
}

/** A console bracket under a slab: `reach` out from the wall, `T` = slab thickness above it. */
function corbel(P: Parts, at: Vec2, along: Vec2, out: Vec2, reach: number, T: number, width: number, height = 0.42): void {
  const prof: [number, number][] = [[0, -T]];
  prof.push([reach, -T], [reach, -T - 0.05]);
  const steps = 8;
  for (let k = 1; k <= steps; k++) {
    const a = (k / steps) * (Math.PI / 2);
    prof.push([0.06 + (reach - 0.06) * Math.cos(a), -T - 0.05 - (height - 0.05) * Math.sin(a)]);
  }
  prof.push([0.06, -T - height - 0.05], [0, -T - height - 0.05]);
  P.extrude('stone', at, along, out, prof, width);
}

/** Planter boxes with shrubs and flowers. */
function buildPlanters(P: Parts, shape: BalconyShape, look: BalconyLook, rand: () => number): void {
  const spots = planterSpots(shape, look.railing);
  const body = look.railing === 'wood' ? `wood:${look.color}` : look.railing === 'ornate' ? 'clay:#b8674a' : 'paint:#5e6266';
  const greens = ['#4f7d3c', '#3f6b34', '#6c9445', '#57873f'];
  const blooms = ['#e85a7a', '#f2c84b', '#ffffff', '#c86dd7', '#ff8a4c'];
  for (const s of spots) {
    const d = { x: Math.cos(s.rotation), y: Math.sin(s.rotation) };
    const n = perp(d);
    const c = { x: s.x, y: s.y };
    P.obox(body, [c.x, PLANTER_HEIGHT / 2, c.y], [d.x, 0, d.y], UP, [n.x, 0, n.y], s.hw, PLANTER_HEIGHT / 2, s.hd);
    P.obox('soil', [c.x, PLANTER_HEIGHT - 0.03, c.y], [d.x, 0, d.y], UP, [n.x, 0, n.y], s.hw - 0.025, 0.012, s.hd - 0.025);
    const count = Math.max(3, Math.round(s.hw * 2 / 0.2));
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count - 0.5;
      const p = add(c, add(mul(d, t * (s.hw * 2 - 0.1)), mul(n, (rand() - 0.5) * 0.12)));
      const r = 0.1 + rand() * 0.07;
      P.blob(`leaf:${greens[Math.floor(rand() * greens.length)]}`, [p.x, PLANTER_HEIGHT + r * 0.7, p.y], [r, r * (0.9 + rand() * 0.5), r], rand);
      if (rand() < 0.75) {
        const col = blooms[Math.floor(rand() * blooms.length)];
        for (let f = 0; f < 3; f++) {
          const q = add(p, { x: (rand() - 0.5) * r * 1.4, y: (rand() - 0.5) * r * 1.4 });
          P.blob(`flower:${col}`, [q.x, PLANTER_HEIGHT + r * 1.35 + rand() * 0.04, q.y], [0.028, 0.022, 0.028], rand);
        }
      }
    }
  }
}

/** A canopy on posts or a pergola above the balcony. */
function buildCover(P: Parts, shape: BalconyShape, look: BalconyLook, ctx: BalconyContext): void {
  const top = ctx.canopy.height;
  const from = ctx.canopy.from;
  const wood = look.cover === 'pergola';
  const postKey = wood ? `wood:${look.railing === 'wood' ? look.color : '#7a5636'}` : look.railing === 'wood' ? `wood:${look.color}` : `metal:${look.railing === 'glass' || look.railing === 'parapet' ? '#3a3e43' : look.color}`;
  const beamH = wood ? 0.2 : 0.12;
  // posts at the outer corners of the open sides
  for (const chain of railingChains(shape, 0.1)) {
    const inner = chain.slice(1, -1);
    const extra: Vec2[] = [];
    for (let i = 1; i + 2 < chain.length; i++) extra.push(...between(chain[i], chain[i + 1], 3.2, 0.2));
    for (const p of [...inner, ...extra]) P.post(postKey, p, 0, top - beamH + 0.01, wood ? 0.12 : 0.08);
  }
  // the area covered: the outline grown a little past the open sides (clear of a roof eave)
  const pieces = coverPieces(shape, wood ? 0.18 : 0.12, from);
  if (!wood) {
    for (const poly of pieces) {
      P.face('membrane', poly, top, true);
      P.face('under', poly, top - beamH, false);
      P.sides('slab', poly, top - beamH, top, () => true);
    }
    return;
  }
  const beam = `wood:#7a5636`;
  for (const chain of railingChains(shape, 0.1)) {
    for (let i = 0; i + 1 < chain.length; i++) P.rail(beam, chain[i], chain[i + 1], top - 0.2, top - 0.02, 0.09, i === 0 || i === chain.length - 2 ? 0 : 0.1);
  }
  // rafters at right angles to the wall, laths across them
  for (const pc of coverFrames(shape, from)) {
    const along = dist(pc.s0p, pc.s1p);
    for (let s = 0.05; s <= along - 0.05 + 1e-6; s += 0.45) {
      const a = add(pc.s0p, mul(pc.dir, s));
      const b = add(a, mul(pc.out, pc.reach + 0.18));
      P.rail(beam, add(a, mul(pc.out, pc.start)), b, top - 0.02, top + 0.14, 0.05, 0);
    }
    for (let v = pc.start + 0.15; v <= pc.reach + 0.1; v += 0.3) {
      P.rail(beam, add(pc.s0p, mul(pc.out, v)), add(pc.s1p, mul(pc.out, v)), top + 0.14, top + 0.185, 0.045, 0.1);
    }
    if (pc.start < 0.01) P.rail(beam, pc.s0p, pc.s1p, top - 0.05, top + 0.12, 0.08, 0);
  }
}

interface CoverFrame {
  /** the piece's edge on the wall face (from s0 to s1) */
  s0p: Vec2;
  s1p: Vec2;
  dir: Vec2;
  out: Vec2;
  /** how far out it reaches (the balcony depth) and where the cover starts */
  reach: number;
  start: number;
}

/** The rectangles of a balcony in their own wall frames (main part, corner leg). */
function coverFrames(shape: BalconyShape, from: number): CoverFrame[] {
  const { frame, u0, u1, depth, wrap } = shape;
  const F = (u: number, v: number) => add(add(frame.wall.a, mul(frame.dir, u)), mul(frame.out, frame.half + v));
  const out: CoverFrame[] = [];
  const endB = wrap?.end === 'b' ? from : 0;
  const endA = wrap?.end === 'a' ? from : 0;
  out.push({ s0p: F(u0 - endA, 0), s1p: F(u1 + endB, 0), dir: frame.dir, out: frame.out, reach: depth, start: from });
  if (wrap) {
    const c = wrap.corner;
    const G = (s: number, v: number) => add(add(c.point, mul(c.leg, s)), mul(c.legOut, v));
    const a = G(-depth, 0);
    const b = G(wrap.length, 0);
    out.push({ s0p: a, s1p: b, dir: unit(a, b), out: c.legOut, reach: depth, start: from });
  }
  return out;
}

function coverPieces(shape: BalconyShape, grow: number, from: number): Vec2[][] {
  return coverFrames(shape, from).map((pc, i) => {
    const freeStart = i === 0 ? !(shape.wrap?.end === 'a') : shape.wrap?.end === 'a';
    const freeEnd = i === 0 ? !(shape.wrap?.end === 'b') : shape.wrap?.end === 'b';
    const a = sub(pc.s0p, mul(pc.dir, freeStart ? grow : 0));
    const b = add(pc.s1p, mul(pc.dir, freeEnd ? grow : 0));
    const v0 = pc.start;
    const v1 = pc.reach + grow;
    const poly = [add(a, mul(pc.out, v0)), add(b, mul(pc.out, v0)), add(b, mul(pc.out, v1)), add(a, mul(pc.out, v1))];
    const area = poly.reduce((acc, p, k) => acc + p.x * poly[(k + 1) % 4].y - poly[(k + 1) % 4].x * p.y, 0);
    return area < 0 ? poly.reverse() : poly;
  });
}

/** The 3D object of one balcony (level-local coordinates). */
export function buildBalcony(shape: BalconyShape, ctx: BalconyContext, exterior: string): THREE.Group {
  const look = balconyLook(shape.balcony);
  const P = new Parts();
  let seed = 7;
  for (const ch of shape.balcony.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = rng(seed);
  buildSlab(P, shape, look, ctx, rand);
  const inset = look.railing === 'parapet' ? 0.08 : look.railing === 'glass' ? 0.06 : look.railing === 'wood' ? 0.07 : 0.05;
  // a built parapet also covers the slab's edge
  const base = look.railing === 'parapet' ? -(look.slab === 'terrace' ? 0.2 : (SLAB_T[look.slab] ?? 0.18)) : 0;
  for (const chain of railingChains(shape, inset)) buildRailing(P, chain, look, base, rand);
  if (look.planters && look.walkable) buildPlanters(P, shape, look, rand);
  if (look.cover !== 'none' && look.walkable && !ctx.low) buildCover(P, shape, look, ctx);
  const g = P.build((key) => materialFor(key, exterior));
  g.name = `balcony:${shape.balcony.id}`;
  g.userData.balconyId = shape.balcony.id;
  return g;
}

/** Where a balcony's cover may go on this level: under the ceiling line, or clear of a pitched roof's eave. */
export function canopyFor(building: Building, index: number): BalconyContext['canopy'] {
  const lvl = building.levels[index];
  const H = lvl.height;
  const top = index === building.levels.length - 1;
  const roof = building.roof;
  const pitched = top && roof.type !== 'flat' && roof.type !== 'none' && !!roofPlan(lvl);
  if (!pitched) return { height: H - 0.06, from: 0 };
  const pitch = THREE.MathUtils.degToRad(Math.max(5, Math.min(60, roof.pitch ?? 30)));
  const tan = Math.tan(roof.type === 'shed' ? pitch * 0.5 : pitch);
  const over = Math.max(0, roof.overhang ?? 0.45);
  // the underside of the eave where it ends (the roof slab is 0.14 thick)
  const eaveBottom = H - over * tan - 0.14;
  if (eaveBottom - 0.04 >= 2.34) return { height: Math.min(H - 0.06, eaveBottom - 0.04), from: 0 };
  return { height: Math.max(2.2, Math.min(H - 0.06, eaveBottom - 0.03)), from: over + 0.04 };
}

// ---- per level ----------------------------------------------------------------------------------

const sameKey = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The balconies of one level of a building view (rebuilt when they, the walls or the roof change). */
export class BalconyLayer {
  readonly group = new THREE.Group();
  /** balcony id → its object */
  readonly objects = new Map<string, THREE.Object3D>();
  private key: unknown[] = [];

  constructor(private readonly batchId: string) {
    this.group.name = 'balconies';
  }

  /** Returns true when something was (re)built. */
  sync(building: Building, index: number, low: boolean): boolean {
    const level = building.levels[index];
    const top = index === building.levels.length - 1;
    const roof = building.roof;
    const key: unknown[] = [
      level.balconies,
      level.walls,
      level.height,
      building.exterior,
      low,
      levelElevation(building, index),
      top,
      top ? `${roof.type}|${roof.pitch}|${roof.overhang}` : '',
    ];
    if (sameKey(key, this.key)) return false;
    this.key = key;
    if (!level.balconies?.length && !this.objects.size) return false;
    this.clear();
    if (!level.balconies?.length) return true;
    const ctx: BalconyContext = { elevation: levelElevation(building, index), levelHeight: level.height, canopy: canopyFor(building, index), low };
    for (const shape of levelBalconyShapes(level).values()) {
      if (!shape) continue;
      try {
        const obj = buildBalcony(shape, ctx, building.exterior);
        this.group.add(obj);
        this.objects.set(shape.balcony.id, obj);
      } catch (err) {
        console.error('balcony build failed', err);
      }
    }
    itemBatches.current?.add(this.batchId, this.group);
    return true;
  }

  clear(): void {
    itemBatches.current?.remove(this.batchId);
    for (const obj of this.objects.values()) {
      obj.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.group.remove(obj);
    }
    this.objects.clear();
  }

  dispose(): void {
    this.clear();
    this.key = [];
  }
}

/** A small scene for the style picker: a piece of house with the balcony on its front wall. */
export function buildBalconyPreview(style: string, buildArch: (level: Level, building: Building) => THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  const t = 0.25;
  const w = (ax: number, ay: number, bx: number, by: number) => ({ id: `pw${ax}${ay}${bx}${by}`, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: t });
  const walls = [w(-2.4, -2.2, 1.6, -2.2), w(1.6, -2.2, 1.6, 0), w(1.6, 0, -2.4, 0), w(-2.4, 0, -2.4, -2.2)];
  const front = walls[2];
  const wrap = style === 'wrap';
  const juliet = style === 'juliet';
  const terrace = style === 'terrace';
  const level: Level = {
    id: 'preview',
    name: '',
    height: 2.7,
    walls,
    openings: [
      { id: 'pd', wallId: front.id, type: 'door', style: juliet ? 'door-french' : 'door-sliding-glass', offset: wrap ? 1.6 : 2.0, width: juliet ? 1.3 : 2.0, height: 2.15, sill: 0 },
    ],
    furniture: [],
    roomStyles: [],
    balconies: [
      {
        id: 'preview',
        wallId: front.id,
        style,
        offset: wrap ? 1.5 : 2.0,
        width: wrap ? 3.0 : juliet ? 1.5 : terrace ? 3.6 : 3.2,
        depth: juliet ? 0.32 : terrace ? 1.9 : 1.5,
        ...(wrap ? { wrap: { end: 'a' as const, length: 1.8 } } : {}),
      },
    ],
  };
  const building = { exterior: 'stucco-white', defaultFloor: 'oak-planks', defaultWall: 'paint:#f4f1ea', roof: { type: 'flat', finish: 'roof-gravel' }, levels: [level] } as unknown as Building;
  g.add(buildArch(level, building));
  const shape = levelBalconyShapes(level).get('preview');
  if (shape) g.add(buildBalcony(shape, { elevation: 3, levelHeight: 2.7, canopy: { height: 2.62, from: 0 }, low: false }, building.exterior));
  return g;
}
