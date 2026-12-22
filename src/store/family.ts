/**
 * The family of the building being edited: how happy the house makes them, kept up to date while the
 * player builds, and the little celebrations when a wish comes true. Only `Building.family` is saved.
 */
import { create } from 'zustand';
import { audio } from '../audio';
import { report, useProgress } from '../game/progress';
import { FAMILIES, type Family } from '../game/residents/families';
import { familyById } from '../game/residents/find';
import { useOwn } from '../game/residents/own';
import { useFamily } from '../game/residents/store';
import { happiness, type Happiness, type WishFix } from '../game/residents/wishes';
import { BALCONY_STYLES } from '../model/balcony';
import { getGraph, roomAt } from '../model/graph';
import { houseFacts, type HouseFacts } from '../model/home/facts';
import type { RoomKind } from '../model/home/roomKind';
import { addLevel } from './actions';
import { useFurnish } from './furnish';
import { currentBuilding, useStore } from './store';

interface HomeMood {
  buildingId: string;
  family: Family | null;
  facts: HouseFacts | null;
  mood: Happiness | null;
}

export const useHomeMood = create<HomeMood>(() => ({ buildingId: '', family: null, facts: null, mood: null }));

/** Move a family in (from wherever they lived before), or out with null. */
export function moveIn(id: string | null): void {
  const st = useStore.getState();
  const b = currentBuilding(st.project);
  if ((b.family ?? null) === id) return;
  st.update((d) => {
    for (const x of d.buildings) if (x.id === b.id || (id && x.family === id)) delete x.family;
    if (id) d.buildings.find((x) => x.id === b.id)!.family = id;
  });
  if (!id) return;
  useFamily.getState().set({ welcome: b.id });
  report('family-moved-in');
  audio.play('fanfare', { volume: 0.8 });
}

/** Make a family of one's own, or change it: its dialog opens. */
export function editOwn(id: string | null = useOwn.getState().create()): void {
  if (id) useFamily.getState().set({ editing: id });
}

/** The dialog is done (nobody in it: there is no family). */
export function closeOwn(): void {
  const id = useFamily.getState().editing;
  useFamily.getState().set({ editing: null });
  if (id && !useOwn.getState().families.find((f) => f.id === id)?.members.length) deleteOwn(id);
}

export function deleteOwn(id: string): void {
  useOwn.getState().remove(id);
  const st = useStore.getState();
  if (st.project.buildings.some((b) => b.family === id)) {
    st.update((d) => {
      for (const b of d.buildings) if (b.family === id) delete b.family;
    });
  }
}

/** The name of the house a family lives in now, if any. */
export const homeOf = (id: string): string | null => {
  const b = useStore.getState().project.buildings.find((x) => x.family === id);
  return b ? b.name : null;
};

/** How well the current house suits a family that thinks about moving in. */
export const fits = (facts: HouseFacts, f: Family): Happiness => happiness(facts, f.wishes);

/** Do what a wish needs: pick up the thing, open the furnishing of a fitting room, choose the tool… */
export function grant(fix: WishFix): void {
  const st = useStore.getState();
  // the panel makes room for the plan, and is back when something was placed
  if (fix.do !== 'level') useFamily.getState().set({ open: false, granting: fix.do === 'item' ? (fix.outside ? 'out' : 'in') : 'other' });
  switch (fix.do) {
    case 'item':
      st.setTool({ type: 'furniture', catalogId: fix.id });
      useProgress.getState().setFlash(fix.outside ? '👆 לחצו במקום שמתאים בגינה, מחוץ לבית' : '👆 לחצו במקום שמתאים בבית');
      break;
    case 'furnish': {
      const at = roomFor(fix.kind);
      if (!at) {
        st.setTool({ type: 'room' });
        return;
      }
      if (at.level !== st.levelIndex) st.setLevelIndex(at.level);
      void useFurnish.getState().open(at.point).then(() => useFurnish.getState().change({ kinds: [fix.kind] }));
      break;
    }
    case 'room':
      st.setTool({ type: 'room' });
      if (st.mode !== 'plan') st.setMode('plan');
      break;
    case 'window':
      st.setTool({ type: 'opening', style: 'window-panorama' });
      break;
    case 'door':
      st.setTool({ type: 'opening', style: 'door-entrance' });
      break;
    case 'level':
      addLevel();
      break;
    case 'balcony':
      st.setTool({ type: 'balcony', style: BALCONY_STYLES[0].id });
      break;
  }
}

