import { describe, expect, it } from 'vitest';
import { analyse } from '../src/craft/analyse';
import { CRAFT_ID, cleanDesign } from '../src/craft/design';
import { CRAFT_FORMAT, isCraftFile, packCraft, readCraft } from '../src/craft/file';
import { cleanGarage, mergeGarage } from '../src/craft/garage';
import { testFlight } from '../src/craft/pilot';
import { PRESETS, presetById } from '../src/craft/presets';
import { needsPilot, withFlight } from '../src/craft/verdict';

const one = (id: string, at: number, name = 'א') => ({ ...presetById('family')!.make(), id: `craft-${id}`, at, name });

describe('the garage', () => {
  it('keeps the newer version of every design, and what was deleted stays deleted', () => {
    const mine = { designs: [one('a', 10, 'ישן'), one('b', 5)], gone: { 'craft-c': 20 } };
    const theirs = { designs: [one('a', 12, 'חדש'), one('c', 15), one('d', 1)], gone: {} };
    const all = mergeGarage(mine, theirs);
    expect(all.designs.map((d) => d.id).sort()).toEqual(['craft-a', 'craft-b', 'craft-d']);
    expect(all.designs.find((d) => d.id === 'craft-a')!.name).toBe('חדש');
  });

  it('survives rubbish in the storage', () => {
    for (const raw of [null, 5, 'x', [], { designs: 7 }, { designs: [null, 3, { body: {} }, { id: '<b>', body: { st: 'no' } }], gone: { x: 1, 'craft-a': 'b' } }]) {
      const g = cleanGarage(raw);
      expect(Object.keys(g.gone)).toEqual([]);
      for (const d of g.designs) expect(d.id).toMatch(CRAFT_ID);
    }
  });
});

describe('a vehicle as a file', () => {
  it('comes back the same, as a new design', () => {
    for (const p of PRESETS) {
      const d = p.make();
      const raw = packCraft(d);
      expect(isCraftFile(raw)).toBe(true);
      expect(raw).not.toContain(d.id);
      const back = readCraft(raw);
      expect(back.id).not.toBe(d.id);
      expect({ ...back, id: d.id, at: d.at, name: d.name }).toEqual(d);
    }
  });

  it('refuses what is not a vehicle, and tames what is odd', () => {
    expect(() => readCraft('{')).toThrow();
    expect(() => readCraft('{"format":"x"}')).toThrow();
    expect(() => readCraft(JSON.stringify({ format: CRAFT_FORMAT, version: 9, design: {} }))).toThrow();
    expect(() => readCraft(JSON.stringify({ format: CRAFT_FORMAT, version: 1, design: { name: 'x' } }))).toThrow();
    const d = readCraft(JSON.stringify({ format: CRAFT_FORMAT, version: 1, design: { name: '\u202eabc'.repeat(30), body: { len: 1e9, st: [{ t: 0.5, w: -4 }] }, wheels: Array.from({ length: 500 }, () => ({ r: 'x', z: NaN })), paint: { base: 'url(x)' }, stickers: [{ kind: 'text', text: '<img>' }] } }));
    expect(d.name.length).toBeLessThanOrEqual(24);
    expect(d.wheels.length).toBeLessThanOrEqual(6);
    expect(d.body.len).toBeLessThanOrEqual(14);
    expect(d.paint.base).toMatch(/^#/);
    expect(cleanDesign(d)).toEqual(d);
  });
});

describe('the test pilot has the last word', () => {
  it('turns a design that only looks right into "not yet"', () => {
    const d = presetById('plane')!.make();
    const a = analyse(d);
    expect(needsPilot(a)).toBe(true);
    const good = withFlight(a, testFlight(a.model));
    expect(good.verdict).toBe(a.verdict);
    const bad = withFlight(a, { verdict: 'stays', run: 0, speed: 0, climb: 0, height: 0, top: 60, path: [] });
    expect(bad.verdict).toBe('no');
    expect(bad.findings[0].id).toBe('pilot');
    expect(needsPilot(analyse(presetById('family')!.make()))).toBe(false);
  });
});
