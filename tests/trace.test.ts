import { describe, expect, it } from 'vitest';
import { detectWalls, skewOf, WORK, type GrayImage } from '../src/model/trace/detect';
import { pictureToPlan, planToPicture, wallsToLevel, type PicturePlace } from '../src/model/trace/toLevel';
import { getGraph } from '../src/model/graph';
import { buildTemplate } from '../src/model/templates';
import type { Level } from '../src/model/types';

/** Draw a level the way a printed plan looks: filled walls, thin windows, door arcs, furniture outlines, dimensions. */
function draw(l: Level, scale = WORK, noise = 0): { img: GrayImage; ox: number; oy: number } {
  const xs = l.walls.flatMap((w) => [w.a.x, w.b.x]);
  const ys = l.walls.flatMap((w) => [w.a.y, w.b.y]);
  const m = 1.4;
  const ox = Math.min(...xs) - m;
  const oy = Math.min(...ys) - m;
  const w = Math.ceil((Math.max(...xs) + m - ox) / scale);
  const h = Math.ceil((Math.max(...ys) + m - oy) / scale);
  const data = new Uint8Array(w * h).fill(248);
  const rect = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let j = Math.max(0, Math.round((y0 - oy) / scale)); j < Math.min(h, Math.round((y1 - oy) / scale)); j++) for (let i = Math.max(0, Math.round((x0 - ox) / scale)); i < Math.min(w, Math.round((x1 - ox) / scale)); i++) data[j * w + i] = v;
  };
  const dot = (x: number, y: number, v = 60) => {
    const i = Math.round((x - ox) / scale);
    const j = Math.round((y - oy) / scale);
    if (i >= 0 && j >= 0 && i < w && j < h) data[j * w + i] = v;
  };
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / scale) * 2;
    for (let k = 0; k <= n; k++) dot(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
  };
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }, half: number, v: number) => rect(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half, v);
  for (const wl of l.walls) seg(wl.a, wl.b, wl.thickness / 2, 25);
  for (const o of l.openings) {
    const wl = l.walls.find((q) => q.id === o.wallId)!;
    const len = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y);
    const u = { x: (wl.b.x - wl.a.x) / len, y: (wl.b.y - wl.a.y) / len };
    const n = { x: -u.y, y: u.x };
    const at = (s: number, t: number) => ({ x: wl.a.x + u.x * s + n.x * t, y: wl.a.y + u.y * s + n.y * t });
    const p = at(o.offset - o.width / 2, -wl.thickness / 2 - 0.01);
    const q = at(o.offset + o.width / 2, wl.thickness / 2 + 0.01);
    rect(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y), 248);
    if (o.type === 'window') {
      for (const t of [-wl.thickness / 2, 0, wl.thickness / 2 - 0.02]) {
        const a = at(o.offset - o.width / 2, t);
        const b = at(o.offset + o.width / 2, t);
        line(a.x, a.y, b.x, b.y);
      }
    } else {
      // the leaf and its arc
      const hinge = at(o.offset - o.width / 2, 0);
      for (let k = 0; k <= 60; k++) {
        const c = Math.cos((k / 60) * (Math.PI / 2)) * o.width;
        const s = Math.sin((k / 60) * (Math.PI / 2)) * o.width;
        dot(hinge.x + u.x * c + n.x * s, hinge.y + u.y * c + n.y * s);
      }
      const e = at(o.offset - o.width / 2, o.width);
      line(hinge.x, hinge.y, e.x, e.y);
    }
  }
  // furniture outlines and dimension lines
  for (const f of l.furniture) {
    line(f.x - 0.5, f.y - 0.4, f.x + 0.5, f.y - 0.4);
    line(f.x - 0.5, f.y + 0.4, f.x + 0.5, f.y + 0.4);
    line(f.x - 0.5, f.y - 0.4, f.x - 0.5, f.y + 0.4);
    line(f.x + 0.5, f.y - 0.4, f.x + 0.5, f.y + 0.4);
  }
  line(ox + 0.4, oy + 0.5, ox + w * scale - 0.4, oy + 0.5);
  if (noise) {
    let r = 7;
    for (let i = 0; i < data.length; i++) {
      r = (r * 16807) % 2147483647;
      data[i] = Math.max(0, Math.min(255, data[i] + ((r / 2147483647) * 2 - 1) * noise));
    }
  }
  return { img: { w, h, data }, ox, oy };
}

