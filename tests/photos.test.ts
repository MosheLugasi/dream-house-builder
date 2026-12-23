import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import '../src/catalog';
import { getFurniture, resolveColors } from '../src/catalog';
import { packHouse, readHouse } from '../src/io/houseFile';
import { emptyProject } from '../src/model/defaults';
import { FRAME_EDGE, frameSize, isPhotoFrame, PHOTO_FRAME } from '../src/model/frames';
import { getGraph, roomAt } from '../src/model/graph';
import { wallSpot } from '../src/model/hang';
import { buildTemplate, TEMPLATES } from '../src/model/templates';
import { levelElevation, newId, toSite, type Building, type FurnitureItem, type Level } from '../src/model/types';
import { cover, onTile, RIM, Tiles } from '../src/render3d/photos/tiles';
import { duplicateSelection } from '../src/store/actions';
import { changePhoto, findFrame, framePlaced, hangHere, takeDown, hangPhoto } from '../src/store/hangPhoto';
import { cleanHung, photoIn, photoName, usePhotos, withHung } from '../src/store/photos';
import { useStore } from '../src/store/store';

/** one room, 6 × 4 m inside, a window in the far wall (y = 0) */
function room(): Level {
  const w = (id: string, ax: number, ay: number, bx: number, by: number) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.2 });
  return {
    id: 'l',
    name: 'קומת קרקע',
    height: 2.7,
    walls: [w('n', -0.1, -0.1, 6.1, -0.1), w('e', 6.1, -0.1, 6.1, 4.1), w('s', 6.1, 4.1, -0.1, 4.1), w('w', -0.1, 4.1, -0.1, -0.1)],
    openings: [],
    furniture: [],
    roomStyles: [],
  };
}
const SIZE = { ...frameSize(16, 9), d: 0.03 };
const me = { x: 3, y: 2 };

describe('a place on the wall', () => {
  it('is where one looks, at eye level, with the back to the wall', () => {
    const at = wallSpot([room()], 0, me, { x: 0, y: -1 }, SIZE)!;
    expect(at.x).toBeCloseTo(3, 3);
    expect(at.y).toBeCloseTo(0.02, 3);
    expect(at.elevation + SIZE.h / 2).toBeCloseTo(1.5, 1);
    // the front (local +Z) looks into the room
    expect(Math.cos(at.rotation)).toBeCloseTo(1, 5);
    const east = wallSpot([room()], 0, me, { x: 1, y: 0.2 }, SIZE)!;
    expect(east.x).toBeCloseTo(5.98, 3);
    expect(east.y).toBeGreaterThan(2.4);
    expect(-Math.sin(east.rotation)).toBeCloseTo(-1, 5);
  });

  it('keeps clear of windows, doors, other pictures and wardrobes', () => {
    const l = room();
    l.openings.push({ id: 'o', wallId: 'n', type: 'window', style: 'window-classic', offset: 3.1, width: 1.4, height: 1.2, sill: 0.9 });
    const beside = wallSpot([l], 0, me, { x: 0.05, y: -1 }, SIZE)!;
    expect(beside.x - SIZE.w / 2).toBeGreaterThan(3.7);
    // the next one goes on beside it, in line
    const def = getFurniture(PHOTO_FRAME)!;
    l.furniture.push({ id: 'f1', catalogId: def.id, ...beside, size: SIZE });
    const next = wallSpot([l], 0, me, { x: 0.05, y: -1 }, SIZE)!;
    expect(Math.abs(next.x - beside.x)).toBeGreaterThan(SIZE.w);
    expect(next.elevation).toBe(beside.elevation);
    // over a sofa rather than behind it
    const m = room();
    m.furniture.push({ id: 'f2', catalogId: 'sofa-modern-3', x: 3, y: 0.5, rotation: 0, elevation: 0 });
    const over = wallSpot([m], 0, me, { x: 0, y: -1 }, SIZE)!;
    expect(over.elevation).toBeGreaterThan(getFurniture('sofa-modern-3')!.size.h);
    expect(Math.abs(over.x - 3)).toBeLessThan(0.05);
  });

  it('is nowhere outdoors, far away or on a wall that is full', () => {
    expect(wallSpot([room()], 0, { x: 3, y: -3 }, { x: 0, y: 1 }, SIZE)).toBeNull();
    const l = room();
    l.openings.push({ id: 'o', wallId: 'n', type: 'window', style: 'window-classic', offset: 3.1, width: 5.8, height: 2.2, sill: 0.2 });
    expect(wallSpot([l], 0, me, { x: 0, y: -1 }, SIZE)).toBeNull();
  });
});

