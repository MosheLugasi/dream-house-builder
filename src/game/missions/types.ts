import type { VehicleSpec } from '../../catalog/types';
/**
 * Neighbourhood missions ("משימות"): neighbours ask the player for help. Pure data types – the
 * missions themselves are in `list.ts`, the step machine in `machine.ts`, finding the places on the
 * site in `places.ts` and the walk-mode runtime in `render3d/Missions.ts`.
 */

export type NpcId = 'rina' | 'yossi' | 'moshe' | 'dana' | 'shoshana' | 'avi' | 'eli' | 'farmer' | 'shira' | 'gali';

export interface Npc {
  id: NpcId;
  name: string;
  icon: string;
  /** look seed and shirt colour */
  seed: number;
  top: string;
  /** where they wait for the player */
  home: PlaceRef;
}

/** A place on the site, found when needed (the neighbourhood may have been edited: see places.ts). */
export type PlaceRef =
  /** the n-th building whose `kind` is one of these (outside its front door) */
  | { kind: 'building'; of: string[]; nth?: number }
  /** a mini-game's start sign */
  | { kind: 'sign'; game: string }
  /** the n-th site prop of these catalog ids */
  | { kind: 'prop'; of: string[]; nth?: number }
  /** a fixed point of a plot (plot-local meters) */
  | { kind: 'plot'; plot: string; x: number; y: number };

/** where the things to collect lie */
export interface SpotRule {
  /** next to site props of these catalog ids (street lamps, flower beds…) – preferred */
  props?: string[];
  /** otherwise / additionally: free ground within `radius` m of this place */
  near: PlaceRef;
  radius: number;
}

/** the vehicle kinds of the catalog (`VehicleSpec.kind`) */
export type VehicleKind = VehicleSpec['kind'];

export type StepDef =
  /** walk to a neighbour and press E */
  | { kind: 'talk'; npc: NpcId; text: string; say: string }
  /** pick up `count` things (walk over them) */
  | { kind: 'collect'; text: string; icon: string; count: number; spots: SpotRule; done?: string }
  /** press E at each of these places (deliver a letter, hang a decoration…) */
  | { kind: 'visit'; text: string; icon: string; places: PlaceRef[]; done?: string }
  /** arrive at a place riding a vehicle (optionally of some kinds), maybe with a passenger */
  | { kind: 'ride'; text: string; to: PlaceRef; vehicles?: VehicleKind[]; passenger?: NpcId; stops?: PlaceRef[] }
  /** take a photo (P) near each of these places */
  | { kind: 'photo'; text: string; places: PlaceRef[] };

export interface MissionDef {
  id: string;
  /** chapters unlock one after the other: the story of the neighbourhood party */
  chapter: 1 | 2 | 3 | 4;
  giver: NpcId;
  icon: string;
  title: string;
  /** what the neighbour says when asking for help */
  intro: string[];
  /** what they say when it is done */
  thanks: string;
  steps: StepDef[];
  /** help hearts (and a sticker in the album) */
  reward: { hearts: number; sticker?: string };
  /** missions that must be done before this one is offered */
  after?: string[];
}

/** a mission's progress in the player's saved progress (never in the project) */
export interface MissionSave {
  state: 'active' | 'paused' | 'done';
  /** index of the current step */
  step: number;
  /** things done in the current step (letters delivered, eggs found…) */
  count: number;
  /** last change, ms since epoch (picks the tracked mission; breaks merge ties) */
  t: number;
}

export type MissionSaves = Record<string, MissionSave>;
