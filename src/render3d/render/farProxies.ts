import { getFurniture } from '../../catalog';
import { placedSize } from '../../catalog/placed';
import type { FurnitureDef, ItemSize } from '../../catalog/types';
import { getGraph } from '../../model/graph';
import { levelElevation, toSite, type Building, type FurnitureItem } from '../../model/types';

/**
 * Light stand-ins for everything big enough to throw a shadow that is seen from afar: boxes for
 * buildings, hipped roofs, lumpy crowns on trunks for trees, thin posts for lamps. The far shadow map
 * (`FarShadow.ts`) draws them instead of the real models. Pure (no DOM, no three): lists of numbers.
 */

export type ProxyShape = 'box' | 'roof' | 'crown' | 'palm';
export const PROXY_SHAPES: readonly ProxyShape[] = ['box', 'roof', 'crown', 'palm'];

/**
 * One stand-in: the unit shape (footprint 1 × 1 round the origin, height 0…1; crowns are balls of
 * diameter 1 round the origin) scaled by w / h / d, turned by `rot` (plan angle) and moved to x / y / z.
 */
export interface Proxy {
  shape: ProxyShape;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rot: number;
}

/** how far boxes reach into the ground, m (their shadow then starts right at the wall) */
const SINK = 0.4;
/** boxes are drawn this much bigger, m: a lit line at the foot of a wall's shadow would show */
const GROW = 0.1;
/** things lower than this throw no shadow worth drawing from afar */
const MIN_HEIGHT = 1.4;

const TREE = /^(tree|tree-.+|olive-tree|palm-tree)$/;
const POLE = /lamp|flagpole|floodlight|sign|windsock|light-string|flag-/;
/** frames and nets: mostly air */
const SPARSE = /^(amuse-|pk-|race-arch|race-flag|stage-truss|bike-rack|crowd-barrier|farm-fence|basketball|football-goal|stadium-goal|swing|climbing|trampoline|patio-table|picnic|helideck|pitch-|plane-|heli-|boat-|fishing-pier|bicycle|kids-bike|kick-scooter|lake-reeds|corner-flag|city-gas-station)/;

function pushBox(out: Proxy[], x: number, y: number, z: number, w: number, h: number, d: number, rot: number): void {
  out.push({ shape: 'box', x, y: y - SINK, z, w: w + GROW, h: h + SINK, d: d + GROW, rot });
}

/** A tree of height `h` with a crown of radius `r`: trunk and crown (or fronds). */
export function treeProxies(out: Proxy[], kind: string, x: number, y: number, z: number, h: number, r: number, rot: number): void {
  if (kind.includes('palm')) {
    out.push({ shape: 'box', x, y: y - SINK, z, w: 0.34, h: h * 0.8 + SINK, d: 0.34, rot });
    out.push({ shape: 'palm', x, y: y + h * 0.8, z, w: r * 2, h: h * 0.3, d: r * 2, rot });
    return;
  }
  const slim = kind.includes('cypress');
  // (conifers with a high crown show more trunk; the crown is an ellipsoid)
  const from = slim ? 0.06 : kind.includes('pine') ? 0.42 : 0.3;
  const ch = h * (1 - from);
  out.push({ shape: 'crown', x, y: y + h * from + ch / 2, z, w: r * 2, h: ch, d: r * 2, rot });
  if (!slim) out.push({ shape: 'box', x, y: y - SINK, z, w: h * 0.05, h: h * (from + 0.15) + SINK, d: h * 0.05, rot });
}

