import * as THREE from 'three';
import { D, INK, INK_SOFT, Kit, LINE_THIN, M, darken, sym } from '../kit';
import type { FurnitureDef, ItemSize } from '../types';
import { slot } from './_parts';

/**
 * Pieces for team G's competitions: the design contest's set wall (a free-standing painted wall
 * panel, any width) and the floating buoys of the boat race.
 */

const GROUP = 'תחרויות השכונה';

// ---- set wall --------------------------------------------------------------------------------

const WALL: ItemSize = { w: 4, d: 0.14, h: 2.7 };

function buildSetWall(c: Record<string, string>, size: ItemSize): THREE.Object3D {
  const k = new Kit();
  const { w, d, h } = size;
  const paint = M.paint(c.paint, 0.85);
  const trim = M.paint(c.trim, 0.5);
  // the panel, a skirting board and a top rail on both faces, framed posts at the ends
  k.box(w, h, d - 0.04, paint, 0, 0, 0);
  for (const s of [-1, 1]) {
    k.box(w, 0.1, 0.02, trim, 0, 0, s * (d / 2 - 0.01));
    k.box(w, 0.05, 0.02, trim, 0, h - 0.06, s * (d / 2 - 0.01));
  }
  k.box(0.06, h, d, trim, -w / 2 + 0.03, 0, 0);
  k.box(0.06, h, d, trim, w / 2 - 0.03, 0, 0);
  return k.g;
}

const setWall: FurnitureDef = {
  id: 'studio-wall',
  name: 'קיר תפאורה צבוע',
  category: 'structure',
  group: GROUP,
  tags: ['קיר', 'תפאורה', 'סטודיו', 'עיצוב', 'תחרות'],
  size: { ...WALL },
  parametric: true,
  resize: { w: [1, 10], h: [1.5, 3.5] },
  colors: [slot('paint', 'צבע הקיר', '#f4efe6'), slot('trim', 'פסים', '#ffffff')],
  build: ({ colors: c, size }) => buildSetWall(c, size ?? WALL),
  draw2d: (ctx, c, size) =>
    sym(ctx, () => {
      const w = (size?.w ?? WALL.w) / 2;
      D.box(ctx, -w, -0.07, w, 0.07, 0, c.paint, INK, LINE_THIN);
    }),
};

// ---- buoy -----------------------------------------------------------------------------------

const BUOY: ItemSize = { w: 0.9, d: 0.9, h: 1.7 };

const buoy: FurnitureDef = {
  id: 'race-buoy',
  name: 'מצוף מירוץ',
  category: 'outdoor',
  group: GROUP,
  tags: ['מצוף', 'אגם', 'סירות', 'מירוץ', 'מים'],
  size: { ...BUOY },
  resize: false,
  colors: [slot('color', 'צבע', '#ff5a1f'), slot('band', 'פס', '#ffffff')],
  build: ({ colors: c }) => {
    const k = new Kit();
    const body = M.plastic(c.color);
    const band = M.plastic(c.band);
    // a float (its lower part sinks into the water: place it ~0.25 m low), a striped cone and a flag
    k.sphere(0.42, body, 0, 0.3, 0, 1, 0.7, 1, 18);
    k.cyl(0.43, 0.12, band, 0, 0.45, 0, 0.43, 22);
    k.cyl(0.3, 0.55, body, 0, 0.55, 0, 0.12, 18);
    k.cyl(0.2, 0.12, band, 0, 0.75, 0, 0.17, 18);
    k.cyl(0.02, 0.62, M.metal('#c9ccce', 0.4, 0.8), 0, 1.07, 0, 0.02, 6);
    const flag = k.box(0.32, 0.2, 0.012, M.paint(darken(c.color, 0.05)), 0.17, 1.47, 0);
    flag.castShadow = true;
    return k.g;
  },
  draw2d: (ctx, c) =>
    sym(ctx, () => {
      D.circle(ctx, 0, 0, 0.42, c.color, INK_SOFT, LINE_THIN);
      D.circle(ctx, 0, 0, 0.18, c.band, INK_SOFT, LINE_THIN);
    }),
};

export const GAME_G_ITEMS: FurnitureDef[] = [setWall, buoy];
