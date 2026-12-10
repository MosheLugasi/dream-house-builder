import * as THREE from 'three';
import { getFurniture, itemSize, resolveColors } from '../../catalog';
import type { FurnitureItem, Vec2 } from '../../model/types';
import type { MiniGameContext } from './types';

/**
 * Small three.js helpers shared by the neighbourhood competitions (decor, cooking, parking,
 * hide-and-seek, rally). Everything a round makes goes under `ctx.root`; `RoundKit.dispose()` frees the
 * textures and materials it made and detaches the catalog objects it borrowed (their geometry is
 * shared with the catalog's template cache, so the runtime must not dispose it).
 */
export class RoundKit {
  private owned: Array<{ dispose(): void }> = [];
  private borrowed: THREE.Object3D[] = [];

  constructor(readonly ctx: MiniGameContext) {}

  /** a camera-facing text label (canvas sprite), `height` in meters */
  label(text: string, opts: { color?: string; bg?: string; height?: number; font?: number } = {}): THREE.Sprite {
    const font = opts.font ?? 56;
    const fontCss = `800 ${font}px system-ui, "Segoe UI", "Segoe UI Emoji", "Noto Color Emoji", Arial, sans-serif`;
    const c = document.createElement('canvas');
    const g0 = c.getContext('2d')!;
    g0.font = fontCss;
    const w = Math.ceil(g0.measureText(text).width) + font;
    c.width = w;
    c.height = Math.round(font * 1.5);
    const g = c.getContext('2d')!;
    if (opts.bg) {
      const r = c.height / 2;
      g.fillStyle = opts.bg;
      g.beginPath();
      g.moveTo(r, 0);
      g.lineTo(w - r, 0);
      g.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2);
      g.lineTo(r, c.height);
      g.arc(r, r, r, Math.PI / 2, (Math.PI * 3) / 2);
      g.fill();
    }
    g.font = fontCss;
    g.direction = 'rtl';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = opts.color ?? '#ffffff';
    g.fillText(text, w / 2, c.height / 2 + font * 0.04);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true });
    this.owned.push(tex, mat);
    const s = new THREE.Sprite(mat);
    const h = opts.height ?? 0.6;
    s.scale.set((h * w) / c.height, h, 1);
    s.renderOrder = 6;
    return s;
  }

  /** a flat glowing ring on the ground */
  ring(radius: number, color: string, width = 0.18): THREE.Mesh {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.owned.push(mat);
    const m = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.01, radius * (1 - width)), radius, 40), mat);
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 4;
    return m;
  }

  /** an unlit material (markers, outlines) */
  basic(color: string, opts: { opacity?: number; additive?: boolean } = {}): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: opts.opacity !== undefined,
      opacity: opts.opacity ?? 1,
      depthWrite: opts.opacity === undefined,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.owned.push(m);
    return m;
  }

  /** a lit, painted material */
  paint(color: string, roughness = 0.7): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness });
    this.owned.push(m);
    return m;
  }

  /** anything else to dispose with the round */
  own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  /**
   * A catalog item built for this round only (not part of the project), placed at a plan point with a
   * plan rotation. Returns null for unknown ids.
   */
  item(catalogId: string, at: Vec2, rotation = 0, opts: { colors?: Record<string, string>; elevation?: number; parent?: THREE.Object3D } = {}): THREE.Object3D | null {
    const def = getFurniture(catalogId);
    if (!def) return null;
    const obj = def.build({ colors: resolveColors(def, opts.colors) });
    const holder = new THREE.Group();
    holder.add(obj);
    holder.position.set(at.x, this.ctx.groundAt(at.x, at.y) + (opts.elevation ?? 0), at.y);
    holder.rotation.y = -rotation;
    holder.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    (opts.parent ?? this.ctx.root).add(holder);
    this.borrowed.push(obj);
    return holder;
  }

  dispose(): void {
    for (const o of this.borrowed.splice(0)) o.removeFromParent();
    for (const o of this.owned.splice(0)) o.dispose();
  }
}

/** The game's start sign in the project (its position and plan rotation), if it is there. */
export function signOf(ctx: MiniGameContext): { x: number; y: number; rotation: number } | null {
  const s = ctx.project().site.props.find((f) => f.catalogId === `game-sign-${ctx.id}`);
  return s ? { x: s.x, y: s.y, rotation: s.rotation } : null;
}

/**
 * Where a venue thing is: the nearest site prop of one of the catalog ids within `maxDist` of `near`.
 * The player may have moved or deleted venue props, so games look them up instead of assuming.
 */
export function nearestProp(ctx: MiniGameContext, catalogIds: string[], near: Vec2, maxDist = 40): FurnitureItem | null {
  let best: FurnitureItem | null = null;
  let bd = maxDist;
  for (const f of ctx.project().site.props) {
    if (!catalogIds.includes(f.catalogId)) continue;
    const d = Math.hypot(f.x - near.x, f.y - near.y);
    if (d < bd) {
      bd = d;
      best = f;
    }
  }
  return best;
}

/** A point `dist` meters in front of a placed item (its front faces local +Z: plan direction (−sin θ, cos θ)). */
export function frontOf(item: { x: number; y: number; rotation: number; catalogId?: string }, dist: number): Vec2 {
  let d = dist;
  if (item.catalogId) {
    const def = getFurniture(item.catalogId);
    if (def) d += itemSize(def, item as FurnitureItem).d / 2;
  }
  return { x: item.x - Math.sin(item.rotation) * d, y: item.y + Math.cos(item.rotation) * d };
}

/** plan heading (unit vector of travel / facing) → `rotation.y` of an object whose front is +Z */
export const yawOf = (dx: number, dy: number): number => Math.atan2(dx, dy);

/** m:ss for the HUD lines */
export const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const KIND_ICONS: Record<string, string> = { car: '🚗', bus: '🚌', bicycle: '🚲', scooter: '🛴', other: '🚜' };

/** "🚗 מכונית קטנה" for a vehicle catalog id */
export function vehicleLabel(catalogId: string): string {
  const def = getFurniture(catalogId);
  if (!def) return catalogId;
  return `${KIND_ICONS[def.vehicle?.kind ?? 'other'] ?? '🚗'} ${def.name}`;
}

/** HUD buttons for choosing one of a game's vehicles (keys 1, 2, 3…); unknown ids are skipped */
export function vehicleChoices(ids: ReadonlyArray<string>): Array<{ code: string; key: string; label: string; id: string }> {
  return ids
    .filter((id) => !!getFurniture(id)?.vehicle)
    .slice(0, 9)
    .map((id, i) => ({ code: `Digit${i + 1}`, key: String(i + 1), label: vehicleLabel(id), id }));
}
