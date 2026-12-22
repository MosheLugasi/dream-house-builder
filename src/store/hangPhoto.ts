/** Hanging a photo of the album on a wall: at once on a tour of the house, with the furniture tool while planning. */
import { audio } from '../audio';
import { getFurniture, itemSize } from '../catalog';
import { report, useProgress } from '../game/progress';
import { frameSize, isPhotoFrame, PHOTO_FRAME } from '../model/frames';
import { getGraph, roomAt } from '../model/graph';
import { wallSpot } from '../model/hang';
import { levelElevation, newId, toLocal, type FurnitureItem, type Project, type Vec2 } from '../model/types';
import { putInFrame, usePhotos } from './photos';
import { useStore } from './store';

/** Someone standing in the neighborhood: the place (site coordinates), the floor's height and the look. */
export interface Standing {
  at: Vec2;
  floor: number;
  look: Vec2;
}

const say = (text: string) => useProgress.getState().setFlash(text);
const photoOf = (id: string) => usePhotos.getState().list?.find((p) => p.id === id) ?? usePhotos.getState().fresh?.info;

/** The house and the level someone stands in, and the same standing in the house's own coordinates. */
export function standingIn(p: Pick<Project, 'buildings'>, me: Standing): { building: string; level: number; at: Vec2; look: Vec2 } | null {
  for (const b of p.buildings) {
    const at = toLocal(b, me.at);
    for (let i = 0; i < b.levels.length; i++) {
      if (Math.abs(levelElevation(b, i) - me.floor) > 0.4 || !roomAt(getGraph(b.levels[i].walls), at)) continue;
      const far = toLocal(b, { x: me.at.x + me.look.x, y: me.at.y + me.look.y });
      return { building: b.id, level: i, at, look: { x: far.x - at.x, y: far.y - at.y } };
    }
  }
  return null;
}

let forget = () => {};
/** The photo stays in the hand for as long as this holds. */
function inHand(photo: string, holds: (s: ReturnType<typeof useStore.getState>) => boolean): void {
  forget();
  usePhotos.setState({ holding: photo, fresh: null, album: null });
  forget = useStore.subscribe((s) => {
    if (holds(s)) return;
    forget();
    if (usePhotos.getState().holding === photo) usePhotos.setState({ holding: null });
  });
}

/** Hang it on the wall in front; false when there is none (the photo then stays in the hand). */
export function hangHere(photo: string, me: Standing): boolean {
  const p = useStore.getState().project;
  const info = photoOf(photo);
  const here = standingIn(p, me);
  const b = here && p.buildings.find((q) => q.id === here.building);
  if (here && b && info) {
    const def = getFurniture(PHOTO_FRAME)!;
    for (const scale of [1, 0.75, 0.55]) {
      const size = { ...frameSize(info.w, info.h, scale), d: def.size.d };
      const at = wallSpot(b.levels, here.level, here.at, here.look, size);
      if (!at) continue;
      const item: FurnitureItem = { id: newId('f'), catalogId: PHOTO_FRAME, ...at, size };
      putInFrame(item.id, photo);
      useStore.getState().update((d) => void d.buildings.find((q) => q.id === b.id)?.levels[here.level].furniture.push(item));
      usePhotos.setState({ holding: null, fresh: null, album: null });
      report('furniture-placed');
      audio.play('place');
      say('🖼️ התמונה תלויה על הקיר!');
      return true;
    }
  }
  inHand(photo, (s) => s.mode === 'walk');
  say(here ? 'כאן אין מקום על הקיר. עומדים מול קיר פנוי ולוחצים שוב' : 'נכנסים לבית, עומדים מול קיר ולוחצים שוב');
  return false;
}

/** "לתלות על הקיר", wherever the player is. */
export function hangPhoto(photo: string, me: Standing | null): void {
  const st = useStore.getState();
  if (st.mode === 'walk') {
    if (me) hangHere(photo, me);
    return;
  }
  // (from the map: into the house that was open last)
  if (st.scope !== 'building') st.setMode('plan');
  useStore.getState().setTool({ type: 'furniture', catalogId: PHOTO_FRAME });
  // (another tool, Esc, another view: the photo goes back into the album)
  inHand(photo, ({ tool }) => tool.type === 'furniture' && tool.catalogId === PHOTO_FRAME);
  say('לוחצים על קיר כדי לתלות את התמונה');
}

/**
 * A frame is about to be placed: the photo in the hand goes into it, and a frame for the wall gets the photo's
 * shape (small ones for tables keep theirs: the photo fills them).
 */
export function framePlaced(item: FurnitureItem): void {
  const { holding } = usePhotos.getState();
  if (!holding || !isPhotoFrame(item.catalogId)) return;
  putInFrame(item.id, holding);
  usePhotos.setState({ holding: null });
  const info = photoOf(holding);
  if (!info || item.catalogId !== PHOTO_FRAME) return;
  item.size = { ...frameSize(info.w, info.h), d: getFurniture(PHOTO_FRAME)!.size.d };
  item.elevation = Math.round((1.5 - item.size.h / 2) * 100) / 100;
}


/** Another photo for a frame that hangs already; the frame turns when the photo's shape asks for it. */
export function changePhoto(frame: string, photo: string): void {
  const info = photoOf(photo);
  putInFrame(frame, photo);
  usePhotos.setState({ album: null });
  const item = findFrame(useStore.getState().project, frame);
  const def = item && getFurniture(item.catalogId);
  if (!info || !item || !def || item.catalogId !== PHOTO_FRAME) return;
  const s = itemSize(def, item);
  if (info.w > info.h === s.w > s.h) return;
  useStore.getState().update((d) => {
    const f = findFrame(d, frame);
    if (!f) return;
    f.elevation = Math.max(0.2, f.elevation + (s.h - s.w) / 2);
    f.size = { ...s, w: s.h, h: s.w };
  });
}

export function takeDown(frame: string): void {
  useStore.getState().update((d) => {
    d.site.props = d.site.props.filter((f) => f.id !== frame);
    for (const b of d.buildings) for (const l of b.levels) if (l.furniture.some((f) => f.id === frame)) l.furniture = l.furniture.filter((f) => f.id !== frame);
  });
  usePhotos.setState({ album: null });
  audio.play('delete', { volume: 0.7 });
}

export function findFrame(p: Pick<Project, 'site' | 'buildings'>, id: string): FurnitureItem | undefined {
  for (const b of p.buildings) for (const l of b.levels) for (const f of l.furniture) if (f.id === id) return f;
  return p.site.props.find((f) => f.id === id);
}

