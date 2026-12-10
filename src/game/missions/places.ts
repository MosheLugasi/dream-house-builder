import { getFurniture, itemSize } from '../../catalog';
import { FACE } from '../../model/templates';
import type { Project, Vec2 } from '../../model/types';
import { entranceOf } from '../minigames/delivery/logic';
import { installVenue, plotById, type Plot, type VenueBuilder } from '../minigames/plots';
import { SiteMap } from '../minigames/treasure/hunt';
import type { PlaceRef, SpotRule } from './types';

/**
 * Finding mission places on the site (pure: reads a project). The neighbourhood can be edited at any
 * time, so every lookup may fail: `resolvePlace` returns null for a place that is not there and the
 * runtime adapts (skips a house that is gone, counts fewer lamps…). Also: the mission buildings
 * (community centre and clinic) installed into plot 'n-mid' of the sample neighbourhood.
 */

export interface Place extends Vec2 {
  /** a short Hebrew label ("בית ספר", "מרכול"…) */
  label: string;
}

/** fallbacks when a building kind is missing: the clinic or the community centre may be any public building */
const SIMILAR: Record<string, string[]> = {
  community: ['library', 'school', 'cafe'],
  clinic: ['library', 'shop', 'cafe'],
  shop: ['cafe'],
  cafe: ['shop'],
  school: ['library'],
};

export function resolvePlace(project: Project, ref: PlaceRef): Place | null {
  switch (ref.kind) {
    case 'building': {
      const tryKinds = (kinds: string[], nth: number): Place | null => {
        const list = project.buildings.filter((b) => kinds.includes(b.kind ?? ''));
        const b = list[nth];
        if (!b) return null;
        const e = entranceOf(b);
        if (e) return { x: e.step.x + e.out.x * 0.8, y: e.step.y + e.out.y * 0.8, label: b.name };
        return { x: b.x, y: b.y, label: b.name };
      };
      const nth = ref.nth ?? 0;
      const direct = tryKinds(ref.of, nth);
      if (direct || nth > 0) return direct;
      // in the order of preference
      for (const k of ref.of)
        for (const s of SIMILAR[k] ?? []) {
          const alt = tryKinds([s], 0);
          if (alt) return alt;
        }
      return null;
    }
    case 'sign': {
      const s = project.site.props.find((f) => f.catalogId === `game-sign-${ref.game}`);
      if (!s) return null;
      // in front of the sign
      return { x: s.x - Math.sin(s.rotation) * 2.4, y: s.y + Math.cos(s.rotation) * 2.4, label: getFurniture(s.catalogId)?.name ?? '' };
    }
    case 'prop': {
      const list = project.site.props.filter((f) => ref.of.includes(f.catalogId));
      const f = list[ref.nth ?? 0];
      if (!f) return null;
      const def = getFurniture(f.catalogId);
      const d = def ? itemSize(def, f).d / 2 + 0.9 : 1;
      return { x: f.x - Math.sin(f.rotation) * d, y: f.y + Math.cos(f.rotation) * d, label: def?.name ?? '' };
    }
    case 'plot': {
      let plot: Plot | undefined;
      try {
        plot = plotById(ref.plot as Plot['id']);
      } catch {
        plot = undefined;
      }
      if (!plot) return null;
      return { x: plot.x0 + ref.x, y: plot.y0 + ref.y, label: '' };
    }
  }
}

/** somewhere to stand when nothing else is left: the first building's door, or the middle of the site */
export function anywhere(project: Project): Place {
  for (const b of project.buildings) {
    const e = entranceOf(b);
    if (e) return { x: e.step.x + e.out.x, y: e.step.y + e.out.y, label: b.name };
  }
  return { x: 0, y: 0, label: '' };
}

/** a small deterministic random (missions re-create the same spots after a reload) */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let s = h >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * `count` spots for a collect step: next to the nearest props of the rule's kinds (at least 4 m
 * apart), topped up with free ground around the place. Fewer spots only when the site is truly full.
 */
