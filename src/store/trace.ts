/**
 * Tracing a real floor plan: a picture under the plan of one level, brought to scale by a wall whose length
 * the player knows, then drawn over – or its walls are found by themselves (model/trace). The picture stays
 * in this browser (io/pictures.ts), never in the project. Loaded on first use.
 */
import { create } from 'zustand';
import { audio } from '../audio';
import { getFurniture } from '../catalog';
import { report, useProgress } from '../game/progress';
import { underlay } from '../editor2d/underlay';
import { listProjects } from '../io/storage';
import { deletePicture, getPicture, pictureKeys, putPicture } from '../io/pictures';
import { detectWalls, skewOf, WORK, type GrayImage } from '../model/trace/detect';
import { pictureToPlan, wallsToLevel, type PicturePlace } from '../model/trace/toLevel';
import { getGraph } from '../model/graph';
import type { Vec2 } from '../model/types';
import { currentBuilding, currentLevel, flushSave, useStore } from './store';

/** remembered per browser: is there any picture at all (else the database is never opened) */
export const TRACE_FLAG = 'dhb.trace';
/** the longest side a picture is kept with */
const MAX_SIDE = 2400;

interface Place extends PicturePlace {
  opacity: number;
}

interface TraceState {
  /** project / building / level the picture belongs to */
  key: string;
  picture: ImageBitmap | HTMLImageElement | null;
  place: Place | null;
  open: boolean;
  step: 'scale' | 'draw';
  /** the measured wall, picture pixels */
  line: { a: Vec2; b: Vec2 } | null;
  moving: boolean;
  busy: boolean;
  /** the level already has walls: ask before they are replaced */
  confirm: boolean;
  message: string;
  /** counts the plan's redraws, for what is laid over it */
  tick: number;
  load(file: Blob): Promise<void>;
  setOpen(open: boolean): void;
  setLine(end: 'a' | 'b', p: Vec2): void;
  setLength(meters: number): void;
  measure(): void;
  move(dx: number, dy: number): void;
  setMoving(on: boolean): void;
  setOpacity(v: number): void;
  detect(replace?: boolean): Promise<void>;
  drawOver(): void;
  remove(): void;
}

let blob: Blob | null = null;

const keyNow = (): string => {
  const st = useStore.getState();
  return `${st.project.id}/${currentBuilding(st.project).id}/${currentLevel(st.project, st.levelIndex).id}`;
};

export const lineLength = (s: Pick<TraceState, 'line' | 'place'>): number => (s.line && s.place ? Math.hypot(s.line.b.x - s.line.a.x, s.line.b.y - s.line.a.y) * s.place.scale : 0);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function keep(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(keepNow, 400);
}
/** Write what `keep` was going to write, before the picture makes room for another one. */
function keepNow(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const s = useTrace.getState();
  if (blob && s.place) void putPicture(s.key, { blob, place: s.place });
}

/** Read a picture file, at most `MAX_SIDE` pixels long (a phone's photo has five times that). */
async function read(file: Blob): Promise<{ picture: ImageBitmap; blob: Blob }> {
  const full = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(full.width, full.height));
  if (k === 1 && file.size < 1.5e6) return { picture: full, blob: file };
  const c = document.createElement('canvas');
  c.width = Math.round(full.width * k);
  c.height = Math.round(full.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, c.width, c.height);
  full.close();
  const small = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88));
  return { picture: await createImageBitmap(c), blob: small ?? file };
}

/** The picture as it lies on the plan, in gray, at `step` meters per pixel. */
function gray(picture: CanvasImageSource, place: PicturePlace, step: number): GrayImage {
  const c = Math.abs(Math.cos(place.rotation));
  const s = Math.abs(Math.sin(place.rotation));
  const canvas = document.createElement('canvas');
  const w = (canvas.width = Math.max(1, Math.round(((place.w * c + place.h * s) * place.scale) / step)));
  const h = (canvas.height = Math.max(1, Math.round(((place.w * s + place.h * c) * place.scale) / step)));
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.translate(w / 2, h / 2);
  g.rotate(place.rotation);
  g.scale(place.scale / step, place.scale / step);
  g.drawImage(picture, -place.w / 2, -place.h / 2);
  const rgba = g.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  return { w, h, data };
}

