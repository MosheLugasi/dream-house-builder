import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import '../src/catalog';
import { FAMILIES } from '../src/game/residents/families';
import { partyGuests } from '../src/game/residents/guests';
import { freeGround, PARTY, partySpot } from '../src/model/calendar/ground';
import { HOLIDAYS, SEASONS, type Season } from '../src/model/calendar/holidays';
import { porchOf, porchPoint, rightOf } from '../src/model/calendar/porch';
import { emptyProject } from '../src/model/defaults';
import { frontSide } from '../src/model/freePlot';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { buildTemplate } from '../src/model/templates';
import { toSite, type Building, type Project } from '../src/model/types';
import { Decorations } from '../src/render3d/holidays/Decorations';
import { startParty, type PartyHost } from '../src/render3d/holidays/Party';
import { festiveOf, type Festive } from '../src/store/festive';
import { useParty } from '../src/store/party';

const sample = sampleProject();
const alone = (b: Building): Project => ({ ...emptyProject(), buildings: [b] });
const porch = (p: Project, b = p.buildings[0]) => porchOf(b, p.site, roadQuery(p.site), p.buildings);

describe('the front door as a place to decorate', () => {
  it('is where the house looks, however it is turned', () => {
    for (const turn of [0, 0.6, Math.PI / 2, -2]) {
      const b = buildTemplate('house-small')!;
      b.x = 30;
      b.y = -8;
      b.rotation = turn;
      const p = porch(alone(b))!;
      const n = frontSide(b)!;
      const o = toSite(b, { x: 0, y: 0 });
      const q = toSite(b, n);
      expect(p.out.x).toBeCloseTo(q.x - o.x, 6);
      expect(p.out.y).toBeCloseTo(q.y - o.y, 6);
      expect(p.beside.length).toBe(2);
      expect(p.yard).not.toBeNull();
      expect(p.w).toBeGreaterThan(0.7);
      // seen from outside, one's right hand
      const r = rightOf(p.out);
      expect(r.x * p.out.x + r.y * p.out.y).toBeCloseTo(0, 9);
      expect(porchPoint(p, 1, 0).x - p.at.x).toBeCloseTo(r.x, 9);
    }
  });

  it('leaves alone what the player put there', () => {
    const b = buildTemplate('house-small')!;
    const p = alone(b);
    const free = porch(p)!;
    const at = porchPoint(free, free.beside[0].x, 0.42);
    p.site.props.push({ id: 'p1', catalogId: 'planter', x: at.x, y: at.y, rotation: 0, elevation: 0 });
    const now = porch(p)!;
    expect(now.beside.some((s) => Math.sign(s.x) === -Math.sign(free.beside[0].x))).toBe(true);
    for (const s of now.beside) {
      const q = porchPoint(now, s.x, s.y);
      expect(Math.hypot(q.x - at.x, q.y - at.y)).toBeGreaterThan(0.4);
    }
    // a full yard: no sukkah
    for (let x = -6; x <= 6; x += 1.2) for (let z = 1; z < 6; z += 1.2) p.site.props.push({ id: `t${x}|${z}`, catalogId: 'planter', ...porchPoint(free, x, z), rotation: 0, elevation: 0 });
    expect(porch(p)!.yard).toBeNull();
  });

  it('a building without a door out has none', () => {
    const b = buildTemplate('house-small')!;
    b.levels[0].openings = [];
    expect(porch(alone(b))).toBeNull();
  });
});

