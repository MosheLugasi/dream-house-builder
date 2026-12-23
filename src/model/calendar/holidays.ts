/**
 * Which holiday and which season it is, from the clock of the device. Days begin in the evening. Fast days and
 * days of remembrance are left alone: nothing is decorated then.
 */
import { dayNumber, fromHebrew, toHebrew, weekday, type HebrewMonth } from './hebrew';

export type HolidayId = 'rosh-hashana' | 'sukkot' | 'hanukkah' | 'tu-bishvat' | 'purim' | 'pesach' | 'independence' | 'lag-baomer' | 'shavuot';

export interface Holiday {
  id: HolidayId;
  name: string;
  icon: string;
  greeting: string;
  /** shown from … to (the day before the holiday and a little earlier, when people decorate) */
  from: [HebrewMonth, number];
  to: [HebrewMonth, number];
}

export const HOLIDAYS: Holiday[] = [
  { id: 'rosh-hashana', name: 'ראש השנה', icon: '🍎', greeting: 'שנה טובה ומתוקה!', from: ['elul', 26], to: ['tishri', 2] },
  { id: 'sukkot', name: 'סוכות', icon: '🌿', greeting: 'חג סוכות שמח!', from: ['tishri', 12], to: ['tishri', 22] },
  { id: 'hanukkah', name: 'חנוכה', icon: '🕎', greeting: 'חנוכה שמח!', from: ['kislev', 24], to: ['kislev', 32] },
  { id: 'tu-bishvat', name: 'ט״ו בשבט', icon: '🌳', greeting: 'ט״ו בשבט שמח!', from: ['shvat', 13], to: ['shvat', 15] },
  { id: 'purim', name: 'פורים', icon: '🎭', greeting: 'פורים שמח!', from: ['adar', 11], to: ['adar', 15] },
  { id: 'pesach', name: 'פסח', icon: '🌷', greeting: 'חג פסח שמח!', from: ['nisan', 12], to: ['nisan', 21] },
  // (the day itself: the day before is a day of remembrance)
  { id: 'independence', name: 'יום העצמאות', icon: '🇮🇱', greeting: 'יום עצמאות שמח!', from: ['iyar', 5], to: ['iyar', 5] },
  { id: 'lag-baomer', name: 'ל״ג בעומר', icon: '🔥', greeting: 'ל״ג בעומר שמח!', from: ['iyar', 17], to: ['iyar', 18] },
  { id: 'shavuot', name: 'שבועות', icon: '🌾', greeting: 'חג שבועות שמח!', from: ['sivan', 3], to: ['sivan', 6] },
];
export const holidayInfo = (id: HolidayId): Holiday => HOLIDAYS.find((h) => h.id === id)!;

/** the hour at which a new day begins (about dusk; nobody waits for three stars here) */
const EVENING = 18;

/** Independence Day moves off Friday, Shabbat and Sunday evening. */
function independence(year: number): number {
  const n = fromHebrew(year, 'iyar', 5)!;
  const d = weekday(n);
  return n + (d === 5 ? -1 : d === 6 ? -2 : d === 1 ? 1 : 0);
}

export interface Today {
  holiday: Holiday;
  /** Hanukkah: candles to light (1–8; 0 on the day before) */
  candles: number;
}

/** The holiday of this moment (local time of the device), or null. */
export function holidayAt(now: Date): Today | null {
  const n = dayNumber(now.getFullYear(), now.getMonth(), now.getDate()) + (now.getHours() >= EVENING ? 1 : 0);
  const { year } = toHebrew(n);
  for (const holiday of HOLIDAYS) {
    // (the days before the new year belong to the old one)
    for (const y of holiday.id === 'rosh-hashana' ? [year, year - 1] : [year]) {
      const special = holiday.id === 'independence' ? independence(y) : null;
      const from = special ?? fromHebrew(y, ...holiday.from)!;
      const to = special ?? fromHebrew(holiday.id === 'rosh-hashana' ? y + 1 : y, ...holiday.to)!;
      if (n < from || n > to) continue;
      return { holiday, candles: holiday.id === 'hanukkah' ? Math.min(8, n - from) : 0 };
    }
  }
  return null;
}

export type Season = 'autumn' | 'winter' | 'spring' | 'summer';
export const SEASONS: Record<Season, { name: string; icon: string }> = {
  autumn: { name: 'סתיו', icon: '🍂' },
  winter: { name: 'חורף', icon: '🌧️' },
  spring: { name: 'אביב', icon: '🌼' },
  summer: { name: 'קיץ', icon: '☀️' },
};

/** The seasons as they feel in Israel: a short spring, a long summer. */
export function seasonAt(now: Date): Season {
  const m = now.getMonth() + 1;
  return m >= 6 && m <= 9 ? 'summer' : m >= 10 && m <= 11 ? 'autumn' : m === 12 || m <= 2 ? 'winter' : 'spring';
}