export const useTrace = create<TraceState>((set, get) => {
  const replace = (p: Partial<Place>) => {
    const place = get().place;
    if (!place) return;
    set({ place: { ...place, ...p } });
    underlay.redraw();
    keep();
  };
  return {
    key: '',
    picture: null,
    place: null,
    open: false,
    step: 'scale',
    line: null,
    moving: false,
    busy: false,
    confirm: false,
    message: '',
    tick: 0,
    load: async (file) => {
      set({ busy: true, message: '' });
      try {
        const got = await read(file);
        blob = got.blob;
        const { width: w, height: h } = got.picture;
        // in the middle of what is in view, about 13 m wide until it is measured
        const v = underlay.view();
        const at = v ? { x: (v.width / 2 - v.x) / v.scale, y: (v.height / 2 - v.y) / v.scale } : { x: 0, y: 0 };
        set({
          key: keyNow(),
          picture: got.picture,
          place: { x: at.x, y: at.y, rotation: 0, scale: 13 / w, w, h, opacity: 0.75 },
          line: { a: { x: w * 0.25, y: h * 0.5 }, b: { x: w * 0.75, y: h * 0.5 } },
          open: true,
          step: 'scale',
          confirm: false,
        });
        try {
          localStorage.setItem(TRACE_FLAG, '1');
        } catch {
          /* the picture is then there until the page closes */
        }
        const st = useStore.getState();
        if (st.mode !== 'plan') st.setMode('plan');
        st.select(null);
        st.setTool({ type: 'select' });
        underlay.redraw();
        keep();
        keepNow();
        // (a project nobody changed yet is not saved: the picture would have nothing to come back to)
        flushSave();
        audio.play('place');
      } catch {
        set({ message: '' });
        useProgress.getState().setFlash('לא הצלחנו לפתוח את הקובץ. נסו תמונה (JPG או PNG) או צילום מסך של התוכנית');
      }
      set({ busy: false });
    },
    setOpen: (open) => {
      set({ open, moving: false, confirm: false, message: '' });
      underlay.redraw();
    },
    setLine: (end, p) => {
      const { line, place } = get();
      if (!line || !place) return;
      set({ line: { ...line, [end]: { x: Math.max(0, Math.min(place.w, p.x)), y: Math.max(0, Math.min(place.h, p.y)) } } });
    },
    setLength: (meters) => {
      const { line, place } = get();
      if (!line || !place || !(meters > 0.2 && meters < 200)) return;
      const px = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
      if (px < 8) return;
      // the measured wall stays where it is on the screen; one that is nearly level is made level
      const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 };
      const before = pictureToPlan(place, mid.x, mid.y);
      const angle = Math.atan2(line.b.y - line.a.y, line.b.x - line.a.x);
      const off = angle - Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      const next: Place = { ...place, scale: meters / px, rotation: Math.abs(off) < 0.26 ? -off : 0 };
      const after = pictureToPlan(next, mid.x, mid.y);
      next.x += before.x - after.x;
      next.y += before.y - after.y;
      set({ step: 'draw' });
      replace(next);
      audio.play('success', { volume: 0.7 });
    },
    measure: () => {
      set({ step: 'scale', moving: false, message: '', confirm: false });
      underlay.redraw();
    },
    move: (dx, dy) => {
      const p = get().place;
      if (p) replace({ x: p.x + dx, y: p.y + dy });
    },
    setMoving: (moving) => {
      set({ moving, message: '' });
      underlay.redraw();
    },
    setOpacity: (opacity) => replace({ opacity }),
    detect: async (over = false) => {
      const { picture, place, busy, key } = get();
      if (!picture || !place || busy) return;
      const st = useStore.getState();
      if (currentLevel(st.project, st.levelIndex).walls.length && !over) {
        set({ confirm: true, message: '' });
        return;
      }
      set({ busy: true, confirm: false, message: '' });
      await new Promise((r) => setTimeout(r, 30));
      if (get().key !== key) return set({ busy: false });
      // a hand-drawn measuring line is never quite right: the walls themselves say what is level
      const skew = skewOf(gray(picture, place, Math.max(place.w, place.h) * place.scale / 700));
      const level: Place = { ...place, rotation: place.rotation - skew };
      const step = Math.max(WORK, (Math.max(place.w, place.h) * place.scale) / 2600);
      const img = gray(picture, level, step);
      const found = detectWalls(img, step);
      const got = wallsToLevel(found, { x: place.x, y: place.y, rotation: 0, scale: step, w: img.w, h: img.h });
      set({ busy: false });
      if (got.walls.length < 3) {
        set({ message: 'לא מצאנו כאן קירות (זה עובד כשהקירות מלאים בצבע כהה). אפשר לצייר מעל התמונה עם הכלי "חדר".' });
        return;
      }
      const rooms = getGraph(got.walls).rooms.length;
      st.update((d) => {
        const l = currentLevel(d, st.levelIndex);
        l.walls = got.walls;
        l.openings = got.openings;
        l.furniture = l.furniture.filter((f) => {
          const def = getFurniture(f.catalogId);
          return def?.stair || def?.lift;
        });
        l.roomStyles = [];
        delete l.balconies;
      });
      report('room-built', rooms);
      audio.play('fanfare', { volume: 0.8 });
      const n = got.openings.length;
      set({ message: `🎉 מצאנו ${got.walls.length} קירות${n ? `, ${n} דלתות וחלונות` : ''} ו־${rooms} חדרים. מה שלא מדויק – גוררים ומתקנים.` });
      replace({ rotation: level.rotation, opacity: Math.min(place.opacity, 0.45) });
    },
    drawOver: () => {
      set({ open: false, moving: false });
      useStore.getState().setTool({ type: 'room' });
    },
    remove: () => {
      const { key } = get();
      blob = null;
      set({ picture: null, place: null, open: false, line: null });
      underlay.redraw();
      void deletePicture(key).then(pictureKeys).then((k) => {
        try {
          if (!k.length) localStorage.removeItem(TRACE_FLAG);
        } catch {
          /* nothing to forget */
        }
      });
    },
  };
});

