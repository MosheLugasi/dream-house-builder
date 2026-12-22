import { describe, expect, it } from 'vitest';
import { getFurniture, itemSize } from '../src/catalog';
import { finishes } from '../src/materials/finishes';
import { pointInPolygon } from '../src/model/geom';
import { getGraph } from '../src/model/graph';
import { emptyBuilding } from '../src/model/defaults';
import { LevelBuilder, TEMPLATES } from '../src/model/templates';
import { furnishRoom, guessKinds, itemsInRoom, nameFor, roomDoors, STYLES } from '../src/model/furnish';
import { insideRoom, isFixture, overlap, rect, roomSpace, solidRect, WalkGrid } from '../src/model/furnish/space';
import { BASE, finishesFor } from '../src/model/furnish/styles';
import { kindsFromItems, kindsFromName, ROOM_KINDS, usesOf } from '../src/model/home/roomKind';
import type { Building, FurnitureItem } from '../src/model/types';

type Win = [wall: number, style: string, offset: number];
function boxRoom(w: number, h: number, name: string, door: [number, number], wins: Win[] = []): Building {
  const b = emptyBuilding();
  const L = new LevelBuilder(b.levels[0]);
  const walls = L.shell(0, 0, w, h);
  L.open(walls[door[0]], 'door-interior', door[1]);
  for (const [i, s, o] of wins) L.open(walls[i], s, o);
  if (name) L.room(w / 2, h / 2, name);
  return b;
}
const uses = (items: FurnitureItem[]) => new Set(items.flatMap((f) => [...usesOf(getFurniture(f.catalogId)!)]));

/** Every room of a building furnished: nothing may collide, block a door or leave the room. */
function check(b: Building, style: string, seed: number, keep = false) {
  b.levels.forEach((lvl, li) => {
    for (const room of getGraph(lvl.walls).rooms) {
      if (room.area < 2.5) continue;
      const kinds = guessKinds(lvl, room);
      const res = furnishRoom(b.levels, li, room, { kinds, style, seed, keep })!;
      const label = `${b.name} ${li} ${kinds.join('+')} ${style} #${seed}`;
      const kept = itemsInRoom(lvl, room).filter((f) => !res.removed.includes(f.id));
      const sp = roomSpace(b.levels, li, room, kept);
      const solids = [...sp.solids];
      for (const f of res.items) {
        const def = getFurniture(f.catalogId)!;
        const s = itemSize(def, f);
        expect(insideRoom(sp, rect(f.x, f.y, s.w, s.d, f.rotation), 0.02), `${label}: ${def.id} leaves the room`).toBe(true);
        const r = f.elevation < 0.05 || def.mount === 'wall' ? solidRect(f) : null;
        if (!r) continue;
        for (const k of sp.keep) expect(overlap(r, k, 0.03), `${label}: ${def.id} blocks a door`).toBe(false);
        // (chairs tuck under tables, a coffee table stands in the corner of an L sofa)
        const soft = /chair|stool|coffee|armchair|lounge|office/.test(def.id) || /sofa/.test(def.id);
        if (!soft) for (const o of solids) expect(overlap(r, o, 0.12), `${label}: ${def.id} stands in something`).toBe(false);
        solids.push(r);
      }
      expect(new WalkGrid(sp).connected(solids), `${label}: a door cannot be reached`).toBe(true);
    }
  });
}

