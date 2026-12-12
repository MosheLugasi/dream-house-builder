import { collideCircle, type WalkWorld } from './WalkController';
import { surfaceBlocks } from './walkSurfaces';
import type { Vec2, Project } from '../model/types';
import { MINI_GAME_META } from '../game/minigames/meta';

export interface Destination extends Vec2 {
  name: string;
  icon: string;
}
export function destinations(project: Project) {
  const out: Destination[] = [];
  const props = project.site.props;
  const home = project.buildings.find((b) => b.name === 'הבית שלי') ?? project.buildings[0];
  if (home) out.push({ x: home.x, y: home.y, name: home.name, icon: '🏠' });
  for (const [id, name, icon, dx, dy] of [
    ['air-w-apron', 'שדה תעופה מערב', '✈️', 19, 0],
    ['air-e-apron', 'שדה תעופה מזרח', '✈️', -19, 0],
    ['air-park-bike', 'פארק התעופה', '🛝', 4, 3],
    ['air-park-slalom-0', 'סלאלום הקרח', '⛸️', 3, 0],
    ['air-pad-hospital-sign', 'מנחת בית החולים', '🚁', 0, 0],
    ['air-pad-tower-sign', 'מנחת המגדל', '🚁', 0, 0],
  ] as const) {
    const f = props.find((p) => p.id === id);
    if (f) out.push({ x: f.x + dx, y: f.y + dy, name, icon });
  }
  for (const m of MINI_GAME_META) {
    const sign = props.find((p) => p.catalogId === 'game-sign-' + m.id);
    if (sign) out.push({ x: sign.x, y: sign.y, name: m.name, icon: m.icon });
  }
  return out;
}

// Fast travel always ends on foot, at grade. Search outward from the pin,
// never use a point inside an obstacle or a moving vehicle.
export function landingSpot(w: WalkWorld, target: Vec2, wet: (x: number, y: number) => boolean) {
  if (!Number.isFinite(target.x + target.y)) return null;
  for (let ring = 0; ring <= 12; ring++) {
    const count = ring === 0 ? 1 : 12;
    for (let i = 0; i < count; i++) {
      const a = ((i + ring * 0.37) * Math.PI * 2) / count;
      const x = target.x + Math.cos(a) * ring * 0.72,
        y = target.y + Math.sin(a) * ring * 0.72;
      if (Math.max(Math.abs(x), Math.abs(y)) > (w.half ?? 150) - 0.5 || wet(x, y)) continue;
      const h = w.groundAt(x, y);
      if (!Number.isFinite(h) || (w.surfaces && surfaceBlocks(w.surfaces, x, y, h, 0.18))) continue;
      const p = { x, y };
      collideCircle(w, p, 0.38, h);
      if (Math.hypot(x - p.x, y - p.y) > 0.01) continue;
      if (
        w.vehicles.some(
          (v) =>
            Math.abs(v.holder.position.y - h) < 2 &&
            Math.hypot(v.holder.position.x - x, v.holder.position.z - y) < 0.65 + Math.max(v.def.size.w, v.def.size.d) / 2,
        )
      )
        continue;
      return { x, y, h };
    }
  }
  return null;
}
