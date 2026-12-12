import type { Site } from '../../model/types';
import type { GroundKind } from '../../physics/vehicleParams';

/** What a site finish is like under a tyre. */
export function groundOfFinish(id: string): GroundKind {
  if (/^ice(?:-|$)/.test(id)) return 'ice';
  if (/water|pool/.test(id)) return 'water';
  if (/sand|beach/.test(id)) return 'sand';
  if (/soil|dirt|mud|earth|gravel/.test(id)) return 'dirt';
  if (/grass|lawn|meadow|moss/.test(id)) return 'grass';
  if (/asphalt|road|tarmac/.test(id)) return 'asphalt';
  if (/paver|cobble|stone|concrete|brick|slab/.test(id)) return 'stone';
  if (/plank|wood|deck|oak|walnut|maple|herringbone/.test(id)) return 'wood';
  if (/tile/.test(id)) return 'tile';
  if (/metal|steel/.test(id)) return 'metal';
  return 'grass';
}

/**
 * The ground under a point of the neighborhood for the driving simulation: roads (and their raised
 * sidewalks, `onRoad` = height above the ground there) are asphalt, then the site's areas (the last one
 * drawn wins), then the site's ground.
 */
export function groundKindAt(site: Pick<Site, 'areas' | 'ground'>, onRoad: number, x: number, y: number): GroundKind {
  if (onRoad > 0) return 'asphalt';
  const areas = site.areas;
  for (let i = areas.length - 1; i >= 0; i--) {
    const a = areas[i];
    if (x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1) return groundOfFinish(a.finish);
  }
  return groundOfFinish(site.ground);
}
