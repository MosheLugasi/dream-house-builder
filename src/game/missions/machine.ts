import type { MissionDef, MissionSave, MissionSaves, StepDef } from './types';

/**
 * The mission step machine (pure): which missions are offered, starting / pausing one, counting
 * progress in a step, finishing, and merging the progress of two tabs. All functions return new
 * objects; nothing here touches storage or three.js.
 */

export const isDone = (saves: MissionSaves, id: string): boolean => saves[id]?.state === 'done';

/** offered: not done yet and everything it comes after is done */
export function isAvailable(def: MissionDef, saves: MissionSaves): boolean {
  return !isDone(saves, def.id) && (def.after ?? []).every((a) => isDone(saves, a));
}

export const availableMissions = (defs: ReadonlyArray<MissionDef>, saves: MissionSaves): MissionDef[] => defs.filter((d) => isAvailable(d, saves));

/** the mission being followed: the most recently touched 'active' one */
export function activeMissionId(saves: MissionSaves): string | null {
  let best: string | null = null;
  let t = -Infinity;
  for (const [id, s] of Object.entries(saves)) {
    if (s.state === 'active' && s.t > t) {
      best = id;
      t = s.t;
    }
  }
  return best;
}

/** start (or resume) a mission: any other active one is paused, keeping its progress */
export function startMission(saves: MissionSaves, id: string, now: number): MissionSaves {
  const out: MissionSaves = {};
  for (const [k, s] of Object.entries(saves)) out[k] = s.state === 'active' && k !== id ? { ...s, state: 'paused', t: now } : s;
  const cur = saves[id];
  if (cur?.state === 'done') return out;
  out[id] = { state: 'active', step: cur?.step ?? 0, count: cur?.count ?? 0, t: now };
  return out;
}

export function pauseMission(saves: MissionSaves, id: string, now: number): MissionSaves {
  const cur = saves[id];
  if (!cur || cur.state !== 'active') return saves;
  return { ...saves, [id]: { ...cur, state: 'paused', t: now } };
}

/**
 * How many things a step needs. `available` = how many of its places / spots could be found on the
 * site (an edited neighbourhood may have fewer houses or lamps): never more than that, at least 1.
 */
export function stepNeed(step: StepDef, available?: number): number {
  const want = step.kind === 'collect' ? step.count : step.kind === 'visit' || step.kind === 'photo' ? step.places.length : 1;
  return Math.max(1, available === undefined ? want : Math.min(want, available));
}

export interface Advance {
  save: MissionSave;
  /** the step that was being worked on is complete */
  stepDone: boolean;
  /** and with it the whole mission */
  missionDone: boolean;
}

/** count one more thing in the current step (`need` from stepNeed) */
export function advance(def: MissionDef, save: MissionSave, need: number, now: number): Advance {
  if (save.state === 'done') return { save, stepDone: false, missionDone: false };
  const count = save.count + 1;
  if (count < need) return { save: { ...save, count, t: now }, stepDone: false, missionDone: false };
  const step = save.step + 1;
  if (step >= def.steps.length) return { save: { state: 'done', step: def.steps.length, count: 0, t: now }, stepDone: true, missionDone: true };
  return { save: { ...save, step, count: 0, t: now }, stepDone: true, missionDone: false };
}

/** skip the current step (nothing on the site to do it with): it counts as done */
export function skipStep(def: MissionDef, save: MissionSave, now: number): Advance {
  return advance(def, { ...save, count: 0 }, 1, now);
}

/** how far a save got, for comparing two of them */
const rank = (s: MissionSave): number => (s.state === 'done' ? 1e9 : s.step * 1000 + s.count);

/**
 * Two tabs may play at the same time: per mission the furthest progress wins (done beats
 * everything); with equal progress, the later change (so pausing / resuming follows the latest tab).
 */
export function mergeMissions(mine: MissionSaves | undefined, theirs: MissionSaves | undefined): MissionSaves {
  const out: MissionSaves = { ...(theirs ?? {}) };
  for (const [id, s] of Object.entries(mine ?? {})) {
    const o = out[id];
    if (!o || rank(s) > rank(o) || (rank(s) === rank(o) && s.t >= o.t)) out[id] = s;
  }
  // only one mission may stay active: the most recent
  const active = activeMissionId(out);
  for (const [id, s] of Object.entries(out)) if (s.state === 'active' && id !== active) out[id] = { ...s, state: 'paused' };
  return out;
}

/** a save read from storage may be anything: keep only well-formed entries */
export function cleanSaves(raw: unknown): MissionSaves {
  const out: MissionSaves = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = v as Partial<MissionSave> | null;
    if (!s || (s.state !== 'active' && s.state !== 'paused' && s.state !== 'done')) continue;
    out[id] = { state: s.state, step: Math.max(0, Math.floor(Number(s.step) || 0)), count: Math.max(0, Math.floor(Number(s.count) || 0)), t: Number(s.t) || 0 };
  }
  return out;
}

/** story progress: missions done / all, and the highest chapter that is open */
export function storyProgress(defs: ReadonlyArray<MissionDef>, saves: MissionSaves): { done: number; total: number; chapter: number; hearts: number } {
  const done = defs.filter((d) => isDone(saves, d.id));
  const open = defs.filter((d) => isAvailable(d, saves) || isDone(saves, d.id));
  return {
    done: done.length,
    total: defs.length,
    chapter: open.reduce((m, d) => Math.max(m, d.chapter), 1),
    hearts: done.reduce((s, d) => s + d.reward.hearts, 0),
  };
}
