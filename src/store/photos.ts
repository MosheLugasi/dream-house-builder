/**
 * The photo album: photos taken in the game (io/photos.ts) and which of them hangs in which frame. Both stay in
 * this browser. A frame is an ordinary item of the project; that a photo hangs in it is written down only here
 * (localStorage `dhb.photos`: item id → photo id), so a backup, a house for a friend or another computer show the
 * frame's own plain picture.
 */
import { create } from 'zustand';
import { addPhoto, getPhoto, listPhotos, MOST_PHOTOS, removePhoto, type PhotoInfo } from '../io/photos';
import { saveFile } from '../io/storage';
import { useProgress } from '../game/progress';

const KEY = 'dhb.photos';
/** frames that are remembered, last hung last (deleted frames may come back with undo, so they are not looked for) */
const MOST_FRAMES = 500;

export type Hung = Readonly<Record<string, string>>;

/** The photo that was just taken, shown for a few seconds. */
export interface Fresh {
  info: PhotoInfo;
  photo: Blob;
  /** the picture as large as it was taken, when that is larger than the album keeps */
  best: Promise<Blob | null> | null;
  /** false: the album is full */
  kept: boolean;
}

export interface AlbumView {
  /** one photo, large */
  photo?: string;
  /** opened from this frame: another photo can be chosen for it */
  frame?: string;
}

interface PhotoState {
  /** something was ever photographed here (the way to the album is shown) */
  any: boolean;
  /** newest first; null until the album was opened or a photo was taken */
  list: PhotoInfo[] | null;
  hung: Hung;
  fresh: Fresh | null;
  album: AlbumView | null;
  /** a photo in the hand: it goes up on the next wall */
  holding: string | null;
}

/** What was written by this or another version of the game, or by hand. */
export function cleanHung(raw: unknown): { any: boolean; hung: Hung } {
  const v = (raw && typeof raw === 'object' ? raw : {}) as { any?: unknown; hung?: unknown };
  const hung: Record<string, string> = {};
  if (v.hung && typeof v.hung === 'object')
    for (const [k, id] of Object.entries(v.hung).slice(-MOST_FRAMES)) if (k !== '__proto__' && typeof id === 'string' && /^ph_\w+$/.test(id)) hung[k] = id;
  return { any: v.any === true || Object.keys(hung).length > 0, hung };
}

/** `frame` shows `photo` from now on (null: its own plain picture). */
export function withHung(hung: Hung, frame: string, photo: string | null): Hung {
  const rest = Object.entries(hung).filter(([k]) => k !== frame);
  return Object.fromEntries(photo === null ? rest : [...rest.slice(1 - MOST_FRAMES), [frame, photo]]);
}

/** The photo in this frame. (A copy of a house carries the ids of its things with ~2, ~3 at the end: model/ids.ts.) */
export function photoIn(hung: Hung, frame: string): string | null {
  const id = [frame, frame.replace(/~\d+$/, '')].find((k) => Object.hasOwn(hung, k));
  return id === undefined ? null : hung[id];
}

function read(): { any: boolean; hung: Hung } {
  try {
    return cleanHung(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return { any: false, hung: {} };
  }
}

export const usePhotos = create<PhotoState>(() => ({ ...read(), list: null, fresh: null, album: null, holding: null }));
const S = usePhotos.getState;
const set = usePhotos.setState;

/** Change what is written, on top of what another tab may have written meanwhile. */
function write(fn: (h: Hung) => Hung): void {
  const now = read();
  const next = { any: true, hung: fn(now.hung) };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* no storage: hangs until the page is closed */
  }
  set(next);
}

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) set(read());
  });

export const putInFrame = (frame: string, photo: string | null): void => write((h) => withHung(h, frame, photo));

/** A copy of a frame shows the same photo. */
export function copyFrame(from: string, to: string): void {
  const photo = photoIn(S().hung, from);
  if (photo) putInFrame(to, photo);
}

export async function loadAlbum(): Promise<void> {
  const list = await listPhotos();
  if (list) set({ list });
}

// ---- taking a photo --------------------------------------------------------------------------------

const small = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false;
/** longest side of what the album keeps */
const LONG = () => (small() ? 1280 : 1920);
const THUMB = 320;

function scaled(src: HTMLCanvasElement, long: number): HTMLCanvasElement {
  const k = Math.min(1, long / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * k));
  c.height = Math.max(1, Math.round(src.height * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const jpeg = (c: HTMLCanvasElement, q: number): Promise<Blob | null> => new Promise((r) => c.toBlob(r, 'image/jpeg', q));

const two = (n: number) => String(n).padStart(2, '0');
export function photoName(at: number): string {
  const d = new Date(at);
  return `בית-החלומות-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.jpg`;
}

/** Keep what `src` shows now. (Read at once: a 3D canvas is empty after its frame.) */
export async function snap(src: HTMLCanvasElement): Promise<void> {
  const c = scaled(src, LONG());
  const large = src.width > c.width * 1.2 ? jpeg(src, 0.92) : null;
  const at = Date.now();
  const [photo, thumb] = await Promise.all([jpeg(c, 0.86), jpeg(scaled(c, THUMB), 0.8)]);
  if (!photo || !thumb) return;
  const info: PhotoInfo = { id: `ph_${at.toString(36)}${Math.random().toString(36).slice(2, 7)}`, at, w: c.width, h: c.height, thumb };
  if (!S().list) await loadAlbum();
  const list = S().list;
  const kept = !!list && list.length < MOST_PHOTOS && (await addPhoto(info, photo));
  if (!kept && !(list && list.length >= MOST_PHOTOS)) {
    // no album in this browser (a private window, a full disk): the photo becomes a file, as ever
    saveFile((await large) ?? photo, photoName(at));
    useProgress.getState().setFlash('📸 התמונה נשמרה כקובץ');
    return;
  }
  if (kept) {
    set({ list: [info, ...(S().list ?? [])] });
    write((h) => h);
  }
  set({ fresh: { info, photo, best: large, kept } });
}

/** The photo that did not fit goes in as soon as there is room. */
async function keepFresh(): Promise<void> {
  const f = S().fresh;
  if (!f || f.kept || (S().list?.length ?? MOST_PHOTOS) >= MOST_PHOTOS) return;
  if (!(await addPhoto(f.info, f.photo))) return;
  set({ list: [f.info, ...(S().list ?? [])], fresh: { ...f, kept: true } });
}

export async function deletePhoto(id: string): Promise<void> {
  if (!(await removePhoto(id))) return;
  set((s) => ({ list: s.list?.filter((p) => p.id !== id) ?? null, fresh: s.fresh?.info.id === id ? null : s.fresh, holding: s.holding === id ? null : s.holding }));
  write((h) => Object.fromEntries(Object.entries(h).filter(([, p]) => p !== id)));
  await keepFresh();
}

/** The photo as a file on the player's computer. */
export async function downloadPhoto(id: string): Promise<void> {
  const f = S().fresh;
  const own = f?.info.id === id ? f : null;
  const blob = (own && ((await own.best) ?? own.photo)) ?? (await getPhoto(id));
  if (blob) saveFile(blob, photoName(own?.info.at ?? S().list?.find((p) => p.id === id)?.at ?? Date.now()));
}
