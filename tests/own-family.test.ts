import { beforeEach, describe, expect, it } from 'vitest';
import '../src/catalog';
import { getFurniture } from '../src/catalog';
import { FAMILIES } from '../src/game/residents/families';
import { familyById } from '../src/game/residents/find';
import { asFamily, calledOf, cleanFamily, cleanSaved, cleanText, HOBBIES, isChild, listOf, MAX_MEMBERS, mergeOwn, newMember, roleOf, ROLES, useOwn, wishesOf, type OwnFamily, type OwnMember } from '../src/game/residents/own';
import { happiness } from '../src/game/residents/wishes';
import { parseProject } from '../src/io/storage';
import { emptyBuilding } from '../src/model/defaults';
import { houseFacts } from '../src/model/home/facts';
import { modestLook } from '../src/render3d/character/options';
import { DEFAULT_LOOK } from '../src/render3d/characterTypes';
import { deleteOwn, moveIn } from '../src/store/family';
import { currentBuilding, useStore } from '../src/store/store';

const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function people(...roles: Array<(typeof ROLES)[number]['id']>): OwnMember[] {
  const r = rng(7);
  return roles.reduce<OwnMember[]>((all, role) => [...all, newMember(role, all, DEFAULT_LOOK, r)], []);
}
beforeEach(() => useOwn.setState({ families: [], gone: {} }));

