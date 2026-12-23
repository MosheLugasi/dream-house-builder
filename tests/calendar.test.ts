import { describe, expect, it } from 'vitest';
import { dayNumber, fromHebrew, toHebrew, weekday, type HebrewMonth } from '../src/model/calendar/hebrew';
import { HOLIDAYS, holidayAt, seasonAt } from '../src/model/calendar/holidays';

/** the names the browser's own Hebrew calendar gives the months */
const NAMES: Record<string, HebrewMonth> = { Tishri: 'tishri', Heshvan: 'heshvan', Kislev: 'kislev', Tevet: 'tevet', Shevat: 'shvat', 'Adar I': 'adar1', Adar: 'adar', 'Adar II': 'adar', Nisan: 'nisan', Iyar: 'iyar', Sivan: 'sivan', Tamuz: 'tammuz', Av: 'av', Elul: 'elul' };

describe('the Hebrew calendar', () => {
  it('says the same as the one in the browser, every day of 130 years', () => {
    const f = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    let days = 0;
    for (let t = Date.UTC(1970, 0, 1); t < Date.UTC(2100, 0, 1); t += 86_400_000) {
      const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
      const d = new Date(t);
      const n = dayNumber(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      const h = toHebrew(n);
      if (h.year !== +p.year || h.month !== NAMES[p.month] || h.day !== +p.day) throw new Error(`${d.toISOString()}: ${JSON.stringify(h)}, not ${p.day} ${p.month} ${p.year}`);
      if (days++ % 97 === 0) expect(fromHebrew(h.year, h.month, h.day)).toBe(n);
    }
    expect(days).toBeGreaterThan(47_000);
  });

  it('knows the days of the week', () => {
    expect(weekday(dayNumber(2026, 11, 22))).toBe(2);
    expect(weekday(dayNumber(2024, 1, 29))).toBe(4);
  });
});

describe('holidays', () => {
  const on = (y: number, m: number, d: number, h = 12) => holidayAt(new Date(y, m - 1, d, h))?.holiday.id ?? null;

  it('are found on their days', () => {
    expect(on(2026, 9, 12)).toBe('rosh-hashana'); // 1 Tishri 5787
    expect(on(2026, 9, 9)).toBe('rosh-hashana');
    expect(on(2026, 9, 14)).toBeNull();
    expect(on(2026, 9, 21)).toBeNull(); // Yom Kippur
    expect(on(2026, 9, 26)).toBe('sukkot');
    expect(on(2026, 10, 3)).toBe('sukkot'); // Simhat Torah
    expect(on(2026, 10, 5)).toBeNull();
    expect(on(2027, 1, 23)).toBe('tu-bishvat');
    // a leap year: Purim is in the second Adar
    expect(on(2027, 2, 21)).toBeNull();
    expect(on(2027, 3, 23)).toBe('purim');
    expect(on(2027, 4, 22)).toBe('pesach');
    expect(on(2027, 5, 25)).toBe('lag-baomer');
    expect(on(2027, 6, 11)).toBe('shavuot');
    expect(on(2027, 7, 15)).toBeNull();
  });

  it('Hanukkah counts its candles, from evening to evening', () => {
    const candles = (d: number, h: number) => holidayAt(new Date(2026, 11, d, h))?.candles;
    expect(candles(3, 12)).toBeUndefined();
    expect(candles(4, 12)).toBe(0); // the first candle is lit in the evening
    expect(candles(4, 19)).toBe(1);
    expect(candles(5, 12)).toBe(1);
    expect(candles(5, 19)).toBe(2);
    expect(candles(11, 19)).toBe(8);
    expect(candles(12, 12)).toBe(8);
    expect(candles(12, 19)).toBeUndefined();
    // Kislev has 29 or 30 days: eight candles either way
    for (let y = 2020; y < 2045; y++) {
      const seen = new Set<number>();
      for (let t = 0; t < 60; t++) {
        const h = holidayAt(new Date(y, 10, 15 + t, 20));
        if (h?.holiday.id === 'hanukkah') seen.add(h.candles);
      }
      expect([...seen]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    }
  });

  it('Independence Day moves off Shabbat, and the day of remembrance before it is left alone', () => {
    // (the days on which it was kept)
    for (const [y, m, d] of [[2021, 4, 15], [2022, 5, 5], [2023, 4, 26], [2024, 5, 14], [2025, 5, 1], [2026, 4, 22], [2027, 5, 12]]) {
      expect(on(y, m, d), `${y}`).toBe('independence');
      expect(on(y, m, d - 1, 12), `${y}`).toBeNull();
      expect(on(y, m, d - 1, 20), `${y}`).toBe('independence');
      expect(on(y, m, d, 20), `${y}`).toBeNull();
    }
  });

  it('every holiday comes once a year', () => {
    for (let y = 2024; y < 2036; y++) {
      const seen: string[] = [];
      for (let t = 0; t < 366; t++) {
        const id = holidayAt(new Date(y, 0, 1 + t, 12))?.holiday.id;
        if (id && seen[seen.length - 1] !== id) seen.push(id);
      }
      for (const h of HOLIDAYS) expect(seen.filter((s) => s === h.id).length, `${h.id} ${y}`).toBeGreaterThan(0);
    }
  });

  it('seasons', () => {
    expect([1, 3, 5, 6, 9, 10, 11, 12].map((m) => seasonAt(new Date(2026, m - 1, 15)))).toEqual(['winter', 'spring', 'spring', 'summer', 'summer', 'autumn', 'autumn', 'winter']);
  });
});
