import { describe, expect, it } from 'vitest';
import '../src/catalog';
import { FURNITURE, resolveColors } from '../src/catalog';
import { A4, drawSheet, fittingScales, outlined, planBox, scaleWords } from '../src/editor2d/planSheet';
import { emptyBuilding } from '../src/model/defaults';
import { buildTemplate, TEMPLATES } from '../src/model/templates';

/** a canvas context that keeps the points of every path, in page units (pixels) */
function recorder() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const mul = (n: number[]) => (m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]);
  const at = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  let path: Array<[number, number]> = [];
  const fills: Array<{ color: unknown; pts: Array<[number, number]> }> = [];
  const texts: string[] = [];
  const state: Record<string | symbol, unknown> = { globalAlpha: 1, lineWidth: 1, fillStyle: '#000', strokeStyle: '#000' };
  const own: Record<string, unknown> = {
    save: () => stack.push(m),
    restore: () => (m = stack.pop() ?? m),
    setTransform: (...n: number[]) => (m = n),
    translate: (x: number, y: number) => mul([1, 0, 0, 1, x, y]),
    scale: (x: number, y: number) => mul([x, 0, 0, y, 0, 0]),
    rotate: (a: number) => mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]),
    beginPath: () => (path = []),
    moveTo: (x: number, y: number) => path.push(at(x, y)),
    lineTo: (x: number, y: number) => path.push(at(x, y)),
    fill: () => fills.push({ color: state.fillStyle, pts: path }),
    fillText: (t: string) => texts.push(t),
    measureText: (t: string) => ({ width: t.length * 2 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
  };
  const ctx = new Proxy(state, {
    get: (t, k) => (typeof k === 'string' && k in own ? own[k] : k in t ? t[k] : () => undefined),
    set: (t, k, v) => ((t[k] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, fills, texts, depth: () => stack.length, state };
}

describe('the plan on paper', () => {
  it('is to scale: 12 metres of wall are 16 centimetres at 1:75', () => {
    const b = buildTemplate('house-family')!;
    const box = planBox(b)!;
    const [best, ...rest] = fittingScales(box);
    expect(best).toEqual({ scale: 75, landscape: true });
    expect(rest[0].scale).toBe(100);
    for (const outline of [false, true]) {
      const px = 5;
      const r = recorder();
      drawSheet(r.ctx, b, 0, box, best.scale, best.landscape, px, { outline, furniture: true, measures: true });
      const walls = r.fills.filter((f) => f.color === (outline ? '#2b2f36' : '#3d424b')).flatMap((f) => f.pts);
      const xs = walls.map((p) => p[0] / px);
      const ys = walls.map((p) => p[1] / px);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      expect(x1 - x0).toBeCloseTo(((box.x1 - box.x0) * 1000) / 75, 3);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(((box.y1 - box.y0) * 1000) / 75, 3);
      // in the middle of the page, inside its margins
      expect((x0 + x1) / 2).toBeCloseTo(A4.h / 2, 3);
      expect(x0).toBeGreaterThan(9);
      expect(Math.min(...ys)).toBeGreaterThan(20);
      expect(Math.max(...ys)).toBeLessThan(A4.w - 20);
      expect(r.texts).toContain('סלון ומטבח');
      expect(r.texts).toContain('קנה מידה 1:75');
      expect(r.texts).toContain('12.00');
      expect(r.depth()).toBe(0);
    }
    const plain = recorder();
    drawSheet(plain.ctx, b, 0, box, 100, true, 1, { outline: false, furniture: false, measures: false });
    expect(plain.texts).not.toContain('12.00');
  });

  it('every template fits on a page, all floors at the same place', () => {
    for (const t of TEMPLATES) {
      const b = buildTemplate(t.id)!;
      const box = planBox(b);
      if (!box) continue;
      const fits = fittingScales(box);
      expect(fits.length, t.id).toBeGreaterThan(2);
      b.levels.forEach((_, i) => {
        const r = recorder();
        drawSheet(r.ctx, b, i, box, fits[0].scale, fits[0].landscape, 2, { outline: true, furniture: true, measures: true });
        expect(r.depth()).toBe(0);
      });
    }
    expect(planBox(emptyBuilding())).toBeNull();
    expect(fittingScales({ x0: 0, y0: 0, x1: 9000, y1: 5 })).toEqual([]);
  });

  it('says what the scale means', () => {
    expect(scaleWords(100)).toContain('= מטר אחד בבית');
    expect(scaleWords(50)).toContain('חצי מטר');
    expect(scaleWords(200)).toContain('2 מטר');
    expect(scaleWords(75)).toContain('75 ס"מ');
  });

  it('a colouring page has no colours: everything in the catalog becomes white with lines', () => {
    for (const d of FURNITURE) {
      const r = recorder();
      const g = outlined(r.ctx, () => 0.01);
      g.save();
      expect(() => d.draw2d(g, resolveColors(d), d.size), d.id).not.toThrow();
      g.restore();
      for (const f of r.fills) expect(f.color, d.id).toBe('#fff');
    }
  });
});
