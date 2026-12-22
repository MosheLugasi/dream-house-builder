import * as THREE from 'three';
import { getFurniture } from '../../catalog';
import { placedSize } from '../../catalog/placed';
import { levelElevation, SLAB, toSite, type Building, type FurnitureItem, type Project } from '../../model/types';
import { groundHeight, roadSet } from '../buildSite';
import { indoorUniforms } from './IndoorAmbient';

/** pixels per side of the map */
const PX = 512;
/** the map's floor heights are relative to (focus height - BASE_BELOW) and span RANGE meters */
const BASE_BELOW = 4;
const RANGE = 16;

/** One footprint on the map (site coordinates). */
export interface Footprint {
  x: number;
  y: number;
  w: number;
  d: number;
  rotation: number;
  /** height of the floor it stands on */
  floorY: number;
  /** 0…1 */
  dark: number;
}

/** furniture-like categories (playground, sports and street pieces are mostly open frames and poles) */
const CATEGORIES = new Set(['living', 'dining', 'kitchen', 'bedroom', 'bathroom', 'office', 'kids', 'decor', 'entertainment', 'outdoor']);
const GREENERY = /tree|palm|cypress|bush|hedge|reeds|flower|grass|lawn/;

/**
 * How much a placed item darkens the floor it stands on (0 = not at all) and the share of its footprint
 * that does (a potted plant: the pot).
 */
export function contactShadowOf(catalogId: string, elevation: number, h: number): { dark: number; scale: number } {
  const none = { dark: 0, scale: 0 };
  const def = getFurniture(catalogId);
  if (!def || !CATEGORIES.has(def.category)) return none;
  // rugs lie flat, wall and ceiling pieces float, things that move by themselves would leave their shadow
  if ((def.mount ?? 'floor') !== 'floor' || def.walkable || def.vehicle || def.pet || def.ride || def.stair || elevation > 0.05 || h < 0.05) return none;
  if (GREENERY.test(def.id)) return none;
  const dark = Math.min(0.75, 0.38 + 0.3 * Math.min(1, h / 1.6));
  return { dark, scale: /plant/.test(def.id) ? 0.55 : 1 };
}

/**
 * Soft contact shadows under furniture and props. Real-time lights cast no shadow from the sky and the
 * window light, so a sofa or a cabinet seemed to float on the floor. A small top-down map around the
 * camera holds the blurred footprints of what stands there (and the height of the floor under each);
 * the shared indoor shader patch (IndoorAmbient.ts) darkens the floor's light with it. No extra draw
 * call; the map is redrawn only when the camera moves away from its centre or the furniture changes –
 * not at all while driving: at 60 km/h nobody sees what is under a bench, and it was a dozen maps a second.
 */
/** faster than anyone runs (m/s): the map waits */
const FAST = 8;

export class ContactShadows {
  private canvas: HTMLCanvasElement | null = null;
  private layer: HTMLCanvasElement | null = null;
  /** how fast the focus moves, m/s (smoothed) */
  private speed = 0;
  private last = new THREE.Vector3(Number.NaN, 0, 0);
  private texture: THREE.CanvasTexture | null = null;
  private center = new THREE.Vector2(Number.NaN, Number.NaN);
  private half = 0;
  private base = 0;
  private sources: unknown[] = [];
  private roads: { of: unknown; set: Set<string> } = { of: null, set: new Set() };
  private timer = 0;

  /**
   * @param focus the camera's point of interest (walker / orbit target)
   * @param half half the side of the mapped square, m (0 = off)
   * @param strength 0…1
   */
  update(dt: number, project: Project, focus: THREE.Vector3, half: number, strength: number): void {
    const u = indoorUniforms;
    if (half <= 0 || strength <= 0 || typeof document === 'undefined') {
      u.dhbContactAmount.value.x = 0;
      return;
    }
    this.timer -= dt;
    const step = dt > 0 && dt < 0.5 ? this.last.distanceTo(focus) / dt : 0;
    this.last.copy(focus);
    // (a jump – a lift, a teleport – is over in a frame)
    this.speed = step === step && step < 120 ? this.speed + (step - this.speed) * Math.min(1, dt * 4) : 0;
    if (this.texture && this.speed > FAST) return;
    const moved = Math.hypot(focus.x - this.center.x, focus.z - this.center.y) > half * 0.35 || !(this.center.x === this.center.x);
    if (moved || half !== this.half || this.timer <= 0) {
      this.timer = 0.15;
      const base = Math.floor(focus.y - BASE_BELOW);
      const sources = this.sourcesOf(project, focus);
      if (moved || half !== this.half || base !== this.base || sources.length !== this.sources.length || sources.some((s, i) => s !== this.sources[i])) {
        if (moved || half !== this.half) this.center.set(Math.round(focus.x), Math.round(focus.z));
        this.half = half;
        this.base = base;
        this.sources = sources;
        this.draw(this.footprints(project, focus));
      }
    }
    u.dhbContactAmount.value.set(this.texture ? strength : 0, this.base, RANGE);
  }

