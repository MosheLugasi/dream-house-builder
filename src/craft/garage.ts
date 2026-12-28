/**
 * "המוסך שלי": the vehicles the player designed. Kept in this browser only (localStorage `dhb.garage`), never in a
 * project or its backup; a design leaves it as a file, by hand (`file.ts`).
 * Several tabs: of every design the newer version wins, minus what was deleted later (as `game/residents/own.ts`).
 */
import { create } from 'zustand';
import { CRAFT_ID, MAX, cleanDesign, isCraftId, newKey, type CraftDesign } from './design';

export interface GarageSaved {
  designs: CraftDesign[];
  /** deleted designs (id → when), so that another tab does not bring them back */
  gone: Record<string, number>;
}

const KEY = 'dhb.garage';
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function cleanGarage(raw: unknown): GarageSaved {
  const r = isRec(raw) ? raw : {};
  const gone: GarageSaved['gone'] = {};
  if (isRec(r.gone)) for (const [k, v] of Object.entries(r.gone)) if (CRAFT_ID.test(k) && typeof v === 'number' && Number.isFinite(v)) gone[k] = v;
  const designs: CraftDesign[] = [];
  for (const x of Array.isArray(r.designs) ? r.designs : []) {
    const d = cleanDesign(x);
    if (d && !designs.some((o) => o.id === d.id) && !(gone[d.id] >= d.at) && designs.length < MAX.designs) designs.push(d);
  }
  return { designs, gone };
}

export function mergeGarage(mine: GarageSaved, theirs: GarageSaved): GarageSaved {
  const gone = { ...theirs.gone };
  for (const [k, v] of Object.entries(mine.gone)) gone[k] = Math.max(v, gone[k] ?? 0);
  const designs: CraftDesign[] = [];
  for (const d of [...mine.designs, ...theirs.designs]) {
    if (gone[d.id] >= d.at) continue;
    const i = designs.findIndex((o) => o.id === d.id);
    if (i < 0) designs.push(d);
    else if (d.at > designs[i].at) designs[i] = d;
  }
  return { designs, gone };
}

let last = '';
let known: GarageSaved = { designs: [], gone: {} };
function read(): GarageSaved {
  try {
    const raw = typeof localStorage === 'undefined' ? '' : (localStorage.getItem(KEY) ?? '');
    if (raw !== last) {
      known = cleanGarage(raw ? JSON.parse(raw) : null);
      last = raw;
    }
  } catch {
    known = { designs: [], gone: {} };
  }
  return known;
}

interface GarageState extends GarageSaved {
  /** keep a design (new or changed). False: the garage is full, or the browser would not store it */
  put(d: CraftDesign): boolean;
  remove(id: string): void;
  /** bring a removed design back (undo) */
  restore(d: CraftDesign): void;
}

export const useGarage = create<GarageState>((set, get) => {
  const save = (next: GarageSaved): boolean => {
    const all = mergeGarage(next, read());
    set(all);
    try {
      const text = JSON.stringify({ designs: all.designs, gone: all.gone });
      localStorage.setItem(KEY, text);
      return true;
    } catch {
      // storage full or unavailable: they stay until the page is closed
      return false;
    }
  };
  return {
    ...read(),
    put: (d) => {
      const { designs, gone } = get();
      const old = designs.find((o) => o.id === d.id);
      if (!old && designs.length >= MAX.designs) return false;
      const next = cleanDesign({ ...d, at: Math.max(Date.now(), (old?.at ?? 0) + 1, (gone[d.id] ?? 0) + 1) });
      if (!next) return false;
      return save({ designs: old ? designs.map((o) => (o === old ? next : o)) : [next, ...designs], gone });
    },
    remove: (id) => {
      const { designs, gone } = get();
      const d = designs.find((o) => o.id === id);
      if (d) save({ designs: designs.filter((o) => o !== d), gone: { ...gone, [id]: Math.max(Date.now(), d.at) } });
    },
    restore: (d) => {
      get().put(d);
    },
  };
});

export const designById = (id: string): CraftDesign | undefined => (isCraftId(id) ? useGarage.getState().designs.find((d) => d.id === id) : undefined);

export const newCraftId = (): string => newKey('craft-');

if (typeof window !== 'undefined') {
  // another tab changed a design (the browser reports only other tabs' writes)
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) useGarage.setState(mergeGarage(useGarage.getState(), read()));
  });
}
