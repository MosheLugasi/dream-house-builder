/**
 * Photos taken in the game: IndexedDB of this browser, in a database of their own. They are never part of a
 * project, a backup or a house file, and nothing here sends them anywhere. The small pictures of the album
 * are kept apart from the photos themselves, so opening the album does not read them all.
 * Every function is quiet when the database is not available (private windows).
 */
export interface PhotoInfo {
  id: string;
  /** when it was taken (ms) */
  at: number;
  w: number;
  h: number;
  thumb: Blob;
}

/** an album this big is full (about 25 MB on a computer, half of it on a phone) */
export const MOST_PHOTOS = 60;

const DB = 'dhb-photos';
const INFO = 'info';
const FULL = 'full';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(INFO);
        r.result.createObjectStore(FULL);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** `ok` only when everything was really kept (a full disk shows when the transaction ends). */
async function run<T>(mode: IDBTransactionMode, stores: string[], fn: (t: IDBTransaction) => IDBRequest<T>): Promise<{ ok: boolean; value: T | null }> {
  const d = await open();
  if (!d) return { ok: false, value: null };
  const out = await new Promise<{ ok: boolean; value: T | null }>((resolve) => {
    try {
      const t = d.transaction(stores, mode);
      const req = fn(t);
      t.oncomplete = () => resolve({ ok: true, value: req.result });
      t.onabort = t.onerror = () => resolve({ ok: false, value: null });
    } catch {
      resolve({ ok: false, value: null });
    }
  });
  d.close();
  return out;
}

/** The album, newest first; null when this browser keeps none. */
export async function listPhotos(): Promise<PhotoInfo[] | null> {
  const r = await run<PhotoInfo[]>('readonly', [INFO], (t) => t.objectStore(INFO).getAll());
  return r.ok && r.value ? r.value.sort((a, b) => b.at - a.at) : null;
}

export const getPhoto = (id: string): Promise<Blob | null> => run<Blob | undefined>('readonly', [FULL], (t) => t.objectStore(FULL).get(id)).then((r) => r.value ?? null);

/** true when it was kept */
export const addPhoto = (info: PhotoInfo, photo: Blob): Promise<boolean> =>
  run('readwrite', [INFO, FULL], (t) => {
    t.objectStore(FULL).put(photo, info.id);
    return t.objectStore(INFO).put(info, info.id);
  }).then((r) => r.ok);

export const removePhoto = (id: string): Promise<boolean> =>
  run('readwrite', [INFO, FULL], (t) => {
    t.objectStore(FULL).delete(id);
    return t.objectStore(INFO).delete(id);
  }).then((r) => r.ok);
