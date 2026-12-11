import type * as THREE from 'three';
import type { ItemSize } from '../../types';
import { hasDom } from '../../../assets/loader';
import { finishes } from '../../../materials/finishes';
import { BAY_W, parkingLayout } from '../../../model/city/parking';
import { CB } from './cityFacade';
import { CM } from './cityMaterials';

/**
 * Ground patches the zone filler lays where a site area (axis-aligned) cannot go: paving, lawn and
 * asphalt at any angle, and a surface car park with painted bays and wheel stops. Thin (a few cm) and
 * walkable.
 */

export type PatchKind = 'paving' | 'lawn' | 'asphalt';

const FINISH: Record<PatchKind, string> = { paving: 'pavers', lawn: 'grass', asphalt: 'asphalt' };
const PLAIN: Record<PatchKind, string> = { paving: '#cfc8bb', lawn: '#6f9a4c', asphalt: '#4d4e50' };

/** the site finish (its textures need a DOM: plain colours in Node) */
function finish(kind: PatchKind): THREE.Material {
  return hasDom ? finishes.material(FINISH[kind]) : CM.matte(PLAIN[kind]);
}

/** A thin slab of a finish with a kerb of `edge` m round it (UVs in meters). */
export function buildPatch(id: string, s: ItemSize, kind: PatchKind): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  const top = cb.mat(finish(kind), false);
  const edge = kind === 'asphalt' ? 0 : Math.min(0.12, s.w / 4, s.d / 4);
  const h = s.h;
  const w = s.w / 2 - edge;
  const d = s.d / 2 - edge;
  // (a lawn / paving sits a little lower than its kerb)
  m.box(top, -w, 0, -d, w, edge > 0 ? h * 0.6 : h, d, 'bottom');
  if (edge > 0) {
    const kerb = cb.wall('concrete', kind === 'lawn' ? '#c9c5bb' : '#a9a59c', false);
    const W = s.w / 2;
    const D = s.d / 2;
    const y1 = h;
    m.box(kerb, -W, 0, D - edge, W, y1, D, 'bottom');
    m.box(kerb, -W, 0, -D, W, y1, -D + edge, 'bottom');
    m.box(kerb, -W, 0, -D + edge, -W + edge, y1, D - edge, 'bottom');
    m.box(kerb, W - edge, 0, -D + edge, W, y1, D - edge, 'bottom');
  }
  const g = m.toObject(id);
  g.userData.anchors = { boxes: [] };
  return g;
}

/** A surface car park (`city-parking-lot`): asphalt, white bay lines, wheel stops. */
export function buildParkingLot(id: string, s: ItemSize): THREE.Group {
  const cb = new CB(`${id}|${s.w}|${s.d}|${s.h}`);
  const m = cb.m;
  // asphalt a few cm thick; wheel stops only if the item is tall enough for them
  const h = Math.min(0.03, s.h);
  const w = s.w / 2;
  const d = s.d / 2;
  m.box(cb.mat(finish('asphalt'), false), -w, 0, -d, w, h, d, 'bottom');
  const paint = cb.mat(CM.matte('#ecebe4', 0.7), false);
  const stop = cb.wall('concrete', '#b9b5ac', false);
  const lay = parkingLayout(s.w, s.d);
  const y = h + 0.004;
  const line = (x0: number, z0: number, x1: number, z1: number) => {
    x0 = Math.max(x0, -w);
    x1 = Math.min(x1, w);
    z0 = Math.max(z0, -d);
    z1 = Math.min(z1, d);
    m.quad(paint, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  for (const r of lay.rows) {
    const n = Math.round((lay.x1 - lay.x0) / BAY_W);
    for (let i = 0; i <= n; i++) {
      const x = lay.x0 + i * BAY_W;
      line(x - 0.05, r.z0 + 0.05, x + 0.05, r.z1 - 0.05);
    }
    // the closed end
    const zc = r.dir > 0 ? r.z1 : r.z0;
    line(lay.x0 - 0.05, zc - 0.05, lay.x1 + 0.05, zc + 0.05);
    if (s.h < h + 0.09) continue;
    for (let i = 0; i < n; i++) {
      const x = lay.x0 + (i + 0.5) * BAY_W;
      const zs = zc - r.dir * 0.75;
      m.box(stop, x - 0.8, h, zs - 0.08, x + 0.8, Math.min(s.h, h + 0.1), zs + 0.08, 'bottom');
    }
  }
  const g = m.toObject(id);
  g.userData.anchors = { boxes: [] };
  return g;
}

/** Plan of a patch / car park. */
export function drawPatch(ctx: CanvasRenderingContext2D, s: ItemSize, kind: PatchKind | 'parking'): void {
  const fill = kind === 'lawn' ? '#86b25f' : kind === 'paving' ? '#d4cdbf' : '#56575a';
  ctx.fillStyle = fill;
  ctx.fillRect(-s.w / 2, -s.d / 2, s.w, s.d);
  if (kind === 'parking') {
    const lay = parkingLayout(s.w, s.d);
    ctx.strokeStyle = '#f2f2ee';
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    for (const r of lay.rows) {
      const n = Math.round((lay.x1 - lay.x0) / BAY_W);
      for (let i = 0; i <= n; i++) {
        const x = lay.x0 + i * BAY_W;
        ctx.moveTo(x, r.z0);
        ctx.lineTo(x, r.z1);
      }
      const zc = r.dir > 0 ? r.z1 : r.z0;
      ctx.moveTo(lay.x0, zc);
      ctx.lineTo(lay.x1, zc);
    }
    ctx.stroke();
  }
}
