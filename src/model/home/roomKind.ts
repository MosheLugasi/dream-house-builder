/**
 * What a room is for. Rooms are only outlines derived from the walls; the player may give them a name
 * ("חדר ילדים") or simply put a bed in one. Both tell the same story, and the features that need it
 * (furnishing a room, the wishes of a family) read it from here.
 */
import { getFurniture } from '../../catalog';
import type { FurnitureDef } from '../../catalog/types';
import type { FurnitureItem } from '../types';

export type RoomKind = 'living' | 'kitchen' | 'dining' | 'bedroom' | 'kids' | 'bathroom' | 'office' | 'hall' | 'laundry' | 'gym' | 'play' | 'storage';

export interface RoomKindInfo {
  id: RoomKind;
  /** the name a room gets when it is furnished as this kind */
  name: string;
  icon: string;
}

export const ROOM_KINDS: RoomKindInfo[] = [
  { id: 'living', name: 'סלון', icon: '🛋️' },
  { id: 'kitchen', name: 'מטבח', icon: '🍳' },
  { id: 'dining', name: 'פינת אוכל', icon: '🍽️' },
  { id: 'bedroom', name: 'חדר שינה', icon: '🛏️' },
  { id: 'kids', name: 'חדר ילדים', icon: '🧸' },
  { id: 'bathroom', name: 'אמבטיה', icon: '🛁' },
  { id: 'office', name: 'חדר עבודה', icon: '💻' },
  { id: 'hall', name: 'כניסה', icon: '🧥' },
  { id: 'play', name: 'חדר משחקים', icon: '🎮' },
  { id: 'gym', name: 'חדר כושר', icon: '🏋️' },
  { id: 'laundry', name: 'חדר כביסה', icon: '🧺' },
  { id: 'storage', name: 'מחסן', icon: '📦' },
];

export const roomKindInfo = (id: RoomKind): RoomKindInfo => ROOM_KINDS.find((k) => k.id === id)!;

/** Words in a room's name, most specific first (a "חדר שינה ילדים" is a kids' room). */
const WORDS: Array<[RoomKind, RegExp]> = [
  ['kids', /ילד|תינוק|פעוט|נוער|התאומ|בנות|בנים/],
  ['bathroom', /אמבט|מקלח|שירות|נוחיות|רחצה/],
  ['laundry', /כביסה/],
  ['play', /משחק|גיימינג|קולנוע|בילוי/],
  ['gym', /כושר|ספורט|יוגה|אימון/],
  ['office', /עבודה|משרד|לימוד|ספרי/],
  ['kitchen', /מטבח/],
  ['dining', /אוכל/],
  ['living', /סלון|מגורים|משפחה|אירוח/],
  ['bedroom', /שינה|הורים|אורחים|סבא|סבתא|מאסטר/],
  ['hall', /מסדרון|כניסה|מבואה|לובי|חדר מדרגות|פרוזדור/],
  ['storage', /מחסן|מזווה|ארונות|ממ.?ד/],
];

/** Everything the name says about the room: "סלון ומטבח" is both. */
export function kindsFromName(name: string | undefined): RoomKind[] {
  if (!name) return [];
  const found = WORDS.filter(([, re]) => re.test(name)).map(([k]) => k);
  // (a kids' bedroom is a kids' room, a playroom for the kids a playroom)
  if (found.includes('kids')) return [found.find((k) => k === 'bathroom' || k === 'play') ?? 'kids'];
  return found;
}

const has = (d: FurnitureDef, kind: string): boolean => !!d.actions?.some((a) => a.kind === kind);

/** What an item is for, in the sense the features need (a bed, a desk…). An item may serve several. */
export type ItemUse =
  | 'bed'
  | 'double-bed'
  | 'kids-bed'
  | 'sofa'
  | 'tv'
  | 'stove'
  | 'sink'
  | 'fridge'
  | 'dining-table'
  | 'dining-chair'
  | 'toilet'
  | 'wash'
  | 'basin'
  | 'desk'
  | 'computer'
  | 'office-chair'
  | 'wardrobe'
  | 'books'
  | 'piano'
  | 'music'
  | 'washing-machine'
  | 'pet'
  | 'toys'
  | 'workout'
  | 'fireplace'
  | 'plant'
  | 'art'
  | 'rug'
  | 'lamp'
  | 'ceiling-lamp'
  | 'curtain'
  | 'swing'
  | 'garden'
  | 'grill'
  | 'pool'
  | 'tree'
  | 'flowers'
  | 'outdoor-seat'
  | 'lift'
  | 'stairs'
  | 'ball-game'
  | 'aquarium';

const usesCache = new WeakMap<FurnitureDef, Set<ItemUse>>();

