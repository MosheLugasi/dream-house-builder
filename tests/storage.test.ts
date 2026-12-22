import { describe, expect, it, vi } from 'vitest';
import { parseProject } from '../src/io/storage';
import { emptyProject } from '../src/model/defaults';
import { sampleProject } from '../src/model/neighborhood';
import { sampleHouse } from '../src/model/sample';
import { buildGraph, getGraph, roomAt, styleOfRoom } from '../src/model/graph';
import { roadQuery } from '../src/model/roads/query';
import { firstBad, seeded } from './helpers/editorFuzz';

describe('project files', () => {
  it('round-trips a project through JSON', () => {
    const p = sampleProject();
    const back = parseProject(JSON.stringify(p));
    expect(back).toEqual(p);
  });

  it('rejects foreign or broken files', () => {
    expect(() => parseProject('{"hello":1}')).toThrow();
    expect(() => parseProject('not json')).toThrow();
    const p = emptyProject();
    expect(() => parseProject(JSON.stringify({ ...p, version: 99 }))).toThrow();
    expect(() => parseProject(JSON.stringify({ ...p, buildings: [] }))).toThrow();
  });

  it('explains a file that is not JSON at all in Hebrew (the message is shown to the player)', () => {
    expect(() => parseProject('not json')).toThrow('זה לא קובץ של "בונים חלום"');
    expect(() => parseProject('')).toThrow('זה לא קובץ של "בונים חלום"');
  });

  it('fills in missing arrays of older/partial files', () => {
    const p = emptyProject() as unknown as { buildings: { levels: Record<string, unknown>[] }[] };
    delete p.buildings[0].levels[0].furniture;
    const back = parseProject(JSON.stringify(p));
    expect(back.buildings[0].levels[0].furniture).toEqual([]);
  });
});

describe('sample house', () => {
  const lvl = sampleHouse().levels[0];
  const graph = buildGraph(lvl.walls);

  it('only uses catalog items that exist', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const count = sampleHouse().levels[0].furniture.length;
    expect(warn).not.toHaveBeenCalled();
    expect(count).toBeGreaterThan(60);
    warn.mockRestore();
  });

  it('has five rooms, each with a named style', () => {
    expect(graph.rooms).toHaveLength(5);
    for (const room of graph.rooms) expect(styleOfRoom(graph, room, lvl.roomStyles)?.name).toBeTruthy();
  });

  it('keeps every opening inside its wall', () => {
    for (const o of lvl.openings) {
      const w = lvl.walls.find((x) => x.id === o.wallId)!;
      const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      expect(o.offset - o.width / 2).toBeGreaterThan(0);
      expect(o.offset + o.width / 2).toBeLessThan(L);
    }
  });

  it('places all furniture inside a room or outdoors, never inside a wall', () => {
    for (const f of lvl.furniture) {
      for (const w of lvl.walls) {
        const dx = w.b.x - w.a.x;
        const dy = w.b.y - w.a.y;
        const t = Math.max(0, Math.min(1, ((f.x - w.a.x) * dx + (f.y - w.a.y) * dy) / (dx * dx + dy * dy)));
        const d = Math.hypot(f.x - (w.a.x + dx * t), f.y - (w.a.y + dy * t));
        expect(d, `${f.catalogId} at ${f.x},${f.y}`).toBeGreaterThan(w.thickness / 2 - 0.001);
      }
      void roomAt(graph, { x: f.x, y: f.y });
    }
  });
});

describe('a damaged file', () => {
  it('a sound project passes through as it is', () => {
    const p = sampleProject();
    const raw = JSON.stringify(p);
    expect(JSON.stringify(parseProject(raw))).toBe(raw);
  });

  it('loses the damaged parts only, and never brings anything broken into the game', { timeout: 60000 }, () => {
    const base = sampleProject();
    base.site.props = base.site.props.filter((_, i) => i % 60 === 0);
    base.site.streets!.edges = base.site.streets!.edges.slice(0, 12);
    base.buildings = base.buildings.slice(0, 2);
    const raw = JSON.stringify(base);
    const r = seeded(7);
    for (let i = 0; i < 400; i++) {
      const data = JSON.parse(raw);
      // one random value of the file is gone or something else
      let at: Record<string, unknown> = data;
      let path = '';
      let key: string;
      for (;;) {
        const keys = Object.keys(at);
        key = keys[Math.floor(r() * keys.length)];
        path += `.${key}`;
        const v = at[key];
        if (!v || typeof v !== 'object' || !Object.keys(v).length || r() < 0.1) break;
        at = v as Record<string, unknown>;
      }
      const how = Math.floor(r() * 5);
      if (how === 0) delete at[key];
      else at[key] = [null, null, 'x', -1e9, {}][how];
      const what = `${path} → ${how}`;
      let p;
      try {
        p = parseProject(JSON.stringify(data));
      } catch (e) {
        // (said in Hebrew: it is shown to the player)
        expect([what, (e as Error).message]).toEqual([what, expect.stringMatching(/[א-ת]/)]);
        continue;
      }
      expect([what, firstBad(p)]).toEqual([what, null]);
      expect([what, p.name.length > 0, typeof p.id, p.buildings.every((b) => b.levels.length > 0)]).toEqual([what, true, 'string', true]);
      for (const b of p.buildings) for (const l of b.levels) getGraph(l.walls);
      roadQuery(p.site).geom.lanes.forEach((l) => expect(l.pts.every(Number.isFinite)).toBe(true));
    }
  });
});