describe('decorations', () => {
  const looks: Festive[] = [
    ...HOLIDAYS.map((h): Festive => ({ holiday: h.id, candles: h.id === 'hanukkah' ? 8 : 0, season: 'spring' })),
    ...(Object.keys(SEASONS) as Season[]).map((season): Festive => ({ holiday: null, candles: 0, season })),
  ];

  it('are a few still meshes for the whole neighborhood', () => {
    const roads = roadQuery(sample.site);
    const eye = new THREE.Vector3(0, 2, 0);
    const scene = new THREE.Scene();
    const held: THREE.Object3D[] = [];
    const d = new Decorations(scene, (o) => held.push(o));
    for (const what of looks) {
      let ms = 0;
      // (one piece of the neighborhood at a time)
      for (let i = 0; i < 12; i++) {
        const t0 = performance.now();
        d.update(sample, roads, what, eye, true);
        ms = Math.max(ms, performance.now() - t0);
      }
      const meshes = d.group.children as THREE.Mesh[];
      const vertices = meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      const name = what.holiday ?? what.season;
      expect(meshes.length, name).toBeGreaterThan(0);
      expect(meshes.length, name).toBeLessThan(26);
      expect(new Set(meshes.map((m) => m.material)).size, name).toBeLessThanOrEqual(2);
      expect(vertices / sample.buildings.length, name).toBeLessThan(6000);
      expect(ms, name).toBeLessThan(400);
      for (const m of meshes) for (const v of (m.geometry.getAttribute('position').array as Float32Array)) if (!Number.isFinite(v)) throw new Error(`${name}: not a number`);
      // nothing under the ground, nothing over the roofs
      for (const m of meshes) {
        m.geometry.computeBoundingBox();
        expect(m.geometry.boundingBox!.min.y, name).toBeGreaterThan(-0.12);
        expect(m.geometry.boundingBox!.max.y, name).toBeLessThan(4);
      }
      // the same again: nothing is made anew
      const same = meshes.slice();
      d.update(sample, roads, what, eye, false);
      expect(d.group.children).toEqual(same);
      // an edit elsewhere (another object, the same doors) leaves them alone too
      d.update({ ...sample, buildings: sample.buildings.slice() }, roads, what, eye, false);
      expect(d.group.children).toEqual(same);
      expect(meshes.filter((m) => m.name === 'decor-glow').every((m) => !m.visible)).toBe(true);
    }
    d.update(sample, roads, null, eye, false);
    expect(d.group.children.length).toBe(0);
    d.dispose();
    expect(scene.children.length).toBe(0);
  });

  it('as many flames as candles, and the helper', () => {
    const b = buildTemplate('house-small')!;
    const p = alone(b);
    const d = new Decorations(new THREE.Scene(), () => {});
    const lamps = (candles: number) => {
      d.update(p, roadQuery(p.site), { holiday: 'hanukkah', candles, season: 'winter' }, new THREE.Vector3(), true);
      expect(d.group.children.length).toBe(2);
      return (d.group.children as THREE.Mesh[]).filter((m) => m.name === 'decor-glow').reduce((n, m) => n + m.geometry.getAttribute('position').count, 0) / 35;
    };
    const none = lamps(0);
    expect([1, 2, 5, 8].map((n) => Math.round(lamps(n) - none))).toEqual([1, 2, 5, 8]);
  });

  it('fires and candles shine by themselves being sources, and only then', () => {
    let relit = 0;
    const d = new Decorations(new THREE.Scene(), () => {}, (fn) => fn(), () => relit++);
    const show = (holiday: 'hanukkah' | 'lag-baomer' | 'purim' | null) => {
      d.update(sample, roadQuery(sample.site), holiday && { holiday, candles: 8, season: 'winter' }, new THREE.Vector3(), true);
      return d.lamps.length;
    };
    expect(show('purim')).toBe(0);
    expect(relit).toBe(0);
    expect(show('hanukkah')).toBeGreaterThanOrEqual(10);
    expect(new Set(d.lamps.map((l) => l.id)).size).toBe(d.lamps.length);
    expect(relit).toBe(1);
    const candles = new Set(d.lamps.map((l) => l.id));
    const fires = show('lag-baomer');
    expect(fires).toBeGreaterThan(3);
    // (LightManager leaves a light where it is while its source keeps the id: another place needs another id)
    expect(d.lamps.filter((l) => candles.has(l.id))).toEqual([]);
    expect(show('lag-baomer')).toBe(fires);
    expect(show(null)).toBe(0);
    expect(relit).toBeGreaterThanOrEqual(3);
  });

  it('follow the calendar, a choice, or nothing', () => {
    const day = new Date(2026, 11, 6, 20);
    expect(festiveOf('auto', day)).toEqual({ holiday: 'hanukkah', candles: 3, season: 'winter' });
    expect(festiveOf('off', day)).toBeNull();
    expect(festiveOf('summer', day)).toEqual({ holiday: null, candles: 0, season: 'summer' });
    expect(festiveOf('purim', day)).toEqual({ holiday: 'purim', candles: 0, season: 'winter' });
    expect(festiveOf('hanukkah', new Date(2026, 6, 1))).toMatchObject({ candles: 8 });
    expect(festiveOf('auto', new Date(2026, 11, 22))).toEqual({ holiday: null, candles: 0, season: 'winter' });
  });
});

