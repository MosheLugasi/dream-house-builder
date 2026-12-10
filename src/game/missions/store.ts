import { create } from 'zustand';
import type { NpcId } from './types';

/**
 * What the missions UI shows (play state of this tab only; the progress itself is saved in
 * `game/progress.ts`). Written by the walk-mode runtime (`render3d/Missions.ts`), read by
 * `ui/MissionsHud.tsx`.
 */
export interface MissionDialog {
  npc: NpcId;
  kind: 'offer' | 'thanks' | 'chat';
  lines: string[];
  /** the mission offered / finished */
  mission?: string;
  /** reward shown with the thanks */
  reward?: { hearts: number; sticker?: string };
}

export interface MissionTracker {
  mission: string;
  icon: string;
  title: string;
  /** the current step, e.g. "מחלקים מכתב לכל בית" */
  step: string;
  /** "2/5" */
  progress?: string;
  /** a short extra line ("צריך מכונית – החץ מראה אחת") */
  note?: string;
  meters?: number;
}

interface MissionUi {
  journalOpen: boolean;
  dialog: MissionDialog | null;
  tracker: MissionTracker | null;
  /** the E action available right now ("💬 לדבר עם רינה") */
  prompt: string | null;
  /** a short message near the top ("✉️ המכתב נמסר!") */
  toast: { text: string; id: number } | null;
  set(patch: Partial<Omit<MissionUi, 'set'>>): void;
}

export const useMissions = create<MissionUi>((set) => ({
  journalOpen: false,
  dialog: null,
  tracker: null,
  prompt: null,
  toast: null,
  set: (patch) => set(patch),
}));