  /** What the map depends on: the furniture lists of the storeys near the focus and the site's props. */
  private sourcesOf(project: Project, focus: THREE.Vector3): unknown[] {
    const out: unknown[] = [project.site.props, project.site.roads];
    for (const b of project.buildings) {
      const i = levelAt(b, focus.y);
      if (i >= 0) out.push(b.x, b.y, b.rotation, b.levels[i].furniture, levelElevation(b, i));
    }
    return out;
  }

  /** Footprints inside the mapped square. */
  footprints(project: Project, focus: THREE.Vector3): Footprint[] {
    const out: Footprint[] = [];
    const cx = this.center.x;
    const cy = this.center.y;
    const reach = this.half + 2;
    const add = (f: FurnitureItem, x: number, y: number, rotation: number, floorY: number) => {
      if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) return;
      const def = getFurniture(f.catalogId);
      if (!def) return;
      const size = placedSize(def, f);
      const c = contactShadowOf(f.catalogId, f.elevation, size.h);
      if (c.dark > 0) out.push({ x, y, w: size.w * c.scale, d: size.d * c.scale, rotation, floorY, dark: c.dark });
    };
    if (this.roads.of !== project.site.roads) this.roads = { of: project.site.roads, set: roadSet(project.site) };
    for (const p of project.site.props) add(p, p.x, p.y, p.rotation, groundHeight(this.roads.set, p.x, p.y));
    for (const b of project.buildings) {
      const i = levelAt(b, focus.y);
      if (i < 0) continue;
      const floorY = levelElevation(b, i) + 0.012;
      for (const f of b.levels[i].furniture) {
        const p = toSite(b, f);
        add(f, p.x, p.y, f.rotation + b.rotation, floorY);
      }
    }
    return out;
  }

  private draw(list: Footprint[]): void {
    const make = (): HTMLCanvasElement => {
      const c = document.createElement('canvas');
      c.width = c.height = PX;
      return c;
    };
    this.canvas ??= make();
    this.layer ??= make();
    // (never read back: two copies of the map to the main thread and a loop over its pixels were a hitch
    // every few steps on a slow computer)
    const ctx = this.canvas.getContext('2d');
    const dark = this.layer.getContext('2d');
    if (!ctx || !dark) return;
    const res = (this.half * 2) / PX;
    const x0 = this.center.x - this.half;
    const y0 = this.center.y - this.half;
    const rect = (c: CanvasRenderingContext2D, f: Footprint, grow: number) => {
      c.save();
      c.translate((f.x - x0) / res, (f.y - y0) / res);
      c.rotate(f.rotation);
      const w = (f.w + grow * 2) / res;
      const d = (f.d + grow * 2) / res;
      c.fillRect(-w / 2, -d / 2, w, d);
      c.restore();
    };
    for (const c of [ctx, dark]) {
      c.fillStyle = '#000';
      c.fillRect(0, 0, PX, PX);
    }
    // green: the floor height under each footprint (grown well beyond the blur, lowest first)
    const sorted = list.slice().sort((a, b) => a.floorY - b.floorY);
    for (const f of sorted) {
      const g = Math.max(0, Math.min(255, Math.round(((f.floorY - this.base) / RANGE) * 255)));
      ctx.fillStyle = `rgb(0,${g},0)`;
      rect(ctx, f, 0.45);
    }
    // red: darkness, a little smaller than the footprint (legs, plinths) and blurred out past its edge
    for (const f of list) {
      dark.fillStyle = `rgba(255,0,0,${f.dark})`;
      rect(dark, f, -0.03);
    }
    ctx.filter = `blur(${Math.max(1.5, 0.09 / res).toFixed(1)}px)`;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.layer, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    if (!this.texture) {
      const tex = new THREE.CanvasTexture(this.canvas);
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.flipY = false;
      this.texture = tex;
    }
    this.texture.needsUpdate = true;
    indoorUniforms.dhbContactMap.value = this.texture;
    indoorUniforms.dhbContactBox.value.set(x0, y0, 1 / (this.half * 2), 1 / (this.half * 2));
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
    indoorUniforms.dhbContactAmount.value.x = 0;
  }
}

/** The storey of a building that a point at height `y` is on (-1: none). */
function levelAt(b: Building, y: number): number {
  for (let i = b.levels.length - 1; i >= 0; i--) {
    const e = levelElevation(b, i);
    if (y >= e - 0.6 && y < e + b.levels[i].height + SLAB - 0.6) return i;
  }
  return b.levels.length && y < 0 ? 0 : -1;
}