describe('a family of one\'s own', () => {
  it('everybody is dressed modestly, looks related and is somebody else', () => {
    const all = people('mother', 'father', 'girl', 'girl', 'boy', 'grandmother', 'grandfather', 'me');
    expect(all.map(roleOf)).toEqual(['mother', 'father', 'girl', 'girl', 'boy', 'grandmother', 'grandfather', 'me']);
    for (const m of all) {
      expect(modestLook(m.look)).toBe(m.look);
      if (m.look.body === 'girl' || m.look.body === 'woman') expect(m.look.topStyle).not.toBe('tshirt');
    }
    expect(new Set(all.slice(0, 7).map((m) => m.look.skin)).size).toBe(1);
    expect(new Set(all.map((m) => m.id)).size).toBe(8);
    expect(new Set(all.filter(isChild).filter((m) => !m.me).map((m) => m.look.height)).size).toBe(3);
    // what was made passes the check unchanged
    const f: OwnFamily = { id: 'own-abc', name: '', icon: '🏡', members: all, at: 5 };
    expect(cleanFamily(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });

  it('is called by names, or by who they are', () => {
    const [mother, girl] = people('mother', 'girl');
    expect(calledOf(mother)).toBe('אמא');
    expect(calledOf({ ...girl, name: ' גלית ' })).toBe('גלית');
    expect(listOf(['אמא'])).toBe('אמא');
    expect(listOf(['אמא', 'אבא', 'Tom'])).toBe('אמא, אבא ו־Tom');
    expect(listOf(['א', 'ב', 'ג', 'ד', 'ה', 'ו'])).toBe('א, ב, ג ועוד 3');
    expect(cleanText('  \u202eנו\u0000עה\n  כהן ארוך מאוד מאוד', 9)).toBe('נועה כהן ');
    expect(cleanText({}, 5)).toBe('');
  });

  it('wishes for what its people need and love, by things that exist', () => {
    const facts = houseFacts(emptyBuilding());
    const crowd = people('mother', 'father', 'girl', 'boy', 'girl', 'grandmother', 'me');
    const all: OwnMember[][] = [people('me'), people('mother', 'girl'), crowd, HOBBIES.slice(0, 8).map((h, i) => ({ ...crowd[i % 7], id: `m-${i}`, hobbies: [h.id] })), HOBBIES.slice(6).map((h, i) => ({ ...crowd[i % 7], id: `m-${i}`, hobbies: [h.id] }))];
    for (const members of all) {
      const wishes = wishesOf(members);
      expect(wishes.length).toBeGreaterThanOrEqual(7);
      expect(wishes.length).toBeLessThanOrEqual(12);
      expect(new Set(wishes.map((w) => w.id)).size).toBe(wishes.length);
      expect(wishes.find((w) => w.id === 'beds')!.test(facts).need).toBe(members.length);
      expect(happiness(facts, wishes).hearts).toBe(0);
      for (const w of wishes) {
        const fix = w.fix(facts);
        if (fix.do === 'item') expect(getFurniture(fix.id), fix.id).toBeTruthy();
      }
    }
    // everybody's first love is heard
    for (const m of crowd) expect(wishesOf(crowd).some((w) => w.by?.includes(m.id)), calledOf(m)).toBe(true);
    const books = wishesOf(crowd).find((w) => w.id === 'books');
    expect(books?.who).toBe('אמא');
  });

  it('what is read from the browser is checked', () => {
    const bad = {
      families: [
        null,
        { id: '../x', members: [] },
        { id: 'own-1', name: 5, icon: '<img>', at: 'x', members: [{ id: 'm-1', name: 'x'.repeat(99), look: { body: 'dragon', top: 'url(x)', topStyle: 'tshirt', bottomStyle: 'shorts', height: 9, face: 77 }, hobbies: ['fly', 'read', 'read', 7] }, { id: 'm-1', look: {} }, 3, ...Array.from({ length: 20 }, (_, i) => ({ id: `m-x${i}`, me: true, look: { body: 'man', height: 9 } }))] },
        { id: 'own-1' },
        { id: 'own-2', at: 3, members: [] },
      ],
      gone: { 'own-2': 4, __proto__x: 3 },
    };
    const { families, gone } = cleanSaved(bad);
    expect(families.map((f) => f.id)).toEqual(['own-1']);
    expect(Object.keys(gone)).toEqual(['own-2']);
    const [f] = families;
    expect(f.name).toBe('');
    expect(f.icon).toBe('🏡');
    // (one player only)
    expect(f.members.length).toBe(2);
    expect(f.members.length).toBeLessThanOrEqual(MAX_MEMBERS);
    expect(f.members[0]).toMatchObject({ name: 'x'.repeat(14), hobbies: ['read'], look: { body: 'girl', topStyle: 'blouse', bottomStyle: 'pants', top: DEFAULT_LOOK.top, height: 1.62 } });
    expect(f.members[1].look.height).toBe(1.95);
    for (const junk of [null, 3, 'x', [], { families: {} }]) expect(cleanSaved(junk)).toEqual({ families: [], gone: {} });
  });

  it('two tabs: the newer version of a family wins, a deleted one stays deleted', () => {
    const f = (id: string, at: number, name = ''): OwnFamily => ({ id, name, icon: '🏡', members: [], at });
    const a = { families: [f('own-1', 5, 'new'), f('own-3', 1)], gone: { 'own-2': 9 } };
    const b = { families: [f('own-1', 3, 'old'), f('own-2', 8), f('own-4', 2)], gone: { 'own-3': 1 } };
    for (const m of [mergeOwn(a, b), mergeOwn(b, a)]) {
      expect(m.families.map((x) => `${x.id}${x.name}`).sort()).toEqual(['own-1new', 'own-4']);
      expect(m.gone).toEqual({ 'own-2': 9, 'own-3': 1 });
    }
  });

  it('lives in a house; the project knows nothing but its id', () => {
    const own = useOwn.getState();
    const id = own.create()!;
    expect(familyById(id)).toBeUndefined();
    own.change(id, { name: 'משפחת סודי', members: people('mother', 'girl').map((m, i) => ({ ...m, name: ['פלונית', 'אלמונית'][i] })) });
    const fam = familyById(id)!;
    expect(fam.name).toBe('משפחת סודי');
    expect(fam.about).toBe('פלונית ואלמונית');
    // (the same object as long as nothing changes: the panel compares by identity)
    expect(familyById(id)).toBe(fam);
    moveIn(id);
    const { project } = useStore.getState();
    expect(currentBuilding(project).family).toBe(id);
    const raw = JSON.stringify(project);
    for (const word of ['סודי', 'פלונית', 'אלמונית']) expect(raw).not.toContain(word);
    expect(parseProject(raw).buildings.find((b) => b.family)?.family).toBe(id);
    deleteOwn(id);
    expect(useStore.getState().project.buildings.some((b) => b.family)).toBe(false);
    expect(familyById(id)).toBeUndefined();
    expect(familyById(FAMILIES[0].id)).toBe(FAMILIES[0]);
  });

  it('is a family like the others', () => {
    const f: OwnFamily = { id: 'own-x', name: '  ', icon: '⭐', members: people('father', 'grandfather', 'boy', 'me'), at: 1 };
    const fam = asFamily(f);
    expect(fam.name).toBe('המשפחה שלי');
    expect(fam.members.map((m) => m.age)).toEqual(['adult', 'senior', 'child', 'child']);
    expect(fam.members.filter((m) => m.me).length).toBe(1);
  });
});
