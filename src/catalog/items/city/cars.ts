import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import type { Bucket, CityMesh, V3 } from './cityGeo';
import { CB, rgb } from './cityFacade';
import { CM, FAR } from './cityMaterials';

type Colors = Record<string, string>;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A flat quad a-b-c-d with its normal computed from the corners, turned towards `out`. */
function face(m: CityMesh, b: Bucket, a: V3, bb: V3, c: V3, d: V3, out: V3): void {
  let n = cross(sub(bb, a), sub(d, a));
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  n = [n[0] / l, n[1] / l, n[2] / l];
  if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = [-n[0], -n[1], -n[2]];
  m.quad(b, a, bb, c, d, n, [
    [a[2], a[1]],
    [bb[2], bb[1]],
    [c[2], c[1]],
    [d[2], d[1]],
  ]);
}

/**
 * A parked car (`city-car`): a light decorative model for car parks and kerbs – a few hundred triangles,
 * one shared paint material for every colour (vertex colours), so a car park full of them costs a handful
 * of draw calls. The proportions pick the body: tall = SUV, short = hatchback, else a sedan. Front +Z.
 * (Drivable cars are the vehicle catalog items; the zone filler mixes a few of those in.)
 */
export function buildParkedCar(id: string, s: ItemSize, c: Colors): THREE.Group {
  const { w, d, h } = s;
  const hw = w / 2;
  const hl = d / 2;
  const suv = h >= 1.62;
  const hatch = !suv && d < 4.2;
  const cb = new CB(`${id}|${w}|${d}|${h}|${c.body}`);
  const m = cb.m;
  const paint = m.bucket(CM.paint(), { attrs: { color: 3 }, fill: { color: rgb(c.body) }, tag: c.body });
  const glass = cb.mat(CM.metal('#151b21', 0.08, 0.8));
  const trim = cb.mat(CM.matte('#1c1d1f', 0.6), false);
  const tyre = cb.mat(CM.matte('#141414', 0.92), false);
  const rim = cb.mat(CM.metal('#a4a7ab', 0.32, 0.85), false);
  const head = cb.mat(CM.matte('#ecebe4', 0.2), false);
  const tail = cb.mat(CM.matte('#9a1713', 0.3), false);
  const plate = cb.mat(CM.matte('#f0efe6', 0.5), false);

  const r = Math.min(0.37, h * 0.21);
  const yLow = r * 0.62;
  const yb = h * (suv ? 0.58 : 0.54);
  const ax = hl - Math.min(0.98, d * 0.205);

  // lower body, bumpers, lights, plates
  m.box(paint, -hw + 0.03, yLow, -hl + 0.12, hw - 0.03, yb, hl - 0.12, 'bottom');
  for (const sz of [1, -1]) {
    const z0 = sz * (hl - 0.15);
    const z1 = sz * (hl - 0.012);
    m.box(trim, -hw + 0.08, yLow - 0.05, Math.min(z0, z1), hw - 0.08, yLow + 0.24, Math.max(z0, z1), 'bottom');
    const zl = sz * (hl - 0.115);
    for (const sx of [-1, 1]) {
      const x0 = sx * (hw - 0.12);
      const x1 = sx * (hw - 0.5);
      m.box(sz > 0 ? head : tail, Math.min(x0, x1), yb - 0.17, Math.min(zl, zl + sz * 0.012), Math.max(x0, x1), yb - 0.05, Math.max(zl, zl + sz * 0.012));
    }
    m.box(plate, -0.26, yLow + 0.04, Math.min(z1, sz * hl), 0.26, yLow + 0.16, Math.max(z1, sz * hl));
  }

  // cabin: windscreen, rear window, side windows with paint pillars, roof
  const cwb = hw - 0.06;
  const cwt = hw - (suv ? 0.13 : 0.22);
  const zf0 = suv ? hl * 0.5 : hl * 0.36;
  const zf1 = suv ? hl * 0.26 : hl * 0.02;
  const zr1 = suv ? -hl * 0.86 : hatch ? -hl * 0.68 : -hl * 0.46;
  const zr0 = suv ? -hl * 0.92 : hatch ? -hl * 0.86 : -hl * 0.66;
  face(m, glass, [-cwb, yb, zf0], [cwb, yb, zf0], [cwt, h, zf1], [-cwt, h, zf1], [0, 0.5, 1]);
  face(m, glass, [-cwb, yb, zr0], [cwb, yb, zr0], [cwt, h, zr1], [-cwt, h, zr1], [0, 0.5, -1]);
  face(m, paint, [-cwt, h, zr1], [cwt, h, zr1], [cwt, h, zf1], [-cwt, h, zf1], [0, 1, 0]);
  for (const sx of [-1, 1]) {
    const A: V3 = [sx * cwb, yb, zr0];
    const B: V3 = [sx * cwb, yb, zf0];
    const C: V3 = [sx * cwt, h, zf1];
    const D: V3 = [sx * cwt, h, zr1];
    face(m, glass, A, B, C, D, [sx, 0, 0]);
    const o = (p: V3, dz: number): V3 => [p[0] + sx * 0.006, p[1], p[2] + dz];
    face(m, paint, o(B, 0), o(B, -0.16), o(C, -0.12), o(C, 0), [sx, 0, 0]);
    face(m, paint, o(A, 0), o(A, 0.24), o(D, 0.18), o(D, 0), [sx, 0, 0]);
    const zm = (zf1 + zr1) / 2 + (suv ? 0 : 0.05);
    face(m, paint, o([sx * cwb, yb, zm - 0.06], 0), o([sx * cwb, yb, zm + 0.06], 0), o([sx * cwt, h, zm + 0.05], 0), o([sx * cwt, h, zm - 0.05], 0), [sx, 0, 0]);
    // a door mirror
    m.box(paint, Math.min(sx * (hw - 0.14), sx * hw), yb + 0.04, zf0 - 0.2, Math.max(sx * (hw - 0.14), sx * hw), yb + 0.15, zf0 - 0.08);
  }
  if (suv) m.box(trim, -cwt + 0.08, h - 0.04, zr1 + 0.15, cwt - 0.08, h, zf1 - 0.15, 'bottom');

  // wheels
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      m.cylX(tyre, sx * (hw - 0.12), r, sz * ax, r, 0.22, 10);
      m.cylX(rim, sx * (hw - 0.016), r, sz * ax, r * 0.58, 0.012, 8);
    }
  }

  // far: a body box and a darker cabin
  cb.farBox(-hw + 0.03, hw - 0.03, -hl + 0.05, hl - 0.05, yLow * 0.5, yb, c.body, FAR.blank);
  cb.farBox(-cwt, cwt, zr0, zf0, yb, h, c.body, FAR.dark);
  return cb.toObject('city-car', 70);
}

/** The car seen from above. */
export function drawParkedCar(ctx: CanvasRenderingContext2D, s: ItemSize, c: Colors): void {
  const { w, d } = s;
  const suv = s.h >= 1.62;
  ctx.fillStyle = c.body;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 0.04;
  ctx.fillRect(-w / 2, -d / 2, w, d);
  ctx.strokeRect(-w / 2, -d / 2, w, d);
  ctx.fillStyle = 'rgba(25, 32, 40, 0.75)';
  // the cabin (plan y is local z: the front is at +y)
  const zf = suv ? d * 0.25 : d * 0.18;
  const zr = suv ? -d * 0.46 : d < 4.2 ? -d * 0.42 : -d * 0.3;
  ctx.fillRect(-w / 2 + 0.18, zr, w - 0.36, zf - zr);
}