describe('a party', () => {
  const roads = roadQuery(sample.site);

  it('finds open ground near the player, with clear ways for the guests', () => {
    let found = 0;
    for (const b of sample.buildings) {
      const p = porchOf(b, sample.site, roads, sample.buildings);
      if (!p) continue;
      const spot = partySpot(sample.site, sample.buildings, roads, porchPoint(p, 0, 2), p.out);
      if (!spot) continue;
      found++;
      const free = freeGround(sample.site, sample.buildings, roads, spot.at, 20);
      expect(free(spot.at, PARTY)).toBe(true);
      expect(spot.from.length).toBe(3);
      for (const f of spot.from) for (let t = 0; t <= 1; t += 0.05) expect(free({ x: spot.at.x + (f.x - spot.at.x) * t, y: spot.at.y + (f.y - spot.at.y) * t }, 0.2), b.name).toBe(true);
    }
    // (at the player's own house in any case)
    expect(found).toBeGreaterThanOrEqual(8);
    const mine = porchOf(sample.buildings[0], sample.site, roads, sample.buildings)!;
    expect(partySpot(sample.site, sample.buildings, roads, porchPoint(mine, 0, 2), mine.out)).not.toBeNull();
    // nowhere to go
    expect(partySpot(sample.site, sample.buildings, roads, { x: 0, y: 0 }, { x: 1, y: 0 }, () => false)).toBeNull();
  });

  it('invites neighbours of all ages who are not at home right here', () => {
    const near = { ...sample.buildings[0], family: FAMILIES[0].id };
    const far = { ...sample.buildings[1], x: near.x + 300, family: FAMILIES[2].id };
    for (let turn = 0; turn < FAMILIES.length + 2; turn++) {
      const g = partyGuests([near, far], near, 5, turn);
      expect(g.length).toBe(5);
      expect(new Set(g).size).toBe(5);
      expect(g.some((m) => FAMILIES[0].members.includes(m))).toBe(false);
      expect(FAMILIES[2].members.includes(g[0])).toBe(true);
      expect(g.some((m) => m.age === 'child')).toBe(true);
      expect(g.some((m) => m.age !== 'child')).toBe(true);
    }
    expect(partyGuests([near], near, 3).length).toBe(3);
  });
});

describe('the party itself', () => {
  it('guests walk over, stay out of the table, and everything is gone at the end', () => {
    const b = buildTemplate('house-small')!;
    const p = alone(b);
    const scene = new THREE.Scene();
    const boxes: unknown[] = [];
    const door = porch(p)!;
    const me = porchPoint(door, 0, 2);
    const walk = { pos: { ...me }, world: { boxes }, character: { getActivity: () => 'none' } };
    const host = { scene, walk, groundAt: () => 0, hold: () => {}, emit: () => {} } as unknown as PartyHost;
    expect(startParty(host, p, roadQuery(p.site), me, door.out, () => false)).toBeNull();
    const party = startParty(host, p, roadQuery(p.site), me, door.out, () => true)!;
    expect(useParty.getState().phase).toBe('on');
    const inside = party as unknown as { guests: Array<{ x: number; y: number; state: string }>; spot: { at: { x: number; y: number } } };
    const near = () => Math.min(...inside.guests.map((g) => Math.hypot(g.x - inside.spot.at.x, g.y - inside.spot.at.y)));
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.05) {
        party.update(0.05);
        if (!party.over) expect(near()).toBeGreaterThan(1.5);
      }
    };
    run(30);
    expect(inside.guests.map((g) => g.state)).toEqual(Array(5).fill('here'));
    expect(boxes.length).toBe(1);
    party.cutCake();
    expect(useParty.getState().cake).toBe(true);
    run(10);
    party.end();
    expect(useParty.getState().phase).toBe('over');
    run(30);
    expect(party.over).toBe(true);
    expect(useParty.getState()).toEqual({ phase: 'off', cake: false });
    expect(boxes.length).toBe(0);
    expect(scene.children.length).toBe(0);
    // walking away ends it too
    const next = startParty(host, p, roadQuery(p.site), me, door.out, () => true)!;
    walk.pos = { x: me.x + 80, y: me.y };
    next.update(1);
    expect(next.over).toBe(true);
    expect(scene.children.length).toBe(0);
  });
});