/** `boxes`: the solid parts the built item publishes (`userData.anchors.boxes`), item-local. */
export function itemProxies(
  out: Proxy[],
  def: Pick<FurnitureDef, 'id' | 'category' | 'vehicle' | 'walkable' | 'mount'>,
  size: ItemSize,
  at: { x: number; y: number; z: number; rot: number },
  boxes?: ReadonlyArray<{ x: number; z: number; w: number; d: number; h: number }>,
): void {
  const { x, y, z, rot } = at;
  const id = def.id;
  if (def.walkable || (def.mount && def.mount !== 'floor')) return;
  if (TREE.test(id)) return treeProxies(out, id, x, y, z, size.h, (Math.max(size.w, size.d) / 2) * (id === 'tree-cypress' ? 1 : 1.15), rot);
  if (def.vehicle || id === 'city-car') {
    if (size.h < 1.2 || SPARSE.test(id)) return;
    pushBox(out, x, y + 0.25, z, size.w * 0.86, size.h * 0.6 - 0.25, size.d * 0.94, rot);
    pushBox(out, x, y + 0.5, z, size.w * 0.7, size.h - 0.5, size.d * 0.5, rot);
    return;
  }
  if (size.h < MIN_HEIGHT || SPARSE.test(id)) return;
  if (id === 'city-house') {
    const eave = Math.min(size.h - 1.2, Math.max(2.8, size.h - 2.65));
    pushBox(out, x, y, z, size.w - 0.9, eave, size.d - 0.9, rot);
    out.push({ shape: 'roof', x, y: y + eave - 0.1, z, w: size.w, h: size.h - eave, d: size.d, rot });
    return;
  }
  if (POLE.test(id) || Math.min(size.w, size.d) < 0.3) {
    if (Math.max(size.w, size.d) < 2.2 && size.h > 2) out.push({ shape: 'box', x, y: y - SINK, z, w: 0.16, h: size.h + SINK, d: 0.16, rot });
    if (id === 'city-billboard') pushBox(out, x, y + size.h * 0.4, z, size.w, size.h * 0.6, 0.4, rot);
    return;
  }
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  if (boxes?.length) {
    for (const b of boxes) if (b.h >= MIN_HEIGHT) pushBox(out, x + b.x * c - b.z * s, y, z + b.x * s + b.z * c, b.w, b.h, b.d, rot);
    return;
  }
  // (what stands in the open but has no published boxes: a little slimmer than its bounding box)
  pushBox(out, x, y, z, size.w * 0.9, size.h * 0.96, size.d * 0.9, rot);
}

/** A placed item; null `boxes`: none published. `floor` = height of the ground under it. */
export function placedProxies(out: Proxy[], item: FurnitureItem, floor: number, boxes?: Parameters<typeof itemProxies>[4]): void {
  const def = getFurniture(item.catalogId);
  if (!def) return;
  itemProxies(out, def, placedSize(def, item), { x: item.x, y: floor + item.elevation, z: item.y, rot: item.rotation }, boxes);
}

/** A building of the project: a box per room and storey, and a hipped roof over the whole of it. */
export function buildingProxies(out: Proxy[], b: Building): void {
  const n = b.levels.length;
  b.levels.forEach((lvl, i) => {
    const rooms = getGraph(lvl.walls).rooms;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const y = levelElevation(b, i);
    let area = 0;
    for (const r of rooms) {
      let rx0 = Infinity;
      let ry0 = Infinity;
      let rx1 = -Infinity;
      let ry1 = -Infinity;
      for (const p of r.polygon) {
        rx0 = Math.min(rx0, p.x);
        ry0 = Math.min(ry0, p.y);
        rx1 = Math.max(rx1, p.x);
        ry1 = Math.max(ry1, p.y);
      }
      const c = toSite(b, { x: (rx0 + rx1) / 2, y: (ry0 + ry1) / 2 });
      const top = y + lvl.height + 0.3;
      const from = i === 0 ? -SINK : y - 0.1;
      out.push({ shape: 'box', x: c.x, y: from, z: c.y, w: rx1 - rx0 + 0.3, h: top - from, d: ry1 - ry0 + 0.3, rot: b.rotation });
      area += (rx1 - rx0) * (ry1 - ry0);
      x0 = Math.min(x0, rx0);
      y0 = Math.min(y0, ry0);
      x1 = Math.max(x1, rx1);
      y1 = Math.max(y1, ry1);
    }
    if (i !== n - 1 || !rooms.length || b.roof.type === 'flat' || b.roof.type === 'none') return;
    // (an L-shaped house: its bounding box is mostly garden – no roof stand-in then)
    if (area < 0.8 * (x1 - x0) * (y1 - y0)) return;
    const o = b.roof.overhang ?? 0.4;
    const w = x1 - x0 + 2 * o;
    const d = y1 - y0 + 2 * o;
    const rise = Math.tan(((b.roof.pitch ?? 30) * Math.PI) / 180) * (Math.min(w, d) / 2);
    const c = toSite(b, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
    const turn = w >= d ? 0 : Math.PI / 2;
    out.push({ shape: 'roof', x: c.x, y: y + lvl.height + 0.1, z: c.y, w: Math.max(w, d), h: rise + 0.2, d: Math.min(w, d), rot: b.rotation + turn });
  });
}