describe('frames', () => {
  it('take the shape of the photo and cut nothing off', () => {
    for (const [w, h] of [[1920, 1080], [1280, 592], [592, 1280], [1000, 1000]]) {
      const s = frameSize(w, h);
      expect((s.w - 2 * FRAME_EDGE) / (s.h - 2 * FRAME_EDGE)).toBeCloseTo(w / h, 1);
      expect(Math.max(s.w, s.h)).toBeLessThan(1.05);
    }
  });

  it('show the photo in front, not the board behind it, whatever their size', () => {
    for (const id of [PHOTO_FRAME, `${PHOTO_FRAME}-desk`]) {
      const def = getFurniture(id)!;
      const { w, h } = def.resize as { w: [number, number]; h: [number, number] };
      for (const size of [def.size, { ...def.size, w: w[0], h: h[0] }, { ...def.size, w: w[1], h: h[1] }, { ...def.size, w: w[0], h: h[1] }]) {
        const o = def.build({ colors: resolveColors(def), size });
        o.updateMatrixWorld(true);
        const ray = new THREE.Raycaster(new THREE.Vector3(0, size.h / 2, 2), new THREE.Vector3(0, 0, -1));
        const first = ray.intersectObject(o, true)[0];
        expect(first?.object.parent?.userData.part, `${id} ${size.w}x${size.h}`).toBe('photo');
      }
    }
  });

  it('are built with a picture of their own to put the photo on', () => {
    for (const id of [PHOTO_FRAME, `${PHOTO_FRAME}-desk`]) {
      const def = getFurniture(id)!;
      expect(isPhotoFrame(id)).toBe(true);
      const o = def.build({ colors: {}, rise: 3, size: undefined } as never);
      const parts: unknown[] = [];
      o.traverse((c) => void (c.userData.part === 'photo' && parts.push(c)));
      expect(parts.length).toBe(1);
      expect(o.children.length).toBeLessThan(8);
    }
  });
});

describe('the photos on one texture', () => {
  it('give each photo a tile, reuse those nobody shows and grow only when they must', () => {
    const t = new Tiles(2, 4);
    for (const p of ['a', 'b', 'c', 'd']) {
      t.use(p);
      expect(t.take(p)).toBeTypeOf('number');
    }
    expect(new Set(['a', 'b', 'c', 'd'].map((p) => t.find(p))).size).toBe(4);
    t.use('a');
    t.free('a');
    expect(t.take('e')).toBe('grow');
    t.free('b');
    const was = t.find('b');
    expect(t.take('e')).toBe(was);
    expect(t.find('b')).toBe(-1);
    t.clear(4);
    for (let i = 0; i < 16; i++) {
      t.use(`p${i}`);
      expect(t.take(`p${i}`)).toBe(i);
    }
    expect(t.take('more')).toBe(-1);
  });

  it('show the middle of a photo of another shape, the right way up', () => {
    expect(cover(2, 1)).toEqual({ u: 0.25, v: 0, w: 0.5, h: 1 });
    expect(cover(1, 2)).toEqual({ u: 0, v: 0.25, w: 1, h: 0.5 });
    const all = cover(1, 1);
    const [u0, v0] = onTile(3, 2, 512, all, 0, 1);
    expect([u0, v0]).toEqual([(512 + RIM) / 1024, (512 + RIM) / 1024]);
    const [u1, v1] = onTile(3, 2, 512, all, 1, 0);
    expect([u1, v1]).toEqual([(1024 - RIM) / 1024, (1024 - RIM) / 1024]);
  });
});

describe('which photo hangs where', () => {
  it('is read carefully and kept short', () => {
    expect(cleanHung(null)).toEqual({ any: false, hung: {} });
    expect(cleanHung({ any: true, hung: { f1: 'ph_1', f2: '<img>', f3: 7 } })).toEqual({ any: true, hung: { f1: 'ph_1' } });
    let h = {};
    for (let i = 0; i < 700; i++) h = withHung(h, `f${i}`, 'ph_1');
    expect(Object.keys(h).length).toBe(500);
    expect(photoIn(h, 'f699')).toBe('ph_1');
    expect(photoIn(h, 'f0')).toBeNull();
    expect(photoIn(withHung(h, 'f699', null), 'f699')).toBeNull();
    // a copied house keeps its photos (its things get ~2 at the end of their ids)
    expect(photoIn(h, 'f699~2')).toBe('ph_1');
    expect(photoIn(withHung(h, 'f699~2', 'ph_2'), 'f699~2')).toBe('ph_2');
    expect(photoIn(h, 'constructor')).toBeNull();
  });

  it('names files by the time they were taken', () => {
    expect(photoName(new Date(2026, 2, 5, 9, 4, 7).getTime())).toBe('בית-החלומות-2026-03-05-090407.jpg');
  });
});