function read(l: Level, noise = 0) {
  const { img, ox, oy } = draw(l, WORK, noise);
  const found = detectWalls(img, WORK);
  const place: PicturePlace = { x: ox + (img.w * WORK) / 2, y: oy + (img.h * WORK) / 2, rotation: 0, scale: WORK, w: img.w, h: img.h };
  const got = wallsToLevel(found, place);
  return { found, got, graph: getGraph(got.walls), want: getGraph(l.walls) };
}

describe('reading a floor plan from a picture', () => {
  it.each(['house-small', 'house-family', 'house-two-storey'])('%s: finds the same rooms', (id) => {
    const l = buildTemplate(id)!.levels[0];
    const { got, graph, want } = read(l);
    expect(graph.rooms.length).toBe(want.rooms.length);
    const areas = (g: typeof graph) => g.rooms.map((r) => r.area).sort((a, b) => a - b);
    areas(graph).forEach((a, i) => expect(Math.abs(a - areas(want)[i])).toBeLessThan(0.6 + a * 0.03));
    // most of its doors and windows, on both kinds
    const count = (o: Level['openings'], t: string) => o.filter((x) => x.type === t).length;
    expect(count(got.openings, 'window')).toBeGreaterThanOrEqual(count(l.openings, 'window') * 0.7);
    expect(count(got.openings, 'door')).toBeGreaterThanOrEqual(count(l.openings, 'door') * 0.6);
    for (const o of got.openings) {
      const w = got.walls.find((q) => q.id === o.wallId)!;
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      expect(o.offset - o.width / 2).toBeGreaterThan(-0.01);
      expect(o.offset + o.width / 2).toBeLessThan(len + 0.01);
    }
  });

  it('copes with a noisy scan', () => {
    const l = buildTemplate('house-family')!.levels[0];
    const { graph, want } = read(l, 45);
    expect(graph.rooms.length).toBe(want.rooms.length);
  });

  it('sees how far a scan is turned', () => {
    const { img } = draw(buildTemplate('house-family')!.levels[0]);
    const turned = (a: number): GrayImage => {
      const data = new Uint8Array(img.data.length).fill(248);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
        const [u, v] = [x - img.w / 2, y - img.h / 2];
        const i = Math.round(u * c + v * s + img.w / 2);
        const j = Math.round(-u * s + v * c + img.h / 2);
        if (i >= 0 && j >= 0 && i < img.w && j < img.h) data[y * img.w + x] = img.data[j * img.w + i];
      }
      return { w: img.w, h: img.h, data };
    };
    expect(skewOf(img)).toBe(0);
    for (const a of [-0.06, -0.02, 0.012, 0.045]) expect(Math.abs(skewOf(turned(a)) - a)).toBeLessThan(0.004);
    expect(skewOf({ w: 50, h: 50, data: new Uint8Array(2500).fill(255) })).toBe(0);
  });

  it('finds nothing on a blank page, in text or in thin lines', () => {
    const w = 400;
    const h = 300;
    const blank = new Uint8Array(w * h).fill(250);
    expect(detectWalls({ w, h, data: blank }, WORK)).toEqual([]);
    const thin = blank.slice();
    for (let i = 20; i < 380; i++) for (const y of [40, 41, 200]) thin[y * w + i] = 10;
    for (let k = 0; k < 40; k++) for (let j = 0; j < 9; j++) for (let i = 0; i < 6; i++) thin[(100 + j) * w + 30 + k * 8 + i] = 10;
    expect(detectWalls({ w, h, data: thin }, WORK)).toEqual([]);
  });

  it('is fast enough for a big plan', () => {
    const { img } = draw(buildTemplate('school')!.levels[0]);
    const t = performance.now();
    detectWalls(img, WORK);
    expect(performance.now() - t).toBeLessThan(900);
  });

  it('places a picture and finds its points again', () => {
    const p: PicturePlace = { x: 3, y: -2, rotation: 0.3, scale: 0.02, w: 800, h: 600 };
    const at = pictureToPlan(p, 120, 450);
    const back = planToPicture(p, at);
    expect(back.x).toBeCloseTo(120, 6);
    expect(back.y).toBeCloseTo(450, 6);
  });
});
