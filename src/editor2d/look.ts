import type { Vec2 } from '../model/types';

/** Which place the neighborhood map should show next (it may not be open yet). */
let wanted: Vec2 | null = null;
let viewer: ((p: Vec2) => void) | null = null;

export function showOnMap(p: Vec2): void {
  if (viewer) viewer(p);
  else wanted = { x: p.x, y: p.y };
}

/** The open map (null when it closes). */
export function mapOpened(show: ((p: Vec2) => void) | null): void {
  viewer = show;
}

/** The place that was asked for before the map was there, once. */
export function takeWanted(): Vec2 | null {
  const p = wanted;
  wanted = null;
  return p;
}
