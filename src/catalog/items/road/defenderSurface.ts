/**
 * Surface-following detail for the Defender: points on the front face, the tail and the body sides of the
 * loft (with the corner rounding and the end sweep), and meshes laid on them (filled outlines, bands between
 * outlines at different heights above the skin, seams). Pure geometry.
 */
import * as THREE from 'three';
import { ROUND, halfWidth, skinX, sweep } from './defenderBody';
import { F, SIDE, T } from './defenderSpec';

type UV = [number, number];

export interface Surface {
  /** point on the skin for (u, v) */
  at(u: number, v: number): THREE.Vector3;
  /** rough outward direction (orients normals and triangles) */
  out: THREE.Vector3;
}

const { fz: FZ, fx: FX, rz: RZ, rx: RX } = ROUND;

/** the front face, u = x, v = y (wraps round the plan-view corners towards the sides) */
export const front: Surface = {
  at(x, y) {
    const w = Math.abs(x);
    let z = F;
    const wf = halfWidth(F);
    if (w > wf) {
      const q = 1 - Math.min(1, (SIDE - Math.min(w, SIDE)) / FX);
      z = F - FZ + FZ * Math.sqrt(Math.max(0, 1 - q * q));
    }
    return new THREE.Vector3(x, y, sweep(x, y, z));
  },
  out: new THREE.Vector3(0, 0, 1),
};

/** the tail, u = x, v = y */
export const rear: Surface = {
  at(x, y) {
    const w = Math.abs(x);
    let z = T;
    const wr = halfWidth(T);
    if (w > wr) {
      const q = 1 - Math.min(1, (SIDE - Math.min(w, SIDE)) / RX);
      z = T + RZ - RZ * Math.sqrt(Math.max(0, 1 - q * q));
    }
    return new THREE.Vector3(x, y, sweep(x, y, z));
  },
  out: new THREE.Vector3(0, 0, -1),
};

/** a body side, u = z, v = y (s = +1: the +X side) */
export function side(s: 1 | -1): Surface {
  return {
    at(z, y) {
      const x = s * skinX(z, y);
      return new THREE.Vector3(x, y, sweep(x, y, z));
    },
    out: new THREE.Vector3(s, 0, 0),
  };
}

/** the bonnet / roof seen from above, u = x, v = z, at the height `h(x, z)` */
export function above(h: (x: number, z: number) => number): Surface {
  return { at: (x, z) => new THREE.Vector3(x, h(x, z), z), out: new THREE.Vector3(0, 1, 0) };
}

function normalAt(s: Surface, u: number, v: number): THREE.Vector3 {
  const e = 2e-3;
  const du = s.at(u + e, v).sub(s.at(u - e, v));
  const dv = s.at(u, v + e).sub(s.at(u, v - e));
  const n = du.cross(dv);
  if (n.lengthSq() < 1e-14) return s.out.clone();
  n.normalize();
  if (n.dot(s.out) < 0) n.negate();
  return n;
}

/** point (u, v) lifted `off` above the skin */
export function lift(s: Surface, u: number, v: number, off: number): THREE.Vector3 {
  return s.at(u, v).addScaledVector(normalAt(s, u, v), off);
}

class Builder {
  pos: number[] = [];
  idx: number[] = [];
  nrm: THREE.Vector3[] = [];
  constructor(private s: Surface) {}
  v(u: number, v: number, off: number) {
    const n = normalAt(this.s, u, v);
    const p = this.s.at(u, v).addScaledVector(n, off);
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n);
    return this.pos.length / 3 - 1;
  }
  /** triangle facing away from the skin (`outward`) or into it */
  tri(a: number, b: number, c: number, outward = true) {
    const P = (i: number) => new THREE.Vector3(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
    const pa = P(a);
    const n = P(b).sub(pa).cross(P(c).sub(pa));
    const ref = this.nrm[a].clone().add(this.nrm[b]).add(this.nrm[c]);
    if ((n.dot(ref) < 0) === outward) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number, outward = true) {
    this.tri(a, b, c, outward);
    this.tri(a, c, d, outward);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.pos.length / 3 * 2), 2));
    return g;
  }
}

