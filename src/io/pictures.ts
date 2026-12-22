/**
 * Pictures that belong to a plan but not into the project file (the floor plan being traced): IndexedDB of
 * this browser. They never leave the computer. Every function is quiet when the database is not available.
 */
export interface StoredPicture<P> {
  blob: Blob;
  place: P;
}

const DB = 'dhb-pictures';
const STORE = 'plans';

function db(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((v) => {
    d.close();
    return v as T | null;
  });
}

export const getPicture = <P>(key: string): Promise<StoredPicture<P> | null> => run<StoredPicture<P>>('readonly', (s) => s.get(key)).then((v) => v ?? null);
/** true when it was kept */
export const putPicture = <P>(key: string, value: StoredPicture<P>): Promise<boolean> => run('readwrite', (s) => s.put(value, key)).then((v) => v !== null);
export const deletePicture = (key: string): Promise<unknown> => run('readwrite', (s) => s.delete(key));
export const pictureKeys = (): Promise<string[]> => run('readonly', (s) => s.getAllKeys()).then((v) => (v ?? []).map(String));
