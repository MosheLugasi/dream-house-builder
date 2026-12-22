import type * as THREE from 'three';
import type { ItemAnchors } from '../catalog/types';
import type { Project } from '../model/types';
import type { TerrainTree } from '../model/terrain';
import type { RoadFurniture } from '../model/roads/furniture';
import type { ItemLayer } from './ItemLayer';
import { FarShadow, farShadowRange } from './render/FarShadow';
import { buildingProxies, placedProxies, treeProxies, type Proxy } from './render/farProxies';
import { sameKey } from './render/buildingKey';

/** height and crown radius of the open country's trees at scale 1, m (TerrainForest.ts#HEIGHT) */
const WOODS: Partial<Record<TerrainTree['kind'], [number, number]>> = { pine: [12, 3.1], oak: [8.5, 3.6], olive: [6, 2.7], cypress: [11, 1.2], palm: [7.2, 2.9] };

export interface FarShadowWorld {
  project: Project;
  /** the placed props (their holders know the ground height, the built items their solid boxes) */
  props: ItemLayer;
  furniture: RoadFurniture;
  /** the derived trees of the open country, growing while its chunks are collected */
  trees: readonly TerrainTree[];
}

/**
 * Keeps the stand-ins of the far shadow map (render/FarShadow.ts) in step with the world: the site's are
 * listed again when props, buildings or streets changed (at most twice a second), the woods' when more
 * trees have been derived.
 */
export class FarShadows {
  readonly map = new FarShadow();
  /** (filled in by the engine each frame: one object, no garbage) */
  readonly world: FarShadowWorld = { project: null as unknown as Project, props: null as unknown as ItemLayer, furniture: { lamps: [], signals: [], signs: [], trees: [], stopLines: [] }, trees: [] };
  private seen: { project: Project | null; furniture: RoadFurniture | null; items: number } = { project: null, furniture: null, items: -1 };
  private key: unknown[] = [];
  private treeCount = 0;
  private wait = 0;

  /** `height`: of the camera above the ground. */
  update(dt: number, renderer: THREE.WebGLRenderer, focus: THREE.Vector3, dir: THREE.Vector3, height: number): void {
    this.wait -= dt;
    if (this.wait <= 0) this.collect(this.world);
    this.map.update(renderer, focus, dir, farShadowRange(height), 1);
  }

  private collect(w: FarShadowWorld): void {
    const p = w.project;
    const seen = this.seen;
    if (p !== seen.project || w.furniture !== seen.furniture || w.props.entries.size !== seen.items) this.collectSite(w);
    if (w.trees.length !== this.treeCount) {
      this.treeCount = w.trees.length;
      this.wait = Math.max(this.wait, 2);
      const out: Proxy[] = [];
      for (const t of w.trees) {
        const s = WOODS[t.kind];
        if (s) treeProxies(out, t.kind, t.x, t.z, t.y, s[0] * t.scale, s[1] * t.scale, t.rot);
      }
      this.map.setProxies('woods', out);
    }
  }

  private collectSite(w: FarShadowWorld): void {
    const p = w.project;
    this.seen.project = p;
    this.seen.furniture = w.furniture;
    this.seen.items = w.props.entries.size;
    const key: unknown[] = [p.site.props, p.site.terrain, w.furniture, w.props.entries.size, ...p.buildings.flatMap((b) => [b.x, b.y, b.rotation, b.roof, ...b.levels.map((l) => l.walls)])];
    if (!sameKey(this.key, key)) {
      this.key = key;
      this.wait = 0.5;
      const out: Proxy[] = [];
      for (const b of p.buildings) buildingProxies(out, b);
      for (const e of w.props.entries.values()) {
        const boxes = (e.holder.userData.body?.userData.anchors as ItemAnchors | undefined)?.boxes;
        placedProxies(out, e.item, e.holder.position.y - e.item.elevation, boxes);
      }
      for (const l of w.furniture.lamps) out.push({ shape: 'box', x: l.x, y: l.z - 0.4, z: l.y, w: 0.18, h: 8.8, d: 0.18, rot: 0 });
      for (const s of w.furniture.signals) out.push({ shape: 'box', x: s.x, y: s.z - 0.4, z: s.y, w: 0.2, h: s.arm > 0 ? 6.4 : 3.7, d: 0.2, rot: 0 });
      for (const t of w.furniture.trees) treeProxies(out, t.catalogId, t.x, t.z, t.y, t.catalogId === 'palm-tree' ? 7.2 : 5.2, t.catalogId === 'tree-cypress' ? 0.6 : t.catalogId === 'palm-tree' ? 2.9 : 2.1, t.rotation);
      this.map.setProxies('site', out);
    }
  }

  dispose(): void {
    this.map.dispose();
  }
}
