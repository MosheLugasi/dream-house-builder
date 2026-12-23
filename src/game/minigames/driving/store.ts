import { create } from 'zustand';
import type { Challenge } from './challenge';
import type { RouteBest } from './records';
import type { DriveScore } from './score';
import type { RouteSize, StepIcon } from './route';

/**
 * What the driving contest shows on screen (`ui/DrivingHud.tsx`), written by the round that runs
 * (`session.ts`). Play state only.
 */
export interface DrivingSetup {
  size: RouteSize;
  seed: number;
  players: string[];
  car: string;
  /** reminders of what comes next (a stop sign in 30 m…) */
  coach: boolean;
}

export interface DriveTurn {
  name: string;
  /** null = has not driven yet */
  result: DriveScore | null;
}

/** The streets and the route as SVG paths (plan meters). */
export interface RouteMap {
  box: [number, number, number, number];
  roads: Array<{ d: string; w: number }>;
  route: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export interface DrivingLive {
  icon: StepIcon | null;
  exit?: number;
  text: string;
  meters: number;
  /** what must be obeyed next */
  coach: { kind: 'stop' | 'yield' | 'green' | 'yellow' | 'red'; meters: number } | null;
  /** away from the route: 'way' = the arrows lead back to it, 'off' = no way from here */
  lost: 'off' | 'way' | null;
  /** the turn signal that should be on and is not: 1 = left, 2 = right */
  signal: 0 | 1 | 2;
}

export interface RouteInfo {
  id: string;
  len: number;
  minutes: number;
  count: { stops: number; signals: number; rings: number; turns: number };
  map: RouteMap;
  best: RouteBest | null;
}

export type DrivingStage = 'off' | 'setup' | 'turn' | 'drive' | 'result' | 'podium' | 'no-roads';

export interface DrivingActions {
  /** change the setup (the route is planned again) */
  change(patch: Partial<DrivingSetup>): void;
  begin(): void;
  /** the next player sits down / the same one again / the podium */
  next(): void;
  again(): void;
  /** put the car back into its lane */
  rescue(): void;
  back(): void;
  quit(): void;
}

interface DrivingState {
  stage: DrivingStage;
  setup: DrivingSetup;
  route: RouteInfo | null;
  /** whose turn */
  turn: number;
  turns: DriveTurn[];
  live: DrivingLive | null;
  /** the drive that just ended: a new best of this route? a new licence? the challenge? */
  news: { best: boolean; before: RouteBest | null; licence: number | null } | null;
  licence: number;
  /** an invitation that is being played (or waits to be accepted) */
  challenge: Challenge | null;
  /** the invitation belongs to other streets than these */
  mismatch: boolean;
  /** code of the last drive, ready to be sent */
  code: string | null;
  actions: DrivingActions | null;
  /** the live score of free driving (null = nobody asked for it) */
  free: number | null;
}

export const FIRST_SETUP: DrivingSetup = { size: 'short', seed: 1, players: [''], car: 'car-compact', coach: true };

export const useDrivingGame = create<DrivingState>(() => ({
  stage: 'off',
  setup: FIRST_SETUP,
  route: null,
  turn: 0,
  turns: [],
  live: null,
  news: null,
  licence: 0,
  challenge: null,
  mismatch: false,
  code: null,
  actions: null,
  free: null,
}));
