import { getFurniture, itemSize } from '../catalog';
import type { FurnitureDef } from '../catalog/types';
import { pointInPolygon } from './geom';
import { getGraph } from './graph';
import { balconyAt } from './balcony';
import { liftFloors, liftLayout, liftTopLevel } from './lift';
import type { Building, FurnitureItem, Level, Vec2 } from './types';

/**
 * Lifts placed in a building: which levels each spans, the openings their shafts cut into floors and
 * ceilings, and hints for the editor. (The pure geometry is in model/lift.ts.)
 */

/** The lift spec of a placed item (null for everything else). */
export function liftDef(item: Pick<FurnitureItem, 'catalogId'>): (FurnitureDef & { lift: NonNullable<FurnitureDef['lift']> }) | null {
  const def = getFurniture(item.catalogId);
  return def?.lift ? (def as FurnitureDef & { lift: NonNullable<FurnitureDef['lift']> }) : null;
}

/** A rectangle on the plan with a rotation (same shape as render3d's OrientedRect). */
export interface PlanRect {
  x: number;
  y: number;
  hw: number;
  hd: number;
  rotation: number;
}

/** Footprint of a placed lift on the plan. */
export function liftRect(item: FurnitureItem, def: FurnitureDef): PlanRect {
  const s = itemSize(def, item);
  return { x: item.x, y: item.y, hw: s.w / 2, hd: s.d / 2, rotation: item.rotation };
}

export interface PlacedLift {
  item: FurnitureItem;
  def: FurnitureDef;
  /** level it stands on and the top level it reaches */
  base: number;
  top: number;
}

/** Every lift of a building with the levels it spans. */
export function buildingLifts(levels: readonly Level[]): PlacedLift[] {
  const out: PlacedLift[] = [];
  levels.forEach((lvl, base) => {
    for (const item of lvl.furniture) {
      const def = liftDef(item);
      if (def) out.push({ item, def, base, top: liftTopLevel(base, levels.length, item.liftTop) });
    }
  });
  return out;
}

/** Lifts that pass through level `i` coming from a level below (drawn on its plan, cut into its floor). */
export function liftsArriving(levels: readonly Level[], i: number): PlacedLift[] {
  return buildingLifts(levels).filter((l) => l.base < i && i <= l.top);
}

/** Openings the lift shafts cut into level `i`'s floor and into its ceiling / the slab above it. */
export function liftHoles(levels: readonly Level[], i: number): { floor: PlanRect[]; ceiling: PlanRect[] } {
  const floor: PlanRect[] = [];
  const ceiling: PlanRect[] = [];
  for (const l of buildingLifts(levels)) {
    if (l.base < i && i <= l.top) floor.push(liftRect(l.item, l.def));
    if (l.base <= i && i < l.top) ceiling.push(liftRect(l.item, l.def));
  }
  return { floor, ceiling };
}

// ---- hints for the editor --------------------------------------------------------------------

const levelLabel = (i: number) => `קומה ${i}`;

/** clip the segment a→b (local frame) against |x| ≤ hw, |z| ≤ hd: does any part lie inside? */
function segmentHitsRect(a: Vec2, b: Vec2, hw: number, hd: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dz = b.y - a.y;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, a.x + hw) && clip(dx, hw - a.x) && clip(-dz, a.y + hd) && clip(dz, hd - a.y) && t1 - t0 > 1e-6;
}

