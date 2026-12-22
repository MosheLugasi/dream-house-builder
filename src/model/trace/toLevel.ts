import { newId, type Level, type Opening, type Vec2, type Wall } from '../types';
import type { FoundWall } from './detect';

/** Where a picture lies on the plan: its middle, turn and scale. */
export interface PicturePlace {
  x: number;
  y: number;
  /** radians */
  rotation: number;
  /** meters per picture pixel */
  scale: number;
  /** picture size, pixels */
  w: number;
  h: number;
}

export function pictureToPlan(p: PicturePlace, px: number, py: number): Vec2 {
  const x = (px - p.w / 2) * p.scale;
  const y = (py - p.h / 2) * p.scale;
  const c = Math.cos(p.rotation);
  const s = Math.sin(p.rotation);
  return { x: p.x + x * c - y * s, y: p.y + x * s + y * c };
}

export function planToPicture(p: PicturePlace, at: Vec2): Vec2 {
  const dx = at.x - p.x;
  const dy = at.y - p.y;
  const c = Math.cos(p.rotation);
  const s = Math.sin(p.rotation);
  return { x: (dx * c + dy * s) / p.scale + p.w / 2, y: (-dx * s + dy * c) / p.scale + p.h / 2 };
}

const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * Found walls as walls and openings of a level. `found` is in pixels of a picture placed at `place`
 * (its scale already that of these pixels). The outer walls get an entrance door and windows, the inner ones
 * plain doors; walls keep to steps of 5 cm in thickness.
 */
export function wallsToLevel(found: FoundWall[], place: PicturePlace): Pick<Level, 'walls' | 'openings'> {
  const walls: Wall[] = [];
  const openings: Opening[] = [];
  const m = place.scale;
  const cx = { min: Infinity, max: -Infinity };
  const cy = { min: Infinity, max: -Infinity };
  for (const f of found) {
    cx.min = Math.min(cx.min, f.ax, f.bx);
    cx.max = Math.max(cx.max, f.ax, f.bx);
    cy.min = Math.min(cy.min, f.ay, f.by);
    cy.max = Math.max(cy.max, f.ay, f.by);
  }
  const edge = 0.5 / m;
  let entrance = false;
  for (const f of found) {
    const a = pictureToPlan(place, f.ax, f.ay);
    const b = pictureToPlan(place, f.bx, f.by);
    const wall: Wall = {
      id: newId('w'),
      a: { x: round(a.x), y: round(a.y) },
      b: { x: round(b.x), y: round(b.y) },
      thickness: Math.min(0.4, Math.max(0.1, Math.round((f.thickness * m) / 0.05) * 0.05)),
    };
    walls.push(wall);
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const hor = Math.abs(f.ay - f.by) < Math.abs(f.ax - f.bx);
    const outer = hor ? f.ay < cy.min + edge || f.ay > cy.max - edge : f.ax < cx.min + edge || f.ax > cx.max - edge;
    for (const o of f.openings) {
      const width = Math.min(round(o.width * m), len - 0.1);
      if (width < 0.35) continue;
      const window = o.type === 'window';
      const wide = !window && width > 1.6;
      const front = !window && !wide && outer && !entrance;
      if (front) entrance = true;
      openings.push({
        id: newId('o'),
        wallId: wall.id,
        type: window ? 'window' : 'door',
        style: window ? (width > 1.7 ? 'window-wide' : width < 0.8 ? 'window-small' : 'window-standard') : wide ? (outer ? 'door-sliding-glass' : 'opening-passage') : front ? 'door-entrance' : width > 1.25 ? 'door-double' : 'door-interior',
        offset: Math.max(width / 2, Math.min(len - width / 2, o.offset * m)),
        width,
        height: window ? 1.2 : 2.1,
        sill: window ? 0.9 : 0,
      });
    }
  }
  return { walls, openings };
}
