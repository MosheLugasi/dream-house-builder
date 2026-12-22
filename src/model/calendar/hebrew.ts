/**
 * The Hebrew calendar, worked out with whole numbers only (no network, no language data of the browser: some
 * phones do not carry the Hebrew calendar). The fixed arithmetic calendar as it has been in use since Hillel II:
 * the new year is counted from the molad (29 days, 12 hours, 793 parts a month) and put off by the four dehiyyot.
 */

/** months in the order of the year; a leap year has 'adar1' before 'adar' (Purim is always in 'adar') */
export type HebrewMonth = 'tishri' | 'heshvan' | 'kislev' | 'tevet' | 'shvat' | 'adar1' | 'adar' | 'nisan' | 'iyar' | 'sivan' | 'tammuz' | 'av' | 'elul';

export interface HebrewDate {
  year: number;
  month: HebrewMonth;
  day: number;
}

/** days are counted from 1 January of the year 1 (day 1) */
export const dayNumber = (year: number, month0: number, day: number): number => Math.round(Date.UTC(year, month0, day) / 86_400_000) + 719_163;
/** 0 = Sunday */
export const weekday = (n: number): number => ((n % 7) + 7) % 7;

/** the day before the first of Tishri of the year 1 would be, less the count below */
const EPOCH = -1_373_427;

const isLeap = (y: number): boolean => (7 * y + 1) % 19 < 7;

/** Days from the epoch to the molad of Tishri of year y, put off when it falls late in the day or on a Sunday, Wednesday or Friday. */
function elapsed(y: number): number {
  const months = Math.floor((235 * y - 234) / 19);
  const parts = 12_084 + 13_753 * months;
  const day = 29 * months + Math.floor(parts / 25_920);
  return (3 * (day + 1)) % 7 < 3 ? day + 1 : day;
}

/** The first of Tishri. (No year has 356 or 382 days: the new year moves so that it does not come to that.) */
function newYear(y: number): number {
  const before = elapsed(y - 1);
  const at = elapsed(y);
  const after = elapsed(y + 1);
  return EPOCH + at + (after - at === 356 ? 2 : at - before === 382 ? 1 : 0);
}

function months(y: number): Array<[HebrewMonth, number]> {
  const days = newYear(y + 1) - newYear(y);
  return [
    ['tishri', 30],
    ['heshvan', days % 10 === 5 ? 30 : 29],
    ['kislev', days % 10 === 3 ? 29 : 30],
    ['tevet', 29],
    ['shvat', 30],
    ...(isLeap(y) ? ([['adar1', 30]] as Array<[HebrewMonth, number]>) : []),
    ['adar', 29],
    ['nisan', 30],
    ['iyar', 29],
    ['sivan', 30],
    ['tammuz', 29],
    ['av', 30],
    ['elul', 29],
  ];
}

export function toHebrew(n: number): HebrewDate {
  let year = Math.floor((n - EPOCH) / 365.2468) + 1;
  while (newYear(year) > n) year--;
  while (newYear(year + 1) <= n) year++;
  let left = n - newYear(year);
  for (const [month, days] of months(year)) {
    if (left < days) return { year, month, day: left + 1 };
    left -= days;
  }
  throw new Error('no such day');
}

/** The number of a Hebrew date (null: the month is not in that year). */
export function fromHebrew(year: number, month: HebrewMonth, day: number): number | null {
  let n = newYear(year);
  for (const [m, days] of months(year)) {
    if (m === month) return n + day - 1;
    n += days;
  }
  return null;
}
