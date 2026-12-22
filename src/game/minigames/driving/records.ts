import { cleanName } from './challenge';
import type { DriveScore } from './score';

/**
 * What the driving contest remembers on this device (localStorage `dhb.games.driving`): the best drive of every
 * route, the licence and the nicknames typed last. Merged with what storage holds on every write, so several
 * tabs do not lose each other's results.
 */
export interface RouteBest {
  name: string;
  score: number;
  praise: number;
  time: number;
  /** when (ms), to drop the oldest routes */
  at: number;
}

export interface DrivingBook {
  best: Record<string, RouteBest>;
  licence: number;
  names: string[];
}

const KEY = 'dhb.games.driving';
/** routes remembered */
const MAX_ROUTES = 80;

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Whatever was stored, as a sound book. */
export function readBook(raw: string | null | undefined): DrivingBook {
  const out: DrivingBook = { best: {}, licence: 0, names: [] };
  if (!raw) return out;
  try {
    const o = JSON.parse(raw) as Partial<DrivingBook> | null;
    out.licence = Math.floor(num(o?.licence, 0, 4) ?? 0);
    if (Array.isArray(o?.names)) out.names = o.names.map(cleanName).filter(Boolean).slice(0, 6);
    for (const [id, b] of Object.entries(o?.best ?? {})) {
      const score = num(b?.score, 0, 100);
      const time = num(b?.time, 0, 1e6);
      if (score === null || time === null || !/^[0-9a-z|-]{1,60}$/.test(id)) continue;
      out.best[id] = { name: cleanName(b.name), score, praise: num(b.praise, 0, 1e4) ?? 0, time, at: num(b.at, 0, 1e15) ?? 0 };
    }
  } catch {
    /* unreadable: start a new book */
  }
  return out;
}

export const beats = (a: Pick<RouteBest, 'score' | 'praise' | 'time'>, b: Pick<RouteBest, 'score' | 'praise' | 'time'>): boolean =>
  (a.score - b.score || a.praise - b.praise || Math.round(b.time) - Math.round(a.time)) > 0;

/** Two books as one: the better drive of every route, the higher licence, the newer names. */
export function mergeBooks(mine: DrivingBook, other: DrivingBook): DrivingBook {
  const best = { ...other.best };
  for (const [id, b] of Object.entries(mine.best)) if (!best[id] || beats(b, best[id])) best[id] = b;
  const keep = Object.entries(best)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_ROUTES);
  return { best: Object.fromEntries(keep), licence: Math.max(mine.licence, other.licence), names: mine.names.length ? mine.names : other.names };
}

const load = (): DrivingBook => {
  try {
    return readBook(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
  } catch {
    return readBook(null);
  }
};

let book: DrivingBook | null = null;
export const drivingBook = (): DrivingBook => (book ??= load());

function save(): void {
  book = mergeBooks(drivingBook(), load());
  try {
    localStorage.setItem(KEY, JSON.stringify(book));
  } catch {
    /* storage unavailable: the book lives until the page closes */
  }
}

/** The records are per route and car (a small car is easier to place than a van). */
export const recordKey = (routeId: string, car: string): string => `${routeId}|${car}`;

/** Remember a finished drive; returns the best before it and whether this one is the new best. */
export function keepDrive(key: string, name: string, r: DriveScore, at = Date.now()): { before: RouteBest | null; best: boolean } {
  book = mergeBooks(drivingBook(), load());
  const before = book.best[key] ?? null;
  const mine: RouteBest = { name: cleanName(name), score: r.score, praise: r.praise, time: r.time, at };
  const best = !before || beats(mine, before);
  if (best) book.best[key] = mine;
  save();
  return { before, best };
}

/** The licence only ever grows; returns the new level when it did. */
export function raiseLicence(level: number): number | null {
  if (level <= drivingBook().licence) return null;
  book = { ...drivingBook(), licence: level };
  save();
  return level;
}

export function rememberNames(names: string[]): void {
  book = { ...drivingBook(), names: names.map(cleanName).filter(Boolean).slice(0, 6) };
  save();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && book) book = mergeBooks(book, load());
  });
}