/** a filled convex outline lifted `off` above the skin (fan of rings towards `center`) */
export function fill(s: Surface, loop: UV[], off: number, rings = 4, center?: UV): THREE.BufferGeometry {
  const b = new Builder(s);
  const c = center ?? (loop.reduce((a, p) => [a[0] + p[0] / loop.length, a[1] + p[1] / loop.length], [0, 0]) as UV);
  const mid = b.v(c[0], c[1], off);
  let prev: number[] = [];
  for (let r = 1; r <= rings; r++) {
    const f = r / rings;
    const row = loop.map(([u, v]) => b.v(c[0] + (u - c[0]) * f, c[1] + (v - c[1]) * f, off));
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length;
      if (r === 1) b.tri(mid, row[i], row[j]);
      else b.quad(prev[i], row[i], row[j], prev[j]);
    }
    prev = row;
  }
  return b.geo();
}

/**
 * Strips between consecutive outlines (same point count), each lifted by its own `off`: bezels, flares,
 * lips and walls. `closed` joins the last point to the first. `outward` = false faces the strip inwards.
 */
export function band(s: Surface, loops: Array<{ pts: UV[]; off: number }>, closed = true, outward = true): THREE.BufferGeometry {
  const b = new Builder(s);
  const rows = loops.map((l) => l.pts.map(([u, v]) => b.v(u, v, l.off)));
  const n = loops[0].pts.length;
  for (let k = 0; k < rows.length - 1; k++)
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      b.quad(rows[k][i], rows[k + 1][i], rows[k + 1][j], rows[k][j], outward);
    }
  return b.geo();
}

/** a thin strip of width `w` along a polyline (panel gaps, trim lines) */
export function seam(s: Surface, line: UV[], w: number, off = 0.0012): THREE.BufferGeometry {
  const a: UV[] = [],
    c: UV[] = [];
  line.forEach((p, i) => {
    const q = line[Math.min(line.length - 1, i + 1)],
      o = line[Math.max(0, i - 1)];
    const du = q[0] - o[0],
      dv = q[1] - o[1];
    const l = Math.hypot(du, dv) || 1;
    a.push([p[0] - (dv / l) * (w / 2), p[1] + (du / l) * (w / 2)]);
    c.push([p[0] + (dv / l) * (w / 2), p[1] - (du / l) * (w / 2)]);
  });
  return band(
    s,
    [
      { pts: a, off },
      { pts: c, off },
    ],
    false,
  );
}

/* ---------------------------------------------------------------- outlines in (u, v) */

/** rounded rectangle, counter-clockwise from the bottom right corner */
export function roundRect(u0: number, u1: number, v0: number, v1: number, r: number, n = 5): UV[] {
  const pts: UV[] = [];
  const corners: Array<[number, number, number]> = [
    [u1 - r, v0 + r, -Math.PI / 2],
    [u1 - r, v1 - r, 0],
    [u0 + r, v1 - r, Math.PI / 2],
    [u0 + r, v0 + r, Math.PI],
  ];
  for (const [cu, cv, a0] of corners)
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      pts.push([cu + r * Math.cos(a), cv + r * Math.sin(a)]);
    }
  return pts;
}

export function ellipse(cu: number, cv: number, ru: number, rv: number, n = 24): UV[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cu + ru * Math.cos(a), cv + rv * Math.sin(a)] as UV;
  });
}

/** `loop` scaled about its centre by (fu, fv) or grown by a margin (positive = outwards) */
export function grow(loop: UV[], m: number): UV[] {
  const c = loop.reduce((a, p) => [a[0] + p[0] / loop.length, a[1] + p[1] / loop.length], [0, 0]);
  return loop.map(([u, v]) => {
    const du = u - c[0],
      dv = v - c[1];
    const l = Math.hypot(du, dv) || 1;
    return [u + (du / l) * m, v + (dv / l) * m] as UV;
  });
}
