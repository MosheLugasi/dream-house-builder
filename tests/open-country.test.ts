import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { TERRAIN_CHUNK } from '../src/model/terrain/field';
import { skyClock } from '../src/render3d/Atmosphere';
import { rippleData, waterMaterial, waveSpeed, WAVES } from '../src/render3d/render/Water';
import { cellHash, tuftAt } from '../src/render3d/terrain/Meadow';
import { lakeSurface, plainLake, streamSurface } from '../src/render3d/terrain/waterGeometry';
import { costOf } from './helpers/cost';

const project = sampleProject();
const tf = roadQuery(project.site).terrain!;

/** run a budgeted generator to its end */
function finish<T>(g: Generator<undefined, T, undefined>): { value: T; steps: number } {
  for (let steps = 0; ; steps++) {
    const r = g.next();
    if (r.done) return { value: r.value, steps };
  }
}

describe('water', () => {
  it('waves travel at the speed of real deep-water waves: longer ones faster', () => {
    expect(waveSpeed(1.56)).toBeCloseTo(1.56, 1);
    for (let i = 1; i < WAVES.length; i++) expect(waveSpeed(4 * i)).toBeLessThan(waveSpeed(4 * (i + 1)));
  });

  it('the ripple picture tiles and is level on average', () => {
    const n = 32;
    const d = rippleData(n);
    const comps = d.length / (n * n);
    let sx = 0;
    let sy = 0;
    let seam = 0;
    let inner = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const at = (y * n + x) * comps;
        sx += d[at] - 127.5;
        sy += d[at + 1] - 127.5;
        const next = (y * n + ((x + 1) % n)) * comps;
        const step = Math.abs(d[at + 2] - d[next + 2]);
        if (x === n - 1) seam = Math.max(seam, step);
        else inner = Math.max(inner, step);
      }
    }
    expect(Math.abs(sx / (n * n))).toBeLessThan(3);
    expect(Math.abs(sy / (n * n))).toBeLessThan(3);
    expect(seam).toBeLessThanOrEqual(inner + 2);
  });

  it('is one material for every lake, stream and pool', () => {
    expect(waterMaterial()).toBe(waterMaterial());
  });

  it("a lake's surface knows its depth, lies level and reaches every shore", () => {
    const l = tf.lakes[0];
    const { value: g, steps } = finish(lakeSurface(tf, l));
    // (built in many small steps, so that no frame waits for it)
    expect(steps).toBeGreaterThan(3);
    const p = g.getAttribute('position');
    const w = g.getAttribute('waterInfo');
    let deepest = 0;
    let dry = 0;
    for (let i = 0; i < p.count; i++) {
      expect(p.getY(i)).toBe(p.getY(0));
      deepest = Math.max(deepest, w.getX(i));
      if (w.getX(i) <= 0) dry++;
      if (i % 97 === 0) expect(w.getX(i)).toBeCloseTo(l.level - tf.heightAt(p.getX(i), p.getZ(i)), 2);
    }
    expect(deepest).toBeGreaterThan(1);
    // it goes on under the banks: no gap between water and land
    expect(dry).toBeGreaterThan(20);
    // front faces look up
    const n = g.getAttribute('normal');
    if (n) expect(n.getY(0)).toBe(1);
    const ix = g.index!;
    const [a, b, c] = [ix.getX(0), ix.getX(1), ix.getX(2)];
    const cross = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
    expect(cross).toBeGreaterThan(0);
    expect(plainLake(l).getAttribute('position').count).toBeGreaterThan(2);
  });

  it('a stream flows, along its bed', () => {
    const g = streamSurface(tf, tf.streams[0])!;
    const flow = g.getAttribute('waterFlow');
    let max = 0;
    for (let i = 0; i < flow.count; i++) max = Math.max(max, flow.getZ(i));
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(4);
  });
});

describe('the wild meadow', () => {
  const grown = (x0: number, y0: number, n = 40) => {
    const list = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const x = x0 + i * 0.8;
        const y = y0 + j * 0.8;
        const t = tuftAt(tf, x, y, cellHash(i, j, 3), cellHash(i, j, 4), cellHash(i, j, 6));
        if (t.size) list.push({ ...t, x, z: y });
      }
    return list;
  };

  it('grows in the open country, on the ground', () => {
    const list = grown(-600, -620);
    expect(list.length).toBeGreaterThan(80);
    for (const t of list) {
      expect(t.y).toBeCloseTo(tf.heightAt(t.x, t.z), 3);
      expect(t.size).toBeLessThan(0.7);
    }
    expect(new Set(list.map((t) => t.kind)).size).toBeGreaterThan(1);
  });

  it('leaves the town and the water alone', () => {
    expect(grown(-40, -20)).toHaveLength(0);
    const l = tf.lakes[0];
    const mid = l.poly.reduce((s, p) => ({ x: s.x + p.x / l.poly.length, y: s.y + p.y / l.poly.length }), { x: 0, y: 0 });
    expect(grown(mid.x - 10, mid.y - 10, 24)).toHaveLength(0);
  });

  it('is cheap to look up while driving', () => {
    grown(-600, -620);
    // a car at 100 km/h brings ~45 rows of 92 cells a second into range
    expect(costOf(() => void grown(-600, -620, 64))).toBeLessThan(12);
  });

  it('the ground knows where it is wild and where it is wet', () => {
    const town = tf.chunk(0, 0);
    expect(Math.max(...town.lie)).toBe(0);
    const open = tf.chunk(Math.floor(-600 / TERRAIN_CHUNK), Math.floor(-620 / TERRAIN_CHUNK));
    expect(open.lie[0]).toBeGreaterThan(150);
    // by the stream of the sample
    const by = tf.chunk(Math.floor(-497 / TERRAIN_CHUNK), Math.floor(-707 / TERRAIN_CHUNK));
    let wet = 0;
    for (let k = 1; k < by.lie.length; k += 2) wet = Math.max(wet, by.lie[k]);
    expect(wet).toBeGreaterThan(100);
  });
});

describe('twilight', () => {
  it('lamps go on while the sky still has light, stars come later', () => {
    const noon = skyClock(12);
    expect([noon.day, noon.dusk, noon.night, noon.lamps]).toEqual([1, 0, 0, 0]);
    const soon = skyClock(18.25);
    expect(soon.lamps).toBeGreaterThan(0.45);
    expect(soon.night).toBeLessThan(0.35);
    expect(soon.blue).toBeGreaterThan(0.4);
    const late = skyClock(21);
    expect([late.day, late.night, late.lamps]).toEqual([0, 1, 1]);
    // the three weights always add up
    for (let h = 0; h < 24; h += 0.25) {
      const c = skyClock(h);
      expect(c.day + c.dusk + c.night).toBeCloseTo(1, 6);
    }
  });
});