describe('hanging a photo', () => {
  const thumb = new Blob();
  const wide = { id: 'ph_wide', at: 1, w: 1920, h: 1080, thumb };
  const tall = { id: 'ph_tall', at: 2, w: 720, h: 1280, thumb };
  let b: Building;
  beforeEach(() => {
    b = buildTemplate(TEMPLATES[0].id)!;
    b.levels = [{ ...room(), id: 'l0' }, { ...room(), id: 'l1' }];
    b.x = 40;
    b.y = -12;
    b.rotation = 0.7;
    useStore.getState().loadProject({ ...emptyProject(), buildings: [b] });
    usePhotos.setState({ list: [wide, tall], hung: {}, fresh: null, album: null, holding: null });
  });
  const stand = (x: number, y: number, lx: number, ly: number, level = 0) => {
    const at = toSite(b, { x, y });
    const to = toSite(b, { x: x + lx, y: y + ly });
    return { at, floor: levelElevation(b, level), look: { x: to.x - at.x, y: to.y - at.y } };
  };
  const frames = (level = 0) => useStore.getState().project.buildings[0].levels[level].furniture;

  it('on a tour: on the wall in front, one step to undo, nothing about the photo in the project', () => {
    expect(hangHere('ph_wide', stand(3, 2, 0, -1, 1))).toBe(true);
    expect(frames(0).length).toBe(0);
    const [f] = frames(1);
    expect(f.x).toBeCloseTo(3, 2);
    expect(f.y).toBeCloseTo(0.02, 2);
    expect(photoIn(usePhotos.getState().hung, f.id)).toBe('ph_wide');
    const p = useStore.getState().project;
    expect(JSON.stringify(p)).not.toContain('ph_');
    const gift = packHouse(p.buildings[0], p);
    expect(gift).not.toContain('ph_');
    expect(gift).not.toContain(f.id);
    expect(readHouse(gift).building.levels[1].furniture[0].catalogId).toBe(PHOTO_FRAME);
    useStore.getState().undo();
    expect(frames(1).length).toBe(0);
    // … and it comes back with its photo
    useStore.getState().redo();
    expect(photoIn(usePhotos.getState().hung, frames(1)[0].id)).toBe('ph_wide');
  });

  it('outdoors it stays in the hand', () => {
    expect(hangHere('ph_wide', { at: { x: 0, y: 0 }, floor: 0, look: { x: 0, y: 1 } })).toBe(false);
    expect(usePhotos.getState().holding).toBe('ph_wide');
    expect(hangHere('ph_wide', stand(3, 2, 0, -1))).toBe(true);
    expect(usePhotos.getState().holding).toBeNull();
  });

  it('the hand is empty again when the tour ends, or with another tool while planning', () => {
    const st = useStore.getState();
    st.setMode('walk');
    const outside = { at: { x: 0, y: 0 }, floor: 0, look: { x: 0, y: 1 } };
    hangPhoto('ph_wide', outside);
    hangPhoto('ph_wide', outside);
    st.update((d) => void (d.name = 'x'));
    expect(usePhotos.getState().holding).toBe('ph_wide');
    st.setMode('site');
    expect(usePhotos.getState().holding).toBeNull();
    hangPhoto('ph_tall', null);
    expect(useStore.getState().mode).toBe('plan');
    expect(useStore.getState().tool).toEqual({ type: 'furniture', catalogId: PHOTO_FRAME });
    expect(usePhotos.getState().holding).toBe('ph_tall');
    st.setTool({ type: 'select' });
    expect(usePhotos.getState().holding).toBeNull();
  });

  it('a photo of the other shape turns the frame, a taken down frame is gone', () => {
    hangHere('ph_wide', stand(3, 2, 0, -1));
    const { id, size } = frames()[0];
    changePhoto(id, 'ph_tall');
    const f = findFrame(useStore.getState().project, id)!;
    expect(f.size!.h).toBeCloseTo(size!.w, 3);
    expect(f.elevation + f.size!.h / 2).toBeCloseTo(1.5, 1);
    expect(photoIn(usePhotos.getState().hung, id)).toBe('ph_tall');
    takeDown(id);
    expect(frames().length).toBe(0);
  });

  it('while planning: the frame that is placed gets the photo in the hand, a copy shows it too', () => {
    usePhotos.setState({ holding: 'ph_tall' });
    const item: FurnitureItem = { id: newId('f'), catalogId: PHOTO_FRAME, x: 1, y: 0.02, rotation: 0, elevation: 1.25 };
    framePlaced(item);
    expect(item.size!.h).toBeGreaterThan(item.size!.w);
    expect(usePhotos.getState().holding).toBeNull();
    const st = useStore.getState();
    st.update((d) => void d.buildings[0].levels[0].furniture.push(item));
    st.setMode('plan');
    useStore.getState().select({ kind: 'furniture', id: item.id });
    duplicateSelection();
    const copy = frames()[1];
    expect(copy.id).not.toBe(item.id);
    expect(photoIn(usePhotos.getState().hung, copy.id)).toBe('ph_tall');
    // a second frame from the catalog is an empty one
    const plain: FurnitureItem = { ...item, id: newId('f') };
    framePlaced(plain);
    expect(photoIn(usePhotos.getState().hung, plain.id)).toBeNull();
  });

  it('the room is found in a turned house', () => {
    const at = toSite(b, { x: 5.5, y: 3.5 });
    expect(roomAt(getGraph(b.levels[0].walls), { x: 5.5, y: 3.5 })).toBeTruthy();
    expect(hangHere('ph_wide', { ...stand(5.5, 3.5, 1, 0), at })).toBe(true);
    expect(frames()[0].x).toBeCloseTo(5.98, 2);
  });
});
