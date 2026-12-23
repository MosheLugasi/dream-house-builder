import * as THREE from 'three';

/**
 * Parts whose faces lie in one plane (slats glued on a door, a cooktop let into a counter) flicker: which of
 * the two the graphics card shows changes from pixel to pixel and with every step. When an item is baked,
 * the part that was added later comes out by a hair – far less than a millimetre on furniture – so that it
 * always is the one on top.
 */

/** a part: its bounds in the item's space and what it is made of */
export interface Part {
  box: THREE.Box3;
  material: unknown;
}

/** faces closer than this lie in one plane (m) */
const SAME = 2.5e-4;
/** how often one part may come to lie on another one that was raised itself */
const DEEPEST = 4;

/**
 * How far each of the six faces of every part has to come out (−x, −y, −z, +x, +y, +z per part), or null
 * when nothing touches. Two parts of one material may share a plane: that does not show.
 */
export function flushFaces(parts: readonly Part[]): Float32Array | null {
  const n = parts.length;
  if (n < 2) return null;
  const whole = new THREE.Box3();
  const b = new Float64Array(n * 6);
  parts.forEach(({ box }, i) => {
    whole.union(box);
    box.min.toArray(b, i * 6);
    box.max.toArray(b, i * 6 + 3);
  });
  const size = whole.max.distanceTo(whole.min);
  // (a ride is looked at from farther away than a chair)
  const step = Math.min(0.004, Math.max(0.0006, size / 4000));
  const most = DEEPEST * step;
  const out = new Float32Array(n * 6);
  let any = false;
  const at = new Float64Array(n);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let f = 0; f < 6; f++) {
    // from the inside out; those in one plane in the order they were added
    const sign = f < 3 ? -1 : 1;
    for (let i = 0; i < n; i++) at[i] = b[i * 6 + f] * sign;
    order.sort((p, q) => at[p] - at[q] || p - q);
    for (let from = 0, to = 1; from < n; from = to++) {
      while (to < n && at[order[to]] - at[order[to - 1]] < SAME) to++;
      if (to - from > 1) order.splice(from, to - from, ...order.slice(from, to).sort((p, q) => p - q));
    }
    const axis = f % 3;
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (let k = 1; k < n; k++) {
      const i = order[k];
      const o = i * 6;
      let by = 0;
      for (let l = k - 1; l >= 0; l--) {
        const j = order[l];
        const gap = at[i] - at[j];
        if (gap > most + SAME) break;
        const p = j * 6;
        const flat = gap < SAME;
        // (something close above a part that came out stays above it)
        const need = out[p + f] - gap + (flat ? step : Math.min(step, gap));
        if (need <= by + 1e-7 || (!flat && !out[p + f]) || parts[i].material === parts[j].material) continue;
        if (Math.min(b[o + 3 + u], b[p + 3 + u]) - Math.max(b[o + u], b[p + u]) < 1e-3) continue;
        if (Math.min(b[o + 3 + v], b[p + 3 + v]) - Math.max(b[o + v], b[p + v]) < 1e-3) continue;
        by = need;
      }
      if (by) {
        out[o + f] = Math.min(most, by);
        any = true;
      }
    }
  }
  return any ? out : null;
}

/** Note what is known about a new geometry without looking at its vertices: its half sizes around the origin. */
export function markSolid(g: THREE.BufferGeometry, x: number, y: number, z: number): void {
  const p = g.attributes.position.array;
  g.userData.solid = [x, y, z, p[0], p[1], p[2]];
}

const _box = new THREE.Box3();
const _n = new THREE.Vector3();

/** The bounds of a geometry placed with `m`; null when it is no flat-sided thing or stands askew. */
export function squareBounds(g: THREE.BufferGeometry, m: THREE.Matrix4): THREE.Box3 | null {
  const half = g.userData.solid as readonly number[] | undefined;
  const p = g.attributes.position?.array;
  // (not if somebody has moved its vertices since)
  if (half && p[0] === half[3] && p[1] === half[4] && p[2] === half[5]) {
    _box.max.set(half[0], half[1], half[2]);
    _box.min.set(-half[0], -half[1], -half[2]);
  } else if ((g.type === 'ExtrudeGeometry' || g.type === 'PlaneGeometry') && g.attributes.position.count < 3000) {
    if (!g.boundingBox) g.computeBoundingBox();
    _box.copy(g.boundingBox!);
  } else return null;
  const e = m.elements;
  for (let c = 0; c < 3; c++) {
    let used = 0;
    for (let r = 0; r < 3; r++) if (Math.abs(e[c * 4 + r]) > 1e-4) used++;
    if (used !== 1) return null;
  }
  return _box.clone().applyMatrix4(m);
}

const _stretch = new THREE.Matrix4();

/** Move the faces of a part out: `m` puts its geometry `g` into the item's space, `box` are its bounds there. */
export function bringOut(g: THREE.BufferGeometry, m: THREE.Matrix4, box: THREE.Box3, by: Float32Array, i: number): void {
  const e = _stretch.identity().elements;
  let any = false;
  for (let a = 0; a < 3; a++) {
    const lo = by[i * 6 + a];
    const hi = by[i * 6 + 3 + a];
    if (!lo && !hi) continue;
    const min = box.min.getComponent(a);
    const max = box.max.getComponent(a);
    if (max - min > 1e-6) {
      const s = (max - min + lo + hi) / (max - min);
      e[a * 5] = s;
      e[12 + a] = min - lo - min * s;
    } else {
      // (a picture: towards the side it faces)
      const facing = _n.fromBufferAttribute(g.attributes.normal as THREE.BufferAttribute, 0).transformDirection(m).getComponent(a);
      e[12 + a] = facing > 0 ? hi : -lo;
    }
    any = true;
  }
  if (any) m.premultiply(_stretch);
}
