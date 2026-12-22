import type { StreetNetwork } from './roads/types';
import type { Terrain } from './terrain/types';

/**
 * Project data model. All lengths are meters, angles radians.
 * Plan coordinates: (x, y) where plan-y maps to 3D +Z. 3D +Y is up.
 */
export interface Vec2 {
  x: number;
  y: number;
}

export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  thickness: number;
}

export type OpeningType = 'door' | 'window';

export interface Opening {
  id: string;
  wallId: string;
  type: OpeningType;
  /** catalog style id, see catalog/openings.ts */
  style: string;
  /** distance of the opening's center from wall.a along the wall */
  offset: number;
  width: number;
  height: number;
  /** height of the bottom above the floor (0 for doors) */
  sill: number;
  /** door hinge / swing flips */
  flipH?: boolean;
  flipV?: boolean;
}

export interface FurnitureItem {
  id: string;
  catalogId: string;
  x: number;
  y: number;
  /** plan rotation (clockwise on screen); 3D rotation.y = -rotation */
  rotation: number;
  /** height of the item's bottom above the level floor */
  elevation: number;
  colors?: Record<string, string>;
  /** size chosen by the player (meters); absent = the catalog size */
  size?: { w: number; d: number; h: number };
  /** mirrored left ↔ right (L-shaped kitchens, asymmetric pieces) */
  mirror?: boolean;
  /** lifts: the highest level index it goes up to (absent = the top level of the building) */
  liftTop?: number;
}

/**
 * Style of a room. Rooms themselves are derived from the walls (closed loops);
 * a style is attached to whichever room contains `point`.
 */
export interface RoomStyle {
  id: string;
  point: Vec2;
  name?: string;
  floor?: string;
  wall?: string;
}

export interface Level {
  id: string;
  name: string;
  /** floor-to-ceiling height */
  height: number;
  walls: Wall[];
  openings: Opening[];
  furniture: FurnitureItem[];
  roomStyles: RoomStyle[];
  /** balconies hanging on this level's exterior walls (optional, added within v2) */
  balconies?: Balcony[];
}

/** Railing of a balcony (see model/balcony.ts for the looks). */
export type RailingKind = 'glass' | 'bars' | 'rods' | 'ornate' | 'wood' | 'parapet';
/** What covers a balcony: nothing, a flat canopy on posts, or a timber pergola. */
export type BalconyCover = 'none' | 'roof' | 'pergola';

/**
 * A balcony of a level: a platform outside an exterior wall, at the level's floor height.
 * Like an opening it hangs on a wall (`wallId` + `offset` along it), so it follows the wall when the
 * wall moves. Its look comes from `style` (BALCONY_STYLES); the optional fields override the style.
 */
export interface Balcony {
  id: string;
  wallId: string;
  /** style id, see BALCONY_STYLES in model/balcony.ts */
  style: string;
  /** distance of the balcony's center from wall.a along the wall */
  offset: number;
  /** length along the wall */
  width: number;
  /** how far it reaches out from the wall's outer face */
  depth: number;
  /** the outdoor side of the wall (+1 = left of a→b); only used when the rooms do not tell */
  side?: 1 | -1;
  railing?: RailingKind;
  railingHeight?: number;
  /** CSS colour of the railing (metal / wood) */
  color?: string;
  /** floor finish id */
  floor?: string;
  cover?: BalconyCover;
  planters?: boolean;
  /** corner balcony: continues around the building corner at the wall's a / b end for `length` meters */
  wrap?: { end: 'a' | 'b'; length: number };
}

export type RoofType = 'flat' | 'gable' | 'hip' | 'shed' | 'none';

export interface Roof {
  type: RoofType;
  finish: string;
  /** slope in degrees (pitched roofs) */
  pitch?: number;
  /** eave overhang beyond the walls, meters (pitched roofs) */
  overhang?: number;
}

export interface Building {
  id: string;
  name: string;
  /** free label such as 'house' | 'school' | 'shop' – only used for display */
  kind?: string;
  /** the family that lives here (optional): an id of `game/residents/families.ts`; their wishes are derived */
  family?: string;
  /** position of the building's local origin on the site, and rotation (plan angle, radians) */
  x: number;
  y: number;
  rotation: number;
  /** finish id for wall sides that face outdoors */
  exterior: string;
  /** default finishes for rooms that have no explicit style */
  defaultFloor: string;
  defaultWall: string;
  roof: Roof;
  /** bottom to top; stairs are furniture items (catalog `stair`) of the level they start on */
  levels: Level[];
}

/** A rectangular patch of ground cover (park lawn, plaza, playground surface, pond…), site coordinates. */
export interface SiteArea {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  finish: string;
}

export interface Site {
  /** ground finish id */
  ground: string;
  /** half-size of the square neighborhood, meters */
  size: number;
  /** road cells on a ROAD_CELL grid: [i, j] covers [i*C, (i+1)*C] x [j*C, (j+1)*C] */
  roads: [number, number][];
  /** free-form streets: curves, junctions, roundabouts, bridges (optional, see model/roads/types.ts) */
  streets?: StreetNetwork;
  areas: SiteArea[];
  /** street furniture, trees, playground equipment and vehicles, in site coordinates */
  props: FurnitureItem[];
  /**
   * hills, mountains, lakes, streams, trails and woods outside the flat city (optional, see
   * model/terrain/types.ts); heights, surfaces and trees are derived (model/terrain/field.ts)
   */
  terrain?: Terrain;
}

export interface Project {
  format: 'dream-house-builder';
  version: 2;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  site: Site;
  buildings: Building[];
}

export const DEFAULT_WALL_THICKNESS = 0.15;
export const EXTERIOR_WALL_THICKNESS = 0.25;
export const DEFAULT_LEVEL_HEIGHT = 2.7;
/** thickness of the floor slab between two levels */
export const SLAB = 0.3;
/** size of one road grid cell, meters (6 m of asphalt + a 2 m sidewalk on each side) */
export const ROAD_CELL = 10;
export const ROAD_SIDEWALK = 2;

/**
 * Buildings stand on a low plinth so that their floors never fight for depth with the ground
 * plane right under them.
 */
export const BUILDING_BASE = 0.04;

/** Height of a level's floor above the ground. */
export function levelElevation(building: Building, index: number): number {
  let y = BUILDING_BASE;
  for (let i = 0; i < index && i < building.levels.length; i++) y += building.levels[i].height + SLAB;
  return y;
}

/** Building-local plan point -> site coordinates. */
export function toSite(b: Pick<Building, 'x' | 'y' | 'rotation'>, p: Vec2): Vec2 {
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  return { x: b.x + p.x * c - p.y * s, y: b.y + p.x * s + p.y * c };
}

/** Site coordinates -> building-local plan point. */
export function toLocal(b: Pick<Building, 'x' | 'y' | 'rotation'>, p: Vec2): Vec2 {
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  const dx = p.x - b.x;
  const dy = p.y - b.y;
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
