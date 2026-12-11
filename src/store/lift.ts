import { create } from 'zustand';

/** One button of the lift's floor picker. */
export interface LiftButton {
  /** the level index (the number on the button) */
  level: number;
  /** the level's name */
  name: string;
}

/**
 * Walk-mode UI state of the lift the character stands in (the floor picker). Play state only:
 * filled by render3d/Lifts.ts, never part of the project.
 */
export interface LiftPanelState {
  /** the lift the character is in (null = no picker) */
  id: string | null;
  title: string;
  /** one per stop, lowest first */
  buttons: LiftButton[];
  /** the stop the indicator shows */
  at: number;
  /** +1 going up, -1 down, 0 standing */
  dir: -1 | 0 | 1;
  /** stops asked for (lit buttons) */
  lit: number[];
  riding: boolean;
  /** the engine's handlers (set together with `id`) */
  request: (stop: number) => void;
  open: () => void;
}

export const useLift = create<LiftPanelState>(() => ({
  id: null,
  title: '',
  buttons: [],
  at: 0,
  dir: 0,
  lit: [],
  riding: false,
  request: () => {},
  open: () => {},
}));