/** What a catalog item can be used for (from its id, group and behaviours; cached). */
export function usesOf(def: FurnitureDef): Set<ItemUse> {
  const hit = usesCache.get(def);
  if (hit) return hit;
  const out = new Set<ItemUse>();
  const id = def.id;
  const g = def.group ?? '';
  const lie = (def.seats ?? []).filter((s) => s.kind === 'lie').length;
  const bed = has(def, 'sleep') || (/^bed/.test(id) && lie > 0) || id === 'bunk-bed';
  if (bed) {
    out.add('bed');
    if (g === 'מיטות ילדים' || id === 'bunk-bed') out.add('kids-bed');
    else if (def.size.w >= 1.5 && id !== 'bed2-daybed') out.add('double-bed');
  }
  if (/^sofa/.test(id) && !/modular-(armless|corner)/.test(id)) out.add('sofa');
  if (has(def, 'tv')) out.add('tv');
  if (has(def, 'cook') && def.category === 'kitchen') out.add('stove');
  if (/sink/.test(id) && def.category === 'kitchen') out.add('sink');
  if (/fridge/.test(id) && !/wine/.test(id)) out.add('fridge');
  // (a whole kitchen set has its fridge built in)
  if (/^kset-/.test(id)) out.add('fridge').add('sink').add('stove');
  if (/^(dining-table|table-)/.test(id) && !/^table-lamp/.test(id)) out.add('dining-table');
  if (/^(dining-chair|chair-|stool-|bar-stool)/.test(id)) out.add('dining-chair');
  if (/toilet/.test(id) && def.category === 'bathroom') out.add('toilet');
  if (/^(shower|bathtub|bath-(clawfoot|freestanding|walkin))/.test(id)) out.add('wash');
  if (/vanity/.test(id) && def.category === 'bathroom') out.add('basin');
  if (/^(desk|kids-desk)/.test(id) || id === 'bed2-loft-desk') out.add('desk');
  if (has(def, 'computer')) out.add('computer');
  if (/^office-chair/.test(id)) out.add('office-chair');
  if (/^(wardrobe|dresser|chest-)/.test(id)) out.add('wardrobe');
  if (/^(bookshelf|shelf-|office-shelf)/.test(id) || has(def, 'read')) out.add('books');
  if (has(def, 'piano')) out.add('piano');
  if (has(def, 'piano') || has(def, 'guitar') || has(def, 'drums')) out.add('music');
  if (/washing-machine|washer/.test(id)) out.add('washing-machine');
  if (def.pet || has(def, 'pet')) out.add('pet');
  if (def.category === 'kids' && !bed && !/desk|chair|table/.test(id)) out.add('toys');
  if (g === 'צעצועים') out.add('toys');
  if (has(def, 'run') || has(def, 'pedal') || has(def, 'row') || has(def, 'workout')) out.add('workout');
  if (/^fireplace-(mantel|linear|wood)/.test(id)) out.add('fireplace');
  if (/^plant-/.test(id)) out.add('plant');
  if (/^(art-|wall-painting|photo-frame$)/.test(id)) out.add('art');
  if (/^rug/.test(id) && !/bath-mat|outdoor/.test(id)) out.add('rug');
  if (def.light) out.add(def.mount === 'ceiling' ? 'ceiling-lamp' : 'lamp');
  if (/^curtain/.test(id)) out.add('curtain');
  if (has(def, 'swing') || has(def, 'slide') || has(def, 'bounce') || def.ride) out.add('swing');
  if (/bbq|grill|barbecue/.test(id)) out.add('grill');
  if (/pool|jacuzzi|hot-tub/.test(id) && !/game-pool/.test(id)) out.add('pool');
  if (/^tree/.test(id) || /-tree$/.test(id) && def.category === 'outdoor') out.add('tree').add('garden');
  if (/flower|rose|lavender/.test(id) && def.category === 'outdoor') out.add('flowers').add('garden');
  if (/^(bush|hedge|garden-|raised-bed|veg)/.test(id)) out.add('garden');
  if (def.category === 'outdoor' && (def.seats?.length ?? 0) > 0) out.add('outdoor-seat');
  if (def.lift) out.add('lift');
  if (def.stair) out.add('stairs');
  if (has(def, 'hoop') || /goal|ping-pong|foosball|air-hockey|game-pool/.test(id)) out.add('ball-game');
  if (has(def, 'fish')) out.add('aquarium');
  usesCache.set(def, out);
  return out;
}

/** How many people sleep in this bed. */
export function sleepsIn(def: FurnitureDef): number {
  const uses = usesOf(def);
  if (!uses.has('bed')) return 0;
  if (def.id === 'bunk-bed') return 2;
  return uses.has('double-bed') ? 2 : 1;
}

/** What the things standing in a room say about it. */
export function kindsFromItems(items: Pick<FurnitureItem, 'catalogId'>[]): RoomKind[] {
  const n: Partial<Record<ItemUse, number>> = {};
  for (const f of items) {
    const def = getFurniture(f.catalogId);
    if (def) for (const u of usesOf(def)) n[u] = (n[u] ?? 0) + 1;
  }
  const out: RoomKind[] = [];
  if (n.stove || (n.sink && n.fridge)) out.push('kitchen');
  if (n['kids-bed']) out.push('kids');
  else if (n.bed) out.push((n.toys ?? 0) >= 2 ? 'kids' : 'bedroom');
  if (n.sofa && !n.bed) out.push('living');
  if (n['dining-table'] && (n['dining-chair'] ?? 0) >= 2) out.push('dining');
  if (n.toilet || n.wash) out.push('bathroom');
  if (!out.length && (n.desk || n.computer)) out.push('office');
  if (!out.length && (n.workout ?? 0) >= 2) out.push('gym');
  if (!out.length && (n.toys || n['ball-game'])) out.push('play');
  if (!out.length && n['washing-machine']) out.push('laundry');
  return out;
}
