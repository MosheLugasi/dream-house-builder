import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import { topSpeedOf } from '../src/physics/vehicleParams';
import { Gauge, gaugeScale, gaugeStep } from '../src/ui/Gauge';

describe('dashboard gauges', () => {
  it('the speedometer is scaled to the vehicle: 0–20 for a kick scooter … 0–320 for a formula car', () => {
    expect(gaugeScale(15)).toBe(20);
    expect(gaugeScale(30)).toBe(30);
    expect(gaugeScale(180)).toBe(180);
    expect(gaugeScale(250)).toBe(280);
    expect(gaugeScale(320)).toBe(320);
    for (const d of FURNITURE) {
      if (!d.vehicle) continue;
      const top = topSpeedOf(d) * 3.6;
      const s = gaugeScale(top);
      // the needle reaches the top speed, with little dial left over
      expect(s, d.id).toBeGreaterThanOrEqual(top - 0.5);
      expect(s, d.id).toBeLessThan(Math.max(top * 1.5, top + 35));
      // and the dial ends on a number
      expect((s / gaugeStep(s)) % 1, d.id).toBe(0);
    }
  });

  it('numbers fall on round steps, about six of them', () => {
    for (const max of [20, 30, 40, 60, 100, 180, 200, 280, 320, 7, 10, 11]) {
      const s = gaugeStep(max);
      expect(max / s, `${max}`).toBeGreaterThanOrEqual(2);
      expect(max / s, `${max}`).toBeLessThanOrEqual(8);
    }
    expect(gaugeStep(180)).toBe(30);
    expect(gaugeStep(7)).toBe(1);
  });

  it('draws a dial with a needle, numbers, the read-out and the unit', () => {
    const html = renderToStaticMarkup(createElement(Gauge, { value: 87.4, max: 180, unit: 'קמ״ש', redFrom: 160 }));
    expect(html).toContain('gauge-needle');
    expect(html).toContain('>87<');
    expect(html).toContain('קמ״ש');
    expect(html).toContain('>180<');
    expect(html).toContain('gauge-red');
    expect(html).toContain('dir="ltr"');
  });
});
