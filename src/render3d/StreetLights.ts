import * as THREE from 'three';
import { getFurniture, itemSize } from '../catalog';

import type { Site } from '../model/types';
import { nightPower, type LightManager } from './LightManager';
import { StreetGlow, type GlowLamp, type GlowStrip } from './render/StreetGlow';

/** items with lit shop windows along their front (local +Z), × how bright it is before them */
const SHOPS: Record<string, number> = { 'city-mixed': 0.5, 'city-supermarket': 0.75, 'city-mall': 0.7, 'city-kiosk': 0.6, kiosk: 0.5, 'city-hospital': 0.45, 'city-clinic': 0.35 };
/** … and lit canopies: the whole footprint */
const CANOPY: Record<string, number> = { 'city-gas-station': 1 };
const SHOP_LIGHT = '#ffe2b8';

/** Which light the shops of a site throw on the pavement at night (pure). */
export function shopStrips(site: Pick<Site, 'props'>): GlowStrip[] {
  const out: GlowStrip[] = [];
  const color = new THREE.Color(SHOP_LIGHT);
  for (const f of site.props) {
    const light = SHOPS[f.catalogId] ?? CANOPY[f.catalogId];
    const def = light ? getFurniture(f.catalogId) : undefined;
    if (!def) continue;
    const s = itemSize(def, f);
    if (CANOPY[f.catalogId]) {
      out.push({ x: f.x, z: f.y, hw: s.w * 0.35, hd: s.d * 0.3, rot: f.rotation, ground: f.elevation, color, light });
      continue;
    }
    // (local +Z in plan: (-sin, cos) of the rotation)
    const d = s.d / 2 + 1.2;
    out.push({ x: f.x - Math.sin(f.rotation) * d, z: f.y + Math.cos(f.rotation) * d, hw: s.w * 0.42, hd: 0.8, rot: f.rotation, ground: f.elevation, color, light });
  }
  return out;
}

/** Keeps the painted street light in step with the lamps that stand in the open and the shops. */
export class StreetLights {
  private glow = new StreetGlow();
  private version = -1;
  private props: unknown = null;
  private wait = 0;

  update(dt: number, lights: LightManager, site: Site, night: number): void {
    this.wait -= dt;
    // (the lamps burn from `night` 0.45 on)
    const amount = Math.max(0, Math.min(1, (night - 0.4) / 0.2));
    if (amount > 0 && this.wait <= 0 && (lights.version !== this.version || site.props !== this.props)) {
      this.version = lights.version;
      this.props = site.props;
      this.wait = 0.5;
      const lamps: GlowLamp[] = [];
      for (const s of lights.list) {
        if (s.ground === undefined || !lights.isOn(s.id, 1)) continue;
        lamps.push({ x: s.pos.x, z: s.pos.z, h: Math.max(0.6, s.pos.y - s.ground), ground: s.ground, color: new THREE.Color(s.color), power: nightPower(s), reach: s.distance });
      }
      this.glow.setSources(Math.max(60, site.size + 20), lamps, shopStrips(site));
    }
    this.glow.update(amount);
  }

  dispose(): void {
    this.glow.dispose();
  }
}
