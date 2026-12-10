import { audio } from '../audio';
import { useProgress } from '../game/progress';
import { balconyDoorPlan, balconyProblem, clampBalcony, getBalconyStyle, type DoorPlan } from '../model/balcony';
import { newId, type Balcony, type Level } from '../model/types';
import { currentLevel, draftLevel, useStore } from './store';

/** Editing balconies of the level being edited (see model/balcony.ts). */

const S = () => useStore.getState();
const level = (): Level => currentLevel(S().project, S().levelIndex);

const flash = (text: string) => useProgress.getState().setFlash(text);

/** Put the door a plan asks for into a (draft) level. Returns what to tell the player. */
function applyDoorPlan(lvl: Level, plan: DoorPlan): string | null {
  if (plan.kind === 'convert') {
    const o = lvl.openings.find((x) => x.id === plan.openingId);
    if (o) Object.assign(o, plan.patch);
    lvl.openings = lvl.openings.filter((x) => !plan.remove.includes(x.id));
    return '🚪 החלון הפך לדלת יציאה למרפסת';
  }
  if (plan.kind === 'add') {
    lvl.openings = lvl.openings.filter((x) => !plan.remove.includes(x.id));
    lvl.openings.push({ id: newId('o'), ...plan.opening });
    return '🚪 הוספנו דלת יציאה למרפסת';
  }
  return null;
}

/**
 * Add a balcony to the level being edited, with a door out to it when there is none yet (one undo
 * step for both). Returns its id, or null when it does not fit there (the reason is shown).
 */
export function addBalcony(b: Omit<Balcony, 'id'>, withDoor = true): string | null {
  const lvl = level();
  const balcony = clampBalcony(lvl, { ...b, id: newId('bc') });
  const problem = balconyProblem(lvl, balcony);
  if (problem) {
    flash(`✋ ${problem}`);
    return null;
  }
  const plan: DoorPlan = withDoor ? balconyDoorPlan({ ...lvl, balconies: [...(lvl.balconies ?? []), balcony] }, balcony) : { kind: 'none' };
  let message: string | null = null;
  S().update((d) => {
    const l = draftLevel(d);
    (l.balconies ??= []).push(balcony);
    message = applyDoorPlan(l, plan);
  });
  audio.play('place');
  if (message) setTimeout(() => flash(message!), 0);
  return balcony.id;
}

/**
 * Change a balcony. Changes that would make it overlap something (or leave its wall) are refused:
 * returns false then. Drags pass `transient` (after one `checkpoint()`).
 */
export function updateBalcony(id: string, patch: Partial<Balcony>, transient = false): boolean {
  const lvl = level();
  const cur = lvl.balconies?.find((x) => x.id === id);
  if (!cur) return false;
  const next = clampBalcony(lvl, { ...cur, ...patch });
  if (balconyProblem(lvl, next)) return false;
  S().update(
    (d) => {
      const b = draftLevel(d).balconies?.find((x) => x.id === id);
      if (b) Object.assign(b, next);
    },
    { transient },
  );
  return true;
}

/** Switch a balcony to another style: its look starts over from the new style, its place and size stay. */
export function restyleBalcony(id: string, style: string): void {
  const cur = level().balconies?.find((x) => x.id === id);
  if (!cur) return;
  const def = getBalconyStyle(style);
  const patch: Partial<Balcony> = { style, railing: undefined, railingHeight: undefined, color: undefined, floor: undefined, cover: undefined, planters: undefined };
  const depth = Math.max(def.minDepth, Math.min(def.maxDepth, cur.depth));
  if (!updateBalcony(id, { ...patch, depth })) {
    // the new style needs a different depth that does not fit: keep the old depth's look-alike
    updateBalcony(id, patch);
  }
}

/** Give a balcony a door from the rooms (when it has none). Returns false when there is no room for one. */
export function addBalconyDoor(id: string): boolean {
  const lvl = level();
  const b = lvl.balconies?.find((x) => x.id === id);
  if (!b) return false;
  const plan = balconyDoorPlan(lvl, b);
  if (plan.kind === 'none') {
    flash('✋ אין מקום לדלת בקיר שמול המרפסת');
    return false;
  }
  if (plan.kind === 'exists') return true;
  let message: string | null = null;
  S().update((d) => {
    message = applyDoorPlan(draftLevel(d), plan);
  });
  audio.play('place');
  if (message) flash(message);
  return true;
}

/** Does the balcony already have a door leading onto it? */
export function hasBalconyDoor(lvl: Level, b: Balcony): boolean {
  return balconyDoorPlan(lvl, b).kind === 'exists';
}