underlay.draw = (ctx, levelId, over) => {
  const s = useTrace.getState();
  if (!s.picture || !s.place || !s.key.endsWith(`/${levelId}`)) return;
  // while it is measured or moved, the picture lies over what is already drawn
  const measuring = s.open && (s.step === 'scale' || s.moving);
  if (measuring !== over) return;
  const p = s.place;
  ctx.save();
  ctx.globalAlpha = !measuring ? p.opacity : s.step === 'scale' ? 1 : 0.7;
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rotation);
  ctx.scale(p.scale, p.scale);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(s.picture, -p.w / 2, -p.h / 2);
  ctx.restore();
};
underlay.drawn = () => {
  if (useTrace.getState().open) useTrace.setState((s) => ({ tick: s.tick + 1 }));
};

/** pictures being copied for a project that became a copy: what looks for one waits for them */
let copying: Promise<unknown> = Promise.resolve();

/** The project goes on under another id (both this tab and another one changed it, or a backup of it was opened). */
async function copyPictures(from: string, to: string): Promise<void> {
  const keys = await pictureKeys();
  for (const k of keys) {
    const at = to + k.slice(from.length);
    if (!k.startsWith(`${from}/`) || keys.includes(at)) continue;
    const p = await getPicture<Place>(k);
    if (p) await putPicture(at, p);
  }
}

/** Bring the picture of the level being edited (if it has one). */
async function follow(): Promise<void> {
  const key = keyNow();
  const s = useTrace.getState();
  if (s.key === key) return;
  keepNow();
  const [from, building] = s.key.split('/');
  const { project } = useStore.getState();
  if (from && from !== project.id && project.buildings.some((b) => b.id === building)) {
    copying = copying.then(() => copyPictures(from, project.id));
    if (s.picture && s.key.slice(from.length) === key.slice(project.id.length)) {
      // the same floor: nothing moves on the screen
      useTrace.setState({ key });
      return;
    }
  }
  useTrace.setState({ key, picture: null, place: null, open: false, line: null, message: '', confirm: false });
  blob = null;
  underlay.redraw();
  await copying;
  const got = await getPicture<Place>(key);
  if (!got || keyNow() !== key || useTrace.getState().picture) return;
  try {
    const picture = await createImageBitmap(got.blob);
    if (keyNow() !== key) return;
    blob = got.blob;
    const { w, h } = got.place;
    useTrace.setState({ picture, place: got.place, step: 'draw', line: { a: { x: w * 0.25, y: h * 0.5 }, b: { x: w * 0.75, y: h * 0.5 } } });
    underlay.redraw();
  } catch {
    /* a broken picture is no reason to disturb */
  }
}
/** Pictures of projects that were deleted go too. */
async function tidy(): Promise<void> {
  const known = new Set(listProjects().map((p) => p.id));
  known.add(useStore.getState().project.id);
  for (const k of await pictureKeys()) if (!known.has(k.split('/')[0])) void deletePicture(k);
}

void follow();
setTimeout(() => void tidy(), 4000);
// (removing a floor or a house brings another one to the same index)
useStore.subscribe((s, p) => {
  if ((s.project !== p.project || s.levelIndex !== p.levelIndex || s.buildingIndex !== p.buildingIndex) && keyNow() !== useTrace.getState().key) void follow();
});
if (typeof window !== 'undefined') window.addEventListener('pagehide', keepNow);