function toRectLocal(r: PlanRect, p: Vec2): Vec2 {
  const c = Math.cos(r.rotation);
  const s = Math.sin(r.rotation);
  const dx = p.x - r.x;
  const dy = p.y - r.y;
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

function fromRectLocal(r: PlanRect, x: number, z: number): Vec2 {
  const c = Math.cos(r.rotation);
  const s = Math.sin(r.rotation);
  return { x: r.x + x * c - z * s, y: r.y + x * s + z * c };
}

function rectsOverlap(a: PlanRect, b: PlanRect, shrink = 0.03): boolean {
  // separating axis test on the 4 axes of two oriented rectangles
  const corners = (r: PlanRect) => [fromRectLocal(r, -r.hw, -r.hd), fromRectLocal(r, r.hw, -r.hd), fromRectLocal(r, r.hw, r.hd), fromRectLocal(r, -r.hw, r.hd)];
  const ca = corners({ ...a, hw: a.hw - shrink, hd: a.hd - shrink });
  const cb = corners({ ...b, hw: b.hw - shrink, hd: b.hd - shrink });
  for (const r of [a, b]) {
    for (const ang of [r.rotation, r.rotation + Math.PI / 2]) {
      const ax = Math.cos(ang);
      const ay = Math.sin(ang);
      const pa = ca.map((p) => p.x * ax + p.y * ay);
      const pb = cb.map((p) => p.x * ax + p.y * ay);
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
    }
  }
  return true;
}

/**
 * What is wrong with a lift placed on level `base` (Hebrew hints for the inspector and the plan),
 * empty when it is fine. The lift still works where it can; these only help the player fix it.
 */
export function liftProblems(b: Pick<Building, 'levels'>, base: number, item: FurnitureItem): string[] {
  const def = liftDef(item);
  if (!def) return [];
  const levels = b.levels;
  const out: string[] = [];
  if (levels.length < 2) return ['צריך לפחות שתי קומות: הוסיפו קומה בכפתור "+ קומה" והמעלית תגיע אליה'];
  if (base >= levels.length - 1) return ['המעלית עומדת בקומה העליונה: הניחו אותה בקומה שמתחת, והיא תעלה עד לכאן'];
  const rect = liftRect(item, def);
  const layout = liftLayout(def.lift.type, rect.hw * 2, rect.hd * 2);
  const floors = liftFloors(base, levels.length, item.liftTop);
  const stairs = (lvl: Level) =>
    lvl.furniture.filter((f) => getFurniture(f.catalogId)?.stair).map((f) => {
      const d = getFurniture(f.catalogId)!;
      return { x: f.x, y: f.y, hw: d.size.w / 2, hd: d.size.d / 2, rotation: f.rotation };
    });
  for (const i of floors) {
    const lvl = levels[i];
    const where = levelLabel(i);
    // a wall through the shaft
    const inWall = lvl.walls.some((w) => segmentHitsRect(toRectLocal(rect, w.a), toRectLocal(rect, w.b), rect.hw + w.thickness / 2 - 0.04, rect.hd + w.thickness / 2 - 0.04));
    if (inWall) out.push(`קיר עובר בתוך פיר המעלית (${where})`);
    // room to step out of the door
    else {
      const reach = 0.55;
      const door = lvl.walls.some((w) => {
        const a = toRectLocal(rect, w.a);
        const bb = toRectLocal(rect, w.b);
        // the strip in front of the door, as a rectangle centred on the door
        const cz = rect.hd + reach / 2;
        const sh = (p: Vec2) => ({ x: p.x, y: p.y - cz });
        return segmentHitsRect(sh(a), sh(bb), (layout.door.x1 - layout.door.x0) / 2 + w.thickness / 2, reach / 2 + w.thickness / 2 - 0.02);
      });
      if (door) out.push(`אין מספיק מקום מול דלת המעלית (${where})`);
    }
    // stairs in the way (standing here, or arriving from below)
    const st = [...stairs(lvl), ...(i > 0 ? stairs(levels[i - 1]) : [])];
    if (st.some((s) => rectsOverlap(s, rect))) out.push(`המעלית חוסמת את המדרגות (${where})`);
    // floor to stand on in front of the door on the upper floors
    if (i > base) {
      const spot = fromRectLocal(rect, 0, rect.hd + 0.4);
      const rooms = getGraph(lvl.walls).rooms.map((r) => r.polygon);
      if (!rooms.some((poly) => pointInPolygon(spot, poly)) && !balconyAt(lvl, spot)) out.push(`ב${where} אין רצפה מול דלת המעלית`);
    }
  }
  // other lifts sharing the space
  for (const other of buildingLifts(levels)) {
    if (other.item.id === item.id) continue;
    const shared = floors.some((i) => i >= other.base && i <= other.top);
    if (shared && rectsOverlap(liftRect(other.item, other.def), rect)) {
      out.push('שתי מעליות באותו מקום');
      break;
    }
  }
  return [...new Set(out)];
}