describe('room kinds', () => {
  it('reads names, combined names and the more specific word', () => {
    expect(kindsFromName('סלון ומטבח').sort()).toEqual(['kitchen', 'living']);
    expect(kindsFromName('חדר שינה ילדים')).toEqual(['kids']);
    expect(kindsFromName('אמבטיית ילדים')).toEqual(['bathroom']);
    expect(kindsFromName('חדר שינה הורים')).toEqual(['bedroom']);
    expect(kindsFromName('החדר הסודי')).toEqual([]);
  });
  it('reads the furniture when there is no name', () => {
    expect(kindsFromItems([{ catalogId: 'bed-double' }, { catalogId: 'wardrobe' }])).toEqual(['bedroom']);
    expect(kindsFromItems([{ catalogId: 'bunk-bed' }])).toEqual(['kids']);
    expect(kindsFromItems([{ catalogId: 'sofa-3' }, { catalogId: 'kset-line-japandi' }]).sort()).toEqual(['kitchen', 'living']);
  });
  it('knows what the main items are for', () => {
    for (const [id, use] of [
      ['bed-double', 'double-bed'],
      ['bed2-crib', 'kids-bed'],
      ['kitchen-stove', 'stove'],
      ['kitchen-sink', 'sink'],
      ['fridge', 'fridge'],
      ['bath-walkin-shower', 'wash'],
      ['piano-upright', 'piano'],
      ['tree-fruit', 'tree'],
      ['swing-set', 'swing'],
      ['pet-cat', 'pet'],
      ['lift-home', 'lift'],
      ['tv-console', 'tv'],
    ] as const)
      expect([...usesOf(getFurniture(id)!)], id).toContain(use);
    expect(usesOf(getFurniture('bed-single')!).has('double-bed')).toBe(false);
  });
});

describe('furnishing styles', () => {
  it('only name items, colour slots and finishes that exist', () => {
    const lists = [...Object.values(BASE), ...STYLES.flatMap((s) => Object.values(s.items))];
    for (const p of lists.flat()) {
      const [id, colors] = typeof p === 'string' ? [p, {}] : p!;
      const def = getFurniture(id);
      expect(def, id).toBeTruthy();
      for (const k of Object.keys(colors)) expect(def!.colors?.some((c) => c.key === k), `${id}.${k}`).toBe(true);
    }
    const known = new Set(finishes.list.map((f) => f.id));
    for (const s of STYLES)
      for (const k of ROOM_KINDS) {
        const f = finishesFor(s, k.id);
        for (const id of [f.floor, f.wall]) expect(id.startsWith('paint:') || known.has(id), `${s.id} ${id}`).toBe(true);
      }
  });
});

