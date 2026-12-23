/**
 * Frames for the photos the player takes in the game (the album: `io/photos.ts`). Everybody else – a friend
 * who got the house, another computer – sees the plain landscape that is painted here. Which photo hangs in
 * which frame is known only to this browser (`store/photos.ts`), never to the project.
 */
import type { FurnitureDef } from '../types';
import { FRAME_EDGE, frameSize, PHOTO_FRAME } from '../../model/frames';
import { D, Kit, M, PAL, sym, tint } from '../kit';
import { slot } from './_parts';
import { artGeo, picture } from './walldecor';

/** One picture (and one material) for every empty frame, whatever its size. */
const PLAIN = { w: 0.72, h: 0.405, seed: 4, palette: ['#cfe3ea', '#a9c3a0', '#f3e6c8', '#7d9a86', '#5b7a83'] };

/** The picture of a frame `w` × `h` big in the kit: part 'photo', bottom at y, facing +Z. */
function photo(k: Kit, w: number, h: number, x: number, y: number, z: number): void {
  // (the texture lies in metres over PLAIN's rectangle: stretch the plane, not the picture's coordinates)
  const g = artGeo(PLAIN.w, PLAIN.h).scale(w / PLAIN.w, h / PLAIN.h, 1);
  k.part('photo', x, y, z).geo(g, M.art('landscape', PLAIN.seed, PLAIN.palette, PLAIN.w, PLAIN.h), 0, 0, 0).castShadow = false;
}

const EDGE = 0.025;
const WALL = { ...frameSize(16, 9), d: 0.028 };

const onTheWall: FurnitureDef = {
  id: PHOTO_FRAME,
  name: 'מסגרת לתמונה שלי',
  category: 'decor',
  group: 'אמנות וקיר',
  tags: ['תמונה', 'צילום', 'מצלמה', 'אלבום', 'מסגרת', 'משפחה', 'פוטו'],
  size: WALL,
  resize: { w: [0.24, 1.8], h: [0.24, 1.8] },
  parametric: true,
  mount: 'wall',
  elevation: 1.25,
  colors: [slot('frame', 'מסגרת', PAL.oak), slot('mat', 'שוליים', '#f6f3ec')],
  actions: [{ kind: 'photo' }],
  build: ({ colors: c, size }) => {
    const { w, h, d } = size ?? WALL;
    const k = new Kit();
    picture(k, { w, h, depth: d, frame: 'wood', frameColor: c.frame, fw: EDGE, mat: FRAME_EDGE - EDGE + 0.002, matColor: c.mat, zBack: -d / 2, art: () => M.matte('#ffffff'), put: (aw, ah, x, y, z) => photo(k, aw, ah, x, y, z) });
    return k.g;
  },
  draw2d: (ctx, c, size) => sym(ctx, () => D.rr(ctx, 0, 0, (size ?? WALL).w, WALL.d, 0.003, tint(c.frame, 0.2), undefined, 0.008)),
};

const DESK = { w: 0.26, h: 0.2, d: 0.11 };

const onTheTable: FurnitureDef = {
  id: `${PHOTO_FRAME}-desk`,
  name: 'מסגרת קטנה לשולחן או למדף',
  category: 'decor',
  group: 'אמנות וקיר',
  tags: ['תמונה', 'צילום', 'מצלמה', 'אלבום', 'מסגרת', 'שידה', 'שולחן', 'מדף', 'פוטו'],
  size: DESK,
  resize: { w: [0.14, 0.6], h: [0.14, 0.6] },
  parametric: true,
  colors: [slot('frame', 'מסגרת', PAL.brass), slot('mat', 'שוליים', '#f6f3ec')],
  actions: [{ kind: 'photo' }],
  build: ({ colors: c, size }) => {
    const { w, h, d } = size ?? DESK;
    const k = new Kit();
    const f = new Kit();
    // (a tall one stands straighter: its top stays over its foot)
    const tilt = Math.min(0.2, Math.atan((d - 0.026) / h));
    // (thinner than 16 mm the photo would lie inside the board behind it)
    picture(f, { w, h: h / Math.cos(tilt), depth: 0.018, frame: 'metal', frameColor: c.frame, fw: 0.009, mat: 0.014, matColor: c.mat, zBack: 0, art: () => M.matte('#ffffff'), put: (aw, ah, x, y, z) => photo(f, aw, ah, x, y, z) });
    // the frame leans back on its leg
    const lean = k.sub(f, 0, 0.003, d / 2 - 0.018);
    lean.rotation.x = -tilt;
    const top = h * 0.62;
    k.beam([0, 0.003, -d / 2 + 0.006], [0, top, d / 2 - 0.018 - top * Math.tan(tilt)], 0.03, 0.004, M.matte('#2c2a28'), 0.001);
    return k.g;
  },
  draw2d: (ctx, c, size) => sym(ctx, () => D.rr(ctx, 0, 0, (size ?? DESK).w, DESK.d, 0.004, tint(c.frame, 0.3), undefined, 0.006)),
};

export const PHOTO_FRAMES: FurnitureDef[] = [onTheWall, onTheTable];