/** The emptiest room big enough for this purpose, on any floor (the one being edited first). */
function roomFor(kind: RoomKind): { level: number; point: { x: number; y: number } } | null {
  const facts = useHomeMood.getState().facts;
  const now = useStore.getState().levelIndex;
  if (!facts) return null;
  const min = kind === 'bathroom' ? 2.5 : 5;
  const free = facts.rooms
    .map((r) => ({ r, n: r.items.filter((f) => !f.def.stair && !f.def.lift && !f.uses.has('ceiling-lamp')).length }))
    .filter(({ r, n }) => r.area >= min && n < 2)
    .sort((a, b) => Number(b.r.level === now) - Number(a.r.level === now) || (kind === 'bathroom' ? a.r.area - b.r.area : b.r.area - a.r.area));
  const pick = free[0]?.r;
  return pick ? { level: pick.level, point: { ...pick.room.labelPoint } } : null;
}

function compute(): void {
  const { project } = useStore.getState();
  const b = currentBuilding(project);
  const family = familyById(b.family) ?? null;
  const facts = houseFacts(b, project.site);
  const mood = family ? happiness(facts, family.wishes) : null;
  const before = useHomeMood.getState();
  // (while a room is being furnished styles come and go: celebrate when it is decided)
  if (useFurnish.getState().session && before.buildingId === b.id && before.family === family) {
    useHomeMood.setState({ facts });
    return;
  }
  useHomeMood.setState({ buildingId: b.id, family, facts, mood });
  if (mood && family && before.buildingId === b.id && before.family === family && before.mood) celebrate(b.id, family, before.mood, mood);
}

function celebrate(building: string, family: Family, before: Happiness, now: Happiness): void {
  const seen = useFamily.getState().celebrated;
  const was = new Set(before.states.filter((s) => s.done).map((s) => s.wish.id));
  const fresh = now.states.filter((s) => s.done && !was.has(s.wish.id) && !seen.has(`${building}:${family.id}:${s.wish.id}`));
  if (!fresh.length) return;
  for (const s of fresh) seen.add(`${building}:${family.id}:${s.wish.id}`);
  if (useFamily.getState().granting) {
    comeBack();
    useStore.getState().setTool({ type: 'select' });
  }
  report('wish-granted', fresh.length);
  const dream = now.dream && !seen.has(`${building}:${family.id}`);
  if (dream) {
    seen.add(`${building}:${family.id}`);
    report('dream-home');
    audio.play('fanfare');
    useProgress.getState().setFlash(`🏰 בית חלומות! כל המשאלות של ${family.name} התגשמו`);
    return;
  }
  audio.play('success', { volume: 0.8 });
  useProgress.getState().setFlash(fresh.length === 1 ? `💝 משאלה התגשמה: ${fresh[0].wish.icon} ${fresh[0].wish.text}` : `💝 ${fresh.length} משאלות של ${family.name} התגשמו!`);
}

/** What was just placed for a wish stands on the wrong side of the wall: say so. */
function misplaced(): boolean {
  const where = useFamily.getState().granting;
  const { selection: sel, project, levelIndex } = useStore.getState();
  if (where === 'other' || sel?.kind !== 'furniture') return false;
  const level = currentBuilding(project).levels[levelIndex];
  const it = level?.furniture.find((f) => f.id === sel.id);
  if (!it) return false;
  const inside = !!roomAt(getGraph(level.walls), it);
  if (inside === (where === 'in')) return false;
  useProgress.getState().setFlash(inside ? '🌳 זה עומד בתוך הבית. גררו אותו החוצה לגינה' : '🏠 זה עומד מחוץ לבית. גררו אותו פנימה');
  return true;
}

/** The panel that stepped aside is back (on a small screen its chip is enough: what was placed may still be moved). */
function comeBack(open = true): void {
  useFamily.getState().set({ open: open && window.innerWidth >= 900, granting: null });
}

/** Follow the building being edited while its editor is open (a moment after the last change). */
export function watchHome(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const later = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const st = useStore.getState();
      if (st.scope === 'building' && st.mode !== 'walk') compute();
    }, ms);
  };
  const settle = () => {
    if (!useFamily.getState().granting) return;
    setTimeout(() => {
      if (!useFamily.getState().granting || useFurnish.getState().session || useStore.getState().tool.type !== 'select') return;
      // (what has to be dragged elsewhere must not lie under the panel)
      comeBack(!misplaced());
    }, 700);
  };
  compute();
  const a = useStore.subscribe((s, p) => {
    // one thing was placed, or the tool was put away
    if (s.tool !== p.tool && s.tool.type === 'select') settle();
    if (s.project !== p.project || s.buildingIndex !== p.buildingIndex) later(s.buildingIndex !== p.buildingIndex ? 0 : 220);
  });
  const b = useFurnish.subscribe((s, p) => {
    if (!s.session !== !p.session) later(60);
    if (!s.session && p.session) settle();
  });
  // (somebody joined the family, or loves something new)
  const c = useOwn.subscribe((s, p) => {
    if (s.families !== p.families) later(120);
  });
  return () => {
    if (timer) clearTimeout(timer);
    a();
    b();
    c();
  };
}

export { FAMILIES };