describe('furnishing a room', () => {
  it('fills every room of the ready-made houses without collisions, in every style', () => {
    const houses = TEMPLATES.filter((t) => ['house-family', 'house-small', 'house-two-storey', 'house-balconies'].includes(t.id));
    houses.forEach((t, i) => STYLES.forEach((s, j) => check(t.build(), s.id, i * 7 + j)));
  }, 60_000);

  it('gives each kind of room what it is for', () => {
    const cases: Array<[string, number, number, string[]]> = [
      ['סלון', 5, 4, ['sofa', 'tv']],
      ['חדר שינה', 4, 3.6, ['bed', 'wardrobe']],
      ['חדר ילדים', 3.4, 3.4, ['bed', 'desk']],
      ['מטבח', 4, 3, ['stove', 'sink', 'fridge']],
      ['פינת אוכל', 4, 3.6, ['dining-table', 'dining-chair']],
      ['אמבטיה', 2.4, 2.4, ['toilet', 'wash', 'basin']],
      ['חדר עבודה', 3.6, 3.2, ['desk', 'books']],
      ['חדר כושר', 4, 3.6, ['workout']],
      ['חדר כביסה', 2.4, 2.2, ['washing-machine']],
    ];
    for (const [name, w, h, want] of cases) {
      for (const style of STYLES) {
        const b = boxRoom(w, h, name, [2, 0.8], [[0, 'window-standard', w / 2]]);
        const room = getGraph(b.levels[0].walls).rooms[0];
        const r = furnishRoom(b.levels, 0, room, { kinds: guessKinds(b.levels[0], room), style: style.id, seed: 3, keep: false })!;
        expect(r.missing, `${name} ${style.id}`).toEqual([]);
        const u = uses(r.items);
        for (const x of want) expect(u.has(x as never), `${name} ${style.id}: ${x}`).toBe(true);
        expect(u.has('ceiling-lamp'), `${name} ${style.id}: light`).toBe(true);
      }
    }
  });

  it('builds the kitchen cabinet by cabinet, the sink at the window, when every wall has one', () => {
    const b = boxRoom(3.4, 3.4, 'מטבח', [2, 0.7], [[0, 'window-standard', 1.7], [1, 'window-standard', 1.7], [3, 'window-standard', 1.7], [2, 'window-small', 2.4]]);
    const room = getGraph(b.levels[0].walls).rooms[0];
    const r = furnishRoom(b.levels, 0, room, { kinds: ['kitchen'], style: 'modern', seed: 1, keep: false })!;
    expect(r.missing).toEqual([]);
    expect(r.items.map((f) => f.catalogId)).toEqual(expect.arrayContaining(['fridge', 'kitchen-sink', 'kitchen-stove']));
    // no wall cabinet hangs in front of the window
    const sp = roomSpace(b.levels, 0, room, []);
    for (const f of r.items.filter((x) => x.catalogId === 'kitchen-wall-cabinet')) {
      const s = itemSize(getFurniture(f.catalogId)!, f);
      for (const seg of sp.segs) {
        const d = (f.x - seg.a.x) * seg.m.x + (f.y - seg.a.y) * seg.m.y;
        if (d > 0.3) continue;
        const t = (f.x - seg.a.x) * seg.dir.x + (f.y - seg.a.y) * seg.dir.y;
        for (const g of seg.gaps) expect(Math.min(t + s.w / 2, g.t1) - Math.max(t - s.w / 2, g.t0)).toBeLessThan(0.05);
      }
    }
  });

  it('repeats itself for the same number and changes for another', () => {
    const b = boxRoom(5, 4.2, 'סלון', [1, 0.9], [[3, 'window-wide', 2]]);
    const room = getGraph(b.levels[0].walls).rooms[0];
    const run = (seed: number) => furnishRoom(b.levels, 0, room, { kinds: ['living'], style: 'scandi', seed, keep: false })!.items.map((f) => [f.catalogId, f.x, f.y, f.rotation]);
    expect(run(4)).toEqual(run(4));
    expect(new Set([1, 2, 3, 4, 5].map((s) => JSON.stringify(run(s)))).size).toBeGreaterThan(3);
  });

  it('completes a room without touching or doubling what is there', () => {
    const b = boxRoom(4.6, 4, 'חדר שינה', [2, 0.8], [[0, 'window-standard', 2.3]]);
    const lvl = b.levels[0];
    const bed: FurnitureItem = { id: 'mine', catalogId: 'bed2-round', x: 1.4, y: 1.7, rotation: 0, elevation: 0 };
    lvl.furniture.push(bed);
    const room = getGraph(lvl.walls).rooms[0];
    const r = furnishRoom(b.levels, 0, room, { kinds: ['bedroom'], style: 'classic', seed: 2, keep: true })!;
    expect(r.removed).toEqual([]);
    expect(r.items.filter((f) => usesOf(getFurniture(f.catalogId)!).has('bed'))).toEqual([]);
    expect(uses(r.items).has('wardrobe')).toBe(true);
    const mine = solidRect(bed)!;
    for (const f of r.items) {
      const s = f.elevation < 0.05 ? solidRect(f) : null;
      if (s) expect(overlap(s, mine, 0.02), f.catalogId).toBe(false);
    }
    // starting over removes it (but never stairs, lifts or pets)
    const again = furnishRoom(b.levels, 0, room, { kinds: ['bedroom'], style: 'classic', seed: 2, keep: false })!;
    expect(again.removed).toEqual(['mine']);
    for (const id of ['stairs-u', 'lift-home', 'pet-cat']) expect(isFixture(getFurniture(id)), id).toBe(true);
  });

  it('copes with awkward rooms: an L shape, a slanted wall, a closed box, a tiny closet', () => {
    const shapes: Array<Array<[number, number]>> = [
      [[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6]],
      [[0, 0], [5, 0], [6.5, 4], [0, 4]],
      [[0, 0], [4, 0], [4, 4], [0, 4]],
      [[0, 0], [1.1, 0], [1.1, 1.2], [0, 1.2]],
    ];
    shapes.forEach((pts, i) => {
      const b = emptyBuilding();
      const L = new LevelBuilder(b.levels[0]);
      const walls = pts.map((p, k) => L.wall(p[0], p[1], pts[(k + 1) % pts.length][0], pts[(k + 1) % pts.length][1], 0.2));
      if (i !== 2) L.open(walls[walls.length - 1], 'door-interior', 0.6, { width: 0.8 });
      for (const kinds of [['living'], ['bedroom'], ['kitchen', 'living', 'dining']] as const) {
        const room = getGraph(b.levels[0].walls).rooms[0];
        const r = furnishRoom(b.levels, 0, room, { kinds: [...kinds], style: 'rustic', seed: i, keep: false });
        if (room.area < 1) expect(r).toBeNull();
        else {
          const sp = roomSpace(b.levels, 0, room, []);
          for (const f of r!.items) {
            const s = itemSize(getFurniture(f.catalogId)!, f);
            expect(insideRoom(sp, rect(f.x, f.y, s.w, s.d, f.rotation), 0.02), `${i} ${f.catalogId}`).toBe(true);
          }
        }
      }
    });
  });

  it('names an open-plan room in good Hebrew', () => {
    expect(nameFor(['kitchen', 'living', 'dining'])).toBe('סלון, מטבח ופינת אוכל');
    expect(nameFor(['kids'])).toBe('חדר ילדים');
  });

  it('tells the corridor from the bathroom in an empty house', () => {
    const b = emptyBuilding();
    const lvl = b.levels[0];
    const L = new LevelBuilder(lvl);
    const [, , south] = L.shell(0, 0, 10.4, 8);
    const spine = L.wall(6.2, 0, 6.2, 8);
    L.wall(6.2, 3.4, 10.4, 3.4);
    L.wall(6.2, 5.3, 10.4, 5.3);
    const wc = L.wall(8.3, 3.4, 8.3, 5.3);
    L.open(south, 'door-entrance', 5);
    for (const at of [2.35, 4.35, 6.45]) L.open(spine, 'door-interior', at);
    L.open(wc, 'door-interior', 0.9, { width: 0.8 });
    const g = getGraph(lvl.walls);
    const kind = (x: number, y: number) => {
      const room = g.rooms.find((r) => pointInPolygon({ x, y }, r.polygon))!;
      const kinds = guessKinds(lvl, room);
      const { entrance } = roomDoors(lvl, room);
      lvl.roomStyles.push({ id: `${x}`, point: { x, y }, name: nameFor(kinds, entrance) });
      return [kinds[0], nameFor(kinds, entrance)];
    };
    expect(kind(3, 4)).toEqual(['living', 'סלון, מטבח ופינת אוכל']);
    // (two doors of the corridor: from the living room and to the bathroom)
    expect(kind(7.2, 4.3)).toEqual(['hall', 'מסדרון']);
    expect(kind(9.4, 4.3)[0]).toBe('bathroom');
    expect(kind(8, 1)[0]).toBe('bedroom');
    expect(kind(8, 7)[0]).toBe('kids');
  });

  it.each(STYLES.map((s) => s.id))('%s: a living room between four doors still gets its sofa, screen, kitchen and table', (style) => {
    const b = emptyBuilding();
    const L = new LevelBuilder(b.levels[0]);
    const [north, , south, west] = L.shell(0, 0, 10.4, 8);
    const spine = L.wall(6.2, 0, 6.2, 8);
    L.open(south, 'door-entrance', 7.3);
    for (const at of [2.35, 4.35, 6.45]) L.open(spine, 'door-interior', at);
    L.open(north, 'window-wide', 2.2);
    L.open(north, 'window-standard', 4.6);
    L.open(west, 'window-wide', 2.5, { width: 2.2 });
    const room = getGraph(b.levels[0].walls).rooms.find((r) => r.area > 40)!;
    for (const seed of [1, 2]) {
      const r = furnishRoom(b.levels, 0, room, { kinds: ['living', 'kitchen', 'dining'], style, seed, keep: false })!;
      expect(r.missing).toEqual([]);
      const u = uses(r.items);
      for (const k of ['sofa', 'tv', 'stove', 'dining-table'] as const) expect(u.has(k), k).toBe(true);
    }
  });
});
