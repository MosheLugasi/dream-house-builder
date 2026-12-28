import { describe, expect, it } from 'vitest';
import { analyse } from '../src/craft/analyse';
import { MAX, cleanDesign, wheelCount, type CraftDesign } from '../src/craft/design';
import { SHAPES, addEngine, addExtra, addStation, addSticker, addWheel, addWing, bodySize, clearance, partOf, removePart, repair, setClearance, setEngineOut, setHeight, setLength, setShape, setWheelPlan, setWidth, surprise, wheelPlanOf, type WheelPlan } from '../src/craft/edit';
import { buildModel, floats } from '../src/craft/model';
import { testFlight } from '../src/craft/pilot';
import { PRESETS, presetById } from '../src/craft/presets';

const make = (id: string): CraftDesign => presetById(id)!.make();
const sane = (d: CraftDesign) => {
  const c = cleanDesign(d)!;
  const m = buildModel(c);
  expect(Number.isFinite(m.mass)).toBe(true);
  expect(m.mass).toBeGreaterThan(0);
  expect(Number.isFinite(m.cg.z + m.cg.y + m.I.pitch + m.I.roll + m.I.yaw)).toBe(true);
  return c;
};
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

describe('workshop editing', () => {
  it('resizes the body without losing its parts', () => {
    const d = make('family');
    const belly = clearance(d);
    setLength(d, 6);
    setWidth(d, 2.2);
    setHeight(d, 1);
    expect(d.body.len).toBe(6);
    expect(bodySize(d).w).toBeCloseTo(2.2, 5);
    expect(bodySize(d).h).toBeCloseTo(1, 5);
    expect(clearance(d)).toBeCloseTo(belly, 2);
    for (const w of d.wheels) expect(Math.abs(w.z)).toBeLessThan(3);
    setClearance(d, 0.4);
    expect(clearance(d)).toBeCloseTo(0.4, 1);
    sane(d);
  });

  it('gives every ready-made shape the size the body had', () => {
    for (const s of SHAPES) {
      const d = make('plane');
      const was = bodySize(d);
      setShape(d, s.id);
      const now = bodySize(d);
      expect(now.w, s.id).toBeCloseTo(was.w, 2);
      expect(now.h, s.id).toBeCloseTo(was.h, 2);
      sane(d);
    }
  });

  it('arranges wheels', () => {
    const count: Record<WheelPlan, number> = { '2': 2, '3': 3, '3b': 3, '4': 4, '6': 6 };
    for (const plan of Object.keys(count) as WheelPlan[]) {
      const d = make('family');
      setWheelPlan(d, plan);
      expect(wheelCount(d)).toBe(count[plan]);
      expect(wheelPlanOf(d)).toBe(plan);
      expect(d.wheels.some((w) => w.steer) && d.wheels.some((w) => w.drive)).toBe(true);
      sane(d);
    }
  });

  it('adds and removes every kind of part, up to its limit', () => {
    const d = make('blank');
    const ids = [addWheel(d, true), addWheel(d, false), addEngine(d, 'wheels'), addEngine(d, 'prop'), addEngine(d, 'rotor'), addEngine(d, 'water')];
    for (const r of ['wing', 'wing', 'tail', 'fin', 'canard', 'spoiler'] as const) ids.push(addWing(d, r));
    for (const k of ['ballast', 'fuel', 'skids', 'floats', 'balloon', 'sail', 'tailrotor'] as const) ids.push(addExtra(d, k));
    ids.push(addSticker(d, 'star'), addSticker(d, 'text', 'שלום'));
    // (floats take the place of the wheels)
    for (const id of ids.slice(2)) expect(partOf(d, id), String(id)).not.toBeNull();
    const c = sane(d);
    for (const id of ids.slice(2)) expect(partOf(c, id)).not.toBeNull();
    const wing = c.wings[0];
    c.stickers[0].on = wing.id;
    removePart(c, wing.id);
    expect(c.wings.some((w) => w.id === wing.id)).toBe(false);
    expect(c.stickers).toHaveLength(1);
    while (addWheel(c, true));
    expect(c.wheels).toHaveLength(MAX.wheels);
    while (addStation(c) !== null);
    expect(sane(c).body.st).toHaveLength(MAX.stations);
  });

  it('moves an engine to where its new work is', () => {
    const d = make('family');
    setEngineOut(d.engines[0], d, 'prop');
    expect(sane(d).engines[0].out).toBe('prop');
    setEngineOut(d.engines[0], d, 'rotor');
    expect(analyse(sane(d)).kind).toBe('hover');
  });

  it('repairs an aeroplane that lost its tail, wheels and power', () => {
    const d = make('plane');
    d.wings = d.wings.filter((w) => w.role === 'wing');
    d.wheels = [];
    d.engines[0].kw = 15;
    expect(analyse(cleanDesign(d)!).verdict).toBe('no');
    expect(repair(d).length).toBeGreaterThan(1);
    const c = cleanDesign(d)!;
    expect(analyse(c).findings.filter((f) => f.level === 'bad')).toEqual([]);
    expect(['works', 'unsteady']).toContain(testFlight(buildModel(c)).verdict);
  });

  it('surprises with something that works', () => {
    const kinds = new Set<string>();
    for (let i = 1; i <= 40; i++) {
      const d = surprise(seeded(i * 7919));
      const a = analyse(d);
      kinds.add(a.kind);
      expect(a.verdict, `${i} ${d.base} ${a.findings[0]?.id}`).not.toBe('no');
      expect(d.name.length).toBeGreaterThan(1);
    }
    expect(kinds.size).toBeGreaterThan(3);
  });
});

describe('the starting points', () => {
  for (const p of PRESETS)
    it(`${p.id} works as it is`, () => {
      const d = p.make();
      const a = analyse(d);
      if (p.id === 'blank') return expect(a.kind).toBe('still');
      expect(a.verdict, a.findings[0]?.id).not.toBe('no');
      if (a.road) return expect(a.top).toBeGreaterThan(20);
      expect(testFlight(a.model).verdict).toBe('works');
      if (p.base === 'boat') expect(floats(a.model)).toBe(true);
    });
});
