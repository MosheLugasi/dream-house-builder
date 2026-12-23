import { describe, expect, it } from 'vitest';
import '../src/catalog';
import { FURNITURE } from '../src/catalog';
import { cleanHouse, GIFT_NAME, HOUSE_FORMAT, packHouse, plainRoomName, readHouse, settle } from '../src/io/houseFile';
import { parseProject } from '../src/io/storage';
import { emptyBuilding, emptyProject } from '../src/model/defaults';
import { frontSide, freePlot, wallBox } from '../src/model/freePlot';
import { getGraph, roomAt } from '../src/model/graph';
import { houseFacts } from '../src/model/home/facts';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { buildTemplate, TEMPLATES } from '../src/model/templates';
import { useProgress } from '../src/game/progress';
import { openFile } from '../src/store/gift';
import { useStore } from '../src/store/store';
import { newId, toSite, type Building, type Project } from '../src/model/types';

const sample = sampleProject();
const open = (b: Building, p: Project = sample) => readHouse(packHouse(b, p));
/** without ids */
const bare = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x: unknown) => (k === 'id' || k === 'wallId' ? undefined : x)));

describe('a house as a file for a friend', () => {
  it('comes out as it went in', () => {
    for (const t of TEMPLATES) {
      const b = buildTemplate(t.id)!;
      if (!b.levels.some((l) => l.walls.length || l.furniture.length)) continue;
      const { building } = open(b, { ...sample, buildings: [b] });
      expect(building.levels.length).toBe(b.levels.length);
      expect(building.name).toBe(t.name);
      expect(building.kind).toBe(b.kind ?? 'house');
      b.levels.forEach((l, i) => {
        const m = building.levels[i];
        expect(m.walls.length).toBe(l.walls.length);
        expect(m.furniture.length).toBe(l.furniture.length);
        expect(m.balconies?.length ?? 0).toBe(l.balconies?.length ?? 0);
        // every door and window is in the same wall
        expect(m.openings.map((o) => bare(m.walls.find((w) => w.id === o.wallId)))).toEqual(bare(l.openings.map((o) => l.walls.find((w) => w.id === o.wallId))));
        // the game's own names for rooms are kept
        expect(m.roomStyles.map((s) => s.name)).toEqual(l.roomStyles.map((s) => s.name));
        expect(getGraph(m.walls).rooms.map((r) => r.area.toFixed(1))).toEqual(getGraph(l.walls).rooms.map((r) => r.area.toFixed(1)));
      });
      // … and once more, exactly
      expect(bare(open(building, { ...sample, buildings: [building] }).building)).toEqual(bare(building));
    }
  });

  it('says nothing about the player', () => {
    const p = structuredClone(sample);
    p.name = 'השכונה של פלונית';
    const b = p.buildings[0];
    b.name = 'הבית של פלונית אלמוני';
    b.family = 'own-secret1';
    b.x = 12.345;
    b.levels[0].name = 'הקומה של פלונית';
    b.levels[0].roomStyles.push({ id: 'rs_plonit', point: { x: 1, y: 1 }, name: 'החדר של פלונית', floor: 'oak-planks' }, { id: newId('rs'), point: { x: 2, y: 2 }, name: 'חדר הילדים של פלונית' }, { id: newId('rs'), point: { x: 3, y: 3 }, name: 'סלון' });
    Object.assign(b, { note: 'פלונית', phone: '050' });
    Object.assign(b.levels[0].furniture[0], { label: 'פלונית' });
    const raw = packHouse(b, p);
    for (const word of ['פלונית', 'אלמוני', 'secret', 'own-', 'plonit', '050', '12.345', 'family', p.id, b.id, b.levels[0].id, b.levels[0].walls[0].id, String(p.createdAt)]) expect(raw, word).not.toContain(word);
    // (ids of the game hold the time they were made)
    expect(raw).not.toMatch(/"(id|wallId)":"[a-z]+_/);
    const names = readHouse(raw).building.levels[0].roomStyles.map((s) => s.name);
    expect(names).toContain('חדר ילדים');
    expect(names).toContain('סלון');
    expect(plainRoomName('חדר השינה של אבא')).toBe('חדר שינה');
    expect(plainRoomName('הפינה של דני')).toBeUndefined();
    expect(plainRoomName({})).toBeUndefined();
  });

  it('a name that says nothing becomes what the furniture says', () => {
    const b = TEMPLATES.map((t) => buildTemplate(t.id)!).find((t) => t.levels[0] && getGraph(t.levels[0].walls).rooms.length > 2)!;
    b.levels.splice(1);
    const l = b.levels[0];
    const rooms = getGraph(l.walls).rooms;
    l.furniture = [];
    l.roomStyles = rooms.map((r, i) => ({ id: `rs${i}`, point: r.labelPoint, name: `הממלכה של פלונית ${i}`, ...(i === 2 ? { floor: 'oak-planks' } : {}) }));
    const put = (i: number, catalogId: string) => l.furniture.push({ id: newId('f'), catalogId, x: rooms[i].labelPoint.x, y: rooms[i].labelPoint.y, rotation: 0, elevation: 0 });
    put(0, 'bunk-bed');
    put(2, 'toilet');
    const raw = packHouse(b, { ...sample, buildings: [b] });
    expect(raw).not.toContain('פלונית');
    const m = readHouse(raw).building.levels[0];
    const nameAt = (i: number) => m.roomStyles.find((s) => roomAt(getGraph(m.walls), s.point) === getGraph(m.walls).rooms[i])?.name;
    expect([0, 1, 2].map(nameAt)).toEqual(['חדר ילדים', undefined, 'אמבטיה']);
    expect(m.roomStyles.find((s) => s.name === 'אמבטיה')?.floor).toBe('oak-planks');
    // a bed and a kitchen in one room: nobody knows
    put(0, FURNITURE.find((d) => /^kset-/.test(d.id))!.id);
    expect(readHouse(packHouse(b, { ...sample, buildings: [b] })).building.levels[0].roomStyles.map((s) => s.name)).toEqual(['אמבטיה']);
  });

  it('takes the garden along, but not the street, the neighbours or the games', () => {
    const b = buildTemplate('house-small')!;
    const other = buildTemplate('house-small')!;
    other.x = 16;
    const p: Project = { ...emptyProject(), buildings: [b, other] };
    const put = (catalogId: string, x: number, y: number, id = newId('p')) => p.site.props.push({ id, catalogId, x, y, rotation: 0.5, elevation: 0 });
    put('tree', 4, 9);
    put('tree', 14, 3);
    put('street-lamp', 4, 9);
    put('car-family', 3, 9);
    put('tree', 5, 9, 'v-soccer-1');
    put('tree', 4, 60);
    expect(open(b, p).garden).toEqual([expect.objectContaining({ catalogId: 'tree', x: 4, y: 9, rotation: 0.5 })]);
    // turned houses too
    b.rotation = Math.PI / 2;
    b.x = -10;
    const q = toSite(b, { x: 4, y: 9 });
    p.site.props = [];
    put('tree', q.x, q.y);
    const [tree] = open(b, p).garden;
    expect(tree.x).toBeCloseTo(4, 3);
    expect(tree.y).toBeCloseTo(9, 3);
    expect(tree.rotation).toBeCloseTo(0.5 - Math.PI / 2, 3);
  });

  it('an empty lot is not given', () => {
    expect(() => packHouse(emptyBuilding(), sample)).toThrow(/[א-ת]/);
  });
});

describe('opening a file from outside', () => {
  const wrap = (building: unknown, garden: unknown = []) => JSON.stringify({ format: HOUSE_FORMAT, version: 1, building, garden });
  const wall = (id: string, x: number) => ({ id, a: { x, y: 0 }, b: { x, y: 5 }, thickness: 0.2 });

  it('refuses what is not a house, in Hebrew', () => {
    for (const raw of ['', 'null', '[]', '{}', '{"format":"dream-house-builder"}', wrap(null), wrap({ levels: {} }), wrap({ levels: [{}] }), JSON.stringify({ format: HOUSE_FORMAT, version: 9 }), 'x'.repeat(4_000_001)])
      expect(() => readHouse(raw), raw.slice(0, 40)).toThrow(/[א-ת]/);
  });

  it('keeps only checked values', () => {
    const raw = `{"format":"${HOUSE_FORMAT}","version":1,"building":{"id":"x","name":"<b>hi</b>","family":"rotem","kind":"bank","x":1e9,"rotation":"1","__proto__":{"polluted":1},"exterior":"javascript:alert(1)","defaultFloor":"paint:red","roof":{"type":"volcano","pitch":1e99,"finish":5},"extra":{"a":1},
      "levels":[{"name":"http://evil","height":-4,"walls":[{"id":"w","a":{"x":0,"y":0},"b":{"x":5,"y":0},"thickness":99},{"id":"w","a":{"x":0,"y":0},"b":{"x":1e7,"y":0}},{"a":{"x":0,"y":0},"b":{"x":0,"y":0}},7],
        "openings":[{"wallId":"w","style":"door-wood","type":"door","offset":2,"width":0.9,"height":2.1,"sill":0},{"wallId":"w","style":"constructor","offset":1,"width":1,"height":1},{"wallId":"nope","style":"door-wood","offset":1,"width":1,"height":1},{"wallId":"w","style":"door-wood","offset":50,"width":1,"height":1}],
        "furniture":[{"catalogId":"tree","x":1,"y":1,"rotation":null,"elevation":1e9,"colors":{"__proto__":"#ffffff","x":"#ffffff"},"size":{"w":1e6,"d":-1,"h":"a"},"mirror":"yes","liftTop":4.5},{"catalogId":"__proto__","x":1,"y":1},{"catalogId":"tree","x":"1","y":1},null],
        "roomStyles":[{"point":{"x":1,"y":1},"name":"call me","floor":"url(x)","wall":"paint:#AABBCC"},{"point":{"x":1,"y":1},"name":"רע מאוד"}],
        "balconies":[{"wallId":"w","style":"toString","offset":1,"width":2,"depth":1},{"wallId":"w","style":"glass","offset":1,"width":2,"depth":1,"railing":"toString","cover":"hasOwnProperty","color":"red","floor":"no","wrap":{"end":"c","length":2}}]}]},
      "garden":[{"catalogId":"car-family","x":1,"y":1},{"catalogId":"tree","x":1,"y":1}]}`;
    const { building: b, garden } = readHouse(raw);
    expect(b).toMatchObject({ name: GIFT_NAME, kind: 'house', x: 0, y: 0, rotation: 0, exterior: 'stucco-white', defaultFloor: 'oak-planks', roof: { type: 'flat', finish: 'roof-gravel' } });
    expect(Object.keys(b).sort()).toEqual(['defaultFloor', 'defaultWall', 'exterior', 'id', 'kind', 'levels', 'name', 'roof', 'rotation', 'x', 'y']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const [l] = b.levels;
    expect(l).toMatchObject({ name: 'קומת קרקע', height: 2.7 });
    expect(l.walls.length).toBe(1);
    expect(l.walls[0].thickness).toBe(0.15);
    expect(l.openings.length).toBe(1);
    expect(l.furniture.length).toBe(1);
    expect(l.furniture[0].elevation).toBe(0);
    expect(l.furniture[0].colors).toBeUndefined();
    expect(l.furniture[0].mirror).toBeUndefined();
    expect(l.furniture[0].size!.w).toBeLessThan(50);
    expect(l.roomStyles).toEqual([{ id: expect.any(String), point: { x: 1, y: 1 }, wall: 'paint:#AABBCC' }]);
    expect(l.balconies).toEqual([{ id: expect.any(String), wallId: l.walls[0].id, style: 'glass', offset: 1, width: 2, depth: 1 }]);
    expect(garden.map((f) => f.catalogId)).toEqual(['tree']);
    expect(JSON.stringify(b)).not.toMatch(/evil|alert|call me|רע/);
  });

  it('huge lists are cut', () => {
    const many = { levels: Array.from({ length: 500 }, () => ({ walls: Array.from({ length: 20 }, (_, i) => wall(`w${i}`, i / 10)) })) };
    const { building } = readHouse(wrap(many));
    expect(building.levels.length).toBe(12);
    const flood = readHouse(wrap({ levels: [{ walls: [wall('a', 1)], furniture: Array.from({ length: 9000 }, () => ({ catalogId: 'tree', x: 1, y: 1 })) }] }, Array.from({ length: 9000 }, () => ({ catalogId: 'tree', x: 1, y: 1 }))));
    expect(flood.building.levels[0].furniture.length).toBe(1200);
    expect(flood.garden.length).toBe(150);
    // walls that cross each other ten thousand times
    const mesh = Array.from({ length: 300 }, (_, i) => (i % 2 ? { a: { x: i / 5, y: -1 }, b: { x: i / 5, y: 70 } } : { a: { x: -1, y: i / 5 }, b: { x: 70, y: i / 5 } }));
    expect(() => readHouse(wrap({ levels: [{ walls: mesh }] }))).toThrow(/גדול/);
    const b = buildTemplate('house-small')!;
    b.levels[0].furniture = Array.from({ length: 1300 }, (_, i) => ({ id: `f${i}`, catalogId: 'tree', x: 1, y: 1, rotation: 0, elevation: 0 }));
    expect(() => packHouse(b, sample)).toThrow(/גדול/);
  });

  it('a file spoiled anywhere either opens as a sound house or is refused', () => {
    const good = JSON.parse(packHouse(sample.buildings[0], sample)) as Record<string, unknown>;
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const junk = [null, -1, 1e308, 'x', {}, [], true, { x: 1 }, '__proto__', [[[]]], 'constructor'];
    let opened = 0;
    for (let n = 0; n < 250; n++) {
      const data = structuredClone(good);
      for (let k = 0; k < 6; k++) {
        let o: Record<string, unknown> = data;
        for (let depth = 0; depth < 12; depth++) {
          const keys = Object.keys(o);
          if (!keys.length) break;
          const key = keys[Math.floor(rnd() * keys.length)];
          const v = o[key];
          if (v && typeof v === 'object' && rnd() < 0.85) o = v as Record<string, unknown>;
          else {
            if (key !== 'format' && key !== 'version') o[key] = structuredClone(junk[Math.floor(rnd() * junk.length)]);
            break;
          }
        }
      }
      let house;
      try {
        house = readHouse(JSON.stringify(data));
      } catch (e) {
        expect((e as Error).message).toMatch(/[א-ת]/);
        continue;
      }
      opened++;
      // the project's own check finds nothing to mend
      const b = house.building;
      const p = { ...emptyProject(), buildings: [b] };
      expect(bare(parseProject(JSON.stringify(p)).buildings[0])).toEqual(bare(b));
      for (const l of b.levels) getGraph(l.walls);
      houseFacts(b, p.site);
    }
    expect(opened).toBeGreaterThan(150);
  });

  it('every item of the catalog survives the trip', () => {
    const b = buildTemplate('house-small')!;
    b.levels[0].furniture = FURNITURE.map((d, i) => ({ id: `f${i}`, catalogId: d.id, x: 1, y: 1, rotation: 1, elevation: d.elevation ?? 0, colors: Object.fromEntries((d.colors ?? []).map((s) => [s.key, s.default])) }));
    const back = open(b, { ...sample, buildings: [b] }).building.levels[0].furniture;
    expect(back.length).toBe(FURNITURE.length);
    back.forEach((f, i) => {
      const colors = b.levels[0].furniture[i].colors!;
      expect(f.colors ?? {}, f.catalogId).toEqual(colors);
      expect(f.elevation).toBeCloseTo(b.levels[0].furniture[i].elevation, 3);
    });
  });
});

describe('free ground', () => {
  it('the front door is found', () => {
    for (const t of TEMPLATES) {
      const b = buildTemplate(t.id)!;
      const side = frontSide(b);
      if (!b.levels[0].openings.length) continue;
      expect(side, t.id).toBeTruthy();
      // a step out of that door is outdoors
      const g = getGraph(b.levels[0].walls);
      const out = b.levels[0].openings.some((o) => {
        const w = b.levels[0].walls.find((x) => x.id === o.wallId)!;
        const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        const m = { x: w.a.x + ((w.b.x - w.a.x) * o.offset) / len, y: w.a.y + ((w.b.y - w.a.y) * o.offset) / len };
        return o.type === 'door' && !roomAt(g, { x: m.x + side!.x * 0.6, y: m.y + side!.y * 0.6 }) && !!roomAt(g, { x: m.x - side!.x * 0.6, y: m.y - side!.y * 0.6 });
      });
      expect(out, t.id).toBe(true);
    }
  });

  it('five houses in a row find room in the sample neighbourhood, touching nothing, facing the street', () => {
    const p = structuredClone(sample);
    const roads = roadQuery(p.site);
    const props = p.site.props.length;
    for (const id of ['house-family', 'house-two-storey', 'house-balconies', 'school', 'house-small']) {
      const house = open(buildTemplate(id)!, { ...sample, buildings: [buildTemplate(id)!] });
      const t0 = performance.now();
      const placed = settle(p, house, p.buildings[0])!;
      const ms = performance.now() - t0;
      expect(placed, id).toBeTruthy();
      expect(ms).toBeLessThan(1500);
      const { building: b } = placed;
      const box = wallBox(b)!;
      const wrong = new Set<string>();
      for (const f of b.levels[0].furniture) if (roads.kindAt(toSite(b, f).x, toSite(b, f).y)) wrong.add(`${f.catalogId} on a road`);
      for (let x = box.x0; x <= box.x1; x += 0.5) {
        for (let y = box.y0; y <= box.y1; y += 0.5) {
          const q = toSite(b, { x, y });
          if (roads.kindAt(q.x, q.y)) wrong.add('road');
          if (roads.terrain?.wildness(q.x, q.y)) wrong.add('wild');
          for (const f of p.site.props) if (Math.hypot(f.x - q.x, f.y - q.y) < 0.6) wrong.add(f.catalogId);
          for (const o of p.buildings) {
            const ob = wallBox(o)!;
            const c = Math.cos(o.rotation);
            const s = Math.sin(o.rotation);
            const lx = (q.x - o.x) * c + (q.y - o.y) * s;
            const ly = -(q.x - o.x) * s + (q.y - o.y) * c;
            if (lx > ob.x0 - 1 && lx < ob.x1 + 1 && ly > ob.y0 - 1 && ly < ob.y1 + 1) wrong.add(o.name);
          }
        }
      }
      expect([...wrong], id).toEqual([]);
      p.buildings.push(b);
    }
    expect(p.site.props.length).toBe(props);
    expect(new Set(p.buildings.map((b) => b.id)).size).toBe(p.buildings.length);
  });

  it('turns the door to a street beside it', () => {
    const p = emptyProject();
    p.buildings = [];
    // a street running along x at y 40…50
    for (let i = -8; i < 8; i++) p.site.roads.push([i, 4]);
    const b = buildTemplate('house-family')!;
    const front = frontSide(b)!;
    const at = freePlot(p.site, [], 12, 9, { x: 0, y: 30 }, front)!;
    const c = Math.cos(at.rotation);
    const s = Math.sin(at.rotation);
    expect(at.y).toBeGreaterThan(20);
    expect(front.x * s + front.y * c).toBeCloseTo(at.y < 45 ? 1 : -1, 5);
  });

  it('says so when there is none', () => {
    const p = emptyProject();
    p.site.size = 150;
    p.site.areas = [{ id: 'a', x0: -400, y0: -400, x1: 400, y1: 400, finish: 'pavers' }];
    expect(freePlot(p.site, [], 10, 8, { x: 0, y: 0 })).toBeNull();
    const house = cleanHouse({ building: buildTemplate('house-small') }, newId)!;
    expect(settle(p, house, { x: 0, y: 0 })).toBeNull();
  });
});

describe('in the game', () => {
  it('a file becomes a house on the map, in one undo step', async () => {
    const st = useStore.getState();
    st.loadProject(structuredClone(sample));
    const { project } = useStore.getState();
    const raw = packHouse(project.buildings[0], project);
    const { garden } = readHouse(raw);
    expect(garden.length).toBeGreaterThan(1);
    await openFile(new File([raw], 'x.json'));
    let s = useStore.getState();
    expect(useProgress.getState().flash).toContain('🎁');
    expect(s.project.buildings.length).toBe(project.buildings.length + 1);
    expect(s.project.site.props.length).toBe(project.site.props.length + garden.length);
    const b = s.project.buildings[s.project.buildings.length - 1];
    expect(s.selection).toEqual({ kind: 'building', id: b.id });
    expect(s.mode).toBe('site');
    // saved and opened again as it is
    expect(parseProject(JSON.stringify(s.project)).buildings.at(-1)).toEqual(b);
    s.undo();
    s = useStore.getState();
    expect(s.project).toBe(project);
    // a whole project still opens as one
    await openFile(new File([JSON.stringify({ ...emptyProject(), id: 'prj_other', name: 'שלום' })], 'y.json'));
    expect(useStore.getState().project.name).toBe('שלום');
    await openFile(new File(['<html>'], 'z.json'));
    expect(useProgress.getState().flash).toMatch(/[א-ת]/);
    expect(useStore.getState().project.name).toBe('שלום');
  });
});