export function spotsFor(project: Project, rule: SpotRule, count: number, seed: string, map?: SiteMap): Vec2[] {
  const near = resolvePlace(project, rule.near) ?? anywhere(project);
  const out: Vec2[] = [];
  const spaced = (p: Vec2, gap: number) => out.every((o) => Math.hypot(o.x - p.x, o.y - p.y) >= gap);
  if (rule.props?.length) {
    const props = project.site.props
      .filter((f) => rule.props!.includes(f.catalogId))
      .map((f) => ({ f, d: Math.hypot(f.x - near.x, f.y - near.y) }))
      .filter((e) => e.d <= rule.radius * 2.5)
      .sort((a, b) => a.d - b.d || (a.f.id < b.f.id ? -1 : 1));
    for (const { f } of props) {
      if (out.length >= count) break;
      const def = getFurniture(f.catalogId);
      const r = def ? Math.max(itemSize(def, f).w, itemSize(def, f).d) / 2 + 0.8 : 1;
      // on the side towards the place (where people walk)
      const dx = near.x - f.x;
      const dy = near.y - f.y;
      const l = Math.hypot(dx, dy) || 1;
      const p = { x: f.x + (dx / l) * r, y: f.y + (dy / l) * r };
      if (spaced(p, 4)) out.push(p);
    }
  }
  if (out.length < count) {
    const m = map ?? new SiteMap(project);
    const rand = seeded(seed);
    for (let i = 0; i < 600 && out.length < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = 3 + Math.sqrt(rand()) * rule.radius;
      const p = { x: near.x + Math.cos(a) * r, y: near.y + Math.sin(a) * r };
      if ((i < 450 && !m.free(p)) || !spaced(p, i < 300 ? 5 : 2)) continue;
      out.push(p);
    }
  }
  return out;
}

// ---- the mission buildings -----------------------------------------------------------------------

/** plot-local points of plot 'n-mid' used by the missions (decorations of the party) */
export const PARTY_SPOTS: ReadonlyArray<[number, number]> = [
  [8, 34],
  [16, 36],
  [24, 37],
  [32, 36],
  [40, 34],
];

/**
 * The community centre (a library building renamed) with its party plaza, and the neighbourhood
 * clinic, in plot 'n-mid' (50 × 50 m north of the homes).
 */
export function buildMissionPlaces(v: VenueBuilder): void {
  const centre = v.building('library', 5, 20, 0, 'מרכז קהילתי');
  if (centre) centre.kind = 'community';
  const clinic = v.building('house-small', 33, 22, 0, 'מרפאת השכונה');
  if (clinic) {
    clinic.kind = 'clinic';
    clinic.exterior = 'stucco-white';
  }
  v.area(2, 30, 46, 42, 'pavers');
  v.area(22, 42, 26, 50, 'pavers');
  v.prop('flagpole', 3, 40, FACE.S, { colors: { flag: '#ff8fb1' } });
  v.prop('flagpole', 45, 40, FACE.S, { colors: { flag: '#4aa3df' } });
  for (const x of [10, 18, 30, 38]) v.prop('street-bench', x, 41.2, FACE.N);
  v.prop('drinking-fountain', 27.6, 31.4, FACE.S);
  v.prop('bus-stop', 47.5, 45, FACE.W);
  for (const [x, y] of [
    [2, 8],
    [24, 6],
    [46, 10],
    [28, 26],
    [47, 28],
  ] as const)
    v.prop('tree', x, y, x + y);
  for (const x of [8, 14, 34, 40]) v.prop('flower-bed', x, 44.5, 0);
}

/** add the mission buildings to a project (the sample neighbourhood does it; old projects run without them) */
export function installMissionPlaces(p: Project): void {
  installVenue(p, 'missions', 'n-mid', buildMissionPlaces);
}
