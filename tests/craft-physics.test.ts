/** What the workshop promises: a vehicle does what its shape, weight and engine make it do. */
import { describe, expect, it } from 'vitest';
import { analyse } from '../src/craft/analyse';
import type { CraftDesign } from '../src/craft/design';
import { buildModel } from '../src/craft/model';
import { testFlight } from '../src/craft/pilot';
import { presetById } from '../src/craft/presets';

const make = (id: string, change: (d: CraftDesign) => void = () => {}) => {
  const d = presetById(id)!.make();
  change(d);
  return d;
};
const fly = (d: CraftDesign) => testFlight(buildModel(d));
const wing = (d: CraftDesign) => d.wings.find((w) => w.role === 'wing')!;

describe('an aeroplane', () => {
  const good = fly(make('plane'));

  it('takes off, climbs and stays in the air as it was drawn', () => {
    expect(good.verdict).toBe('works');
    expect(good.height).toBeGreaterThan(30);
  });

  it('with smaller wings needs more speed, and with tiny ones never leaves the ground', () => {
    const less = analyse(make('plane', (d) => (wing(d).span *= 0.7)));
    expect(less.rotate).toBeGreaterThan(analyse(make('plane')).rotate * 1.1);
    const none = make('plane', (d) => {
      wing(d).span = 2;
      wing(d).chord = 0.5;
    });
    expect(fly(none).verdict).not.toBe('works');
    expect(analyse(none).verdict).toBe('no');
  });

  it('without a tail does not fly, unless the wing itself is shaped for it', () => {
    const bare = make('plane', (d) => (d.wings = d.wings.filter((w) => w.role === 'wing')));
    expect(analyse(bare).verdict).toBe('no');
    expect(fly(bare).verdict).not.toBe('works');
    const swept = make('flyingwing');
    expect(swept.wings.some((w) => w.role === 'tail')).toBe(false);
    expect(fly(swept).verdict).toBe('works');
  });

  it('with its weight behind the wing is out of balance', () => {
    const d = make('plane', (x) => x.engines.forEach((e) => (e.z = -x.body.len * 0.45)));
    const a = analyse(d);
    expect(a.verdict).toBe('no');
    expect(a.stability!.margin).toBeLessThan(analyse(make('plane')).stability!.margin);
  });

  it('with an engine that is too weak stays on the ground', () => {
    const d = make('plane', (x) => x.engines.forEach((e) => (e.kw = 6)));
    expect(fly(d).height).toBeLessThan(5);
  });
});

describe('a car', () => {
  const plain = analyse(make('family'));

  it('is quicker with more power and slower with more weight', () => {
    expect(analyse(make('family', (d) => d.engines.forEach((e) => (e.kw *= 2)))).quick![1]).toBeLessThan(plain.quick![1]);
    const heavy = analyse(make('family', (d) => d.extras.push({ id: 'x-1', kind: 'ballast', x: 0, y: 0.5, z: 0, size: 300 })));
    expect(heavy.mass).toBeGreaterThan(plain.mass + 250);
    expect(heavy.quick![1]).toBeGreaterThan(plain.quick![1]);
  });

  it('tips over more easily when it is narrow and tall', () => {
    const tall = analyse(
      make('family', (d) => {
        d.body.y += 0.5;
        for (const w of d.wheels) w.x *= 0.7;
      }),
    );
    expect(tall.tip).toBeLessThan(plain.tip * 0.8);
  });
});

describe('on the water and above it', () => {
  it('a boat that is too heavy goes down', () => {
    const light = analyse(make('speedboat'));
    const d = make('speedboat', (x) => {
      for (let i = 0; i < 6; i++) x.extras.push({ id: `x-${i}`, kind: 'ballast', x: 0, y: 0.5, z: 0, size: 300 });
    });
    expect(analyse(d).float).toBeLessThan(light.float * 0.7);
  });

  it('a helicopter needs its tail rotor, and a rotor that lifts more than it weighs', () => {
    expect(fly(make('heli')).verdict).toBe('works');
    expect(analyse(make('heli', (d) => (d.extras = d.extras.filter((e) => e.kind !== 'tailrotor')))).verdict).toBe('no');
    expect(analyse(make('heli', (d) => d.engines.forEach((e) => (e.kw *= 0.08)))).verdict).toBe('no');
  });
});
