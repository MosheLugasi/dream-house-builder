/**
 * Holidays and seasons on tours: by the calendar of the device, a choice of the player ("I want Purim today"), or
 * none at all. A setting of this browser (localStorage `dhb.festive`), never of the project.
 */
import { create } from 'zustand';
import { HOLIDAYS, holidayAt, seasonAt, SEASONS, type Holiday, type HolidayId, type Season } from '../model/calendar/holidays';

const KEY = 'dhb.festive';

export type Pick = 'auto' | 'off' | HolidayId | Season;

const isSeason = (v: unknown): v is Season => typeof v === 'string' && Object.hasOwn(SEASONS, v);
const isHoliday = (v: unknown): v is HolidayId => HOLIDAYS.some((h) => h.id === v);

/** What the houses wear (one object for as long as it stays the same). */
export type Festive = { holiday: HolidayId; candles: number; season: Season } | { holiday: null; candles: 0; season: Season };

export function festiveOf(pick: Pick, now: Date): Festive | null {
  if (pick === 'off') return null;
  const season = seasonAt(now);
  if (isSeason(pick)) return { holiday: null, candles: 0, season: pick };
  const today = holidayAt(now);
  if (pick === 'auto') return today ? { holiday: today.holiday.id, candles: today.candles, season } : { holiday: null, candles: 0, season };
  // (Hanukkah in the middle of summer: all the candles)
  return { holiday: pick, candles: pick === 'hanukkah' ? (today?.holiday.id === pick ? today.candles : 8) : 0, season };
}

interface FestiveState {
  pick: Pick;
  /** the last day (local date) on which the holiday was wished */
  wished: string;
  now: Festive | null;
}

function read(): { pick: Pick; wished: string } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { pick?: unknown; wished?: unknown } | null;
    const pick = v?.pick;
    return { pick: pick === 'off' || isSeason(pick) || isHoliday(pick) ? pick : 'auto', wished: typeof v?.wished === 'string' ? v.wished : '' };
  } catch {
    return { pick: 'auto', wished: '' };
  }
}

const first = read();
export const useFestive = create<FestiveState>(() => ({ ...first, now: festiveOf(first.pick, new Date()) }));

function write(): void {
  const { pick, wished } = useFestive.getState();
  try {
    localStorage.setItem(KEY, JSON.stringify({ pick, wished }));
  } catch {
    /* no storage: until the page is closed */
  }
}

let looked = { pick: first.pick as Pick, quarter: Math.floor(Date.now() / 900_000) };

/** Look at the calendar again (a new choice, a new quarter of an hour). */
export function refreshFestive(now = new Date()): Festive | null {
  const quarter = Math.floor(now.getTime() / 900_000);
  if (looked.pick === useFestive.getState().pick && looked.quarter === quarter) return useFestive.getState().now;
  looked = { pick: useFestive.getState().pick, quarter };
  const was = useFestive.getState().now;
  const next = festiveOf(useFestive.getState().pick, now);
  if (was?.holiday !== next?.holiday || was?.candles !== next?.candles || was?.season !== next?.season) useFestive.setState({ now: next });
  return useFestive.getState().now;
}

export function pickFestive(pick: Pick): void {
  useFestive.setState({ pick });
  write();
  refreshFestive();
}

/** The holiday of today, once a day (by the calendar only). */
export function wishToday(now = new Date()): Holiday | null {
  const { pick, wished } = useFestive.getState();
  const today = pick === 'auto' ? holidayAt(now) : null;
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  if (!today || wished === day) return null;
  useFestive.setState({ wished: day });
  write();
  return today.holiday;
}
